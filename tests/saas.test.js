// Runs the real bot code with Telegram, WhatsApp and Gemini replaced by fakes.
// Default storage is a temporary folder; set TEST_MONGODB_URI to run against MongoDB.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'siusho-test-'));
process.env.WA_OWN_DIR = path.join(process.env.DATA_DIR, 'wa');
Object.assign(process.env, {
    MONGODB_URI: process.env.TEST_MONGODB_URI || '', TELEGRAM_BOT_TOKEN: 'fake', GEMINI_API_KEY: '', NODE_ENV: 'test',
    SESSION_SECRET: 'test-secret-test-secret', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'admin-pass-123',
    PUBLIC_URL: 'https://example.test', PORT: '0', BOT_PHONE_NUMBER: '8801700000000', ADMIN_WHATSAPP_NUMBER: '01800000000', RENDER_EXTERNAL_URL: ''
});

// ---- fakes ----
const tg = { handlers: {}, sent: [] };
class FakeTelegram {
    on(event, fn) { tg.handlers[event] = fn; }
    async sendMessage(chatId, text) { tg.sent.push({ chatId, text }); return {}; }
    async startPolling() {}
    async answerCallbackQuery() {}
    async getFileLink() { return 'http://127.0.0.1:1/never'; }
}
let nextIntent = { intent: 'UNKNOWN', data: {} };
let aiCalls = 0;
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
    if (request === 'node-telegram-bot-api') return FakeTelegram;
    if (request === './ai/router') return { classifyIntent: async () => { aiCalls++; return nextIntent; } };
    return originalLoad.call(this, request, ...rest);
};

const whatsapp = require('../whatsapp');
const wa = { sent: [], handler: null, live: [] };
class FakeWa {
    constructor(options) { Object.assign(this, options); this.stopped = true; this.isConnected = false; wa.live.push(this); }
    async start() { this.stopped = false; fs.mkdirSync(this.authDir, { recursive: true }); fs.writeFileSync(path.join(this.authDir, 'creds.json'), '{}'); }
    async open(number) { this.isConnected = true; this.sock = { user: { id: `${number}:1@s.whatsapp.net` } }; await this.onOpen(this); }
    stop() { this.stopped = true; this.isConnected = false; }
    async logout() { this.stop(); fs.rmSync(this.authDir, { recursive: true, force: true }); }
    async sendText(jid, text) { wa.sent.push({ via: this.label, jid, text }); return true; }
}
const mainClient = new FakeWa({ label: 'main', authDir: path.join(process.env.DATA_DIR, 'main') });
whatsapp.WaClient = FakeWa;
whatsapp.startMainWhatsApp = async ({ onMessage }) => { wa.handler = onMessage; };
whatsapp.getMainClient = () => mainClient;

const app = require('../server');
let server;
const listen = app.listen.bind(app);
app.listen = (port, cb) => (server = listen(0, cb));
const db = require('../services/db');
const users = require('../services/users');
const plans = require('../services/plans');
const billing = require('../services/billing');
const usage = require('../services/usage');
const finance = require('../services/finance');
const vault = require('../services/vault');
const storage = require('../storage');
const waOwn = require('../services/waOwn');
require('../index');

const settle = () => new Promise(r => setTimeout(r, 60));
const DAY = 24 * 3600 * 1000;

let updateId = 0;
async function tgSay(chatId, text, name = 'T') {
    const before = tg.sent.length;
    tg.handlers.message({ chat: { id: chatId, type: 'private' }, from: { first_name: name }, text, message_id: ++updateId });
    for (let i = 0; i < 100 && tg.sent.length === before; i++) await new Promise(r => setTimeout(r, 10));
    await settle();
    return tg.sent.slice(before).filter(m => m.chatId === chatId).map(m => m.text).join('\n');
}
async function waSay(from, text, { client = mainClient, ownerId = null, phoneJid = from.endsWith('@s.whatsapp.net') ? from : null } = {}) {
    const incoming = { client, from, phoneJid, selfChat: false, name: 'W', type: 'text', text, size: 0 };
    if (client.accept && !(await client.accept(incoming))) return null;
    const before = wa.sent.length;
    await wa.handler(incoming, ownerId);
    await settle();
    return wa.sent.slice(before).map(m => m.text).join('\n');
}
const byTelegram = id => db.findOne('users', { telegramChatId: String(id) });
const register = async phone => (await users.registerWebUser({ name: 'Web', phone, password: 'password-1' })).user;

