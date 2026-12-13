// Tests for IndexNow (api/indexnow.js, api/_lib/indexnow.js, D-242).
// Node's own test runner, no network: the IndexNow endpoint is a fake fetch.
//   node --test test/*.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const indexnow = require('../api/_lib/indexnow');
const site = require('../api/_lib/site-pages.json');
const handler = require('../api/indexnow');

const SECRET = 'cron-secret-for-tests-0123456789';

let calls, status;
function installFetch() {
  calls = [];
  status = 200;
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: status < 300, status };
  };
}

function fakeRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b || ''; },
    json() { return JSON.parse(this.body); },
  };
}

test('the served key file holds the same key the code sends', () => {
  const served = fs.readFileSync(path.join(ROOT, 'indexnow-key.txt'), 'utf8').trim();
  assert.equal(served, indexnow.KEY);
  assert.match(indexnow.KEY, /^[a-zA-Z0-9-]{8,128}$/);
});

test('every page in the one list is an address on this site', () => {
  for (const u of indexnow.allUrls()) assert.ok(u.startsWith('https://www.swipethiscard.com/'), u);
  assert.equal(indexnow.allUrls().length, site.pages.length);
});

test('changedUrls picks pages dated within the window, never future ones', () => {
  const latest = site.pages.map((p) => p.lastmod).sort().pop();
  const day = (iso, plus) => new Date(Date.parse(`${iso}T12:00:00Z`) + plus * 86400000);
  const onDay = indexnow.changedUrls(day(latest, 0));
  assert.ok(onDay.length >= 1);
  assert.deepEqual(indexnow.changedUrls(day(latest, indexnow.WINDOW_DAYS - 1)), onDay);
  assert.deepEqual(indexnow.changedUrls(day(latest, indexnow.WINDOW_DAYS)), []);
  assert.deepEqual(indexnow.changedUrls(day(latest, -1)).filter((u) => onDay.includes(u)), []);
});

test('submit sends host, key, key location and the addresses; nothing for an empty list', async () => {
  installFetch();
  assert.deepEqual(await indexnow.submit([]), { sent: 0, status: null, ok: true });
  assert.equal(calls.length, 0);
  const out = await indexnow.submit(['https://www.swipethiscard.com/faq', 'https://www.swipethiscard.com/faq', 'https://example.com/x']);
  assert.deepEqual(out, { sent: 1, status: 200, ok: true });
  assert.equal(calls[0].url, 'https://api.indexnow.org/indexnow');
  assert.deepEqual(calls[0].body, {
    host: 'www.swipethiscard.com', key: indexnow.KEY,
    keyLocation: 'https://www.swipethiscard.com/indexnow-key.txt',
    urlList: ['https://www.swipethiscard.com/faq'],
  });
  status = 202;
  assert.equal((await indexnow.submit(['https://www.swipethiscard.com/'])).ok, true);
  status = 403;
  assert.equal((await indexnow.submit(['https://www.swipethiscard.com/'])).ok, false);
});

test('the daily job refuses anything but the signed cron call', async () => {
  installFetch();
  process.env.CRON_SECRET = SECRET;
  for (const req of [
    { method: 'GET', headers: {} },
    { method: 'GET', headers: { authorization: 'Bearer wrong' } },
    { method: 'POST', headers: { authorization: `Bearer ${SECRET}` } },
  ]) {
    const res = fakeRes();
    await handler(req, res);
    assert.equal(res.statusCode, 401);
  }
  process.env.CRON_SECRET = 'short';
  const res = fakeRes();
  await handler({ method: 'GET', headers: { authorization: 'Bearer short' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('the daily job sends only in production, and a refusal does not fail it', async () => {
  installFetch();
  process.env.CRON_SECRET = SECRET;
  const req = { method: 'GET', headers: { authorization: `Bearer ${SECRET}` } };
  process.env.VERCEL_ENV = 'preview';
  let res = fakeRes();
  await handler(req, res);
  assert.equal(res.json().skipped, 'not production');
  assert.equal(calls.length, 0);

  process.env.VERCEL_ENV = 'production';
  status = 429;
  const errors = [];
  const orig = console.error;
  console.error = (m) => errors.push(m);
  res = fakeRes();
  try { await handler(req, res); } finally { console.error = orig; }
  assert.equal(res.statusCode, 200);
  const out = res.json();
  if (out.sent) {
    assert.equal(out.ok, false);
    assert.match(errors[0], /HTTP 429/);
  } else {
    assert.equal(calls.length, 0); // no page dated recently: nothing sent
  }
  delete process.env.VERCEL_ENV;
});
