const db = require('./db');
const usersService = require('./users');
const plansService = require('./plans');
const { billingUrl } = require('./entitlements');
const { withLock } = require('./lock');

const COLLECTION = 'payments';
const DAY = 24 * 3600 * 1000;

// index.js supplies these at startup so billing does not depend on the messaging code
let hooks = { notify: async () => {}, onPlanChanged: async () => {} };
function setHooks(next) { hooks = { ...hooks, ...next }; }

const formatDate = iso => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric' });

function runHooks(userId, message) {
    Promise.resolve(hooks.onPlanChanged(userId)).catch(e => console.error('[Billing] onPlanChanged:', e.message));
    Promise.resolve(hooks.notify(userId, message)).catch(e => console.error('[Billing] notify:', e.message));
}

/**
 * The only way a paid plan is switched on (admin panel, trial, and later the payment gateway).
 * `days` overrides the plan's own duration (used by the trial).
 */
async function activatePlan(userId, planKey, { months = 1, days, source, reference, amount = 0, note = '' } = {}) {
    if (!userId) throw new Error('userId required');
    return withLock(`billing:${userId}`, async () => {
        const user = await usersService.getUserById(userId);
        if (!user) return { success: false, error: 'ইউজার পাওয়া যায়নি।' };
        const plan = await plansService.getPlan(planKey);
        if (!plan || planKey === plansService.FREE_KEY) return { success: false, error: 'প্ল্যানটি সঠিক নয়।' };

        const monthCount = Number(months);
        if (!Number.isInteger(monthCount) || monthCount < 1 || monthCount > 36) {
            return { success: false, error: 'মাসের সংখ্যা ১ থেকে ৩৬ এর মধ্যে দিন।' };
        }

        const ref = String(reference || '').trim();
        const duplicate = { success: false, error: 'এই রেফারেন্স/TrxID আগে একবার ব্যবহার হয়েছে।', duplicate: true };
        if (ref && await db.findOne(COLLECTION, { reference: ref })) return duplicate;

        // Renewing the same plan adds to the time left; switching plan starts from today
        const samePlanActive = user.plan === planKey && user.planExpiresAt && !plansService.isExpired(user);
        const start = samePlanActive ? new Date(user.planExpiresAt).getTime() : Date.now();
        const expiresAt = new Date(start + (days || plan.durationDays * monthCount) * DAY).toISOString();

        const payment = {
            id: 'pay_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            userId, userName: user.name, plan: planKey, planName: plan.name,
            months: days ? 0 : monthCount, amount: Math.max(0, Number(amount) || 0),
            source: source || 'admin_manual', note: String(note || '').slice(0, 300),
            status: 'paid', expiresAt, createdAt: new Date().toISOString()
        };
        if (ref) payment.reference = ref; // left out when empty so the sparse unique index ignores it

        try {
            await db.insertOne(COLLECTION, payment);
        } catch (err) {
            if (err.code === 11000) return duplicate;
            throw err;
        }
        try {
            await db.updateOne('users', { id: userId }, { $set: { plan: planKey, planExpiresAt: expiresAt } });
        } catch (err) {
            // Free the reference again so the same payment can be retried
            await db.deleteOne(COLLECTION, { id: payment.id }).catch(() => {});
            throw err;
        }

        runHooks(userId, `🎉 আপনার ${plan.name} প্যাকেজ চালু হয়েছে!\n📅 মেয়াদ: ${formatDate(expiresAt)} পর্যন্ত।`);
        return { success: true, payment, expiresAt };
    });
}

/** Ends a paid plan now (admin action, or expiry). User data is never deleted. */
async function moveToFree(user, message) {
    // Matching on the expiry we saw avoids undoing a renewal that landed in between
    const res = await db.updateOne('users',
        { id: user.id, plan: user.plan, planExpiresAt: user.planExpiresAt ?? null },
        { $set: { plan: plansService.FREE_KEY, planExpiresAt: null, previousPlan: user.plan } });
    if (res.matchedCount > 0) runHooks(user.id, message);
    return res.matchedCount > 0;
}

