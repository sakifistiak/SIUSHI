const db = require('./db');

const COLLECTION = 'clients';

function assertUserId(userId) {
    if (!userId) throw new Error('userId required');
}

async function addProject(userId, { clientName, projectTask, deadlineISO, fee }) {
    assertUserId(userId);
    const item = {
        id: 'cp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        userId,
        clientName: clientName || 'ক্লায়েন্ট',
        projectTask: projectTask || 'প্রজেক্ট কাজ',
        deadlineISO: deadlineISO,
        deadlineReadable: new Date(deadlineISO).toLocaleString('en-US', { timeZone: 'Asia/Dhaka', hour12: true }),
        fee: fee || '',
        status: 'pending',
        createdAt: new Date().toISOString()
    };
    await db.insertOne(COLLECTION, item);
    return item;
}

async function getPendingProjects(userId) {
    assertUserId(userId);
    return db.findMany(COLLECTION, { userId, status: 'pending' }, { sort: { createdAt: -1 } });
}

async function markProjectDone(userId, query) {
    assertUserId(userId);
    const clean = (query || '').toLowerCase().trim();
    const pending = await getPendingProjects(userId);
    const item = pending.find(p =>
        p.id === clean ||
        p.clientName.toLowerCase().includes(clean) ||
        p.projectTask.toLowerCase().includes(clean)
    );
    if (!item) return null;

    const completedAt = new Date().toISOString();
    await db.updateOne(COLLECTION, { id: item.id, userId }, { $set: { status: 'completed', completedAt } });
    return { ...item, status: 'completed', completedAt };
}

async function formatClientList(userId) {
    assertUserId(userId);
    const pending = await getPendingProjects(userId);
    if (pending.length === 0) {
        return `🎉 আপনার বর্তমানে কোনো পেন্ডিং ক্লায়েন্ট প্রজেক্ট নেই! সব কাজ শেষ।`;
    }

    let msg = `📋 *চলমান ক্লায়েন্ট প্রজেক্ট ও ডেডলাইনের তালিকা:*\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    pending.forEach((p, idx) => {
        const diffDays = Math.ceil((new Date(p.deadlineISO).getTime() - Date.now()) / (1000 * 3600 * 24));
        let urgency = '';
        if (diffDays < 0) urgency = '⚠️ (ডেডলাইন পার হয়ে গেছে!)';
        else if (diffDays === 0) urgency = '🚨 (আজকেই ডেডলাইন!)';
        else if (diffDays <= 2) urgency = `⏳ (বাকি আছে মাত্র ${diffDays} দিন!)`;
        else urgency = `🗓️ (বাকি ${diffDays} দিন)`;

        msg += `${idx + 1}. 👤 *ক্লায়েন্ট:* ${p.clientName}\n`;
        msg += `   📝 *কাজ:* ${p.projectTask}\n`;
        msg += `   ⏰ *ডেলিভারি:* ${p.deadlineReadable} ${urgency}\n`;
        if (p.fee) msg += `   💵 *বাজেট/ফি:* ${p.fee}\n`;
        msg += `\n`;
    });

    msg += `💡 কোনো কাজ শেষ হলে লিখুন: *"কাজ শেষ [ক্লায়েন্টের নাম]"*`;
    return msg;
}

module.exports = {
    addProject,
    getPendingProjects,
    markProjectDone,
    formatClientList
};
