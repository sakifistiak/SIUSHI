const sheetsService = require('./sheets');
const db = require('./db');

const COLLECTION = 'finance';

function assertUserId(userId) {
    if (!userId) throw new Error('userId required');
}

/**
 * Admin-only: fetch all transactions across all users
 */
async function getAllTransactionsAdmin() {
    return db.findMany(COLLECTION, {}, { sort: { createdAt: -1 } });
}

/**
 * User-scoped: fetch all transactions for a single user
 */
async function getUserTransactions(userId) {
    assertUserId(userId);
    return db.findMany(COLLECTION, { userId }, { sort: { createdAt: -1 } });
}

/**
 * Standardized High-Accuracy Transaction Adding
 */
async function addTransaction(userId, { type, amount, category, note }) {
    assertUserId(userId);
    const now = new Date();

    const dateStr = db.getDhakaDateString(now);
    const monthStr = db.getDhakaMonthString(now);

    const cleanAmountStr = db.bengaliToEnglishDigits(String(amount || '0')).replace(/[^0-9.]/g, '');
    const numAmount = Math.abs(parseFloat(cleanAmountStr) || 0);

    const item = {
        id: 'fin_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        userId,
        type: type === 'income' ? 'income' : 'expense',
        amount: numAmount,
        category: (category || (type === 'income' ? 'ইনকাম' : 'অন্যান্য খরচ')).trim(),
        note: (note || '').trim(),
        date: dateStr,
        month: monthStr,
        createdAt: now.toISOString()
    };

    await db.insertOne(COLLECTION, item);

    // Asynchronous non-blocking dispatch to Google Sheets webhook
    try {
        const usersService = require('./users');
        const user = await usersService.getUserById(userId);
        const settings = await usersService.getSettings();
        const { checkFeature } = require('./entitlements');
        const ownUrl = user?.googleSheetsWebhookUrl && (await checkFeature(user, 'sheetsSync')).ok ? user.googleSheetsWebhookUrl : null;
        const webhookUrl = ownUrl || settings.googleSheetsWebhookUrl || process.env.GOOGLE_SHEETS_WEBHOOK_URL;
        if (webhookUrl) {
            sheetsService.syncTransactionToSheet(item, user, webhookUrl).catch(e => {
                console.warn('[Sheets Sync Background]:', e.message);
            });
        }
    } catch (e) {
        // Non-blocking
    }

    return item;
}

async function updateLastTransaction(userId, fields) {
    assertUserId(userId);
    const last = await db.findOne(COLLECTION, { userId }, { sort: { createdAt: -1 } });
    if (!last) return null;

    const updates = { updatedAt: new Date().toISOString() };
    if (fields.amount !== undefined && fields.amount !== null) {
        const cleanAmt = db.bengaliToEnglishDigits(String(fields.amount)).replace(/[^0-9.]/g, '');
        const parsed = parseFloat(cleanAmt);
        if (parsed > 0) updates.amount = parsed;
    }
    if (fields.category) {
        updates.category = fields.category.trim();
    }
    if (fields.note !== undefined) {
        updates.note = fields.note.trim();
    }
    if (fields.type) {
        updates.type = fields.type;
    }

    await db.updateOne(COLLECTION, { id: last.id, userId }, { $set: updates });
    return { ...last, ...updates };
}

async function deleteLastTransaction(userId) {
    assertUserId(userId);
    const last = await db.findOne(COLLECTION, { userId }, { sort: { createdAt: -1 } });
    if (!last) return null;

    const res = await db.deleteOne(COLLECTION, { id: last.id, userId });
    return res.deletedCount > 0 ? last : null;
}

/**
 * High-Accuracy Daily Summary (strictly scoped by userId + Dhaka Date String)
 */
async function getDailySummary(userId, targetDateStr) {
    assertUserId(userId);
    const date = targetDateStr || db.getDhakaDateString(new Date());
    const dayItems = await db.findMany(COLLECTION, { userId, date }, { sort: { createdAt: 1 } });

    let totalIncome = 0;
    let totalExpense = 0;
    const categoryBreakdown = {};

    dayItems.forEach(t => {
        const amt = parseFloat(t.amount) || 0;
        if (t.type === 'income') {
            totalIncome += amt;
        } else {
            totalExpense += amt;
            categoryBreakdown[t.category] = (categoryBreakdown[t.category] || 0) + amt;
        }
    });

    return {
        date,
        totalIncome,
        totalExpense,
        balance: totalIncome - totalExpense,
        count: dayItems.length,
        items: dayItems,
        categoryBreakdown
    };
}

/**
 * High-Accuracy Monthly Summary (strictly scoped by userId + Dhaka Month String)
 */
async function getMonthlySummary(userId, targetMonthStr) {
    assertUserId(userId);
    const month = targetMonthStr || db.getDhakaMonthString(new Date());
    const monthItems = await db.findMany(COLLECTION, { userId, month }, { sort: { createdAt: 1 } });

    let totalIncome = 0;
    let totalExpense = 0;
    const categoryBreakdown = {};

    monthItems.forEach(t => {
        const amt = parseFloat(t.amount) || 0;
        if (t.type === 'income') {
            totalIncome += amt;
        } else {
            totalExpense += amt;
            categoryBreakdown[t.category] = (categoryBreakdown[t.category] || 0) + amt;
        }
    });

    return {
        month,
        totalIncome,
        totalExpense,
        savings: totalIncome - totalExpense,
        count: monthItems.length,
        categoryBreakdown
    };
}

