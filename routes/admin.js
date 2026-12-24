/** Admin panel pages, plus plan and payment actions */
const plansService = require('../services/plans');
const billing = require('../services/billing');
const usage = require('../services/usage');
const usersService = require('../services/users');
const waOwn = require('../services/waOwn');
const db = require('../services/db');
const { getWhatsAppStatus, getMainNumber } = require('../whatsapp');
const ui = require('./ui');

const { FEATURES, LIMITS, FREE_KEY } = plansService;
const { escapeHtml: h, icon, badge, empty, table, taka, num, limitText } = ui;
const WEEK = 7 * 24 * 3600 * 1000;
const MENU = [
    ['/admin', 'home', 'ওভারভিউ'], ['/admin/billing', 'users', 'কাস্টমার'], ['/admin/payments', 'card', 'পেমেন্ট'],
    ['/admin/plans', 'tag', 'প্ল্যান ও দাম'], ['/admin/whatsapp', 'phone', 'WhatsApp সংযোগ'], ['/admin/settings', 'gear', 'সেটিংস']
];

const send = (req, res, path, options) => res.send(ui.shell({ admin: true, menu: MENU, path, query: req.query, logout: '/admin/logout', user: { name: 'অ্যাডমিন', detail: 'পুরো নিয়ন্ত্রণ' }, ...options }));
const back = (res, path, result) => res.redirect(`${path}?${result.success ? 'saved=1' : 'error=' + encodeURIComponent(result.error)}`);
const csrfField = req => `<input type="hidden" name="_csrf" value="${h(req.adminSession.csrfToken)}">`;
const person = (name, detail) => `<div class="person"><span class="avatar">${ui.initial(name)}</span><div><b>${h(name)}</b><small>${h(detail)}</small></div></div>`;
const isPaid = u => u.plan !== FREE_KEY && !plansService.isExpired(u);
const isEnding = u => isPaid(u) && u.planExpiresAt && new Date(u.planExpiresAt) - Date.now() <= WEEK;
const contactOf = u => u.whatsappPhone || u.phone || u.email || (u.telegramChatId ? 'Telegram ইউজার' : '-');
const paymentRow = p => `<tr><td class="nowrap">${ui.date(p.createdAt)}</td><td><b>${h(p.userName || '-')}</b></td><td>${h(p.planName || p.plan)} ${p.source === 'trial' ? badge('ট্রায়াল', 'info') : `<small>${num(p.months)} মেয়াদ</small>`}</td><td class="nowrap">${ui.date(p.expiresAt)}</td><td>${p.source === 'trial' ? '-' : h(p.reference || '-')}${p.note ? `<small>${h(p.note)}</small>` : ''}</td><td class="num"><b>${taka(p.amount || 0)}</b></td></tr>`;
const botNumber = () => (getMainNumber() ? `+${getMainNumber()}` : 'কানেক্ট আছে');
const PAYMENT_HEADS = ['তারিখ', 'কাস্টমার', 'প্ল্যান', 'মেয়াদ পর্যন্ত', 'TrxID / নোট', '>টাকা'];

