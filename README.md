# SwipeThisCard — marketing site

The public site for the SwipeThisCard app: landing page, support, privacy, and
terms. Static HTML, no build step, no server, no analytics — matches the
app's own privacy stance.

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
- **`robots.txt`** / **`sitemap.xml`** — crawler directives + sitemap.
- **`vercel.json`** — `cleanUrls: true` so `/support`, `/privacy`, `/terms`
  serve without the `.html` extension, matching the site's internal links.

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
  outside the allowlist. It must print `check-copy: OK`.
- `copy/` and `scripts/` are kept off the live site by `.vercelignore`.
- **`og-image-v2.jpg`** is the social preview (1200x630), drawn from
  `brand/og-image-v2.html` in headless Chrome. A new file name busts the
  share-preview caches; the old `og-image.jpg` is kept for links already shared.

Every page above is a full standalone document (own `<head>`, meta
description, canonical URL). There is no separate build step — edit the
HTML directly and commit.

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
