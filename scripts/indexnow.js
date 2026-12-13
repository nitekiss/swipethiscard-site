#!/usr/bin/env node
// Hand-send to IndexNow (D-242). Run after a deploy is live, from the repo root:
//   node scripts/indexnow.js --all        every page (the first send, or after a big change)
//   node scripts/indexnow.js --changed    the pages the daily job would send today
//   node scripts/indexnow.js https://www.swipethiscard.com/faq ...   these addresses
// Then check Bing Webmaster Tools → IndexNow for the pages it received.
'use strict';

const indexnow = require('../api/_lib/indexnow');

const args = process.argv.slice(2);
const urls = args[0] === '--all' ? indexnow.allUrls()
  : args[0] === '--changed' ? indexnow.changedUrls()
  : args.filter((a) => a.startsWith('https://'));

if (!urls.length) {
  console.log('indexnow: nothing to send. Use --all, --changed or page addresses.');
  process.exit(0);
}
indexnow.submit(urls).then((out) => {
  console.log(`indexnow: ${out.ok ? 'accepted' : 'REFUSED'} (HTTP ${out.status}) ${out.sent} pages:\n  ${urls.join('\n  ')}`);
  process.exit(out.ok ? 0 : 1);
}, (err) => {
  console.error('indexnow: failed:', err.message);
  process.exit(1);
});
