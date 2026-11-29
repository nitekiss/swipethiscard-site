// Tests for the list sender (api/send-wave.js, api/_lib/sender.js, api/_campaigns/).
// Node's own test runner, no network: Supabase and Resend are a fake fetch.
//   node --test test/*.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
process.env.RESEND_API_KEY = 're_test';

const ea = require('../api/_lib/early-access');
const { campaignEmail, checkCampaign } = require('../api/_lib/sender');
const campaigns = require('../api/_campaigns');
const sendWave = require('../api/send-wave');

const SECRET = 'cron-secret-for-tests-0123456789';
const ADDRESS = '123 Example St PMB 1, Raleigh, NC 27601';

let calls, claimAnswer, resendStatus;
function installFetch() {
  calls = [];
  claimAnswer = null;
  resendStatus = () => 200;
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body });
    if (String(url).endsWith('/rpc/ea_send_claim')) {
      return { ok: true, status: 200, json: async () => claimAnswer };
    }
    if (String(url).endsWith('/rpc/ea_send_result')) return { ok: true, status: 200, json: async () => null };
    if (String(url) === 'https://api.resend.com/emails') {
      const s = resendStatus(body);
      return { ok: s === 200, status: s, json: async () => ({}) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };
}

function req({ method = 'GET', headers = {}, host = 'www.swipethiscard.com' } = {}) {
  const r = Readable.from([Buffer.from('')]);
  r.method = method;
  r.url = '/api/send-wave';
  r.headers = { host, ...headers };
  return r;
}
function res() {
  const h = {};
  return {
    statusCode: 200, headers: h, body: '',
    setHeader(k, v) { h[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; },
  };
}
async function call(opts) {
  const r = res();
  await sendWave(req(opts), r);
  return r;
}
const cronCall = () => call({ headers: { authorization: `Bearer ${SECRET}` } });
const rpc = (fn) => calls.filter((c) => c.url.endsWith(`/rpc/${fn}`));
const sends = () => calls.filter((c) => c.url === 'https://api.resend.com/emails');

test.beforeEach(() => {
  installFetch();
  ea.config.postalAddress = ADDRESS;
  process.env.CRON_SECRET = SECRET;
  delete process.env.VERCEL_ENV;
});

// ---------------------------------------------------------------- who may run it

test('production refuses any caller without the cron secret, and touches nothing', async () => {
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: `Bearer ${SECRET}x` }]) {
    const r = await call({ headers });
    assert.equal(r.statusCode, 401);
  }
  const post = await call({ method: 'POST', headers: { origin: 'https://www.swipethiscard.com' } });
  assert.equal(post.statusCode, 401, 'the preview button does not exist on production');
  assert.equal(calls.length, 0);
});

test('with no CRON_SECRET set, production never sends — not even to a blank bearer', async () => {
  process.env.CRON_SECRET = '';
  assert.equal((await call({ headers: { authorization: 'Bearer ' } })).statusCode, 401);
  delete process.env.CRON_SECRET;
  assert.equal((await call({ headers: { authorization: 'Bearer undefined' } })).statusCode, 401);
  assert.equal(calls.length, 0);
});

test('a preview shows a button (GET never sends); the button posts from the same site', async () => {
  process.env.VERCEL_ENV = 'preview';
  const host = 'swipethiscard-site-git-sender-16-uss-mrp.vercel.app';
  const page = await call({ host });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Run the sender now/);
  assert.equal(calls.length, 0);

  const other = await call({ method: 'POST', host, headers: { origin: 'https://evil.example' } });
  assert.equal(other.statusCode, 401);
  const noOrigin = await call({ method: 'POST', host });
  assert.equal(noOrigin.statusCode, 401);
  assert.equal(calls.length, 0);

  const ran = await call({ method: 'POST', host, headers: { origin: `https://${host}` } });
  assert.equal(ran.statusCode, 200);
  assert.match(ran.body, /Nothing armed/);
  assert.equal(rpc('ea_send_claim').length, 1);
});

// ---------------------------------------------------------------- what it sends

