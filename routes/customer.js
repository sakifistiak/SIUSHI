/** Customer panel pages (reading only, except the forms they post to) */
const usersService = require('../services/users');
const plansService = require('../services/plans');
const billing = require('../services/billing');
const finance = require('../services/finance');
const dues = require('../services/dues');
const clients = require('../services/clients');
const storage = require('../storage');
const urgent = require('../services/urgent');
const vault = require('../services/vault');
const waOwn = require('../services/waOwn');
const sheets = require('../services/sheets');
const db = require('../services/db');
const { getUsageSummary, checkFeature } = require('../services/entitlements');
const { getMainNumber } = require('../whatsapp');
const ui = require('./ui');

const { FEATURES, LIMITS, FREE_KEY } = plansService;
const { escapeHtml: h, icon, badge, empty, table, taka, num, limitText } = ui;
const enc = encodeURIComponent;
const DAY = 24 * 3600 * 1000;
const CONTACT_FALLBACK = 'প্যাকেজ নিতে অ্যাডমিনের সাথে যোগাযোগ করুন।';
const MENU = [
    ['/dashboard', 'home', 'ড্যাশবোর্ড'], ['/dashboard/transactions', 'ledger', 'আয়-ব্যয়ের হিসাব'], ['/dashboard/vault', 'folder', 'ফাইল ভল্ট'],
    ['/dashboard/whatsapp', 'phone', 'নিজের WhatsApp নম্বর'], ['/dashboard/billing', 'card', 'প্যাকেজ ও বিল'], ['/dashboard/settings', 'gear', 'সেটিংস']
];

const csrfField = req => `<input type="hidden" name="_csrf" value="${h(req.userSession.csrfToken)}">`;

async function send(req, res, path, options) {
    const [plan, settings] = await Promise.all([plansService.getEffectivePlan(req.user), usersService.getSettings()]);
    const contact = usersService.normalizePhone(settings.supportWhatsapp || process.env.ADMIN_WHATSAPP_NUMBER);
    res.send(ui.shell({
        menu: MENU, path, query: req.query, logout: '/logout', user: { name: req.user.name, detail: `${plan.name} প্যাকেজ` },
        help: contact ? `<a class="btn btn-sm" target="_blank" rel="noopener" href="https://wa.me/${contact}">${icon('help')}সাহায্য নিন</a>` : '',
        ...options
    }));
}

const txRow = t => `<tr><td><b>${h(t.category)}</b>${t.note && t.note !== t.category ? `<small>${h(t.note)}</small>` : ''}</td><td class="nowrap">${ui.dateTime(t.createdAt)}</td><td>${t.type === 'income' ? badge('আয়', 'info') : badge('খরচ', 'warn')}</td><td class="num"><b>${t.type === 'income' ? '+' : '−'}${taka(t.amount)}</b></td></tr>`;

const txTable = items => table(['খাত', 'সময়', 'ধরন', '>টাকা'], items.map(txRow), 'tx');

