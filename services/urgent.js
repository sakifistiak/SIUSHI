const db = require('./db');

const COLLECTION = 'urgent';

function assertUserId(userId) {
    if (!userId) throw new Error('userId required');
}

async function addUrgentTask(userId, { title, firstAlertISO, repeatIntervalMins }) {
    assertUserId(userId);
    const interval = Math.max(parseInt(repeatIntervalMins, 10) || 15, 2);
    const item = {
        id: 'urg_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        userId,
        title: title || 'জরুরি কাজ / পরীক্ষা',
        firstAlertISO,
        nextAlertISO: firstAlertISO,
        repeatIntervalMins: interval,
        alertCount: 0,
        status: 'active',
        createdAt: new Date().toISOString()
    };
    await db.insertOne(COLLECTION, item);
    return item;
}

async function confirmUrgentTask(userId, query) {
    assertUserId(userId);
    const activeTasks = await getActiveTasks(userId);
    if (activeTasks.length === 0) return null;

    let target = null;
    if (query && query.trim() !== 'done' && query.trim() !== 'শেষ' && query.trim() !== 'completed') {
        const clean = query.toLowerCase().trim();
        target = activeTasks.find(t => t.id === clean || t.title.toLowerCase().includes(clean)) || null;
    }
    if (!target) {
        target = activeTasks[0];
    }

    const confirmedAt = new Date().toISOString();
    await db.updateOne(COLLECTION, { id: target.id, userId }, { $set: { status: 'confirmed', confirmedAt } });
    return { ...target, status: 'confirmed', confirmedAt };
}

async function closeTaskById(userId, id) {
    assertUserId(userId);
    const res = await db.updateOne(COLLECTION, { id, userId, status: 'active' }, { $set: { status: 'confirmed', confirmedAt: new Date().toISOString() } });
    return res.matchedCount > 0;
}

async function snoozeTaskById(userId, id, minutes) {
    assertUserId(userId);
    const task = await db.findOne(COLLECTION, { id, userId, status: 'active' });
    if (!task) return null;
    const nextAlertISO = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    await db.updateOne(COLLECTION, { id, userId }, { $set: { nextAlertISO } });
    return { ...task, nextAlertISO };
}

/**
 * Scheduler-only (system-wide): find active urgent tasks due right now and advance nextAlertISO
 */
async function getDueTasksAdmin() {
    const active = await db.findMany(COLLECTION, { status: 'active' });
    const now = Date.now();
    const due = [];

    for (const t of active) {
        if (new Date(t.nextAlertISO).getTime() <= now) {
            const alertCount = (t.alertCount || 0) + 1;
            const nextAlertISO = new Date(now + t.repeatIntervalMins * 60 * 1000).toISOString();
            await db.updateOne(
                COLLECTION,
                { id: t.id, userId: t.userId },
                { $set: { alertCount, nextAlertISO } }
            );
            due.push({ ...t, alertCount, nextAlertISO });
        }
    }

    return due;
}

async function getActiveTasks(userId) {
    assertUserId(userId);
    return db.findMany(COLLECTION, { userId, status: 'active' }, { sort: { createdAt: 1 } });
}

module.exports = {
    addUrgentTask,
    confirmUrgentTask,
    closeTaskById,
    snoozeTaskById,
    getDueTasksAdmin,
    getActiveTasks
};
