require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const schedule = require('node-schedule');
const path = require('path');
const fs = require('fs');

const { parseReminder, isGreeting } = require('./parser');
const { classifyIntent } = require('./ai/router');
const storage = require('./storage');
const usersService = require('./services/users');
const finance = require('./services/finance');
const clients = require('./services/clients');
const urgent = require('./services/urgent');
const vault = require('./services/vault');
const dues = require('./services/dues');
const voice = require('./services/voice');
const whatsapp = require('./whatsapp');
const waOwn = require('./services/waOwn');
const usage = require('./services/usage');
const billing = require('./services/billing');
const db = require('./services/db');
const { withLock, createRateLimiter } = require('./services/lock');
const {
    checkFeature, checkAIQuota, checkActiveReminders, checkVaultSpace, formatLimitMessage, publicUrl
} = require('./services/entitlements');

// One customer's broken message must never take the bot down for everybody else
process.on('unhandledRejection', err => console.error('[Unhandled Rejection]:', err));

const DHAKA = 'Asia/Dhaka';
const SUSPENDED_MESSAGE = '⛔ আপনার অ্যাকাউন্টটি সাময়িকভাবে বন্ধ আছে। চালু করতে অ্যাডমিনের সাথে যোগাযোগ করুন।';
const MAX_FILE_BYTES = 20 * 1024 * 1024; // also Telegram's own download limit for bots
const messageLimiter = createRateLimiter(20, 60 * 1000);
const linkLimiter = createRateLimiter(5, 60 * 60 * 1000); // link codes are 6 digits: stop guessing

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

if (!TELEGRAM_TOKEN) {
    console.error('❌ Error: TELEGRAM_BOT_TOKEN is missing in .env!');
    process.exit(1);
}

// Ensure local directories exist
['./data', './vault_files'].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const serverApp = require('./server');
const PORT = process.env.PORT || 3000;

// Auto Self-Ping to prevent Render free instance from sleeping
const pingTarget = process.env.RENDER_EXTERNAL_URL;
if (pingTarget) {
    console.log(`📡 Auto-ping configured for: ${pingTarget}`);
    setInterval(async () => {
        try {
            await fetch(pingTarget);
            console.log('💓 Self-ping sent to keep Render alive 24/7');
        } catch (e) {
            // ignore
        }
    }, 10 * 60 * 1000);
}

// 1. Initialize Telegram Bot (polling starts in main(), after the database is ready)
const telegramBot = new TelegramBot(TELEGRAM_TOKEN, { polling: false });

// Names and notes typed by users can contain * or _ which breaks Markdown: resend those as plain text
const sendRaw = telegramBot.sendMessage.bind(telegramBot);
telegramBot.sendMessage = async (chatId, text, options = {}) => {
    try {
        return await sendRaw(chatId, text, options);
    } catch (err) {
        if (!options.parse_mode || !/can't parse entities/i.test(err.message || '')) throw err;
        const { parse_mode, ...plain } = options;
        return sendRaw(chatId, text, plain);
    }
};
telegramBot.on('polling_error', (err) => {
    if (err.message && (err.message.includes('409 Conflict') || err.message.includes('EFATAL') || err.message.includes('AggregateError'))) return;
    console.warn('[Telegram Polling]:', err.message);
});
console.log('🤖 Telegram Bot (SIUSHO) is initialized and listening!');

// Quick Action Menu Keyboard
const MAIN_MENU_KEYBOARD = {
    reply_markup: {
        inline_keyboard: [
            [
                { text: '📊 আজকের হিসাব', callback_data: 'btn_fin_today' },
                { text: '📅 মাসিক হিসাব', callback_data: 'btn_fin_month' }
            ],
            [
                { text: '🤝 দেনা-পাওনা খাতা', callback_data: 'btn_dues' },
                { text: '📋 ক্লায়েন্ট লিস্ট', callback_data: 'btn_clients' }
            ],
            [
                { text: '📂 ভল্টের ফাইলসমূহ', callback_data: 'btn_vault' },
                { text: '🔗 সিঙ্ক কোড (/link)', callback_data: 'btn_link' }
            ],
            [
                { text: '🗑️ শেষ খরচ মুছো', callback_data: 'btn_fin_delete' },
                { text: '👤 আমার প্রোফাইল', callback_data: 'btn_profile' }
            ]
        ]
    }
};

// 2. Multi-User Notification Dispatchers
async function sendUserNotification(userId, messageText, options = {}) {
    const user = await usersService.getUserById(userId);
    if (!user) {
        console.warn('⚠️ sendUserNotification: User not found for id:', userId);
        return false;
    }

    if (user.status === 'suspended') return false;
    let sentTelegram = false;

    if (user.telegramChatId) {
        try {
            await telegramBot.sendMessage(user.telegramChatId, messageText, { parse_mode: 'Markdown', ...options });
            sentTelegram = true;
        } catch (err) {
            console.error(`Failed to send Telegram notification to user ${userId}:`, err.message);
        }
    }

    const sentWhatsApp = await sendUserWhatsApp(user, messageText);
    console.log(`[User Notification] ${userId} | Telegram: ${sentTelegram}, WhatsApp: ${sentWhatsApp}`);
    return sentTelegram || sentWhatsApp;
}

/** Uses the customer's own connected number when there is one, otherwise the shared bot number */
async function sendUserWhatsApp(user, text) {
    const mainPhone = user.whatsappJid || user.whatsappLid;
    const own = waOwn.getClient(user.id);
    if (own && (await checkFeature(user, 'whatsappOwn')).ok) {
        // Without a linked main phone the only place left is the own number's "Message yourself" chat
        if (await own.sendText(mainPhone || `${user.ownWaNumber}@s.whatsapp.net`, text)) return true;
    }
    const main = whatsapp.getMainClient();
    if (!main || !mainPhone) return false;
    return main.sendText(mainPhone, text);
}

// 3. Reminder Job Scheduler
const MISSED_GRACE_MS = 12 * 60 * 60 * 1000;

async function fireReminder(id, late = false) {
    // Read it again: it may have been cancelled, finished, or moved to a linked account since
    const reminder = await storage.getReminderByIdAdmin(id);
    if (!reminder || reminder.completed) return;
    const text = `🔔 *REMINDER ALERT!*${late ? ' (সার্ভার বন্ধ থাকায় দেরি হয়েছে)' : ''}\n\n📝 *Task:* ${reminder.taskText}\n⏰ *Scheduled for:* ${reminder.humanReadableTime}`;
    const keyboard = {
        reply_markup: {
            inline_keyboard: [
                [
                    { text: '✅ সম্পন্ন (Done)', callback_data: `done_${reminder.id}` },
                    { text: '⏰ ১০ মিনিট পর (Snooze)', callback_data: `snooze_${reminder.id}` }
                ]
            ]
        }
    };
    await storage.markReminderDone(reminder.userId, reminder.id);
    // WhatsApp may be reconnecting right now, so try for a few minutes before giving up
    for (let attempt = 1; !(await sendUserNotification(reminder.userId, text, keyboard)) && attempt < 5; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 60 * 1000));
    }
}

