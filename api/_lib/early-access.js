// Shared code for the early-access signup (D-238 cl. 14–18,
// docs/WEBSITE_W2_PLAN.md in the app repo). Used by api/early-access.js,
// api/confirm.js and api/unsubscribe.js. No dependencies: Node's own crypto
// and fetch only, so the site still loads nothing from any other company.
'use strict';

const crypto = require('node:crypto');

// ---------------------------------------------------------------- settings

const SUPABASE_URL = 'https://zyztkzztwxtfxsqluwpj.supabase.co'; // project swipethiscard-signup
const FROM = 'SwipeThisCard <hello@mail.swipethiscard.com>';
const REPLY_TO = 'hello@swipethiscard.com';

// The postal address every email must carry (CAN-SPAM): Tessvane LLC at
// Mehmet's UPS private mailbox — never his home address (given by Mehmet,
// 2026-11-28). If it is ever cleared, no email is sent and every signup
// fails with the retry message.
const config = { postalAddress: '1818 Martin Luther King Jr Blvd, Suite 314, Chapel Hill, NC 27516' };

const LIVE_BASE = 'https://www.swipethiscard.com';
// This project's own Vercel preview addresses, so a preview's emails link
// back to the preview. Any other Host header falls back to the live site.
const PREVIEW_HOST = /^swipethiscard-site-[a-z0-9-]+-uss-mrp\.vercel\.app$/;

const EMAIL_RE = /^[^\s@<>()[\]",;:\\]{1,64}@(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,63}$/;
const REF_RE = /^[a-z0-9_-]{1,40}$/;
const MAX_BODY = 8 * 1024;

// ---------------------------------------------------------------- helpers

function baseUrl(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (PREVIEW_HOST.test(host)) return `https://${host}`;
  if (process.env.EA_LOCAL_BASE && /^localhost:\d+$|^127\.0\.0\.1:\d+$/.test(host)) return `http://${host}`;
  return LIVE_BASE;
}

function sameSite(req) {
  // A form posted from another website is refused. Browsers send Origin on
  // every POST; a request without one (not a browser) is judged by the limits.
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin;
  try {
    const host = new URL(origin).host.toLowerCase();
    return host === 'www.swipethiscard.com' || host === 'swipethiscard.com' ||
      PREVIEW_HOST.test(host) ||
      (Boolean(process.env.EA_LOCAL_BASE) && /^(localhost|127\.0\.0\.1):\d+$/.test(host));
  } catch {
    return false;
  }
}

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function ipHash(req) {
  const ip = String(req.headers['x-real-ip'] ||
    String(req.headers['x-forwarded-for'] || '').split(',')[0] ||
    (req.socket && req.socket.remoteAddress) || 'unknown').trim();
  const key = `${process.env.SUPABASE_SECRET_KEY || ''}:early-access-rate`;
  return crypto.createHmac('sha256', key).update(ip).digest('hex');
}

async function readForm(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return new URLSearchParams(Object.entries(req.body).map(([k, v]) => [k, String(v)]));
  }
  let raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!raw && typeof req.on === 'function' && !req.readableEnded) {
    raw = await new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }
  if (raw.length > MAX_BODY) throw new Error('body too large');
  return new URLSearchParams(raw);
}

function queryParam(req, name) {
  try {
    return new URL(req.url, 'http://x').searchParams.get(name) || '';
  } catch {
    return '';
  }
}

function wantsJson(req) {
  return String(req.headers.accept || '').includes('application/json');
}

// ---------------------------------------------------------------- services

