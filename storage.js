const fs = require('fs');
const path = require('path');
const db = require('./services/db');

const DB_FILE = path.join(__dirname, 'data.json');
const REMINDERS_COL = 'reminders';

function assertUserId(userId) {
    if (!userId) throw new Error('userId required');
}

function normalizePhoneNumber(input) {
    if (!input) return '';
    let clean = String(input).replace(/[^0-9]/g, '');
    if (clean.length === 11 && clean.startsWith('01')) {
        clean = '88' + clean;
    }
    return clean;
}

function loadLegacyMeta() {
    if (!fs.existsSync(DB_FILE)) {
        return { telegramChatId: null, whatsappChatId: null, authorizedWhatsApp: [] };
    }
    try {
        const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
        if (!data.users) return { telegramChatId: null, whatsappChatId: null, authorizedWhatsApp: [] };
        if (!data.users.authorizedWhatsApp) data.users.authorizedWhatsApp = [];
        return data.users;
    } catch (e) {
        return { telegramChatId: null, whatsappChatId: null, authorizedWhatsApp: [] };
    }
}

function saveLegacyMeta(usersMeta) {
    let existing = { users: usersMeta, reminders: [] };
    if (fs.existsSync(DB_FILE)) {
        try { existing = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')); } catch (_) {}
    }
    existing.users = usersMeta;
    fs.writeFileSync(DB_FILE, JSON.stringify(existing, null, 2));
}

function getUsers() {
    return loadLegacyMeta();
}

function getAuthorizedNumbers() {
    const users = loadLegacyMeta();
    const envNumbers = (process.env.AUTHORIZED_NUMBERS || '')
        .split(',')
        .map(n => normalizePhoneNumber(n))
        .filter(Boolean);

    const botNum = normalizePhoneNumber(process.env.BOT_PHONE_NUMBER || '');
    const list = users.authorizedWhatsApp || [];

    const set = new Set([...list, ...envNumbers]);
    if (botNum) set.add(botNum);
    return Array.from(set);
}

function isAdminTelegram(chatId) {
    const adminChatId = (process.env.ADMIN_TELEGRAM_CHAT_ID || '').trim();
    if (!adminChatId || chatId === undefined || chatId === null) return false;
    return String(chatId).trim() === adminChatId;
}

function isAdminWhatsApp(from) {
    const adminWa = normalizePhoneNumber(process.env.ADMIN_WHATSAPP_NUMBER || '');
    if (!adminWa || !from) return false;
    const fromClean = normalizePhoneNumber(String(from).split('@')[0].split(':')[0]);
    return fromClean === adminWa;
}

function isAdminSender(platform, senderId) {
    if (platform === 'telegram') return isAdminTelegram(senderId);
    if (platform === 'whatsapp') return isAdminWhatsApp(senderId);
    return false;
}

function addAuthorizedNumber(rawNumber, actor = null) {
    if (actor && !isAdminSender(actor.platform, actor.id)) {
        return null;
    }
    const clean = normalizePhoneNumber(rawNumber);
    if (!clean || clean.length < 8) return null;

    const users = loadLegacyMeta();
    if (!users.authorizedWhatsApp.includes(clean)) {
        users.authorizedWhatsApp.push(clean);
        saveLegacyMeta(users);
    }
    return clean;
}

function removeAuthorizedNumber(rawNumber, actor = null) {
    if (actor && !isAdminSender(actor.platform, actor.id)) {
        return false;
    }
    const clean = normalizePhoneNumber(rawNumber);
    if (!clean) return false;

    const users = loadLegacyMeta();
    const idx = users.authorizedWhatsApp.indexOf(clean);
    if (idx !== -1) {
        users.authorizedWhatsApp.splice(idx, 1);
        saveLegacyMeta(users);
        return true;
    }
    return false;
}

function isWhatsAppAuthorized(from) {
    if (!from || from.endsWith('@g.us')) return false;

    const users = loadLegacyMeta();
    const authorizedList = getAuthorizedNumbers();
    const botNum = normalizePhoneNumber(process.env.BOT_PHONE_NUMBER || '');
    const fromClean = from.split('@')[0].split(':')[0];

    if (users.whatsappChatId) {
        const primaryClean = users.whatsappChatId.split('@')[0].split(':')[0];
        if (from === users.whatsappChatId || fromClean === primaryClean) return true;
    }
    if (botNum && fromClean === botNum) return true;
    for (const num of authorizedList) {
        if (fromClean === num || from.startsWith(num)) return true;
    }
    if (!users.whatsappChatId && authorizedList.length === 0) return true;

    return false;
}

function formatAuthorizedNumbersList() {
    const list = getAuthorizedNumbers();
    const users = loadLegacyMeta();
    const primary = users.whatsappChatId ? users.whatsappChatId.split('@')[0] : (process.env.BOT_PHONE_NUMBER || 'সেট করা নেই');

    let text = `📱 *অনুমোদিত WhatsApp নম্বরসমূহ:*\n━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `👑 *মূল নম্বর (Primary):* \`${primary}\`\n\n`;

    const secondaries = list.filter(n => n !== primary && n !== normalizePhoneNumber(primary));
    if (secondaries.length === 0) {
        text += `ℹ️ কোনো সেকেন্ডারি নম্বর এখনো যোগ করা হয়নি।\n\n💡 *নম্বর যোগ করতে লিখুন:*\n\`নম্বর যোগ করো 017xxxxxxxx\`\nবা ড্যাশবোর্ড থেকে সহজেই যোগ করতে পারেন।`;
    } else {
        text += `👥 *অনুমোদিত সেকেন্ডারি নম্বরসমূহ (${secondaries.length}টি):*\n`;
        secondaries.forEach((num, i) => {
            text += `${i + 1}. \`${num}\`\n`;
        });
        text += `\n💡 *মুছে ফেলতে লিখুন:* \`নম্বর মুছে ফেলো 017xxxxxxxx\``;
    }

    return text;
}

/**
 * Per-document Reminder Operations (strictly isolated by userId)
 */
async function addReminder(reminder) {
    assertUserId(reminder && reminder.userId);
    await db.insertOne(REMINDERS_COL, reminder);
    return reminder;
}

/**
 * Scheduler-only: fetch all pending reminders across all users on server startup
 */
async function getPendingRemindersAdmin() {
    return db.findMany(REMINDERS_COL, { completed: false }, { sort: { targetDate: 1 } });
}

async function getRemindersByUser(userId) {
    assertUserId(userId);
    return db.findMany(REMINDERS_COL, { userId, completed: false }, { sort: { targetDate: 1 } });
}

async function getReminderById(userId, id) {
    assertUserId(userId);
    if (!id) return null;
    return db.findOne(REMINDERS_COL, { id, userId });
}

/**
 * Scheduler-only: the current state of a reminder when its alarm fires
 */
async function getReminderByIdAdmin(id) {
    return db.findOne(REMINDERS_COL, { id });
}

async function getLastReminderByUser(userId) {
    assertUserId(userId);
    return db.findOne(REMINDERS_COL, { userId }, { sort: { createdAt: -1 } });
}

async function markReminderDone(userId, id) {
    assertUserId(userId);
    if (!id) return false;
    const res = await db.updateOne(REMINDERS_COL, { id, userId }, { $set: { completed: true } });
    return res.matchedCount > 0;
}

async function cancelReminder(id, userId) {
    assertUserId(userId);
    if (!id) return null;
    const item = await db.findOne(REMINDERS_COL, { id, userId });
    if (!item) return null;
    await db.updateOne(REMINDERS_COL, { id, userId }, { $set: { completed: true, cancelled: true } });
    return { ...item, completed: true, cancelled: true };
}

module.exports = {
    getUsers,
    getAuthorizedNumbers,
    addAuthorizedNumber,
    removeAuthorizedNumber,
    isWhatsAppAuthorized,
    formatAuthorizedNumbersList,
    isAdminTelegram,
    isAdminWhatsApp,
    isAdminSender,
    normalizePhoneNumber,
    addReminder,
    getPendingRemindersAdmin,
    getRemindersByUser,
    getReminderById,
    getReminderByIdAdmin,
    getLastReminderByUser,
    markReminderDone,
    cancelReminder
};
