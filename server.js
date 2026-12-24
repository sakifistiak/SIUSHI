const express = require('express');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const path = require('path');
const usersService = require('./services/users');
const sessionsService = require('./services/sessions');
const finance = require('./services/finance');
const storage = require('./storage');
const urgent = require('./services/urgent');
const sheetsService = require('./services/sheets');
const db = require('./services/db');
const waOwn = require('./services/waOwn');
const ui = require('./routes/ui');
const { renderLanding, renderAuth } = require('./routes/landing');
const { escapeHtml } = ui;
const { checkFeature } = require('./services/entitlements');
const { getWhatsAppStatus, requestNewPairingCode, restoreSessionFromBase64 } = require('./whatsapp');

const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.trim().length < 16) {
    console.error('[Security Error] SESSION_SECRET environment variable is missing or too short (minimum 16 characters). Server cannot start.');
    throw new Error('SESSION_SECRET environment variable is required');
}

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser(SESSION_SECRET));

const USER_COOKIE_NAME = 'siusho_user';
const ADMIN_COOKIE_NAME = 'siusho_admin';
const USER_SESSION_MAX_AGE = 30 * 24 * 3600 * 1000;
const ADMIN_SESSION_MAX_AGE = 7 * 24 * 3600 * 1000;

function getCookieOptions(maxAge) {
    return {
        signed: true,
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge
    };
}

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: ui.message('অনেকবার চেষ্টা হয়েছে', 'নিরাপত্তার জন্য ১৫ মিনিট পর আবার চেষ্টা করুন।')
});

// Auth Middlewares
async function requireAdmin(req, res, next) {
    try {
        const token = req.signedCookies && req.signedCookies[ADMIN_COOKIE_NAME];
        const session = await sessionsService.getSession(token, 'admin');
        if (session) {
            req.adminSession = session;
            return next();
        }
        return res.redirect('/admin/login');
    } catch (err) {
        return res.redirect('/admin/login');
    }
}

async function requireUser(req, res, next) {
    try {
        const token = req.signedCookies && req.signedCookies[USER_COOKIE_NAME];
        const session = await sessionsService.getSession(token, 'user');
        if (session) {
            const user = await usersService.getUserById(session.userId);
            if (user && user.status !== 'suspended') {
                req.user = user;
                req.userSession = session;
                return next();
            }
            await sessionsService.deleteSession(token);
        }
        return res.redirect('/?tab=login');
    } catch (err) {
        return res.redirect('/?tab=login');
    }
}

function requireCsrf(sessionProp) {
    return (req, res, next) => {
        const session = req[sessionProp];
        const candidate = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
        if (sessionsService.verifyCsrfToken(session, candidate)) {
            return next();
        }
        return res.status(403).send(ui.message('পেজটি পুরনো হয়ে গেছে', 'নিরাপত্তার জন্য কাজটি করা হয়নি। আগের পেজটি রিলোড করে আবার চেষ্টা করুন।'));
    };
}

async function sendTransactionsCsv(res, transactions) {
    const allUsers = await usersService.getAllUsersAdmin();
    const usersMap = {};
    for (const u of allUsers) {
        usersMap[u.id] = u;
    }
    const csvContent = sheetsService.generateCSV(transactions, usersMap);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siusho_ledger_export.csv"');
    return res.send(csvContent);
}

// ---------------- 1. PUBLIC ROUTES ----------------

// Public landing page; ?tab=login or ?tab=register shows the account forms
app.get('/', async (req, res) => {
    const token = req.signedCookies && req.signedCookies[USER_COOKIE_NAME];
    const session = await sessionsService.getSession(token, 'user');
    const loggedIn = Boolean(session && await usersService.getUserById(session.userId));
    const { tab, error, success } = req.query;
    if (!tab) return res.send(await renderLanding({ escapeHtml, loggedIn }));
    if (loggedIn) return res.redirect('/dashboard');
    res.send(renderAuth({ escapeHtml, tab, error, success }));
});

