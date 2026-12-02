/**
 * Wave 2.1 — read-only broker discovery spike.
 *
 * Proves the generic card capture (same selector the extension ships) feeds the
 * local matcher without a single wrong `high` verdict. No CAPTCHA is solved, no
 * form is filled, no request is submitted: live mode performs a plain GET of a
 * search URL and reads whatever the page renders.
 *
 *   npx tsx tasks/discovery-spike.ts --offline        # no network, gate-safe
 *   npx tsx tasks/discovery-spike.ts --live           # real brokers, your IP
 *   npx tsx tasks/discovery-spike.ts --live --profile ./profile.json
 *
 * Offline mode exits non-zero if a negative page produces a `high` verdict.
 * Live mode never exits non-zero for a blocked broker: anti-bot walls are data,
 * not a product failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

import { BROKER_SPECS } from '../src/lib/brokers.ts';
import { matchCandidate, type CandidateCard } from '../src/lib/matcher.ts';
import { GENERIC_CARD_SELECTOR } from '../extension/specs.js';
import type { UserProfile } from '../src/types/ghostledger.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RESULTS = path.join(root, 'tasks', 'discovery-spike-results.json');
const LIVE = process.argv.includes('--live');
const PROFILE_PATH = (() => {
  const at = process.argv.indexOf('--profile');
  return at === -1 ? null : process.argv[at + 1];
})();

const NOW = new Date('2026-06-01T00:00:00Z').getTime();

const PROFILE: UserProfile = PROFILE_PATH
  ? (JSON.parse(fs.readFileSync(path.resolve(process.cwd(), PROFILE_PATH), 'utf8')) as UserProfile)
  : {
      first_name: 'Jane',
      last_name: 'Doe',
      email: 'jane.doe@example.test',
      phone: '+1 206 555 0142',
      city: 'Seattle',
      state: 'WA',
      street_address: '123 Example Way',
      zip_code: '98101',
      birth_year: '1985',
      aliases: [],
      alt_emails: [],
      alt_phones: [],
      broker_profile_urls: {},
      updated_at: NOW,
    };

/** Live GET URLs. These are read-only search URLs; a broker that needs a POST
 *  form is expected to return zero cards and is reported as such. */
const LIVE_BROKERS = [
  'spokeo',
  'whitepages',
  'fastpeoplesearch',
  'truepeoplesearch',
  'peoplefinders',
  'intelius',
  'beenverified',
  'mylife',
  'google-results-about-you',
  'microsoft-bing',
];

/** Best-effort GET templates; status + card count are the evidence, not a claim. */
const LIVE_TEMPLATES: Record<string, string> = {
  spokeo: 'https://www.spokeo.com/search?q={first}+{last}+{city}+{state}',
  whitepages: 'https://www.whitepages.com/name/{first}-{last}/{city}-{state}',
  fastpeoplesearch: 'https://www.fastpeoplesearch.com/name/{first}-{last}_{city}-{state}',
  truepeoplesearch:
    'https://www.truepeoplesearch.com/results?name={first}%20{last}&citystatezip={city}%2C%20{state}',
  peoplefinders: 'https://www.peoplefinders.com/people/{first}-{last}/{state}/{city}',
  intelius: 'https://www.intelius.com/people-search/{first}-{last}/{city}-{state}',
  beenverified: 'https://www.beenverified.com/app/optout/search',
  mylife: 'https://www.mylife.com/privacy/',
  'google-results-about-you':
    'https://www.google.com/search?q=%22{first}+{last}%22+{city}+{state}',
  'microsoft-bing': 'https://www.bing.com/search?q=%22{first}+{last}%22+{city}+{state}',
};

const TEMPLATE_FIELDS = {
  first: 'first_name',
  last: 'last_name',
  city: 'city',
  state: 'state',
} as const;

function fillTemplate(template: string): string {
  return template.replace(/\{(first|last|city|state)\}/g, (_, key: keyof typeof TEMPLATE_FIELDS) =>
    encodeURIComponent(String(PROFILE[TEMPLATE_FIELDS[key]] ?? ''))
  );
}

