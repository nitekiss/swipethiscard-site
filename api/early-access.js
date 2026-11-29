// POST /api/early-access — the homepage's early-access form.
// Works as a plain HTML form (answers with a page) and, when the page's own
// script sends Accept: application/json, answers with JSON for the in-place
// reply. The reply is the same whether the address is new or already on the
// list, so the form never reveals who has signed up.
'use strict';

const ea = require('./_lib/early-access');

const SENT = {
  icon: 'mail',
  status: 'Check your inbox',
  title: 'Almost done',
  body: 'Check your inbox and tap the link to confirm. The email comes from hello@mail.swipethiscard.com. Not there in a few minutes? Look in spam or promotions.',
};
const FAILED = {
  icon: 'attn',
  status: 'Try again',
  title: 'That didn’t go through',
  body: 'Please try again in a moment.',
  extra: ea.button('/#early-access', 'Back to the form'),
};
const BAD_EMAIL = {
  icon: 'attn',
  status: 'Check this',
  title: 'Check your email address',
  body: 'That doesn’t look like an email address. Check it and try again.',
  extra: ea.button('/#early-access', 'Back to the form'),
};
const BAD_CHOICE = {
  icon: 'attn',
  status: 'Check this',
  title: 'Choose what to hear about',
  body: 'Choose at least one thing to hear about, and choose your country.',
  extra: ea.button('/#early-access', 'Back to the form'),
};

function reply(req, res, status, kind, msg) {
  if (ea.wantsJson(req)) return ea.sendJson(res, status, { result: kind });
  return ea.sendPage(res, status, ea.page(msg));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.statusCode = 303;
    res.setHeader('Location', '/#early-access');
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  if (!ea.sameSite(req)) return reply(req, res, 403, 'failed', FAILED);

  let form;
  try {
    form = await ea.readForm(req);
  } catch {
    return reply(req, res, 413, 'failed', FAILED);
  }

  // Honeypot: a field people never see. A bot that fills it gets the same
  // "check your inbox" answer as everyone, and nothing happens.
  if ((form.get('website') || '').trim() !== '') return reply(req, res, 200, 'sent', SENT);

  const email = (form.get('email') || '').trim();
  const beta = form.get('beta') === 'yes';
  const launch = form.get('launch') === 'yes';
  const country = form.get('country');
  const rawRef = (form.get('ref') || '').trim().toLowerCase();
  const ref = ea.REF_RE.test(rawRef) ? rawRef : null;

  if (!ea.EMAIL_RE.test(email) || email.length > 254) return reply(req, res, 400, 'bad_email', BAD_EMAIL);
  if (!(beta || launch) || (country !== 'US' && country !== 'OTHER')) {
    return reply(req, res, 400, 'bad_choice', BAD_CHOICE);
  }

  // No postal address, no email (CAN-SPAM): refuse before touching the list.
  if (!ea.config.postalAddress) {
    console.error('early-access: postal address not set; signup refused');
    return reply(req, res, 503, 'failed', FAILED);
  }

  const confirmToken = ea.newToken();
  const unsubToken = ea.newToken();
  const confirmHash = ea.sha256(confirmToken);

  let decision;
  try {
    decision = await ea.rpc('ea_signup', {
      p_email: email,
      p_beta: beta,
      p_launch: launch,
      p_country: country,
      p_ref: ref,
      p_ip_hash: ea.ipHash(req),
      p_confirm_hash: confirmHash,
      p_unsub_hash: ea.sha256(unsubToken),
    });
  } catch (err) {
    console.error('early-access: signup failed:', err.message);
    return reply(req, res, 502, 'failed', FAILED);
  }

  if (decision === 'limited') return reply(req, res, 429, 'failed', FAILED);
  if (decision !== 'send') return reply(req, res, 200, 'sent', SENT);

  const base = ea.baseUrl(req);
  try {
    await ea.sendEmail(ea.confirmationEmail({
      to: email,
      beta,
      launch,
      confirmUrl: `${base}/api/confirm?t=${confirmToken}`,
      unsubUrl: `${base}/api/unsubscribe?t=${unsubToken}`,
    }));
  } catch (err) {
    console.error('early-access: email failed:', err.message);
    try { await ea.rpc('ea_send_failed', { p_confirm_hash: confirmHash }); } catch { /* the 24h limit then applies */ }
    return reply(req, res, 502, 'failed', FAILED);
  }
  return reply(req, res, 200, 'sent', SENT);
};
