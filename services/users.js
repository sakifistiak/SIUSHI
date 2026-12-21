const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, '..', 'data', 'users.json');
const SETTINGS_PATH = path.join(__dirname, '..', 'data', 'settings.json');
const BCRYPT_ROUNDS = 10;
const MIN_PASSWORD_LENGTH = 8;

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
    // Backward-compatible legacy sha256 verification
    const legacy = legacySha256Hash(password);
    if (safeEqualStrings(legacy, storedHash)) {
        return { match: true, needsRehash: true };
    }
    return { match: false, needsRehash: false };
}

function initDB() {
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(DB_PATH)) {
        fs.writeFileSync(DB_PATH, JSON.stringify({ users: [], linkCodes: {} }, null, 2));
    }
    if (!fs.existsSync(SETTINGS_PATH)) {
        const defaultSettings = {
            adminUsername: process.env.ADMIN_USERNAME || 'admin',
            adminPasswordHash: process.env.ADMIN_PASSWORD ? hashPassword(process.env.ADMIN_PASSWORD) : '',
            registrationOpen: true,
            pricing: {
                free: { name: 'Free Trial', price: 0, period: '30 দিন', active: true },
                pro: { name: 'Pro Executive', price: 299, period: 'মাসিক', active: true },
                business: { name: 'Business VIP', price: 799, period: 'মাসিক', active: true }
            }
        };
        fs.writeFileSync(SETTINGS_PATH, JSON.stringify(defaultSettings, null, 2));
    }
}

function getSettings() {
    initDB();
    try {
        return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
    } catch (e) {
        return {
            adminUsername: process.env.ADMIN_USERNAME || 'admin',
            adminPasswordHash: '',
            registrationOpen: true,
            pricing: {}
        };
    }
}

function updateSettings(updates) {
    initDB();
    const current = getSettings();
    const updated = { ...current, ...updates };
    if (updates.adminPassword) {
        updated.adminPasswordHash = hashPassword(updates.adminPassword);
        delete updated.adminPassword;
    }
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(updated, null, 2));
    try {
        const db = require('./db');
        db.saveCollection('settings', updated).catch(e => {});
    } catch(e) {}
    return updated;
}

if (!process.env.ADMIN_PASSWORD) {
    console.warn('⚠️ [Security Warning] ADMIN_PASSWORD env is not set. Admin login will be disabled unless a password hash is already configured.');
}

function authenticateAdmin(username, password) {
    if (!username || !password) return false;
    const settings = getSettings();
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
            updateSettings({ adminPasswordHash: hashPassword(password) });
        }
        return match;
    }

    return false;
}

function loadUsersData() {
    initDB();
    try {
        const data = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
        if (Array.isArray(data)) {
            return { users: data, linkCodes: {} };
        }
        if (!data.users) data.users = [];
        if (!data.linkCodes) data.linkCodes = {};
        return data;
    } catch (e) {
        return { users: [], linkCodes: {} };
    }
}

function saveUsersData(data) {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
    try {
        const db = require('./db');
        db.saveCollection('users', data.users).catch(e => {});
    } catch(e) {}
}

function normalizePhone(input) {
    if (!input) return '';
    let clean = input.replace(/[^0-9]/g, '');
    if (clean.length === 11 && clean.startsWith('01')) {
        clean = '88' + clean;
    }
    return clean;
}

function registerWebUser({ name, email, phone, password }) {
    if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
        return { success: false, error: `পাসওয়ার্ড কমপক্ষে ${MIN_PASSWORD_LENGTH} অক্ষরের হতে হবে।` };
    }

    const data = loadUsersData();
    const cleanEmail = (email || '').toLowerCase().trim();
    const cleanPhone = normalizePhone(phone);

    if (cleanEmail && data.users.some(u => u.email && u.email.toLowerCase() === cleanEmail)) {
        return { success: false, error: 'এই ইমেইল দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট রয়েছে।' };
    }
    if (cleanPhone && data.users.some(u => u.phone && u.phone === cleanPhone)) {
        return { success: false, error: 'এই মোবাইল নম্বর দিয়ে ইতোমধ্যে একটি অ্যাকাউন্ট রয়েছে।' };
    }

    const newUser = {
        id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        name: (name || 'User').trim(),
        email: cleanEmail,
        phone: cleanPhone,
        passwordHash: hashPassword(password),
        telegramChatId: null,
        whatsappJid: cleanPhone ? `${cleanPhone}@s.whatsapp.net` : null,
        whatsappLid: null,
        whatsappPhone: cleanPhone || null,
        plan: 'free',
        status: 'active',
        planExpiresAt: null, // lifetime / free access for now
        createdAt: new Date().toISOString()
    };

    data.users.push(newUser);
    saveUsersData(data);
    console.log(`👤 [Web Register] User registered: ${newUser.name} (${newUser.email || newUser.phone})`);
    return { success: true, user: newUser };
}