test('nothing armed: nothing sent', async () => {
  const r = await cronCall();
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.parse(r.body).result, 'nothing armed');
  assert.equal(sends().length, 0);
});

test('the database is told which emails this deploy carries, and which are test-only', async () => {
  await cronCall();
  const [c] = rpc('ea_send_claim');
  assert.deepEqual(c.body.p_known['sender-test'], { audience: 'beta', live: false });
  assert.equal(c.body.p_unsub_hashes.length, 90);
  assert.ok(c.body.p_unsub_hashes.every((h) => /^[0-9a-f]{64}$/.test(h)));
  assert.equal(new Set(c.body.p_unsub_hashes).size, 90);
});

test('a live batch: one email each, with that person\'s own new unsubscribe link', async () => {
  claimAnswer = { slug: 'sender-test', mode: 'live', recipients: [{ to: 'ann@example.com', i: 1 }, { to: 'bo@example.com', i: 2 }] };
  const r = await cronCall();
  assert.equal(r.statusCode, 200);
  assert.deepEqual(JSON.parse(r.body), { slug: 'sender-test', result: 'batch sent', sent: 2, failed: 0, released: 0 });

  const hashes = rpc('ea_send_claim')[0].body.p_unsub_hashes;
  const mails = sends();
  assert.deepEqual(mails.map((m) => m.body.to), [['ann@example.com'], ['bo@example.com']]);
  mails.forEach((m, n) => {
    const tok = m.body.text.match(/\/api\/unsubscribe\?t=([A-Za-z0-9_-]{43})/)[1];
    assert.equal(ea.sha256(tok), hashes[n], 'the link deletes this person and nobody else');
    assert.ok(m.body.headers['List-Unsubscribe'].includes(`https://www.swipethiscard.com/api/unsubscribe?t=${tok}`));
    assert.equal(m.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.equal(m.headers['Idempotency-Key'], `sender-test-${hashes[n].slice(0, 40)}`);
    assert.ok(!m.body.subject.startsWith('[Test]'));
  });
  const results = rpc('ea_send_result');
  assert.deepEqual(results.map((c) => [c.body.p_unsub_hash, c.body.p_ok]), [[hashes[0], true], [hashes[1], true]]);
});

test('a failed email is released for the next batch, the rest still go', async () => {
  claimAnswer = { slug: 'sender-test', mode: 'live', recipients: [{ to: 'ann@example.com', i: 1 }, { to: 'bo@example.com', i: 2 }] };
  resendStatus = (b) => (b.to[0] === 'ann@example.com' ? 422 : 200);
  const out = JSON.parse((await cronCall()).body);
  assert.equal(out.sent, 1);
  assert.equal(out.failed, 1);
  assert.deepEqual(rpc('ea_send_result').map((c) => c.body.p_ok), [false, true]);
});

test('too many requests: waits and tries once more', async () => {
  claimAnswer = { slug: 'sender-test', mode: 'live', recipients: [{ to: 'ann@example.com', i: 1 }] };
  let n = 0;
  resendStatus = () => (++n === 1 ? 429 : 200);
  const out = JSON.parse((await cronCall()).body);
  assert.equal(out.sent, 1);
  assert.equal(sends().length, 2);
});

test('a test copy: marked as a test, goes to the test address, its unsubscribe link matches nobody', async () => {
  claimAnswer = { slug: 'sender-test', mode: 'test', recipients: [{ to: 'hello@swipethiscard.com', i: 0 }] };
  const out = JSON.parse((await cronCall()).body);
  assert.equal(out.result, 'test copy');
  const [m] = sends();
  assert.deepEqual(m.body.to, ['hello@swipethiscard.com']);
  assert.match(m.body.subject, /^\[Test\] /);
  assert.match(m.body.html, /Test copy &mdash; sent to this address only/);
  assert.match(m.body.text, /^TEST COPY/);
  const tok = m.body.text.match(/\/api\/unsubscribe\?t=([A-Za-z0-9_-]{43})/)[1];
  assert.ok(!rpc('ea_send_claim')[0].body.p_unsub_hashes.includes(ea.sha256(tok)));
  assert.equal(rpc('ea_send_result').length, 0, 'a test copy records nothing');
});

test('no postal address: refuses before claiming anyone', async () => {
  ea.config.postalAddress = '';
  const r = await cronCall();
  assert.equal(r.statusCode, 502);
  assert.equal(calls.length, 0);
});

test('a preview\'s unsubscribe link points at the preview; the logo always at the live site', async () => {
  process.env.VERCEL_ENV = 'preview';
  const host = 'swipethiscard-site-git-sender-16-uss-mrp.vercel.app';
  claimAnswer = { slug: 'sender-test', mode: 'test', recipients: [{ to: 'hello@swipethiscard.com', i: 0 }] };
  await call({ method: 'POST', host, headers: { origin: `https://${host}` } });
  const [m] = sends();
  assert.ok(m.body.text.includes(`https://${host}/api/unsubscribe?t=`));
  assert.ok(m.body.html.includes('<img src="https://www.swipethiscard.com/brand/email-symbol.png"'));
  assert.ok(!m.body.html.includes(`https://${host}/brand/`));
});

// ---------------------------------------------------------------- the email itself

test('every email: the mailbox address, unsubscribe, privacy, one picture, no tracking', () => {
  for (const k of Object.values(campaigns)) {
    const m = campaignEmail(k, { to: 'ann@example.com', unsubUrl: 'https://www.swipethiscard.com/api/unsubscribe?t=x', base: 'https://www.swipethiscard.com' });
    for (const body of [m.text, m.html]) {
      assert.ok(body.includes(ADDRESS), `${k.slug}: mailbox address`);
      assert.ok(body.includes('Tessvane LLC'));
      assert.ok(body.includes('/api/unsubscribe?t=x'));
      assert.ok(body.includes('https://www.swipethiscard.com/privacy'));
      assert.match(body, /because you asked for/);
    }
    assert.equal((m.html.match(/<img /g) || []).length, 1, `${k.slug}: one picture`);
    assert.ok(!/<script|utm_|[?&]ref=|track|pixel/i.test(m.html.replace(/no tracking/gi, '')), `${k.slug}: no tracking`);
    assert.equal(m.from, 'SwipeThisCard <hello@mail.swipethiscard.com>');
    assert.equal(m.reply_to, 'hello@swipethiscard.com');
  }
});

test('an email will not build without the mailbox address', () => {
  ea.config.postalAddress = '';
  assert.throws(() => campaignEmail(campaigns['sender-test'], { to: 'a@example.com', unsubUrl: 'u', base: 'b' }), /postal address/);
});

test('every campaign file is complete, listed under its own name, and keeps the copy rules', () => {
  const files = fs.readdirSync(path.join(__dirname, '..', 'api', '_campaigns')).filter((f) => f !== 'index.js');
  assert.deepEqual(files.map((f) => f.replace(/\.js$/, '')).sort(), Object.keys(campaigns).sort(), 'every file is listed in index.js');
  for (const k of Object.values(campaigns)) {
    assert.deepEqual(checkCampaign(k), [], k.slug);
    const words = JSON.stringify(k).toLowerCase();
    for (const banned of ['free loan', 'free money', 'guaranteed', 'float engine', 'calculator']) {
      assert.ok(!words.includes(banned), `${k.slug}: "${banned}"`);
    }
    assert.ok(!/interest-free/.test(words) || k.conditionLine, `${k.slug}: interest-free needs the condition line`);
  }
  assert.equal(campaigns['sender-test'].live, false, 'the test email can never reach the list');
});

test('a timing claim without the condition line is refused', () => {
  const k = { ...campaigns['sender-test'], paragraphs: ['Get 53 days to pay.'], conditionLine: false };
  assert.deepEqual(checkCampaign(k), ['conditionLine (timing claim)']);
  const ok = { ...k, conditionLine: true };
  assert.deepEqual(checkCampaign(ok), []);
  const m = campaignEmail(ok, { to: 'a@example.com', unsubUrl: 'u', base: 'https://www.swipethiscard.com' });
  assert.ok(m.text.includes(ea.CONDITION_LINE));
});