// Process Web User Registration
app.post('/register', authLimiter, async (req, res) => {
    const { name, email, phone, password } = req.body;
    if (!name || !phone || !password) {
        return res.redirect('/?tab=register&error=' + encodeURIComponent('নাম, মোবাইল নম্বর এবং পাসওয়ার্ড দেওয়া আবশ্যক।'));
    }
    if (String(password).length < usersService.MIN_PASSWORD_LENGTH) {
        return res.redirect('/?tab=register&error=' + encodeURIComponent(`পাসওয়ার্ড কমপক্ষে ${usersService.MIN_PASSWORD_LENGTH} অক্ষরের হতে হবে।`));
    }

    const result = await usersService.registerWebUser({ name, email, phone, password });
    if (!result.success) {
        return res.redirect('/?tab=register&error=' + encodeURIComponent(result.error));
    }

    const session = await sessionsService.createSession({
        userId: result.user.id,
        type: 'user',
        ip: req.ip,
        userAgent: req.get('user-agent') || '',
        maxAgeMs: USER_SESSION_MAX_AGE
    });
    res.cookie(USER_COOKIE_NAME, session.token, getCookieOptions(USER_SESSION_MAX_AGE));
    return res.redirect('/dashboard');
});

// Process Web User Login
app.post('/login', authLimiter, async (req, res) => {
    const { login, password } = req.body;
    if (!login || !password) {
        return res.redirect('/?tab=login&error=' + encodeURIComponent('মোবাইল নম্বর/ইমেইল এবং পাসওয়ার্ড দিন।'));
    }

    const result = await usersService.authenticateUser(login, password);
    if (!result.success) {
        return res.redirect('/?tab=login&error=' + encodeURIComponent(result.error));
    }

    const session = await sessionsService.createSession({
        userId: result.user.id,
        type: 'user',
        ip: req.ip,
        userAgent: req.get('user-agent') || '',
        maxAgeMs: USER_SESSION_MAX_AGE
    });
    res.cookie(USER_COOKIE_NAME, session.token, getCookieOptions(USER_SESSION_MAX_AGE));
    return res.redirect('/dashboard');
});

