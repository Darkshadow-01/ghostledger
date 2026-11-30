// The 5-broker assisted slice: URLs, required fields and human gates mirror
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

const scanFlow = [
  { op: 'wait_for', selector: '#search-results' },
  // a clean scan legitimately finds no listing, so the extract is optional.
  { op: 'extract_match', selector: '.result-card', optional: true },
  { op: 'capture_screenshot', label: 'before' },
];

const submitAndConfirm = [
  { op: 'click', selector: '#of-submit' },
  { op: 'wait_for', selector: '#confirmation' },
  { op: 'capture_screenshot', label: 'after' },
];

export const SPECS = {
  peoplefinders: {
    name: 'PeopleFinders',
    searchUrl: 'https://www.peoplefinders.com/opt-out',
    optOutUrl: 'https://www.peoplefinders.com/opt-out',
    requiredFields: ['first_name', 'last_name', 'city', 'state', 'email'],
    flows: {
      scan: scanFlow,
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
    flows: {
      scan: scanFlow,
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
    flows: {
      scan: scanFlow,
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
};

export const SPEC_KEYS = Object.freeze(Object.keys(SPECS));
