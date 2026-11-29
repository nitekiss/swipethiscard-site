// Tests for the early-access functions. Node's own test runner, no
// dependencies, no network: Supabase and Resend are replaced by a fake fetch.
//   node --test test/*.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
process.env.RESEND_API_KEY = 're_test';

const ea = require('../api/_lib/early-access');
const signup = require('../api/early-access');
const confirm = require('../api/confirm');
const unsubscribe = require('../api/unsubscribe');

// ---------------------------------------------------------------- harness

let calls;
let rpcAnswer;
let resendOk;
function installFetch() {
  calls = [];
  rpcAnswer = {};
  resendOk = true;
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body });
    if (String(url).includes('/rest/v1/rpc/')) {
      const fn = String(url).split('/').pop();
      const a = fn in rpcAnswer ? rpcAnswer[fn] : null;
      if (a instanceof Error) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => a };
    }
    if (String(url).startsWith('https://api.resend.com/')) {
      return { ok: resendOk, status: resendOk ? 200 : 422, json: async () => ({}) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
}

function req({ method = 'POST', url = '/api/early-access', body = '', headers = {} } = {}) {
  const r = Readable.from([Buffer.from(body)]);
  r.method = method;
  r.url = url;
  r.headers = { host: 'www.swipethiscard.com', 'x-real-ip': '203.0.113.9', ...headers };
  return r;
}

function res() {
  const h = {};
  return {
    statusCode: 200, headers: h, body: '',
    setHeader(k, v) { h[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; this.ended = true; },
  };
}

const JSON_H = { accept: 'application/json', origin: 'https://www.swipethiscard.com' };
const good = 'email=jane%40example.com&beta=yes&launch=yes&country=US&ref=ig-bio&website=';
const rpcCalls = (fn) => calls.filter((c) => c.url.endsWith(`/rpc/${fn}`));
const sends = () => calls.filter((c) => c.url.startsWith('https://api.resend.com/'));

async function post(body, headers = JSON_H) {
  const r = res();
  await signup(req({ body, headers }), r);
  return r;
}

test.beforeEach(() => {
  installFetch();
  ea.config.postalAddress = '123 Example St PMB 1, Raleigh, NC 27601';
});

// ---------------------------------------------------------------- signup

test('a good signup reserves a slot and sends one confirmation email', async () => {
  rpcAnswer.ea_signup = 'send';
  const r = await post(good);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(JSON.parse(r.body), { result: 'sent' });

  const [call] = rpcCalls('ea_signup');
  assert.equal(call.body.p_email, 'jane@example.com');
  assert.equal(call.body.p_beta, true);
  assert.equal(call.body.p_launch, true);
  assert.equal(call.body.p_country, 'US');
  assert.equal(call.body.p_ref, 'ig-bio');
  assert.match(call.body.p_confirm_hash, /^[0-9a-f]{64}$/);
  assert.match(call.body.p_unsub_hash, /^[0-9a-f]{64}$/);
  assert.match(call.body.p_ip_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(call.body).includes('203.0.113.9'), 'raw IP never leaves');
  assert.equal(call.headers.apikey, 'sb_secret_test');

  const [mail] = sends();
  assert.deepEqual(mail.body.to, ['jane@example.com']);
  assert.equal(mail.body.from, 'SwipeThisCard <hello@mail.swipethiscard.com>');
  assert.equal(mail.body.reply_to, 'hello@swipethiscard.com');
  assert.equal(mail.body.subject, 'Confirm your SwipeThisCard early access');
  assert.match(mail.body.text, /- Beta invitations: .+\n- The launch: /);
  // The one picture: the logo, from the same site as the links, the same file for everyone.
  assert.ok(mail.body.html.includes('<img src="https://www.swipethiscard.com/brand/email-symbol.png"'));
  assert.equal((mail.body.html.match(/<img /g) || []).length, 1);
  assert.ok(mail.body.html.includes(ea.CONDITION_LINE.replace(/'/g, '&#39;')));
  assert.ok(mail.body.text.includes(ea.CONDITION_LINE));
  assert.match(mail.body.text, /2\. Beta invitations, in waves/);
  assert.match(mail.body.text, /3\. Launch day/);
  assert.ok(mail.body.text.includes('123 Example St PMB 1'));
  assert.ok(mail.body.html.includes('123 Example St PMB 1'));
  assert.equal(mail.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');

  // The tokens in the links hash to what was stored.
  const confirmTok = mail.body.text.match(/\/api\/confirm\?t=([A-Za-z0-9_-]{43})/)[1];
  const unsubTok = mail.body.text.match(/\/api\/unsubscribe\?t=([A-Za-z0-9_-]{43})/)[1];
  assert.equal(ea.sha256(confirmTok), call.body.p_confirm_hash);
  assert.equal(ea.sha256(unsubTok), call.body.p_unsub_hash);
  assert.ok(mail.body.text.includes('https://www.swipethiscard.com/api/confirm?t='));
  assert.ok(mail.body.headers['List-Unsubscribe'].includes(`/api/unsubscribe?t=${unsubTok}`));
});

test('only the chosen email is named', async () => {
  rpcAnswer.ea_signup = 'send';
  await post('email=a%40b.co&launch=yes&country=OTHER');
  const [mail] = sends();
  assert.ok(!mail.body.text.includes('Beta invitations'));
  assert.ok(mail.body.text.includes('- The launch'));
  assert.ok(!mail.body.html.includes('Beta invitations'), 'no beta step either');
  assert.match(mail.body.text, /2\. Launch day/);
  assert.equal(rpcCalls('ea_signup')[0].body.p_ref, null);
});

test('"skip" says the same thing as "send" and sends nothing', async () => {
  rpcAnswer.ea_signup = 'skip';
  const r = await post(good);
  assert.deepEqual(JSON.parse(r.body), { result: 'sent' });
  assert.equal(sends().length, 0);
});

test('"limited" is the retry message', async () => {
  rpcAnswer.ea_signup = 'limited';
  const r = await post(good);
  assert.equal(r.statusCode, 429);
  assert.deepEqual(JSON.parse(r.body), { result: 'failed' });
  assert.equal(sends().length, 0);
});

test('the honeypot answers "sent" and touches nothing', async () => {
  const r = await post(good.replace('website=', 'website=http%3A%2F%2Fspam.example'));
  assert.deepEqual(JSON.parse(r.body), { result: 'sent' });
  assert.equal(calls.length, 0);
});

test('no postal address: refused before the list or the mail is touched', async () => {
  ea.config.postalAddress = null;
  const r = await post(good);
  assert.equal(r.statusCode, 503);
  assert.deepEqual(JSON.parse(r.body), { result: 'failed' });
  assert.equal(calls.length, 0);
});

test('bad input is caught before anything is sent', async () => {
  for (const [body, kind] of [
    ['email=jane%40gmial&beta=yes&country=US', 'bad_email'],
    ['email=&beta=yes&country=US', 'bad_email'],
    [`email=${'a'.repeat(250)}%40b.co&beta=yes&country=US`, 'bad_email'],
    ['email=jane%40example.com&country=US', 'bad_choice'],
    ['email=jane%40example.com&beta=yes', 'bad_choice'],
    ['email=jane%40example.com&beta=yes&country=CA', 'bad_choice'],
  ]) {
    const r = await post(body);
    assert.equal(r.statusCode, 400, body);
    assert.deepEqual(JSON.parse(r.body), { result: kind }, body);
  }
  assert.equal(calls.length, 0);
});

test('a bad ?ref= tag is dropped, not refused', async () => {
  rpcAnswer.ea_signup = 'send';
  await post('email=a%40b.co&beta=yes&country=US&ref=%3Cscript%3E');
  assert.equal(rpcCalls('ea_signup')[0].body.p_ref, null);
});

test('a failed email frees the slot and asks to retry', async () => {
  rpcAnswer.ea_signup = 'send';
  rpcAnswer.ea_send_failed = null;
  resendOk = false;
  const r = await post(good);
  assert.equal(r.statusCode, 502);
  assert.deepEqual(JSON.parse(r.body), { result: 'failed' });
  const [freed] = rpcCalls('ea_send_failed');
  assert.equal(freed.body.p_confirm_hash, rpcCalls('ea_signup')[0].body.p_confirm_hash);
});

test('a database failure asks to retry', async () => {
  rpcAnswer.ea_signup = new Error('down');
  const r = await post(good);
  assert.equal(r.statusCode, 502);
  assert.equal(sends().length, 0);
});

test('a form posted from another website is refused', async () => {
  rpcAnswer.ea_signup = 'send';
  const r = await post(good, { accept: 'application/json', origin: 'https://evil.example' });
  assert.equal(r.statusCode, 403);
  assert.equal(calls.length, 0);
});

test('without the script the form answers with a page', async () => {
  rpcAnswer.ea_signup = 'send';
  const r = await post(good, { origin: 'https://www.swipethiscard.com' });
  assert.equal(r.statusCode, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.ok(r.body.includes('Almost done'));
  assert.ok(r.body.includes('name="robots" content="noindex"'));
  assert.ok(!/<script/i.test(r.body));
});

test('GET on the signup address goes back to the form', async () => {
  const r = res();
  await signup(req({ method: 'GET' }), r);
  assert.equal(r.statusCode, 303);
  assert.equal(r.headers.location, '/#early-access');
});

test("a preview's emails link back to the preview; strange hosts get the live site", async () => {
  rpcAnswer.ea_signup = 'send';
  const preview = 'swipethiscard-site-abc123-uss-mrp.vercel.app';
  let r = res();
  await signup(req({ body: good, headers: { ...JSON_H, origin: `https://${preview}`, host: preview } }), r);
  assert.ok(sends()[0].body.text.includes(`https://${preview}/api/confirm?t=`));
  installFetch();
  rpcAnswer.ea_signup = 'send';
  r = res();
  await signup(req({ body: good, headers: { ...JSON_H, host: 'evil.example' } }), r);
  assert.ok(sends()[0].body.text.includes('https://www.swipethiscard.com/api/confirm?t='));
});

// ---------------------------------------------------------------- confirm

const TOKEN = ea.newToken();

test('confirm: a good link confirms and shows what was chosen', async () => {
  rpcAnswer.ea_confirm = { beta: false, launch: true };
  const r = res();
  await confirm(req({ method: 'GET', url: `/api/confirm?t=${TOKEN}` }), r);
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.includes('You’re on<br>the list.'));
  assert.ok(r.body.includes('Email confirmed'));
  assert.ok(r.body.includes('You’ll hear from us about'));
  assert.ok(r.body.includes('<b>The launch</b>'));
  assert.ok(!r.body.includes('Beta invitations'));
  assert.ok(!r.body.includes('Beta waves'));
  assert.ok(r.body.includes(ea.CONDITION_LINE.replace(/'/g, '&#39;')));
  assert.equal(rpcCalls('ea_confirm')[0].body.p_confirm_hash, ea.sha256(TOKEN));
});

test('confirm: a bare "true" still confirms, without the choices box', async () => {
  rpcAnswer.ea_confirm = true;
  const r = res();
  await confirm(req({ method: 'GET', url: `/api/confirm?t=${TOKEN}` }), r);
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.includes('You’re on<br>the list.'));
  assert.ok(!r.body.includes('You’ll hear from us about'));
});

test('confirm: a used or old link gets the "no longer works" page', async () => {
  rpcAnswer.ea_confirm = null;
  const r = res();
  await confirm(req({ method: 'GET', url: `/api/confirm?t=${TOKEN}` }), r);
  assert.equal(r.statusCode, 410);
  assert.ok(r.body.includes('This link no longer works'));
});

test('confirm: a mangled link never reaches the database', async () => {
  const r = res();
  await confirm(req({ method: 'GET', url: '/api/confirm?t=abc' }), r);
  assert.equal(r.statusCode, 400);
  assert.equal(calls.length, 0);
});

test('confirm: HEAD (link checkers) never confirms', async () => {
  const r = res();
  await confirm(req({ method: 'HEAD', url: `/api/confirm?t=${TOKEN}` }), r);
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------- unsubscribe

test('unsubscribe: opening the link only shows the button', async () => {
  const r = res();
  await unsubscribe(req({ method: 'GET', url: `/api/unsubscribe?t=${TOKEN}` }), r);
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.includes(`action="/api/unsubscribe?t=${TOKEN}"`));
  assert.ok(r.body.includes('Unsubscribe me'));
  assert.equal(calls.length, 0);
});

test('unsubscribe: the button deletes', async () => {
  rpcAnswer.ea_unsubscribe = true;
  const r = res();
  await unsubscribe(req({ method: 'POST', url: `/api/unsubscribe?t=${TOKEN}`, headers: { origin: 'https://www.swipethiscard.com' } }), r);
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.includes('You’re off<br>the list.'));
  assert.ok(r.body.includes('What we kept'));
  assert.equal(rpcCalls('ea_unsubscribe')[0].body.p_unsub_hash, ea.sha256(TOKEN));
});

test("unsubscribe: a mail app's one-click POST (no Origin) deletes", async () => {
  rpcAnswer.ea_unsubscribe = true;
  const r = res();
  await unsubscribe(req({ method: 'POST', url: `/api/unsubscribe?t=${TOKEN}`, body: 'List-Unsubscribe=One-Click' }), r);
  assert.equal(r.statusCode, 200);
  assert.equal(rpcCalls('ea_unsubscribe').length, 1);
});

test('unsubscribe: another website cannot post it', async () => {
  const r = res();
  await unsubscribe(req({ method: 'POST', url: `/api/unsubscribe?t=${TOKEN}`, headers: { origin: 'https://evil.example' } }), r);
  assert.equal(r.statusCode, 403);
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------- copy rules (D-238)
// check-copy.py reads the HTML files only; these hold the email and the
// pages, which are built in code, to the same rules.

const fs = require('node:fs');
const path = require('node:path');

function everything() {
  const mail = ea.confirmationEmail({ to: 'a@b.co', beta: true, launch: true,
    confirmUrl: 'https://www.swipethiscard.com/api/confirm?t=x', unsubUrl: 'https://www.swipethiscard.com/api/unsubscribe?t=y' });
  return [mail.text, mail.html, ea.confirmedPage({ beta: true, launch: true }), ea.confirmedPage(null), ea.offListPage(),
    ea.page({ icon: 'attn', status: 'Try again', title: 'That didn’t go through', body: 'x' })];
}

test('copy: the condition line is the one in copy/condition-line.txt', () => {
  const file = fs.readFileSync(path.join(__dirname, '..', 'copy', 'condition-line.txt'), 'utf8').trim();
  assert.equal(ea.CONDITION_LINE, file);
});

test('copy: no banned words in the email or the pages', () => {
  for (const s of everything()) {
    const low = s.toLowerCase();
    for (const w of ['free loan', 'free money', 'guaranteed', 'float engine', 'calculator', 'what is float', 'interest-free']) {
      assert.ok(!low.includes(w), `"${w}" found`);
    }
  }
});

test('copy: the pages load nothing from another host', () => {
  for (const s of everything().slice(2)) {
    assert.ok(!/<script/i.test(s));
    assert.ok(!/(src|href)="(https?:)?\/\//i.test(s), 'every page link and file is our own');
  }
});
