// Every email the list sender knows, by slug. Listed one by one (never read
// from the folder) so Vercel bundles each file with the function.
// To add one: write api/_campaigns/<slug>.js, add it here, deploy, then create the
// campaign row in Supabase (README "Sending to the list"). live: true only
// once Mehmet has approved the words.
'use strict';

const all = [
  require('./sender-test'),
];

module.exports = Object.fromEntries(all.map((k) => [k.slug, k]));
