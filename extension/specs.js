// The 37-broker assisted slice: URLs, required fields and human gates mirror
// BROKER_SPECS (guards.test.ts asserts the two never drift) and flows target
// the sanitized offline fixtures. BROKER_SPECS itself is not forked — this file
// is a subset selection keyed by catalog id.
//
// Every submit-shaped click below is preceded by a pause_for_human, which is
// what makes validateFlow accept these flows (the construction gate).

const FIELD_SELECTORS = {
  first_name: '#of-first',
  last_name: '#of-last',
  email: '#of-email',
  city: '#of-city',
  state: '#of-state',
};

/** fill steps for exactly the fields the catalog lists as required. */
const fill = (fields) =>
  fields.map((field) => ({ op: 'fill', selector: FIELD_SELECTORS[field], field }));

const reviewPause = {
  op: 'pause_for_human',
  reason: 'review',
  prompt: 'Review the prefilled opt-out form, then click Resume.',
};
const captchaPause = {
  op: 'pause_for_human',
  reason: 'captcha',
  prompt: 'Solve the CAPTCHA widget in the page, then click Resume.',
};
const emailPause = {
  op: 'pause_for_human',
  reason: 'email_verify',
  prompt: 'Open the confirmation email and click its link, then click Resume.',
};

/**
 * Read-only discovery selector. It never targets a form control, so the scan
 * mode cannot fill or submit anything; the SPA matcher decides whether a card
 * is actually this person, and anything ambiguous stays a human decision.
 */
export const GENERIC_CARD_SELECTOR = [
  'main article',
  'main li',
  '[class*="result-card"]',
  '[class*="result-item"]',
  '[class*="search-result"]',
  '[class*="listing"]',
  '[data-testid*="result"]',
].join(', ');

const scanFlow = [
  // Real pages need a moment after load; there is no fixture selector to wait on.
  { op: 'settle', ms: 2000 },
  // a clean scan legitimately finds no listing, so the extract is optional.
  // Cards (bounded text) feed the SPA-side matcher; found/profileUrl keep the
  // pre-matcher behaviour for callers that only need "a listing exists".
  { op: 'extract_card', selector: GENERIC_CARD_SELECTOR, optional: true, limit: 10 },
  { op: 'capture_screenshot', label: 'before' },
];

/**
 * Challenge-walled brokers load an interstitial first. The human clears it in
 * the tab BEFORE extraction; otherwise the "results" capture is the challenge
 * page itself. Only brokers with `challenge: true` use this flow.
 */
const challengePause = {
  op: 'pause_for_human',
  reason: 'captcha',
  prompt: 'Clear the security check in the page, then click Resume.',
};
const challengedScanFlow = [challengePause, ...scanFlow];

// `navigates` tells the content script to commit this step BEFORE the click:
// the submit replaces the document, so progress must already point past it.
const submitAndConfirm = [
  { op: 'click', selector: '#of-submit', navigates: true },
  { op: 'wait_for', selector: '#confirmation' },
  { op: 'capture_screenshot', label: 'after' },
];

/**
 * Standard portal: the form is already on the page, so the human gates bracket
 * the submit. `captcha`/`email` mirror the catalog's requires_* flags — the
 * drift suite fails if either pause is present without its flag or vice versa.
 */
const standardOptOut = ({ fields, captcha = false, email = false }) => [
  { op: 'wait_for', selector: '#optout-form' },
  ...fill(fields),
  ...(captcha ? [captchaPause, { op: 'wait_for', selector: '#captcha-solved' }] : []),
  reviewPause,
  ...submitAndConfirm,
  ...(email ? [emailPause, { op: 'wait_for', selector: '#email-confirmed' }] : []),
];

/** captcha_gate: the human step is FIRST — the flow structurally cannot reach
 * the form before the gate is cleared (same shape as whitepages below).
 * `email` mirrors a catalog requires_email_verification flag after submit. */
