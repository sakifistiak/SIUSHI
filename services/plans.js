const db = require('./db');
const usersService = require('./users');

// Every feature an admin can switch on/off per plan (key -> label shown in the UI)
const FEATURES = {
    telegram: 'Telegram বট',
    whatsappShared: 'WhatsApp (আমাদের নম্বর)',
    whatsappOwn: 'WhatsApp (নিজের আলাদা নম্বর)',
    finance: 'আয়-ব্যয়ের হিসাব',
    reminders: 'রিমাইন্ডার',
    dues: 'দেনা-পাওনা খাতা',
    clients: 'ক্লায়েন্ট ও ডেডলাইন',
    urgent: 'নাছোড়বান্দা অ্যালার্ম',
    vault: 'ফাইল ভল্ট',
    voice: 'ভয়েস মেসেজ',
    sheetsSync: 'Google Sheets সিঙ্ক',
    csvExport: 'CSV / Excel এক্সপোর্ট'
};

// -1 means unlimited
const LIMITS = {
    aiMessagesPerMonth: 'AI মেসেজ (প্রতি মাসে)',
    activeReminders: 'একসাথে চালু রিমাইন্ডার',
    vaultMB: 'ভল্ট স্টোরেজ (MB)'
};

const allFeatures = (overrides = {}) => ({
    ...Object.fromEntries(Object.keys(FEATURES).map(k => [k, true])),
    ...overrides
});

const DEFAULT_PLANS = {
    free: {
        name: 'Free', price: 0, durationDays: null, active: true, sort: 0,
        limits: { aiMessagesPerMonth: 50, activeReminders: 5, vaultMB: 20 },
        features: allFeatures({ whatsappOwn: false, dues: false, clients: false, urgent: false, voice: false, sheetsSync: false, csvExport: false })
    },
    pro: {
        name: 'Pro', price: 299, durationDays: 30, active: true, sort: 1,
        limits: { aiMessagesPerMonth: 1000, activeReminders: 50, vaultMB: 500 },
        features: allFeatures({ whatsappOwn: false, sheetsSync: false })
    },
    business: {
        name: 'Business', price: 799, durationDays: 30, active: true, sort: 2,
        limits: { aiMessagesPerMonth: -1, activeReminders: -1, vaultMB: 5120 },
        features: allFeatures()
    }
};

const FREE_KEY = 'free'; // the plan every new or expired account falls back to; can be edited, never deleted
const DEFAULT_TRIAL = { enabled: true, plan: 'pro', days: 7 };

function toInt(value, fallback) {
    const n = parseInt(db.bengaliToEnglishDigits(String(value ?? '')), 10);
    return Number.isFinite(n) ? n : fallback;
}

/** Turns stored or submitted data into a complete, valid plan object */
function normalizePlan(key, raw = {}) {
    const limits = {};
    for (const k of Object.keys(LIMITS)) {
        limits[k] = Math.max(-1, toInt(raw.limits?.[k], 0));
    }
    const features = {};
    for (const k of Object.keys(FEATURES)) {
        features[k] = Boolean(raw.features?.[k]);
    }
    const days = toInt(raw.durationDays, 0);
    return {
        key,
        name: String(raw.name || key).trim().slice(0, 40),
        price: Math.max(0, toInt(raw.price, 0)),
        // Only the free plan never expires
        durationDays: key === FREE_KEY ? null : Math.min(Math.max(days || 30, 1), 3650),
        active: key === FREE_KEY ? true : Boolean(raw.active),
        sort: toInt(raw.sort, 0),
        limits,
        features
    };
}

async function getPlans() {
    const settings = await usersService.getSettings();
    let source = settings.plans;
    if (!source) {
        // First run: start from the defaults, keeping prices set in the older settings form
        source = JSON.parse(JSON.stringify(DEFAULT_PLANS));
        for (const k of ['pro', 'business']) {
            if (settings.pricing?.[k]?.price) source[k].price = settings.pricing[k].price;
        }
    }
    const list = Object.entries(source).map(([key, p]) => normalizePlan(key, p));
    if (!source[FREE_KEY]) list.push(normalizePlan(FREE_KEY, DEFAULT_PLANS.free));
    list.sort((a, b) => a.sort - b.sort || a.price - b.price);
    return Object.fromEntries(list.map(p => [p.key, p]));
}

async function getPlan(key) {
    const plans = await getPlans();
    return Object.hasOwn(plans, key) ? plans[key] : null;
}

async function savePlan(key, data) {
    const cleanKey = String(key || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,29}$/.test(cleanKey)) {
        return { success: false, error: 'প্ল্যানের কী ইংরেজি ছোট হাতের অক্ষর/সংখ্যায় ২-৩০ অক্ষরের হতে হবে (যেমন: pro-own)।' };
    }
    const plans = await getPlans();
    plans[cleanKey] = normalizePlan(cleanKey, data);
    await usersService.updateSettings({ plans });
    return { success: true, plan: plans[cleanKey] };
}

async function deletePlan(key) {
    if (key === FREE_KEY) return { success: false, error: 'ফ্রি প্ল্যান মোছা যাবে না, তবে লিমিট শূন্য করে দেওয়া যাবে।' };
    const plans = await getPlans();
    if (!Object.hasOwn(plans, key)) return { success: false, error: 'প্ল্যানটি পাওয়া যায়নি।' };
    const inUse = await db.countDocuments('users', { plan: key });
    if (inUse > 0) {
        return { success: false, error: `${inUse} জন ইউজার এই প্ল্যানে আছে। মোছার বদলে "বিক্রি চালু" অপশন বন্ধ করুন।` };
    }
    const trial = await getTrial();
    if (trial.enabled && trial.plan === key) {
        return { success: false, error: 'এই প্ল্যানটি ফ্রি ট্রায়ালে ব্যবহার হচ্ছে। আগে ট্রায়াল বদলান।' };
    }
    delete plans[key];
    await usersService.updateSettings({ plans });
    return { success: true };
}

function isExpired(user) {
    return Boolean(user?.planExpiresAt) && new Date(user.planExpiresAt).getTime() <= Date.now();
}

/** The plan that applies right now: expired or unknown plans count as free */
async function getEffectivePlan(user) {
    const plans = await getPlans();
    if (!user || isExpired(user) || !Object.hasOwn(plans, user.plan)) return plans[FREE_KEY];
    return plans[user.plan];
}

async function getTrial() {
    const settings = await usersService.getSettings();
    return { ...DEFAULT_TRIAL, ...(settings.trial || {}) };
}

async function saveTrial({ enabled, plan, days }) {
    if (enabled && (plan === FREE_KEY || !(await getPlan(plan)))) {
        return { success: false, error: 'ট্রায়ালের জন্য একটি পেইড প্ল্যান বাছুন।' };
    }
    const trial = { enabled: Boolean(enabled), plan, days: Math.min(Math.max(toInt(days, 7), 1), 365) };
    await usersService.updateSettings({ trial });
    return { success: true, trial };
}

module.exports = {
    FEATURES, LIMITS, FREE_KEY, DEFAULT_PLANS,
    getPlans, getPlan, savePlan, deletePlan, getEffectivePlan, isExpired, getTrial, saveTrial
};
