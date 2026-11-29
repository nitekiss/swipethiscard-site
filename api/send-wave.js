// /api/send-wave — one run of the list sender (app roadmap item 16).
// Sends whatever is armed in Supabase (supabase/early-access-sender.sql):
// one test copy, or one daily batch of a beta wave or the launch email. It
// decides nothing itself: who, how many and when are the database's; the
// words are api/_campaigns/<slug>.js. Nothing is armed → nothing is sent.
//
// Who may run it:
//  - Production: Vercel's daily cron only (vercel.json), which signs its call
//    with CRON_SECRET. If CRON_SECRET is not set, production never sends.
//  - A preview (behind Vercel's sign-in, so only the team reaches it): the
//    "Run the sender now" button this address shows.
'use strict';

const crypto = require('node:crypto');
const ea = require('./_lib/early-access');
const { campaignEmail } = require('./_lib/sender');
const campaigns = require('./_campaigns');

const MAX_BATCH = 90;        // the database's own cap per campaign is lower (daily_cap)
const GAP_MS = 600;          // under Resend's 2 requests a second
const STOP_AFTER_MS = 45000; // the function may run 60 s; stop starting sends well before

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cronAuthorized(req) {
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 16) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(String(req.headers.authorization || ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const isPreview = () => process.env.VERCEL_ENV === 'preview';

// What the database needs to know about the emails this deploy carries.
function known() {
  return Object.fromEntries(Object.values(campaigns).map((k) => [k.slug, { audience: k.audience, live: k.live }]));
}

const RUN_PAGE = () => ea.page({
  icon: 'mail',
  status: 'Preview only',
  title: 'Run the list sender',
  body: 'Sends whatever is armed in the database: one test copy, or one daily batch. Nothing armed, nothing sent. On the live site this runs once a day on its own.',
  extra: '<form method="post" action="/api/send-wave"><button class="btn" type="submit">Run the sender now</button></form>',
});

async function sendOne(msg, key) {
  try {
    await ea.sendEmail(msg, key);
    return true;
  } catch (err) {
    if (/HTTP 429/.test(err.message)) {
      await sleep(1500);
      try { await ea.sendEmail(msg, key); return true; } catch (e2) { err = e2; }
    }
    console.error('send-wave: an email failed:', err.message);
    return false;
  }
}

async function run(req) {
  if (!ea.config.postalAddress) throw new Error('postal address unset');
  const started = Date.now();
  const tokens = Array.from({ length: MAX_BATCH }, ea.newToken);
  const hashes = tokens.map(ea.sha256);

  const claim = await ea.rpc('ea_send_claim', { p_known: known(), p_unsub_hashes: hashes });
  if (!claim) return { result: 'nothing armed', sent: 0 };

  const k = campaigns[claim.slug];
  const test = claim.mode === 'test';
  const base = ea.baseUrl(req);
  let sent = 0, failed = 0, released = 0;

  for (const r of claim.recipients || []) {
    // A test copy's unsubscribe link is real-looking but matches nobody.
    const token = test ? ea.newToken() : tokens[r.i - 1];
    const hash = test ? null : hashes[r.i - 1];
    if (!test && Date.now() - started > STOP_AFTER_MS) {
      await ea.rpc('ea_send_result', { p_slug: claim.slug, p_unsub_hash: hash, p_ok: false });
      released += 1;
      continue;
    }
    const msg = campaignEmail(k, { to: r.to, unsubUrl: `${base}/api/unsubscribe?t=${token}`, base, test });
    const ok = await sendOne(msg, test ? undefined : `${claim.slug}-${hash.slice(0, 40)}`);
    if (ok) sent += 1; else failed += 1;
    if (!test) {
      await ea.rpc('ea_send_result', { p_slug: claim.slug, p_unsub_hash: hash, p_ok: ok })
        .catch((err) => console.error('send-wave: result not recorded:', err.message));
    }
    await sleep(GAP_MS);
  }

  const result = test ? 'test copy' : claim.done ? 'done' : claim.waiting ? 'waiting for tomorrow' : 'batch sent';
  // Counts only — never an address — in the log.
  console.log(`send-wave: ${claim.slug} ${result}: sent ${sent}, failed ${failed}, released ${released}`);
  return { slug: claim.slug, result, sent, failed, released };
}

module.exports = async function handler(req, res) {
  const cron = req.method === 'GET' && cronAuthorized(req);
  const button = req.method === 'POST' && isPreview() && ea.sameSite(req) && Boolean(req.headers.origin);

  if (!cron && !button) {
    if ((req.method === 'GET' || req.method === 'HEAD') && isPreview()) {
      return ea.sendPage(res, 200, req.method === 'HEAD' ? '' : RUN_PAGE());
    }
    return ea.sendJson(res, 401, { error: 'not allowed' });
  }

  try {
    const out = await run(req);
    if (cron) return ea.sendJson(res, 200, out);
    return ea.sendPage(res, 200, ea.page({
      icon: 'done',
      status: 'Sender ran',
      title: out.slug ? `${out.slug}: ${out.result}` : 'Nothing armed',
      body: out.slug ? `Sent ${out.sent}. Failed ${out.failed}. Held for the next run ${out.released}.` : 'No campaign is set to test or sending, so nothing went out.',
      extra: ea.button('/api/send-wave', 'Back', true),
    }));
  } catch (err) {
    console.error('send-wave: failed:', err.message);
    return cron ? ea.sendJson(res, 502, { error: 'failed' })
      : ea.sendPage(res, 502, ea.page({ icon: 'attn', status: 'Try again', title: 'The sender did not run', body: 'Nothing was sent. Please try again in a moment.' }));
  }
};
