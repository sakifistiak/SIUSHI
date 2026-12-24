# Phase 3 — Plans, Limits & Feature Locks

## 3.1 প্ল্যান কনফিগ
নতুন ফাইল `services/plans.js`। ডিফল্ট মান কোডে, আর অ্যাডমিন প্যানেল থেকে বদলানো মান `settings.plans`-এ (ডিফল্টের উপর merge)।

```js
const DEFAULT_PLANS = {
  free: {
    name: 'Free', price: 0, durationDays: null,       // null = মেয়াদহীন
    limits: { aiMessagesPerMonth: 50,  activeReminders: 5,  vaultMB: 20 },
    features: { finance: true, reminders: true, dues: false, clients: false,
                urgent: false, vault: true, voice: false, sheetsSync: false, csvExport: false }
  },
  pro: {
    name: 'Pro', price: 299, durationDays: 30,
    limits: { aiMessagesPerMonth: 1000, activeReminders: 50, vaultMB: 500 },
    features: { finance: true, reminders: true, dues: true, clients: true,
                urgent: true, vault: true, voice: true, sheetsSync: false, csvExport: true }
  },
  business: {
    name: 'Business', price: 799, durationDays: 30,
    limits: { aiMessagesPerMonth: -1, activeReminders: -1, vaultMB: 5120 },   // -1 = আনলিমিটেড
    features: { finance: true, reminders: true, dues: true, clients: true,
                urgent: true, vault: true, voice: true, sheetsSync: true, csvExport: true }
  }
};
```
এক্সপোর্ট: `getPlans()`, `getPlan(key)`, `getEffectivePlan(user)` (মেয়াদ শেষ হলে `free` ফেরত দেবে)।

## 3.2 ব্যবহারের হিসাব (usage)
নতুন কালেকশন `usage`: `{ userId, month: 'YYYY-MM' (Dhaka), aiMessages, voiceMinutes }`, unique index `{ userId, month }`।
- `services/usage.js`: `incrementAI(userId)` → `updateOne(..., { $inc: { aiMessages: 1 } }, { upsert: true })`।
- মাস Dhaka টাইমজোনে (`db.getDhakaMonthString()`), তাই মাসের ১ তারিখে নিজে থেকেই শূন্য থেকে শুরু।

## 3.3 এনফোর্সমেন্ট — `services/entitlements.js`
একটাই জায়গায় সব চেক, যাতে index.js-এ ছড়িয়ে না থাকে:
```js
checkFeature(user, featureKey)            // → { ok } | { ok:false, reason:'feature_locked', requiredPlan }
checkAIQuota(user)                         // → { ok, used, limit }
checkActiveReminders(user)                 // reminders + urgent গুনে
checkVaultSpace(user, incomingBytes)       // vault রেকর্ডের sizeBytes যোগ করে
```
ব্যর্থ হলে বাংলা মেসেজ বানানোর হেল্পার `formatLimitMessage(result)` — সাথে আপগ্রেড লিংক `${PUBLIC_URL}/dashboard/billing`।

কোথায় বসাতে হবে (`index.js`):
| জায়গা | চেক |
|---|---|
| `classifyIntent(...)` কলের ঠিক আগে | `checkAIQuota`; ok হলে কলের পরে `incrementAI` |
| quick parser দিয়ে (AI ছাড়া) হওয়া এন্ট্রি | কাউন্ট হবে না — এটা ইচ্ছাকৃত, Free ইউজারের জন্য সুবিধা |
| intent অনুযায়ী ব্রাঞ্চ (DUE_*, CLIENT_*, URGENT_*) | `checkFeature(user, 'dues' / 'clients' / 'urgent')` |
| `storage.addReminder` / `urgent.addUrgentTask` এর আগে | `checkActiveReminders` |
| `vault.saveAttachment` এর আগে (Telegram + WhatsApp দুটোতেই) | `checkFeature('vault')` + `checkVaultSpace` |
| `voice.transcribeAudio` এর আগে | `checkFeature('voice')` + `checkAIQuota` (ভয়েসও AI কল) |
| `sheets.syncTransactionToSheet` | `checkFeature('sheetsSync')` — না থাকলে চুপচাপ স্কিপ |
| CSV export রুট | `checkFeature('csvExport')` |

