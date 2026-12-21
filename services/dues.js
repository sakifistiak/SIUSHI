const db = require('./db');

const COLLECTION = 'dues';

function assertUserId(userId) {
    if (!userId) throw new Error('userId required');
}

async function addDue(userId, { type, personName, amount, note }) {
    assertUserId(userId);
    const cleanAmountStr = db.bengaliToEnglishDigits(String(amount || '0')).replace(/[^0-9.]/g, '');
    const item = {
        id: 'due_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        userId,
        type: type === 'payable' ? 'payable' : 'receivable',
        personName: (personName || 'ব্যক্তি').trim(),
        amount: Math.abs(parseFloat(cleanAmountStr) || 0),
        note: (note || '').trim(),
        status: 'pending',
        createdAt: new Date().toISOString()
    };
    await db.insertOne(COLLECTION, item);
    return item;
}

async function settleDue(userId, query) {
    assertUserId(userId);
    const clean = (query || '').toLowerCase().trim();
    const active = await getActiveDues(userId);
    const item = active.find(d => d.id === clean || d.personName.toLowerCase().includes(clean));
    if (!item) return null;

    const settledAt = new Date().toISOString();
    await db.updateOne(COLLECTION, { id: item.id, userId }, { $set: { status: 'settled', settledAt } });
    return { ...item, status: 'settled', settledAt };
}

async function getActiveDues(userId) {
    assertUserId(userId);
    return db.findMany(COLLECTION, { userId, status: 'pending' }, { sort: { createdAt: -1 } });
}

async function formatDuesList(userId) {
    assertUserId(userId);
    const active = await getActiveDues(userId);
    if (active.length === 0) {
        return `🎉 আপনার বর্তমানে কারো কাছে কোনো দেনা বা পাওনা বাকি নেই! খাতা একদম পরিষ্কার।`;
    }

    const receivables = active.filter(d => d.type === 'receivable');
    const payables = active.filter(d => d.type === 'payable');

    let totalReceivable = 0;
    let totalPayable = 0;

    let msg = `🤝 *দেনা-পাওনা ও বকেয়া খাতা:*\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

    if (receivables.length > 0) {
        msg += `🟢 *আপনি যাদের কাছে টাকা পাবেন (পাওনা):*\n`;
        receivables.forEach((d, idx) => {
            totalReceivable += d.amount;
            msg += `${idx + 1}. 👤 *${d.personName}:* ${d.amount.toLocaleString('en-US')} ৳ ${d.note ? `(${d.note})` : ''}\n`;
        });
        msg += `👉 *মোট পাওনা:* ${totalReceivable.toLocaleString('en-US')} ৳\n\n`;
    }

    if (payables.length > 0) {
        msg += `🔴 *আপনাকে যাদের টাকা দিতে হবে (দেনা):*\n`;
        payables.forEach((d, idx) => {
            totalPayable += d.amount;
            msg += `${idx + 1}. 👤 *${d.personName}:* ${d.amount.toLocaleString('en-US')} ৳ ${d.note ? `(${d.note})` : ''}\n`;
        });
        msg += `👉 *মোট দেনা:* ${totalPayable.toLocaleString('en-US')} ৳\n\n`;
    }

    const net = totalReceivable - totalPayable;
    const netSign = net >= 0 ? '+' : '';
    msg += `💰 *নেট হিসাব:* ${netSign}${net.toLocaleString('en-US')} ৳\n`;
    msg += `💡 কোনো বকেয়া শোধ হলে লিখুন: *"পরিশোধ [ব্যক্তির নাম]"*`;

    return msg;
}

module.exports = {
    addDue,
    settleDue,
    getActiveDues,
    formatDuesList
};