async function formatDailyReport(userId, targetDateStr) {
    assertUserId(userId);
    const summary = await getDailySummary(userId, targetDateStr);
    let msg = `*আজকের আর্থিক হিসাব (${summary.date})*\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `*মোট আয়:* ${summary.totalIncome.toLocaleString('en-US')} ৳\n`;
    msg += `*মোট ব্যয়:* ${summary.totalExpense.toLocaleString('en-US')} ৳\n`;
    const balanceSign = summary.balance >= 0 ? '+' : '';
    msg += `*আজকের নেট ব্যালেন্স:* ${balanceSign}${summary.balance.toLocaleString('en-US')} ৳\n`;

    if (summary.items.length > 0) {
        msg += `\n*লেনদেনের বিবরণ:*\n`;
        summary.items.forEach((item, idx) => {
            const tag = item.type === 'income' ? '[আয়]' : '[ব্যয়]';
            const sign = item.type === 'income' ? '+' : '-';
            msg += `${idx + 1}. ${tag} ${item.category}: ${sign}${item.amount.toLocaleString('en-US')} ৳ ${item.note ? `(${item.note})` : ''}\n`;
        });
    } else {
        msg += `\n(আজ কোনো লেনদেন রেকর্ড করা হয়নি)\n`;
    }

    return msg;
}

async function formatMonthlyReport(userId, targetMonthStr) {
    assertUserId(userId);
    const summary = await getMonthlySummary(userId, targetMonthStr);
    let msg = `*মাসিক আর্থিক সারসংক্ষেপ (${summary.month})*\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `*পুরো মাসের মোট আয়:* ${summary.totalIncome.toLocaleString('en-US')} ৳\n`;
    msg += `*পুরো মাসের মোট ব্যয়:* ${summary.totalExpense.toLocaleString('en-US')} ৳\n`;
    const sign = summary.savings >= 0 ? '+' : '';
    msg += `*মোট সঞ্চয় (Savings):* ${sign}${summary.savings.toLocaleString('en-US')} ৳\n\n`;

    const cats = Object.entries(summary.categoryBreakdown);
    if (cats.length > 0) {
        msg += `*খাতভিত্তিক খরচের তালিকা:*\n`;
        cats.forEach(([cat, amt]) => {
            msg += `• ${cat}: ${amt.toLocaleString('en-US')} ৳\n`;
        });
    }

    return msg;
}

/**
 * Fast Rule-Based Quick Parser for Daily Income & Expenses (0ms latency)
 */
function parseQuickFinance(text) {
    if (!text) return null;
    const clean = db.bengaliToEnglishDigits(text.trim());

    const incomeMatch = clean.match(/(?:ইনকাম|income|বেতন|salary|পেলেন|পেলাম|দিলো|dilam|pelam|লাভ)\s*(?:হলো|হল|হয়েছে)?\s*(\d+(?:\.\d+)?)\s*(?:টাকা|tk|taka)?/i) ||
                        clean.match(/(\d+(?:\.\d+)?)\s*(?:টাকা|tk|taka)?\s*(?:ইনকাম|income|বেতন|salary|পেলাম|pelam)/i);

    if (incomeMatch) {
        const amount = parseFloat(incomeMatch[1]);
        if (amount > 0) {
            const note = clean.replace(incomeMatch[0], '').trim();
            return { type: 'income', amount, category: 'ইনকাম', note };
        }
    }

    const expMatch = clean.match(/^([a-zA-Z\u0980-\u09FF\s]{2,18}?)\s*(\d+(?:\.\d+)?)\s*(?:টাকা|tk|taka)?(?:\s*(?:খরচ|khoroch|diyechi|দিলাম|দিচি))?$/i);
    if (expMatch && !/^(সকাল|দুপুর|রাত|মিনিট|ঘণ্টা|দিন|bar|বার|কাল|আজ|পরশু)/i.test(expMatch[1])) {
        const cat = expMatch[1].trim();
        const amount = parseFloat(expMatch[2]);
        if (amount > 0) {
            return { type: 'expense', amount, category: cat, note: '' };
        }
    }

    const expMatch2 = clean.match(/^(\d+(?:\.\d+)?)\s*(?:টাকা|tk|taka)\s*(?:খরচ|khoroch)?\s*(.+)$/i);
    if (expMatch2) {
        const amount = parseFloat(expMatch2[1]);
        const cat = expMatch2[2].trim();
        if (amount > 0) {
            return { type: 'expense', amount, category: cat, note: '' };
        }
    }

    return null;
}

module.exports = {
    getAllTransactionsAdmin,
    getUserTransactions,
    addTransaction,
    updateLastTransaction,
    deleteLastTransaction,
    getDailySummary,
    getMonthlySummary,
    formatDailyReport,
    formatMonthlyReport,
    parseQuickFinance
};
