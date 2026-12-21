const crypto = require('crypto');
const db = require('./db');

async function createSession({ userId, type, ip = '', userAgent = '', maxAgeMs }) {
    if (!userId) throw new Error('userId required');
    const now = Date.now();
    const defaultMaxAge = type === 'admin'
        ? 7 * 24 * 3600 * 1000
        : 30 * 24 * 3600 * 1000;
    const ttl = maxAgeMs || defaultMaxAge;

    const session = {
        token: crypto.randomBytes(32).toString('hex'),
        userId: String(userId),
        type: type === 'admin' ? 'admin' : 'user',
        csrfToken: crypto.randomBytes(32).toString('hex'),
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + ttl), // BSON Date for MongoDB TTL index
        ip: String(ip || ''),
        userAgent: String(userAgent || '').slice(0, 300)
    };

    await db.insertOne('sessions', session);
    return session;
}

async function getSession(token, expectedType = null) {
    if (!token || typeof token !== 'string') return null;
    const session = await db.findOne('sessions', { token });
    if (!session) return null;

    if (!session.expiresAt || new Date(session.expiresAt).getTime() <= Date.now()) {
        await deleteSession(token);
        return null;
    }

    if (expectedType && session.type !== expectedType) {
        return null;
    }

    return session;
}

async function deleteSession(token) {
    if (!token) return false;
    const res = await db.deleteOne('sessions', { token });
    return res.deletedCount > 0;
}

async function deleteUserSessions(userId) {
    if (!userId) throw new Error('userId required');
    const res = await db.deleteMany('sessions', { userId: String(userId) });
    return res.deletedCount;
}

function verifyCsrfToken(session, candidate) {
    if (!session || !session.csrfToken || !candidate || typeof candidate !== 'string') {
        return false;
    }
    const a = Buffer.from(session.csrfToken, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

module.exports = {
    createSession,
    getSession,
    deleteSession,
    deleteUserSessions,
    verifyCsrfToken
};
