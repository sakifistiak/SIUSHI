# Phase 2 — Data Isolation + Proper Database

## 2.1 এক ইউজারের ডেটা আরেকজন দেখতে/মুছতে পারে (CRITICAL)
সার্ভিসগুলোর ফিল্টারে এই প্যাটার্ন আছে:
```js
(!userId || t.userId === userId || (!t.userId && userId === 'default'))
```
এবং `updateLastTransaction` / `deleteLastTransaction` এ:
```js
if (!userId || list[i].userId === userId || !list[i].userId)
```
সমস্যা:
- `!userId` → কোনো কারণে userId undefined গেলে **সবার ডেটা** ফেরত দেয়।
- `!list[i].userId` → যেসব পুরনো এন্ট্রিতে userId নেই, যেকোনো ইউজার "আগেরটা মুছো" বললে সেটা মুছে যায়।

ফাইলগুলো: `services/finance.js`, `services/dues.js`, `services/clients.js`, `services/vault.js`, `services/urgent.js`, `storage.js` (`getRemindersByUser`, `getLastReminderByUser`, `cancelReminder`)।

### যা করতে হবে
- সব ইউজার-স্কোপড ফাংশনে শুরুতেই: `if (!userId) throw new Error('userId required')`।
- ফিল্টার হবে শুধু `t.userId === userId`। `'default'` আর missing userId-এর সব বিশেষ ব্যবস্থা মুছে দাও।
- অ্যাডমিনের "সব ডেটা" দরকার হলে আলাদা ফাংশন: `getAllTransactionsAdmin()` ইত্যাদি — নাম দেখেই যেন বোঝা যায়।
- **একবারের মাইগ্রেশন স্ক্রিপ্ট** `scripts/migrate-orphans.js`: যেসব রেকর্ডে userId নেই বা `'default'`, সেগুলোকে মালিকের (অ্যাডমিনের নিজের user id, CLI আর্গুমেন্টে দেওয়া হবে) নামে বসাবে। আগে dry-run মোড, কতগুলো বদলাবে প্রিন্ট করবে।
- ভল্ট ফাইল ডাউনলোড/পাঠানোর সময়ও মালিকানা চেক (ফাইলের রেকর্ডের userId === অনুরোধকারী)।
- Telegram callback (`done_<id>`, `snooze_<id>`) হ্যান্ডলারে: id-র রেকর্ড ওই চ্যাটের ইউজারের কিনা চেক করো — নাহলে কেউ অন্যের id দিয়ে callback পাঠাতে পারে।

## 2.2 পুরো কালেকশন ওভাররাইট (race condition, স্কেল হয় না)
বর্তমান ধরন (প্রতিটা সার্ভিসে):
- পুরো JSON ফাইল পড়ো → array-তে push → পুরো ফাইল লেখো → `db.saveCollection(name, wholeArray)`।
- `services/db.js` → `saveCollection` পুরো Mongo কালেকশন replace করে।
দুইজন ইউজার একসাথে লিখলে একজনের ডেটা হারায়; ইউজার বাড়লে প্রতিটা মেসেজে MB-কে-MB লেখা হবে।

### যা করতে হবে
- **MongoDB-কে একমাত্র source of truth** বানাও (`MONGODB_URI` বাধ্যতামূলক; লোকাল JSON শুধু dev fallback বা সম্পূর্ণ বাদ)।
- `services/db.js`-এ একটা ছোট repository লেয়ার:
  ```js
  insertOne(col, doc) / findMany(col, filter, opts) / findOne(col, filter)
  updateOne(col, filter, update) / deleteOne(col, filter) / countDocuments(col, filter)
  ```
- প্রতিটা সার্ভিসের ফাংশন `async` করে এই লেয়ার ব্যবহার করাও — যেমন `addTransaction` → `insertOne('finance', item)`।
  "শেষ এন্ট্রি" = `findOne({ userId }, { sort: { createdAt: -1 } })`।
- কলার (`index.js`, `server.js`) এ `await` যোগ করো। সব জায়গা খুঁজে নাও — একটাও বাদ পড়লে Promise অবজেক্ট মেসেজে চলে যাবে।
- Indexes (স্টার্টআপে `createIndex`):
  - `users`: `email` unique sparse, `phone` unique sparse, `telegramChatId` sparse, `whatsappJid` sparse
  - `finance`: `{ userId: 1, date: 1 }`, `{ userId: 1, createdAt: -1 }`
  - `dues`, `clients`, `urgent`, `vault`: `{ userId: 1, status: 1 }`
  - `reminders`: `{ userId: 1, completed: 1 }`, `{ completed: 1, targetDate: 1 }`
  - `sessions`: `token` unique, `expiresAt` TTL (`expireAfterSeconds: 0`)
- `users.json`-এর `linkCodes` আলাদা কালেকশন `linkCodes` এ, `expiresAt` TTL index সহ।
- `exportFullSnapshot` / `restoreFullSnapshot` নতুন কাঠামোর সাথে মিলিয়ে দাও।

## 2.3 ভল্ট ফাইল ডিস্কে
- `vault_files/` লোকাল ডিস্কে — Render ফ্রি/স্টার্টার ডিস্ক রিডিপ্লয়ে মুছে যায়।
- এই ফেজে শুধু: ফাইলের সাইজ (`sizeBytes`) রেকর্ডে সেভ করো (ফেজ ৩-এর স্টোরেজ লিমিটে লাগবে)।
- পরবর্তী ধাপ হিসেবে নোট রাখো: Cloudflare R2 / S3-এ সরাতে হবে (এখন করতে হবে না)।

## 2.4 এক প্রসেসে সব
- reminder শিডিউলার (`node-schedule`) মেমরিতে। এক instance-এ চললে ঠিক আছে — **একের বেশি instance চালানো যাবে না**, README-তে লিখে রাখো।

## Done চেকলিস্ট
- [ ] দুটো টেস্ট ইউজার A, B বানাও। A খরচ যোগ করে, B "আগের এন্ট্রি মুছো" বলে → A-র এন্ট্রি অক্ষত
- [ ] B-র "আজকের হিসাব"-এ A-র কিছু নেই; দেনা, ক্লায়েন্ট, ভল্ট, রিমাইন্ডারেও একই
- [ ] `grep -rn "!userId ||" services storage.js` কিছু পায় না
- [ ] `grep -rn "saveCollection" services storage.js` শুধু snapshot restore-এ (বা একেবারেই না)
- [ ] রিস্টার্টের পর পেন্ডিং রিমাইন্ডার আবার শিডিউল হয়
- [ ] মাইগ্রেশন স্ক্রিপ্ট dry-run ও আসল রান দুটোই কাজ করে
