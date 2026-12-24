# SIUSHO → Commercial Multi-User SaaS: Roadmap

এই ফোল্ডারে বটটাকে কমার্সিয়াল মাল্টি-ইউজার SaaS বানানোর স্পেক আছে।
প্রতিটা ফেজ আলাদা ফাইলে। **ক্রম মেনে** একটার পর একটা করতে হবে, কারণ পরেরটা আগেরটার উপর নির্ভর করে।

| ফেজ | ফাইল | কে করবে | অবস্থা |
|---|---|---|---|
| 1 | [01-security.md](01-security.md) | Antigravity | করতে হবে (সবচেয়ে জরুরি) |
| 2 | [02-data-isolation-and-db.md](02-data-isolation-and-db.md) | Antigravity | করতে হবে |
| 3 | [03-plans-and-limits.md](03-plans-and-limits.md) | Claude | কোড হয়েছে, লাইভ পরীক্ষা বাকি |
| 4 | [04-expiry-and-renewal.md](04-expiry-and-renewal.md) | Claude | কোড হয়েছে, লাইভ পরীক্ষা বাকি |
| 5 | [05-payment-pingoline.md](05-payment-pingoline.md) | Claude (পরে) | **PAUSED** — এখন হাত দেবে না |

Antigravity-তে কপি-পেস্ট করার কমান্ড: [ANTIGRAVITY_PROMPTS.md](ANTIGRAVITY_PROMPTS.md)

## সাধারণ নিয়ম (সব ফেজে প্রযোজ্য)
- প্রতিটা ফেজ আলাদা git branch-এ: `saas/phase-1-security`, `saas/phase-2-db` ইত্যাদি। ফেজ শেষে টেস্ট করে `main`-এ merge।
- ইউজারকে দেখানো সব মেসেজ বাংলায়, বর্তমান স্টাইলে।
- পেমেন্ট গেটওয়ের কোনো কোড লিখবে না। শুধু ফেজ ৩-এ বলা `activatePlan()` ফাংশনটা থাকবে, যেটা পরে গেটওয়ে কল করবে।
- কোনো secret কোডে হার্ডকোড করা যাবে না — সব `.env`-এ, আর `.env.example`-এ নাম (ভ্যালু ছাড়া) যোগ করতে হবে।
- প্রতিটা ফেজের শেষে সেই ফাইলের "Done চেকলিস্ট" মিলিয়ে দেখতে হবে।
