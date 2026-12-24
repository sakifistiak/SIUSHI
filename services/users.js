const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { withLock } = require('./lock');

const USERS_COL = 'users';
const LINK_CODES_COL = 'linkCodes';
const SETTINGS_COL = 'settings';
const BCRYPT_ROUNDS = 10;
const MIN_PASSWORD_LENGTH = 8;

const DEFAULT_SETTINGS = {
    adminUsername: process.env.ADMIN_USERNAME || 'admin',
    adminPasswordHash: process.env.ADMIN_PASSWORD ? bcrypt.hashSync(process.env.ADMIN_PASSWORD, BCRYPT_ROUNDS) : '',
    registrationOpen: true,
    pricing: {
        free: { name: 'Free Trial', price: 0, period: '30 দিন', active: true },
        pro: { name: 'Pro Executive', price: 299, period: 'মাসিক', active: true },
        business: { name: 'Business VIP', price: 799, period: 'মাসিক', active: true }
    }
};

function legacySha256Hash(password) {
    if (!password) return '';
    return crypto.createHash('sha256').update(password + '_siusho_salt_2026').digest('hex');
}

function safeEqualStrings(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
}

function hashPassword(password) {
    if (!password) return '';
    return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

function verifyPasswordWithMigration(password, storedHash) {
    if (!password || !storedHash) {
        return { match: false, needsRehash: false };
    }
    if (storedHash.startsWith('$2')) {
        return { match: bcrypt.compareSync(password, storedHash), needsRehash: false };
    }
    const legacy = legacySha256Hash(password);
    if (safeEqualStrings(legacy, storedHash)) {
        return { match: true, needsRehash: true };
    }
    return { match: false, needsRehash: false };
}

function normalizePhone(input) {
    if (!input) return '';
    let clean = String(input).replace(/[^0-9]/g, '');
    if (clean.length === 11 && clean.startsWith('01')) {
        clean = '88' + clean;
    }
    return clean;
}

if (!process.env.ADMIN_PASSWORD) {
    console.warn('⚠️ [Security Warning] ADMIN_PASSWORD env is not set. Admin login will be disabled unless a password hash is already configured.');
}

async function getSettings() {
    const doc = await db.findOne(SETTINGS_COL, { _id: 'config' });
    if (doc) {
        const clean = { ...DEFAULT_SETTINGS, ...doc };
        delete clean._id;
        return clean;
    }
    return { ...DEFAULT_SETTINGS, pricing: { ...DEFAULT_SETTINGS.pricing } };
}

async function updateSettings(updates) {
    const current = await getSettings();
    const next = { ...current, ...updates };
    if (updates.adminPassword) {
        next.adminPasswordHash = hashPassword(updates.adminPassword);
        delete next.adminPassword;
    }
    delete next._id;
    await db.updateOne(SETTINGS_COL, { _id: 'config' }, { $set: next }, { upsert: true });
    return next;
}

async function authenticateAdmin(username, password) {
    if (!username || !password) return false;
    const settings = await getSettings();
    const envUser = process.env.ADMIN_USERNAME || settings.adminUsername || 'admin';
    const envPass = process.env.ADMIN_PASSWORD;

    if (!envPass && !settings.adminPasswordHash) {
        console.warn('⚠️ [Security] Admin login attempted, but ADMIN_PASSWORD is not configured.');
        return false;
    }

    if (!safeEqualStrings(username, envUser)) {
        return false;
    }

    if (envPass) {
        return safeEqualStrings(password, envPass);
    }

    if (settings.adminPasswordHash) {
        const { match, needsRehash } = verifyPasswordWithMigration(password, settings.adminPasswordHash);
        if (match && needsRehash) {
            await updateSettings({ adminPasswordHash: hashPassword(password) });
        }
        return match;
    }

    return false;
}

async function registerWebUser({ name, email, phone, password }) {
    if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
        return { success: false, error: `পাসওয়ার্ড কমপক্ষে ${MIN_PASSWORD_LENGTH} অক্ষরের হতে হবে।` };
    }

    const cleanEmail = (email || '').toLowerCase().trim();
    const cleanPhone = normalizePhone(phone);

    if (cleanEmail) {
        const existingEmail = await db.findOne(USERS_COL, { email: cleanEmail });
        if (existingEmail) {
            return { success: false, error: 'এই ইমেইল দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট রয়েছে।' };
        }
    }
    if (cleanPhone) {
        const existingPhone = await db.findOne(USERS_COL, { phone: cleanPhone });
        if (existingPhone && !existingPhone.passwordHash) {
            // An old bot-created account: it is recognised by its WhatsApp ID, so the login phone can be released.
            // Its data joins this account when the owner sends the /link code from that WhatsApp.
            await db.updateOne(USERS_COL, { id: existingPhone.id }, { $unset: { phone: '' } });
        } else if (existingPhone) {
            return { success: false, error: 'এই মোবাইল নম্বর দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট রয়েছে।' };
        }
    }

    const newUser = {
        id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        name: (name || 'User').trim(),
        email: cleanEmail || undefined,
        phone: cleanPhone || undefined,
        passwordHash: hashPassword(password),
        // The phone typed here is not proven to belong to this person, so WhatsApp is linked only
        // when a /link code arrives from that WhatsApp. Otherwise anyone could register someone
        // else's number and read their data.
        plan: 'free',
        status: 'active',
        planExpiresAt: null,
        createdAt: new Date().toISOString()
    };

    // Strip undefined fields so sparse unique indexes work cleanly
    Object.keys(newUser).forEach(k => newUser[k] === undefined && delete newUser[k]);

    await db.insertOne(USERS_COL, newUser);
    console.log(`👤 [Web Register] User registered: ${newUser.name} (${newUser.email || newUser.phone})`);
    return { success: true, user: newUser };
}