function scheduleJob(reminder) {
    if (schedule.scheduledJobs[reminder.id]) return;
    const targetDate = new Date(reminder.targetDate);
    const lateBy = Date.now() - targetDate.getTime();
    if (lateBy >= 0) {
        // Its time passed while the server was down: still deliver it if that was recent
        const task = lateBy < MISSED_GRACE_MS
            ? fireReminder(reminder.id, lateBy > 60 * 1000)
            : storage.markReminderDone(reminder.userId, reminder.id);
        Promise.resolve(task).catch(e => console.error('[Reminder]:', e.message));
        return;
    }
    schedule.scheduleJob(reminder.id, targetDate, () => {
        fireReminder(reminder.id).catch(e => console.error('[Reminder]:', e.message));
    });
}

async function restoreReminders() {
    const pending = await storage.getPendingRemindersAdmin();
    console.log(`📦 Restoring ${pending.length} pending reminders...`);
    pending.forEach(scheduleJob);
}

// In-memory conversation history isolated per user
const userHistories = {};
function recordHistory(userId, role, text) {
    if (!userHistories[userId]) userHistories[userId] = [];
    userHistories[userId].push({ role, text });
    if (userHistories[userId].length > 8) {
        userHistories[userId].shift();
    }
}
function getUserHistory(userId) {
    return userHistories[userId] || [];
}

// Adding or searching needs the feature. Viewing or closing existing entries stays open after a
// downgrade, so nobody is locked out of data they already have.
const INTENT_FEATURES = {
    FINANCE_ADD: 'finance', FINANCE_UPDATE_LAST: 'finance', FINANCE_REPORT: 'finance',
    DUE_ADD: 'dues', CLIENT_ADD: 'clients', URGENT_ADD: 'urgent'
};
const featureForIntent = intent => INTENT_FEATURES[intent] || null;

