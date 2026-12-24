#!/usr/bin/env node
// Local demo: the real bot and web panel with a chat simulator instead of Telegram/WhatsApp.
// Uses its own .demo-data folder and never touches real accounts, logins or the real database.
//   npm run demo   ->  http://localhost:4000/demo
const fs = require('fs');
const path = require('path');
const Module = require('module');

if (process.env.NODE_ENV === 'production') {
    console.error('The demo has open logins and must never run in production.');
    process.exit(1);
}
const root = path.join(__dirname, '..');
const DEMO_DIR = path.join(root, '.demo-data');
const PORT = process.env.DEMO_PORT || '4000';
fs.rmSync(DEMO_DIR, { recursive: true, force: true });
fs.mkdirSync(DEMO_DIR, { recursive: true });
process.chdir(root);

// Set before .env is read, so these win. Only GEMINI_API_KEY still comes from .env.
Object.assign(process.env, {
    DATA_DIR: DEMO_DIR, WA_OWN_DIR: path.join(DEMO_DIR, 'wa'), VAULT_DIR: path.join(DEMO_DIR, 'vault'),
    MONGODB_URI: '', TELEGRAM_BOT_TOKEN: 'demo', TELEGRAM_BOT_USERNAME: '', BOT_PHONE_NUMBER: '', NODE_ENV: 'development',
    SESSION_SECRET: require('crypto').randomBytes(32).toString('hex'), ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'demo-admin-123',
    ADMIN_TELEGRAM_CHAT_ID: '', ADMIN_WHATSAPP_NUMBER: '', GOOGLE_SHEETS_WEBHOOK_URL: '', RENDER_EXTERNAL_URL: '',
    WA_SESSION_DATA: '', WA_SESSION_BASE64: '', PUBLIC_URL: `http://localhost:${PORT}`, PORT
});

// 010 is not a real mobile prefix, so no sample number belongs to anybody
const PEOPLE = {
    free: { name: 'রাকিব (Free)', login: '01000000001', chatId: 9001 },
    pro: { name: 'সুমাইয়া (Pro)', login: '01000000002', jid: '8801000000002@s.whatsapp.net' },
    business: { name: 'তানভীর (Business)', login: '01000000003', jid: '8801000000003@s.whatsapp.net', own: '8801000000093' }
};
const PASSWORD = 'demo-1234';
const CHANNELS = {
    free: { label: 'রাকিব · Telegram', hint: 'Free প্যাকেজ। লক করা ফিচার আর লিমিট দেখুন।' },
    pro: { label: 'সুমাইয়া · WhatsApp', hint: 'Pro প্যাকেজ, আমাদের শেয়ার্ড নম্বরে।' },
    business: { label: 'তানভীর · নিজের নম্বর', hint: 'Business প্যাকেজ, নিজের ২য় নম্বরের বটে।' },
    stranger: { label: 'অচেনা লোক → তানভীরের নম্বর', hint: 'বট কোনো উত্তর দেবে না, এটাই ঠিক।' },
    guest: { label: 'একদম নতুন লোক · Telegram', hint: 'অ্যাকাউন্ট নেই। সাইনআপ করে /link কোড এখানে পাঠিয়ে দেখুন।' }
};
const STRANGER = '8801000000066@s.whatsapp.net';
const GUEST_CHAT = 9999;

const log = Object.fromEntries(Object.keys(CHANNELS).map(k => [k, []]));
const push = (channel, from, text, buttons) => log[channel]?.push({ from, text, buttons });
const tgChannel = chatId => ({ [PEOPLE.free.chatId]: 'free', [GUEST_CHAT]: 'guest' })[chatId];
const waChannel = jid => ({ [PEOPLE.pro.jid]: 'pro', [PEOPLE.business.jid]: 'business', [STRANGER]: 'stranger' })[jid];