test.before(async () => {
    await db.waitForDatabase();
    if (process.env.TEST_MONGODB_URI) for (const c of db.COLLECTIONS) await db.deleteMany(c, {});
    for (let i = 0; i < 100 && !(server && wa.handler); i++) await new Promise(r => setTimeout(r, 20));
});
test.after(() => setTimeout(() => process.exit(process.exitCode || 0), 200));

test('data stays separate between two users', async () => {
    assert.match(await tgSay(1, 'লাঞ্চ ১৫০'), /150/);
    await tgSay(2, 'চা ২০');
    const [a, b] = [await byTelegram(1), await byTelegram(2)];
    nextIntent = { intent: 'FINANCE_DELETE_LAST', data: {} };
    await tgSay(2, 'আগেরটা মুছো');
    await tgSay(2, 'আগেরটা মুছো');
    assert.equal((await finance.getUserTransactions(a.id)).length, 1);
    assert.equal((await finance.getUserTransactions(b.id)).length, 0);
});

test('free plan: locked feature, AI quota, quick entries still work', async () => {
    nextIntent = { intent: 'DUE_ADD', data: { type: 'receivable', personName: 'রহিম', amount: 500 } };
    assert.match(await tgSay(3, 'রহিমের কাছে ৫০০ পাবো'), /🔒/);
    const user = await byTelegram(3);
    await usage.incrementAI(user.id, 49);
    const calls = aiCalls;
    assert.match(await tgSay(3, 'কিছু একটা বলো তো'), /সীমা শেষ/);
    assert.equal(aiCalls, calls, 'no AI call once the quota is used');
    assert.match(await tgSay(3, 'লাঞ্চ ১৫০'), /150/);
});

test('parallel messages cannot exceed the AI quota', async () => {
    await tgSay(31, 'লাঞ্চ ১০');
    const user = await byTelegram(31);
    await usage.incrementAI(user.id, 48);
    nextIntent = { intent: 'DUE_LIST', data: {} };
    await Promise.all(Array.from({ length: 6 }, () => tgSay(31, 'দেনা পাওনার তালিকা')));
    assert.equal(await usage.getAIUsed(user.id), 50);
});

test('free plan stops at 5 reminders and frees a slot after one ends', async () => {
    nextIntent = { intent: 'REMINDER', data: {} };
    for (let i = 0; i < 5; i++) assert.match(await tgSay(4, `${i + 10} মিনিট পর চা খাবো`), /Reminder Set/);
    assert.match(await tgSay(4, '30 মিনিট পর চা খাবো'), /সর্বোচ্চ 5টি/);
    const user = await byTelegram(4);
    const [first] = await storage.getRemindersByUser(user.id);
    await storage.cancelReminder(first.id, user.id);
    assert.match(await tgSay(4, '30 মিনিট পর চা খাবো'), /Reminder Set/);
});

test('vault space limit and delete', async () => {
    const { checkVaultSpace } = require('../services/entitlements');
    const user = await byTelegram(4);
    assert.ok((await checkVaultSpace(user, 19 * 1024 * 1024)).ok);
    assert.ok(!(await checkVaultSpace(user, 21 * 1024 * 1024)).ok);
    const saved = await vault.saveAttachment(user.id, { buffer: Buffer.from('x'), originalName: 'a.txt', caption: 'a', mimeType: 'text/plain' });
    assert.equal(await vault.deleteAttachment('someone-else', saved.id), false);
    assert.equal(await vault.deleteAttachment(user.id, saved.id), true);
    assert.equal(fs.existsSync(saved.storedPath), false);
});