// User Logout
app.get('/logout', async (req, res) => {
    const token = req.signedCookies && req.signedCookies[USER_COOKIE_NAME];
    if (token) await sessionsService.deleteSession(token);
    res.clearCookie(USER_COOKIE_NAME, { signed: true, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
    res.redirect('/');
});

// ---------------- 2. USER DASHBOARD (PROTECTED) ----------------
// User cancel reminder endpoint
app.post('/dashboard/cancel-reminder', requireUser, requireCsrf('userSession'), async (req, res) => {
    const { reminderId } = req.body;
    if (reminderId) {
        const id = String(reminderId);
        if (id.startsWith('urg_')) await urgent.closeTaskById(req.user.id, id);
        else await storage.cancelReminder(id, req.user.id);
    }
    res.redirect('/dashboard?saved=1');
});

// User personal settings update (e.g. Google Sheets webhook)
app.post('/dashboard/settings', requireUser, requireCsrf('userSession'), async (req, res) => {
    const googleSheetsWebhookUrl = String(req.body.googleSheetsWebhookUrl || '').trim();
    if (googleSheetsWebhookUrl) {
        if (!(await checkFeature(req.user, 'sheetsSync')).ok) {
            return res.redirect('/dashboard/billing?error=' + encodeURIComponent('Google Sheets সিঙ্ক আপনার প্যাকেজে নেই।'));
        }
        if (!sheetsService.isValidWebhookUrl(googleSheetsWebhookUrl)) {
            return res.redirect('/dashboard/settings?error=' + encodeURIComponent('লিংকটি https://script.google.com/ দিয়ে শুরু হতে হবে।'));
        }
    }
    await usersService.updateUserPlan(req.user.id, { googleSheetsWebhookUrl });
    res.redirect('/dashboard/settings?saved=1');
});

// Dedicated CSV Export for User
app.get('/dashboard/export.csv', requireUser, async (req, res) => {
    if (!(await checkFeature(req.user, 'csvExport')).ok) {
        return res.redirect('/dashboard/billing?error=' + encodeURIComponent('CSV এক্সপোর্ট আপনার প্যাকেজে নেই।'));
    }
    const transactions = await finance.getUserTransactions(req.user.id);
    return sendTransactionsCsv(res, transactions);
});

// Dedicated CSV Export for Admin (all users)
app.get('/admin/export.csv', requireAdmin, async (req, res) => {
    const transactions = await finance.getAllTransactionsAdmin();
    return sendTransactionsCsv(res, transactions);
});

// Legacy CSV Export endpoint (strictly signed session tokens only)
app.get('/api/export/transactions.csv', async (req, res) => {
    const adminToken = req.signedCookies && req.signedCookies[ADMIN_COOKIE_NAME];
    const adminSession = await sessionsService.getSession(adminToken, 'admin');
    if (adminSession) {
        return sendTransactionsCsv(res, await finance.getAllTransactionsAdmin());
    }

    const userToken = req.signedCookies && req.signedCookies[USER_COOKIE_NAME];
    const userSession = await sessionsService.getSession(userToken, 'user');
    if (userSession) {
        const user = await usersService.getUserById(userSession.userId);
        if (user && user.status !== 'suspended' && (await checkFeature(user, 'csvExport')).ok) {
            return sendTransactionsCsv(res, await finance.getUserTransactions(user.id));
        }
    }

    return res.status(401).send('অননুমোদিত অ্যাক্সেস। দয়া করে লগইন করুন।');
});

// ---------------- 3. ADMIN PORTAL (SECURED WITH PASSWORD) ----------------

// Admin Login Page
app.get('/admin/login', async (req, res) => {
    const token = req.signedCookies && req.signedCookies[ADMIN_COOKIE_NAME];
    if (await sessionsService.getSession(token, 'admin')) return res.redirect('/admin');
    res.send(ui.solo('অ্যাডমিন লগইন', `<div><h1>অ্যাডমিন লগইন</h1><p class="sub">শুধু মালিকের জন্য। কাস্টমার হলে <a href="/?tab=login" style="color:var(--blue);font-weight:600">এখানে লগইন করুন</a>।</p></div>
${req.query.error ? `<div role="alert">${ui.note('bad', escapeHtml(req.query.error))}</div>` : ''}
<form action="/admin/login" method="POST" class="stack"><label class="field">ইউজারনেম<input class="input" name="username" autocomplete="username" required autofocus></label><label class="field">পাসওয়ার্ড<input class="input" type="password" name="password" autocomplete="current-password" required></label><button class="btn btn-primary">লগইন করুন</button></form>`));
});

// Admin Login Action
app.post('/admin/login', authLimiter, async (req, res) => {
    const { username, password } = req.body;
    if (await usersService.authenticateAdmin(username, password)) {
        const session = await sessionsService.createSession({
            userId: 'admin',
            type: 'admin',
            ip: req.ip,
            userAgent: req.get('user-agent') || '',
            maxAgeMs: ADMIN_SESSION_MAX_AGE
        });
        res.cookie(ADMIN_COOKIE_NAME, session.token, getCookieOptions(ADMIN_SESSION_MAX_AGE));
        return res.redirect('/admin');
    }
    return res.redirect('/admin/login?error=' + encodeURIComponent('ভুল অ্যাডমিন ইউজারনেম অথবা পাসওয়ার্ড।'));
});

// Admin Logout
app.get('/admin/logout', async (req, res) => {
    const token = req.signedCookies && req.signedCookies[ADMIN_COOKIE_NAME];
    if (token) await sessionsService.deleteSession(token);
    res.clearCookie(ADMIN_COOKIE_NAME, { signed: true, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
    res.redirect('/admin/login');
});

// Request new pairing code inside Admin Panel
app.get('/admin/request-code', requireAdmin, async (req, res) => {
    const botNumber = process.env.BOT_PHONE_NUMBER;
    await requestNewPairingCode(botNumber);
    res.redirect('/admin/whatsapp');
});

// Update user plan or status from Admin Panel
app.post('/admin/user-update', requireAdmin, requireCsrf('adminSession'), async (req, res) => {
    // Plans are switched only through billing.activatePlan (see /admin/billing)
    const { userId, status } = req.body;
    if (userId && ['active', 'suspended'].includes(status)) {
        await usersService.updateUserPlan(userId, { status });
        await waOwn.sync(userId);
    }
    res.redirect('/admin/billing?saved=1');
});

// Restore WhatsApp session from Base64 Token
app.post('/admin/restore-session', requireAdmin, requireCsrf('adminSession'), (req, res) => {
    const { sessionToken } = req.body;
    if (sessionToken && sessionToken.trim()) {
        const success = restoreSessionFromBase64(sessionToken.trim());
        if (success) {
            return res.redirect('/admin/whatsapp?saved=1');
        }
    }
    return res.redirect('/admin/whatsapp?error=' + encodeURIComponent('টোকেনটি সঠিক নয়।'));
});

// Sync all transactions to Google Sheet from Admin
app.post('/admin/sync-sheets', requireAdmin, requireCsrf('adminSession'), async (req, res) => {
    const settings = await usersService.getSettings();
    const webhookUrl = settings.googleSheetsWebhookUrl || process.env.GOOGLE_SHEETS_WEBHOOK_URL;
    if (!webhookUrl) {
        return res.redirect('/admin/settings?error=' + encodeURIComponent('আগে মাস্টার Google Sheet-এর লিংক সেভ করুন।'));
    }

    const allUsers = await usersService.getAllUsersAdmin();
    const usersMap = {};
    for (const u of allUsers) usersMap[u.id] = u;

    const transactions = await finance.getAllTransactionsAdmin();

    await sheetsService.syncBatchToSheet(transactions, usersMap, webhookUrl);
    res.redirect('/admin/settings?saved=1');
});

// Update pricing settings & Google Sheets Webhook from Admin Panel
app.post('/admin/settings-update', requireAdmin, requireCsrf('adminSession'), async (req, res) => {
    const { adminPassword, googleSheetsWebhookUrl } = req.body;
    const settings = await usersService.getSettings();
    if (googleSheetsWebhookUrl !== undefined) settings.googleSheetsWebhookUrl = googleSheetsWebhookUrl.trim();

    if (adminPassword && adminPassword.trim().length > 0) {
        if (adminPassword.trim().length < usersService.MIN_PASSWORD_LENGTH) {
            return res.redirect('/admin/settings?error=' + encodeURIComponent(`অ্যাডমিন পাসওয়ার্ড কমপক্ষে ${usersService.MIN_PASSWORD_LENGTH} অক্ষরের হতে হবে।`));
        }
        await usersService.updateSettings({ ...settings, adminPassword: adminPassword.trim() });
        await sessionsService.deleteUserSessions('admin');
        const freshSession = await sessionsService.createSession({
            userId: 'admin',
            type: 'admin',
            ip: req.ip,
            userAgent: req.get('user-agent') || '',
            maxAgeMs: ADMIN_SESSION_MAX_AGE
        });
        res.cookie(ADMIN_COOKIE_NAME, freshSession.token, getCookieOptions(ADMIN_SESSION_MAX_AGE));
    } else {
        await usersService.updateSettings(settings);
    }
    res.redirect('/admin/settings?saved=1');
});

// Update MongoDB Database Settings
app.post('/admin/database-settings', requireAdmin, requireCsrf('adminSession'), async (req, res) => {
    const { mongoUri } = req.body;
    const settings = await usersService.getSettings();
    settings.mongoUri = (mongoUri || '').trim();
    await usersService.updateSettings(settings);
    process.env.MONGODB_URI = settings.mongoUri;
    await db.initDatabase();
    res.redirect('/admin/settings?saved=1');
});

// Full Database Snapshot Download (JSON)
app.get('/api/backup/download', requireAdmin, async (req, res) => {
    const snapshot = await db.exportFullSnapshot();
    const dateStr = db.getDhakaDateString();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="siusho_full_backup_${dateStr}.json"`);
    res.send(JSON.stringify(snapshot, null, 2));
});

// Full Database Snapshot Restore
app.post('/admin/restore-snapshot', requireAdmin, requireCsrf('adminSession'), async (req, res) => {
    const { snapshotJson } = req.body;
    try {
        const parsed = JSON.parse(snapshotJson);
        const result = await db.restoreFullSnapshot(parsed);
        if (result.success) {
            return res.redirect('/admin/settings?saved=1');
        }
        return res.redirect('/admin/settings?error=' + encodeURIComponent(result.error || 'ফেরত আনা যায়নি।'));
    } catch (e) {
        return res.redirect('/admin/settings?error=' + encodeURIComponent('ব্যাকআপ ফাইলটি সঠিক নয়।'));
    }
});

// Return live WhatsApp status as JSON for Admin auto-poll
app.get('/admin/status-json', requireAdmin, (req, res) => {
    const { sessionBase64, ...status } = getWhatsAppStatus(); // the login token is never needed here
    res.json(status);
});

require('./routes/customer')(app, { requireUser, requireCsrf });
require('./routes/admin')(app, { requireAdmin, requireCsrf });

/** Called last, after every route exists */
app.addErrorPages = () => {
    app.use((req, res) => res.status(404).send(ui.message('পেজটি পাওয়া যায়নি', 'লিংকটি ভুল, অথবা পেজটি সরানো হয়েছে।')));
    app.use((err, req, res, next) => {
        const status = err.status >= 400 && err.status < 500 ? err.status : 500;
        if (status === 500) console.error('[Web]:', err);
        if (res.headersSent) return next(err);
        res.status(status).send(ui.message('একটু সমস্যা হয়েছে', 'কিছুক্ষণ পর আবার চেষ্টা করুন। বারবার হলে আমাদের জানান।'));
    });
};

module.exports = app;
