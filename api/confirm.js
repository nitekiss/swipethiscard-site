// GET /api/confirm?t=… — the link in the confirmation email.
// A link works once, for 7 days. Confirming again after it worked shows the
// "no longer works" page, which says what to do and reveals nothing else.
'use strict';

const ea = require('../lib/early-access');

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const EXPIRED = {
  icon: 'attn',
  status: 'Link used or expired',
  title: 'This link no longer works',
  body: 'It may have been used already, or it’s more than 7 days old. If you haven’t confirmed yet, sign up again and we’ll send a new link.',
  extra: ea.button('/#early-access', 'Go to the form'),
};
const FAILED = {
  icon: 'attn',
  status: 'Try again',
  title: 'That didn’t go through',
  body: 'Please try the link again in a moment.',
};

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    return res.end();
  }
  const token = ea.queryParam(req, 't');
  if (!TOKEN_RE.test(token)) return ea.sendPage(res, 400, ea.page(EXPIRED));
  // HEAD is what link checkers send; it never confirms.
  if (req.method === 'HEAD') return ea.sendPage(res, 200, '');

  try {
    // The database answers with the choices ({beta, launch}) on success and
    // null when the link is unknown, used or old.
    const r = await ea.rpc('ea_confirm', { p_confirm_hash: ea.sha256(token) });
    if (!r) return ea.sendPage(res, 410, ea.page(EXPIRED));
    return ea.sendPage(res, 200, ea.confirmedPage(typeof r === 'object' ? r : null));
  } catch (err) {
    console.error('confirm: failed:', err.message);
    return ea.sendPage(res, 502, ea.page(FAILED));
  }
};
