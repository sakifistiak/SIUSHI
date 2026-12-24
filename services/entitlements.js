const db = require('./db');
const plansService = require('./plans');
const usage = require('./usage');

const MB = 1024 * 1024;
const publicUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const billingUrl = () => `${publicUrl()}/dashboard/billing`;

async function checkFeature(user, feature) {
    const plan = await plansService.getEffectivePlan(user);
    if (plan.features[feature]) return { ok: true };
    const plans = Object.values(await plansService.getPlans());
    const required = plans.filter(p => p.active && p.features[feature]).sort((a, b) => a.price - b.price)[0];
    return { ok: false, reason: 'feature_locked', feature, requiredPlan: required?.name || null };
}

const withinLimit = (limit, needed) => limit === -1 || needed <= limit;

async function checkAIQuota(user) {
    const plan = await plansService.getEffectivePlan(user);
    const limit = plan.limits.aiMessagesPerMonth;
    const used = await usage.getAIUsed(user.id);
    return { ok: withinLimit(limit, used + 1), reason: 'ai_quota', used, limit };
}

async function countActiveReminders(userId) {
    const [reminders, urgent] = await Promise.all([
        db.countDocuments('reminders', { userId, completed: false }),
        db.countDocuments('urgent', { userId, status: 'active' })
    ]);
    return reminders + urgent;
}

async function checkActiveReminders(user, adding = 1) {
    const plan = await plansService.getEffectivePlan(user);
    const limit = plan.limits.activeReminders;
    const used = await countActiveReminders(user.id);
    return { ok: withinLimit(limit, used + adding), reason: 'reminder_limit', used, limit };
}

async function getVaultBytes(userId) {
    const files = await db.findMany('vault', { userId, status: 'active' });
    return files.reduce((sum, f) => sum + (Number(f.sizeBytes) || 0), 0);
}

async function checkVaultSpace(user, incomingBytes = 0) {
    const plan = await plansService.getEffectivePlan(user);
    const limit = plan.limits.vaultMB;
    const used = await getVaultBytes(user.id);
    return { ok: limit === -1 || used + incomingBytes <= limit * MB, reason: 'vault_full', used: Math.round(used / MB * 10) / 10, limit };
}

function formatLimitMessage(result) {
    const upgrade = `\n\n🔼 প্যাকেজ দেখতে বা আপগ্রেড করতে:\n${billingUrl()}`;
    switch (result.reason) {
        case 'feature_locked': {
            const label = plansService.FEATURES[result.feature] || result.feature;
            const need = result.requiredPlan ? ` এটি ${result.requiredPlan} প্যাকেজ থেকে পাওয়া যায়।` : '';
            return `🔒 "${label}" সুবিধাটি আপনার বর্তমান প্যাকেজে নেই।${need}${upgrade}`;
        }
        case 'ai_quota':
            return `⚠️ এই মাসের AI মেসেজের সীমা শেষ (${result.used}/${result.limit})।\n"লাঞ্চ ১৫০" এর মতো সরাসরি খরচের এন্ট্রি এখনও করা যাবে।${upgrade}`;
        case 'reminder_limit':
            return `⚠️ আপনার প্যাকেজে একসাথে সর্বোচ্চ ${result.limit}টি রিমাইন্ডার চালু রাখা যায়, এখন চালু আছে ${result.used}টি।\nকোনোটি শেষ বা বাতিল হলে নতুন যোগ করতে পারবেন।${upgrade}`;
        case 'vault_full':
            return `⚠️ ভল্টে জায়গা নেই (${result.used} MB / ${result.limit} MB)। ড্যাশবোর্ড থেকে পুরনো ফাইল মুছতে পারেন।${upgrade}`;
        default:
            return `⚠️ আপনার বর্তমান প্যাকেজে এটি করা যাচ্ছে না।${upgrade}`;
    }
}

/** Everything the dashboard needs to draw the usage bars */
async function getUsageSummary(user) {
    const plan = await plansService.getEffectivePlan(user);
    const [ai, reminders, vaultBytes] = await Promise.all([
        usage.getAIUsed(user.id), countActiveReminders(user.id), getVaultBytes(user.id)
    ]);
    return {
        plan,
        items: [
            { label: 'AI মেসেজ (এই মাস)', used: ai, limit: plan.limits.aiMessagesPerMonth, unit: '' },
            { label: 'চালু রিমাইন্ডার', used: reminders, limit: plan.limits.activeReminders, unit: '' },
            { label: 'ভল্ট', used: Math.round(vaultBytes / MB * 10) / 10, limit: plan.limits.vaultMB, unit: ' MB' }
        ]
    };
}

module.exports = {
    checkFeature, checkAIQuota, checkActiveReminders, checkVaultSpace,
    formatLimitMessage, getUsageSummary, billingUrl, publicUrl
};
