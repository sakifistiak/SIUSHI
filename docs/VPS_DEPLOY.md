# এক VPS-এ সব চালানো

বট, ওয়েব প্যানেল, MongoDB আর HTTPS সব একসাথে `docker compose` দিয়ে চলে।

**VPS:** Ubuntu 22.04 বা 24.04, শুরুতে 2 vCPU / 4 GB RAM / 40 GB ডিস্ক। কাস্টমারদের নিজস্ব নম্বর যত বাড়বে RAM তত বেশি লাগবে। `docker stats` দেখে `/admin/plans` থেকে "সর্বোচ্চ কতটি নিজস্ব নম্বর চলবে" ঠিক করুন।

## ১. শুরুর আগে
- একটা ডোমেইন বা সাবডোমেইনের DNS **A record** VPS-এর IP-তে দিন (যেমন `bot.example.com`)।
- **আগের জায়গার বট (Render বা নিজের পিসি) বন্ধ করুন।** একই Telegram টোকেন বা WhatsApp লগইন দুই জায়গায় চললে দুটোই গোলমাল করবে।

## ২. Docker আর ফায়ারওয়াল
```bash
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

## ৩. কোড আর সেটিং
```bash
git clone <আপনার-রিপো> siusho && cd siusho
cp .env.example .env
openssl rand -hex 32   # SESSION_SECRET
openssl rand -hex 24   # MONGO_PASSWORD
nano .env && chmod 600 .env
```
`MONGODB_URI` আর `PUBLIC_URL` খালি রাখুন, compose নিজে বসাবে। `MONGO_PASSWORD` প্রথমবার চালানোর পর `.env`-এ বদলালে ডাটাবেসে ঢোকা যাবে না।

## ৪. চালু করা
```bash
docker compose up -d --build
docker compose logs -f bot
```
1. `https://আপনার-ডোমেইন/admin` এ লগইন করে QR স্ক্যান করুন। এটাই শেয়ার্ড বট নম্বর।
2. `/admin/plans` এ দাম, লিমিট, ফিচার, পেমেন্টের নিয়ম আর সাপোর্ট নম্বর দিন।

## ৫. প্রতিদিনের ব্যাকআপ
```bash
./scripts/backup.sh    # একবার হাতে চালিয়ে দেখুন
(crontab -l 2>/dev/null; echo "0 4 * * * cd $PWD && ./scripts/backup.sh >> backups/backup.log 2>&1") | crontab -
```
ব্যাকআপ একই VPS-এ থাকে। VPS নষ্ট হলে যেন না হারায়, তাই `backups/` ফোল্ডার নিয়মিত অন্য কোথাও কপি করুন।

**রিস্টোর** (বর্তমান ডাটাবেস মুছে ব্যাকআপেরটা বসবে):
```bash
docker compose stop bot
docker compose exec -T mongo sh -c 'mongorestore --archive --gzip --drop -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' < backups/db_তারিখ.gz
tar -xzf backups/files_তারিখ.tar.gz
docker compose start bot
```

## ৬. আপডেট
```bash
git pull && docker compose up -d --build
```

## প্রতিদিনের কাজ
| কাজ | কোথায় |
|---|---|
| টাকা পেয়ে প্যাকেজ চালু | `/admin/billing` → ইউজার খুঁজুন → প্ল্যান, মাস, TrxID → চালু করুন |
| দাম, লিমিট, ফিচার, নতুন প্ল্যান, ট্রায়াল | `/admin/plans` |
| ইউজার সাময়িক বন্ধ | `/admin` → Account Status |

"মাস" ঘরের ১ মানে প্ল্যানে যত দিন মেয়াদ দেওয়া আছে, তত দিন।