function authenticateUser(login, password) {
    if (!login || !password) {
        return { success: false, error: 'ভুল ইমেইল/নম্বর অথবা পাসওয়ার্ড।' };
    }

    const data = loadUsersData();
    const cleanLogin = (login || '').toLowerCase().trim();
    const cleanPhone = normalizePhone(login);

    const user = data.users.find(u =>
        (u.email && u.email.toLowerCase() === cleanLogin) ||
        (u.phone && (u.phone === cleanPhone || u.phone === cleanLogin))
    );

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

    // Transparently upgrade legacy sha256 hash to bcrypt on successful login
    if (needsRehash) {
        user.passwordHash = hashPassword(password);
        saveUsersData(data);
        console.log(`🔐 [Security] Migrated password hash to bcrypt for user: ${user.id}`);
    }

    return { success: true, user };
}

function changeUserPassword(userId, newPassword) {
    if (!newPassword || String(newPassword).length < MIN_PASSWORD_LENGTH) {
        return { success: false, error: `পাসওয়ার্ড কমপক্ষে ${MIN_PASSWORD_LENGTH} অক্ষরের হতে হবে।` };
    }
    const data = loadUsersData();
    const user = data.users.find(u => u.id === userId);
    if (!user) {
        return { success: false, error: 'ইউজার পাওয়া যায়নি।' };
    }
    user.passwordHash = hashPassword(newPassword);
    saveUsersData(data);
    try {
        const sessions = require('./sessions');
        sessions.deleteUserSessions(userId);
    } catch (e) {}
    return { success: true, user };
}

function updateUserPlan(userId, { plan, status, expiresAt, name, phone, googleSheetsWebhookUrl }) {
    const data = loadUsersData();
    const user = data.users.find(u => u.id === userId);
    if (!user) return null;

    if (plan !== undefined) user.plan = plan;
    if (status !== undefined) user.status = status;
    if (expiresAt !== undefined) user.planExpiresAt = expiresAt;
    if (name !== undefined) user.name = name;
    if (googleSheetsWebhookUrl !== undefined) user.googleSheetsWebhookUrl = googleSheetsWebhookUrl.trim();
    if (phone !== undefined) {
        user.phone = normalizePhone(phone);
        user.whatsappPhone = user.phone;
        if (user.phone) user.whatsappJid = `${user.phone}@s.whatsapp.net`;
    }

    saveUsersData(data);
    return user;
}

function deleteUser(userId) {
    const data = loadUsersData();
    const idx = data.users.findIndex(u => u.id === userId);
    if (idx !== -1) {
        const [removed] = data.users.splice(idx, 1);
        saveUsersData(data);
        return removed;
    }
    return null;
}