/**
 * One trial per person: the reference is the Telegram/WhatsApp identity, not the web account,
 * so signing up again with a new email does not give another trial.
 */
async function startTrialIfEligible(userId, identity) {
    const trial = await plansService.getTrial();
    const user = await usersService.getUserById(userId);
    if (!trial.enabled || !identity || !user?.passwordHash || user.plan !== plansService.FREE_KEY) return null;
    if (await db.findOne(COLLECTION, { userId })) return null;
    return activatePlan(userId, trial.plan, { days: trial.days, source: 'trial', reference: `trial_${identity}`, note: 'ফ্রি ট্রায়াল' });
}

function dhakaDaysLeft(expiresAt) {
    const day = d => Date.parse(db.getDhakaDateString(d) + 'T00:00:00Z');
    return Math.round((day(new Date(expiresAt)) - day(new Date())) / DAY);
}

async function getPayingUsers() {
    return (await usersService.getAllUsersAdmin()).filter(u => u.planExpiresAt && u.plan !== plansService.FREE_KEY);
}

/** Daily: remind people 3 days and 1 day before the plan ends, once each per expiry date */
async function sendExpiryNotices() {
    const plans = await plansService.getPlans();
    for (const user of await getPayingUsers()) {
        if (user.status === 'suspended' || plansService.isExpired(user)) continue;
        const left = dhakaDaysLeft(user.planExpiresAt);
        const field = left === 3 ? 'expiryNotice3d' : left <= 1 ? 'expiryNotice1d' : null;
        if (!field || user[field] === user.planExpiresAt) continue;
        await db.updateOne('users', { id: user.id }, { $set: { [field]: user.planExpiresAt } });
        const name = plans[user.plan]?.name || user.plan;
        const text = left === 3
            ? `⏳ আপনার ${name} প্যাকেজের মেয়াদ ৩ দিন পর (${formatDate(user.planExpiresAt)}) শেষ হবে।\nরিনিউ করুন: ${billingUrl()}`
            : `🚨 আপনার ${name} প্যাকেজের মেয়াদ ${left === 1 ? 'আগামীকাল' : 'আজই'} শেষ হচ্ছে!\nসেবা চালু রাখতে এখনই রিনিউ করুন: ${billingUrl()}`;
        await hooks.notify(user.id, text);
    }
}

/** Hourly: getEffectivePlan already blocks expired plans, this tidies the record and tells the user */
async function downgradeExpired() {
    const plans = await plansService.getPlans();
    for (const user of await getPayingUsers()) {
        if (!plansService.isExpired(user)) continue;
        const name = plans[user.plan]?.name || user.plan;
        await moveToFree(user, `📅 আপনার ${name} প্যাকেজের মেয়াদ শেষ হয়েছে। এখন ${plans.free.name} প্যাকেজে আছেন।\nআপনার সব ডেটা নিরাপদে আছে। আবার চালু করতে: ${billingUrl()}`);
    }
}

async function getPayments(filter = {}, limit = 100) {
    return db.findMany(COLLECTION, filter, { sort: { createdAt: -1 }, limit });
}

async function getAdminStats(allUsers) {
    const month = db.getDhakaMonthString();
    const since = new Date(Date.now() - 32 * DAY).toISOString();
    const recent = await db.findMany(COLLECTION, { createdAt: { $gte: since } });
    const paid = allUsers.filter(u => u.plan !== plansService.FREE_KEY && !plansService.isExpired(u));
    return {
        total: allUsers.length,
        paid: paid.length,
        revenue: recent.filter(p => db.getDhakaMonthString(new Date(p.createdAt)) === month).reduce((s, p) => s + (p.amount || 0), 0),
        expiringSoon: paid.filter(u => u.planExpiresAt && dhakaDaysLeft(u.planExpiresAt) <= 7).length
    };
}

module.exports = {
    setHooks, activatePlan, moveToFree, startTrialIfEligible,
    sendExpiryNotices, downgradeExpired, getPayments, getAdminStats, formatDate
};
