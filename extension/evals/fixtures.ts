/**
 * Sanitized offline fixtures for the 37-broker eval slice.
 *
 * The eval serves these at the REAL broker hostnames via Playwright routing
 * (context.route), so the extension's production manifest — exactly 45 host
 * permissions, no eval-only twin — is what actually gets exercised. Fully
 * offline: routing fulfills before any DNS/TLS.
 *
 * Ordering discipline: every element a flow `wait_for`s AFTER an action is
 * created by that action (submit -> confirmation, captcha -> solved, email
 * link -> confirmed). Nothing pre-exists hidden, so a passing wait proves the
 * action really happened rather than merely that a node is in the DOM.
 *
 * Instrumentation: window.__events records actions in order so the eval can
 * prove nothing was submitted before a human resumed the flow.
 */
import { SPECS } from '../specs.js';

// Multi-host brokers map every host the flow can navigate to (search_url and
// opt_out_url); the FIRST entry per broker is its canonical fixture host.
export const HOST_TO_BROKER: Readonly<Record<string, string>> = Object.freeze({
  'www.peoplefinders.com': 'peoplefinders',
  'www.mylife.com': 'mylife',
  'www.beenverified.com': 'beenverified',
  'www.spokeo.com': 'spokeo',
  'www.whitepages.com': 'whitepages',
  'www.intelius.com': 'intelius',
  'www.peoplelooker.com': 'peoplelooker',
  'www.fastpeoplesearch.com': 'fastpeoplesearch',
  'www.truepeoplesearch.com': 'truepeoplesearch',
  'www.ussearch.com': 'ussearch',
  'www.google.com': 'google-results-about-you',
  'myactivity.google.com': 'google-results-about-you',
  'www.bing.com': 'microsoft-bing',
  'search.yahoo.com': 'yahoo-search',
  'm.privacy.yahoo.com': 'yahoo-search',
  'www.facebook.com': 'facebook-off-facebook',
  'accountscenter.facebook.com': 'facebook-off-facebook',
  'www.instagram.com': 'instagram',
  // --- Stage 2.8 (Option B): +27 hosts for the 22 new slice brokers ---------
  // Multi-host rows (addresssearch, goodsearch, spydialer) carry bare + www;
  // www.intelius.com is shared by intelius, addresses-com and criminalrecords-com
  // (the eval's route prefers the ACTIVE run's spec — see eval-browser.ts).
  'addresses.com': 'addresses-com',
  'addresssearch.com': 'addresssearch-com',
  'www.addresssearch.com': 'addresssearch-com',
  'anywho.com': 'anywho-com',
  'checkpeople.com': 'checkpeople-com',
  'freepeopledirectory.com': 'freepeopledirectory-com',
  'gladiknow.com': 'gladiknow-com',
  'goodsearch.com': 'goodsearch-com',
  'www.goodsearch.com': 'goodsearch-com',
  'familytreenow.com': 'familytreenow-com',
  'instantcheckmate.com': 'instantcheckmate-com',
  'truthfinder.com': 'truthfinder-com',
  'callersmart.com': 'callersmart-com',
  'spydialer.com': 'spydialer-com',
  'www.spydialer.com': 'spydialer-com',
  'bumper.com': 'bumper-com',
  'criminalrecords.com': 'criminalrecords-com',
  'recordsfinder.com': 'recordsfinder-com',
  'recordspage.org': 'recordspage-org',
  'searchbug.com': 'searchbug-com',
  'www.searchbug.com': 'searchbug-com',
  'searchpublicrecords.com': 'searchpublicrecords-com',
  'searchquarry.com': 'searchquarry-com',
  'www.searchquarry.com': 'searchquarry-com',
  'staterecords.org': 'staterecords-org',
  'kidslivesafe.com': 'kidslivesafe-com',
  'pipl.com': 'pipl-com',
});

/**
 * Canonical fixture host for a broker (its first mapping). Fixture links and
 * the eval's profileUrl expectation both derive from this, because a spec id
 * is not always the hostname label — google-results-about-you lives on
 * www.google.com, microsoft-bing on www.bing.com.
 */
export function primaryHostFor(brokerId: string): string {
  const host = Object.keys(HOST_TO_BROKER).find((h) => HOST_TO_BROKER[h] === brokerId);
  if (!host) throw new Error(`no fixture host mapped for broker: ${brokerId}`);
  return host;
}

const FIELD_LABELS: Record<string, string> = {
  first_name: 'First name',
  last_name: 'Last name',
  email: 'Email',
  city: 'City',
  state: 'State',
};

const FIELD_IDS: Record<string, string> = {
  first_name: 'of-first',
  last_name: 'of-last',
  email: 'of-email',
  city: 'of-city',
  state: 'of-state',
};

const CAPTCHA_HTML = `
  <div id="captcha-widget" class="captcha" role="button" tabindex="0">
    Click to solve CAPTCHA (offline stand-in)
  </div>`;

const CONFIRM_HTML = `
  <div class="panel" id="confirmation">
    <p>Your request has been received. Check your inbox to finish.</p>
    <button id="email-link" type="button">Open confirmation email &amp; click link</button>
  </div>`;

/** Gate-first (whitepages: captcha_gate) starts with the widget, not the form. */
function isGateFirst(brokerId: string): boolean {
  const first = SPECS[brokerId].flows.opt_out[0];
  return first.op === 'wait_for' && first.selector === '#captcha-widget';
}