function getOrCreateUser({ platform, id, name, phoneJid }) {
    const data = loadUsersData();
    const strId = String(id);
    let user = null;

    if (platform === 'telegram') {
        user = data.users.find(u => String(u.telegramChatId) === strId);
        if (!user) {
            user = {
                id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                name: name || 'Telegram User',
                email: '',
                phone: '',
                passwordHash: '',
                telegramChatId: strId,
                whatsappJid: null,
                whatsappLid: null,
                whatsappPhone: null,
                plan: 'free',
                status: 'active',
                planExpiresAt: null,
                createdAt: new Date().toISOString()
            };
            data.users.push(user);
            saveUsersData(data);
            console.log(`👤 [New User Registered - Telegram] ID: ${user.id} | Telegram: ${strId}`);
        } else if (name && user.name !== name && !user.email) {
            user.name = name;
            saveUsersData(data);
        }
        return user;
    }

    if (platform === 'whatsapp') {
        const cleanFrom = strId.split('@')[0].split(':')[0];
        const cleanPhone = phoneJid ? phoneJid.split('@')[0].split(':')[0] : cleanFrom;

        user = data.users.find(u => 
            u.whatsappJid === strId || 
            u.whatsappLid === strId ||
            (u.whatsappPhone && u.whatsappPhone === cleanPhone) ||
            (u.phone && u.phone === cleanPhone)
        );

        if (!user) {
            user = {
                id: 'usr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                name: name || (cleanPhone.startsWith('880') ? '0' + cleanPhone.slice(2) : cleanPhone),
                email: '',
                phone: cleanPhone,
                passwordHash: '',
                telegramChatId: null,
                whatsappJid: strId.includes('@s.whatsapp.net') ? strId : (phoneJid || strId),
                whatsappLid: strId.includes('@lid') ? strId : null,
                whatsappPhone: cleanPhone,
                plan: 'free',
                status: 'active',
                planExpiresAt: null,
                createdAt: new Date().toISOString()
            };
            data.users.push(user);
            saveUsersData(data);
            console.log(`👤 [New User Registered - WhatsApp] ID: ${user.id} | WhatsApp: ${strId} (${cleanPhone})`);
        } else {
            let updated = false;
            if (strId.includes('@lid') && user.whatsappLid !== strId) {
                user.whatsappLid = strId;
                updated = true;
            }
            if (strId.includes('@s.whatsapp.net') && user.whatsappJid !== strId) {
                user.whatsappJid = strId;
                updated = true;
            }
            if (updated) saveUsersData(data);
        }
        return user;
    }

    return null;
}

function getUserById(userId) {
    if (!userId) return null;
    const data = loadUsersData();
    return data.users.find(u => u.id === userId) || null;
}

function getAllUsers() {
    return loadUsersData().users;
}

function generateLinkCode(userId) {
    const data = loadUsersData();
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    data.linkCodes[code] = {
        userId,
        expiresAt: Date.now() + 15 * 60 * 1000 // 15 mins
    };
    saveUsersData(data);
    return code;
}

function linkAccountWithCode(code, platform, id, phoneJid) {
    const data = loadUsersData();
    const cleanCode = (code || '').trim();
    const entry = data.linkCodes[cleanCode];

    if (!entry) {
        return { success: false, message: 'সিঙ্ক কোডটি সঠিক নয় বা এটি আগে ব্যবহার করা হয়েছে।' };
    }
    if (Date.now() > entry.expiresAt) {
        delete data.linkCodes[cleanCode];
        saveUsersData(data);
        return { success: false, message: 'সিঙ্ক কোডের মেয়াদ শেষ হয়ে গেছে। নতুন কোড জেনারেট করে চেষ্টা করুন।' };
    }

    const targetUser = data.users.find(u => u.id === entry.userId);
    if (!targetUser) {
        delete data.linkCodes[cleanCode];
        saveUsersData(data);
        return { success: false, message: 'মূল অ্যাকাউন্টটি পাওয়া যায়নি।' };
    }

    const strId = String(id);
    if (platform === 'telegram') {
        data.users = data.users.filter(u => u.id === targetUser.id || String(u.telegramChatId) !== strId);
        targetUser.telegramChatId = strId;
    } else if (platform === 'whatsapp') {
        const cleanFrom = strId.split('@')[0].split(':')[0];
        const cleanPhone = phoneJid ? phoneJid.split('@')[0].split(':')[0] : cleanFrom;
        data.users = data.users.filter(u => u.id === targetUser.id || (u.whatsappJid !== strId && u.whatsappPhone !== cleanPhone));
        targetUser.whatsappJid = strId.includes('@s.whatsapp.net') ? strId : (phoneJid || strId);
        if (strId.includes('@lid')) targetUser.whatsappLid = strId;
        targetUser.whatsappPhone = cleanPhone;
    }

    delete data.linkCodes[cleanCode];
    saveUsersData(data);
    console.log(`🔗 [Account Linked] User: ${targetUser.id} successfully linked to ${platform}: ${strId}`);
    return { success: true, user: targetUser };
}

module.exports = {
    getOrCreateUser,
    getUserById,
    getAllUsers,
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
