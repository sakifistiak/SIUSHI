const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');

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
        if (existingPhone) {
            return { success: false, error: 'এই মোবাইল নম্বর দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট রয়েছে।' };
        }
    }

    const newUser = {
        id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        name: (name || 'User').trim(),
        email: cleanEmail || undefined,
        phone: cleanPhone || undefined,
        passwordHash: hashPassword(password),
        telegramChatId: undefined,
        whatsappJid: cleanPhone ? `${cleanPhone}@s.whatsapp.net` : undefined,
        whatsappLid: undefined,
        whatsappPhone: cleanPhone || undefined,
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

async function getOrCreateUser({ platform, id, name, phoneJid }) {
    const strId = String(id);

    if (platform === 'telegram') {
        let user = await db.findOne(USERS_COL, { telegramChatId: strId });
        if (!user) {
            user = {
                id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                name: name || 'Telegram User',
                passwordHash: '',
                telegramChatId: strId,
                plan: 'free',
                status: 'active',
                planExpiresAt: null,
                createdAt: new Date().toISOString()
            };
            await db.insertOne(USERS_COL, user);
            console.log(`👤 [New User Registered - Telegram] ID: ${user.id} | Telegram: ${strId}`);
        } else if (name && user.name !== name && !user.email) {
            await db.updateOne(USERS_COL, { id: user.id }, { $set: { name } });
            user.name = name;
        }
        return user;
    }

    if (platform === 'whatsapp') {
        const cleanFrom = strId.split('@')[0].split(':')[0];
        const cleanPhone = phoneJid ? phoneJid.split('@')[0].split(':')[0] : cleanFrom;

        const orClauses = [
            { whatsappJid: strId },
            { whatsappLid: strId }
        ];
        if (cleanPhone) {
            orClauses.push({ whatsappPhone: cleanPhone });
            orClauses.push({ phone: cleanPhone });
        }

        let user = await db.findOne(USERS_COL, { $or: orClauses });
        if (!user) {
            user = {
                id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                name: name || (cleanPhone.startsWith('880') ? '0' + cleanPhone.slice(2) : cleanPhone),
                phone: cleanPhone || undefined,
                passwordHash: '',
                whatsappJid: strId.includes('@s.whatsapp.net') ? strId : (phoneJid || strId),
                whatsappLid: strId.includes('@lid') ? strId : undefined,
                whatsappPhone: cleanPhone || undefined,
                plan: 'free',
                status: 'active',
                planExpiresAt: null,
                createdAt: new Date().toISOString()
            };
            Object.keys(user).forEach(k => user[k] === undefined && delete user[k]);
            await db.insertOne(USERS_COL, user);
            console.log(`👤 [New User Registered - WhatsApp] ID: ${user.id} | WhatsApp: ${strId} (${cleanPhone})`);
        } else {
            const updates = {};
            if (strId.includes('@lid') && user.whatsappLid !== strId) {
                updates.whatsappLid = strId;
                user.whatsappLid = strId;
            }
            if (strId.includes('@s.whatsapp.net') && user.whatsappJid !== strId) {
                updates.whatsappJid = strId;
                user.whatsappJid = strId;
            }
            if (Object.keys(updates).length > 0) {
                await db.updateOne(USERS_COL, { id: user.id }, { $set: updates });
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
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const doc = {
        code,
        userId,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000) // BSON Date for TTL index
    };
    await db.insertOne(LINK_CODES_COL, doc);
    return code;
}

async function linkAccountWithCode(code, platform, id, phoneJid) {
    const cleanCode = (code || '').trim();
    const entry = await db.findOne(LINK_CODES_COL, { code: cleanCode });

    if (!entry) {
        return { success: false, message: 'সিঙ্ক কোডটি সঠিক নয় বা এটি আগে ব্যবহার করা হয়েছে।' };
    }
    if (!entry.expiresAt || Date.now() > new Date(entry.expiresAt).getTime()) {
        await db.deleteOne(LINK_CODES_COL, { code: cleanCode });
        return { success: false, message: 'সিঙ্ক কোডের মেয়াদ শেষ হয়ে গেছে। নতুন কোড জেনারেট করে চেষ্টা করুন।' };
    }

    const targetUser = await getUserById(entry.userId);
    if (!targetUser) {
        await db.deleteOne(LINK_CODES_COL, { code: cleanCode });
        return { success: false, message: 'মূল অ্যাকাউন্টটি পাওয়া যায়নি।' };
    }

    const strId = String(id);
    if (platform === 'telegram') {
        await db.deleteMany(USERS_COL, { telegramChatId: strId, id: { $ne: targetUser.id } });
        await db.updateOne(USERS_COL, { id: targetUser.id }, { $set: { telegramChatId: strId } });
        targetUser.telegramChatId = strId;
    } else if (platform === 'whatsapp') {
        const cleanFrom = strId.split('@')[0].split(':')[0];
        const cleanPhone = phoneJid ? phoneJid.split('@')[0].split(':')[0] : cleanFrom;
        await db.deleteMany(USERS_COL, {
            id: { $ne: targetUser.id },
            $or: [{ whatsappJid: strId }, { whatsappPhone: cleanPhone }]
        });
        const updates = {
            whatsappJid: strId.includes('@s.whatsapp.net') ? strId : (phoneJid || strId),
            whatsappPhone: cleanPhone
        };
        if (strId.includes('@lid')) updates.whatsappLid = strId;
        await db.updateOne(USERS_COL, { id: targetUser.id }, { $set: updates });
        Object.assign(targetUser, updates);
    }

    await db.deleteOne(LINK_CODES_COL, { code: cleanCode });
    console.log(`🔗 [Account Linked] User: ${targetUser.id} successfully linked to ${platform}: ${strId}`);
    return { success: true, user: targetUser };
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
