/**
 * Phase 1/3 — Broker Inspection Script
 * ------------------------------------
 * Opens each broker's opt-out (and search) page in headless Chromium.
 * For each page:
 *   1. Navigates commit-bounded (commit + 5s readyState poll) with up to
 *      5 attempts on 403/429/503 or a challenge interstitial (R1 rule) —
 *      never solves or bypasses a CAPTCHA.
 *   2. Extracts DOM info: forms, inputs, buttons, iframes, CAPTCHA signals,
 *      result-card markers.
 *   3. Saves sanitized opt-out HTML (empty forms — zero PII). Search result
 *      pages are NEVER dumped (live results can contain real people); only
 *      structural markers go into the report, fixtures are authored from them.
 *   4. Prints a structured JSON report to inspection-report-phasec.json.
 *
 * Usage: node inspect.mjs [brokerId ...]   (no args = all brokers)
 */

import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dir, '..');

const MAX_ATTEMPTS = 5;
const ANTI_BOT_STATUS = [403, 429, 503];
// Interstitial fingerprints (Cloudflare etc.). Widget markers like
// g-recaptcha are NOT here: a visible form behind a widget is still capturable.
const INTERSTITIAL_RE =
  /cf-chl-|challenge-platform|checking your browser|just a moment|cdn-cgi\/challenge-platform|id="challenge-form"/i;

const BROKERS = [
  {
    id: 'spokeo',
    name: 'Spokeo',
    optOutUrl: 'https://www.spokeo.com/optout',
    searchUrl: 'https://www.spokeo.com/search?q=John+Smith&loc=New+York%2C+NY',
    expectedType: 'email',
  },
  {
    id: 'whitepages',
    name: 'Whitepages',
    optOutUrl: 'https://www.whitepages.com/suppression-requests',
    searchUrl: 'https://www.whitepages.com/name/John-Smith/NY',
    expectedType: 'web_form',
  },
  {
    id: 'beenverified',
    name: 'BeenVerified',
    optOutUrl: 'https://www.beenverified.com/app/optout/search',
    searchUrl: 'https://www.beenverified.com/f/optout/search',
    expectedType: 'captcha_gated',
  },
  // ── Phase C additions (synthetic search subject: John Smith) ──────────────
  // radaris.com and peekyou.com were DROPPED: live inspection (2026-11-19)
  // shows radaris "Transferred by Court Order" and peekyou parked — both dead.
  {
    id: 'intelius',
    name: 'Intelius',
    optOutUrl: 'https://www.intelius.com/opt-out',
    searchUrl: 'https://www.intelius.com/people-search/John-Smith',
    expectedType: 'email',
  },
  {
    id: 'peoplelooker',
    name: 'PeopleLooker',
    optOutUrl: 'https://www.peoplelooker.com/opt-out/',
    searchUrl: 'https://www.peoplelooker.com/people-search/John-Smith',
    expectedType: 'email',
  },
  {
    id: 'peoplefinders',
    name: 'PeopleFinders',
    optOutUrl: 'https://www.peoplefinders.com/opt-out',
    searchUrl: 'https://www.peoplefinders.com/people-search/John-Smith',
    expectedType: 'web_form',
  },
  {
    id: 'fastpeoplesearch',
    name: 'FastPeopleSearch',
    optOutUrl: 'https://www.fastpeoplesearch.com/optout',
    searchUrl: 'https://www.fastpeoplesearch.com/John-Smith',
    expectedType: 'web_form',
  },
  {
    id: 'truepeoplesearch',
    name: 'TruePeopleSearch',
    optOutUrl: 'https://www.truepeoplesearch.com/removal',
    searchUrl: 'https://www.truepeoplesearch.com/results?name=John+Smith',
    expectedType: 'web_form',
  },
  {
    id: 'mylife',
    name: 'MyLife',
    optOutUrl: 'https://www.mylife.com/privacy/',
    searchUrl: 'https://www.mylife.com/search?name=John+Smith',
    expectedType: 'captcha_gated',
  },
  {
    id: 'ussearch',
    name: 'US Search',
    optOutUrl: 'https://www.ussearch.com/opt-out',
    searchUrl: 'https://www.ussearch.com/people-search/John-Smith',
    expectedType: 'web_form',
  },
];

