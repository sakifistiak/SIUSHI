const plansService = require('../services/plans');
const billing = require('../services/billing');
const usage = require('../services/usage');
const usersService = require('../services/users');
const vault = require('../services/vault');
const waOwn = require('../services/waOwn');
const { getUsageSummary, checkFeature } = require('../services/entitlements');

const { FEATURES, LIMITS, FREE_KEY } = plansService;
const limitText = n => (n === -1 ? 'আনলিমিটেড' : n.toLocaleString('en-US'));
const enc = encodeURIComponent;

const STYLES = `
.wrap { max-width: 1180px; margin: 28px auto; padding: 0 20px; }
.nav { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; padding: 16px 24px; background: var(--surface); border-bottom: 1px solid var(--border); }
.nav-links { display: flex; gap: 8px; flex-wrap: wrap; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 22px; margin-bottom: 22px; }
.card h2 { font-size: 15px; margin-bottom: 14px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; }
.muted { color: var(--text-muted); font-size: 13px; line-height: 1.6; }
.big { font-size: 24px; font-weight: 700; }
.bar { height: 6px; background: var(--surface-elevated); border-radius: 3px; overflow: hidden; margin-top: 8px; }
.bar > div { height: 100%; background: var(--primary); }
.features { list-style: none; font-size: 13px; line-height: 2; margin: 12px 0; }
.off { color: var(--text-subtle); }
.checks { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px; margin: 14px 0; font-size: 13px; }
.row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; }
.row > div { flex: 1; min-width: 130px; }
summary { cursor: pointer; font-weight: 600; font-size: 14px; }
`;

const CONTACT_FALLBACK = 'প্যাকেজ নিতে অ্যাডমিনের সাথে যোগাযোগ করুন।';