test('activatePlan: renewal adds time, duplicate reference refused, user notified', async () => {
    const user = await byTelegram(1);
    const r1 = await billing.activatePlan(user.id, 'pro', { reference: 'TRX1', amount: 299 });
    const r2 = await billing.activatePlan(user.id, 'pro', { reference: 'TRX2', amount: 299 });
    assert.ok(Math.abs(new Date(r1.expiresAt) - Date.now() - 30 * DAY) < 5000);
    assert.ok(Math.abs(new Date(r2.expiresAt) - Date.now() - 60 * DAY) < 5000);
    assert.equal((await billing.activatePlan(user.id, 'pro', { reference: 'TRX2' })).success, false);
    const race = await Promise.all([3, 3].map(() => billing.activatePlan(user.id, 'pro', { reference: 'TRX3' })));
    assert.equal(race.filter(r => r.success).length, 1);
    for (const plan of ['free', 'nope', '__proto__']) assert.equal((await billing.activatePlan(user.id, plan)).success, false);
    await settle();
    assert.ok(tg.sent.some(m => m.chatId === '1' && /Pro প্যাকেজ চালু/.test(m.text)));
});

test('expiry: notice once, then downgrade without losing data', async () => {
    const user = await byTelegram(1);
    const count = re => tg.sent.filter(m => m.chatId === '1' && re.test(m.text)).length;
    const inDays = n => new Date(Date.now() + n * DAY).toISOString();
    await users.updateUserPlan(user.id, { expiresAt: inDays(2) });
    await billing.sendExpiryNotices();
    assert.equal(count(/৩ দিন পর|আগামীকাল/), 0);
    await users.updateUserPlan(user.id, { expiresAt: inDays(3) });
    await billing.sendExpiryNotices(); await billing.sendExpiryNotices();
    assert.equal(count(/৩ দিন পর/), 1);
    await users.updateUserPlan(user.id, { expiresAt: inDays(1) });
    await billing.sendExpiryNotices(); await billing.sendExpiryNotices();
    assert.equal(count(/আগামীকাল/), 1);

    await users.updateUserPlan(user.id, { expiresAt: inDays(-1) });
    assert.equal((await plans.getEffectivePlan(await users.getUserById(user.id))).key, 'free');
    await billing.downgradeExpired(); await settle();
    const after = await users.getUserById(user.id);
    assert.equal(after.plan, 'free');
    assert.equal(after.previousPlan, 'pro');
    assert.equal(count(/মেয়াদ শেষ হয়েছে|মেয়াদ শেষ হয়েছে/), 1);
    assert.equal((await finance.getUserTransactions(user.id)).length, 1);
});

test('admin can create, change and protect plans', async () => {
    assert.ok((await plans.savePlan('own-lite', { name: 'Own', price: '৪৯৯', durationDays: 15, active: true, limits: { aiMessagesPerMonth: 7 }, features: { whatsappOwn: true } })).success);
    const p = await plans.getPlan('own-lite');
    assert.deepEqual([p.price, p.durationDays, p.limits.aiMessagesPerMonth, p.features.dues], [499, 15, 7, false]);
    const user = await byTelegram(2);
    await billing.activatePlan(user.id, 'own-lite');
    assert.equal((await plans.deletePlan('own-lite')).success, false);
    assert.equal((await plans.deletePlan('free')).success, false);
    assert.equal((await plans.savePlan('Bad Key!', {})).success, false);
});

test("registering someone else's phone does not expose their WhatsApp data", async () => {
    const victim = '8801711111111@s.whatsapp.net';
    const attacker = await register('01711111111');
    await waSay(victim, 'লাঞ্চ ১৫০');
    assert.equal((await finance.getUserTransactions(attacker.id)).length, 0);
});

test('linking merges bot data, gives one trial per phone, works through @lid', async () => {
    const jid = '8801722222222@s.whatsapp.net';
    await waSay(jid, 'লাঞ্চ ১৫০');
    const web = await register('01722222222');
    const code = await users.generateLinkCode(web.id);
    assert.match(await waSay('5551234@lid', `/link ${code}`, { phoneJid: jid }), /অভিনন্দন/);
    const linked = await users.getUserById(web.id);
    assert.equal(linked.plan, 'pro');
    assert.equal((await finance.getUserTransactions(web.id)).length, 1);
    await waSay(jid, 'চা ১০');
    await waSay('5551234@lid', 'চা ১০');
    assert.equal((await finance.getUserTransactions(web.id)).length, 3);

    const second = await register('01733333333');
    assert.match(await waSay(jid, `/link ${await users.generateLinkCode(second.id)}`), /অভিনন্দন/);
    assert.equal((await users.getUserById(second.id)).plan, 'free', 'no second trial for the same phone');
    assert.equal((await finance.getUserTransactions(web.id)).length, 3, 'the first web account keeps its data');
});

