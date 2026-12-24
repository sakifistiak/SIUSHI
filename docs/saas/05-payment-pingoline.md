# Phase 5 — Payment Gateway (PingoLine) — **PAUSED**

> ⚠️ **Antigravity: এই ফেজে কোনো কাজ করবে না।** এটা পরে Claude করবে।
> শুধু নিশ্চিত থেকো ফেজ ৩-এর `activatePlan()` আর `payments` কালেকশন এই ডিজাইনের সাথে মেলে।

## পরিকল্পনা (রেফারেন্সের জন্য)
- গেটওয়ে: নিজের PingoLine — Bangla QR, SMS পড়ে পেমেন্ট ভেরিফাই করে।
- প্রবাহ:
  1. ইউজার `/dashboard/billing` এ প্ল্যান বাছে → `orders` কালেকশনে `{ orderId, userId, plan, months, amount, status: 'pending', expiresAt }`।
  2. PingoLine-এ পেমেন্ট শুরু → QR/চেকআউট পেজ দেখানো।
  3. PingoLine webhook (signature যাচাই সহ) বা status পোলিং → `status: 'paid'` হলে
     `activatePlan(userId, plan, { months, source: 'pingoline', reference: <PingoLine txn id>, amount })`।
  4. অর্ডারের amount আর আসলে পাওয়া amount মিলতে হবে; না মিললে `status: 'mismatch'`, অ্যাডমিনকে জানানো।
- idempotency: `payments.reference` unique (ফেজ ৩-এ করা)।

## শুরু করার আগে যা লাগবে
- PingoLine-এর পেমেন্ট শুরুর endpoint, request/response উদাহরণ
- ভেরিফিকেশন কীভাবে জানায় (webhook payload + signature পদ্ধতি, অথবা status API)
- API key/secret → শুধু `.env`-এ (`PINGOLINE_API_KEY`, `PINGOLINE_WEBHOOK_SECRET`, `PINGOLINE_BASE_URL`)