function formHtml(brokerId: string): string {
  const inputs = SPECS[brokerId].requiredFields
    .map(
      (f) => `
      <label class="fld">${FIELD_LABELS[f]}
        <input id="${FIELD_IDS[f]}" name="${f}" autocomplete="off" />
      </label>`
    )
    .join('');
  // gate-first pages keep their widget in the body (visible before the form
  // exists); everyone else carries it inside the form.
  const captcha = isGateFirst(brokerId) ? '' : CAPTCHA_HTML;
  return `
    <form id="optout-form" novalidate>
      <h2>Opt out of ${SPECS[brokerId].name}</h2>
      ${inputs}
      ${captcha}
      <button id="of-submit" type="submit">Remove my record</button>
    </form>`;
}

function pageShell(brokerId: string, body: string): string {
  const gateFirst = isGateFirst(brokerId);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${SPECS[brokerId].name} — offline eval fixture</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #f6f7f9; color: #1a1d21; }
  main { max-width: 640px; margin: 32px auto; padding: 0 16px; }
  .result-card, form, .panel { background: #fff; border: 1px solid #dcdfe4; border-radius: 10px; padding: 16px; margin-top: 12px; }
  .fld { display: block; font-size: 13px; margin: 8px 0; }
  .fld input { display: block; width: 100%; margin-top: 4px; padding: 8px; box-sizing: border-box; }
  .captcha { background: #eef3ff; border: 1px dashed #7aa2f7; padding: 14px; text-align: center; cursor: pointer; border-radius: 8px; margin: 10px 0; }
  button { padding: 10px 14px; border-radius: 8px; border: 1px solid #c8ccd2; background: #fff; cursor: pointer; }
  #of-submit { background: #1a73e8; border-color: #1a73e8; color: #fff; }
</style>
</head>
<body>
<main>
  <h1>${SPECS[brokerId].name} <small>(offline eval fixture — no live network)</small></h1>
  ${body}
</main>
<script>
window.__events = [];
const GATE_FIRST = ${JSON.stringify(gateFirst)};
function mountForm() {
  const tpl = document.getElementById('optout-tpl');
  if (tpl && !document.getElementById('optout-form')) {
    document.querySelector('main').append(tpl.content.cloneNode(true));
  }
}
function ensure(id, html, anchor) {
  let el = document.getElementById(id);
  if (!el) {
    anchor.insertAdjacentHTML('afterend', html);
    el = document.getElementById(id);
  }
  el.hidden = false;
  return el;
}
if (!GATE_FIRST) mountForm();

document.addEventListener('click', (e) => {
  const t = e.target;
  if (t && t.id === 'captcha-widget') {
    window.__events.push('captcha_solved');
    ensure('captcha-solved', '<span id="captcha-solved">CAPTCHA cleared</span>', t);
    if (GATE_FIRST) mountForm(); // gate-first: the form appears only after the human clears it
  }
  if (t && t.id === 'email-link') {
    window.__events.push('email_confirmed');
    document.getElementById('confirmation').remove();
    ensure('email-confirmed', '<div class="panel" id="email-confirmed"><p>Email confirmed — removal scheduled.</p></div>', document.querySelector('main'));
  }
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  window.__events.push('submit');
  document.getElementById('optout-form').remove();
  ensure('confirmation', ${JSON.stringify(CONFIRM_HTML)}, document.querySelector('main'));
});
</script>
</body>
</html>`;
}

/** HTML for a broker tab: mode decides scan results vs the opt-out page. */
export function brokerPageHtml(brokerId: string, mode: 'scan' | 'opt_out'): string {
  const host = primaryHostFor(brokerId);

  if (mode === 'scan') {
    // Challenge-walled brokers get the stand-in widget first, matching the
    // leading pause_for_human their scan flow now declares.
    const challenged = (SPECS[brokerId] as { challenge?: boolean }).challenge === true;
    return pageShell(
      brokerId,
      `${challenged ? CAPTCHA_HTML : ''}
       <div id="search-results">
         <div class="result-card">
           <a href="https://${host}/p/jane-doe-42">Jane Doe — Seattle, WA · age 39</a>
         </div>
         <div class="result-card">
           <a href="https://${host}/p/jamie-extension-77">Jamie Extension — Seattle, WA · age 40</a>
         </div>
       </div>
       <p><a href="https://${host}/suppression-requests">Request removal</a></p>`
    );
  }

  const gateFirst = isGateFirst(brokerId);
  const body = `
    ${gateFirst ? CAPTCHA_HTML : ''}
    <template id="optout-tpl">${formHtml(brokerId)}</template>`;

  return pageShell(brokerId, body);
}

/** Origin-pinned page the SPA side of the bridge runs from (externally_connectable). */
export function bootstrapHtml(extId: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>GhostLedger eval bootstrap</title></head>
<body>
<h1>GhostLedger bridge eval bootstrap</h1>
<script>
window.__send = (msg) => new Promise((resolve) => {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
    resolve({ __error: 'no_chrome_api' });
    return;
  }
  try {
    chrome.runtime.sendMessage(${JSON.stringify(extId)}, msg, (resp) => {
      if (chrome.runtime.lastError) resolve({ __error: chrome.runtime.lastError.message });
      else resolve(resp);
    });
  } catch (err) {
    resolve({ __error: String((err && err.message) || err) });
  }
});
window.__hasApi = typeof chrome !== 'undefined' && !!chrome.runtime;
window.__extId = (typeof chrome !== 'undefined' && chrome.runtime) ? chrome.runtime.id : null;
</script>
</body>
</html>`;
}