// ---- fake Telegram ----
const tgHandlers = {};
class DemoTelegram {
    on(event, fn) { tgHandlers[event] = fn; }
    async sendMessage(chatId, text, options = {}) { push(tgChannel(chatId), 'bot', text, options.reply_markup?.inline_keyboard?.flat()); return {}; }
    async sendPhoto(chatId, file, { caption } = {}) { push(tgChannel(chatId), 'bot', `[ফাইল] ${caption || ''}`); }
    async sendDocument(chatId, file, options) { return this.sendPhoto(chatId, file, options); }
    async startPolling() {}
    async answerCallbackQuery() {}
    async getFileLink() { throw new Error('not in demo'); }
}
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'node-telegram-bot-api' ? DemoTelegram : load.call(this, request, ...rest); };

// ---- fake WhatsApp (patched before anything else loads it) ----
const QRCode = require('qrcode');
const whatsapp = require('../whatsapp');
let waHandler = null;
class DemoWa {
    constructor(options) { Object.assign(this, options); this.stopped = true; this.isConnected = false; this.qr = this.pairingCode = this.lastError = null; }
    async start() {
        this.stopped = false;
        fs.mkdirSync(this.authDir, { recursive: true });
        fs.writeFileSync(path.join(this.authDir, 'creds.json'), '{}');
        this.qr = await QRCode.toDataURL('SIUSHO demo: not a real login code', { scale: 8, margin: 2 });
        const known = await require('../services/db').findOne('users', { id: path.basename(this.authDir) });
        // A new number "scans" the QR by itself after a few seconds
        setTimeout(() => this.open(known?.ownWaNumber || `88010${String(Date.now()).slice(-8)}`), known?.ownWaNumber ? 0 : 7000);
    }
    async open(number) {
        if (this.stopped) return;
        this.qr = this.pairingCode = null;
        this.isConnected = true;
        this.sock = { user: { id: `${number}@s.whatsapp.net` } };
        await this.onOpen(this);
    }
    stop() { this.stopped = true; this.isConnected = false; this.qr = this.pairingCode = null; }
    async logout() { this.stop(); fs.rmSync(this.authDir, { recursive: true, force: true }); }
    async sendText(jid, text) { push(waChannel(jid), 'bot', text); return true; }
    async sendFile(jid, file, caption) { push(waChannel(jid), 'bot', `[ফাইল] ${caption}`); return true; }
    async requestPairingCode() { return (this.pairingCode = 'DEMO-1234'); }
}
const mainClient = new DemoWa({ label: 'main', authDir: path.join(DEMO_DIR, 'main') });
Object.assign(whatsapp, {
    WaClient: DemoWa,
    startMainWhatsApp: async ({ onMessage }) => { waHandler = onMessage; },
    getMainClient: () => mainClient,
    getMainNumber: () => '',
    requestNewPairingCode: async () => null,
    restoreSessionFromBase64: () => false, // the real one would overwrite the real WhatsApp login
    getWhatsAppStatus: () => ({ isConnected: true, currentPairingCode: null, currentQRCodeDataUrl: null, lastPairingError: null, sessionBase64: null })
});

const express = require('express');
const app = require('../server');
const listen = app.listen.bind(app);
app.listen = (port, cb) => listen(port, '127.0.0.1', cb); // this computer only
const db = require('../services/db');
const users = require('../services/users');
const billing = require('../services/billing');
const sessions = require('../services/sessions');
const waOwn = require('../services/waOwn');
const [finance, dues, clientsService, urgent, vault, usage] = ['finance', 'dues', 'clients', 'urgent', 'vault', 'usage'].map(n => require('../services/' + n));

const DAY = 24 * 3600 * 1000;
const ids = {};