async function authenticateUser(login, password) {
    if (!login || !password) {
        return { success: false, error: 'ভুল ইমেইল/নম্বর অথবা পাসওয়ার্ড।' };
    }

    const cleanLogin = String(login).toLowerCase().trim();
    const cleanPhone = normalizePhone(login);

    const orClauses = [{ email: cleanLogin }];
    if (cleanPhone) orClauses.push({ phone: cleanPhone });
    if (cleanLogin && cleanLogin !== cleanPhone) orClauses.push({ phone: cleanLogin });

    const user = await db.findOne(USERS_COL, { $or: orClauses });
    if (!user) {
        return { success: false, error: 'ভুল ইমেইল/নম্বর অথবা পাসওয়ার্ড।' };
    }

    const { match, needsRehash } = verifyPasswordWithMigration(password, user.passwordHash);
    if (!match) {
        return { success: false, error: 'ভুল ইমেইল/নম্বর অথবা পাসওয়ার্ড।' };
    }

    if (user.status === 'suspended') {
        return { success: false, error: 'আপনার অ্যাকাউন্টটি সাময়িকভাবে স্থগিত রয়েছে। অ্যাডমিনের সাথে যোগাযোগ করুন।' };
    }

    if (needsRehash) {
        const newHash = hashPassword(password);
        await db.updateOne(USERS_COL, { id: user.id }, { $set: { passwordHash: newHash } });
        user.passwordHash = newHash;
        console.log(`🔐 [Security] Migrated password hash to bcrypt for user: ${user.id}`);
    }

    return { success: true, user };
}

async function changeUserPassword(userId, newPassword) {
    if (!userId) throw new Error('userId required');
    if (!newPassword || String(newPassword).length < MIN_PASSWORD_LENGTH) {
        return { success: false, error: `পাসওয়ার্ড কমপক্ষে ${MIN_PASSWORD_LENGTH} অক্ষরের হতে হবে।` };
    }
    const user = await getUserById(userId);
    if (!user) {
        return { success: false, error: 'ইউজার পাওয়া যায়নি।' };
    }
    const newHash = hashPassword(newPassword);
    await db.updateOne(USERS_COL, { id: userId }, { $set: { passwordHash: newHash } });
    try {
        const sessions = require('./sessions');
        await sessions.deleteUserSessions(userId);
    } catch (_) {}
    return { success: true, user: { ...user, passwordHash: newHash } };
}

async function updateUserPlan(userId, { plan, status, expiresAt, name, phone, googleSheetsWebhookUrl }) {
    if (!userId) throw new Error('userId required');
    const user = await getUserById(userId);
    if (!user) return null;

    const updates = {};
    if (plan !== undefined) updates.plan = plan;
    if (status !== undefined) updates.status = status;
    if (expiresAt !== undefined) updates.planExpiresAt = expiresAt;
    if (name !== undefined) updates.name = name;
    if (googleSheetsWebhookUrl !== undefined) updates.googleSheetsWebhookUrl = googleSheetsWebhookUrl.trim();
    if (phone !== undefined) {
        const normalized = normalizePhone(phone);
        if (normalized) {
            updates.phone = normalized;
            updates.whatsappPhone = normalized;
            updates.whatsappJid = `${normalized}@s.whatsapp.net`;
        }
    }

    if (Object.keys(updates).length > 0) {
        await db.updateOne(USERS_COL, { id: userId }, { $set: updates });
    }
    return { ...user, ...updates };
}

