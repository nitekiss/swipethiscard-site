// IndexNow (D-242): tells Bing and the other IndexNow search engines which of
// swipethiscard.com's pages changed, so they read them again within days.
// Google does not take IndexNow; it reads sitemap.xml. What is sent: page
// addresses on this site, the host and this key. Nothing about any person.
// No dependencies: Node's own fetch only.
'use strict';

const site = require('./site-pages.json');

// Public by design: the same key is served at /indexnow-key.txt, which is how
// a search engine knows the call came from this site's owner. A test keeps
// the two in step. To change it, change both in one commit.
const KEY = '5a433161f1c530102604f28efea2e60a';
const HOST = 'www.swipethiscard.com';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const WINDOW_DAYS = 3; // pages whose date is this recent are sent (covers a late deploy; repeats are harmless)

const url = (p) => site.site + p.path;

function allUrls() {
  return site.pages.map(url);
}

// Pages whose lastmod (UTC date) is within the last WINDOW_DAYS days of `now`.
function changedUrls(now = new Date()) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return site.pages.filter((p) => {
    const d = Date.parse(`${p.lastmod}T00:00:00Z`);
    return Number.isFinite(d) && d <= today && today - d < WINDOW_DAYS * 86400000;
  }).map(url);
}

// Sends the list. Resolves { sent, status, ok }; never throws for a refusal.
async function submit(urlList) {
  const list = [...new Set(urlList)].filter((u) => u.startsWith(`https://${HOST}/`));
  if (!list.length) return { sent: 0, status: null, ok: true };
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/indexnow-key.txt`, urlList: list }),
  });
  return { sent: list.length, status: res.status, ok: res.status === 200 || res.status === 202 };
}

module.exports = { KEY, HOST, ENDPOINT, WINDOW_DAYS, allUrls, changedUrls, submit };