/** Sanitize HTML: strip script tags, replace input values with [REDACTED] */
function sanitizeHtml(html) {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '<!-- script removed -->')
    .replace(/(<input[^>]+value=")[^"]*(")/gi, '$1[REDACTED]$2')
    .replace(/(<input[^>]+value=')[^']*(')/gi, "$1[REDACTED]$2");
}

/** Commit-bounded navigation with the R1 retry rule (5 tries, backoff). */
async function gotoWithRetry(page, url) {
  let last = 'unknown';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await page.goto(url, { waitUntil: 'commit', timeout: 30_000 });
      await page
        .waitForFunction(() => document.readyState !== 'loading', undefined, { timeout: 5_000 })
        .catch(() => undefined);
      const status = response?.status() ?? 0;
      const html = await page.content();
      const interstitial = INTERSTITIAL_RE.test(html);
      if (ANTI_BOT_STATUS.includes(status) || interstitial) {
        last = `status=${status} interstitial=${interstitial}`;
        console.log(`  attempt ${attempt}/${MAX_ATTEMPTS} blocked (${last})`);
      } else {
        return { status, attempts: attempt };
      }
    } catch (err) {
      last = err.message;
      console.log(`  attempt ${attempt}/${MAX_ATTEMPTS} error: ${err.message}`);
    }
    if (attempt < MAX_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, 5_000 * attempt));
    }
  }
  throw new Error(`blocked after ${MAX_ATTEMPTS} attempts — last: ${last}`);
}

/** Extract structured DOM info from a page */
async function extractDomInfo(page, url) {
  return await page.evaluate((pageUrl) => {
    const forms = Array.from(document.querySelectorAll('form')).map((f, i) => ({
      index: i,
      id: f.id || null,
      action: f.action || null,
      method: f.method || 'get',
      inputs: Array.from(f.querySelectorAll('input, select, textarea')).map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.type || null,
        name: el.name || null,
        id: el.id || null,
        placeholder: el.placeholder || null,
        required: el.required || false,
        selector: el.id
          ? `#${el.id}`
          : el.name
            ? `[name="${el.name}"]`
            : el.tagName.toLowerCase(),
      })),
      buttons: Array.from(f.querySelectorAll('button, [type=submit]')).map((btn) => ({
        tag: btn.tagName.toLowerCase(),
        type: btn.type || null,
        text: btn.textContent?.trim().slice(0, 80) || null,
        selector: btn.id
          ? `#${btn.id}`
          : btn.className
            ? `.${btn.className.split(' ')[0]}`
            : btn.tagName.toLowerCase(),
      })),
    }));

    const pageText = document.documentElement.innerHTML;
    const captchaSignals = {
      hasRecaptchaV2: pageText.includes('g-recaptcha') || pageText.includes('recaptcha/api.js'),
      hasRecaptchaV3: pageText.includes('grecaptcha.execute') || pageText.includes('render='),
      hasHcaptcha: pageText.includes('hcaptcha.com') || pageText.includes('h-captcha'),
      hasTurnstile: pageText.includes('turnstile') || pageText.includes('challenges.cloudflare.com'),
      iframeCount: document.querySelectorAll('iframe').length,
      iframeSrcs: Array.from(document.querySelectorAll('iframe'))
        .map((f) => f.src || '')
        .filter(Boolean),
    };

    // Structural markers only — class names and tags, never card text.
    const resultMarkers = Array.from(
      document.querySelectorAll('[class*="card"],[class*="result"],[class*="listing"],[data-name],article'),
    )
      .slice(0, 25)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        classes: (el.className && el.className.toString ? el.className.toString() : '').slice(0, 120),
        dataAttrs: Array.from(el.attributes)
          .filter((a) => a.name.startsWith('data-'))
          .map((a) => a.name),
      }));

    const landmarks = {
      title: document.title,
      h1: document.querySelector('h1')?.textContent?.trim().slice(0, 120) || null,
      metaRobots: document.querySelector('meta[name=robots]')?.content || null,
      url: pageUrl,
    };

    return { landmarks, forms, captchaSignals, resultMarkers };
  }, url);
}

