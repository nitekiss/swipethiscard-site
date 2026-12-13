# SwipeThisCard — marketing site

The public site for the SwipeThisCard app: landing page, questions and answers,
support, privacy, and terms. Static HTML, no build step, no analytics — matches the app's own
privacy stance. The one server piece is the early-access signup (three small
Vercel functions in `api/`, below).

## Standing rule — no analytics, no cookies, no tracking (D-236)

The website (`swipethiscard.com`) and the catalog host (`swipethiscard.app`)
never run web analytics, cookies or tracking scripts — no Vercel Analytics or
Speed Insights, no Cloudflare Web Analytics beacon, no third-party script tags,
pixels or embeds. The App Store "Data Not Collected" label depends on it.
Changing this needs Mehmet's word and a new ledger entry first.

## Served files (repo root — Vercel serves these as-is)

- **`index.html`** — the landing page (`/`). Device claim: iPhone (with the
  home-screen widget) and iPad; Apple Watch only ever as "Apple Watch: coming
  in a free update" (D-238). One early-access section at the bottom.
- **`faq.html`** — served at `/faq`: every common question and its full
  answer, open on the page, in four groups (D-242). **The one list.** Home and
  Support each show four of its questions, word for word, with a link here.
  To change an answer, change it here and anywhere it is repeated.
- **`support.html`** — served at `/support` (clean URL via `vercel.json`).
- **`privacy.html`** — served at `/privacy`. In effect: Tessvane LLC (North
  Carolina) is formed, and the "not yet in effect" notice came off with the
  Apple-review pass (2026-11). "Last updated" is the day that change deployed.
- **`terms.html`** — served at `/terms`. Same status as privacy.
- **`fonts/`** — Archivo and IBM Plex Mono, self-hosted (OFL 1.1, licences
  beside them) and declared in `fonts/fonts.css`, so a visit reaches no host
  but ours. The Privacy Policy (§9) says so; keep it true — no Google Fonts,
  CDNs or third-party scripts.
- **`favicon.svg`**, **`favicon-32.png`**, **`apple-touch-icon.png`** — tab
  and home-screen icons: the app icon's two cards on the ink tile.
- **`brand/`** — the logo files (light/dark name lockups, symbol, app-icon
  tile), their usage note and the script that draws them. The nav and footer
  marks inline the same symbol. Read `brand/README.md` before using the mark.
- **`robots.txt`** — a named group for each search engine and AI answer
  crawler, all allowed, `/api/` closed to all. Keep it in step with any Vercel
  firewall rule (a crawler allowed here must be allowed there).
- **`api/_lib/site-pages.json`** — the one list of pages: address, file,
  date, and a fingerprint of the page's words (title, description and body;
  not the header or footer). A new page goes here first.
- **`sitemap.xml`** — drawn from `site-pages.json`; never edit it by hand.
  After changing a page's words run `python3 scripts/check-copy.py --stamp`:
  it moves that page's date and rewrites the sitemap. A style or code change
  leaves the fingerprint, and so the date, alone.
- **`indexnow-key.txt`** — the public IndexNow key (it must be served at the
  site root; the same value is in `api/_lib/indexnow.js`). Not a secret.
- **`llms.txt`** — a plain summary of the site for AI answer tools, written
  only from words already on the pages. Change it when the pages it quotes
  change; the checker holds it to the copy rules below.
- **Structured data** — `index.html` carries one JSON-LD block (Tessvane LLC,
  the website, the app). **FAQPage markup lives on `faq.html` only** (D-242),
  the visible questions word for word: after editing it, run
  `python3 scripts/check-copy.py --faq faq.html` and paste its output as the
  block's `mainEntity`, keep `llms.txt`'s "Common questions" list in step,
  then run `--stamp`. No price offer or App Store link goes in until the app
  is on the App Store.
- **Keeping /faq current** — whenever an app feature ships, changes or is
  dropped, re-read `/faq` in the same change and propose wording (Mehmet
  approves customer-facing words before they go live).
- **`vercel.json`** — `cleanUrls: true` so `/faq`, `/support`, `/privacy`,
  `/terms` serve without the `.html` extension, matching the site's internal
  links; and the two daily jobs (below).

## Copy rules (D-238) — run the checker before every push

