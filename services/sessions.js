const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SESSIONS_PATH = path.join(__dirname, '..', 'data', 'sessions.json');

function ensureDir() {
    const dir = path.dirname(SESSIONS_PATH);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function loadSessions() {
    ensureDir();
    if (!fs.existsSync(SESSIONS_PATH)) {
        return [];
    }
    try {
        const data = JSON.parse(fs.readFileSync(SESSIONS_PATH, 'utf-8'));
        return Array.isArray(data) ? data : [];
    } catch (e) {
        return [];
    }
}

function saveSessions(sessions) {
    ensureDir();
    fs.writeFileSync(SESSIONS_PATH, JSON.stringify(sessions, null, 2));
    try {
        const db = require('./db');
        if (db.isMongoConnected()) {
            db.saveCollection('sessions', sessions).catch(() => {});
        }
    } catch (e) {}
}

function createSession({ userId, type, ip = '', userAgent = '', maxAgeMs }) {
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
        expiresAt: new Date(now + ttl).toISOString(),
        ip: String(ip || ''),
        userAgent: String(userAgent || '').slice(0, 300)
    };

    // Prune expired sessions while saving
    const sessions = loadSessions().filter(s => s && s.expiresAt && new Date(s.expiresAt).getTime() > now);
    sessions.push(session);
    saveSessions(sessions);
    return session;
}

function getSession(token, expectedType = null) {
    if (!token || typeof token !== 'string') return null;
    const sessions = loadSessions();
    const now = Date.now();
    const session = sessions.find(s => s && s.token === token);
    if (!session) return null;

    if (!session.expiresAt || new Date(session.expiresAt).getTime() <= now) {
        deleteSession(token);
        return null;
    }

    if (expectedType && session.type !== expectedType) {
        return null;
    }

    return session;
}

function deleteSession(token) {
    if (!token) return false;
    const sessions = loadSessions();
    const filtered = sessions.filter(s => s && s.token !== token);
    if (filtered.length !== sessions.length) {
        saveSessions(filtered);
        return true;
    }
    return false;
}

function deleteUserSessions(userId) {
    if (!userId) return 0;
    const target = String(userId);
    const sessions = loadSessions();
    const filtered = sessions.filter(s => s && s.userId !== target);
    const removed = sessions.length - filtered.length;
    if (removed > 0) {
        saveSessions(filtered);
    }
    return removed;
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