async function deleteUser(userId) {
    if (!userId) throw new Error('userId required');
    const user = await getUserById(userId);
    if (!user) return null;
    await db.deleteOne(USERS_COL, { id: userId });
    return user;
}

const jidDigits = jid => String(jid || '').split('@')[0].split(':')[0];
const newUserId = () => 'usr_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');

function whatsappFilter(strId, phoneJid) {
    const orClauses = [{ whatsappJid: strId }, { whatsappLid: strId }];
    const phone = strId.endsWith('@s.whatsapp.net') ? jidDigits(strId) : jidDigits(phoneJid);
    if (phone) orClauses.push({ whatsappPhone: phone });
    return { phone, filter: { $or: orClauses } };
}

/** `phoneJid` is the phone-number address WhatsApp gives alongside a hidden @lid address */
async function getOrCreateUser(input) {
    // Two quick first messages must not create two accounts
    return withLock(`identity:${input.platform}:${input.id}`, () => findOrCreate(input));
}

async function findOrCreate({ platform, id, name, phoneJid }) {
    const strId = String(id);

    if (platform === 'telegram') {
        let user = await db.findOne(USERS_COL, { telegramChatId: strId });
        if (!user) {
            user = {
                id: newUserId(),
                name: name || 'Telegram User',
                passwordHash: '',
                telegramChatId: strId,
                plan: 'free',
                status: 'active',
                planExpiresAt: null,
                createdAt: new Date().toISOString()
            };
            await db.insertOne(USERS_COL, user);
            console.log(`👤 [New User - Telegram] ${user.id}`);
        } else if (name && user.name !== name && !user.passwordHash) {
            await db.updateOne(USERS_COL, { id: user.id }, { $set: { name } });
            user.name = name;
        }
        return user;
    }

    if (platform === 'whatsapp') {
        const { phone, filter } = whatsappFilter(strId, phoneJid);
        let user = await db.findOne(USERS_COL, filter);
        if (!user) {
            user = {
                id: newUserId(),
                name: name || (phone ? (phone.startsWith('880') ? '0' + phone.slice(3) : phone) : 'WhatsApp User'),
                passwordHash: '',
                whatsappJid: phone ? `${phone}@s.whatsapp.net` : strId,
                plan: 'free',
                status: 'active',
                planExpiresAt: null,
                createdAt: new Date().toISOString()
            };
            if (strId.endsWith('@lid')) user.whatsappLid = strId;
            if (phone) user.whatsappPhone = phone;
            await db.insertOne(USERS_COL, user);
            console.log(`👤 [New User - WhatsApp] ${user.id}`);
        } else {
            const updates = {};
            if (strId.endsWith('@lid') && user.whatsappLid !== strId) updates.whatsappLid = strId;
            if (phone && user.whatsappJid !== `${phone}@s.whatsapp.net`) updates.whatsappJid = `${phone}@s.whatsapp.net`;
            if (phone && user.whatsappPhone !== phone) updates.whatsappPhone = phone;
            if (Object.keys(updates).length > 0) {
                await db.updateOne(USERS_COL, { id: user.id }, { $set: updates });
                Object.assign(user, updates);
            }
        }
        return user;
    }

    return null;
}

async function getUserById(userId) {
    if (!userId) return null;
    return db.findOne(USERS_COL, { id: userId });
}

/**
 * Admin-only: fetch all registered users
 */
async function getAllUsersAdmin() {
    return db.findMany(USERS_COL, {}, { sort: { createdAt: -1 } });
}

async function generateLinkCode(userId) {
    if (!userId) throw new Error('userId required');
    // Reuse a code that still has time left, so reloading the dashboard does not pile up valid codes
    const existing = await db.findOne(LINK_CODES_COL, { userId }, { sort: { createdAt: -1 } });
    if (existing && new Date(existing.expiresAt).getTime() > Date.now() + 5 * 60 * 1000) return existing.code;

    for (let attempt = 0; ; attempt++) {
        const code = crypto.randomInt(100000, 1000000).toString();
        try {
            await db.insertOne(LINK_CODES_COL, {
                code,
                userId,
                createdAt: new Date().toISOString(),
                expiresAt: new Date(Date.now() + 15 * 60 * 1000) // BSON Date for TTL index
            });
            return code;
        } catch (err) {
            if (err.code !== 11000 || attempt >= 5) throw err; // code already taken: try another
        }
    }
}

