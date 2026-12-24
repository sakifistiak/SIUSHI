# Dual Reminder Bot (Telegram & WhatsApp) 🤖📱

An automated cross-platform reminder bot that syncs **Telegram** and **WhatsApp**. Send a reminder from either platform, and get notified on **both**!

---

## ✨ Features
- **No Complex API Approval**: Uses standard WhatsApp Web QR-code linking (free, no Meta Business verification).
- **Dual Notification**: Whether you set a reminder on WhatsApp or Telegram, both apps will alert you when the time arrives.
- **Natural & Quick Parsing**: Supports both quick durations (`10s`, `15m`, `2h`, `1d`) and natural language (`in 10 minutes`, `tomorrow at 5pm`).
- **Persistent Storage**: Saved in `data.json` so reminders aren't lost if the server/script restarts.

---

## 🚀 Setup & Running

### 1. Configure Telegram Bot Token
Create a `.env` file in the project root:
```env
TELEGRAM_BOT_TOKEN=your_token_from_botfather
```

### 2. Start the Bot
```bash
npm start
```

### 3. Link Your Accounts (One-Time)
1. **WhatsApp**: Scan the QR code shown in your terminal using WhatsApp on your phone (**Settings > Linked Devices > Link a Device**).
2. **Telegram**: Open your bot on Telegram and send `/start`.

---

## 📝 Usage Examples

Send any of these messages on **Telegram** or **WhatsApp**:
- `10m tea break`
- `remind 30m team meeting`
- `2h review pull request`
- `in 45 minutes check oven`
- `tomorrow at 10am doctor appointment`

When the time arrives, **both** Telegram and WhatsApp will ping you simultaneously!

---

## Selling it as a service
- **Plans:** created and edited in `/admin/plans` (price, duration, limits, features). Limits are enforced in `services/entitlements.js`.
- **Billing:** `/admin/billing`. `activatePlan()` in `services/billing.js` is the only way a paid plan is switched on.
- **WhatsApp:** customers use the shared bot number, or link their own second number (`services/waOwn.js`) if their plan has that feature.
- **Tests:** `npm test` (add `TEST_MONGODB_URI=...` to run against a throwaway MongoDB database; it is wiped first).

## Demo
`npm run demo`, then open http://localhost:4000/demo. It runs the real bot and panel with sample customers and a chat simulator, on this computer only. Data lives in `.demo-data/` and is reset at every start.

## Run for real on your own computer
`npm run local`, then open http://localhost:3000 (admin: `/admin`). Uses the real Telegram bot, real WhatsApp and `data/`. The admin login is created in `.env.local`. On WhatsApp the bot answers only your own "Message yourself" chat until you add test phones to `WA_ONLY_NUMBERS` there. Do not run it while the same bot runs on a server.

## Deployment
See [docs/VPS_DEPLOY.md](docs/VPS_DEPLOY.md). Everything runs on one VPS with `docker compose`.
- **One instance only:** reminders and WhatsApp logins live in the single bot process. Never run a second copy.
- **Persistent folders:** `data/`, `baileys_auth_info/`, `wa_sessions/`, `vault_files/` and the `mongo_data` volume.