// 4. Central Multi-User Intent Orchestrator
async function processUserCommand(text, platform, userChatId, userId, channel = {}) {
    const cleanText = text.trim();
    recordHistory(userId, 'user', cleanText);
    const user = await usersService.getUserById(userId);
    if (!user) return null;

    // Direct greeting check
    if (isGreeting(cleanText)) {
        const reply = `হ্যাঁ ${user?.name || 'ভাই'}, আমি আছি! 🫡\nনিচের বাটনগুলো দিয়েও কাজ করতে পারেন, অথবা যেভাবেই ইচ্ছা মুখে বা লিখে বলুন!`;
        recordHistory(userId, 'bot', reply);
        if (platform === 'telegram') {
            await telegramBot.sendMessage(userChatId, reply, MAIN_MENU_KEYBOARD);
            return null;
        }
        return reply + "\n\n• 💸 খরচের হিসাব\n• 📊 দৈনিক রিপোর্ট ('আজকের হিসাব')\n• 🤝 দেনা-পাওনা খাতা\n• 👤 ক্লায়েন্ট ডেডলাইন\n• 🚨 পরীক্ষা/ভাইভা নাছোড়বান্দা অ্যালার্ম\n• 🔗 অন্য ডিভাইস সিঙ্ক করতে: /link\n• 🎙️ ভয়েস মেসেজ দিয়েও কথা বলতে পারেন!";
    }

    // Direct account linking commands
    if (cleanText === '/link' || cleanText === 'লিঙ্ক' || cleanText === 'সিঙ্ক' || cleanText === 'sync') {
        const code = await usersService.generateLinkCode(userId);
        const instructions = platform === 'telegram'
            ? `🔗 *আপনার অ্যাকাউন্ট সিঙ্ক কোড:* 👉 \`${code}\` 👈\n\n` +
              `📱 *কীভাবে WhatsApp লিঙ্ক করবেন:*\n` +
              `আপনার WhatsApp থেকে এই বটকে লিখুন:\n` +
              `\`/link ${code}\`\n\n` +
              `⏱️ এই কোডটির মেয়াদ ১৫ মিনিট। লিঙ্ক করার সাথে সাথে আপনার WhatsApp ও Telegram-এর সমস্ত ডেটা ও রিমাইন্ডার এক হয়ে যাবে!`
            : `🔗 *আপনার অ্যাকাউন্ট সিঙ্ক কোড:* 👉 \`${code}\` 👈\n\n` +
              `🤖 *কীভাবে Telegram লিঙ্ক করবেন:*\n` +
              `আপনার Telegram থেকে বটকে ${process.env.TELEGRAM_BOT_USERNAME ? `(@${process.env.TELEGRAM_BOT_USERNAME.replace(/^@/, '')}) ` : ''} লিখুন:\n` +
              `\`/link ${code}\`\n\n` +
              `⏱️ এই কোডটির মেয়াদ ১৫ মিনিট। লিঙ্ক করার সাথে সাথে উভয় প্ল্যাটফর্মের ডেটা এক হয়ে যাবে!`;
        recordHistory(userId, 'bot', instructions);
        return instructions;
    }

    if (cleanText.startsWith('/link ') || cleanText.startsWith('/link:') || cleanText.match(/^সিঙ্ক\s+([0-9]{6})/i)) {
        const code = cleanText.split(/[\s:]+/)[1];
        const limited = linkLimiter(`${platform}:${userChatId}`);
        if (limited !== 'ok') return limited === 'warn' ? '⚠️ অনেকবার চেষ্টা করা হয়েছে। এক ঘণ্টা পর আবার চেষ্টা করুন।' : null;
        const res = await usersService.linkAccountWithCode(code, platform, userChatId, channel.phoneJid, channel.ownerId);
        let reply = '';
        if (res.success) {
            await billing.startTrialIfEligible(res.user.id, res.identity);
            waOwn.sync(res.user.id).catch(e => console.error('[Own WhatsApp]:', e.message));
            reply = `🎉 *অভিনন্দন! আপনার অ্যাকাউন্ট সফলভাবে লিঙ্ক হয়েছে!*\n\n` +
                    `এখন থেকে আপনি Telegram এবং WhatsApp—উভয় মাধ্যম থেকেই আপনার সমস্ত খরচ, দেনা-পাওনা, প্রজেক্ট এবং রিমাইন্ডার একসাথে পরিচালনা করতে পারবেন! 🚀`;
        } else {
            reply = `❌ ${res.message}`;
        }
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Linking and suspension are checked first; everything below needs this channel in the plan
    if (channel.feature) {
        const allowed = await checkFeature(user, channel.feature);
        if (!allowed.ok) return formatLimitMessage(allowed);
    }

    if (cleanText === '/profile' || cleanText === 'আমার প্রোফাইল' || cleanText === 'আমার তথ্য') {
        let reply = `👤 *আপনার প্রোফাইল তথ্য:*\n━━━━━━━━━━━━━━━━━━━━━\n`;
        reply += `🆔 *ইউজার আইডি:* \`${user?.id}\`\n`;
        reply += `📛 *নাম:* ${user?.name}\n`;
        reply += `📱 *WhatsApp:* ${user?.whatsappPhone ? user.whatsappPhone : (user?.whatsappJid ? 'সংযুক্ত ✅' : 'সংযুক্ত নয় ❌')}\n`;
        reply += `🤖 *Telegram:* ${user?.telegramChatId ? `সংযুক্ত ✅ (ID: ${user.telegramChatId})` : 'সংযুক্ত নয় ❌'}\n\n`;
        reply += `💡 অন্য ডিভাইস লিঙ্ক করতে লিখুন: \`/link\``;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Direct Snooze & Done commands (WhatsApp & Telegram)
    if (/^(snooze|স্নুজ|১০\s*মিনিট\s*পর|10\s*min\s*por)$/i.test(cleanText)) {
        const slots = await checkActiveReminders(user);
        if (!slots.ok) return formatLimitMessage(slots);
        const lastRem = await storage.getLastReminderByUser(userId);
        const taskText = lastRem ? lastRem.taskText : 'রিমাইন্ডার';
        const targetDate = new Date(Date.now() + 10 * 60 * 1000);
        const newReminder = {
            id: 'rem_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
            userId: userId,
            taskText: `${taskText} (স্নুজ)`,
            targetDate: targetDate.toISOString(),
            humanReadableTime: targetDate.toLocaleString('en-US', { timeZone: 'Asia/Dhaka', hour12: true }),
            completed: false,
            createdAt: new Date().toISOString()
        };
        await storage.addReminder(newReminder);
        scheduleJob(newReminder);
        const reply = `⏰ *১০ মিনিটের জন্য স্নুজ করা হলো!*\n📝 বিষয়: ${newReminder.taskText}\n১০ মিনিট পর আবার মনে করিয়ে দেব।`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    if (/^(done|কাজ\s*শেষ|শেষ|হয়েছে|সম্পন্ন)$/i.test(cleanText)) {
        await urgent.confirmUrgentTask(userId);
        const lastRem = await storage.getLastReminderByUser(userId);
        if (lastRem && !lastRem.completed) {
            await storage.markReminderDone(userId, lastRem.id);
        }
        const reply = `✅ *কাজটি সম্পন্ন হিসেবে চিহ্নিত করা হলো! অ্যালার্ম ও রিমাইন্ডার বন্ধ।* 👍`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Active Reminders List
    if (/^(reminders|reminder\s*list|আমার\s*রিমাইন্ডার|রিমাইন্ডার\s*লিস্ট|রিমাইন্ডারসমূহ)$/i.test(cleanText)) {
        const active = await storage.getRemindersByUser(userId);
        if (active.length === 0) {
            const reply = `ℹ️ বর্তমানে আপনার কোনো পেন্ডিং রিমাইন্ডার নেই।\nনতুন রিমাইন্ডার সেট করতে লিখুন:\n- "কাল সকাল ১০টায় মিটিং"\n- "১০ মিনিট পর ওষুধ খাব"`;
            recordHistory(userId, 'bot', reply);
            return reply;
        }
        let reply = `⏰ *আপনার সক্রিয় রিমাইন্ডারসমূহ (${active.length}টি):*\n━━━━━━━━━━━━━━━━━━━━━\n`;
        active.forEach((r, idx) => {
            reply += `${idx + 1}. 📝 *${r.taskText}*\n   ⏰ ${r.humanReadableTime}\n   🆔 \`${r.id}\`\n\n`;
        });
        reply += `💡 বাতিল করতে লিখুন: \`রিমাইন্ডার বাতিল [আইডি]\``;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Cancel Reminder
    if (cleanText.startsWith('রিমাইন্ডার বাতিল') || cleanText.startsWith('/cancel_reminder') || cleanText.startsWith('cancel reminder')) {
        const targetId = cleanText.replace(/^(?:রিমাইন্ডার\s*বাতিল|cancel\s*reminder|\/cancel_reminder)\s*/i, '').trim();
        const active = await storage.getRemindersByUser(userId);
        const toCancel = active.find(r => r.id === targetId || r.taskText.toLowerCase().includes(targetId.toLowerCase()));
        if (toCancel) {
            await storage.cancelReminder(toCancel.id, userId);
            const reply = `✅ *রিমাইন্ডারটি সফলভাবে বাতিল করা হলো!*\n📝 *${toCancel.taskText}* (${toCancel.humanReadableTime})`;
            recordHistory(userId, 'bot', reply);
            return reply;
        } else {
            const reply = `❓ রিমাইন্ডারটি পাওয়া যায়নি। আপনার রিমাইন্ডার লিস্ট দেখতে লিখুন: *"আমার রিমাইন্ডার"*`;
            recordHistory(userId, 'bot', reply);
            return reply;
        }
    }

    // High-Speed Local Finance Detection (0ms latency, zero calculation errors)
    const quickFin = finance.parseQuickFinance(cleanText);
    if (quickFin) {
        const allowed = await checkFeature(user, 'finance');
        if (!allowed.ok) return formatLimitMessage(allowed);
        const item = await finance.addTransaction(userId, quickFin);
        const icon = item.type === 'income' ? '🟢 আয়' : '🔴 ব্যয়';
        const reply = `✅ *${icon} সফলভাবে যোগ হয়েছে!*\n\n💵 *পরিমাণ:* ${item.amount.toLocaleString('en-US')} ৳\n📁 *খাত:* ${item.category}\n📝 *নোট:* ${item.note || 'কোনো নোট নেই'}\n📅 *তারিখ:* ${item.date}`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // AI Intent Classification with User-Specific Context
    const quota = await checkAIQuota(user);
    if (!quota.ok) return formatLimitMessage(quota);

    const history = getUserHistory(userId);
    const classified = await classifyIntent(cleanText.slice(0, 2000), history);
    const intent = classified?.intent || 'UNKNOWN';
    const data = classified?.data || {};
    if (intent !== 'UNKNOWN') await usage.incrementAI(userId);

    const gatedFeature = featureForIntent(intent);
    if (gatedFeature) {
        const allowed = await checkFeature(user, gatedFeature);
        if (!allowed.ok) return formatLimitMessage(allowed);
    }
    if (intent === 'URGENT_ADD') {
        const slots = await checkActiveReminders(user);
        if (!slots.ok) return formatLimitMessage(slots);
        if (!data.firstAlertISO || Number.isNaN(Date.parse(data.firstAlertISO))) {
            return '❓ কখন মনে করাব বুঝতে পারিনি। তারিখ আর সময়সহ আবার লিখুন।';
        }
    }
    if (intent === 'CLIENT_ADD' && (!data.deadlineISO || Number.isNaN(Date.parse(data.deadlineISO)))) {
        return '❓ ডেডলাইনের তারিখ বুঝতে পারিনি। তারিখসহ আবার লিখুন।';
    }
    console.log(`🧠 [AI Intent - User: ${user?.name}] ${intent} | Data:`, JSON.stringify(data));

    // Handle FINANCE_UPDATE_LAST
    if (intent === 'FINANCE_UPDATE_LAST' || (intent === 'FINANCE_ADD' && (!data.amount || data.amount <= 0))) {
        const updated = await finance.updateLastTransaction(userId, data);
        if (updated) {
            const reply = `✏️ *আগের এন্ট্রি আপডেট করা হয়েছে!*\n\n💵 *পরিমাণ:* ${updated.amount.toLocaleString('en-US')} ৳\n📁 *খাত:* ${updated.category}\n📝 *নোট:* ${updated.note || 'কোনো নোট নেই'}`;
            recordHistory(userId, 'bot', reply);
            return reply;
        } else {
            const reply = `❓ আপডেট করার মতো আগের কোনো খরচের রেকর্ড পাওয়া যায়নি।`;
            recordHistory(userId, 'bot', reply);
            return reply;
        }
    }

    // Handle FINANCE_DELETE_LAST
    if (intent === 'FINANCE_DELETE_LAST') {
        const deleted = await finance.deleteLastTransaction(userId);
        if (deleted) {
            const reply = `🗑️ *আগের ভুল এন্ট্রি সফলভাবে মুছে ফেলা হয়েছে!*\n\n❌ *মোছা এন্ট্রি:* ${deleted.category} (${deleted.amount} ৳) - ${deleted.note || ''}`;
            recordHistory(userId, 'bot', reply);
            return reply;
        } else {
            const reply = `❓ মুছে ফেলার মতো কোনো সাম্প্রতিক এন্ট্রি নেই।`;
            recordHistory(userId, 'bot', reply);
            return reply;
        }
    }

    // Handle FINANCE_ADD
    if (intent === 'FINANCE_ADD') {
        const item = await finance.addTransaction(userId, data);
        const icon = item.type === 'income' ? '🟢 আয়' : '🔴 ব্যয়';
        const reply = `✅ *${icon} সফলভাবে যোগ হয়েছে!*\n\n💵 *পরিমাণ:* ${item.amount.toLocaleString('en-US')} ৳\n📁 *খাত:* ${item.category}\n📝 *নোট:* ${item.note || 'কোনো নোট নেই'}\n📅 *তারিখ:* ${item.date}`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle FINANCE_REPORT
    if (intent === 'FINANCE_REPORT') {
        const reply = (data.period === 'month') ? await finance.formatMonthlyReport(userId) : await finance.formatDailyReport(userId);
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle DUE_ADD (দেনা-পাওনা যোগ)
    if (intent === 'DUE_ADD') {
        const d = await dues.addDue(userId, data);
        const typeText = d.type === 'receivable' ? '🟢 পাওনা (আপনি পাবেন)' : '🔴 দেনা (আপনাকে দিতে হবে)';
        const reply = `🤝 *দেনা-পাওনা এন্ট্রি সেভ হয়েছে!*\n\n${typeText}\n👤 *ব্যক্তি:* ${d.personName}\n💵 *টাকা:* ${d.amount.toLocaleString('en-US')} ৳\n📝 *নোট:* ${d.note || 'কোনো নোট নেই'}`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle DUE_LIST
    if (intent === 'DUE_LIST') {
        const reply = await dues.formatDuesList(userId);
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle DUE_SETTLE
    if (intent === 'DUE_SETTLE') {
        const settled = await dues.settleDue(userId, data.personName);
        if (settled) {
            const reply = `✅ *পরিশোধ সম্পন্ন!*\n👤 ${settled.personName}-এর ${settled.amount.toLocaleString('en-US')} টাকার বকেয়া সফলভাবে পরিশোধ হিসেবে চিহ্নিত করা হলো! 👍`;
            recordHistory(userId, 'bot', reply);
            return reply;
        } else {
            const reply = `❓ "${data.personName || 'ব্যক্তি'}"-এর কোনো পেন্ডিং দেনা বা পাওনা পাওয়া যায়নি। 'দেনা পাওনা লিস্ট' লিখে চেক করুন।`;
            recordHistory(userId, 'bot', reply);
            return reply;
        }
    }

    // Handle CLIENT_ADD
    if (intent === 'CLIENT_ADD') {
        const p = await clients.addProject(userId, data);
        const reply = `✅ *ক্লায়েন্ট প্রজেক্ট যুক্ত হয়েছে!*\n\n👤 *ক্লায়েন্ট:* ${p.clientName}\n📝 *কাজ:* ${p.projectTask}\n⏰ *ডেলিভারি ডেডলাইন:* ${p.deadlineReadable}\n\n💡 ডেডলাইনের আগে আমি আপনাকে স্বয়ংক্রিয়ভাবে অ্যালার্ট দেব!`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle CLIENT_LIST
    if (intent === 'CLIENT_LIST') {
        const reply = await clients.formatClientList(userId);
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle CLIENT_DONE
    if (intent === 'CLIENT_DONE') {
        const p = await clients.markProjectDone(userId, data.clientName);
        let reply = '';
        if (p) {
            reply = `🎉 *সাবাশ! কাজ কমপ্লিট!*\n👤 ক্লায়েন্ট: ${p.clientName}\n📝 কাজ: ${p.projectTask}\nপ্রজেক্টটি সফলভাবে সম্পন্ন হিসেবে চিহ্নিত করা হলো! 👍`;
        } else {
            reply = `❓ "${data.clientName || 'ক্লায়েন্ট'}"-এর কোনো পেন্ডিং কাজ খুঁজে পাওয়া যায়নি। 'ক্লায়েন্ট লিস্ট' লিখে চেক করুন।`;
        }
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle URGENT_ADD
    if (intent === 'URGENT_ADD') {
        const u = await urgent.addUrgentTask(userId, data);
        const firstTime = new Date(u.firstAlertISO).toLocaleString('en-US', { timeZone: 'Asia/Dhaka', hour12: true });
        const reply = `🚨 *নাছোড়বান্দা রিমাইন্ডার সেট করা হয়েছে!*\n\n📝 *বিষয়:* ${u.title}\n⏰ *প্রথম অ্যালার্ম:* ${firstTime}\n🔁 *ব্যবধান:* প্রতি ${u.repeatIntervalMins} মিনিট পর পর\n\n⚠️ *মনে রাখবেন:* নির্দিষ্ট সময় হলে এটি বারবার বাজতে থাকবে যতক্ষণ না আপনি চ্যাটে *"Done"* বা *"কাজ শেষ"* লিখবেন!`;
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle URGENT_CONFIRM
    if (intent === 'URGENT_CONFIRM') {
        const confirmed = await urgent.confirmUrgentTask(userId, data.keyword);
        let reply = '';
        if (confirmed) {
            reply = `✅ *অভিনন্দন!* আপনি *"${confirmed.title}"* সম্পন্ন করেছেন।\nনাছোড়বান্দা অ্যালার্ম সফলভাবে বন্ধ করা হলো! 🎯`;
        } else {
            reply = `ℹ️ বর্তমানে কোনো সক্রিয় নাছোড়বান্দা অ্যালার্ম চালু নেই।`;
        }
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Handle VAULT_SEARCH
    if (intent === 'VAULT_SEARCH') {
        const match = await vault.searchAttachment(userId, data.query);
        if (match && match.userId === userId) {
            const caption = `📄 ${match.caption || match.originalName}`;
            if (platform === 'telegram') {
                const send = match.mimeType.startsWith('image/') ? 'sendPhoto' : 'sendDocument';
                telegramBot[send](userChatId, match.storedPath, { caption }).catch(e => console.error('Telegram file send:', e.message));
            } else {
                channel.client?.sendFile(userChatId, match, caption);
            }
            const reply = `✅ ফাইলটি খুঁজে পেয়েছি! পাঠিয়ে দেওয়া হচ্ছে...`;
            recordHistory(userId, 'bot', reply);
            return reply;
        } else {
            const reply = `❌ "${data.query}" সম্পর্কিত কোনো ফাইল ভল্টে পাওয়া যায়নি।\nভল্টের সব ফাইল দেখতে লিখুন: *"ভল্ট লিস্ট"*`;
            recordHistory(userId, 'bot', reply);
            return reply;
        }
    }

    // Handle VAULT_LIST
    if (intent === 'VAULT_LIST') {
        const reply = await vault.listVaultFiles(userId);
        recordHistory(userId, 'bot', reply);
        return reply;
    }

    // Fallback: Standard or Multi-shot Timer Reminder
    const parsed = await parseReminder(cleanText);
    if (parsed) {
        const count = parsed.repeatCount || 1;
        const intervalSec = parsed.repeatIntervalSeconds || 0;
        const firstDate = new Date(parsed.targetDate);
        const allowed = await checkFeature(user, 'reminders');
        if (!allowed.ok) return formatLimitMessage(allowed);
        const slots = await checkActiveReminders(user, count);
        if (!slots.ok) return formatLimitMessage(slots);

        for (let i = 0; i < count; i++) {
            const itemDate = new Date(firstDate.getTime() + (i * intervalSec * 1000));
            const reminder = {
                id: 'rem_' + Date.now() + '_' + i + '_' + Math.random().toString(36).substr(2, 4),
                userId: userId,
                taskText: count > 1 ? `${parsed.taskText} (#${i + 1}/${count})` : parsed.taskText,
                targetDate: itemDate.toISOString(),
                humanReadableTime: itemDate.toLocaleString('en-US', { timeZone: 'Asia/Dhaka', hour12: true }),
                completed: false,
                createdAt: new Date().toISOString()
            };

            await storage.addReminder(reminder);
            scheduleJob(reminder);
        }

        const deliveryText = (user?.telegramChatId && (user?.whatsappJid || user?.whatsappLid))
            ? 'WhatsApp & Telegram 📲'
            : (platform === 'whatsapp' ? 'WhatsApp' : 'Telegram');

        let confirmText = `✅ *Reminder Set!*\n\n` +
            `📝 *Task:* ${parsed.taskText}\n` +
            `⏰ *Time:* ${parsed.humanReadableTime}`;

        if (count > 1) {
            confirmText += `\n🔁 *Repeat:* মোট ${count} বার (${intervalSec} সেকেন্ড পর পর)`;
        }
        confirmText += `\n📢 *Delivery:* ${deliveryText}`;

        recordHistory(userId, 'bot', confirmText);
        return confirmText;
    }

    return `❓ কথাটি ঠিক বুঝতে পারিনি। আপনি যেকোনো কাজ, খরচ, দেনা-পাওনা, বা রিমাইন্ডার সাধারণ ভাষায় বলতে বা লিখতে পারেন। সাহায্য পেতে লিখুন *"help"* বা *"acho?"*`;
}

/**
 * Runs before any paid work, on every channel: blocks suspended accounts and floods.
 * Returns null when fine, otherwise the reply to send ('' = stay silent).
 */
function gateMessage(user) {
    const rate = messageLimiter(user.id);
    if (rate === 'drop') return '';
    if (rate === 'warn') return '⚠️ খুব দ্রুত অনেক মেসেজ আসছে। এক মিনিট পর আবার চেষ্টা করুন।';
    if (user.status === 'suspended') return SUSPENDED_MESSAGE;
    return null;
}

/** Shared voice flow. `reply` sends text back on the channel the message came from. */
async function handleVoice(user, { platform, chatId, mimeType, size, download, reply, channel }) {
    const checks = [await checkFeature(user, channel.feature), await checkFeature(user, 'voice'), await checkAIQuota(user)];
    const failed = checks.find(c => !c.ok);
    if (failed) return reply(formatLimitMessage(failed));
    if (size > MAX_FILE_BYTES) return reply('❌ ভয়েসটি অনেক বড়। ছোট করে আবার পাঠান।');

    await reply('🎙️ আপনার ভয়েস মেসেজ শুনছি...');
    const transcribedText = await voice.transcribeAudio(await download(), mimeType);
    if (!transcribedText) return reply('❌ ভয়েস বুঝতে পারিনি, স্পষ্ট করে আবার বলুন।');
    await usage.incrementAI(user.id);

    await reply(`🗣️ *আপনি বলেছেন:* "${transcribedText}"`);
    const answer = await processUserCommand(transcribedText, platform, chatId, user.id, channel);
    if (answer) return reply(answer);
}

async function handleFile(user, { originalName, caption, mimeType, size, download, reply, channel }) {
    const checks = [await checkFeature(user, channel.feature), await checkFeature(user, 'vault'), await checkVaultSpace(user, size)];
    const failed = checks.find(c => !c.ok);
    if (failed) return reply(formatLimitMessage(failed));
    if (size > MAX_FILE_BYTES) return reply('❌ ফাইলটি অনেক বড়। সর্বোচ্চ ২০ MB পাঠানো যাবে।');

    const buffer = await download();
    const space = await checkVaultSpace(user, buffer.length); // the declared size can be missing or wrong
    if (!space.ok) return reply(formatLimitMessage(space));

    const saved = await vault.saveAttachment(user.id, { buffer, originalName, caption: caption?.trim() || originalName, mimeType });
    return reply(`✅ *ডকুমেন্ট ভল্টে সংরক্ষিত হয়েছে!*\n\n` +
        `📄 *নাম / ক্যাপশন:* ${saved.caption}\n` +
        `📎 *ফাইল:* \`${saved.originalName}\`\n\n` +
        `💡 পরে এটি পেতে শুধু লিখবেন: *"আমার ${saved.caption} পাঠাও"*`);
}

// ---------------- TELEGRAM HANDLERS ----------------
const TELEGRAM_CHANNEL = { feature: 'telegram' };

async function downloadTelegramFile(fileId) {
    const res = await fetch(await telegramBot.getFileLink(fileId));
    if (!res.ok) throw new Error(`Telegram file download failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
}

telegramBot.on('message', msg => {
    if (msg.chat.type !== 'private') return; // accounts are personal, so groups are ignored (same as WhatsApp)
    // One message at a time per person, so limits cannot be bypassed by sending many at once
    withLock(`chat:tg:${msg.chat.id}`, () => handleTelegramMessage(msg)).catch(async err => {
        console.error('Telegram message error:', err.message);
        await telegramBot.sendMessage(msg.chat.id, '❌ সমস্যা হয়েছে, একটু পর আবার চেষ্টা করুন।').catch(() => {});
    });
});

async function handleTelegramMessage(msg) {
    const chatId = msg.chat.id;
    const senderName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.from?.username || 'Telegram User';
    const user = await usersService.getOrCreateUser({ platform: 'telegram', id: chatId, name: senderName });
    const reply = text => telegramBot.sendMessage(chatId, text, { parse_mode: 'Markdown' });

    const blocked = gateMessage(user);
    if (blocked !== null) return blocked ? reply(blocked) : undefined;

    const audio = msg.voice || msg.audio;
    if (audio) {
        return handleVoice(user, {
            platform: 'telegram', chatId, reply, channel: TELEGRAM_CHANNEL,
            mimeType: audio.mime_type || (msg.voice ? 'audio/ogg' : 'audio/mpeg'),
            size: audio.file_size || 0,
            download: () => downloadTelegramFile(audio.file_id)
        });
    }

    const file = msg.photo ? msg.photo[msg.photo.length - 1] : msg.document;
    if (file) {
        return handleFile(user, {
            reply, channel: TELEGRAM_CHANNEL,
            originalName: msg.photo ? 'telegram_photo.jpg' : (file.file_name || 'document'),
            caption: msg.caption,
            mimeType: msg.photo ? 'image/jpeg' : (file.mime_type || 'application/octet-stream'),
            size: file.file_size || 0,
            download: () => downloadTelegramFile(file.file_id)
        });
    }

    const text = msg.text ? msg.text.trim() : '';
    if (!text) return;

    if (text.startsWith('/start') || text.toLowerCase() === 'help') {
        return telegramBot.sendMessage(chatId,
            `👋 *স্বাগতম ${user.name}! আমি আপনার অল-ইন-ওয়ান AI পার্সোনাল অ্যাসিস্ট্যান্ট (SIUSHO)।*\n\n` +
            `🛡️ *আপনার জন্য সম্পূর্ণ আলাদা ও সুরক্ষিত প্রাইভেট স্পেস তৈরি করা হয়েছে।* আপনার কোনো তথ্য অন্য কারও সাথে শেয়ার হবে না।\n\n` +
            `নিচের কুইক বাটনগুলো দিয়ে সহজেই কাজ করতে পারেন অথবা সাধারণ ভাষায় লিখে বা *ভয়েস পাঠিয়ে* নির্দেশ দিতে পারেন! 👇` + signupHint(user),
            { parse_mode: 'Markdown', ...MAIN_MENU_KEYBOARD }
        );
    }

    const answer = await processUserCommand(text, 'telegram', chatId, user.id, TELEGRAM_CHANNEL);
    if (answer) return reply(answer);
}

/** Shown to people who only use the bot and have no web account yet */
function signupHint(user) {
    if (user.passwordHash || !publicUrl()) return '';
    return `\n\n🌐 ড্যাশবোর্ড ও প্যাকেজের জন্য অ্যাকাউন্ট খুলুন: ${publicUrl()}\nতারপর সেখানকার /link কোডটি এখানে পাঠালে সব ডেটা এক হয়ে যাবে।`;
}

// Handle Telegram Inline Keyboard Callbacks
telegramBot.on('callback_query', async (query) => {
    if (query.message?.chat?.type !== 'private') return;
    try {
        await withLock(`chat:tg:${query.message.chat.id}`, () => handleTelegramButton(query));
    } catch (err) {
        console.error('Callback query error:', err.message);
    }
});

async function handleTelegramButton(query) {
    const chatId = query.message.chat.id;
    const senderName = [query.from?.first_name, query.from?.last_name].filter(Boolean).join(' ') || query.from?.username || 'Telegram User';
    const user = await usersService.getOrCreateUser({ platform: 'telegram', id: chatId, name: senderName });
    const data = query.data;

    try {
        await telegramBot.answerCallbackQuery(query.id).catch(() => {}); // fails when the button is old

        const blocked = gateMessage(user);
        if (blocked !== null) return blocked ? telegramBot.sendMessage(chatId, blocked) : undefined;
        const allowed = await checkFeature(user, 'telegram');
        if (!allowed.ok && data !== 'btn_link') return telegramBot.sendMessage(chatId, formatLimitMessage(allowed));

        if (data === 'btn_fin_today') {
            return telegramBot.sendMessage(chatId, await finance.formatDailyReport(user.id), { parse_mode: 'Markdown' });
        }
        if (data === 'btn_fin_month') {
            return telegramBot.sendMessage(chatId, await finance.formatMonthlyReport(user.id), { parse_mode: 'Markdown' });
        }
        if (data === 'btn_dues') {
            return telegramBot.sendMessage(chatId, await dues.formatDuesList(user.id), { parse_mode: 'Markdown' });
        }
        if (data === 'btn_clients') {
            return telegramBot.sendMessage(chatId, await clients.formatClientList(user.id), { parse_mode: 'Markdown' });
        }
        if (data === 'btn_vault') {
            return telegramBot.sendMessage(chatId, await vault.listVaultFiles(user.id), { parse_mode: 'Markdown' });
        }
        if (data === 'btn_link') {
            const code = await usersService.generateLinkCode(user.id);
            return telegramBot.sendMessage(chatId,
                `🔗 *আপনার অ্যাকাউন্ট সিঙ্ক কোড:* 👉 \`${code}\` 👈\n\n` +
                `📱 *কীভাবে WhatsApp লিঙ্ক করবেন:*\n` +
                `আপনার WhatsApp থেকে এই বটকে লিখুন:\n` +
                `\`/link ${code}\`\n\n` +
                `⏱️ এই কোডটির মেয়াদ ১৫ মিনিট। লিঙ্ক করার সাথে সাথে আপনার WhatsApp ও Telegram-এর সমস্ত ডেটা এক হয়ে যাবে!`,
                { parse_mode: 'Markdown' }
            );
        }
        if (data === 'btn_profile') {
            let reply = `👤 *আপনার প্রোফাইল তথ্য:*\n━━━━━━━━━━━━━━━━━━━━━\n`;
            reply += `🆔 *ইউজার আইডি:* \`${user.id}\`\n`;
            reply += `📛 *নাম:* ${user.name}\n`;
            reply += `📱 *WhatsApp:* ${user.whatsappPhone ? user.whatsappPhone : (user.whatsappJid ? 'সংযুক্ত ✅' : 'সংযুক্ত নয় ❌')}\n`;
            reply += `🤖 *Telegram:* ${user.telegramChatId ? `সংযুক্ত ✅ (ID: ${user.telegramChatId})` : 'সংযুক্ত নয় ❌'}\n\n`;
            reply += `💡 অন্য ডিভাইস লিঙ্ক করতে লিখুন: \`/link\``;
            return telegramBot.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
        }
        if (data === 'btn_fin_delete') {
            const deleted = await finance.deleteLastTransaction(user.id);
            if (deleted) {
                return telegramBot.sendMessage(chatId, `🗑️ *শেষ খরচটি মুছে ফেলা হয়েছে!*\n${deleted.category}: ${deleted.amount} ৳ (${deleted.note || ''})`, { parse_mode: 'Markdown' });
            } else {
                return telegramBot.sendMessage(chatId, `❓ কোনো সাম্প্রতিক খরচ নেই।`);
            }
        }
        const NOT_FOUND = '❌ এই রিমাইন্ডারটি আপনার অ্যাকাউন্টের নয় বা পাওয়া যায়নি।';
        if (data.startsWith('done_')) {
            const id = data.slice('done_'.length);
            const done = id.startsWith('urg_')
                ? await urgent.closeTaskById(user.id, id)
                : await storage.markReminderDone(user.id, id);
            return telegramBot.sendMessage(chatId, done ? '✅ কাজটি সম্পন্ন হিসেবে চিহ্নিত করা হলো! অ্যালার্ম বন্ধ। 👍' : NOT_FOUND);
        }
        if (data.startsWith('snooze_')) {
            const id = data.slice('snooze_'.length);
            if (id.startsWith('urg_')) {
                const task = await urgent.snoozeTaskById(user.id, id, 10);
                return telegramBot.sendMessage(chatId, task ? `⏰ ১০ মিনিটের জন্য স্নুজ করা হলো!\n📝 বিষয়: ${task.title}` : NOT_FOUND);
            }
            const oldRem = await storage.getReminderById(user.id, id);
            if (!oldRem) return telegramBot.sendMessage(chatId, NOT_FOUND);
            const slots = await checkActiveReminders(user);
            if (!slots.ok) return telegramBot.sendMessage(chatId, formatLimitMessage(slots));
            const targetDate = new Date(Date.now() + 10 * 60 * 1000);
            const newReminder = {
                id: 'rem_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                userId: user.id,
                taskText: `${oldRem.taskText || 'রিমাইন্ডার'} (স্নুজ)`,
                targetDate: targetDate.toISOString(),
                humanReadableTime: targetDate.toLocaleString('en-US', { timeZone: DHAKA, hour12: true }),
                completed: false,
                createdAt: new Date().toISOString()
            };
            await storage.addReminder(newReminder);
            scheduleJob(newReminder);
            return telegramBot.sendMessage(chatId, `⏰ ১০ মিনিটের জন্য স্নুজ করা হলো!\n📝 বিষয়: ${newReminder.taskText}\n১০ মিনিট পর আবার মনে করিয়ে দেব।`);
        }
    } catch (err) {
        console.error('Callback query error:', err.message);
    }
}

// ---------------- WHATSAPP HANDLERS ----------------
/**
 * Every WhatsApp message lands here. `ownerId` is set when it arrived on a customer's own
 * connected number; it is then always that customer's account.
 */
function handleWhatsApp(incoming, ownerId = null) {
    const { client, from } = incoming;
    return withLock(`chat:wa:${ownerId || from}`, () => processWhatsApp(incoming, ownerId)).catch(async err => {
        console.error('WhatsApp message error:', err.message);
        await client.sendText(from, '❌ সমস্যা হয়েছে, একটু পর আবার চেষ্টা করুন।');
    });
}

async function processWhatsApp(incoming, ownerId) {
    const { client, from, phoneJid, name, type, text } = incoming;
    const reply = message => client.sendText(from, message);
    const isLink = type === 'text' && /^\/link[\s:]/.test(text);

    let user;
    if (ownerId) {
        user = await usersService.getUserById(ownerId);
        if (!user) return;
        if (isLink) {
            // The sender is not proven to be the owner until the code matches, so failures stay silent
            if (linkLimiter(`own:${ownerId}:${from}`) !== 'ok' || incoming.selfChat) return;
            const res = await usersService.linkAccountWithCode(text.split(/[\s:]+/)[1], 'whatsapp', from, phoneJid, ownerId);
            if (!res.success) return;
            await billing.startTrialIfEligible(res.user.id, res.identity);
            return reply('🎉 এই নম্বরটি আপনার মূল নম্বর হিসেবে যুক্ত হয়েছে! এখন থেকে এখান থেকেই বট ব্যবহার করুন, রিমাইন্ডারও এখানেই আসবে।');
        }
    } else {
        user = await usersService.getOrCreateUser({ platform: 'whatsapp', id: from, name, phoneJid });
    }

    const blocked = gateMessage(user);
    if (blocked !== null) return blocked ? reply(blocked) : undefined;

    const channel = { feature: ownerId ? 'whatsappOwn' : 'whatsappShared', client, phoneJid, ownerId };
    if (type === 'audio') {
        return handleVoice(user, { platform: 'whatsapp', chatId: from, mimeType: incoming.mimeType, size: incoming.size, download: incoming.download, reply, channel });
    }
    if (type === 'media') {
        return handleFile(user, { originalName: incoming.fileName, caption: text, mimeType: incoming.mimeType, size: incoming.size, download: incoming.download, reply, channel });
    }

    if (text === '/start') {
        return reply(`👋 *স্বাগতম ${user.name}! আমি আপনার অল-ইন-ওয়ান AI পার্সোনাল অ্যাসিস্ট্যান্ট (SIUSHO)।*\n\n` +
            `🛡️ *আপনার জন্য সম্পূর্ণ আলাদা ও নিরাপদ প্রাইভেট স্পেস তৈরি করা হয়েছে।*\n\n` +
            `আমি যা যা করতে পারি:\n` +
            `1️⃣ 💸 দৈনিক আয়-ব্যয় ট্র্যাকিং ও রাত ১০টায় রিপোর্ট\n` +
            `2️⃣ 🤝 দেনা-পাওনা ও বকেয়া খাতা ('দেনা পাওনার হিসাব')\n` +
            `3️⃣ 👤 ক্লায়েন্ট প্রজেক্ট ও ডেডলাইন ট্র্যাকিং\n` +
            `4️⃣ 🚨 ভাইভা/পরীক্ষার নাছোড়বান্দা অ্যালার্ম\n` +
            `5️⃣ 📂 ফাইল ভল্ট (ছবি/পিডিএফ সেভ ও রিকল)\n` +
            `6️⃣ 🔗 Telegram সিঙ্ক করতে লিখুন: \`/link\`\n` +
            `7️⃣ 🎙️ ভয়েস মেসেজ শুনে কাজ করা!\n\n` +
            `কোন সুবিধা পাবেন তা আপনার প্যাকেজের উপর নির্ভর করে।` + signupHint(user));
    }

    const answer = await processUserCommand(text, 'whatsapp', from, user.id, channel);
    if (answer) return reply(answer);
}

// ---------------- AUTOMATED MULTI-USER CRON SCHEDULES ----------------
async function getActiveUsers() {
    return (await usersService.getAllUsersAdmin()).filter(u => u.status !== 'suspended');
}

/** Dhaka time whatever the server clock says; an error is logged instead of crashing the bot */
function cron(rule, name, task) {
    schedule.scheduleJob({ rule, tz: DHAKA }, () => {
        Promise.resolve().then(task).catch(e => console.error(`[Cron ${name}]:`, e.message));
    });
}

// 1. Daily Finance Report at 10:00 PM (22:00 Dhaka Time) for each user
cron('0 22 * * *', 'daily-report', async () => {
    console.log('⏰ [Cron] Running Daily Finance Reports for all users (10:00 PM)...');
    for (const u of await getActiveUsers()) {
        const summary = await finance.getDailySummary(u.id);
        if (summary.items.length > 0) {
            const report = await finance.formatDailyReport(u.id);
            await sendUserNotification(u.id, `🌙 *রাত ১০টা: দিন শেষের আর্থিক হিসাব!*\n\n` + report);
        }
    }
});

// 2. Monthly Finance Report on the 1st of every month at 9:00 AM for each user
cron('0 9 1 * *', 'monthly-report', async () => {
    console.log('⏰ [Cron] Running Monthly Finance Reports for all users...');
    for (const u of await getActiveUsers()) {
        // The month that just ended: "yesterday" on the 1st
        const lastMonth = db.getDhakaMonthString(new Date(Date.now() - 24 * 3600 * 1000));
        if ((await finance.getMonthlySummary(u.id, lastMonth)).count === 0) continue;
        const report = await finance.formatMonthlyReport(u.id, lastMonth);
        await sendUserNotification(u.id, `🗓️ *নতুন মাসের শুরু: বিগত মাসের আর্থিক রিপোর্ট!*\n\n` + report);
    }
});

// 3. Morning Client Deadlines Briefing at 9:00 AM for each user
cron('0 9 * * *', 'client-briefing', async () => {
    console.log('⏰ [Cron] Running Morning Client Briefing for all users (9:00 AM)...');
    for (const u of await getActiveUsers()) {
        const pending = await clients.getPendingProjects(u.id);
        if (pending.length > 0) {
            const clientList = await clients.formatClientList(u.id);
            await sendUserNotification(u.id, `☀️ *শুভ সকাল! আজকের ক্লায়েন্ট প্রজেক্ট আপডেট:*\n\n` + clientList);
        }
    }
});

// 4. Urgent Nagging Alarm Checker (Every 1 minute)
cron('*/1 * * * *', 'urgent', async () => {
    const dueTasks = await urgent.getDueTasksAdmin();
    for (const t of dueTasks) {
        const keyboard = {
            reply_markup: {
                inline_keyboard: [
                    [
                        { text: '✅ সম্পন্ন (Done)', callback_data: `done_${t.id}` },
                        { text: '⏰ ১০ মিনিট পর (Snooze)', callback_data: `snooze_${t.id}` }
                    ]
                ]
            }
        };
        const msg = `🚨 *জরুরি সতর্কতা! (নাছোড়বান্দা অ্যালার্ম #${t.alertCount})*\n\n` +
                    `📝 *বিষয়:* ${t.title}\n` +
                    `⏰ *প্রথম সতর্কবার্তা ছিল:* ${new Date(t.firstAlertISO).toLocaleString('en-US', { timeZone: 'Asia/Dhaka', hour12: true })}\n` +
                    `🔁 আপনি সম্পন্ন না করা পর্যন্ত প্রতি ${t.repeatIntervalMins} মিনিট পর পর অ্যালার্ম বাজবে!\n\n` +
                    `💡 কাজ শেষ হলে বাটনে চাপ দিন অথবা লিখুন: *"Done"*`;
        await sendUserNotification(t.userId, msg, keyboard);
    }
});

// 5. Plan expiry: notices every morning, clean-up every hour
cron('0 10 * * *', 'expiry-notices', billing.sendExpiryNotices);
cron('5 * * * *', 'expiry-downgrade', async () => {
    await billing.downgradeExpired();
    await waOwn.syncAll();
});

async function main() {
    await db.waitForDatabase();
    if (process.env.NODE_ENV === 'production' && !db.isMongoConnected()) {
        // Running on local files here would split customer data in two. Exit so Docker retries.
        console.error('❌ MongoDB is not reachable. Stopping.');
        process.exit(1);
    }

    billing.setHooks({ notify: sendUserNotification, onPlanChanged: waOwn.sync });
    if (!process.env.TELEGRAM_BOT_USERNAME) {
        // Lets the customer panel show an "open Telegram" button without extra setup
        try { process.env.TELEGRAM_BOT_USERNAME = (await telegramBot.getMe()).username || ''; } catch (_) { /* button stays hidden */ }
    }
    serverApp.addErrorPages();
    await new Promise((resolve, reject) => {
        // HOST limits who can open the panel, e.g. 127.0.0.1 for this computer only
        const onListen = err => err ? reject(err) : resolve();
        if (process.env.HOST) serverApp.listen(PORT, process.env.HOST, onListen);
        else serverApp.listen(PORT, onListen);
    });
    console.log(`🌐 Web panel listening on port ${PORT}`);
    await telegramBot.startPolling();
    console.log('🤖 Telegram bot is listening');

    whatsapp.startMainWhatsApp({ onMessage: handleWhatsApp }).catch(e => console.error('[WhatsApp main]:', e.message));
    await restoreReminders();
    await waOwn.start({ onMessage: handleWhatsApp, notify: sendUserNotification });
    console.log('🚀 SIUSHO is running');
}

main().catch(err => {
    console.error('❌ Startup failed:', err);
    process.exit(1);
});