- **The condition line is single-source.** Its text lives in
  `copy/condition-line.txt`. Every use is an element marked
  `data-copy="condition-line"` carrying exactly that text, and it sits next to
  every timing claim. To change the wording, change the file and every marked
  use together.
- **Banned on every page:** "free loan", "free money", "guaranteed", "float
  engine", any "calculator" label, and "interest-free" unless the condition
  line sits beside it. Say "estimated days to pay". Examples are purchases
  only, on illustrative dates with made-up card names (Maple Card, Lantern
  Card).
- `python3 scripts/check-copy.py` checks all of the above, the Apple Watch
  wording, and that no page loads a third-party script or links to a host
  outside the allowlist; that the JSON-LD matches the visible FAQs and copy;
  and that `llms.txt` keeps the same rules and quotes only prices, counts and
  dates printed on the home page; that every question shown outside `/faq`
  matches `/faq` word for word; and that every page's date moved when its
  words did. It must print `check-copy: OK`.
- `copy/`, `scripts/`, `supabase/` and `test/` are kept off the live site by `.vercelignore`.
- **Server code lives only under `api/`.** Vercel serves nothing from `api/` as a
  file, and a name starting with `_` is never a function, so the shared code
  (`api/_lib/`) and the email words (`api/_campaigns/`) are not readable on the
  site. Never put server code or an unsent email's words at the repo root.
- **`og-image-v2.jpg`** is the social preview (1200x630), drawn from
  `brand/og-image-v2.html` in headless Chrome. A new file name busts the
  share-preview caches; the old `og-image.jpg` is kept for links already shared.

Every page above is a full standalone document (own `<head>`, meta
description, canonical URL). There is no separate build step — edit the
HTML directly and commit.

## Early-access signup (W2, D-238 cl. 14–18)

The homepage's **Early access** form is a plain HTML form that posts to
`/api/early-access`; the page's own inline script only shows the reply in
place. Without JavaScript (in-app browsers) it still works and answers with a
page. No third-party script, cookie or host on the page — D-236 holds.

- **`api/early-access.js`** — the signup: same-site check, honeypot field
  (`website`), validation, then the database decides `send` / `skip` /
  `limited`; on `send`, one confirmation email through Resend. The reply is
  identical for new and known addresses.
- **`api/confirm.js`** — the email's confirm link: works once, for 7 days,
  and opens a "You're on the list" page that names what the person chose
  (`ea_confirm` returns `{beta, launch}`); after that a "This link no longer
  works" page (410). `HEAD` never confirms.
- **`api/unsubscribe.js`** — the email's unsubscribe link: `GET` shows one
  button (mail scanners open links on their own, so a visit never deletes);
  `POST` deletes the address — from that button and from mail apps' own
  one-click Unsubscribe (RFC 8058 header).
- **`api/_lib/early-access.js`** — shared helpers, the email (HTML and plain
  text) and the reply pages, all in the site's look. The email's only image
  is the two-card logo, `brand/email-symbol.png`, one file the same for
  everyone — it cannot tell who opened what. The confirm page's art is
  `img/hero-art.png`. The pages carry no script and load nothing off-site. **`config.postalAddress` holds Tessvane's UPS mailbox address (given
  by Mehmet, 2026-11-28), printed in every email's footer for CAN-SPAM; if it
  is ever set to `null` the form refuses every signup (503) and no email can
  go out.** Never his home address.
- **`supabase/early-access.sql`** — the tables, the four database functions
  and the hourly clean-up. Run in the Supabase SQL editor of project
  `swipethiscard-signup`; safe to re-run. `supabase/early-access-verify.sql`
  checks the locks and every path on throwaway rows and deletes them.
- **Limits:** 5 attempts per internet address per hour (kept only as a keyed
  one-way hash, for one hour); 1 confirmation email per address per 24 hours;
  60 confirmation emails a day in all (Resend's Free plan, 100 a day, is
  shared with Velnoriq).
- **Keys** live only in Vercel → Project → Settings → Environment Variables
  (Production and Preview): `SUPABASE_SECRET_KEY`, `RESEND_API_KEY`. Never in
  the repo, never in chat, never pulled to a laptop.
- **Tests:** `node --test test/*.test.js` (Node 24, no dependencies; fetch is
  mocked, nothing is sent).

## Sending to the list (app roadmap item 16)

