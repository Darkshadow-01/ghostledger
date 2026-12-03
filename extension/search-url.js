// Prefilled broker search URLs, built entirely on the client from vault fields.
//
// One source of truth: the SPA uses this for the manual "Open live search"
// link, and the MV3 worker uses it to open the assisted tab. Nothing here
// touches the network, and no template may reference email, phone, street
// address or ZIP — a search deep link only needs a name and a place.
//
// `MyLife` is deliberately absent: its home-page GET params are ignored
// server-side, `/search` 404s, and `/people-search` is challenge-walled, so
// there is no confirmed prefill (see tasks/plan-option-b.md).

/** Minimum URL shapes confirmed in Phase 0. Keep this table in sync with tests. */
export const SEARCH_TEMPLATES = Object.freeze({
  spokeo: {
    template:
      'https://www.spokeo.com/search?q={first_name}+{last_name}+{city}+{state}',
    required: ['first_name', 'last_name'],
  },
  whitepages: {
    template:
      'https://www.whitepages.com/name/{first_name}-{last_name}/{city}-{state}',
    required: ['first_name', 'last_name'],
  },
  intelius: {
    template:
      'https://www.intelius.com/people-search/{first_name}-{last_name}/{state}',
    required: ['first_name', 'last_name'],
  },
  peoplelooker: {
    template:
      'https://www.peoplelooker.com/people-search/{first_name}-{last_name}/{state}',
    required: ['first_name', 'last_name'],
  },
  ussearch: {
    template:
      'https://www.ussearch.com/search?firstName={first_name}&lastName={last_name}&city={city}&state={state}',
    required: ['first_name', 'last_name'],
  },
  beenverified: {
    template:
      'https://www.beenverified.com/rf/search/person?fname={first_name}&ln={last_name}&city={city}&state={state}',
    required: ['first_name', 'last_name'],
  },
  peoplefinders: {
    template:
      'https://www.peoplefinders.com/search/people?firstName={first_name}&lastName={last_name}&city={city}&state={state}',
    required: ['first_name', 'last_name'],
  },
  fastpeoplesearch: {
    template:
      'https://www.fastpeoplesearch.com/name/{first_name}-{last_name}_{city}-{state}',
    required: ['first_name', 'last_name'],
  },
  truepeoplesearch: {
    template:
      'https://www.truepeoplesearch.com/results?name={first_name}%20{last_name}&citystatezip={city}%20{state}',
    required: ['first_name', 'last_name'],
  },
});

/** Independent allowlist: a template typo cannot redirect the tab elsewhere. */
export const ALLOWED_SEARCH_HOSTS = Object.freeze([
  'www.spokeo.com',
  'www.whitepages.com',
  'www.intelius.com',
  'www.peoplelooker.com',
  'www.ussearch.com',
  'www.beenverified.com',
  'www.peoplefinders.com',
  'www.fastpeoplesearch.com',
  'www.truepeoplesearch.com',
]);

const ORIGIN_RE = /^https:\/\/[^/]+/;

/**
 * Removes the empty separators an omitted optional field leaves behind, and
 * drops query params whose value is empty. Operates after the origin only, so
 * `https://` can never be collapsed.
 */
function cleanup(url) {
  const origin = ORIGIN_RE.exec(url)?.[0];
  if (!origin) return url;
  let rest = url.slice(origin.length);
  const hashAt = rest.indexOf('#');
  const hash = hashAt >= 0 ? rest.slice(hashAt) : '';
  if (hashAt >= 0) rest = rest.slice(0, hashAt);

  rest = rest
    .replace(/[-_]{2,}/g, '-')
    .replace(/([/?&])[-_+]+/g, '$1')
    .replace(/[-_+]+(?=[/?&#])/g, '')
    .replace(/\+{2,}/g, '+')
    .replace(/%20{2,}/g, '%20')
    .replace(/=%20+/g, '=');

  const qAt = rest.indexOf('?');
  if (qAt >= 0) {
    const pathname = rest.slice(0, qAt);
    const query = rest
      .slice(qAt + 1)
      .split('&')
      .map((pair) => {
        const eq = pair.indexOf('=');
        if (eq < 0) return pair;
        const value = pair
          .slice(eq + 1)
          .replace(/^(?:%20|\+)+|(?:%20|\+)+$/g, '');
        return value ? `${pair.slice(0, eq)}=${value}` : '';
      })
      .filter((pair) => pair.length > 0)
      .join('&');
    rest = query ? `${pathname}?${query}` : pathname;
  }

  rest = rest.replace(/[/\-_+]+$/g, '');
  return `${origin}${rest}${hash}`;
}

/**
 * Builds the prefilled search URL for `brokerId`, or null when the broker has
 * no template or a required field is blank. Pure and deterministic.
 *
 * @param {string} brokerId
 * @param {Record<string, string | undefined> | null | undefined} fields
 * @returns {string | null}
 */
export function buildSearchUrl(brokerId, fields) {
  const entry = SEARCH_TEMPLATES[brokerId];
  if (!entry) return null;
  const values = fields ?? {};

  for (const key of entry.required) {
    if (!String(values[key] ?? '').trim()) return null;
  }

  const rendered = entry.template.replace(/\{([a-z_]+)\}/g, (_, key) =>
    encodeURIComponent(String(values[key] ?? '').trim())
  );

  try {
    const url = new URL(cleanup(rendered));
    if (url.protocol !== 'https:') return null;
    if (!ALLOWED_SEARCH_HOSTS.includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