const gateFirstOptOut = ({ fields, email = false }) => [
  { op: 'wait_for', selector: '#captcha-widget' },
  captchaPause,
  { op: 'wait_for', selector: '#captcha-solved' },
  { op: 'wait_for', selector: '#optout-form' },
  ...fill(fields),
  ...submitAndConfirm,
  ...(email ? [emailPause, { op: 'wait_for', selector: '#email-confirmed' }] : []),
];

export const SPECS = {
  peoplefinders: {
    name: 'PeopleFinders',
    searchUrl: 'https://www.peoplefinders.com/opt-out',
    optOutUrl: 'https://www.peoplefinders.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    challenge: true,
    flows: {
      scan: challengedScanFlow,
      opt_out: [
        { op: 'wait_for', selector: '#optout-form' },
        ...fill(['first_name', 'last_name', 'city', 'state', 'email']),
        captchaPause,
        { op: 'wait_for', selector: '#captcha-solved' },
        reviewPause,
        ...submitAndConfirm,
        emailPause,
        { op: 'wait_for', selector: '#email-confirmed' },
      ],
    },
  },
  mylife: {
    name: 'MyLife',
    searchUrl: 'https://www.mylife.com/privacy/',
    optOutUrl: 'https://www.mylife.com/privacy/',
    requiredFields: ['first_name', 'last_name', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: [
        { op: 'wait_for', selector: '#optout-form' },
        ...fill(['first_name', 'last_name', 'email']),
        reviewPause,
        ...submitAndConfirm,
        emailPause,
        { op: 'wait_for', selector: '#email-confirmed' },
      ],
    },
  },
  beenverified: {
    name: 'BeenVerified',
    searchUrl: 'https://www.beenverified.com/app/optout/search',
    optOutUrl: 'https://www.beenverified.com/app/optout/search',
    requiredFields: ['first_name', 'last_name', 'email', 'state'],
    challenge: true,
    flows: {
      scan: challengedScanFlow,
      opt_out: [
        { op: 'wait_for', selector: '#optout-form' },
        ...fill(['first_name', 'last_name', 'email', 'state']),
        reviewPause,
        ...submitAndConfirm,
        emailPause,
        { op: 'wait_for', selector: '#email-confirmed' },
      ],
    },
  },
  spokeo: {
    name: 'Spokeo',
    searchUrl: 'https://www.spokeo.com/search',
    optOutUrl: 'https://www.spokeo.com/optout',
    requiredFields: ['email'],
    flows: {
      scan: scanFlow,
      opt_out: [
        { op: 'wait_for', selector: '#optout-form' },
        ...fill(['email']),
        captchaPause,
        { op: 'wait_for', selector: '#captcha-solved' },
        ...submitAndConfirm,
        emailPause,
        { op: 'wait_for', selector: '#email-confirmed' },
      ],
    },
  },
  whitepages: {
    name: 'Whitepages',
    searchUrl: 'https://www.whitepages.com/name',
    optOutUrl: 'https://www.whitepages.com/suppression-requests',
    requiredFields: ['city', 'state'],
    challenge: true,
    flows: {
      scan: challengedScanFlow,
      opt_out: [
        // captcha_gate: the human step is FIRST — the flow structurally cannot
        // reach the form before the gate is cleared.
        { op: 'wait_for', selector: '#captcha-widget' },
        captchaPause,
        { op: 'wait_for', selector: '#captcha-solved' },
        { op: 'wait_for', selector: '#optout-form' },
        ...fill(['city', 'state']),
        ...submitAndConfirm,
      ],
    },
  },
  intelius: {
    name: 'Intelius',
    searchUrl: 'https://www.intelius.com/opt-out',
    optOutUrl: 'https://www.intelius.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'email', 'state'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'email', 'state'],
        captcha: true,
        email: true,
      }),
    },
  },
  peoplelooker: {
    name: 'PeopleLooker',
    searchUrl: 'https://www.peoplelooker.com/opt-out/',
    optOutUrl: 'https://www.peoplelooker.com/opt-out/',
    requiredFields: ['first_name', 'last_name', 'email'],
    challenge: true,
    flows: {
      scan: challengedScanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'email'],
        email: true,
      }),
    },
  },
  fastpeoplesearch: {
    name: 'FastPeopleSearch',
    searchUrl: 'https://www.fastpeoplesearch.com/removal',
    optOutUrl: 'https://www.fastpeoplesearch.com/optout',
    requiredFields: ['email'],
    challenge: true,
    flows: {
      scan: challengedScanFlow,
      opt_out: standardOptOut({ fields: ['email'], captcha: true, email: true }),
    },
  },
  truepeoplesearch: {
    name: 'TruePeopleSearch',
    searchUrl: 'https://www.truepeoplesearch.com/removal',
    optOutUrl: 'https://www.truepeoplesearch.com/removal',
    requiredFields: ['email'],
    challenge: true,
    flows: {
      scan: challengedScanFlow,
      opt_out: gateFirstOptOut({ fields: ['email'] }),
    },
  },
  ussearch: {
    name: 'USSearch',
    searchUrl: 'https://www.ussearch.com/opt-out',
    optOutUrl: 'https://www.ussearch.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'email', 'state'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'email', 'state'],
        captcha: true,
        email: true,
      }),
    },
  },
  'google-results-about-you': {
    name: 'Google ("Results about you")',
    searchUrl: 'https://www.google.com/search',
    optOutUrl: 'https://myactivity.google.com/results-about-you',
    requiredFields: ['first_name', 'last_name', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({ fields: ['first_name', 'last_name', 'email'] }),
    },
  },
  'microsoft-bing': {
    name: 'Microsoft Bing',
    searchUrl: 'https://www.bing.com/search',
    optOutUrl: 'https://www.bing.com/webmasters/suppresscontent',
    requiredFields: ['email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({ fields: ['email'], email: true }),
    },
  },
  'yahoo-search': {
    name: 'Yahoo Search',
    searchUrl: 'https://search.yahoo.com/',
    optOutUrl: 'https://m.privacy.yahoo.com/',
    requiredFields: ['email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({ fields: ['email'], email: true }),
    },
  },
  'facebook-off-facebook': {
    name: 'Facebook ("Off-Facebook activity")',
    searchUrl: 'https://www.facebook.com/',
    optOutUrl: 'https://accountscenter.facebook.com/',
    requiredFields: ['email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({ fields: ['email'] }),
    },
  },
  instagram: {
    name: 'Instagram',
    searchUrl: 'https://www.instagram.com/',
    optOutUrl: 'https://www.instagram.com/accounts/remove/request/permanent/',
    requiredFields: ['email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({ fields: ['email'] }),
    },
  },

  // --- Stage 2.8 (Option B): +22 audited catalog-verified brokers -----------
  // All 22 carry requires_captcha + requires_email_verification in the
  // catalog, so every flow below pauses for both gates before/after submit.

  // People Search (10)
  'addresses-com': {
    name: 'Addresses.com',
    searchUrl: 'https://addresses.com',
    optOutUrl: 'https://www.intelius.com/privacy-center/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'addresssearch-com': {
    name: 'AddressSearch',
    searchUrl: 'https://addresssearch.com',
    optOutUrl: 'https://www.addresssearch.com/add-update-remove.php',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'anywho-com': {
    name: 'AnyWho',
    searchUrl: 'https://anywho.com',
    optOutUrl: 'https://anywho.com/optout',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'checkpeople-com': {
    name: 'CheckPeople',
    searchUrl: 'https://checkpeople.com',
    optOutUrl: 'https://checkpeople.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'freepeopledirectory-com': {
    name: 'FreePeopleDirectory',
    searchUrl: 'https://freepeopledirectory.com',
    optOutUrl: 'https://freepeopledirectory.com/optout',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'gladiknow-com': {
    name: 'GladIKnow',
    searchUrl: 'https://gladiknow.com',
    optOutUrl: 'https://gladiknow.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'goodsearch-com': {
    name: 'GoodSearch',
    searchUrl: 'https://goodsearch.com',
    optOutUrl: 'https://www.goodsearch.com/do-not-sell-my-info',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'familytreenow-com': {
    name: 'FamilyTreeNow',
    searchUrl: 'https://familytreenow.com',
    optOutUrl: 'https://familytreenow.com/do-not-sell',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      // captcha_gate: the human step is FIRST, then the email confirmation.
      opt_out: gateFirstOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        email: true,
      }),
    },
  },
  'instantcheckmate-com': {
    name: 'InstantCheckmate',
    searchUrl: 'https://instantcheckmate.com',
    optOutUrl: 'https://instantcheckmate.com/opt-out/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'truthfinder-com': {
    name: 'TruthFinder',
    searchUrl: 'https://truthfinder.com',
    optOutUrl: 'https://truthfinder.com/opt-out/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },

  // Reverse Phone & Contact Lookup (2)
  'callersmart-com': {
    name: 'CallerSmart',
    searchUrl: 'https://callersmart.com',
    optOutUrl: 'https://callersmart.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'spydialer-com': {
    name: 'SpyDialer',
    searchUrl: 'https://spydialer.com',
    optOutUrl: 'https://www.spydialer.com/optout',
    requiredFields: ['first_name', 'last_name', 'email'],
    flows: {
      scan: scanFlow,
      // captcha_gate: the human step is FIRST, then the email confirmation.
      opt_out: gateFirstOptOut({
        fields: ['first_name', 'last_name', 'email'],
        email: true,
      }),
    },
  },

  // Public, Court & Criminal Records (8)
  'bumper-com': {
    name: 'Bumper',
    searchUrl: 'https://bumper.com',
    optOutUrl: 'https://bumper.com/svc/optout/search/comprehensive_optouts',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'criminalrecords-com': {
    name: 'CriminalRecords',
    searchUrl: 'https://criminalrecords.com',
    optOutUrl: 'https://www.intelius.com/privacy-center/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'recordsfinder-com': {
    name: 'RecordsFinder',
    searchUrl: 'https://recordsfinder.com',
    optOutUrl: 'https://recordsfinder.com/optout/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'recordspage-org': {
    name: 'RecordsPage',
    searchUrl: 'https://recordspage.org',
    optOutUrl: 'https://recordspage.org/opt-out/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'searchbug-com': {
    name: 'SearchBug',
    searchUrl: 'https://searchbug.com',
    optOutUrl: 'https://www.searchbug.com/privacy-requests.aspx',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'searchpublicrecords-com': {
    name: 'SearchPublicRecords',
    searchUrl: 'https://searchpublicrecords.com',
    optOutUrl: 'https://searchpublicrecords.com/help-center/privacy-requests',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'searchquarry-com': {
    name: 'SearchQuarry',
    searchUrl: 'https://searchquarry.com',
    optOutUrl: 'https://www.searchquarry.com/privacy-choices/',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'staterecords-org': {
    name: 'StateRecords.org',
    searchUrl: 'https://staterecords.org',
    optOutUrl: 'https://staterecords.org/optout',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },

  // Identity, Social & Background Aggregators (2)
  'kidslivesafe-com': {
    name: 'KidsLiveSafe',
    searchUrl: 'https://kidslivesafe.com',
    optOutUrl: 'https://kidslivesafe.com/help-center/privacy-requests',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
  'pipl-com': {
    name: 'Pipl',
    searchUrl: 'https://pipl.com',
    optOutUrl: 'https://pipl.com/privacy-center',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
      opt_out: standardOptOut({
        fields: ['first_name', 'last_name', 'city', 'state', 'email'],
        captcha: true,
        email: true,
      }),
    },
  },
};

export const SPEC_KEYS = Object.freeze(Object.keys(SPECS));