Beta waves and the launch email, to **confirmed** people who ticked the
matching box — nobody else, and nobody twice. Every step that reaches real
people is on Mehmet's word: he approves the words, sees a test copy, and says
"send".

- **The words** — `api/_campaigns/<slug>.js`, listed in `api/_campaigns/index.js`.
  Same look and footer as the confirmation email (`api/_lib/sender.js`): the
  mailbox address, a one-tap unsubscribe with the RFC 8058 header, the
  Privacy Policy, the logo as the only picture, no tracking. A timing claim
  ("days to pay", "interest") needs `conditionLine: true` (D-238); the tests
  refuse it otherwise. **`live: false` until Mehmet approves the words** — a
  test-only email can reach a test address and never the list.
- **Who, how many, when** — one row in `ea_campaign` (Supabase SQL editor):
  `audience` (`beta` / `launch`), `country` (`US`, `OTHER` or null for
  everyone), `wave_size` (null: all who chose it), `daily_cap` (default 30),
  `test_to`. Beta waves go in signup order; a person invited by one beta wave
  is never in the next. The launch email goes to everyone who asked for it.
- **The sender** — `api/send-wave.js`, run once a day by Vercel Cron (15:00
  UTC, 10am Eastern; `vercel.json`) and only if the call carries
  `CRON_SECRET`. **With no `CRON_SECRET` set, production never sends.** On a
  preview (behind Vercel's sign-in) the same address shows a "Run the sender
  now" button instead.
- **At most once** — each person is recorded as sent *before* their email
  goes; a failed email is released and retried in the next batch. Each email
  carries a new unsubscribe link; every earlier link keeps working.

Steps, in the SQL editor:

```sql
-- 1. Create it (after the campaign file is deployed):
insert into public.ea_campaign (slug, audience, country, wave_size, test_to)
values ('beta-1', 'beta', 'US', 100, 'hello@swipethiscard.com');
-- 2. Test copy: one email to test_to at the next run, then back to 'draft'.
update public.ea_campaign set state = 'test' where slug = 'beta-1';
-- 3. On Mehmet's "send" (and with live: true deployed): daily batches begin.
update public.ea_campaign set state = 'sending' where slug = 'beta-1';
-- Stop at any time; 'sending' again resumes where it left off.
update public.ea_campaign set state = 'stopped' where slug = 'beta-1';
-- Where everything stands (sent, due, stuck):
select * from public.ea_campaign_report();
```

- **Budget:** Resend Free is 100 emails a day across both of Tessvane's
  sites; confirmations may take 60, a wave 30 by default. A launch day bigger
  than that is spread over days or sent on a paid plan — Mehmet's call.
- **Database:** `supabase/early-access-sender.sql` (run once, after
  `early-access.sql`; safe to re-run); `supabase/early-access-sender-verify.sql`
  checks access and every path on throwaway rows, all rolled back.
- **Key:** `CRON_SECRET` (Production only), in Vercel → Settings →
  Environment Variables, set by Mehmet — at least 16 characters, e.g.
  `openssl rand -base64 32`.

## IndexNow — telling Bing about changed pages (D-242)

IndexNow lets Bing, Yandex and others hear about a changed page within
minutes instead of waiting for a crawl. Google does not use it; it reads the
sitemap.

- **Daily:** `api/indexnow.js`, run by Vercel Cron at 14:17 UTC, signed with
  the same `CRON_SECRET` as the sender (no secret, no run; previews never
  send). It sends the pages whose date in `site-pages.json` is in the last
  three days; a quiet day sends nothing; a refusal is logged and the next
  day tries again.
- **By hand**, after a launch or a big change, once the deploy is live:
  `node scripts/indexnow.js --all` (or `--changed`, or the full addresses).
  Then look at Bing Webmaster Tools → IndexNow.
- Only this site's own page addresses and the public key are ever sent.

## Deploy (Vercel, static — no build step)

1. Import this repo in Vercel → **Add New → Project → Import**.
2. Framework preset: **Other**. Build command: **none**. Output dir: repo
   root.
3. Deploy. Every push to `main` redeploys automatically.

## Domain

`swipethiscard.com` is registered, on Cloudflare nameservers, and live on
Vercel: `www` serves the site and the apex 308-redirects to it (check with
`curl -sL`). The card-facts catalog lives separately on Cloudflare Pages at
`swipethiscard.app/catalog/v1/`.