test('link code guessing is limited', async () => {
    const replies = [];
    for (let i = 0; i < 7; i++) replies.push(await waSay('8801744444444@s.whatsapp.net', '/link 000000'));
    assert.match(replies[4], /❌/);
    assert.match(replies[5], /অনেকবার/);
    assert.equal(replies[6], '');
});

test('own number: answers only its owner, notifies through it, follows the plan', async () => {
    const owner = await register('01755555555');
    assert.equal((await waOwn.connect(owner.id)).success, false, 'free plan may not connect');
    await billing.activatePlan(owner.id, 'business'); await settle();
    assert.ok((await waOwn.connect(owner.id)).success);
    let client = wa.live.at(-1);
    await client.open('8801999999999');
    assert.equal((await users.getUserById(owner.id)).ownWaNumber, '8801999999999');

    const via = { client, ownerId: owner.id };
    const phone = '8801755555555@s.whatsapp.net';
    assert.equal(await waSay('8801666666666@s.whatsapp.net', 'লাঞ্চ ১৫০', via), null, 'stranger ignored');
    assert.equal(await waSay('8801666666666@s.whatsapp.net', '/link 123456', via), '', 'wrong code stays silent');
    assert.match(await waSay(phone, `/link ${await users.generateLinkCode(owner.id)}`, via), /মূল নম্বর/);
    assert.match(await waSay(phone, 'লাঞ্চ ১৫০', via), /150/);
    assert.equal((await finance.getUserTransactions(owner.id)).length, 1);
    assert.equal(wa.sent.at(-1).via, `own:${owner.id}`);

    // Another customer cannot take the same number
    const other = await register('01766666666');
    await billing.activatePlan(other.id, 'business'); await settle();
    await waOwn.connect(other.id);
    await wa.live.at(-1).open('8801999999999');
    assert.equal(waOwn.getClient(other.id), null);
    assert.match(waOwn.getStatus(other.id).error, /অন্য একটি অ্যাকাউন্টে/);

    // Expiry stops it but keeps the login; renewal resumes it
    await users.updateUserPlan(owner.id, { expiresAt: new Date(Date.now() - 1000).toISOString() });
    await waOwn.syncAll();
    assert.equal(client.stopped, true);
    assert.ok(fs.existsSync(path.join(client.authDir, 'creds.json')));
    await billing.activatePlan(owner.id, 'business'); await settle();
    client = wa.live.at(-1);
    assert.equal(client.label, `own:${owner.id}`);
    assert.equal(client.stopped, false);
});

test('suspended users and floods are blocked', async () => {
    await tgSay(50, 'লাঞ্চ ১৫০');
    const user = await byTelegram(50);
    await users.updateUserPlan(user.id, { status: 'suspended' });
    assert.match(await tgSay(50, 'লাঞ্চ ১৫০'), /⛔/);
    assert.equal((await finance.getUserTransactions(user.id)).length, 1);
    await Promise.all(Array.from({ length: 40 }, () => tgSay(51, 'লাঞ্চ ১০')));
    assert.equal((await finance.getUserTransactions((await byTelegram(51)).id)).length, 20);
});

test('cancelled reminders do not ring, due ones do', async () => {
    await tgSay(60, 'লাঞ্চ ১০');
    const user = await byTelegram(60);
    const sent = () => tg.sent.filter(m => m.chatId === '60' && /REMINDER ALERT/.test(m.text)).length;
    nextIntent = { intent: 'REMINDER', data: {} };
    await tgSay(60, '1 সেকেন্ড পর চা খাবো');
    const [rem] = await storage.getRemindersByUser(user.id);
    await storage.cancelReminder(rem.id, user.id);
    await new Promise(r => setTimeout(r, 1300));
    assert.equal(sent(), 0);
    await tgSay(60, '1 সেকেন্ড পর চা খাবো');
    await new Promise(r => setTimeout(r, 1300));
    assert.equal(sent(), 1);
});

