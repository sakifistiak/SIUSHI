# Antigravity-তে দেওয়ার কমান্ড

প্রতিটা ফেজের জন্য **নতুন চ্যাট** খুলে নিচের প্রম্পটটা হুবহু পেস্ট করুন।
একটা ফেজ শেষ হলে নিজে টেস্ট করুন (স্পেক ফাইলের "Done চেকলিস্ট"), তারপর merge করে পরের ফেজে যান।

---

## শুরুর আগে (একবার, টার্মিনালে)

```bash
git checkout main && git pull
```

`.env`-এ এগুলো যোগ করুন (ভ্যালু নিজে বসাবেন, কাউকে/কোনো AI-কে চ্যাটে দেবেন না):
```
SESSION_SECRET=      # node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
ADMIN_USERNAME=
ADMIN_PASSWORD=
ADMIN_TELEGRAM_CHAT_ID=
ADMIN_WHATSAPP_NUMBER=
PUBLIC_URL=
NODE_ENV=production
MONGODB_URI=
```
Render-এর Environment সেটিংসেও একই ভ্যালু দিন।

---

## Phase 1 — Security

```text
Read docs/saas/README.md and docs/saas/01-security.md fully before changing anything.

Create a git branch "saas/phase-1-security" and implement every item in 01-security.md (1.1 through 1.8).
Rules:
- Do NOT touch payment gateway code (Phase 5 is paused).
- No hardcoded secrets; read them from process.env and add the names (no values) to .env.example.
- Keep all user-facing messages in Bengali in the existing style.
- Use bcryptjs (not bcrypt) and keep backward-compatible login for existing sha256 hashes, re-hashing on successful login.
- Add new dependencies with npm install so package.json and package-lock.json both update.
When done, go through the "Done চেকলিস্ট" in 01-security.md and tell me how you verified each item, and list every file you changed. Commit with a clear message. Do not push.
```

---

## Phase 2 — Data isolation + Database

```text
Read docs/saas/README.md and docs/saas/02-data-isolation-and-db.md fully. Phase 1 (docs/saas/01-security.md) is already merged.

Create branch "saas/phase-2-db" from main and implement 02-data-isolation-and-db.md.
Rules:
- Every user-scoped function must require userId and filter strictly by it. Remove all "!userId ||", "!x.userId" and 'default' special cases.
- Move to MongoDB as the source of truth with per-document operations (insertOne/updateOne/deleteOne/find) through a small repository layer in services/db.js. Do not rewrite whole collections on each write.
- When functions become async, find and update EVERY caller in index.js, server.js and whatsapp.js to await them. Search the whole repo for each function name to be sure.
- Create the indexes listed in the spec at startup.
- Write scripts/migrate-orphans.js with a --dry-run flag and a --owner=<userId> argument.
- Do not touch payment gateway code.
When done, run through the "Done চেকলিস্ট" in the spec using two test users, report the results and the changed files, and commit. Do not push.
```

---

## Phase 3 — Plans & Limits

```text
Read docs/saas/README.md and docs/saas/03-plans-and-limits.md fully. Phases 1 and 2 are merged.

Create branch "saas/phase-3-plans" from main and implement 03-plans-and-limits.md:
services/plans.js, services/usage.js, services/entitlements.js, services/billing.js (activatePlan), the enforcement points in index.js, the admin panel changes and the /dashboard/billing page.
Rules:
- All limit/feature checks go through services/entitlements.js only; do not scatter plan logic in index.js.
- activatePlan(userId, planKey, { months, source, reference, amount, note }) must keep exactly this signature; a payment gateway will call it later.
- The "buy" button on /dashboard/billing is a placeholder that links to the admin's WhatsApp (ADMIN_WHATSAPP_NUMBER). Do NOT integrate any payment gateway.
- -1 means unlimited.
- Messages to users in Bengali, with the upgrade link ${PUBLIC_URL}/dashboard/billing.
When done, verify the "Done চেকলিস্ট", report results and changed files, and commit. Do not push.
```

---

## Phase 4 — Expiry & Renewal

```text
Read docs/saas/README.md and docs/saas/04-expiry-and-renewal.md fully. Phases 1–3 are merged.

Create branch "saas/phase-4-expiry" from main and implement 04-expiry-and-renewal.md.
Rules:
- Cron jobs must use the Asia/Dhaka timezone.
- Never delete user data on downgrade.
- The trial must go through activatePlan() with reference 'trial_' + userId so it can only happen once.
- Do not touch payment gateway code.
When done, verify the "Done চেকলিস্ট" by temporarily setting planExpiresAt on a test user, report results and changed files, and commit. Do not push.
```

---

## প্রতি ফেজ শেষে (টার্মিনালে)

লোকালি চালিয়ে দেখুন:
```bash
npm install
```
```bash
npm start
```

সব ঠিক থাকলে merge (ফেজ নম্বর বদলে নিন):
```bash
git checkout main && git merge --no-ff saas/phase-1-security
```
```bash
git push origin main
```

---

## Phase 5 — Payment (PingoLine)
এখন না। ফেজ ১–৪ শেষ হলে PingoLine-এর API ডকুমেন্টেশন নিয়ে Claude-কে বলবেন: "docs/saas/05-payment-pingoline.md অনুযায়ী পেমেন্ট গেটওয়ে করো"।
