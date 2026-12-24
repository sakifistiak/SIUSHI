const db = require('./db');

const COLLECTION = 'usage';

async function incrementAI(userId, count = 1) {
    if (!userId) throw new Error('userId required');
    await db.updateOne(COLLECTION, { userId, month: db.getDhakaMonthString() }, { $inc: { aiMessages: count } }, { upsert: true });
}

/** Usage for the current Dhaka month, so it starts from zero on the 1st by itself */
async function getAIUsed(userId) {
    if (!userId) throw new Error('userId required');
    const doc = await db.findOne(COLLECTION, { userId, month: db.getDhakaMonthString() });
    return doc?.aiMessages || 0;
}

async function getAllAIUsedAdmin() {
    const docs = await db.findMany(COLLECTION, { month: db.getDhakaMonthString() });
    return Object.fromEntries(docs.map(d => [d.userId, d.aiMessages || 0]));
}

module.exports = { incrementAI, getAIUsed, getAllAIUsedAdmin };