async function rpc(fn, args) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error('SUPABASE_SECRET_KEY is not set');
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`; // legacy service_role key
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers, body: JSON.stringify(args), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`supabase ${fn}: HTTP ${r.status}`);
  return r.json();
}

// idempotencyKey (the list sender's): Resend sends one email per key, so a
// retried request can never deliver twice.
async function sendEmail(msg, idempotencyKey) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not set');
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify(msg),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`resend: HTTP ${r.status}`);
}

// ---------------------------------------------------------------- shared copy

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// The condition line (D-238): the same words as copy/condition-line.txt, and
// beside every timing claim. A test holds this to the file.
const CONDITION_LINE = "When you pay each statement in full by its due date. Carrying a balance can mean interest starts on new purchases right away. Your card's terms decide.";

// The two things a person can choose to hear about — the form's own words.
const CHOICES = {
  beta: { title: 'Beta invitations', line: 'Through Apple’s TestFlight, in waves ahead of launch.' },
  launch: { title: 'The launch', line: 'One email the day it’s on the App Store, with the link.' },
};
const chosen = (beta, launch) => [beta && CHOICES.beta, launch && CHOICES.launch].filter(Boolean);

// The homepage's example: illustrative dates, made-up cards (D-238).
const DEMO = {
  date: 'May 10', amount: '$1,000',
  rows: [
    { card: 'Maple Card', dates: 'Closes May 12 · due June 2', days: 23 },
    { card: 'Lantern Card', dates: 'Closes June 9 · due July 2', days: 53, best: true },
  ],
};
const PILLS = ['No bank connection', 'No card numbers', 'Perks in one place'];

// ---------------------------------------------------------------- the email
//
// Built for mail apps: tables and inline styles only, and text and colour
// blocks, so it reads the same with pictures blocked. The one picture is the
// small two-card logo, a file on our own site that is identical for every
// recipient — it cannot tell us who opened the email.

const F_SANS = "'Archivo',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const F_MONO = "'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const C = { ink: '#0D1B2A', paper: '#F3F6F9', paper2: '#E7ECF1', line: '#D8E0E8', blue: '#0072B2', amber: '#E69F00', sky: '#56B4E9', ash: '#5A6672', text2: '#495C6D', onInk: '#E9EEF3', onInkDim: '#A3B4C4' };

const eyebrow = (text, color) =>
  `<p style="margin:0;font-family:${F_MONO};font-size:11px;font-weight:500;letter-spacing:.17em;text-transform:uppercase;color:${color}">${text}</p>`;

const tickCell = (size) =>
  `<td width="${size}" height="${size}" align="center" valign="middle" style="width:${size}px;height:${size}px;background:${C.sky};border-radius:${size / 2}px;color:${C.ink};font-family:${F_SANS};font-size:${Math.round(size * 0.6)}px;font-weight:700;line-height:${size}px;mso-line-height-rule:exactly">&#10003;</td>`;

function emailPick({ title, line }, first) {
  return `<tr><td style="padding:11px 0;${first ? '' : `border-top:1px solid ${C.paper2};`}">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top" style="padding:1px 11px 0 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${tickCell(20)}</tr></table></td>
<td valign="top" style="font-family:${F_SANS}"><p style="margin:0;font-size:15px;font-weight:600;letter-spacing:-.012em;color:${C.ink}">${esc(title)}</p>
<p style="margin:2px 0 0;font-size:13.5px;line-height:1.5;color:${C.text2}">${esc(line)}</p></td>
</tr></table></td></tr>`;
}

function emailStep(k, title, line) {
  return `<tr><td style="padding:9px 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top" width="34" style="width:34px;padding-top:2px;font-family:${F_MONO};font-size:12px;font-weight:600;color:${C.blue}">${k}</td>
<td valign="top" style="font-family:${F_SANS}"><p style="margin:0;font-size:14.5px;font-weight:600;letter-spacing:-.012em;color:${C.ink}">${esc(title)}</p>
<p style="margin:2px 0 0;font-size:13px;line-height:1.5;color:${C.text2}">${esc(line)}</p></td>
</tr></table></td></tr>`;
}

