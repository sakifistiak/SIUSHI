/** Shared look of the customer and admin panels: styles, icons, page shell and small building blocks. */
const FONT = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anek+Bangla:wght@400;500;600;700&display=swap">';
const LOGO = '<svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#155dfc"/><path d="M9 11a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-7l-5 5v-5a3 3 0 0 1-3-3z" fill="#fff"/><path d="m13.5 15.5 3 3 6-6" fill="none" stroke="#155dfc" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const STYLES = `
:root{--bg:#f5f6f8;--white:#fff;--ink:#0b1220;--soft:#51607a;--line:#e2e7ef;--blue:#155dfc;--blue-dark:#0f49cc;--tint:#eaf1ff;--good:#0a7a4b;--good-bg:#e5f6ee;--warn:#8f5200;--warn-bg:#fff3db;--bad:#b42318;--bad-bg:#fdecea;--in:#155dfc;--out:#eb6834}
*{box-sizing:border-box;margin:0;min-width:0}
body{background:var(--bg);color:var(--ink);font:16px/1.55 'Anek Bangla','Noto Sans Bengali',system-ui,sans-serif;font-variant-numeric:tabular-nums}
a{color:inherit;text-decoration:none}ul,ol{list-style:none;padding:0}button,input,select,textarea{font:inherit;color:inherit}
h1,h2,h3{font-weight:600;line-height:1.3}h1{font-size:23px}h2{font-size:18px}h3{font-size:16px}
svg{flex:none}:focus-visible{outline:3px solid #155dfc66;outline-offset:2px}
.i{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.app{display:grid;grid-template-columns:252px 1fr;min-height:100vh}
.side{position:sticky;top:0;height:100vh;display:flex;flex-direction:column;background:var(--white);border-right:1px solid var(--line);padding:18px 14px;overflow-y:auto}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px;padding:0 8px 20px}
.brand small{margin-left:auto;font-size:13px;font-weight:600;background:#ffffff24;border-radius:6px;padding:2px 8px}
.menu{display:grid;gap:3px}
.menu a{display:flex;align-items:center;gap:12px;min-height:44px;padding:8px 12px;border-radius:10px;font-weight:500;color:var(--soft)}
.menu a:hover{background:var(--bg);color:var(--ink)}.menu a[aria-current]{background:var(--tint);color:var(--blue);font-weight:600}
.side-foot{margin-top:auto;padding-top:18px;display:grid;gap:10px}
.who{display:flex;align-items:center;gap:10px;border-top:1px solid var(--line);padding:14px 6px 0;line-height:1.3}
.who div{flex:1}.who b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.who small{color:var(--soft);font-size:14px}
.admin .side{background:#0b1220;border-color:#0b1220;color:#fff}.admin .menu a{color:#b4c0d6}.admin .menu a:hover{background:#ffffff12;color:#fff}.admin .menu a[aria-current]{background:var(--blue);color:#fff}
.admin .who{border-color:#ffffff24}.admin .who small{color:#b4c0d6}
.icon-btn{display:inline-grid;place-items:center;width:40px;height:40px;border:0;border-radius:10px;background:none;cursor:pointer}.icon-btn:hover{background:#8191b02e}
.avatar{display:grid;place-items:center;flex:none;width:38px;height:38px;border-radius:50%;background:var(--tint);color:var(--blue);font-weight:600}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;min-height:72px;padding:12px 32px;background:#fffffff5;border-bottom:1px solid var(--line)}
.top>div:first-of-type{flex:1}.top p{color:var(--soft);font-size:15px;line-height:1.35}
.burger{display:none}.shade{display:none}
main{max-width:1240px;padding:26px 32px 56px;display:grid;gap:22px;align-content:start}
.card{background:var(--white);border:1px solid var(--line);border-radius:16px;padding:22px}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;margin-bottom:16px}
.head a:not(.btn){color:var(--blue);font-weight:600;font-size:15px}.head a:not(.btn):hover{text-decoration:underline}
.sub,.muted{color:var(--soft);font-size:15px}.grid{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr))}
.two{display:grid;gap:22px;grid-template-columns:3fr 2fr}.half{display:grid;gap:22px;grid-template-columns:1fr 1fr}
.stack{display:grid;gap:14px}.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}.row>.field{flex:1 1 150px}.acts{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.stat{display:flex;gap:14px;align-items:flex-start;padding:18px 20px}.stat>span{display:grid;place-items:center;flex:none;width:42px;height:42px;border-radius:12px;background:var(--tint);color:var(--blue)}
.stat small{display:block;color:var(--soft);font-size:15px;line-height:1.35}.stat b{display:block;font-size:25px;font-weight:600;line-height:1.3}
.big{font-size:27px;font-weight:600;line-height:1.3}.big small{font-size:15px;font-weight:400;color:var(--soft)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:8px 18px;border:1px solid var(--line);border-radius:10px;background:var(--white);font-weight:600;line-height:1.25;cursor:pointer;white-space:nowrap}
.btn:hover{background:var(--bg)}.btn-primary{background:var(--blue);border-color:var(--blue);color:#fff}.btn-primary:hover{background:var(--blue-dark)}
.btn-danger{color:var(--bad)}.btn-danger:hover{background:var(--bad-bg);border-color:#f3c1bb}.btn-sm{min-height:38px;padding:6px 14px;font-size:15px}.btn .i{width:18px;height:18px}
.badge{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border-radius:99px;font-size:14px;font-weight:600;white-space:nowrap;background:#edf0f5;color:var(--soft)}
.badge.dot::before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor}
.good{background:var(--good-bg);color:var(--good)}.warn{background:var(--warn-bg);color:var(--warn)}.bad{background:var(--bad-bg);color:var(--bad)}.info{background:var(--tint);color:var(--blue-dark)}
.field{display:block;font-weight:500;font-size:15px}.field>small{display:block;color:var(--soft);font-weight:400;font-size:14px;margin-top:5px}
.input{display:block;width:100%;min-height:44px;margin-top:6px;padding:9px 13px;border:1px solid #cbd3e0;border-radius:10px;background:var(--white);font-size:16px;font-weight:400}
.input:focus{outline:3px solid #155dfc33;border-color:var(--blue)}.input[readonly],.input:disabled{background:var(--bg);color:var(--soft)}textarea.input{line-height:1.55}
.switch{display:flex;align-items:center;gap:12px;min-height:44px;font-weight:500;cursor:pointer}
.switch input{appearance:none;flex:none;width:42px;height:24px;border-radius:99px;background:#aab5c6;position:relative;cursor:pointer;transition:background .15s}
.switch input::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s}.switch input:checked{background:var(--blue)}.switch input:checked::after{transform:translateX(18px)}
.note{display:flex;align-items:flex-start;gap:12px;padding:14px 16px;border-radius:12px;font-weight:500}.note div{flex:1}.note p{font-weight:400}
.table{overflow-x:auto;margin:0 -22px -22px;border-top:1px solid var(--line)}.table table{width:100%;border-collapse:collapse;text-align:left}
.table th{padding:11px 12px;font-size:14px;font-weight:600;color:var(--soft);background:#fafbfc;white-space:nowrap}.table td{padding:13px 12px;border-top:1px solid var(--line);vertical-align:middle}
.table :is(th,td):first-child{padding-left:22px}.table :is(th,td):last-child{padding-right:22px}.table tbody tr:hover td{background:#fafbfd}.table small{display:block;color:var(--soft);font-size:14px}
.num{text-align:right!important;white-space:nowrap}.nowrap{white-space:nowrap}.person{display:flex;align-items:center;gap:12px}.person b{font-weight:600}
.list>li{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--line)}.list>li:first-child{border-top:0;padding-top:0}.list>li:last-child{padding-bottom:0}.list>li>div{flex:1}.list b{font-weight:600}.list small{display:block;color:var(--soft);font-size:14px}
.empty{text-align:center;color:var(--soft);padding:26px 14px}.empty .i{width:30px;height:30px;margin-bottom:8px;color:#8b99b0}.empty b{display:block;color:var(--ink);font-weight:600}
.meter{height:8px;border-radius:99px;background:#d9e5ff;overflow:hidden;margin-top:9px}.meter i{display:block;height:100%;border-radius:99px;background:var(--blue)}.meter.near{background:#ffe3ad}.meter.near i{background:#c27803}.meter.full{background:#f9cdc8}.meter.full i{background:var(--bad)}
.tabs{display:flex;gap:6px;flex-wrap:wrap}.tabs a{min-height:38px;display:inline-flex;align-items:center;padding:4px 14px;border-radius:99px;font-weight:500;color:var(--soft);border:1px solid var(--line);background:#fff}.tabs a[aria-current]{background:var(--ink);border-color:var(--ink);color:#fff}
.code{display:inline-flex;align-items:center;gap:6px;background:var(--bg);border:1px dashed #b3c0d5;border-radius:12px;padding:6px 6px 6px 16px;font-size:20px;font-weight:600;letter-spacing:.04em}
.steps{counter-reset:s;display:grid;gap:14px}.steps li{counter-increment:s;display:flex;gap:12px}.steps li::before{content:counter(s);display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;background:var(--tint);color:var(--blue);font-weight:600}
.qr{display:block;width:min(264px,100%);aspect-ratio:1;padding:10px;border:1px solid var(--line);border-radius:14px;background:#fff}
.connect{display:grid;grid-template-columns:264px 1fr;gap:32px;align-items:center}
details>summary{cursor:pointer;font-weight:600;min-height:32px;display:flex;align-items:center;gap:10px;list-style:none}summary::-webkit-details-marker{display:none}summary::after{content:'';margin-left:auto;flex:none;width:9px;height:9px;border:solid var(--soft);border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform .15s}details[open]>summary::after{transform:rotate(225deg)}details[open]>summary{margin-bottom:18px}
pre{max-height:300px;overflow:auto;background:#0b1220;color:#dbe4f5;border-radius:12px;padding:16px;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace}
fieldset{border:0;padding:0}legend{font-weight:600;margin-bottom:8px;padding:0}.checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:2px 20px}
.plan{display:flex;flex-direction:column}.plan.on{border:2px solid var(--blue);padding:21px}.plan ul{display:grid;gap:7px;margin:16px 0 20px;font-size:15px}.plan li{display:flex;gap:9px;align-items:flex-start}.plan li .i{width:18px;height:18px;margin-top:2px;color:var(--good)}.plan li.no{color:var(--soft)}.plan li.no .i{color:#97a3b7}.plan>:last-child{margin-top:auto}
dialog{border:0;border-radius:18px;padding:24px;width:min(520px,calc(100vw - 28px));margin:auto;color:inherit;box-shadow:0 30px 80px #0b122055}dialog::backdrop{background:#0b122080}dialog hr{border:0;border-top:1px solid var(--line);margin:20px 0}
.toast{position:fixed;z-index:20;bottom:24px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;background:#0b1220;color:#fff;border-radius:12px;padding:12px 20px;font-weight:500;box-shadow:0 14px 34px #0b122045;animation:bye .4s 4s forwards}@keyframes bye{to{opacity:0;visibility:hidden}}
.chart{display:grid;grid-template-columns:auto 1fr;gap:0 10px;font-size:14px;color:var(--soft)}.yaxis{height:200px;display:flex;flex-direction:column;justify-content:space-between;text-align:right;line-height:0}
.plot{height:200px;display:flex;background:linear-gradient(var(--line) 1px,transparent 1px) 0 0/100% 50%;border-bottom:1px solid #b6c1d2}
.day{position:relative;flex:1;display:flex;align-items:flex-end;justify-content:center;gap:2px;border-radius:6px 6px 0 0}.day:hover,.day:focus{background:#155dfc0f;outline-offset:-3px}.day i{width:min(18px,34%);border-radius:4px 4px 0 0}
.tip{display:none;position:absolute;z-index:3;bottom:calc(100% - 60px);left:50%;transform:translateX(-50%);background:#0b1220;color:#fff;padding:9px 13px;border-radius:10px;white-space:nowrap;line-height:1.5;pointer-events:none}.day:is(:hover,:focus) .tip{display:block}.day:first-child .tip{left:0;transform:none}.day:last-child .tip{left:auto;right:0;transform:none}
.xaxis{grid-column:2;display:flex;padding-top:7px}.xaxis span{flex:1;text-align:center;line-height:1.25}.key{display:flex;gap:16px;font-size:15px;color:var(--soft)}.key span{display:flex;align-items:center;gap:7px}.key i,.tip i{display:inline-block;width:10px;height:10px;border-radius:3px}.in{background:var(--in)}.out{background:var(--out)}
.solo{min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(60% 60% at 90% 0,#cfdfff,transparent),radial-gradient(50% 50% at 5% 0,#dfe9ff,transparent),var(--bg)}.solo .card{width:min(420px,100%);padding:30px;display:grid;gap:18px}.solo .brand{padding:0}
@media(max-width:1080px){.two,.half{grid-template-columns:1fr}}
@media(max-width:860px){
.app{grid-template-columns:1fr}.side{position:fixed;z-index:12;inset:0 auto 0 0;width:276px;visibility:hidden;transform:translateX(-100%);transition:transform .2s,visibility .2s}
.open .side{transform:none;visibility:visible}.open .shade{display:block;position:fixed;inset:0;z-index:11;background:#0b122080;border:0}
.burger{display:inline-grid;margin-left:-8px}.top{padding:10px 16px;min-height:64px}.top h1{font-size:20px}.top p{display:none}main{padding:18px 16px 44px;gap:16px}.card{padding:18px}.table{margin:0 -18px -18px}.table :is(th,td):first-child{padding-left:18px}.table :is(th,td):last-child{padding-right:18px}.plan.on{padding:17px}
.connect{grid-template-columns:1fr;gap:18px}.connect .qr{margin:auto}.stats{grid-template-columns:1fr 1fr;gap:12px}.stat{display:block;padding:14px}.stat>span{width:34px;height:34px;margin-bottom:8px}.stat b{font-size:20px}
.table thead{display:none}.table tr{display:block;padding:12px 18px;border-top:1px solid var(--line)}.table tbody tr:first-child{border-top:0}.table :is(td,td:first-child,td:last-child){display:flex;justify-content:space-between;align-items:center;gap:16px;border:0;padding:5px 0;text-align:right;white-space:normal}
.table td::before{content:attr(data-label);color:var(--soft);font-size:14px;text-align:left;flex:none;margin-right:auto}.table td:first-child{text-align:left}.table td:first-child::before,.table td[data-label='']::before{content:none}.table td[data-label=''] :is(.btn,form){width:100%}.table td .acts{justify-content:flex-end}
.table.tx tr{display:grid;grid-template-columns:1fr auto;column-gap:14px}.table.tx td{padding:0}.table.tx td::before,.table.tx td:nth-child(3){display:none}.table.tx td:nth-child(2){grid-row:2;color:var(--soft);font-size:14px}.table.tx td:first-child{display:block}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const PATHS = {
    home: '<path d="M3 11 12 4l9 7v8a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    ledger: '<path d="M5 3h12a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2zM9 8h6M9 12h6M9 16h3"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M7 15h3"/>',
    phone: '<path d="M4 20l1.3-4A8 8 0 1 1 8.300 18.900z"/><path d="M9 9.500c0 3 2.500 5.500 5.500 5.500l1-1.500-2-1-1 .7a5 5 0 0 1-1.700-1.700l.7-1-1-2z"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    users: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20a6.500 6.500 0 0 1 13 0M16 4.700a3.500 3.500 0 0 1 0 6.600M18 14.500a6.500 6.500 0 0 1 3.500 5.500"/>',
    tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.300"/>',
    down: '<path d="M12 4v11M7 11l5 5 5-5M4 20h16"/>', up: '<path d="M7 17 17 7M9 7h8v8"/>', dn: '<path d="M7 7l10 10M17 9v8H9"/>',
    bell: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7M10 20.500h4"/>', clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3 2"/>',
    wallet: '<path d="M4 6h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11M16 13h.01"/>',
    out: '<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>', warn: '<path d="M12 4 2.500 20h19zM12 10v4M12 17h.01"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>',
    brief: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3M3 13h18"/>', hand: '<path d="M4 8h13M13 4l4 4-4 4M20 16H7M11 12l-4 4 4 4"/>',
    help: '<circle cx="12" cy="12" r="8.500"/><path d="M9.700 9.500a2.400 2.400 0 1 1 3.500 2.200c-.8.400-1.200.9-1.200 1.800M12 16.500h.01"/>', data: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3"/>'
};
const icon = name => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;

function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const h = escapeHtml;

const num = n => (Number(n) || 0).toLocaleString('en-US');
const taka = n => `${n < 0 ? '−' : ''}৳${num(Math.abs(n))}`;
const limitText = n => (n === -1 ? 'আনলিমিটেড' : num(n));
const format = options => value => {
    const d = new Date(value);
    return isNaN(d) ? '-' : d.toLocaleString('bn-BD-u-nu-latn', { timeZone: 'Asia/Dhaka', ...options });
};
const date = format({ day: 'numeric', month: 'long', year: 'numeric' });
const dayMonth = format({ day: 'numeric', month: 'long' });
const time = format({ hour: 'numeric', minute: '2-digit', hour12: true });
const dateTime = value => (isNaN(new Date(value)) ? '-' : `${dayMonth(value)}, ${time(value)}`);
const initial = name => h([...new Intl.Segmenter('bn').segment(String(name || '?').trim() || '?')][0].segment.replace(/\u09cd$/, '').toUpperCase());

const badge = (text, tone = '', dot = false) => `<span class="badge ${tone}${dot ? ' dot' : ''}">${h(text)}</span>`;
const stat = (name, label, value) => `<div class="card stat"><span>${icon(name)}</span><div><small>${label}</small><b>${value}</b></div></div>`;
const empty = (name, title, text = '') => `<div class="empty">${icon(name)}<b>${title}</b>${text}</div>`;
const note = (tone, body, action = '') => `<div class="note ${tone}">${icon(tone === 'good' ? 'check' : tone === 'info' ? 'help' : 'warn')}<div>${body}</div>${action}</div>`;
// Every cell also carries its heading, so on phones a row can turn into a small card
const table = (heads, rows, cls = '') => `<div class="table ${cls}"><table><thead><tr>${heads.map(t => (t.startsWith('>') ? `<th class="num">${t.slice(1)}</th>` : `<th>${t}</th>`)).join('')}</tr></thead><tbody>${rows.map(row => { let i = 0; return row.replace(/<td/g, () => `<td data-label="${(heads[i++] || '').replace('>', '')}"`); }).join('')}</tbody></table></div>`;
const copyBtn = (text, label = 'কপি') => `<button type="button" class="btn btn-sm" data-copy="${h(text)}">${icon('copy')}<span>${label}</span></button>`;
const meter = (used, limit) => {
    if (limit === -1) return '';
    const pct = limit ? Math.min(100, used / limit * 100) : 100;
    return `<div class="meter ${pct >= 100 ? 'full' : pct >= 80 ? 'near' : ''}"><i style="width:${pct}%"></i></div>`;
};

/** Income and expense per day. days: [{ label, full, income, expense }] */
function dayChart(days) {
    const top = Math.max(...days.flatMap(d => [d.income, d.expense]));
    const step = 10 ** Math.floor(Math.log10(top || 1));
    const max = [1, 2, 3, 4, 6, 8, 10].map(m => m * step).find(m => m >= top) || 10;
    const tick = n => (max >= 10000 ? `${num(n / 1000)}K` : num(n));
    const bar = (cls, v) => (v ? `<i class="${cls}" style="height:${Math.max(1, v / max * 100)}%"></i>` : '');
    return `<div class="chart"><div class="yaxis" aria-hidden="true"><span>${tick(max)}</span><span>${tick(max / 2)}</span><span>0</span></div>
<div class="plot">${days.map(d => `<div class="day" tabindex="0" role="img" aria-label="${d.full}: আয় ${num(d.income)} টাকা, খরচ ${num(d.expense)} টাকা">${bar('in', d.income)}${bar('out', d.expense)}<div class="tip"><b>${d.full}</b><br><i class="in"></i> আয় ${taka(d.income)}<br><i class="out"></i> খরচ ${taka(d.expense)}</div></div>`).join('')}</div>
<div class="xaxis" aria-hidden="true">${days.map(d => `<span>${d.label}</span>`).join('')}</div></div>`;
}

const SCRIPT = `
document.addEventListener('click',e=>{const t=e.target.closest('[data-copy],[data-menu],[data-close]');if(!t)return;
if('copy' in t.dataset){const s=t.querySelector('span'),old=s.textContent;navigator.clipboard.writeText(t.dataset.copy).then(()=>{s.textContent='কপি হয়েছে';setTimeout(()=>{s.textContent=old},1800)})}
else if('close' in t.dataset)t.closest('dialog').close();
else document.body.classList.toggle('open')});
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.body.classList.remove('open')});
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.confirm&&!confirm(f.dataset.confirm))return e.preventDefault();
const b=e.submitter;if(b)setTimeout(()=>{b.disabled=true},0)});
addEventListener('pageshow',()=>document.querySelectorAll('button:disabled').forEach(b=>{b.disabled=false}));
{const u=new URL(location);if(u.searchParams.has('saved')||u.searchParams.has('error')){u.searchParams.delete('saved');u.searchParams.delete('error');history.replaceState(null,'',u)}}`;

const doc = (title, bodyClass, body) => `<!DOCTYPE html>
<html lang="bn"><head><meta charset="UTF-8"><title>${h(title)} - SIUSHO</title><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}">${FONT}<style>${STYLES}</style></head><body class="${bodyClass}">${body}</body></html>`;

/** Full panel page. menu: [[href, icon, label]]; user: { name, detail }; logout: href */
function shell({ admin = false, title, subtitle = '', menu, path, user, logout, help = '', actions = '', query = {}, body }) {
    return doc(title, admin ? 'admin' : '', `<div class="app"><aside class="side" id="side"><a class="brand" href="${menu[0][0]}">${LOGO}SIUSHO${admin ? '<small>অ্যাডমিন</small>' : ''}</a>
<nav class="menu" aria-label="মেনু">${menu.map(([href, ic, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${icon(ic)}${label}</a>`).join('')}</nav>
<div class="side-foot">${help}<div class="who"><span class="avatar">${initial(user.name)}</span><div><b>${h(user.name)}</b><small>${h(user.detail)}</small></div><a class="icon-btn" href="${logout}" title="লগআউট" aria-label="লগআউট">${icon('out')}</a></div></div></aside>
<button class="shade" data-menu aria-label="মেনু বন্ধ করুন"></button>
<div><header class="top"><button class="icon-btn burger" data-menu aria-label="মেনু খুলুন" aria-controls="side">${icon('menu')}</button><div><h1>${h(title)}</h1>${subtitle ? `<p>${subtitle}</p>` : ''}</div>${actions}</header>
<main>${query.error ? `<div role="alert">${note('bad', h(query.error))}</div>` : ''}${body}</main></div></div>
${query.saved ? `<div class="toast" role="status">${icon('check')}সেভ হয়েছে</div>` : ''}<script>${SCRIPT}</script>`);
}

/** Small centred page: admin login, errors */
const solo = (title, body) => doc(title, '', `<div class="solo"><div class="card"><a class="brand" href="/">${LOGO}SIUSHO</a>${body}</div></div>`);
const message = (title, text, href = '/', label = 'হোম পেজে যান') => solo(title, `<div><h1>${h(title)}</h1><p class="sub">${h(text)}</p></div><a class="btn btn-primary" href="${href}">${label}</a>`);

module.exports = { escapeHtml, num, taka, limitText, date, dateTime, initial, icon, badge, stat, empty, note, table, copyBtn, meter, dayChart, shell, solo, message };
