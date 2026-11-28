// /api/unsubscribe?t=… — the unsubscribe link in every email.
// GET shows one button; it never deletes, because mail scanners open links
// on their own. POST deletes the address: from that button, and from mail
// apps' own "Unsubscribe" (the List-Unsubscribe one-click header, RFC 8058).
'use strict';

const ea = require('../lib/early-access');

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const FAILED = {
  icon: 'attn',
  status: 'Try again',
  title: 'That didn’t go through',
  body: 'Please try again in a moment.',
};

function askPage(token) {
  return ea.page({
    icon: 'mail',
    status: 'Unsubscribe',
    title: 'Leave the list?',
    body: 'Tap the button to take your address off the list. It is deleted straight away — not paused, not hidden.',
    extra: `<form method="post" action="/api/unsubscribe?t=${token}"><button class="btn" type="submit">Unsubscribe me</button></form>${ea.button('/', 'Keep me on the list', true)}`,
  });
}

module.exports = async function handler(req, res) {
  const token = ea.queryParam(req, 't');
  const valid = TOKEN_RE.test(token); // token is then base64url only: safe inside the form's action

  if (req.method === 'GET' || req.method === 'HEAD') {
    // An unknown or used link gets the same "off the list" page: nothing to unsubscribe.
    return ea.sendPage(res, 200, req.method === 'HEAD' ? '' : valid ? askPage(token) : ea.offListPage());
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, POST');
    return res.end();
  }
  if (!valid) return ea.sendPage(res, 200, ea.offListPage());
  // Mail apps post from their own servers (no Origin); a page on another
  // website may not post here.
  if (!ea.sameSite(req)) return ea.sendPage(res, 403, ea.page(FAILED));

  try {
    await ea.rpc('ea_unsubscribe', { p_unsub_hash: ea.sha256(token) });
    return ea.sendPage(res, 200, ea.offListPage());
  } catch (err) {
    console.error('unsubscribe: failed:', err.message);
    return ea.sendPage(res, 502, ea.page(FAILED));
  }
};
