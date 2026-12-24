const plansService = require('../services/plans');
const usersService = require('../services/users');

const { FEATURES, LIMITS, FREE_KEY } = plansService;
const bn = n => Number(n).toLocaleString('bn-BD');

const FONT = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anek+Bangla:wght@400;500;600;700&display=swap">';

const STYLES = `
:root{--bg:#f5f6f8;--ink:#0b1220;--soft:#51607a;--line:#e2e7ef;--blue:#155dfc;--tint:#eaf1ff;--white:#fff}
*{box-sizing:border-box;margin:0;min-width:0}
html{scroll-behavior:smooth;scroll-padding-top:84px}
body{background:var(--bg);color:var(--ink);font:17px/1.6 'Anek Bangla','Noto Sans Bengali',system-ui,sans-serif;overflow-x:clip}
a{color:inherit;text-decoration:none}ul{list-style:none;padding:0}
h1,h2,h3{font-weight:600;line-height:1.2;text-wrap:balance}
h1{font-size:clamp(35px,5vw,56px)}h2{font-size:clamp(28px,3.6vw,40px)}h3{font-size:20px}
.in{width:min(1140px,100% - 32px);margin-inline:auto}
section{padding-block:clamp(44px,6vw,84px)}
.lead{color:var(--soft);max-width:62ch;margin-top:10px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:10px 24px;border-radius:11px;border:1px solid var(--line);background:var(--white);font-family:inherit;font-size:17px;font-weight:600;line-height:1.2;cursor:pointer;box-shadow:0 1px 2px #0b12200d;transition:transform .15s}
.btn:hover{transform:translateY(-1px)}
.dark{background:linear-gradient(#232d42,#0b1220);color:#fff;border-color:#0b1220}
.blue{background:var(--blue);color:#fff;border-color:var(--blue)}
:focus-visible{outline:3px solid #155dfc66;outline-offset:2px}
header{position:sticky;top:0;z-index:9;background:#fffffff2;border-bottom:1px solid var(--line)}
header .in{display:flex;align-items:center;gap:8px;height:68px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:21px;margin-right:auto}
nav{display:flex;gap:4px;margin-right:auto}nav a{padding:8px 14px;border-radius:99px;font-weight:500}nav a:hover{background:var(--tint)}
header .btn{min-height:44px;padding:8px 18px}
.top{background:radial-gradient(60% 90% at 90% 0,#cfdfff,transparent),radial-gradient(50% 70% at 5% 0,#dfe9ff,transparent);padding-block:28px 40px}
.hero{display:grid;grid-template-columns:1.1fr .9fr;gap:24px;background:linear-gradient(115deg,#f8faff 45%,#dce8ff);border:1px solid #fff;border-radius:26px;box-shadow:0 24px 50px -24px #1b3a7a40;padding:56px 52px 0;overflow:hidden}
.hero>div:first-child{padding-bottom:52px;align-self:center}
.hero p{font-size:19px;color:var(--soft);margin:18px 0 26px;max-width:46ch}
.acts{display:flex;flex-wrap:wrap;gap:12px}
.note{font-size:15px;color:var(--soft);margin-top:16px}
.art{position:relative;display:grid;justify-items:center;align-content:end}
.art::before{content:'';position:absolute;bottom:0;width:min(370px,100%);height:84%;border-radius:190px 190px 0 0;background:linear-gradient(#3f7dff,#155dfc)}
.phone{position:relative;width:min(290px,84%);background:#0b1220;padding:9px 9px 0;border-radius:36px 36px 0 0;box-shadow:0 20px 40px #0b122045}
.screen{background:#efe9e1;border-radius:28px 28px 0 0;overflow:hidden;display:flex;flex-direction:column}
.bar{background:#0b6b5b;color:#fff;padding:13px 16px;display:flex;gap:10px;align-items:center;font-weight:600;line-height:1.2}
.bar small{display:block;font-weight:400;font-size:13px;opacity:.85}
.chat{color:var(--ink);display:flex;flex-direction:column;gap:8px;padding:14px 12px 20px;font-size:15px;line-height:1.45}
.m{max-width:86%;padding:8px 11px;border-radius:12px;background:#fff;align-self:flex-start;white-space:pre-line;box-shadow:0 1px 1px #0b122014}
.m.u{background:#d8f8c8;align-self:flex-end}
.tag{position:relative;margin-bottom:16px;background:#fff;border-radius:14px;padding:10px 14px;box-shadow:0 12px 28px #0b122030;font-size:15px;line-height:1.35;font-weight:600}
.tag small{display:block;color:var(--soft);font-weight:400;font-size:14px}
.card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:24px;outline:4px solid #fff9;box-shadow:0 0 0 5px #e7ebf2}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:24px;margin-top:34px}
.grid svg{width:44px;height:44px;padding:10px;border-radius:12px;background:var(--tint);stroke:var(--blue);margin-bottom:14px}
.card p{color:var(--soft);font-size:16px;margin-top:6px}
.try{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:center;background:var(--blue);color:#fff;border-radius:26px;padding:48px 48px 0;overflow:hidden}
.try>div:first-child{padding-bottom:44px}.try .lead{color:#dbe7ff}
.pick{display:grid;gap:9px;margin-top:22px}
.pick button{font-family:inherit;font-size:17px;font-weight:500;line-height:1.35;text-align:left;color:#fff;background:#ffffff1c;border:1px solid #ffffff3d;border-radius:12px;padding:13px 16px;cursor:pointer}
.pick button[aria-pressed=true]{background:#fff;color:var(--ink)}
.try .phone{justify-self:center;width:min(350px,100%);align-self:end}.try .chat{height:340px;overflow:auto}
.two{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:34px}
.ways{display:flex;align-items:center;gap:10px;background:var(--tint);border-radius:14px;padding:22px;margin-bottom:20px;font-weight:600;font-size:15px;text-align:center}
.ways span{background:#fff;border-radius:11px;padding:10px 12px;flex:1}.ways i{flex:0 0 26px;height:2px;background:var(--blue)}.ways b{background:var(--blue);color:#fff;border-radius:11px;padding:10px 12px;flex:1}
.ticks li{padding:5px 0 5px 28px;position:relative;font-size:16px}
.ticks li::before{content:'';position:absolute;left:4px;top:12px;width:12px;height:6px;border:solid var(--blue);border-width:0 0 2.5px 2.5px;transform:rotate(-45deg)}
.ticks .no{color:#66738a}.ticks .no::before{border-color:#a4afc0;border-width:0 0 2px;transform:none;top:11px}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:28px;margin-top:34px;counter-reset:s}
.steps li{border-top:3px solid var(--blue);padding-top:18px}.steps p{color:var(--soft);margin-top:6px}
.plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(270px,100%),1fr));gap:28px;margin-top:34px;align-items:start}
.plans .card{display:flex;flex-direction:column;gap:14px}
.price{font-size:40px;font-weight:700;line-height:1}.price small{font-size:16px;font-weight:400;color:var(--soft)}
details{background:#fff;border:1px solid var(--line);border-radius:14px;padding:4px 20px;margin-top:12px}
summary{cursor:pointer;font-weight:600;font-size:18px;padding:13px 0}details p{color:var(--soft);padding-bottom:16px;max-width:75ch}
.end{background:#0b1220;color:#fff;padding-block:56px 28px}.end .row{display:flex;flex-wrap:wrap;gap:24px;align-items:center;justify-content:space-between}
.end .foot{border-top:1px solid #26324a;margin-top:44px;padding-top:22px;color:#a9b6cc;font-size:15px}.foot div{display:flex;gap:20px;flex-wrap:wrap}
.auth{min-height:100vh;display:grid;place-items:center;padding:28px 16px;background:radial-gradient(60% 60% at 80% 0,#cfdfff,transparent)}
.auth main{width:min(440px,100%)}.auth .logo{justify-content:center;margin:0 0 22px}
.tabs{display:flex;background:var(--bg);border-radius:12px;padding:4px;margin-bottom:22px}.tabs a{flex:1;text-align:center;padding:9px;border-radius:9px;font-weight:600;color:var(--soft)}.tabs a.on{background:#fff;color:var(--ink);box-shadow:0 1px 3px #0b122020}
label{display:block;font-weight:500;margin-bottom:16px}label small{color:var(--soft);font-weight:400}
input{width:100%;margin-top:5px;min-height:48px;padding:10px 14px;font:inherit;color:inherit;background:#fff;border:1px solid #cbd4e2;border-radius:11px}
.auth .btn{width:100%}.msg{background:#ffe9e7;color:#9c1c12;border-radius:11px;padding:11px 14px;margin-bottom:18px}.msg.ok{background:#e4f7ea;color:#0d5c2c}
@media(max-width:980px){.grid{grid-template-columns:1fr 1fr}nav{display:none}}
@media(max-width:820px){.hero,.try,.two,.steps{grid-template-columns:1fr}.hero{padding:34px 24px 0}.hero>div:first-child,.try>div:first-child{padding-bottom:12px}.try{padding:32px 20px 0}}
@media(max-width:520px){.grid{grid-template-columns:1fr;gap:20px}header .login{display:none}.acts .btn{flex:1 1 100%}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
`;