module.exports = function registerAdminPages(app, { requireAdmin, requireCsrf }) {
    const adminPost = [requireAdmin, requireCsrf('adminSession')];

    // ---------------- Overview ----------------
    app.get('/admin', requireAdmin, async (req, res) => {
        const [users, plans, payments] = await Promise.all([usersService.getAllUsersAdmin(), plansService.getPlans(), billing.getPayments({}, 6)]);
        const stats = await billing.getAdminStats(users);
        const online = getWhatsAppStatus().isConnected;
        const ending = users.filter(isEnding).sort((a, b) => new Date(a.planExpiresAt) - new Date(b.planExpiresAt)).slice(0, 6);
        const newest = [...users].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 5);
        const planName = u => (isPaid(u) && plans[u.plan] ? plans[u.plan] : plans[FREE_KEY]).name;
        send(req, res, '/admin', {
            title: 'ওভারভিউ', subtitle: ui.date(Date.now()), actions: `<a class="btn btn-primary" href="/admin/billing">${icon('users')}কাস্টমার দেখুন</a>`,
            body: `${online ? '' : ui.note('warn', '<b>WhatsApp বট কানেক্ট করা নেই।</b><p>কাস্টমাররা শেয়ার্ড WhatsApp নম্বরে এখন উত্তর পাবে না।</p>', '<a class="btn btn-sm" href="/admin/whatsapp">কানেক্ট করুন</a>')}
<div class="grid stats">${ui.stat('users', 'মোট কাস্টমার', num(stats.total))}${ui.stat('check', 'পেইড ও ট্রায়াল', num(stats.paid))}${ui.stat('wallet', 'এই মাসের আয়', taka(stats.revenue))}${ui.stat('clock', '৭ দিনে মেয়াদ শেষ', num(stats.expiringSoon))}</div>
<div class="two"><section class="card"><div class="head"><h2>মেয়াদ শেষ হচ্ছে</h2><a href="/admin/billing?f=ending">সব দেখুন</a></div>${ending.length ? `<ul class="list">${ending.map(u => `<li><span class="avatar">${ui.initial(u.name)}</span><div><b>${h(u.name)}</b><small>${h(planName(u))}, ${ui.date(u.planExpiresAt)} পর্যন্ত</small></div><a class="btn btn-sm" href="/admin/billing?q=${encodeURIComponent(u.id)}">রিনিউ</a></li>`).join('')}</ul>` : empty('clock', 'আগামী ৭ দিনে কারও মেয়াদ শেষ নেই')}</section>
<section class="card"><div class="head"><h2>সিস্টেমের অবস্থা</h2></div><ul class="list"><li><div><b>শেয়ার্ড WhatsApp</b><small>${online ? h(botNumber()) : 'স্ক্যান করতে হবে'}</small></div>${online ? badge('চালু', 'good', true) : badge('বন্ধ', 'warn', true)}</li>
<li><div><b>কাস্টমারদের নিজস্ব নম্বর</b><small>সর্বোচ্চ ${num(await waOwn.maxConnections())}টি চলতে পারে</small></div><b>${num(waOwn.countConnected())}টি চালু</b></li>
<li><div><b>ডাটাবেস</b><small>${db.isMongoConnected() ? 'MongoDB' : 'এই কম্পিউটারের ফাইলে, শুধু টেস্টের জন্য'}</small></div>${db.isMongoConnected() ? badge('চালু', 'good', true) : badge('লোকাল', 'warn', true)}</li></ul></section></div>
<section class="card"><div class="head"><h2>সাম্প্রতিক পেমেন্ট</h2><a href="/admin/payments">সব দেখুন</a></div>${payments.length ? table(PAYMENT_HEADS, payments.map(paymentRow)) : empty('card', 'এখনও কোনো পেমেন্ট নেই')}</section>
<section class="card"><div class="head"><h2>নতুন কাস্টমার</h2><a href="/admin/billing">সব দেখুন</a></div>${newest.length ? `<ul class="list">${newest.map(u => `<li><span class="avatar">${ui.initial(u.name)}</span><div><b>${h(u.name)}</b><small>${h(contactOf(u))}</small></div>${badge(planName(u), isPaid(u) ? 'info' : '')}<span class="muted nowrap">${ui.date(u.createdAt)}</span></li>`).join('')}</ul>` : empty('users', 'এখনও কোনো কাস্টমার নেই')}</section>`
        });
    });

    // ---------------- Customers ----------------
    app.get('/admin/billing', requireAdmin, async (req, res) => {
        const q = String(req.query.q || '').trim();
        const [allUsers, plans, aiUsed] = await Promise.all([usersService.getAllUsersAdmin(), plansService.getPlans(), usage.getAllAIUsedAdmin()]);
        const FILTERS = {
            all: ['সবাই', () => true], paid: ['পেইড ও ট্রায়াল', isPaid], free: ['Free', u => !isPaid(u)],
            ending: ['মেয়াদ শেষ হচ্ছে', isEnding], suspended: ['বন্ধ রাখা', u => u.status === 'suspended']
        };
        const f = Object.hasOwn(FILTERS, String(req.query.f)) ? String(req.query.f) : 'all';
        const needle = q.toLowerCase();
        const phoneNeedle = usersService.normalizePhone(q);
        const matches = allUsers.filter(u => FILTERS[f][1](u) && (!q
            || [u.id, u.name, u.email].some(v => String(v || '').toLowerCase().includes(needle))
            || (phoneNeedle.length >= 4 && [u.phone, u.whatsappPhone, u.ownWaNumber].some(v => String(v || '').includes(phoneNeedle)))));
        const shown = matches.slice(0, 100);
        const paidPlans = Object.values(plans).filter(p => p.key !== FREE_KEY);

        const rows = shown.map(u => {
            const plan = plansService.isExpired(u) || !plans[u.plan] ? plans[FREE_KEY] : plans[u.plan];
            const off = u.status === 'suspended';
            const own = u.ownWaNumber && waOwn.getStatus(u.id).connected;
            const links = [u.telegramChatId && badge('Telegram', 'info'), u.whatsappJid && badge('WhatsApp', 'good'), u.ownWaNumber && badge(`নিজের নম্বর${own ? '' : ' (বন্ধ)'}`, own ? 'good' : 'warn')].filter(Boolean);
            return `<tr><td>${person(u.name, contactOf(u))}</td><td>${badge(plan.name, plan.key === FREE_KEY ? '' : 'info')}${u.planExpiresAt ? `<small>${ui.date(u.planExpiresAt)} পর্যন্ত</small>` : ''}</td>
<td class="nowrap">${num(aiUsed[u.id])} / ${limitText(plan.limits.aiMessagesPerMonth)}</td><td><div class="acts" style="gap:6px">${links.join('') || badge('যুক্ত নয়')}</div></td><td>${off ? badge('বন্ধ রাখা', 'bad', true) : badge('সচল', 'good', true)}</td>
<td class="num"><button type="button" class="btn btn-sm" data-user="${h(JSON.stringify({ id: u.id, name: u.name, detail: contactOf(u), plan: u.plan, paid: u.plan !== FREE_KEY, off }))}">ম্যানেজ</button></td></tr>`;
        });

        send(req, res, '/admin/billing', {
            title: 'কাস্টমার', subtitle: 'প্ল্যান দিন, রিনিউ করুন বা অ্যাকাউন্ট বন্ধ রাখুন',
            body: `<form method="GET" class="row" role="search"><label class="field" style="flex:1 1 260px;max-width:460px">কাস্টমার খুঁজুন<input class="input" type="search" name="q" value="${h(q)}" placeholder="নাম, নম্বর, ইমেইল বা ইউজার আইডি"></label><input type="hidden" name="f" value="${f}"><button class="btn">খুঁজুন</button></form>
<nav class="tabs" aria-label="ফিল্টার">${Object.entries(FILTERS).map(([key, [label, test]]) => `<a href="/admin/billing?f=${key}${q ? `&amp;q=${encodeURIComponent(q)}` : ''}"${key === f ? ' aria-current="true"' : ''}>${label} (${num(allUsers.filter(test).length)})</a>`).join('')}</nav>
<section class="card"><div class="head"><h2>${FILTERS[f][0]}</h2>${matches.length > shown.length ? `<span class="muted">${num(matches.length)} জনের মধ্যে প্রথম ${shown.length} জন। বাকিদের খুঁজে নিন।</span>` : ''}</div>${rows.length ? table(['কাস্টমার', 'প্ল্যান', 'AI ব্যবহার (এই মাস)', 'সংযোগ', 'অবস্থা', ''], rows) : empty('users', 'কেউ পাওয়া যায়নি')}</section>
<dialog id="manage" aria-labelledby="mName"><div class="head"><div><h2 id="mName"></h2><p class="sub" id="mDetail"></p></div><button type="button" class="icon-btn" data-close aria-label="বন্ধ করুন">${icon('x')}</button></div>
<form method="POST" action="/admin/billing/activate" class="stack">${csrfField(req)}<input type="hidden" name="userId"><h3>প্ল্যান চালু বা রিনিউ</h3>
${paidPlans.length ? `<div class="row"><label class="field">প্ল্যান<select class="input" name="plan">${paidPlans.map(p => `<option value="${h(p.key)}" data-price="${p.price}">${h(p.name)} (${taka(p.price)} / ${num(p.durationDays)} দিন)</option>`).join('')}</select></label><label class="field" style="flex:0 1 110px">কত মেয়াদ<input class="input" type="number" name="months" min="1" max="36" value="1" required></label></div>
<div class="row"><label class="field">কত টাকা পেয়েছেন<input class="input" type="number" name="amount" min="0"></label><label class="field">TrxID<input class="input" name="reference" autocomplete="off"></label></div><label class="field">নোট (না দিলেও চলবে)<input class="input" name="note"></label>
<p class="muted">একই প্ল্যান দিলে বাকি দিনের সাথে যোগ হয়। অন্য প্ল্যান দিলে আজ থেকে নতুন মেয়াদ শুরু হয়, আগের বাকি দিন যোগ হয় না।</p><button class="btn btn-primary">প্ল্যান চালু করুন</button>` : '<p class="muted">আগে “প্ল্যান ও দাম” থেকে একটি পেইড প্ল্যান বানান।</p>'}</form><hr>
<div class="acts"><form method="POST" action="/admin/user-update" id="mStatus">${csrfField(req)}<input type="hidden" name="userId"><input type="hidden" name="status"><button class="btn btn-sm"></button></form>
<form method="POST" action="/admin/billing/cancel" id="mCancel" data-confirm="প্যাকেজ এখনই বন্ধ করে Free করবেন?">${csrfField(req)}<input type="hidden" name="userId"><button class="btn btn-sm btn-danger">প্যাকেজ বাতিল করুন</button></form></div></dialog>
<script>{const d=document.getElementById('manage'),f=d.querySelector('form'),s=document.getElementById('mStatus'),price=()=>{if(f.plan)f.amount.value=f.plan.selectedOptions[0].dataset.price*(f.months.value||1)};
if(f.plan){f.plan.addEventListener('change',price);f.months.addEventListener('input',price)}
document.querySelectorAll('[data-user]').forEach(b=>b.addEventListener('click',()=>{const u=JSON.parse(b.dataset.user);f.reset();d.querySelectorAll('[name=userId]').forEach(i=>{i.value=u.id});
document.getElementById('mName').textContent=u.name;document.getElementById('mDetail').textContent=u.detail;if(f.plan&&[...f.plan.options].some(o=>o.value===u.plan))f.plan.value=u.plan;price();
s.status.value=u.off?'active':'suspended';const btn=s.querySelector('button');btn.textContent=u.off?'অ্যাকাউন্ট আবার চালু করুন':'অ্যাকাউন্ট বন্ধ রাখুন';btn.classList.toggle('btn-danger',!u.off);
if(u.off)delete s.dataset.confirm;else s.dataset.confirm='অ্যাকাউন্টটি বন্ধ রাখবেন? কাস্টমার বট ও প্যানেল ব্যবহার করতে পারবে না।';document.getElementById('mCancel').hidden=!u.paid;d.showModal()}))}</script>`
        });
    });

    app.post('/admin/billing/activate', adminPost, async (req, res) => {
        const { userId, plan: planKey, months, amount, reference, note } = req.body;
        const plan = await plansService.getPlan(String(planKey || ''));
        const count = parseInt(months, 10) || 1;
        const result = !plan || !userId ? { success: false, error: 'ইউজার বা প্ল্যান সঠিক নয়।' } : await billing.activatePlan(String(userId), plan.key, {
            months: count, source: 'admin_manual', reference, note,
            amount: String(amount ?? '').trim() === '' ? plan.price * count : Number(amount)
        });
        back(res, '/admin/billing', result);
    });

    app.post('/admin/billing/cancel', adminPost, async (req, res) => {
        const user = await usersService.getUserById(String(req.body.userId || ''));
        const done = user && user.plan !== FREE_KEY && await billing.moveToFree(user, 'ℹ️ আপনার প্যাকেজটি বন্ধ করা হয়েছে। আপনার সব ডেটা নিরাপদে আছে।');
        back(res, '/admin/billing', done ? { success: true } : { success: false, error: 'প্যাকেজ বন্ধ করা যায়নি।' });
    });

    // ---------------- Payments ----------------
    app.get('/admin/payments', requireAdmin, async (req, res) => {
        const [payments, users] = await Promise.all([billing.getPayments({}, 200), usersService.getAllUsersAdmin()]);
        const stats = await billing.getAdminStats(users);
        send(req, res, '/admin/payments', {
            title: 'পেমেন্ট', subtitle: 'কে কবে কত টাকা দিয়েছে', actions: `<a class="btn btn-primary" href="/admin/billing">পেমেন্ট যোগ করুন</a>`,
            body: `<div class="grid stats">${ui.stat('wallet', 'এই মাসের আয়', taka(stats.revenue))}${ui.stat('check', 'পেইড ও ট্রায়াল কাস্টমার', num(stats.paid))}</div>
<section class="card"><div class="head"><h2>সব পেমেন্ট</h2><span class="muted">সর্বশেষ 200টি পর্যন্ত</span></div>${payments.length ? table(PAYMENT_HEADS, payments.map(paymentRow)) : empty('card', 'এখনও কোনো পেমেন্ট নেই', 'কাস্টমার পেজে গিয়ে প্ল্যান চালু করলে এখানে দেখাবে।')}</section>`
        });
    });

    // ---------------- Plans ----------------
    const planForm = (plan, csrf) => `<form method="POST" action="/admin/plans/save" class="stack">${csrf}
<div class="row"><label class="field">নাম<input class="input" name="name" value="${h(plan?.name || '')}" required></label><label class="field">দাম (৳)<input class="input" type="number" min="0" name="price" value="${plan?.price ?? ''}" required></label>
<label class="field">মেয়াদ (দিন)${plan?.key === FREE_KEY ? '<input class="input" value="সীমাহীন" disabled>' : `<input class="input" type="number" min="1" name="durationDays" value="${plan?.durationDays ?? 30}" required>`}</label>
<label class="field">সাজানোর ক্রম<input class="input" type="number" name="sort" value="${plan?.sort ?? 10}"></label><label class="field">কোড (ইংরেজি)<input class="input" name="key" value="${h(plan?.key || '')}" ${plan ? 'readonly' : 'placeholder="pro-own"'} required></label></div>
<fieldset><legend>লিমিট</legend><div class="row">${Object.entries(LIMITS).map(([k, label]) => `<label class="field">${label}<input class="input" type="number" min="-1" name="limit_${k}" value="${plan?.limits[k] ?? 0}" required></label>`).join('')}</div><p class="muted" style="margin-top:6px">-1 মানে আনলিমিটেড, 0 মানে বন্ধ।</p></fieldset>
<fieldset><legend>সুবিধা</legend><div class="checks">${Object.entries(FEATURES).map(([k, label]) => `<label class="switch"><input type="checkbox" name="feature_${k}" ${plan?.features[k] ? 'checked' : ''}>${label}</label>`).join('')}</div></fieldset>
${plan?.key === FREE_KEY ? '' : `<fieldset><legend>বিক্রি</legend><label class="switch"><input type="checkbox" name="active" ${!plan || plan.active ? 'checked' : ''}>নতুন কাস্টমার এই প্ল্যান দেখবে</label><p class="muted">বন্ধ করলেও যারা আগে কিনেছে তারা ব্যবহার করতে পারবে।</p></fieldset>`}
<div><button class="btn btn-primary">${plan ? 'সেভ করুন' : 'প্ল্যান তৈরি করুন'}</button></div></form>`;

    app.get('/admin/plans', requireAdmin, async (req, res) => {
        const [plans, trial, settings, users] = await Promise.all([plansService.getPlans(), plansService.getTrial(), usersService.getSettings(), usersService.getAllUsersAdmin()]);
        const csrf = csrfField(req);
        const count = key => users.filter(u => (isPaid(u) && plans[u.plan] ? u.plan : FREE_KEY) === key).length;
        send(req, res, '/admin/plans', {
            title: 'প্ল্যান ও দাম', subtitle: 'এখানে বদলালে ল্যান্ডিং পেজ আর কাস্টমার প্যানেলেও সাথে সাথে বদলাবে',
            body: `${Object.values(plans).map(p => `<section class="card"><details><summary><span class="stack" style="gap:4px"><span class="acts"><span style="font-size:19px">${h(p.name)}</span>${p.active ? '' : badge('বিক্রি বন্ধ')}${p.features.whatsappOwn ? badge('নিজের নম্বর', 'info') : ''}${trial.enabled && trial.plan === p.key ? badge(`${num(trial.days)} দিন ট্রায়াল`, 'good') : ''}</span>
<span class="muted" style="font-weight:400">${taka(p.price)}${p.durationDays ? ` / ${num(p.durationDays)} দিন` : ''} · AI মেসেজ ${limitText(p.limits.aiMessagesPerMonth)} · ${num(count(p.key))} জন ব্যবহার করছে</span></span></summary>${planForm(p, csrf)}
${p.key === FREE_KEY ? '' : `<form method="POST" action="/admin/plans/delete" style="margin-top:12px" data-confirm="প্ল্যানটি মুছবেন?">${csrf}<input type="hidden" name="key" value="${h(p.key)}"><button class="btn btn-danger">প্ল্যান মুছুন</button></form>`}</details></section>`).join('')}
<section class="card"><details><summary>নতুন প্ল্যান যোগ করুন</summary>${planForm(null, csrf)}</details></section>
<section class="card"><div class="head"><h2>ট্রায়াল, সাপোর্ট ও পেমেন্টের নিয়ম</h2></div><form method="POST" action="/admin/plans/settings" class="stack">${csrf}
<div class="row"><label class="field">নতুন কাস্টমারের ট্রায়াল<select class="input" name="trialEnabled"><option value="1" ${trial.enabled ? 'selected' : ''}>চালু</option><option value="0" ${trial.enabled ? '' : 'selected'}>বন্ধ</option></select></label>
<label class="field">ট্রায়ালের প্ল্যান<select class="input" name="trialPlan">${Object.values(plans).filter(p => p.key !== FREE_KEY).map(p => `<option value="${h(p.key)}" ${p.key === trial.plan ? 'selected' : ''}>${h(p.name)}</option>`).join('')}</select></label><label class="field">কত দিন<input class="input" type="number" min="1" name="trialDays" value="${trial.days}"></label></div>
<div class="row"><label class="field">সাপোর্ট WhatsApp নম্বর<input class="input" name="supportWhatsapp" inputmode="tel" value="${h(settings.supportWhatsapp || process.env.ADMIN_WHATSAPP_NUMBER || '')}" placeholder="01XXXXXXXXX"><small>কাস্টমার “এই প্যাকেজ নিন” চাপলে এই নম্বরে মেসেজ আসবে।</small></label>
<label class="field">সর্বোচ্চ কতটি নিজস্ব নম্বর চলবে<input class="input" type="number" min="0" name="maxOwnNumbers" value="${await waOwn.maxConnections()}"><small>সার্ভারের RAM অনুযায়ী ঠিক করুন।</small></label></div>
<label class="field">পেমেন্টের নিয়ম<textarea class="input" name="paymentInstructions" rows="4" placeholder="bKash (Send Money): 01XXXXXXXXX&#10;টাকা পাঠিয়ে TrxID আমাদের WhatsApp-এ জানান।">${h(settings.paymentInstructions || '')}</textarea><small>কাস্টমার প্যাকেজ পেজে এটি দেখবে।</small></label><div><button class="btn btn-primary">সেভ করুন</button></div></form></section>`
        });
    });

    app.post('/admin/plans/save', adminPost, async (req, res) => {
        const b = req.body;
        const pick = (prefix, keys, map) => Object.fromEntries(keys.map(k => [k, map(b[prefix + k])]));
        const result = await plansService.savePlan(b.key, {
            name: b.name, price: b.price, durationDays: b.durationDays, sort: b.sort, active: b.active === 'on',
            limits: pick('limit_', Object.keys(LIMITS), v => v),
            features: pick('feature_', Object.keys(FEATURES), v => v === 'on')
        });
        if (result.success) waOwn.syncAll().catch(e => console.error('[Own WhatsApp]:', e.message));
        back(res, '/admin/plans', result);
    });

    app.post('/admin/plans/delete', adminPost, async (req, res) => back(res, '/admin/plans', await plansService.deletePlan(String(req.body.key || ''))));

    app.post('/admin/plans/settings', adminPost, async (req, res) => {
        const b = req.body;
        const result = await plansService.saveTrial({ enabled: b.trialEnabled === '1', plan: String(b.trialPlan || ''), days: b.trialDays });
        if (result.success) {
            const max = parseInt(b.maxOwnNumbers, 10);
            await usersService.updateSettings({
                maxOwnNumbers: Number.isInteger(max) && max >= 0 ? max : 50,
                supportWhatsapp: usersService.normalizePhone(b.supportWhatsapp),
                paymentInstructions: String(b.paymentInstructions || '').trim().slice(0, 2000)
            });
        }
        back(res, '/admin/plans', result);
    });

    // ---------------- Shared WhatsApp number ----------------
    app.get('/admin/whatsapp', requireAdmin, (req, res) => {
        const { isConnected, currentPairingCode, currentQRCodeDataUrl, lastPairingError, sessionBase64 } = getWhatsAppStatus();
        const limited = process.env.WA_ONLY_NUMBERS;
        send(req, res, '/admin/whatsapp', {
            title: 'WhatsApp সংযোগ', subtitle: 'যে নম্বরে সব কাস্টমার মেসেজ দেয়',
            body: `${limited ? ui.note('info', `<b>টেস্ট মোড চালু।</b><p>বট এখন শুধু এদের উত্তর দেবে: ${h(limited.replace(/\bself\b/, '“Message yourself” চ্যাট'))}। বদলাতে .env.local ফাইলের WA_ONLY_NUMBERS দেখুন।</p>`) : ''}
<section class="card"><div class="head"><h2>শেয়ার্ড বট নম্বর</h2>${isConnected ? badge('চালু আছে', 'good', true) : badge('স্ক্যানের অপেক্ষায়', 'warn', true)}</div>
${isConnected ? `<div class="big">${h(botNumber())}</div><p class="sub">বট চলছে, মেসেজের উত্তর দিচ্ছে।</p>` : `<div class="connect"><div><img class="qr" id="qr" alt="WhatsApp QR কোড" ${currentQRCodeDataUrl ? `src="${currentQRCodeDataUrl}"` : 'hidden'}><div class="qr empty" id="wait" ${currentQRCodeDataUrl ? 'hidden style="display:none"' : ''}>QR তৈরি হচ্ছে, একটু অপেক্ষা করুন...</div></div>
<div class="stack"><ol class="steps"><li><span>বটের নম্বর যে ফোনে আছে, সেখানে <b>WhatsApp</b> খুলুন।</span></li><li><span><b>Linked devices &gt; Link a device</b> চাপুন।</span></li><li><span>এই QR কোডটি স্ক্যান করুন। কানেক্ট হলে পেজটি নিজেই বদলে যাবে।</span></li></ol>
<details ${currentPairingCode || lastPairingError ? 'open' : ''}><summary>স্ক্যান করতে পারছেন না?</summary><div class="stack">${lastPairingError ? ui.note('bad', h(lastPairingError)) : ''}${currentPairingCode ? `<span class="code">${h(currentPairingCode)}${ui.copyBtn(currentPairingCode)}</span><p class="muted">WhatsApp-এ “Link with phone number instead” চেপে কোডটি দিন।</p>` : ''}<div><a class="btn btn-sm" href="/admin/request-code">পেয়ারিং কোড নিন</a></div></div></details></div></div>`}</section>
<section class="card"><details><summary>অন্য সার্ভারে লগইন সরানো (অ্যাডভান্সড)</summary><div class="stack">${ui.note('warn', 'এই টোকেন যার কাছে থাকবে, সে পুরো WhatsApp অ্যাকাউন্ট চালাতে পারবে। কাউকে দেবেন না।')}
${sessionBase64 ? `<div>${ui.copyBtn(sessionBase64, 'টোকেন কপি করুন')}</div>` : '<p class="muted">WhatsApp কানেক্ট হলে এখানে টোকেন পাবেন।</p>'}
<form method="POST" action="/admin/restore-session" class="row" data-confirm="এখনকার WhatsApp লগইন বদলে যাবে। চালিয়ে যাবেন?">${csrfField(req)}<label class="field">আগের টোকেন দিয়ে ফেরত আনুন<input class="input" name="sessionToken" autocomplete="off" required></label><button class="btn">ফেরত আনুন</button></form></div></details></section>
<script>{const was=${Boolean(isConnected)},code=${JSON.stringify(currentPairingCode || null)};setInterval(async()=>{const s=await fetch('/admin/status-json').then(r=>r.json()).catch(()=>null);if(!s)return;
if(s.isConnected!==was||(s.currentPairingCode||null)!==code)return location.replace(location.pathname);
const qr=document.getElementById('qr'),w=document.getElementById('wait');if(qr&&s.currentQRCodeDataUrl&&qr.getAttribute('src')!==s.currentQRCodeDataUrl){qr.src=s.currentQRCodeDataUrl;qr.hidden=false;w.style.display='none'}},3500)}</script>`
        });
    });

    // ---------------- Settings ----------------
    app.get('/admin/settings', requireAdmin, async (req, res) => {
        const settings = await usersService.getSettings();
        const mongo = db.isMongoConnected();
        const csrf = csrfField(req);
        send(req, res, '/admin/settings', {
            title: 'সেটিংস', subtitle: 'পাসওয়ার্ড, ব্যাকআপ ও ডেটা',
            body: `<div class="half"><section class="card"><div class="head"><h2>অ্যাডমিন পাসওয়ার্ড</h2></div>${process.env.ADMIN_PASSWORD ? ui.note('info', 'পাসওয়ার্ড এখন সার্ভারের .env ফাইল থেকে আসছে। বদলাতে সেই ফাইলের ADMIN_PASSWORD বদলে বট আবার চালু করুন।')
        : `<form method="POST" action="/admin/settings-update" class="stack">${csrf}<label class="field">নতুন পাসওয়ার্ড<input class="input" type="password" name="adminPassword" minlength="${usersService.MIN_PASSWORD_LENGTH}" autocomplete="new-password" required><small>কমপক্ষে ${usersService.MIN_PASSWORD_LENGTH} অক্ষর। অন্য সব জায়গা থেকে লগআউট হয়ে যাবে।</small></label><div><button class="btn btn-primary">পাসওয়ার্ড বদলান</button></div></form>`}</section>
<section class="card"><div class="head"><h2>ব্যাকআপ ও এক্সপোর্ট</h2></div><ul class="list"><li><div><b>সম্পূর্ণ ব্যাকআপ</b><small>কাস্টমার, হিসাব, রিমাইন্ডারসহ সব ডেটা</small></div><a class="btn btn-sm" href="/api/backup/download">${icon('down')}ডাউনলোড</a></li><li><div><b>সব লেনদেন</b><small>Excel-এ খোলার CSV ফাইল</small></div><a class="btn btn-sm" href="/admin/export.csv">${icon('down')}ডাউনলোড</a></li></ul></section></div>
<section class="card"><div class="head"><div><h2>মাস্টার Google Sheet</h2><p class="sub">যাদের নিজের শিট নেই, তাদের লেনদেন এই শিটে জমা হবে।</p></div>${settings.googleSheetsWebhookUrl ? badge('চালু', 'good', true) : badge('বন্ধ')}</div><div class="stack">${ui.note('warn', 'এটি চালু করলে কাস্টমারদের ব্যক্তিগত হিসাব আপনার শিটে যাবে। তাদের না জানালে খালি রাখুন।')}
<form method="POST" action="/admin/settings-update" class="row">${csrf}<label class="field">Web app লিংক<input class="input" type="url" name="googleSheetsWebhookUrl" value="${h(settings.googleSheetsWebhookUrl || '')}" placeholder="https://script.google.com/macros/s/.../exec"></label><button class="btn btn-primary">সেভ করুন</button></form>
${settings.googleSheetsWebhookUrl ? `<form method="POST" action="/admin/sync-sheets" data-confirm="সব কাস্টমারের সব লেনদেন এই শিটে পাঠাবেন?">${csrf}<button class="btn btn-sm">পুরনো সব লেনদেন পাঠান</button></form>` : ''}</div></section>
<section class="card"><div class="head"><div><h2>ডাটাবেস</h2><p class="sub">${mongo ? 'সব ডেটা MongoDB-তে জমা হচ্ছে।' : 'ডেটা এখন এই কম্পিউটারের ফাইলে জমা হচ্ছে। টেস্টের জন্য ঠিক আছে, বিক্রির জন্য MongoDB লাগবে।'}</p></div>${mongo ? badge('MongoDB', 'good', true) : badge('লোকাল ফাইল', 'warn', true)}</div>
${mongo ? '' : `<details><summary>MongoDB কানেক্ট করুন (অ্যাডভান্সড)</summary><form method="POST" action="/admin/database-settings" class="row" data-confirm="ডাটাবেস বদলাবেন?">${csrf}<label class="field">MongoDB লিংক<input class="input" name="mongoUri" autocomplete="off" value="${h(settings.mongoUri || '')}" placeholder="mongodb+srv://..."></label><button class="btn">কানেক্ট করুন</button></form></details>`}</section>`
        });
    });
};