const USER_DATA_COLS = ['finance', 'dues', 'clients', 'urgent', 'vault', 'reminders', 'payments'];

/** Moves everything from a bot-created account into the target account, then removes the empty one */
async function mergeBotAccount(source, target) {
    for (const col of USER_DATA_COLS) {
        await db.updateMany(col, { userId: source.id }, { $set: { userId: target.id } });
    }
    for (const u of await db.findMany('usage', { userId: source.id })) {
        await db.updateOne('usage', { userId: target.id, month: u.month }, { $inc: { aiMessages: u.aiMessages || 0 } }, { upsert: true });
    }
    await db.deleteMany('usage', { userId: source.id });

    const updates = {};
    for (const field of ['telegramChatId', 'whatsappJid', 'whatsappLid', 'whatsappPhone', 'googleSheetsWebhookUrl']) {
        if (source[field] && !target[field]) updates[field] = source[field];
    }
    // Keep a paid plan the bot account may have had
    if (target.plan === 'free' && source.plan && source.plan !== 'free') {
        updates.plan = source.plan;
        updates.planExpiresAt = source.planExpiresAt || null;
    }
    await db.deleteOne(USERS_COL, { id: source.id });
    if (Object.keys(updates).length > 0) {
        await db.updateOne(USERS_COL, { id: target.id }, { $set: updates });
        Object.assign(target, updates);
    }
}

/** Links a chat to the account that generated the code. `expectedUserId` limits which account may be linked. */
async function linkAccountWithCode(code, platform, id, phoneJid, expectedUserId = null) {
    const cleanCode = db.bengaliToEnglishDigits((code || '').trim());
    const entry = await db.findOne(LINK_CODES_COL, { code: cleanCode });

    if (!entry || (expectedUserId && entry.userId !== expectedUserId)) {
        return { success: false, message: 'সিঙ্ক কোডটি সঠিক নয় বা এটি আগে ব্যবহার করা হয়েছে।' };
    }
    if (!entry.expiresAt || Date.now() > new Date(entry.expiresAt).getTime()) {
        await db.deleteOne(LINK_CODES_COL, { code: cleanCode });
        return { success: false, message: 'সিঙ্ক কোডের মেয়াদ শেষ হয়ে গেছে। নতুন কোড জেনারেট করে চেষ্টা করুন।' };
    }

    const target = await getUserById(entry.userId);
    if (!target) {
        await db.deleteOne(LINK_CODES_COL, { code: cleanCode });
        return { success: false, message: 'মূল অ্যাকাউন্টটি পাওয়া যায়নি।' };
    }

    const strId = String(id);
    let identityFilter, updates, identityFields, identity;
    if (platform === 'telegram') {
        identityFilter = { telegramChatId: strId };
        identityFields = ['telegramChatId'];
        updates = { telegramChatId: strId };
        identity = `tg_${strId}`;
    } else {
        const { phone, filter } = whatsappFilter(strId, phoneJid);
        identityFilter = filter;
        identityFields = ['whatsappJid', 'whatsappLid', 'whatsappPhone'];
        updates = { whatsappJid: phone ? `${phone}@s.whatsapp.net` : strId };
        if (phone) updates.whatsappPhone = phone;
        if (strId.endsWith('@lid')) updates.whatsappLid = strId;
        identity = `wa_${phone || jidDigits(strId)}`;
    }

    for (const other of await db.findMany(USERS_COL, identityFilter)) {
        if (other.id === target.id) continue;
        if (other.passwordHash) {
            // A separate web account: only this chat moves, its own data stays with it
            await db.updateOne(USERS_COL, { id: other.id }, { $unset: Object.fromEntries(identityFields.map(f => [f, ''])) });
        } else {
            await mergeBotAccount(other, target);
        }
    }
    await db.updateOne(USERS_COL, { id: target.id }, { $set: updates });
    Object.assign(target, updates);

    await db.deleteOne(LINK_CODES_COL, { code: cleanCode });
    console.log(`🔗 [Account Linked] ${target.id} linked to ${platform}`);
    return { success: true, user: target, identity };
}

module.exports = {
    getOrCreateUser,
    getUserById,
    getAllUsersAdmin,
    generateLinkCode,
    linkAccountWithCode,
    normalizePhone,
    registerWebUser,
    authenticateUser,
    authenticateAdmin,
    changeUserPassword,
    updateUserPlan,
    deleteUser,
    getSettings,
    updateSettings,
    hashPassword,
    MIN_PASSWORD_LENGTH
};