function emailDemo() {
  const rows = DEMO.rows.map((r, i) => `<tr><td style="padding:11px 13px 11px ${r.best ? 10 : 13}px;${i ? `border-top:1px solid ${C.line};` : ''}${r.best ? `border-left:3px solid ${C.blue};` : ''}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="font-family:${F_SANS}"><p style="margin:0;font-size:14.5px;font-weight:600;letter-spacing:-.012em;color:${C.ink}">${r.card}</p>
<p style="margin:1px 0 0;font-size:12px;color:${C.text2}">${r.dates}</p>${r.best ? `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:5px"><tr>${tickCell(14)}<td style="padding-left:6px;font-family:${F_SANS};font-size:12px;font-weight:600;color:${C.blue}">Longest time to pay</td></tr></table>` : ''}</td>
<td valign="middle" align="right" style="font-family:${F_SANS};text-align:right;white-space:nowrap"><p style="margin:0;font-size:28px;font-weight:600;letter-spacing:-.04em;line-height:1;color:${r.best ? C.blue : C.ink}">${r.days}</p>
<p style="margin:2px 0 0;font-size:11px;color:${C.ash}">days to pay</p></td>
</tr></table></td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line};border-radius:12px;border-collapse:separate">
<tr><td style="padding:9px 13px;background:${C.paper};border-bottom:1px solid ${C.line};border-radius:12px 12px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${F_MONO};font-size:9.5px;letter-spacing:.14em;text-transform:uppercase;color:${C.ash}">Illustrative &middot; made-up cards</td>
<td align="right" style="font-family:${F_SANS};font-size:12px;color:${C.ink};text-align:right">${DEMO.date}, <b>${DEMO.amount}</b></td>
</tr></table></td></tr>
${rows}
</table>`;
}

function confirmationEmail({ to, beta, launch, confirmUrl, unsubUrl }) {
  const picks = chosen(beta, launch);
  const privacy = `${LIVE_BASE}/privacy`;
  // The logo comes from the same site as the links (the live site, or a
  // preview's own address).
  const logo = `${new URL(confirmUrl).origin}/brand/email-symbol.png`;
  const steps = [
    ['You confirm', 'One tap on the button above.', 'one tap on the link above.'],
    beta && ['Beta invitations, in waves', 'Through Apple’s TestFlight, before the launch.', "through Apple's TestFlight, before the launch."],
    launch && ['Launch day', 'One email with the App Store link. iPhone and iPad.', 'one email with the App Store link. iPhone and iPad.'],
  ].filter(Boolean);

  const text = [
    'ALMOST IN. CONFIRM YOUR EMAIL.',
    '',
    "Tap the link below and you're on the list. We'll only email you about what you chose - nothing else.",
    '',
    `Confirm my email: ${confirmUrl}`,
    '(The link works once, for 7 days.)',
    '',
    'YOU CHOSE',
    ...picks.map((c) => `- ${c.title}: ${c.line.replace(/’/g, "'")}`),
    '',
    "WHAT YOU'RE WAITING FOR",
    'One purchase. Two cards. 30 more days to pay.',
    "Every card closes its statement on its own day. SwipeThisCard shows which card you already carry gives today's purchase the longest time to pay.",
    '',
    `Illustrative, made-up cards - a ${DEMO.amount} purchase on ${DEMO.date}:`,
    ...DEMO.rows.map((r) => `- ${r.card} (${r.dates.replace(' · ', ', ')}): ${r.days} days to pay${r.best ? ' - longest time to pay' : ''}`),
    CONDITION_LINE,
    '',
    `${PILLS.join('. ')}.`,
    '',
    'WHAT HAPPENS NEXT',
    ...steps.map(([t, , l], i) => `${i + 1}. ${t} - ${l}`),
    '',
    "Didn't ask for this? Ignore this email - nothing happens, and your address is deleted in 7 days.",
    '',
    '--',
    'No bank logins. No card numbers. No tracking.',
    `SwipeThisCard, made by Tessvane LLC, ${config.postalAddress}`,
    `Unsubscribe: ${unsubUrl}`,
    `Privacy Policy: ${privacy}`,
    LIVE_BASE.replace('https://www.', ''),
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Confirm your SwipeThisCard early access</title>
</head>
<body style="margin:0;padding:0;background:${C.paper2};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">One tap left: confirm your email and you&rsquo;re on the SwipeThisCard early-access list.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper2}"><tr><td align="center" style="padding:20px 12px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid ${C.line};border-radius:16px;border-collapse:separate;overflow:hidden">

<tr><td style="background:${C.ink};padding:24px 24px 28px;border-radius:16px 16px 0 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding-right:9px"><img src="${esc(logo)}" width="26" height="20" alt="" style="display:block;width:26px;height:20px;border:0"></td>
<td valign="middle" style="font-family:${F_SANS};font-size:16px;font-weight:700;letter-spacing:-.03em;color:#ffffff">SwipeThisCard</td>
</tr></table>
<div style="height:26px;line-height:26px;font-size:0">&nbsp;</div>
${eyebrow('Early access &middot; one tap left', C.sky)}
<h1 style="margin:10px 0 0;font-family:${F_SANS};font-size:30px;line-height:1.08;font-weight:600;letter-spacing:-.04em;color:#ffffff">Almost in.<br>Confirm your email.</h1>
<p style="margin:10px 0 0;font-family:${F_SANS};font-size:15px;line-height:1.55;color:${C.onInkDim}">Tap below and you&rsquo;re on the list. We&rsquo;ll only email you about what you chose &mdash; nothing else.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px"><tr><td style="background:${C.amber};border-radius:10px">
<a href="${esc(confirmUrl)}" style="display:inline-block;padding:13px 22px;font-family:${F_SANS};font-size:15.5px;font-weight:600;letter-spacing:-.01em;color:${C.ink};text-decoration:none;border-radius:10px">Confirm my email &rarr;</a>
</td></tr></table>
<p style="margin:10px 0 0;font-family:${F_SANS};font-size:12px;color:${C.onInkDim}">The link works once, for 7 days.</p>
</td></tr>

<tr><td style="padding:22px 24px 4px">
${eyebrow('You chose', C.ash)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${picks.map((c, i) => emailPick(c, i === 0)).join('')}</table>
</td></tr>

<tr><td style="padding:16px 24px 0">
${eyebrow('What you&rsquo;re waiting for', C.ash)}
<h2 style="margin:7px 0 0;font-family:${F_SANS};font-size:19px;line-height:1.18;font-weight:600;letter-spacing:-.03em;color:${C.ink}">One purchase. Two cards.<br>30 more days to pay.</h2>
<p style="margin:6px 0 0;font-family:${F_SANS};font-size:14px;line-height:1.55;color:${C.text2}">Every card closes its statement on its own day. SwipeThisCard shows which card you already carry gives today&rsquo;s purchase the longest time to pay.</p>
</td></tr>
<tr><td style="padding:12px 24px 0">${emailDemo()}</td></tr>
<tr><td style="padding:12px 24px 0">
<p data-copy="condition-line" style="margin:0;border-left:2px solid ${C.amber};padding:2px 0 2px 11px;font-family:${F_SANS};font-size:12px;line-height:1.5;color:${C.text2}">${esc(CONDITION_LINE)}</p>
</td></tr>
<tr><td style="padding:14px 24px 0;font-family:${F_SANS};font-size:12.5px;font-weight:500;color:${C.ink};line-height:2.3">
${PILLS.map((p) => `<span style="display:inline-block;white-space:nowrap;border:1px solid ${C.line};background:${C.paper};border-radius:99px;padding:3px 11px 3px 9px;margin:0 4px 0 0;line-height:1.6"><span style="color:${C.blue};font-weight:700">&#10003;</span>&nbsp;${p}</span>`).join('\n')}
</td></tr>

<tr><td style="padding:20px 24px 0">
${eyebrow('What happens next', C.ash)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:4px">${steps.map(([t, l], i) => emailStep(`0${i + 1}`, t, l)).join('')}</table>
</td></tr>

<tr><td style="padding:14px 24px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper};border-radius:10px"><tr>
<td valign="top" width="26" style="width:26px;padding:12px 0 12px 14px;font-family:${F_SANS};font-size:14px;font-weight:700;color:${C.amber}">&#9888;&#xFE0E;</td>
<td valign="top" style="padding:12px 14px 12px 4px;font-family:${F_SANS};font-size:13px;line-height:1.5;color:${C.text2}"><b style="color:${C.ink}">Didn&rsquo;t ask for this?</b> Ignore this email &mdash; nothing happens, and your address is deleted in 7 days.</td>
</tr></table>
</td></tr>

<tr><td style="background:${C.ink};padding:18px 24px 20px;border-radius:0 0 16px 16px;font-family:${F_SANS};font-size:12px;line-height:1.65;color:${C.onInkDim}">
${eyebrow('No bank logins &middot; no card numbers &middot; no tracking', C.sky)}
<p style="margin:8px 0 0">SwipeThisCard, made by Tessvane LLC<br><span style="color:${C.onInk}">${esc(config.postalAddress)}</span></p>
<p style="margin:8px 0 0"><a href="${esc(unsubUrl)}" style="color:${C.sky}">Unsubscribe</a> &middot; <a href="${privacy}" style="color:${C.sky}">Privacy Policy</a> &middot; <a href="${LIVE_BASE}" style="color:${C.sky}">swipethiscard.com</a></p>
</td></tr>

</table>
</td></tr></table>
</body>
</html>`;
  return {
    from: FROM,
    to: [to],
    reply_to: REPLY_TO,
    subject: 'Confirm your SwipeThisCard early access',
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${unsubUrl}>, <mailto:${REPLY_TO}?subject=Unsubscribe>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

// ---------------------------------------------------------------- pages

const LOGO = '<svg width="26" height="20" viewBox="134.93 220.92 751.11 585.79" aria-hidden="true"><g transform="translate(602.5 438.25) rotate(16) scale(0.9286)"><rect x="-280" y="-176" width="560" height="352" rx="52" fill="#E69F00"/><rect x="-224" y="-112" width="112" height="80" rx="14" fill="#0D1B2A"/></g><g transform="translate(433 593) rotate(-10)"><rect x="-280" y="-176" width="560" height="352" rx="52" fill="#0072B2"/><rect x="-224" y="-112" width="112" height="80" rx="14" fill="#0D1B2A"/></g></svg>';
const ICON = {
  done: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#56B4E9"/><path d="M5.6 10.4 8.6 13.3 14.4 7.2" stroke="#0D1B2A" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mail: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="4" width="17" height="12.5" rx="2.2" fill="#56B4E9"/><path d="M2.5 5.4 10 11l7.5-5.6" stroke="#0D1B2A" stroke-width="1.8" fill="none" stroke-linejoin="round"/></svg>',
  attn: '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2 19 18H1Z" fill="#E69F00"/><rect x="9" y="7.5" width="2" height="5.5" rx="1" fill="#0D1B2A"/><circle cx="10" cy="15.3" r="1.15" fill="#0D1B2A"/></svg>',
};

// Building blocks for the pages' sections. Everything they print is our own
// copy; no visitor input is ever rendered.
const button = (href, label, ghost) => `<a class="btn${ghost ? ' ghost' : ''}" href="${href}">${label}</a>`;
const pickRow = ({ title, line }) => `<div class="row">${ICON.done}<div><b>${title}</b><span>${line}</span></div></div>`;
const stepRow = (k, title, line) => `<div class="row"><span class="k">${k}</span><div><b>${title}</b><span>${line}</span></div></div>`;
const section = (label, inner, heading) =>
  `<section class="sec"><p class="eyebrow">${label}</p>${heading ? `<h2>${heading}</h2>` : ''}${inner}</section>`;
const note = (title, body, after) => `<div class="note"><b>${title}</b><p>${body}</p>${after || ''}</div>`;
const pills = () => `<div class="pills">${PILLS.map((p) => `<span class="pill">${ICON.done}${p}</span>`).join('')}</div>`;

function demoBlock() {
  return `<div class="box demo">
<div class="demo-h"><span class="tag">Illustrative · made-up cards</span><span>${DEMO.date}, <b>${DEMO.amount}</b></span></div>
${DEMO.rows.map((r) => `<div class="demo-r${r.best ? ' best' : ''}"><div><b>${r.card}</b><small>${r.dates}</small>${r.best ? `<span class="best-l">${ICON.done}Longest time to pay</span>` : ''}</div><div class="days"><span class="n">${r.days}</span><span class="u">days to pay</span></div></div>`).join('\n')}
</div>
<p class="cond" data-copy="condition-line">${esc(CONDITION_LINE)}</p>
${pills()}`;
}

// icon: 'done' | 'mail' | 'attn', shown with the status words (never colour
// alone). title may hold "\n" for a line break. body, extra, sections and cta
// are trusted copy and HTML. art: the homepage's illustration under the hero.
function page({ icon, status, title, body, extra, art, sections, cta }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0D1B2A">
<title>${title.replace(/\n/g, ' ').replace(/\.$/, '')} — SwipeThisCard</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/fonts/fonts.css">
<style>
:root{--ink:#0D1B2A;--paper:#F3F6F9;--surface:#FFFFFF;--surface-2:#F3F6F9;--text:#0D1B2A;--text-2:#495C6D;--muted:#5A6672;--line:#D8E0E8;--accent:#0072B2;--amber:#E69F00;--sky:#56B4E9;--on-ink:#E9EEF3;--on-ink-dim:#A3B4C4;
--display:"Archivo",-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;--mono:"IBM Plex Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--paper:#0A1521;--surface:#14273A;--surface-2:#0E1E2E;--text:#E9EEF3;--text-2:#A8B8C6;--muted:#94A5B4;--line:#24394F;--accent:#56B4E9}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--text);font-family:var(--display);font-size:16px;line-height:1.6;-webkit-font-smoothing:antialiased}
p{margin:0}
.wrap{max-width:680px;margin:0 auto;padding-left:24px;padding-right:24px}
nav{background:var(--ink);border-bottom:1px solid #1C3047}
nav .wrap{display:flex;align-items:center;justify-content:space-between;padding-top:14px;padding-bottom:14px}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;letter-spacing:-.03em;color:#fff;text-decoration:none;font-size:17px}
.home{color:var(--sky);font-size:14px;text-decoration:none}
.hero{position:relative;background:#061019;color:var(--on-ink);overflow:hidden}
.hero::before{content:"";position:absolute;inset:0;background-image:radial-gradient(circle at 1px 1px,#3A4E62 1px,transparent 0);background-size:22px 22px;opacity:.45;-webkit-mask-image:radial-gradient(95% 80% at 10% 10%,#000 0%,transparent 75%);mask-image:radial-gradient(95% 80% at 10% 10%,#000 0%,transparent 75%)}
.hero .wrap{position:relative;padding-top:52px;padding-bottom:48px}
.status{display:inline-flex;align-items:center;gap:8px;border:1px solid #24394F;background:#0E1E2E;border-radius:99px;padding:5px 13px 5px 7px;font-size:13px;font-weight:600;color:var(--sky)}
.status.attn{color:var(--amber)}
.status .ic{width:18px;height:18px;display:block}
h1{margin:20px 0 0;font-size:clamp(36px,8vw,52px);line-height:1.02;font-weight:600;letter-spacing:-.045em;color:#fff}
.lede{margin-top:14px;font-size:17px;line-height:1.55;color:var(--on-ink-dim);max-width:46ch}
.art{display:block;width:min(72%,400px);height:auto;margin:30px auto -10px}
.hero .actions{margin-top:26px;display:flex;flex-wrap:wrap;gap:10px}
.sec{padding-top:36px}
.eyebrow{font-family:var(--mono);font-size:11px;font-weight:500;letter-spacing:.17em;text-transform:uppercase;color:var(--accent)}
h2{margin:8px 0 0;font-size:25px;line-height:1.12;font-weight:600;letter-spacing:-.035em}
.box{margin-top:14px;background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.row{display:flex;gap:12px;align-items:flex-start;padding:14px 16px}
.row+.row{border-top:1px solid var(--line)}
.row .ic{width:20px;height:20px;flex:none;margin-top:2px}
.row .k{font-family:var(--mono);font-size:12.5px;font-weight:600;color:var(--accent);width:24px;flex:none;padding-top:2px}
.row b{display:block;font-size:15.5px;font-weight:600;letter-spacing:-.012em}
.row span{display:block;margin-top:2px;font-size:14px;line-height:1.5;color:var(--text-2)}
.demo-h{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 14px;background:var(--surface-2);border-bottom:1px solid var(--line);font-size:13px}
.demo-h .tag{font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);border:1px solid var(--line);padding:2px 7px;border-radius:4px;background:var(--surface)}
.demo-r{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:13px 14px}
.demo-r+.demo-r{border-top:1px solid var(--line)}
.demo-r.best{border-left:3px solid var(--accent);padding-left:11px}
.demo-r b{display:block;font-size:15.5px;font-weight:600;letter-spacing:-.012em}
.demo-r small{display:block;margin-top:1px;font-size:13px;color:var(--text-2)}
.best-l{display:flex;align-items:center;gap:6px;margin-top:5px;font-size:13px;font-weight:600;color:var(--accent)}
.best-l .ic{width:15px;height:15px}
.days{text-align:right;flex:none}
.days .n{display:block;font-size:32px;font-weight:600;letter-spacing:-.04em;line-height:1}
.days .u{display:block;margin-top:3px;font-size:11.5px;color:var(--muted)}
.best .days .n{color:var(--accent)}
.cond{margin-top:12px;border-left:2px solid var(--amber);padding:2px 0 2px 12px;font-size:13px;line-height:1.5;color:var(--text-2)}
.pills{display:flex;flex-wrap:wrap;gap:7px;margin-top:16px}
.pill{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--surface-2);border-radius:99px;padding:5px 12px 5px 7px;font-size:13px;font-weight:500}
.pill .ic{width:15px;height:15px}
.note{margin-top:36px;background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--amber);border-radius:12px;padding:16px 18px}
.note b{font-size:16.5px;font-weight:600;letter-spacing:-.015em}
.note p{margin-top:5px;font-size:14.5px;line-height:1.5;color:var(--text-2)}
.note .url{display:inline-block;margin-top:11px;font-family:var(--mono);font-size:13px;color:var(--accent);border:1px solid var(--line);border-radius:8px;padding:6px 10px;text-decoration:none}
.cta{display:flex;flex-wrap:wrap;gap:10px;padding-top:30px}
main{padding-bottom:56px}
.btn{display:inline-flex;align-items:center;font:inherit;font-weight:650;font-size:15.5px;line-height:1.2;padding:14px 22px;min-height:48px;border-radius:10px;border:1px solid var(--amber);background:var(--amber);color:var(--ink);text-decoration:none;cursor:pointer}
.btn.ghost{background:transparent;color:var(--text);border-color:var(--line)}
.hero .btn.ghost{color:#fff;border-color:#2E4A66}
a{color:var(--accent)}
a:focus-visible,button:focus-visible{outline:2px solid var(--sky);outline-offset:3px;border-radius:6px}
footer{background:var(--ink);color:#94A5B4;font-size:13px;line-height:1.6}
footer .wrap{padding-top:22px;padding-bottom:26px}
footer .mono{font-family:var(--mono);font-size:10.5px;letter-spacing:.12em;text-transform:uppercase}
footer p+p{margin-top:6px}
footer a{color:var(--sky)}
</style>
</head>
<body>
<nav><div class="wrap"><a class="brand" href="/">${LOGO}<span>SwipeThisCard</span></a><a class="home" href="/">Home</a></div></nav>
<header class="hero"><div class="wrap">
<span class="status${icon === 'attn' ? ' attn' : ''}">${ICON[icon]}${status}</span>
<h1>${title.replace(/\n/g, '<br>')}</h1>
<p class="lede">${body}</p>
${extra ? `<div class="actions">${extra}</div>` : ''}
${art ? '<img class="art" src="/img/hero-art.png" width="1400" height="1412" alt="">' : ''}
</div></header>
${sections || cta ? `<main><div class="wrap">${sections || ''}${cta ? `<div class="cta">${cta}</div>` : ''}</div></main>` : ''}
<footer><div class="wrap"><p class="mono">Tessvane LLC · Chapel Hill, NC</p><p><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a></p></div></footer>
</body>
</html>`;
}

// "You're on the list" — choices is the database's answer ({beta, launch}),
// or null when only "confirmed" is known (then the choices box is left out).
function confirmedPage(choices) {
  const picks = choices ? chosen(choices.beta, choices.launch) : [];
  const steps = [
    (!choices || choices.beta) && ['Beta waves', 'Invitations go out in small groups, so we can fix what testers find before launch.'],
    (!choices || choices.launch) && ['Launch', 'iPhone and iPad, on the App Store. One email with the link.'],
    ['Then you’re done', 'No newsletter, no drip. Unsubscribe deletes your address on the spot.'],
  ].filter(Boolean);
  return page({
    icon: 'done',
    status: 'Email confirmed',
    title: 'You’re on\nthe list.',
    body: 'Thanks for being early. We’ll only email you about what you chose — and every email has a one-tap unsubscribe.',
    art: true,
    sections:
      (picks.length ? section('You’ll hear from us about', `<div class="box">${picks.map(pickRow).join('')}</div>`) : '') +
      section('What happens next', `<div class="box">${steps.map(([t, l], i) => stepRow(`0${i + 1}`, t, l)).join('')}</div>`) +
      section('While you wait', demoBlock(), 'Same purchase. More days to pay.') +
      note('Know someone who juggles cards?', 'Send them the site — they can sign up there. We never ask you for anyone’s address.', '<a class="url" href="/">swipethiscard.com</a>'),
    cta: button('/', 'Back to SwipeThisCard →'),
  });
}

// "You're off the list" — shown after a delete, and for a link with nothing
// left to unsubscribe (the same page, so it reveals nothing).
function offListPage() {
  const kept = [
    ['No bank connection', 'You type your cards’ dates once. No logins, ever.'],
    ['No card numbers', 'Last four digits at most. Never the full number or the code.'],
    ['No tracking', 'No analytics, cookies or ad scripts — on this site or in the app.'],
  ];
  return page({
    icon: 'done',
    status: 'Unsubscribed',
    title: 'You’re off\nthe list.',
    body: 'Your address has been deleted — not paused, not hidden. Nothing more will come from us.',
    sections:
      section('What we kept', `<div class="box"><div class="row"><span class="k">—</span><div><b>Nothing</b><span>Your email, your choices and your country are deleted from the list, not set aside.</span></div></div></div>`) +
      section('How SwipeThisCard treats your data', `<div class="box">${kept.map((k) => pickRow({ title: k[0], line: k[1] })).join('')}</div>`) +
      note('Changed your mind?', 'Sign up again any time — it takes ten seconds, and you choose what we email you about.'),
    cta: button('/#early-access', 'Get early access') + button('/', 'Home', true),
  });
}

function sendPage(res, status, html) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'same-origin'); // not no-referrer: that makes browsers send "Origin: null" on the unsubscribe button's POST
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy',
    "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.end(html);
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(obj));
}

module.exports = {
  config, EMAIL_RE, REF_RE,
  baseUrl, sameSite, newToken, sha256, ipHash, readForm, queryParam, wantsJson,
  rpc, sendEmail, confirmationEmail, page, confirmedPage, offListPage, button,
  sendPage, sendJson, CONDITION_LINE, CHOICES,
  // For the list sender (api/_lib/sender.js): the confirmation email's look and settings.
  esc, eyebrow, C, F_SANS, F_MONO, FROM, REPLY_TO, LIVE_BASE, PREVIEW_HOST,
};