async function seed() {
    for (const [key, p] of Object.entries(PEOPLE)) {
        const { user } = await users.registerWebUser({ name: p.name, phone: p.login, password: PASSWORD });
        ids[key] = user.id;
        const link = p.chatId ? { telegramChatId: String(p.chatId) } : { whatsappJid: p.jid, whatsappPhone: p.jid.split('@')[0] };
        await db.updateOne('users', { id: user.id }, { $set: link });
        for (const [type, amount, category, daysAgo] of [
            ['income', 25000, 'বেতন', 6], ['expense', 1200, 'বাজার', 5], ['expense', 350, 'মোবাইল রিচার্জ', 3],
            ['income', 5000, 'ফ্রিল্যান্স', 0], ['expense', 150, 'লাঞ্চ', 0], ['expense', 60, 'রিকশা ভাড়া', 0]
        ]) {
            const item = await finance.addTransaction(user.id, { type, amount, category });
            const when = new Date(Date.now() - daysAgo * DAY);
            await db.updateOne('finance', { id: item.id }, { $set: { date: db.getDhakaDateString(when), month: db.getDhakaMonthString(when), createdAt: when.toISOString() } });
        }
        if (key === 'free') continue;
        await dues.addDue(user.id, { type: 'receivable', personName: 'রহিম ভাই', amount: 3500, note: 'ধার' });
        await dues.addDue(user.id, { type: 'payable', personName: 'করিম স্টোর', amount: 800, note: 'বাকি' });
        await clientsService.addProject(user.id, { clientName: 'আলামিন', projectTask: 'ওয়েবসাইট ডিজাইন', deadlineISO: new Date(Date.now() + 4 * DAY).toISOString(), fee: 15000 });
        await vault.saveAttachment(user.id, { buffer: Buffer.from('Demo electricity bill'), originalName: 'bill.txt', caption: 'বিদ্যুৎ বিল', mimeType: 'text/plain' });
    }
    await usage.incrementAI(ids.free, 46); // close to the free limit of 50
    await usage.incrementAI(ids.pro, 312);
    await urgent.addUrgentTask(ids.business, { title: 'ট্যাক্স ফাইল জমা', firstAlertISO: new Date(Date.now() + DAY).toISOString(), repeatIntervalMins: 15 });
    await users.updateSettings({ paymentInstructions: 'ডেমো: এখানে আপনার bKash / Nagad নম্বর আর নিয়ম লিখবেন (অ্যাডমিন > প্ল্যান সেটিং)।' });
    await billing.activatePlan(ids.pro, 'pro', { amount: 299, reference: 'DEMO-TRX-1' });
    await billing.activatePlan(ids.business, 'business', { amount: 799, reference: 'DEMO-TRX-2' });

    const authDir = path.join(process.env.WA_OWN_DIR, ids.business);
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(path.join(authDir, 'creds.json'), '{}');
    await db.updateOne('users', { id: ids.business }, { $set: { ownWaEnabled: true, ownWaNumber: PEOPLE.business.own } });
    await waOwn.sync(ids.business);
}

// ---- simulator API ----
app.use('/demo', (req, res, next) => {
    const host = (req.headers.host || '').split(':')[0];
    if (!['localhost', '127.0.0.1'].includes(host)) return res.status(403).end();
    // JSON or file bodies only: another website open in the browser cannot post here
    if (req.method === 'POST' && !req.is(['json', 'application/octet-stream'])) return res.status(415).end();
    next();
});

async function deliver(channel, message) {
    if (channel === 'free' || channel === 'guest') {
        const id = channel === 'free' ? PEOPLE.free.chatId : GUEST_CHAT;
        return tgHandlers.message({ chat: { id, type: 'private' }, from: { first_name: channel === 'free' ? PEOPLE.free.name : 'নতুন লোক' }, text: message.text });
    }
    const onOwnNumber = channel === 'business' || channel === 'stranger';
    const client = onOwnNumber ? waOwn.getClient(ids.business) : mainClient;
    if (!client) return push(channel, 'note', 'তানভীরের নিজের নম্বর এখন চালু নেই (ডিসকানেক্ট করা বা প্যাকেজের মেয়াদ শেষ)।');
    const from = channel === 'stranger' ? STRANGER : PEOPLE[channel].jid;
    const incoming = { client, from, phoneJid: from, selfChat: false, name: '', type: 'text', size: 0, ...message };
    if (client.accept && !(await client.accept(incoming))) return push(channel, 'note', 'বট মেসেজটি উপেক্ষা করেছে, কারণ এই লোক নম্বরটির মালিক নয়।');
    return waHandler(incoming, onOwnNumber ? ids.business : null);
}