const LOGO = '<svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#155dfc"/><path d="M9 11a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-7l-5 5v-5a3 3 0 0 1-3-3z" fill="#fff"/><path d="m13.5 15.5 3 3 6-6" fill="none" stroke="#155dfc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

// `keys` ties a card to plan features, so the page always shows the cheapest plan that has it
const CARDS = [
    ['finance', 'আয়-ব্যয়ের হিসাব', '"লাঞ্চ ১৫০" লিখলেই খরচ যোগ। রাত ১০টায় দিনের রিপোর্ট।', '<path d="M4 19V5M4 19h16M8 15v-4M13 15V8M18 15v-6"/>'],
    ['reminders', 'রিমাইন্ডার', '"কাল সকাল ১০টায় মিটিং" বললেই ঠিক সময়ে মেসেজ আসবে।', '<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2.5 2M5 3 2.5 5.5M19 3l2.5 2.5"/>'],
    ['dues', 'দেনা-পাওনা', 'কার কাছে কত পাবেন, কাকে কত দেবেন, এক তালিকায়।', '<path d="M4 8h13l-3-3M20 16H7l3 3"/>'],
    ['clients', 'ক্লায়েন্ট ও ডেডলাইন', 'কোন কাজ কবে দিতে হবে, সকালে মনে করিয়ে দেয়।', '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4M9 15l2 2 4-4"/>'],
    ['urgent', 'নাছোড়বান্দা অ্যালার্ম', 'পরীক্ষা বা ওষুধের কথা বারবার মনে করাবে, "Done" না লেখা পর্যন্ত।', '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 22h4"/>'],
    ['vault', 'ফাইল ভল্ট', 'রসিদ বা কাগজের ছবি পাঠিয়ে রাখুন, পরে নাম বললেই ফেরত পাবেন।', '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'],
    ['voice', 'ভয়েস মেসেজ', 'টাইপ করতে ইচ্ছে না হলে মুখে বলুন, বট শুনে কাজ করবে।', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'],
    ['sheetsSync', 'Google Sheets', 'প্রতিটা লেনদেন সাথে সাথে আপনার নিজের শিটে চলে যায়।', '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16M11 9v12"/>']
];

const SCENES = [
    ['খরচ লিখে রাখা', [['u', 'লাঞ্চ ১৫০'], ['b', '✅ ব্যয় সফলভাবে যোগ হয়েছে!\n💵 পরিমাণ: 150 ৳\n📁 খাত: লাঞ্চ'], ['u', 'আজকের হিসাব'], ['b', 'আজকের আর্থিক হিসাব\nমোট আয়: 5,000 ৳\nমোট ব্যয়: 480 ৳\nনেট ব্যালেন্স: +4,520 ৳']]],
    ['রিমাইন্ডার দেওয়া', [['u', '১০ মিনিট পর ওষুধ খাব'], ['b', '✅ Reminder Set!\n📝 ওষুধ খাব\n⏰ 9:10 PM'], ['b', '🔔 REMINDER ALERT!\n📝 ওষুধ খাব'], ['u', 'Done'], ['b', '✅ কাজটি সম্পন্ন হিসেবে চিহ্নিত করা হলো!']]],
    ['কার কাছে কত পাবেন', [['u', 'রহিম ভাইয়ের কাছে ৫০০ টাকা পাবো'], ['b', '🤝 দেনা-পাওনা এন্ট্রি সেভ হয়েছে!\n👤 রহিম ভাই\n💵 500 ৳'], ['u', 'রহিম ভাই টাকা দিয়েছে'], ['b', '✅ পরিশোধ সম্পন্ন!']]],
    ['ক্লায়েন্টের কাজ', [['u', 'তানভীর ভাইয়ের ওয়েবসাইট ২০ তারিখে দিতে হবে'], ['b', '✅ ক্লায়েন্ট প্রজেক্ট যুক্ত হয়েছে!\n👤 তানভীর ভাই\n📝 ওয়েবসাইট\n⏰ ২০ তারিখ']]],
    ['কাগজ খুঁজে পাওয়া', [['u', '📎 bill.jpg\nবিদ্যুৎ বিল'], ['b', '✅ ডকুমেন্ট ভল্টে সংরক্ষিত হয়েছে!'], ['u', 'আমার বিদ্যুৎ বিল পাঠাও'], ['b', '📄 বিদ্যুৎ বিল\n✅ ফাইলটি খুঁজে পেয়েছি!']]]
];
const bubbles = lines => lines.map(([who, text]) => `<div class="m ${who}">${text}</div>`).join('');
const phone = (chat, id = '') => `<div class="phone"><div class="screen"><div class="bar">${LOGO}<span>SIUSHO<small>অনলাইন</small></span></div><div class="chat" ${id}>${chat}</div></div></div>`;

const shell = (title, body) => `<!DOCTYPE html><html lang="bn"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<meta name="description" content="WhatsApp আর Telegram-এ বাংলায় লিখে বা বলে হিসাব, রিমাইন্ডার, দেনা-পাওনা আর কাগজপত্র সামলান।"><meta name="color-scheme" content="light">${FONT}<style>${STYLES}</style></head><body>${body}</body></html>`;

function limitLine(key, value) {
    if (value === 0) return `<li class="no">${LIMITS[key]}: নেই</li>`;
    return `<li>${LIMITS[key]}: <b>${value === -1 ? 'আনলিমিটেড' : bn(value)}</b></li>`;
}

async function renderLanding({ escapeHtml: h, loggedIn }) {
    const [plans, trial, settings] = await Promise.all([plansService.getPlans(), plansService.getTrial(), usersService.getSettings()]);
    const list = Object.values(plans).filter(p => p.active);
    const cheapestWith = key => list.filter(p => p.features[key]).sort((a, b) => a.price - b.price)[0];
    const trialPlan = trial.enabled && plans[trial.plan];
    const contact = usersService.normalizePhone(settings.supportWhatsapp || process.env.ADMIN_WHATSAPP_NUMBER);
    const start = loggedIn ? ['/dashboard', 'ড্যাশবোর্ডে যান'] : ['/?tab=register', trialPlan ? `${bn(trial.days)} দিন ফ্রি চালিয়ে দেখুন` : 'অ্যাকাউন্ট খুলুন'];
    const own = cheapestWith('whatsappOwn');
    const shared = cheapestWith('whatsappShared');
    const from = p => (!p ? '' : p.price ? `${h(p.name)} প্যাকেজ, ${bn(p.price)} ৳ থেকে` : `${h(p.name)} প্যাকেজেই আছে`);

    return shell('SIUSHO: চ্যাটেই হিসাব আর রিমাইন্ডার', `
<header><div class="in"><a class="logo" href="/">${LOGO}SIUSHO</a><nav aria-label="মূল মেনু"><a href="#features">সুবিধা</a><a href="#try">কথোপকথন</a><a href="#whatsapp">WhatsApp</a><a href="#pricing">দাম</a><a href="#faq">প্রশ্ন</a></nav>
${loggedIn ? '' : '<a class="btn login" href="/?tab=login">লগইন</a>'}<a class="btn dark" href="${start[0]}">${loggedIn ? 'ড্যাশবোর্ড' : 'শুরু করুন'}</a></div></header>
<div class="top"><div class="in hero"><div><h1>হিসাব আর রিমাইন্ডার, এখন WhatsApp-এ</h1>
<p>আলাদা অ্যাপ লাগবে না। বাংলায় লিখে বা ভয়েসে বলুন। খরচ, দেনা-পাওনা, ডেডলাইন আর কাগজপত্র SIUSHO মনে রাখবে, সময়মতো জানাবে।</p>
<div class="acts"><a class="btn dark" href="${start[0]}">${start[1]}</a><a class="btn" href="#try">কথোপকথন দেখুন</a></div>
<p class="note">${trialPlan ? `ট্রায়ালে ${h(trialPlan.name)} প্যাকেজের সব সুবিধা। ` : ''}WhatsApp ও Telegram দুটোতেই চলে।</p></div>
<div class="art"><div class="tag">🔔 মিটিং ১০ মিনিট পর<small>সময়মতো রিমাইন্ডার</small></div>${phone(bubbles([['u', 'রিকশা ভাড়া ৩০'], ['b', '✅ ব্যয় যোগ হয়েছে!\n💵 30 ৳ · রিকশা ভাড়া'], ['u', 'কাল সকাল ১০টায় মিটিং'], ['b', '✅ Reminder Set!\n📝 মিটিং\n⏰ কাল, 10:00 AM'], ['u', 'কার কাছে কত পাবো?'], ['b', '🟢 মোট পাওনা: 3,500 ৳']]))}</div></div></div>

<section id="features"><div class="in"><h2>রোজকার কাজ এক চ্যাটে</h2><p class="lead">যেভাবে মানুষকে মেসেজ দেন, সেভাবেই লিখুন। কোনো কমান্ড মুখস্থ করতে হবে না।</p>
<div class="grid">${CARDS.filter(c => cheapestWith(c[0])).map(([key, title, text, d]) => `<article class="card">${icon(d)}<h3>${title}</h3><p>${text}</p></article>`).join('')}</div></div></section>

<div class="in" id="try"><div class="try"><div><h2>কীভাবে কথা বলবেন, দেখে নিন</h2><p class="lead">একটা কাজ বাছুন, পাশের ফোনে নমুনা কথোপকথন দেখাবে।</p>
<div class="pick">${SCENES.map(([title], i) => `<button type="button" aria-pressed="${i === 0}" data-i="${i}">${title}</button>`).join('')}</div></div>${phone(bubbles(SCENES[0][1]), 'id="chat" aria-live="polite"')}</div></div>

<section id="whatsapp"><div class="in"><h2>WhatsApp চালানোর দুই উপায়</h2><p class="lead">কম খরচে আমাদের নম্বর, অথবা একদম নিজের নম্বরে নিজের বট।</p><div class="two">
<article class="card"><div class="ways"><span>আপনার ফোন</span><i></i><b>SIUSHO নম্বর</b></div><h3>আমাদের নম্বরে মেসেজ</h3><p>${from(shared)}</p><br><ul class="ticks"><li>কোনো সেটআপ নেই, কোড পাঠালেই চালু</li><li>আপনার ডেটা অন্য কাস্টমার দেখতে পায় না</li></ul></article>
${own ? `<article class="card"><div class="ways"><span>আপনার ফোন</span><i></i><b>আপনার ২য় নম্বর</b></div><h3>নিজের আলাদা নম্বরে বট</h3><p>${from(own)}</p><br><ul class="ticks"><li>QR স্ক্যান করলেই আপনার নম্বরটি বট হয়ে যায়</li><li>শুধু আপনার মেসেজের উত্তর দেয়, অন্য কারও নয়</li></ul></article>` : ''}</div></div></section>

<section style="background:#fff"><div class="in"><h2>তিন ধাপে চালু</h2><ol class="steps" style="list-style:none;padding:0"><li><h3>অ্যাকাউন্ট খুলুন</h3><p>নাম, মোবাইল নম্বর আর পাসওয়ার্ড দিন।</p></li><li><h3>কোডটি বটকে পাঠান</h3><p>ড্যাশবোর্ডের /link কোড WhatsApp বা Telegram থেকে পাঠালেই যুক্ত।</p></li><li><h3>কথা বলা শুরু করুন</h3><p>"চা ২০" লিখে দেখুন। হিসাব তখনই ড্যাশবোর্ডে আসবে।</p></li></ol></div></section>

<section id="pricing"><div class="in"><h2>দাম</h2><p class="lead">যখন খুশি প্যাকেজ বদলাতে পারবেন। মেয়াদ শেষ হলেও আপনার ডেটা মুছে যায় না।</p><div class="plans">${list.map(p => `<article class="card"><h3>${h(p.name)}</h3><div class="price">${bn(p.price)} ৳ ${p.durationDays ? `<small>/ ${bn(p.durationDays)} দিন</small>` : ''}</div>
<a class="btn ${p.features.whatsappOwn ? 'blue' : p.key === FREE_KEY ? '' : 'dark'}" href="${loggedIn ? '/dashboard/billing' : '/?tab=register'}">${p.key === FREE_KEY ? 'ফ্রি শুরু করুন' : 'এই প্যাকেজ নিন'}</a>
<ul class="ticks">${Object.keys(LIMITS).map(k => limitLine(k, p.limits[k])).join('')}${Object.entries(FEATURES).map(([k, label]) => `<li class="${p.features[k] ? '' : 'no'}">${label}${p.features[k] ? '' : ': নেই'}</li>`).join('')}</ul></article>`).join('')}</div></div></section>

<section id="faq" style="padding-top:0"><div class="in"><h2>সাধারণ প্রশ্ন</h2>
<details open><summary>আমার হিসাব কি অন্য কেউ দেখতে পাবে?</summary><p>প্রতিটা অ্যাকাউন্টের ডেটা আলাদা, এক কাস্টমার আরেকজনেরটা দেখতে পায় না। WhatsApp যুক্ত করতে আপনার ফোন থেকেই কোড পাঠাতে হয়।</p></details>
<details><summary>টাকা কীভাবে দেব?</summary><p>অ্যাকাউন্ট খুলে প্যাকেজ পেজে পেমেন্টের নিয়ম দেখুন। টাকা পাওয়ার পর আমরা প্যাকেজ চালু করে দিই, আর আপনি মেসেজ পান।</p></details>
<details><summary>মেয়াদ শেষ হলে কী হবে?</summary><p>৩ দিন আর ১ দিন আগে মেসেজ পাবেন। রিনিউ না করলে ${h(plans[FREE_KEY].name)} প্যাকেজে চলে যাবেন। আগের ডেটা থেকে যাবে।</p></details>
${own ? '<details><summary>নিজের নম্বর কানেক্ট করলে কি ঝুঁকি আছে?</summary><p>আছে। এটি WhatsApp-এর অফিসিয়াল API নয়, তাই নম্বর সীমিত বা ব্যান হতে পারে। এ জন্য মূল নম্বর নয়, আলাদা একটি নম্বর কানেক্ট করতে বলি।</p></details>' : ''}</div></section>

<div class="end"><div class="in"><div class="row"><div><h2>আজকের খরচটা দিয়েই শুরু করুন</h2></div><div class="acts"><a class="btn blue" href="${start[0]}">${start[1]}</a>${contact ? `<a class="btn" style="color:#0b1220" href="https://wa.me/${contact}" target="_blank" rel="noopener">WhatsApp-এ জিজ্ঞাসা করুন</a>` : ''}</div></div>
<div class="row foot"><span>© ${new Date().getFullYear()} SIUSHO</span><div><a href="#features">সুবিধা</a><a href="#pricing">দাম</a><a href="/?tab=login">লগইন</a><a href="/admin/login">অ্যাডমিন</a></div></div></div></div>
<script>{const scenes=${JSON.stringify(SCENES.map(s => bubbles(s[1]))).replace(/</g, '\\u003c')},buttons=document.querySelectorAll('.pick button'),chat=document.getElementById('chat');
buttons.forEach(b=>b.addEventListener('click',()=>{buttons.forEach(x=>x.setAttribute('aria-pressed',x===b));chat.innerHTML=scenes[b.dataset.i];chat.scrollTop=0}))}</script>`);
}

function renderAuth({ escapeHtml: h, tab, error, success }) {
    const login = tab === 'login';
    const min = usersService.MIN_PASSWORD_LENGTH;
    return shell(login ? 'লগইন - SIUSHO' : 'অ্যাকাউন্ট খুলুন - SIUSHO', `<div class="auth"><main><a class="logo" href="/">${LOGO}SIUSHO</a><div class="card">
<div class="tabs"><a href="/?tab=register" class="${login ? '' : 'on'}">নতুন অ্যাকাউন্ট</a><a href="/?tab=login" class="${login ? 'on' : ''}">লগইন</a></div>
${error ? `<div class="msg" role="alert">${h(error)}</div>` : ''}${success ? `<div class="msg ok">${h(success)}</div>` : ''}
${login ? `<form action="/login" method="POST"><label>মোবাইল নম্বর বা ইমেইল<input name="login" autocomplete="username" required></label><label>পাসওয়ার্ড<input type="password" name="password" autocomplete="current-password" required></label><button class="btn dark">লগইন করুন</button></form>`
        : `<form action="/register" method="POST"><label>আপনার নাম<input name="name" autocomplete="name" required></label><label>মোবাইল নম্বর<input name="phone" type="tel" autocomplete="tel" placeholder="01xxxxxxxxx" required></label><label>ইমেইল <small>(না দিলেও চলবে)</small><input type="email" name="email" autocomplete="email"></label><label>পাসওয়ার্ড <small>(কমপক্ষে ${bn(min)} অক্ষর)</small><input type="password" name="password" minlength="${min}" autocomplete="new-password" required></label><button class="btn dark">অ্যাকাউন্ট খুলুন</button></form>`}
</div></main></div>`);
}

module.exports = { renderLanding, renderAuth };