module.exports = function registerBillingRoutes(app, { BASE_STYLES, escapeHtml, requireUser, requireAdmin, requireCsrf }) {
    const h = escapeHtml;
    const userPost = [requireUser, requireCsrf('userSession')];
    const adminPost = [requireAdmin, requireCsrf('adminSession')];

    const page = ({ title, nav, body, query = {} }) => `<!DOCTYPE html>
<html lang="bn"><head><meta charset="UTF-8"><title>${h(title)} - SIUSHO</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${BASE_STYLES}${STYLES}</style></head>
<body><nav class="nav"><b>SIUSHO</b><div class="nav-links">${nav.map(([href, label]) => `<a class="btn btn-secondary" href="${href}">${label}</a>`).join('')}</div></nav>
<div class="wrap">
${query.saved ? '<div class="alert alert-success">সেভ হয়েছে।</div>' : ''}
${query.error ? `<div class="alert alert-error">${h(query.error)}</div>` : ''}
${body}</div></body></html>`;

    const USER_NAV = [['/dashboard', 'ড্যাশবোর্ড'], ['/dashboard/billing', 'প্যাকেজ'], ['/dashboard/whatsapp', 'নিজের WhatsApp নম্বর'], ['/dashboard/vault', 'ভল্ট'], ['/logout', 'লগআউট']];
    const ADMIN_NAV = [['/admin', 'মূল প্যানেল'], ['/admin/billing', 'ইউজার ও বিলিং'], ['/admin/plans', 'প্ল্যান সেটিং'], ['/admin/logout', 'লগআউট']];
    const back = (res, path, result) => res.redirect(`${path}?${result.success ? 'saved=1' : 'error=' + enc(result.error)}`);

    const usageCard = ({ label, used, limit, unit }) => `<div class="card" style="margin:0"><div class="muted">${label}</div>
<div class="big">${used.toLocaleString('en-US')}${unit} <span class="muted">/ ${limitText(limit)}${limit === -1 ? '' : unit}</span></div>
${limit === -1 ? '' : `<div class="bar"><div style="width:${Math.min(100, limit ? used / limit * 100 : 100)}%"></div></div>`}</div>`;

    const paymentsTable = (payments, showUser) => `<div class="table-container"><table class="data-table"><thead><tr>
<th>তারিখ</th>${showUser ? '<th>ইউজার</th>' : ''}<th>প্যাকেজ</th><th>টাকা</th><th>মেয়াদ পর্যন্ত</th><th>রেফারেন্স</th>${showUser ? '<th>নোট</th>' : ''}</tr></thead><tbody>
${payments.map(p => `<tr><td>${billing.formatDate(p.createdAt)}</td>${showUser ? `<td>${h(p.userName)}</td>` : ''}<td>${h(p.planName || p.plan)}${p.source === 'trial' ? ' (ট্রায়াল)' : ` × ${p.months} মাস`}</td>
<td>${(p.amount || 0).toLocaleString('en-US')} ৳</td><td>${billing.formatDate(p.expiresAt)}</td><td>${p.source === 'trial' ? '-' : h(p.reference || '-')}</td>${showUser ? `<td>${h(p.note || '')}</td>` : ''}</tr>`).join('')
|| '<tr><td colspan="7" class="muted">এখনও কোনো পেমেন্ট নেই।</td></tr>'}</tbody></table></div>`;

    // ---------------- Customer: package and usage ----------------
    app.get('/dashboard/billing', requireUser, async (req, res) => {
        const [plans, summary, payments, settings] = await Promise.all([
            plansService.getPlans(), getUsageSummary(req.user), billing.getPayments({ userId: req.user.id }, 50), usersService.getSettings()
        ]);
        const contact = usersService.normalizePhone(settings.supportWhatsapp || process.env.ADMIN_WHATSAPP_NUMBER);
        const current = summary.plan;

        const planCards = Object.values(plans).filter(p => p.active).map(p => {
            const text = `আসসালামু আলাইকুম, আমি SIUSHO ${p.name} প্যাকেজ নিতে চাই। ইউজার আইডি: ${req.user.id}`;
            const button = p.key === FREE_KEY ? '' : contact
                ? `<a class="btn btn-primary" target="_blank" rel="noopener" href="https://wa.me/${contact}?text=${enc(text)}">${p.key === current.key ? 'রিনিউ করুন' : 'কিনুন'}</a>`
                : `<div class="muted">${CONTACT_FALLBACK}</div>`;
            return `<div class="card" style="margin:0${p.key === current.key ? ';border-color:var(--primary)' : ''}">
<b>${h(p.name)}</b> ${p.key === current.key ? '<span class="badge badge-blue">বর্তমান</span>' : ''}
<div class="big">${p.price.toLocaleString('en-US')} ৳ ${p.durationDays ? `<span class="muted">/ ${p.durationDays} দিন</span>` : ''}</div>
<ul class="features">${Object.entries(LIMITS).map(([k, label]) => `<li>${label}: <b>${limitText(p.limits[k])}</b></li>`).join('')}
${Object.entries(FEATURES).map(([k, label]) => `<li class="${p.features[k] ? '' : 'off'}">${p.features[k] ? '✓' : '✗'} ${label}</li>`).join('')}</ul>${button}</div>`;
        }).join('');

        const active = req.user.planExpiresAt && !plansService.isExpired(req.user);
        res.send(page({
            title: 'প্যাকেজ', nav: USER_NAV, query: req.query, body: `
<div class="card"><h2>বর্তমান প্যাকেজ: ${h(current.name)}</h2>
<p class="muted">${active ? `মেয়াদ: ${billing.formatDate(req.user.planExpiresAt)} পর্যন্ত` : 'মেয়াদের সীমা নেই'} · ইউজার আইডি: ${h(req.user.id)}</p><br>
<div class="grid">${summary.items.map(usageCard).join('')}</div></div>
<div class="grid" style="margin-bottom:22px">${planCards}</div>
<div class="card"><h2>কীভাবে পেমেন্ট করবেন</h2><p class="muted" style="white-space:pre-line">${h(settings.paymentInstructions || CONTACT_FALLBACK)}</p></div>
<div class="card"><h2>পেমেন্টের ইতিহাস</h2>${paymentsTable(payments, false)}</div>`
        }));
    });

    // ---------------- Customer: own WhatsApp number ----------------
    app.get('/dashboard/whatsapp', requireUser, async (req, res) => {
        const user = req.user;
        const allowed = await checkFeature(user, 'whatsappOwn');
        const status = waOwn.getStatus(user.id);
        const csrf = `<input type="hidden" name="_csrf" value="${h(req.userSession.csrfToken)}">`;
        const post = (action, label, style = 'btn-primary') => `<form method="POST" action="/dashboard/whatsapp/${action}" style="margin-top:14px">${csrf}<button class="btn ${style}">${label}</button></form>`;
        const linkCode = user.whatsappPhone ? null : await usersService.generateLinkCode(user.id);

        let state;
        if (!allowed.ok) {
            state = `<p class="muted">এই সুবিধাটি আপনার প্যাকেজে নেই।${allowed.requiredPlan ? ` ${h(allowed.requiredPlan)} প্যাকেজ থেকে পাওয়া যায়।` : ''}</p><br><a class="btn btn-primary" href="/dashboard/billing">প্যাকেজ দেখুন</a>`;
        } else if (status.connected) {
            state = `<span class="badge badge-green">কানেক্টেড</span> <b>${h(user.ownWaNumber || '')}</b>
${linkCode ? `<p class="muted" style="margin-top:14px">⚠️ শেষ ধাপ: আপনার <b>মূল ফোনের</b> WhatsApp থেকে ${h(user.ownWaNumber || 'এই নম্বরে')} নম্বরে পাঠান: <b>/link ${linkCode}</b><br>এর পর থেকে মূল ফোন থেকে বট ব্যবহার করতে পারবেন, রিমাইন্ডারও সেখানে আসবে।</p>` : `<p class="muted" style="margin-top:14px">আপনার মূল ফোন (${h(user.whatsappPhone)}) থেকে এই নম্বরে মেসেজ দিয়ে বট ব্যবহার করুন।</p>`}
${post('disconnect', 'ডিসকানেক্ট করুন', 'btn-danger-ghost')}`;
        } else if (status.running) {
            state = `${status.qr ? `<p class="muted">যে নম্বরটি বট হিসেবে চালাবেন, সেই ফোনে WhatsApp &gt; Linked devices &gt; Link a device দিয়ে স্ক্যান করুন।</p><img alt="WhatsApp QR" src="${status.qr}" style="width:260px;background:#fff;padding:10px;border-radius:8px;margin-top:12px">` : '<p class="muted">কানেক্ট হচ্ছে, একটু অপেক্ষা করুন...</p>'}
${status.pairingCode ? `<p style="margin-top:12px">পেয়ারিং কোড: <b class="big">${h(status.pairingCode)}</b></p>` : `<form method="POST" action="/dashboard/whatsapp/pairing" style="margin-top:14px" class="row">${csrf}<div><label class="form-label">QR স্ক্যান করতে না পারলে নম্বর দিয়ে কোড নিন</label><input class="form-input" name="number" placeholder="01xxxxxxxxx" required></div><button class="btn btn-secondary">কোড নিন</button></form>`}
${post('disconnect', 'বাতিল', 'btn-danger-ghost')}`;
        } else {
            state = `<p class="muted">আপনার <b>আরেকটি নম্বর</b> কানেক্ট করলে সেটিই হবে আপনার ব্যক্তিগত বট। শুধু আপনার মেসেজের উত্তর দেবে; অন্য কেউ ওই নম্বরে মেসেজ দিলে বট কিছু করবে না।</p>
<p class="muted">⚠️ এটি WhatsApp-এর অফিসিয়াল API নয়, তাই নম্বর সীমিত বা ব্যান হওয়ার ঝুঁকি থাকে। গুরুত্বপূর্ণ মূল নম্বর কানেক্ট করবেন না।</p>${post('connect', 'নম্বর কানেক্ট করুন')}`;
        }
        res.send(page({
            title: 'নিজের WhatsApp নম্বর', nav: USER_NAV, query: { ...req.query, error: req.query.error || status.error }, body: `
<div class="card"><h2>নিজের WhatsApp নম্বর</h2>${state}</div>
<script>
const shown = ${JSON.stringify(JSON.stringify([status.running, status.connected, status.qr, status.pairingCode]))};
if (${status.running}) setInterval(async () => {
    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    const r = await fetch('/dashboard/whatsapp/status').then(r => r.json()).catch(() => null);
    if (r && !typing && JSON.stringify([r.running, r.connected, r.qr, r.pairingCode]) !== shown) location.replace(location.pathname);
}, 3000);
</script>`
        }));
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

    // ---------------- Customer: vault files ----------------
    app.get('/dashboard/vault', requireUser, async (req, res) => {
        const files = await vault.getFiles(req.user.id);
        res.send(page({
            title: 'ভল্ট', nav: USER_NAV, query: req.query, body: `<div class="card"><h2>ভল্টের ফাইল (${files.length})</h2>
<div class="table-container"><table class="data-table"><thead><tr><th>নাম</th><th>সাইজ</th><th>তারিখ</th><th></th></tr></thead><tbody>
${files.map(f => `<tr><td>${h(f.caption || f.originalName)}</td><td>${Math.max(1, Math.round((f.sizeBytes || 0) / 1024))} KB</td><td>${billing.formatDate(f.createdAt)}</td>
<td><form method="POST" action="/dashboard/vault/delete" onsubmit="return confirm('ফাইলটি স্থায়ীভাবে মুছবেন?')"><input type="hidden" name="_csrf" value="${h(req.userSession.csrfToken)}"><input type="hidden" name="id" value="${h(f.id)}"><button class="btn btn-danger-ghost">মুছুন</button></form></td></tr>`).join('')
|| '<tr><td colspan="4" class="muted">কোনো ফাইল নেই। বটকে ছবি বা ডকুমেন্ট পাঠালে এখানে জমা হবে।</td></tr>'}</tbody></table></div></div>`
        }));
    });
    app.post('/dashboard/vault/delete', userPost, async (req, res) => {
        await vault.deleteAttachment(req.user.id, String(req.body.id || ''));
        res.redirect('/dashboard/vault?saved=1');
    });

    // ---------------- Admin: plans ----------------
    const planForm = (plan, csrf) => `<form method="POST" action="/admin/plans/save"><input type="hidden" name="_csrf" value="${csrf}">
<div class="row">
<div><label class="form-label">কী (ইংরেজি)</label><input class="form-input" name="key" value="${h(plan?.key || '')}" ${plan ? 'readonly' : 'placeholder="pro-own"'} required></div>
<div><label class="form-label">নাম</label><input class="form-input" name="name" value="${h(plan?.name || '')}" required></div>
<div><label class="form-label">দাম (৳)</label><input class="form-input" type="number" min="0" name="price" value="${plan?.price ?? ''}" required></div>
<div><label class="form-label">মেয়াদ (দিন)</label>${plan?.key === FREE_KEY ? '<input class="form-input" value="সীমাহীন" disabled>' : `<input class="form-input" type="number" min="1" name="durationDays" value="${plan?.durationDays ?? 30}" required>`}</div>
<div><label class="form-label">ক্রম</label><input class="form-input" type="number" name="sort" value="${plan?.sort ?? 10}"></div></div><br>
<div class="row">${Object.entries(LIMITS).map(([k, label]) => `<div><label class="form-label">${label}</label><input class="form-input" type="number" min="-1" name="limit_${k}" value="${plan?.limits[k] ?? 0}" required></div>`).join('')}</div>
<p class="muted">-1 দিলে আনলিমিটেড, 0 দিলে বন্ধ।</p>
<div class="checks">${Object.entries(FEATURES).map(([k, label]) => `<label><input type="checkbox" name="feature_${k}" ${plan?.features[k] ? 'checked' : ''}> ${label}</label>`).join('')}</div>
${plan?.key === FREE_KEY ? '' : `<label style="font-size:13px"><input type="checkbox" name="active" ${!plan || plan.active ? 'checked' : ''}> <b>বিক্রি চালু</b> (বন্ধ করলে নতুন কেউ দেখবে না, পুরনোরা ব্যবহার করতে পারবে)</label><br><br>`}
<button class="btn btn-primary">সেভ করুন</button></form>`;

    app.get('/admin/plans', requireAdmin, async (req, res) => {
        const [plans, trial, settings] = await Promise.all([plansService.getPlans(), plansService.getTrial(), usersService.getSettings()]);
        const csrf = h(req.adminSession.csrfToken);
        res.send(page({
            title: 'প্ল্যান সেটিং', nav: ADMIN_NAV, query: req.query, body: `
${Object.values(plans).map(p => `<div class="card"><details><summary>${h(p.name)} — ${p.price.toLocaleString('en-US')} ৳ ${p.active ? '' : '<span class="badge badge-neutral">বিক্রি বন্ধ</span>'} ${p.features.whatsappOwn ? '<span class="badge badge-blue">নিজের নম্বর</span>' : ''}</summary><br>
${planForm(p, csrf)}
${p.key === FREE_KEY ? '' : `<form method="POST" action="/admin/plans/delete" style="margin-top:10px" onsubmit="return confirm('প্ল্যানটি মুছবেন?')"><input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="key" value="${h(p.key)}"><button class="btn btn-danger-ghost">প্ল্যান মুছুন</button></form>`}</details></div>`).join('')}
<div class="card"><details><summary>+ নতুন প্ল্যান</summary><br>${planForm(null, csrf)}</details></div>
<div class="card"><h2>ট্রায়াল ও অন্যান্য সেটিং</h2><form method="POST" action="/admin/plans/settings"><input type="hidden" name="_csrf" value="${csrf}">
<div class="row"><div><label class="form-label">ট্রায়াল</label><select class="form-input" name="trialEnabled"><option value="1" ${trial.enabled ? 'selected' : ''}>চালু</option><option value="0" ${trial.enabled ? '' : 'selected'}>বন্ধ</option></select></div>
<div><label class="form-label">ট্রায়ালের প্ল্যান</label><select class="form-input" name="trialPlan">${Object.values(plans).filter(p => p.key !== FREE_KEY).map(p => `<option value="${h(p.key)}" ${p.key === trial.plan ? 'selected' : ''}>${h(p.name)}</option>`).join('')}</select></div>
<div><label class="form-label">কত দিন</label><input class="form-input" type="number" min="1" name="trialDays" value="${trial.days}"></div>
<div><label class="form-label">সর্বোচ্চ কতটি নিজস্ব নম্বর চলবে</label><input class="form-input" type="number" min="0" name="maxOwnNumbers" value="${await waOwn.maxConnections()}"></div>
<div><label class="form-label">সাপোর্ট WhatsApp নম্বর</label><input class="form-input" name="supportWhatsapp" value="${h(settings.supportWhatsapp || process.env.ADMIN_WHATSAPP_NUMBER || '')}"></div></div><br>
<label class="form-label">পেমেন্টের নিয়ম (কাস্টমার প্যাকেজ পেজে দেখবে)</label>
<textarea class="form-input" name="paymentInstructions" rows="4" placeholder="bKash (Send Money): 01xxxxxxxxx&#10;টাকা পাঠিয়ে TrxID আমাদের WhatsApp-এ জানান।">${h(settings.paymentInstructions || '')}</textarea><br><br>
<button class="btn btn-primary">সেভ করুন</button></form></div>`
        }));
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

    // ---------------- Admin: customers and payments ----------------
    app.get('/admin/billing', requireAdmin, async (req, res) => {
        const q = String(req.query.q || '').trim();
        const [allUsers, plans, aiUsed, payments] = await Promise.all([
            usersService.getAllUsersAdmin(), plansService.getPlans(), usage.getAllAIUsedAdmin(), billing.getPayments({}, 100)
        ]);
        const stats = await billing.getAdminStats(allUsers);
        const needle = q.toLowerCase();
        const phoneNeedle = usersService.normalizePhone(q);
        const matches = allUsers.filter(u => !q
            || [u.id, u.name, u.email].some(v => String(v || '').toLowerCase().includes(needle))
            || (phoneNeedle.length >= 4 && [u.phone, u.whatsappPhone, u.ownWaNumber].some(v => String(v || '').includes(phoneNeedle))));
        const shown = matches.slice(0, 100);
        const csrf = h(req.adminSession.csrfToken);
        const paidPlans = Object.values(plans).filter(p => p.key !== FREE_KEY);

        const rows = shown.map(u => {
            const plan = plansService.isExpired(u) || !plans[u.plan] ? plans[FREE_KEY] : plans[u.plan];
            const own = waOwn.getStatus(u.id);
            return `<tr><td><b>${h(u.name)}</b><br><span class="muted">${h(u.whatsappPhone || u.phone || u.email || '-')}<br>${h(u.id)}</span></td>
<td>${h(plan.name)}<br><span class="muted">${u.planExpiresAt ? billing.formatDate(u.planExpiresAt) + ' পর্যন্ত' : '-'}</span></td>
<td>${aiUsed[u.id] || 0} / ${limitText(plan.limits.aiMessagesPerMonth)}</td>
<td>${u.ownWaNumber ? `${h(u.ownWaNumber)}<br><span class="badge ${own.connected ? 'badge-green' : 'badge-amber'}">${own.connected ? 'চালু' : 'বন্ধ'}</span>` : '-'}</td>
<td><form method="POST" action="/admin/billing/activate" class="row"><input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="userId" value="${h(u.id)}">
<select class="form-input" name="plan" style="width:130px">${paidPlans.map(p => `<option value="${h(p.key)}" ${p.key === u.plan ? 'selected' : ''}>${h(p.name)} (${p.price}৳)</option>`).join('')}</select>
<input class="form-input" style="width:70px" type="number" name="months" min="1" max="36" value="1" title="কত মেয়াদ">
<input class="form-input" style="width:90px" type="number" name="amount" min="0" placeholder="টাকা" title="খালি রাখলে প্ল্যানের দাম ধরা হবে">
<input class="form-input" style="width:130px" name="reference" placeholder="TrxID">
<input class="form-input" style="width:110px" name="note" placeholder="নোট">
<button class="btn btn-primary">চালু করুন</button></form></td>
<td><form method="POST" action="/admin/billing/cancel" onsubmit="return confirm('প্যাকেজ এখনই বন্ধ করবেন?')"><input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="userId" value="${h(u.id)}">${u.plan === FREE_KEY ? '' : '<button class="btn btn-danger-ghost">বন্ধ করুন</button>'}</form></td></tr>`;
        }).join('');

        const stat = (label, value) => `<div class="card" style="margin:0"><div class="muted">${label}</div><div class="big">${value}</div></div>`;
        res.send(page({
            title: 'ইউজার ও বিলিং', nav: ADMIN_NAV, query: req.query, body: `
<div class="grid" style="margin-bottom:22px">${stat('মোট ইউজার', stats.total)}${stat('পেইড / ট্রায়াল ইউজার', stats.paid)}${stat('এই মাসের আয়', stats.revenue.toLocaleString('en-US') + ' ৳')}${stat('৭ দিনের মধ্যে মেয়াদ শেষ', stats.expiringSoon)}${stat('চালু নিজস্ব নম্বর', `${waOwn.countConnected()} / ${await waOwn.maxConnections()}`)}</div>
<div class="card"><h2>ইউজার</h2><form method="GET" class="row" style="margin-bottom:14px"><div><input class="form-input" name="q" value="${h(q)}" placeholder="নাম, নম্বর, ইমেইল বা ইউজার আইডি"></div><button class="btn btn-secondary">খুঁজুন</button></form>
<p class="muted">একই প্ল্যান আবার দিলে বাকি মেয়াদের সাথে যোগ হয়। অন্য প্ল্যান দিলে আজ থেকে নতুন মেয়াদ শুরু হয়, আগের বাকি দিন যোগ হয় না।</p><br>
<div class="table-container"><table class="data-table"><thead><tr><th>ইউজার</th><th>প্যাকেজ</th><th>AI ব্যবহার</th><th>নিজের নম্বর</th><th>প্ল্যান দিন</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="muted">কেউ পাওয়া যায়নি।</td></tr>'}</tbody></table></div>
${matches.length > shown.length ? `<p class="muted" style="margin-top:10px">${matches.length} জনের মধ্যে প্রথম ${shown.length} জন দেখানো হচ্ছে। বাকিদের জন্য সার্চ করুন।</p>` : ''}</div>
<div class="card"><h2>সাম্প্রতিক পেমেন্ট</h2>${paymentsTable(payments, true)}</div>`
        }));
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
};