const fail = (res, err) => { console.error('[Demo]', err); res.status(500).json({ error: err.message }); };

app.post('/demo/send', async (req, res) => {
    const { channel, text, button } = req.body || {};
    if (!Object.hasOwn(CHANNELS, channel) || !text) return res.status(400).end();
    push(channel, 'user', String(text));
    res.json({ ok: true });
    try {
        if (button) {
            const id = channel === 'free' ? PEOPLE.free.chatId : GUEST_CHAT;
            await tgHandlers.callback_query({ id: '1', data: String(button), from: { first_name: 'Demo' }, message: { chat: { id, type: 'private' } } });
        } else await deliver(channel, { text: String(text).trim() });
    } catch (err) { console.error('[Demo]', err); }
});
app.post('/demo/file', express.raw({ type: 'application/octet-stream', limit: '21mb' }), async (req, res) => {
    const { channel, name = 'file', type = 'application/octet-stream', caption = '' } = req.query;
    if (!['pro', 'business'].includes(channel)) return res.status(400).end();
    push(channel, 'user', `[ফাইল: ${name}] ${caption}`);
    res.json({ ok: true });
    deliver(channel, { type: 'media', text: String(caption), fileName: String(name), mimeType: String(type), size: req.body.length, download: async () => req.body }).catch(e => console.error('[Demo]', e));
});
app.get('/demo/messages', (req, res) => res.json(log));
app.post('/demo/time', async (req, res) => {
    try {
        const { who, days } = req.body || {};
        if (!ids[who] || ![3, 1, -1].includes(days)) return res.status(400).end();
        const user = await users.getUserById(ids[who]);
        if (user.plan === 'free') return res.json({ message: 'আগে অ্যাডমিন প্যানেল থেকে একটা প্যাকেজ চালু করুন।' });
        await users.updateUserPlan(user.id, { expiresAt: new Date(Date.now() + days * DAY).toISOString() });
        await (days > 0 ? billing.sendExpiryNotices() : billing.downgradeExpired());
        await waOwn.syncAll();
        res.json({ message: 'হয়েছে। চ্যাটে বটের মেসেজ দেখুন।' });
    } catch (err) { fail(res, err); }
});
app.get('/demo/login/:who', async (req, res) => {
    const admin = req.params.who === 'admin';
    if (!admin && !Object.hasOwn(ids, req.params.who)) return res.status(404).end();
    const session = await sessions.createSession({ userId: admin ? 'admin' : ids[req.params.who], type: admin ? 'admin' : 'user' });
    res.cookie(admin ? 'siusho_admin' : 'siusho_user', session.token, { signed: true, httpOnly: true, sameSite: 'lax' });
    res.redirect(admin ? '/admin/billing' : '/dashboard');
});
app.get('/demo', (req, res) => res.sendFile(path.join(__dirname, 'demo.html')));
app.get('/demo/info', (req, res) => res.json({
    channels: CHANNELS, ai: Boolean(process.env.GEMINI_API_KEY),
    accounts: [['admin', 'অ্যাডমিন', 'admin', 'demo-admin-123'], ...Object.entries(PEOPLE).map(([k, p]) => [k, p.name, p.login, PASSWORD])]
}));

require('../index');
(async () => {
    while (!waHandler) await new Promise(r => setTimeout(r, 50));
    await seed();
    console.log(`\nডেমো চালু: http://localhost:${PORT}/demo\n`);
})().catch(err => { console.error(err); process.exit(1); });