- `status === 'suspended'` ইউজার বট থেকে কিছুই করতে পারবে না — একটা মেসেজ পাবে।
- **অচেনা নম্বর/চ্যাট থেকে মেসেজ:** `getOrCreateUser` এখনও অটো অ্যাকাউন্ট বানাবে (Free), কিন্তু Free-এর AI লিমিট দিয়ে খরচ সীমিত থাকবে। ভালো হয় প্রথম মেসেজে স্বাগত বার্তা + ওয়েবে সাইনআপের লিংক।

## 3.4 প্ল্যান চালু করার একমাত্র পথ — `activatePlan()`
`services/billing.js`:
```js
async function activatePlan(userId, planKey, { months = 1, source, reference, amount, note }) 
```
- `planExpiresAt` = (বর্তমান মেয়াদ এখনও বাকি থাকলে সেখান থেকে, নাহলে এখন থেকে) + `durationDays * months`। একই প্ল্যান রিনিউ করলে মেয়াদ যোগ হয়।
- `payments` কালেকশনে রেকর্ড: `{ userId, plan, months, amount, source: 'admin_manual'|'pingoline'|..., reference, status: 'paid', createdAt }`।
- `reference` এর উপর unique index — একই TrxID দুবার প্ল্যান চালু করতে পারবে না।
- ইউজারকে Telegram/WhatsApp-এ নোটিফিকেশন: "আপনার Pro প্যাকেজ চালু হয়েছে, মেয়াদ: …"।
- এখন এটা ডাকবে শুধু অ্যাডমিন প্যানেল। **ফেজ ৫-এ পেমেন্ট গেটওয়ে এই ফাংশনটাই ডাকবে — তাই সিগনেচার বদলাবে না।**

## 3.5 অ্যাডমিন প্যানেল
- প্রতিটা প্ল্যানের দাম, মেয়াদ, লিমিট আর ফিচার টগল এডিট করার ফর্ম (বর্তমানে শুধু `proPrice`, `businessPrice` আছে — `/admin/settings-update`)।
- ইউজার টেবিলে: প্ল্যান, মেয়াদ শেষের তারিখ, এই মাসের AI ব্যবহার / লিমিট, ভল্ট ব্যবহার।
- "প্ল্যান দিন" বাটন → প্ল্যান + মাস সংখ্যা + নোট/রেফারেন্স → `activatePlan(..., { source: 'admin_manual' })`।
  বর্তমান `/admin/user-update`-এর ড্রপডাউন সরাসরি `plan` বদলায় — এটা সরিয়ে `activatePlan` ব্যবহার করো।
- পেমেন্ট ইতিহাসের টেবিল।

## 3.6 ইউজার ড্যাশবোর্ড
- বর্তমান প্ল্যান, মেয়াদ, প্রগ্রেস বার: AI মেসেজ x/y, চালু রিমাইন্ডার x/y, ভল্ট x/y MB।
- নতুন পেজ `/dashboard/billing`: প্ল্যান তুলনার টেবিল (`getPlans()` থেকে), প্রতিটায় "কিনুন" বাটন।
  **বাটন এখন একটা প্লেসহোল্ডার:** "অনলাইন পেমেন্ট শীঘ্রই আসছে — এখন অ্যাডমিনের সাথে যোগাযোগ করুন" + অ্যাডমিনের WhatsApp লিংক (`ADMIN_WHATSAPP_NUMBER`)।
- নিজের পেমেন্ট ইতিহাস।

## নতুন env
```
PUBLIC_URL=https://your-app.onrender.com
```

## Done চেকলিস্ট
- [ ] Free ইউজার ৫১তম AI মেসেজে লিমিট মেসেজ + আপগ্রেড লিংক পায়; quick parser এন্ট্রি ("লাঞ্চ ১৫০") তখনও কাজ করে
- [ ] Free ইউজার "রহিমের কাছে ৫০০ পাবো" বললে ফিচার-লক মেসেজ পায়
- [ ] Free ইউজার ৬ষ্ঠ রিমাইন্ডার সেট করতে পারে না; একটা শেষ হলে আবার পারে
- [ ] ভল্টে ২০MB ছাড়ালে ফাইল সেভ হয় না
- [ ] অ্যাডমিন Pro ১ মাস দিলে মেয়াদ +৩০ দিন, আবার দিলে +৬০ দিন; পেমেন্ট রেকর্ড তৈরি হয়; ইউজার নোটিফিকেশন পায়
- [ ] একই reference দুবার দিলে দ্বিতীয়বার রিজেক্ট
- [ ] অ্যাডমিন প্যানেল থেকে লিমিট বদলালে রিস্টার্ট ছাড়াই কার্যকর
