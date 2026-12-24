# Phase 1 — Security Fixes (জরুরি, টাকা নেওয়ার আগে বাধ্যতামূলক)

বর্তমান কোডে এমন কয়েকটা ছিদ্র আছে যা দিয়ে **যে কেউ অ্যাডমিন হতে পারে বা অন্য ইউজার সেজে লগইন করতে পারে।**

## 1.1 অ্যাডমিন কুকি জাল করা যায় (CRITICAL)
- `server.js` → `requireAdmin` শুধু চেক করে `req.cookies.siusho_admin === 'authenticated'`।
  কুকি signed না, তাই ব্রাউজারে হাতে `siusho_admin=authenticated` বসালেই অ্যাডমিন।
- `server.js` → `/admin/login` এ `res.cookie('siusho_admin', 'authenticated', ...)`।

## 1.2 ইউজার কুকি জাল করা যায় (CRITICAL)
- `server.js` → `requireUser` শুধু `req.cookies.siusho_user` (প্লেইন user id) পড়ে।
  `/register` আর `/login` এ `res.cookie('siusho_user', result.user.id, ...)` — signed না।
  কারো `usr_...` id জানলেই তার অ্যাকাউন্টে ঢোকা যায়।
- `/api/export/transactions.csv` একই কুকি ব্যবহার করে — এখানে অ্যাডমিন কুকি জাল করলে **সব ইউজারের লেনদেন** ডাউনলোড হয়।

### যা করতে হবে (1.1 + 1.2)
- `cookie-parser`-এর secret `process.env.SESSION_SECRET` থেকে নাও (লম্বা র‍্যান্ডম স্ট্রিং)। না থাকলে স্টার্টআপে error দিয়ে বন্ধ হবে।
  বর্তমানে হার্ডকোড: `app.use(cookieParser('siusho_cookie_secret_2026'))`।
- সেশন টোকেন ব্যবস্থা:
  - নতুন কালেকশন `sessions`: `{ token (crypto.randomBytes(32) hex), userId | 'admin', type: 'user'|'admin', createdAt, expiresAt, ip, userAgent }`।
  - লগইনে টোকেন বানিয়ে `res.cookie(name, token, { signed: true, httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge })`।
  - middleware `req.signedCookies` থেকে টোকেন পড়ে `sessions`-এ খুঁজবে, মেয়াদ চেক করবে।
  - logout এ সেশন ডকুমেন্ট মুছবে।
  - পাসওয়ার্ড বদলালে ওই ইউজারের সব সেশন মুছবে।
- CSV export: শুধু `requireUser` বা `requireAdmin` middleware দিয়ে; আলাদা দুইটা রুট করা ভালো (`/dashboard/export.csv`, `/admin/export.csv`)।

## 1.3 অ্যাডমিন ব্যাকডোর পাসওয়ার্ড (CRITICAL)
- `services/users.js` → `authenticateAdmin` এ `if (password === 'admin123') return true;` — মুছে ফেলো।
- `initDB()` আর `getSettings()` এর fallback-এ `hashPassword('admin123')` — সরাও। `ADMIN_PASSWORD` env না থাকলে অ্যাডমিন লগইন বন্ধ থাকবে (এবং স্টার্টআপে warning)।

## 1.4 পাসওয়ার্ড হ্যাশিং দুর্বল
- `services/users.js` → `hashPassword` = `sha256(password + '_siusho_salt_2026')` (সবার জন্য একই salt)।
- `bcryptjs` (pure JS, Render-এ build ঝামেলা নেই) ব্যবহার করো, cost 10–12।
- **মাইগ্রেশন:** পুরনো ইউজারদের হ্যাশ sha256। লগইনের সময়:
  1. হ্যাশ `$2` দিয়ে শুরু হলে bcrypt compare।
  2. না হলে পুরনো sha256 দিয়ে compare; মিললে সাথে সাথে bcrypt-এ re-hash করে সেভ।
- পাসওয়ার্ডের ন্যূনতম দৈর্ঘ্য ৮।

## 1.5 লগইন/সাইনআপ ব্রুট-ফোর্স
- `express-rate-limit`: `/login`, `/register`, `/admin/login` এ প্রতি IP ১৫ মিনিটে ১০ বার।
- Render proxy-র পেছনে চলে, তাই `app.set('trust proxy', 1)`।

## 1.6 WhatsApp pairing code ভুল লোকের কাছে যায় (HIGH)
- `index.js` → `handlePairingCode` প্রথম যে ইউজারের `telegramChatId` আছে তাকে কোড পাঠায়।
  মাল্টি-ইউজারে এটা যেকোনো কাস্টমার হতে পারে — সে বটের WhatsApp নিয়ে নিতে পারবে।
- `ADMIN_TELEGRAM_CHAT_ID` env যোগ করো; শুধু সেখানে পাঠাবে।

## 1.7 Telegram/WhatsApp-এ অ্যাডমিন কমান্ড
- `storage.js`-এর authorized numbers (`addAuthorizedNumber` ইত্যাদি) যেসব কমান্ড দিয়ে বদলানো যায়, সেগুলো শুধু `ADMIN_TELEGRAM_CHAT_ID` / `ADMIN_WHATSAPP_NUMBER` থেকে চলবে — চেক করে নিশ্চিত হও।

## 1.8 অন্যান্য
- `helmet` middleware যোগ (CSP বন্ধ রাখা যায় যদি inline style ভাঙে)।
- HTML-এ ইউজারের দেওয়া টেক্সট (নাম, নোট, ক্যাটাগরি, ফাইলের নাম) বসানোর আগে escape করো — `server.js` template string-এ সরাসরি `${user.name}` আছে → XSS। একটা `escapeHtml()` হেল্পার বানিয়ে সব জায়গায় লাগাও।
- POST ফর্মে CSRF: অন্তত `sameSite: 'lax'` কুকি + প্রতিটা ফর্মে সেশন-বাঁধা hidden token।

## নতুন env (`.env.example`-এ যোগ)
```
SESSION_SECRET=
ADMIN_USERNAME=
ADMIN_PASSWORD=
ADMIN_TELEGRAM_CHAT_ID=
ADMIN_WHATSAPP_NUMBER=
NODE_ENV=production
```

## Done চেকলিস্ট
- [ ] ব্রাউজারে `siusho_admin=authenticated` কুকি হাতে বসালে `/admin` লগইন পেজে ফেরত পাঠায়
- [ ] অন্য ইউজারের id কুকিতে বসালে `/dashboard` ঢোকে না
- [ ] `admin123` দিয়ে অ্যাডমিন লগইন হয় না; `grep -rn admin123 --include=*.js .` (node_modules বাদে) কিছু পায় না
- [ ] পুরনো ইউজার পুরনো পাসওয়ার্ডে লগইন করতে পারে এবং তারপর তার হ্যাশ `$2` দিয়ে শুরু হয়
- [ ] ১১ বার ভুল লগইনে 429 আসে
- [ ] নামের জায়গায় `<script>alert(1)</script>` দিয়ে সাইনআপ করলে ড্যাশবোর্ডে alert আসে না
- [ ] pairing code শুধু অ্যাডমিনের Telegram-এ যায়
