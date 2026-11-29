// The sender's own test email. live: false — it can only ever go to a
// campaign's test address, never to the list.
'use strict';

module.exports = {
  slug: 'sender-test',
  audience: 'beta',
  live: false,
  subject: 'What a SwipeThisCard list email looks like',
  preheader: 'A test of the early-access sender. It went to this address only.',
  eyebrow: 'Early access · sender test',
  title: 'This is what a list\nemail looks like.',
  lead: 'The sender was run in test mode, so this went to one address — this one — and to nobody on the list.',
  button: { label: 'Visit swipethiscard.com', url: 'https://www.swipethiscard.com/' },
  paragraphs: [
    'A beta invitation or the launch email uses this same layout: the header, one button, a few lines, and the footer with our mailbox address and a one-tap unsubscribe.',
    'Each one is written and approved first, sent to a test address like this one, and only then sent to the list — a daily batch at a time, to confirmed people who chose it.',
  ],
  conditionLine: false,
};