test('web pages: roles, CSRF, plan editing and manual activation', async () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const go = (url, cookie, form) => fetch(base + url, {
        redirect: 'manual', method: form ? 'POST' : 'GET', headers: { cookie: cookie || '' }, body: form && new URLSearchParams(form)
    });
    const login = async (url, form) => (await go(url, '', form)).headers.get('set-cookie').split(';')[0];
    const user = await register('01777777777');
    const uc = await login('/login', { login: '01777777777', password: 'password-1' });
    const ac = await login('/admin/login', { username: 'admin', password: 'admin-pass-123' });

    for (const p of ['/dashboard', '/dashboard/transactions', '/dashboard/billing', '/dashboard/whatsapp', '/dashboard/vault', '/dashboard/settings']) {
        const res = await go(p, uc); const html = await res.text();
        assert.equal(res.status, 200, p); assert.doesNotMatch(html, /undefined|\[object|NaN/, p);
        assert.equal((await go(p)).status, 302, p);
    }
    for (const p of ['/admin', '/admin/billing', '/admin/payments', '/admin/plans', '/admin/whatsapp', '/admin/settings']) {
        const res = await go(p, ac); const html = await res.text();
        assert.equal(res.status, 200, p); assert.doesNotMatch(html, /undefined|\[object|NaN/, p);
        assert.equal((await go(p, uc)).status, 302, `${p} is admin only`);
    }
    const urgentTasks = require('../services/urgent');
    const alarm = await urgentTasks.addUrgentTask(user.id, { title: 'ভাইভা <b>', firstAlertISO: new Date(Date.now() + 3600e3).toISOString(), repeatIntervalMins: 15 });
    const foreign = await urgentTasks.addUrgentTask('usr_other', { title: 'x', firstAlertISO: new Date(Date.now() + 3600e3).toISOString() });
    const dash = await (await go('/dashboard', uc)).text();
    assert.match(dash, /ভাইভা &lt;b&gt;/);
    const token = dash.match(/name="_csrf" value="([^"]+)"/)[1];
    for (const id of [alarm.id, foreign.id]) await go('/dashboard/cancel-reminder', uc, { _csrf: token, reminderId: id });
    assert.equal((await urgentTasks.getActiveTasks(user.id)).length, 0);
    assert.equal((await urgentTasks.getActiveTasks('usr_other')).length, 1, 'cannot cancel another account\'s alarm');
    assert.equal('sessionBase64' in await (await go('/admin/status-json', ac)).json(), false);

    const _csrf = (await (await go('/admin/plans', ac)).text()).match(/name="_csrf" value="([^"]+)"/)[1];
    assert.equal((await go('/admin/billing/activate', ac, { userId: user.id, plan: 'pro' })).status, 403);
    await go('/admin/plans/save', ac, { _csrf, key: 'pro', name: 'Pro', price: 350, durationDays: 30, active: 'on', limit_aiMessagesPerMonth: 5, limit_activeReminders: 5, limit_vaultMB: 5, feature_telegram: 'on' });
    const res = await go('/admin/billing/activate', ac, { _csrf, userId: user.id, plan: 'pro', months: 2, amount: '', reference: 'WEB1' });
    assert.match(res.headers.get('location'), /saved=1/);
    const [payment] = await billing.getPayments({ userId: user.id });
    assert.deepEqual([payment.amount, payment.months, payment.source], [700, 2, 'admin_manual']);
    assert.equal((await plans.getEffectivePlan(await users.getUserById(user.id))).limits.aiMessagesPerMonth, 5, 'new limits apply without a restart');
    assert.match(decodeURIComponent((await go('/dashboard/export.csv', uc)).headers.get('location')), /CSV/);
    assert.match(await (await go('/dashboard/billing', uc)).text(), /350/);
});

test('landing page shows live plans from the admin panel, safely escaped', async () => {
    const page = async url => (await fetch(`http://127.0.0.1:${server.address().port}${url}`)).text();
    await plans.savePlan('gold', { name: '<b>Gold</b>', price: 1234, durationDays: 30, active: true, limits: {}, features: {} });
    let html = await page('/');
    assert.match(html, /১,২৩৪/);
    assert.match(html, /&lt;b&gt;Gold/);
    assert.doesNotMatch(html, /undefined|\[object|NaN|<b>Gold/);
    await plans.savePlan('gold', { name: 'Gold', price: 1234, active: false });
    assert.doesNotMatch(await page('/'), /Gold/, 'plans not for sale stay hidden');
    assert.match(await page('/?tab=login&error=%3Cscript%3Ex'), /&lt;script&gt;x/);
    assert.match(await page('/?tab=register'), /action="\/register"/);
});