/** Mirrors extension/content.js `extract_card` (selector-driven, bounded, deduped). */
async function extractCards(page: Page): Promise<CandidateCard[]> {
  return page.evaluate((selector) => {
    const seen = new Set<string>();
    const cards: Array<{ text: string; profileUrl: string }> = [];
    for (const el of Array.from(document.querySelectorAll(selector)).slice(0, 10)) {
      const text = ((el as HTMLElement).innerText || el.textContent || '').trim().slice(0, 2000);
      if (!text) continue;
      const href = (el.querySelector('a[href^="https://"]') as HTMLAnchorElement | null)?.href ?? '';
      const key = `${href}|${text.slice(0, 80)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push({ text, profileUrl: href });
    }
    return cards;
  }, GENERIC_CARD_SELECTOR);
}

interface OfflineCase {
  label: string;
  cards: Array<{ text: string; href: string }>;
  expectHigh: boolean;
}

const OFFLINE_CASES: OfflineCase[] = [
  {
    label: 'exact listing',
    cards: [{ text: 'Jane Doe — Seattle, WA · age 41', href: 'https://example.test/p/1' }],
    expectHigh: true,
  },
  {
    label: 'namesake, wrong city',
    cards: [{ text: 'Jane Doe — Portland, OR · age 41', href: 'https://example.test/p/2' }],
    expectHigh: false,
  },
  {
    label: 'namesake, no corroboration',
    cards: [{ text: 'Jane Doe · age 41', href: 'https://example.test/p/3' }],
    expectHigh: false,
  },
  {
    label: 'partial name',
    cards: [{ text: 'Jane D. — Seattle, WA', href: 'https://example.test/p/4' }],
    expectHigh: false,
  },
  {
    label: 'hyphenated surname',
    cards: [{ text: 'Jane Doe-Smith — Seattle, WA', href: 'https://example.test/p/5' }],
    expectHigh: false,
  },
  {
    label: 'stale age',
    cards: [{ text: 'Jane Doe — Seattle, WA · age 62', href: 'https://example.test/p/6' }],
    expectHigh: false,
  },
  {
    label: 'duplicate cards',
    cards: [
      { text: 'Jane Doe — Seattle, WA', href: 'https://example.test/p/7' },
      { text: 'Jane Doe — Seattle, WA', href: 'https://example.test/p/7' },
    ],
    expectHigh: true,
  },
  {
    label: 'empty page',
    cards: [],
    expectHigh: false,
  },
  {
    label: 'junk text',
    cards: [{ text: '<script>alert(1)</script>', href: '' }],
    expectHigh: false,
  },
  {
    label: 'long text',
    cards: [{ text: 'Jane Doe '.repeat(200), href: '' }],
    expectHigh: false,
  },
  {
    label: 'reverse order',
    cards: [{ text: 'Doe, Jane — Seattle, WA', href: 'https://example.test/p/8' }],
    expectHigh: true,
  },
  {
    label: 'unicode punctuation',
    cards: [{ text: 'Jane\u00a0Doe\u2009·\u2009Seattle,\u00a0WA', href: 'https://example.test/p/9' }],
    expectHigh: true,
  },
];

function pageHtml(cards: OfflineCase['cards']): string {
  const body = cards
    .map(
      (card) =>
        `<article><a href="${card.href || 'https://example.test/none'}">${card.text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')}</a></article>`
    )
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>discovery fixture</title></head>
<body><nav><a href="https://example.test/home">Home</a></nav><main>${body}</main></body></html>`;
}

async function runOffline(): Promise<void> {
  // A live URL without the name is a search for nothing; catch that here.
  const probe = fillTemplate('{first}-{last}');
  if (probe !== 'Jane-Doe') {
    console.error(`Template fill is broken: expected "Jane-Doe", got "${probe}"`);
    process.exit(1);
  }

  const browser = await chromium.launch();
  const page = await browser.newPage();
  const rows: Array<{ case: string; cards: number; verdict: string; ok: boolean }> = [];

  for (const testCase of OFFLINE_CASES) {
    await page.setContent(pageHtml(testCase.cards));
    const cards = await extractCards(page);
    const verdict =
      cards.length === 0 ? 'mismatch' : matchCandidate(PROFILE, cards[0], NOW).verdict;
    const ok = testCase.expectHigh ? verdict === 'high' : verdict !== 'high';
    rows.push({ case: testCase.label, cards: cards.length, verdict, ok });
  }

  await browser.close();

  console.log('| Offline case | Cards | Verdict | OK |');
  console.log('|---|---|---|---|');
  for (const row of rows) console.log(`| ${row.case} | ${row.cards} | ${row.verdict} | ${row.ok ? 'yes' : 'NO'} |`);

  const failed = rows.filter((row) => !row.ok);
  if (failed.length > 0) {
    console.error(`\n${failed.length} offline case(s) violated the precision invariant.`);
    process.exit(1);
  }
  console.log('\nOffline discovery passed: zero wrong high verdicts.');
}

interface LiveRow {
  broker: string;
  url: string;
  status: number | string;
  cards: number;
  verdict: string;
}

async function runLive(): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  });
  const rows: LiveRow[] = [];

  for (const id of LIVE_BROKERS) {
    const spec = BROKER_SPECS.find((candidate) => candidate.id === id);
    const template = LIVE_TEMPLATES[id] ?? spec?.search_url;
    if (!template) {
      rows.push({ broker: id, url: '(not in catalog)', status: 'skipped', cards: 0, verdict: '-' });
      continue;
    }
    const url = fillTemplate(template);
    let status: number | string = 'error';
    let cards: CandidateCard[] = [];
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      status = response?.status() ?? 'no-response';
      await page.waitForTimeout(2000);
      cards = await extractCards(page);
    } catch (error) {
      status = (error as Error).message.slice(0, 60);
    }
    const verdict =
      cards.length === 0 ? 'no-cards' : matchCandidate(PROFILE, cards[0], NOW).verdict;
    rows.push({ broker: id, url, status, cards: cards.length, verdict });
    console.log(`${id}: ${status} · ${cards.length} card(s) · ${verdict}`);
  }

  await browser.close();

  const report = {
    ran_at: new Date().toISOString(),
    profile: { city: PROFILE.city, state: PROFILE.state },
    selector: GENERIC_CARD_SELECTOR,
    rows,
  };
  fs.writeFileSync(RESULTS, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nWrote ${path.relative(process.cwd(), RESULTS)}`);
}

if (LIVE) {
  await runLive();
} else {
  await runOffline();
}
