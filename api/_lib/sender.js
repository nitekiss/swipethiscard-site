// The list sender's email (app roadmap item 16): a beta wave or the launch,
// to confirmed people who chose it. The same look as the confirmation email
// (api/_lib/early-access.js) — tables and inline styles, readable with pictures
// blocked, one picture (the logo, the same file for everyone, so it cannot
// tell us who opened it), no open or click tracking — and the same footer:
// Tessvane LLC's mailbox address, a one-tap unsubscribe, the Privacy Policy.
'use strict';

const ea = require('./early-access');

const { esc, eyebrow, C, F_SANS, CONDITION_LINE } = ea;

// Why this person is getting it, in the form's own words.
const BECAUSE = {
  beta: 'beta invitations',
  launch: 'an email when the app launches',
};

// A campaign file (api/_campaigns/<slug>.js) supplies the words; checkCampaign
// says what is missing or wrong, so a bad file fails the tests, not a send.
function checkCampaign(k) {
  const problems = [];
  if (!/^[a-z0-9-]{1,40}$/.test(k.slug || '')) problems.push('slug');
  if (!(k.audience in BECAUSE)) problems.push('audience');
  if (typeof k.live !== 'boolean') problems.push('live (true or false)');
  for (const f of ['subject', 'preheader', 'eyebrow', 'title', 'lead']) {
    if (typeof k[f] !== 'string' || !k[f].trim()) problems.push(f);
  }
  if (!Array.isArray(k.paragraphs)) problems.push('paragraphs');
  if (k.button && !(k.button.label && /^https:\/\//.test(k.button.url || ''))) problems.push('button');
  const all = [k.subject, k.preheader, k.eyebrow, k.title, k.lead, ...(k.paragraphs || []), k.button && k.button.label].join(' ');
  // D-238: any timing claim sits beside the condition line.
  if (/days to pay|time to pay|interest/i.test(all) && !k.conditionLine) problems.push('conditionLine (timing claim)');
  return problems;
}

const lines = (s) => esc(s).replace(/\n/g, '<br>');
const plain = (s) => String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/—/g, '-');

function campaignEmail(k, { to, unsubUrl, base, test }) {
  const problems = checkCampaign(k);
  if (problems.length) throw new Error(`campaign ${k.slug}: ${problems.join(', ')}`);
  if (!ea.config.postalAddress) throw new Error('postal address unset');

  const privacy = `${ea.LIVE_BASE}/privacy`;
  // Always the live site's copy: a preview sits behind Vercel's sign-in, so a
  // mail app could not load the picture from it (a broken "?" in the test copy).
  const logo = `${ea.LIVE_BASE}/brand/email-symbol.png`;
  const because = `You're getting this because you asked for ${BECAUSE[k.audience]} at swipethiscard.com.`;
  const subject = test ? `[Test] ${k.subject}` : k.subject;

  const text = [
    ...(test ? ['TEST COPY - sent to this address only, not to the list.', ''] : []),
    plain(k.title).toUpperCase().replace(/\n/g, ' '),
    '',
    plain(k.lead),
    ...(k.button ? ['', `${plain(k.button.label)}: ${k.button.url}`] : []),
    ...k.paragraphs.flatMap((p) => ['', plain(p)]),
    ...(k.conditionLine ? ['', CONDITION_LINE] : []),
    '',
    plain(because),
    '',
    '--',
    'No bank logins. No card numbers. No tracking.',
    `SwipeThisCard, made by Tessvane LLC, ${ea.config.postalAddress}`,
    `Unsubscribe: ${unsubUrl}`,
    `Privacy Policy: ${privacy}`,
    ea.LIVE_BASE.replace('https://www.', ''),
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.paper2};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(k.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper2}"><tr><td align="center" style="padding:20px 12px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid ${C.line};border-radius:16px;border-collapse:separate;overflow:hidden">
${test ? `
<tr><td style="background:${C.amber};padding:9px 24px;border-radius:16px 16px 0 0;font-family:${F_SANS};font-size:12.5px;font-weight:600;color:${C.ink}">&#9888;&#xFE0E; Test copy &mdash; sent to this address only, not to the list.</td></tr>` : ''}
<tr><td style="background:${C.ink};padding:24px 24px 28px;${test ? '' : 'border-radius:16px 16px 0 0'}">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding-right:9px"><img src="${esc(logo)}" width="26" height="20" alt="" style="display:block;width:26px;height:20px;border:0"></td>
<td valign="middle" style="font-family:${F_SANS};font-size:16px;font-weight:700;letter-spacing:-.03em;color:#ffffff">SwipeThisCard</td>
</tr></table>
<div style="height:26px;line-height:26px;font-size:0">&nbsp;</div>
${eyebrow(esc(k.eyebrow), C.sky)}
<h1 style="margin:10px 0 0;font-family:${F_SANS};font-size:30px;line-height:1.08;font-weight:600;letter-spacing:-.04em;color:#ffffff">${lines(k.title)}</h1>
<p style="margin:10px 0 0;font-family:${F_SANS};font-size:15px;line-height:1.55;color:${C.onInkDim}">${lines(k.lead)}</p>${k.button ? `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px"><tr><td style="background:${C.amber};border-radius:10px">
<a href="${esc(k.button.url)}" style="display:inline-block;padding:13px 22px;font-family:${F_SANS};font-size:15.5px;font-weight:600;letter-spacing:-.01em;color:${C.ink};text-decoration:none;border-radius:10px">${esc(k.button.label)} &rarr;</a>
</td></tr></table>` : ''}
</td></tr>
${k.paragraphs.map((p, i) => `
<tr><td style="padding:${i ? 10 : 22}px 24px 0"><p style="margin:0;font-family:${F_SANS};font-size:14.5px;line-height:1.6;color:${C.text2}">${lines(p)}</p></td></tr>`).join('')}${k.conditionLine ? `
<tr><td style="padding:12px 24px 0">
<p data-copy="condition-line" style="margin:0;border-left:2px solid ${C.amber};padding:2px 0 2px 11px;font-family:${F_SANS};font-size:12px;line-height:1.5;color:${C.text2}">${esc(CONDITION_LINE)}</p>
</td></tr>` : ''}

<tr><td style="padding:18px 24px 24px"><p style="margin:0;font-family:${F_SANS};font-size:12.5px;line-height:1.5;color:${C.ash}">${esc(because)}</p></td></tr>

<tr><td style="background:${C.ink};padding:18px 24px 20px;border-radius:0 0 16px 16px;font-family:${F_SANS};font-size:12px;line-height:1.65;color:${C.onInkDim}">
${eyebrow('No bank logins &middot; no card numbers &middot; no tracking', C.sky)}
<p style="margin:8px 0 0">SwipeThisCard, made by Tessvane LLC<br><span style="color:${C.onInk}">${esc(ea.config.postalAddress)}</span></p>
<p style="margin:8px 0 0"><a href="${esc(unsubUrl)}" style="color:${C.sky}">Unsubscribe</a> &middot; <a href="${privacy}" style="color:${C.sky}">Privacy Policy</a> &middot; <a href="${ea.LIVE_BASE}" style="color:${C.sky}">swipethiscard.com</a></p>
</td></tr>

</table>
</td></tr></table>
</body>
</html>`;

  return {
    from: ea.FROM,
    to: [to],
    reply_to: ea.REPLY_TO,
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${unsubUrl}>, <mailto:${ea.REPLY_TO}?subject=Unsubscribe>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

module.exports = { campaignEmail, checkCampaign, BECAUSE };