async function inspectBroker(broker, browser) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Inspecting: ${broker.name}`);
  console.log(`URL: ${broker.optOutUrl}`);
  console.log('='.repeat(60));

  mkdirSync(join(ROOT, broker.id), { recursive: true });

  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });

  const result = {
    broker_id: broker.id,
    name: broker.name,
    opt_out_url: broker.optOutUrl,
    search_url: broker.searchUrl,
    expected_type: broker.expectedType,
    opt_out_page: null,
    search_page: null,
    errors: [],
  };

  // --- Inspect opt-out page ---
  const optOutPage = await context.newPage();
  try {
    console.log(`  → Navigating to opt-out page (max ${MAX_ATTEMPTS} attempts)...`);
    const { status, attempts } = await gotoWithRetry(optOutPage, broker.optOutUrl);
    console.log(`  → Status: ${status} (attempt ${attempts})`);

    const domInfo = await extractDomInfo(optOutPage, broker.optOutUrl);
    result.opt_out_page = {
      status,
      attempts,
      final_url: optOutPage.url(),
      ...domInfo,
    };

    const ssPath = join(ROOT, broker.id, `optout-screenshot.png`);
    await optOutPage.screenshot({ path: ssPath, fullPage: false });

    const html = await optOutPage.content();
    const htmlPath = join(ROOT, broker.id, 'optout-page.html');
    writeFileSync(htmlPath, sanitizeHtml(html), 'utf-8');
    console.log(`  → Saved sanitized HTML: ${htmlPath}`);

    console.log(`\n  Forms found: ${domInfo.forms.length}`);
    for (const form of domInfo.forms) {
      console.log(`    Form #${form.index} (action: ${form.action})`);
      for (const inp of form.inputs) {
        console.log(
          `      Input: ${inp.tag}[type=${inp.type}] name="${inp.name}" id="${inp.id}" selector="${inp.selector}"`,
        );
      }
      for (const btn of form.buttons) {
        console.log(`      Button: "${btn.text}" selector="${btn.selector}"`);
      }
    }
    console.log(`\n  CAPTCHA signals:`, JSON.stringify(domInfo.captchaSignals, null, 2));
  } catch (err) {
    console.error(`  ✗ Opt-out page error: ${err.message}`);
    result.errors.push({ page: 'opt_out', error: err.message });
  } finally {
    await optOutPage.close();
  }

  // --- Inspect search page: STRUCTURE ONLY (never dump live result HTML —
  //     it can contain real people; fixtures are authored from markers) ---
  const searchPage = await context.newPage();
  try {
    console.log(`\n  → Navigating to search page (max ${MAX_ATTEMPTS} attempts)...`);
    const { status, attempts } = await gotoWithRetry(searchPage, broker.searchUrl);
    console.log(`  → Status: ${status} (attempt ${attempts}), URL: ${searchPage.url()}`);

    const domInfo = await extractDomInfo(searchPage, broker.searchUrl);
    result.search_page = {
      status,
      attempts,
      final_url: searchPage.url(),
      ...domInfo,
    };
    console.log(`  → Result markers: ${domInfo.resultMarkers.length} (structure captured, no HTML dumped)`);
  } catch (err) {
    console.error(`  ✗ Search page error: ${err.message}`);
    result.errors.push({ page: 'search', error: err.message });
  } finally {
    await searchPage.close();
  }

  await context.close();
  return result;
}

async function main() {
  const only = process.argv.slice(2);
  const list = only.length ? BROKERS.filter((b) => only.includes(b.id)) : BROKERS;
  console.log(`GhostLedger — Broker Inspection (${list.map((b) => b.id).join(', ')})`);
  console.log('Starting headless Chromium...\n');

  const browser = await chromium.launch({ headless: true });

  const results = [];
  for (const broker of list) {
    try {
      const r = await inspectBroker(broker, browser);
      results.push(r);
    } catch (err) {
      console.error(`Fatal error for ${broker.id}:`, err.message);
      results.push({ broker_id: broker.id, fatal: err.message });
    }
  }

  await browser.close();

  const reportPath = join(__dir, 'inspection-report-phasec.json');
  // Merge by broker_id so partial re-runs keep earlier findings (e.g. dead domains).
  let previous = [];
  try {
    previous = JSON.parse(readFileSync(reportPath, 'utf-8'));
  } catch {
    previous = [];
  }
  const byId = new Map(previous.map((r) => [r.broker_id, r]));
  for (const r of results) byId.set(r.broker_id, r);
  writeFileSync(reportPath, JSON.stringify([...byId.values()], null, 2), 'utf-8');
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Inspection complete. Full report: ${reportPath}`);
  console.log('='.repeat(60));
}

main().catch((err) => {
  console.error('Inspection failed:', err);
  process.exit(1);
});