/** How to connect Telegram / WhatsApp with the 6 digit code */
async function linkCard(user) {
    const tg = (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');
    const wa = getMainNumber();
    const [tgOk, waOk, code] = await Promise.all([
        checkFeature(user, 'telegram').then(r => r.ok), checkFeature(user, 'whatsappShared').then(r => r.ok), usersService.generateLinkCode(user.id)
    ]);
    const command = `/link ${code}`;
    const channel = (name, linked, button) => `<li><div><b>${name}</b><small>${linked ? 'আপনার অ্যাকাউন্টের সাথে যুক্ত আছে' : 'এখনও যুক্ত নয়'}</small></div>${linked ? badge('যুক্ত', 'good', true) : button || badge('যুক্ত নয়')}</li>`;
    const first = !user.telegramChatId && !user.whatsappJid;
    return `<section class="card" id="connect"><div class="head"><div><h2>${first ? 'শুরু করতে বট যুক্ত করুন' : 'যুক্ত থাকা অ্যাপ'}</h2>${first ? '<p class="sub">একবার যুক্ত করলেই চ্যাটে লিখে হিসাব আর রিমাইন্ডার রাখতে পারবেন।</p>' : ''}</div></div>
<div class="stack"><ul class="list">${channel('Telegram', user.telegramChatId, tg && tgOk && `<a class="btn btn-sm btn-primary" target="_blank" rel="noopener" href="https://t.me/${h(tg)}?text=${enc(command)}">Telegram খুলুন</a>`)}
${channel('WhatsApp', user.whatsappJid, wa && waOk && `<a class="btn btn-sm btn-primary" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${enc(command)}">WhatsApp খুলুন</a>`)}</ul>
${user.telegramChatId && user.whatsappJid ? '' : `<div><p class="sub" style="margin-bottom:8px">অ্যাপ খুলে এই লেখাটি বটকে পাঠান। কোডটি ১৫ মিনিট চলবে।</p><span class="code">${command}${ui.copyBtn(command)}</span></div>`}</div></section>`;
}

function lastDays(transactions, count = 7) {
    return Array.from({ length: count }, (_, i) => {
        const at = new Date(Date.now() - (count - 1 - i) * DAY);
        const items = transactions.filter(t => t.date === db.getDhakaDateString(at));
        const sum = income => items.filter(t => (t.type === 'income') === income).reduce((s, t) => s + (Number(t.amount) || 0), 0);
        const label = at.toLocaleDateString('bn-BD-u-nu-latn', { timeZone: 'Asia/Dhaka', weekday: 'short' }).replace('বৃহস্পতি', 'বৃহঃ');
        return { label, full: ui.date(at), income: sum(true), expense: sum(false) };
    });
}

module.exports = function registerCustomerPages(app, { requireUser, requireCsrf }) {
    const userPost = [requireUser, requireCsrf('userSession')];

    app.get('/dashboard', requireUser, async (req, res) => {
        const { user } = req;
        const [today, month, transactions, dueList, projects, simple, alarms, usage, connect] = await Promise.all([
            finance.getDailySummary(user.id), finance.getMonthlySummary(user.id), finance.getUserTransactions(user.id), dues.getActiveDues(user.id),
            clients.getPendingProjects(user.id), storage.getRemindersByUser(user.id), urgent.getActiveTasks(user.id), getUsageSummary(user), linkCard(user)
        ]);
        // Alarms that repeat until "done" count towards the same limit, so they are listed together
        const reminders = [...simple, ...alarms.map(t => ({ id: t.id, taskText: t.title, targetDate: t.nextAlertISO, repeat: t.repeatIntervalMins }))]
            .sort((a, b) => new Date(a.targetDate) - new Date(b.targetDate));
        const linked = user.telegramChatId || user.whatsappJid;
        const days = lastDays(transactions);
        const hasDays = days.some(d => d.income || d.expense);
        const active = user.planExpiresAt && !plansService.isExpired(user);
        const daysLeft = active ? Math.ceil((new Date(user.planExpiresAt) - Date.now()) / DAY) : null;
        const dueRow = d => `<li><div><b>${h(d.personName)}</b><small>${h(d.note || (d.type === 'receivable' ? 'আপনি পাবেন' : 'আপনি দেবেন'))}</small></div>${d.type === 'receivable' ? badge('পাবো', 'good') : badge('দেবো', 'warn')}<b>${taka(d.amount)}</b></li>`;

        await send(req, res, '/dashboard', {
            title: 'ড্যাশবোর্ড', subtitle: `স্বাগতম, ${h(user.name)}`,
            body: `${daysLeft !== null && daysLeft <= 3 ? ui.note('warn', `আপনার ${h(usage.plan.name)} প্যাকেজের মেয়াদ ${ui.date(user.planExpiresAt)} শেষ হবে।`, '<a class="btn btn-sm" href="/dashboard/billing">রিনিউ করুন</a>') : ''}
${linked ? '' : connect}
<div class="grid stats">${ui.stat('up', 'আজকের আয়', taka(today.totalIncome))}${ui.stat('dn', 'আজকের খরচ', taka(today.totalExpense))}${ui.stat('ledger', 'এই মাসের খরচ', taka(month.totalExpense))}${ui.stat('wallet', 'এই মাসে হাতে আছে', taka(month.savings))}</div>
<div class="two"><section class="card"><div class="head"><h2>গত ৭ দিনের আয়-ব্যয়</h2><div class="key"><span><i class="in"></i>আয়</span><span><i class="out"></i>খরচ</span></div></div>${hasDays ? ui.dayChart(days) : empty('ledger', 'গত ৭ দিনে কোনো হিসাব নেই', 'বটকে লিখুন: “লাঞ্চ ১৫০ টাকা”')}</section>
<section class="card"><div class="head"><h2>${h(usage.plan.name)} প্যাকেজের ব্যবহার</h2><a href="/dashboard/billing">প্যাকেজ দেখুন</a></div><div class="stack">${usage.items.map(i => `<div><div style="display:flex;justify-content:space-between;gap:10px"><span>${i.label}</span><span class="nowrap"><b>${num(i.used)}</b> / ${limitText(i.limit)}${i.limit === -1 ? '' : i.unit}</span></div>${ui.meter(i.used, i.limit)}</div>`).join('')}</div></section></div>
<section class="card"><div class="head"><h2>চালু রিমাইন্ডার</h2>${reminders.length ? badge(`${reminders.length}টি`) : ''}</div>${reminders.length ? `<ul class="list">${reminders.map(r => `<li><div><b>${h(r.taskText)}</b><small>${ui.dateTime(r.targetDate)}${r.repeat ? `, এরপর প্রতি ${num(r.repeat)} মিনিটে` : ''}</small></div>${r.repeat ? badge('অ্যালার্ম', 'warn') : ''}<form method="POST" action="/dashboard/cancel-reminder" data-confirm="রিমাইন্ডারটি বাতিল করবেন?">${csrfField(req)}<input type="hidden" name="reminderId" value="${h(r.id)}"><button class="btn btn-sm btn-danger">বাতিল</button></form></li>`).join('')}</ul>` : empty('bell', 'কোনো রিমাইন্ডার চালু নেই', 'বটকে লিখুন: “কাল সকাল ১০টায় মিটিং”')}</section>
<div class="half"><section class="card"><div class="head"><h2>দেনা-পাওনা</h2>${dueList.length ? badge(`${dueList.length}টি`) : ''}</div>${dueList.length ? `<ul class="list">${dueList.map(dueRow).join('')}</ul>` : empty('hand', 'কোনো দেনা-পাওনা বাকি নেই', 'বটকে লিখুন: “রহিমের কাছে ৫০০ পাবো”')}</section>
<section class="card"><div class="head"><h2>ক্লায়েন্টের কাজ</h2>${projects.length ? badge(`${projects.length}টি`) : ''}</div>${projects.length ? `<ul class="list">${projects.map(p => `<li><div><b>${h(p.clientName)}</b><small>${h(p.projectTask)}</small><small>ডেডলাইন: ${p.deadlineISO ? ui.dateTime(p.deadlineISO) : h(p.deadlineReadable || '-')}</small></div>${p.fee ? `<b>${typeof p.fee === 'number' ? taka(p.fee) : h(p.fee)}</b>` : ''}</li>`).join('')}</ul>` : empty('brief', 'কোনো কাজ বাকি নেই', 'বটকে ক্লায়েন্টের নাম, কাজ আর ডেডলাইন লিখুন।')}</section></div>
<section class="card"><div class="head"><h2>সাম্প্রতিক লেনদেন</h2><a href="/dashboard/transactions">সব দেখুন</a></div>${transactions.length ? txTable(transactions.slice(0, 6)) : empty('ledger', 'এখনও কোনো লেনদেন নেই')}</section>
`
        });
    });

    app.get('/dashboard/transactions', requireUser, async (req, res) => {
        const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : db.getDhakaMonthString();
        const [summary, all, csv] = await Promise.all([finance.getMonthlySummary(req.user.id, month), finance.getUserTransactions(req.user.id), checkFeature(req.user, 'csvExport')]);
        const items = all.filter(t => t.month === month);
        const cats = Object.entries(summary.categoryBreakdown).sort((a, b) => b[1] - a[1]);
        const top = cats.slice(0, 6);
        const rest = cats.slice(6).reduce((s, c) => s + c[1], 0);
        if (rest) top.push(['বাকি সব খাত', rest]);
        await send(req, res, '/dashboard/transactions', {
            title: 'আয়-ব্যয়ের হিসাব', subtitle: 'চ্যাটে যা লেখেন, সব এখানে জমা হয়',
            actions: csv.ok ? `<a class="btn" href="/dashboard/export.csv">${icon('down')}Excel (CSV)</a>` : '',
            body: `<form class="row" method="GET"><label class="field" style="flex:0 1 220px">মাস<input class="input" type="month" name="month" value="${month}" max="${db.getDhakaMonthString()}" onchange="this.form.submit()"></label><noscript><button class="btn">দেখুন</button></noscript></form>
<div class="grid stats">${ui.stat('up', 'মোট আয়', taka(summary.totalIncome))}${ui.stat('dn', 'মোট খরচ', taka(summary.totalExpense))}${ui.stat('wallet', 'হাতে আছে', taka(summary.savings))}</div>
<div class="two"><section class="card"><div class="head"><h2>লেনদেন</h2>${badge(`${items.length}টি`)}</div>${items.length ? txTable(items.slice(0, 300)) + (items.length > 300 ? '<p class="muted" style="padding-top:36px">সর্বশেষ 300টি দেখানো হচ্ছে।</p>' : '') : empty('ledger', 'এই মাসে কোনো লেনদেন নেই')}</section>
<section class="card"><div class="head"><h2>কোন খাতে কত খরচ</h2></div>${top.length ? `<div class="stack">${top.map(([name, amount]) => `<div><div style="display:flex;justify-content:space-between;gap:10px"><span>${h(name)}</span><b class="nowrap">${taka(amount)}</b></div><div class="meter" style="background:none"><i style="width:${amount / Math.max(...top.map(c => c[1])) * 100}%;border-radius:0 4px 4px 0"></i></div></div>`).join('')}</div>` : empty('ledger', 'এই মাসে কোনো খরচ নেই')}</section></div>`
        });
    });

    app.get('/dashboard/settings', requireUser, async (req, res) => {
        const { user } = req;
        const [sync, connect] = await Promise.all([checkFeature(user, 'sheetsSync'), linkCard(user)]);
        await send(req, res, '/dashboard/settings', {
            title: 'সেটিংস', subtitle: 'অ্যাকাউন্ট ও সংযোগ',
            body: `<div class="half">${connect}<section class="card"><div class="head"><h2>আপনার অ্যাকাউন্ট</h2></div><ul class="list"><li><div><small>নাম</small><b>${h(user.name)}</b></div></li><li><div><small>মোবাইল</small><b>${h(user.phone || '-')}</b></div></li><li><div><small>ইমেইল</small><b>${h(user.email || '-')}</b></div></li><li><div><small>ইউজার আইডি (সাহায্য চাইলে এটি দিন)</small><b>${h(user.id)}</b></div>${ui.copyBtn(user.id)}</li></ul></section></div>
<section class="card"><div class="head"><div><h2>Google Sheets সিঙ্ক</h2><p class="sub">প্রতিটি নতুন লেনদেন নিজে থেকেই আপনার Google Sheet-এ চলে যাবে।</p></div>${user.googleSheetsWebhookUrl && sync.ok ? badge('চালু', 'good', true) : badge('বন্ধ')}</div>
${sync.ok ? `<div class="stack"><form method="POST" action="/dashboard/settings" class="row">${csrfField(req)}<label class="field">Web app লিংক<input class="input" type="url" name="googleSheetsWebhookUrl" value="${h(user.googleSheetsWebhookUrl || '')}" placeholder="https://script.google.com/macros/s/.../exec"></label><button class="btn btn-primary">সেভ করুন</button></form>
<details><summary>লিংক কীভাবে পাবেন</summary><div class="stack"><ol class="steps"><li><span>একটি Google Sheet খুলে <b>Extensions &gt; Apps Script</b>-এ যান।</span></li><li><span>নিচের কোডটি বসিয়ে <b>Deploy &gt; New deployment &gt; Web app</b> দিন। <b>Who has access</b>-এ <b>Anyone</b> বাছুন।</span></li><li><span>যে লিংক পাবেন, সেটি উপরের ঘরে বসিয়ে সেভ করুন।</span></li></ol><div>${ui.copyBtn(sheets.APPS_SCRIPT_TEMPLATE, 'কোড কপি করুন')}</div><pre>${h(sheets.APPS_SCRIPT_TEMPLATE)}</pre></div></details></div>`
        : ui.note('info', `এই সুবিধাটি আপনার প্যাকেজে নেই।${sync.requiredPlan ? ` ${h(sync.requiredPlan)} প্যাকেজে পাবেন।` : ''}`, '<a class="btn btn-sm" href="/dashboard/billing">প্যাকেজ দেখুন</a>')}</section>`
        });
    });

    app.get('/dashboard/billing', requireUser, async (req, res) => {
        const { user } = req;
        const [plans, summary, payments, settings] = await Promise.all([
            plansService.getPlans(), getUsageSummary(user), billing.getPayments({ userId: user.id }, 50), usersService.getSettings()
        ]);
        const contact = usersService.normalizePhone(settings.supportWhatsapp || process.env.ADMIN_WHATSAPP_NUMBER);
        const current = summary.plan;
        const active = user.planExpiresAt && !plansService.isExpired(user);
        const li = (on, text) => `<li class="${on ? '' : 'no'}">${icon(on ? 'check' : 'x')}<span>${text}${on ? '' : ' (নেই)'}</span></li>`;
        const planCards = Object.values(plans).filter(p => p.active || p.key === current.key).map(p => {
            const mine = p.key === current.key;
            const text = `আসসালামু আলাইকুম, আমি SIUSHO ${p.name} প্যাকেজ নিতে চাই। ইউজার আইডি: ${user.id}`;
            const button = p.key === FREE_KEY ? '<span></span>' : contact
                ? `<a class="btn ${mine ? '' : 'btn-primary'}" target="_blank" rel="noopener" href="https://wa.me/${contact}?text=${enc(text)}">${mine ? 'রিনিউ করুন' : 'এই প্যাকেজ নিন'}</a>`
                : `<p class="muted">${CONTACT_FALLBACK}</p>`;
            return `<div class="card plan ${mine ? 'on' : ''}"><div class="head" style="margin-bottom:6px"><h2>${h(p.name)}</h2>${mine ? badge('আপনার প্যাকেজ', 'info') : ''}</div><div class="big">${taka(p.price)} ${p.durationDays ? `<small>/ ${num(p.durationDays)} দিন</small>` : ''}</div>
<ul>${Object.entries(LIMITS).map(([k, label]) => li(p.limits[k] !== 0, `${label}: <b>${limitText(p.limits[k])}</b>`)).join('')}${Object.entries(FEATURES).map(([k, label]) => li(p.features[k], label)).join('')}</ul>${button}</div>`;
        }).join('');
        await send(req, res, '/dashboard/billing', {
            title: 'প্যাকেজ ও বিল', subtitle: 'আপনার প্যাকেজ, ব্যবহার আর পেমেন্ট',
            body: `<section class="card"><div class="head"><div><h2>এখন চলছে: ${h(current.name)}</h2><p class="sub">${active ? `মেয়াদ ${ui.date(user.planExpiresAt)} পর্যন্ত` : 'মেয়াদের সীমা নেই'}</p></div>${badge('চালু', 'good', true)}</div>
<div class="grid">${summary.items.map(i => `<div><small class="muted">${i.label}</small><div class="big">${num(i.used)}${i.unit} <small>/ ${limitText(i.limit)}${i.limit === -1 ? '' : i.unit}</small></div>${ui.meter(i.used, i.limit)}</div>`).join('')}</div></section>
<div class="grid">${planCards}</div>
<section class="card"><div class="head"><h2>কীভাবে পেমেন্ট করবেন</h2></div><p style="white-space:pre-line">${h(settings.paymentInstructions || CONTACT_FALLBACK)}</p></section>
<section class="card"><div class="head"><h2>পেমেন্টের ইতিহাস</h2></div>${payments.length ? table(['তারিখ', 'প্যাকেজ', 'মেয়াদ পর্যন্ত', 'TrxID', '>টাকা'], payments.map(p => `<tr><td class="nowrap">${ui.date(p.createdAt)}</td><td>${h(p.planName || p.plan)} ${p.source === 'trial' ? badge('ট্রায়াল', 'info') : `<small>${num(p.months)} মেয়াদ</small>`}</td><td class="nowrap">${ui.date(p.expiresAt)}</td><td>${p.source === 'trial' ? '-' : h(p.reference || '-')}</td><td class="num"><b>${taka(p.amount || 0)}</b></td></tr>`)) : empty('card', 'এখনও কোনো পেমেন্ট নেই')}</section>`
        });
    });

    app.get('/dashboard/whatsapp', requireUser, async (req, res) => {
        const { user } = req;
        const allowed = await checkFeature(user, 'whatsappOwn');
        const status = waOwn.getStatus(user.id);
        const post = (action, label, style = '') => `<form method="POST" action="/dashboard/whatsapp/${action}">${csrfField(req)}<button class="btn ${style}">${label}</button></form>`;
        const linkCode = user.whatsappPhone ? null : await usersService.generateLinkCode(user.id);
        const risk = ui.note('warn', '<b>গুরুত্বপূর্ণ মূল নম্বর দেবেন না।</b><p>এটি WhatsApp-এর অফিসিয়াল API নয়, তাই নম্বর সীমিত বা ব্যান হতে পারে।</p>');

        let tag = badge('কানেক্ট করা নেই');
        let state;
        if (!allowed.ok) {
            tag = badge('প্যাকেজে নেই');
            state = `${ui.note('info', `এই সুবিধাটি আপনার প্যাকেজে নেই।${allowed.requiredPlan ? ` ${h(allowed.requiredPlan)} প্যাকেজ থেকে পাওয়া যায়।` : ''}`, '<a class="btn btn-sm btn-primary" href="/dashboard/billing">প্যাকেজ দেখুন</a>')}<p>আপনার আরেকটি নম্বর হবে শুধু আপনার জন্য ব্যক্তিগত বট। অন্য কেউ সেখানে মেসেজ দিলে বট কিছু করবে না।</p>`;
        } else if (status.connected) {
            tag = badge('চালু আছে', 'good', true);
            state = `<div class="big">+${h(user.ownWaNumber || '')}</div>${linkCode ? ui.note('info', `<b>শেষ ধাপ: আপনার মূল ফোন যুক্ত করুন</b><p>মূল ফোনের WhatsApp থেকে ${h(user.ownWaNumber || 'এই')} নম্বরে এই লেখাটি পাঠান। এরপর ওই ফোন থেকেই বট ব্যবহার করবেন, রিমাইন্ডারও সেখানে আসবে।</p><br><span class="code">/link ${linkCode}${ui.copyBtn(`/link ${linkCode}`)}</span>`) : `<p>আপনার মূল ফোন (${h(user.whatsappPhone)}) থেকে এই নম্বরে মেসেজ দিয়ে বট ব্যবহার করুন।</p>`}<div class="acts">${post('disconnect', 'ডিসকানেক্ট করুন', 'btn-danger')}</div>`;
        } else if (status.running) {
            tag = badge('স্ক্যানের অপেক্ষায়', 'warn', true);
            state = `<div class="connect">${status.qr ? `<img class="qr" alt="WhatsApp QR কোড" src="${status.qr}">` : '<div class="qr empty">QR তৈরি হচ্ছে, একটু অপেক্ষা করুন...</div>'}<div class="stack"><ol class="steps"><li><span>যে নম্বরটি বট হবে, সেই ফোনে <b>WhatsApp</b> খুলুন।</span></li><li><span><b>Linked devices &gt; Link a device</b> চাপুন।</span></li><li><span>এই QR কোডটি স্ক্যান করুন।</span></li></ol>
${status.pairingCode ? `<div><p class="sub">পেয়ারিং কোড</p><span class="code">${h(status.pairingCode)}${ui.copyBtn(status.pairingCode)}</span></div>` : `<details><summary>স্ক্যান করতে পারছেন না?</summary><form method="POST" action="/dashboard/whatsapp/pairing" class="row">${csrfField(req)}<label class="field">নম্বর দিয়ে কোড নিন<input class="input" name="number" inputmode="tel" placeholder="01XXXXXXXXX" required></label><button class="btn">কোড নিন</button></form></details>`}</div></div><div class="acts">${post('disconnect', 'বাতিল করুন', 'btn-danger')}</div>`;
        } else {
            state = `<p>আপনার <b>আরেকটি নম্বর</b> কানেক্ট করলে সেটিই হবে আপনার ব্যক্তিগত বট। বট শুধু আপনার মেসেজের উত্তর দেবে; অন্য কেউ ওই নম্বরে লিখলে কিছু করবে না।</p>${risk}<div class="acts">${post('connect', 'নম্বর কানেক্ট করুন', 'btn-primary')}</div>`;
        }
        await send(req, res, '/dashboard/whatsapp', {
            title: 'নিজের WhatsApp নম্বর', subtitle: 'নিজের আলাদা নম্বরে ব্যক্তিগত বট', query: { ...req.query, error: req.query.error || status.error },
            body: `<section class="card"><div class="head"><h2>সংযোগ</h2>${tag}</div><div class="stack">${state}</div></section>
<script>
const shown = ${JSON.stringify(JSON.stringify([status.running, status.connected, status.qr, status.pairingCode]))};
if (${status.running}) setInterval(async () => {
    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    const r = await fetch('/dashboard/whatsapp/status').then(r => r.json()).catch(() => null);
    if (r && !typing && JSON.stringify([r.running, r.connected, r.qr, r.pairingCode]) !== shown) location.replace(location.pathname);
}, 3000);
</script>`
        });
    });

    app.get('/dashboard/whatsapp/status', requireUser, (req, res) => res.json(waOwn.getStatus(req.user.id)));
    app.post('/dashboard/whatsapp/connect', userPost, async (req, res) => {
        const result = await waOwn.connect(req.user.id);
        res.redirect('/dashboard/whatsapp' + (result.success ? '' : '?error=' + enc(result.error)));
    });
    app.post('/dashboard/whatsapp/pairing', userPost, async (req, res) => {
        await waOwn.requestPairingCode(req.user.id, req.body.number);
        res.redirect('/dashboard/whatsapp');
    });
    app.post('/dashboard/whatsapp/disconnect', userPost, async (req, res) => {
        await waOwn.disconnect(req.user.id);
        res.redirect('/dashboard/whatsapp');
    });

    app.get('/dashboard/vault', requireUser, async (req, res) => {
        const files = await vault.getFiles(req.user.id);
        const size = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((bytes || 0) / 1024))} KB`);
        await send(req, res, '/dashboard/vault', {
            title: 'ফাইল ভল্ট', subtitle: 'বটকে পাঠানো ছবি ও ডকুমেন্ট',
            body: `<section class="card"><div class="head"><h2>আপনার ফাইল</h2>${files.length ? badge(`${files.length}টি`) : ''}</div>${files.length ? table(['নাম', 'সাইজ', 'তারিখ', ''], files.map(f => `<tr><td><b>${h(f.caption || f.originalName)}</b></td><td class="nowrap">${size(f.sizeBytes)}</td><td class="nowrap">${ui.date(f.createdAt)}</td><td class="num"><form method="POST" action="/dashboard/vault/delete" data-confirm="ফাইলটি স্থায়ীভাবে মুছবেন?">${csrfField(req)}<input type="hidden" name="id" value="${h(f.id)}"><button class="btn btn-sm btn-danger">মুছুন</button></form></td></tr>`)) : empty('folder', 'এখনও কোনো ফাইল নেই', 'বটকে ছবি বা ডকুমেন্ট পাঠালে এখানে জমা হবে।')}</section>`
        });
    });
    app.post('/dashboard/vault/delete', userPost, async (req, res) => {
        await vault.deleteAttachment(req.user.id, String(req.body.id || ''));
        res.redirect('/dashboard/vault?saved=1');
    });
};
