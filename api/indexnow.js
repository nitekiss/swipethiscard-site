// /api/indexnow — once a day (vercel.json), tells the IndexNow search engines
// about pages whose date in api/_lib/site-pages.json is recent. A page's date
// moves only when its words do (scripts/check-copy.py --stamp), so a quiet
// day sends nothing. Production only: Vercel's cron signs its call with
// CRON_SECRET; without it set, this never runs. A refused send is logged and
// tried again the next day while the page's date is still recent.
'use strict';

const crypto = require('node:crypto');
const indexnow = require('./_lib/indexnow');

function cronAuthorized(req) {
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 16) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(String(req.headers.authorization || ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' || !cronAuthorized(req)) return json(res, 401, { error: 'not allowed' });
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return json(res, 200, { sent: 0, skipped: 'not production' });
  const urls = indexnow.changedUrls();
  try {
    const out = await indexnow.submit(urls);
    if (!out.ok) console.error(`indexnow: refused with HTTP ${out.status} for ${out.sent} pages`);
    else if (out.sent) console.log(`indexnow: sent ${out.sent} pages, HTTP ${out.status}`);
    return json(res, 200, { ...out, urls });
  } catch (err) {
    console.error('indexnow: failed:', err.message);
    return json(res, 200, { sent: 0, ok: false, error: 'failed' });
  }
};
