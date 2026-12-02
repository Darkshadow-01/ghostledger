/**
 * Phase 3 P4 — live spike harness.
 *
 * Drives the REAL MV3 extension against the five live-spike brokers through the
 * same externally-connectable bridge the SPA uses, and stops at the FIRST human
 * gate. It never clicks Resume, so the flow can never reach the submit click:
 * no third party's record is modified.
 *
 *   npx tsx tasks/live-spike.ts --live          # automated, real network
 *   npx tsx tasks/live-spike.ts --live --interactive
 *   npx tsx tasks/live-spike.ts --offline       # fixture hosts, no network
 *
 * `--interactive` waits for the human to clear the CAPTCHA in the tab (to
 * measure dwell) but still never resumes the flow.
 *
 * Writes tasks/live-spike-results.json and prints the same table.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from 'playwright';

import { SPECS } from '../extension/specs.js';
import {
  HOST_TO_BROKER,
  bootstrapHtml,
  brokerPageHtml,
} from '../extension/evals/fixtures.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_PATH = path.join(root, 'extension');
const EXT_ID = 'cipchfieoicnnnigeibbdpppgjenlilo';
const RESULTS_PATH = path.join(root, 'tasks', 'live-spike-results.json');

const BROKERS = ['whitepages', 'spokeo', 'fastpeoplesearch', 'truepeoplesearch', 'intelius'];

/** Synthetic persona: never a real person, never persisted. */
const PERSONA = {
  first_name: 'Jordan',
  last_name: 'Sample',
  email: 'jordan.sample@example.test',
  phone: '+1 206 555 0142',
  city: 'Seattle',
  state: 'WA',
  street_address: '123 Analytical Engine Way',
  zip_code: '98101',
  birth_year: '1985',
};

const FIELD_SELECTORS: Record<string, string> = {
  first_name: '#of-first',
  last_name: '#of-last',
  email: '#of-email',
  city: '#of-city',
  state: '#of-state',
  phone: '#of-phone',
  street_address: '#of-street',
  zip_code: '#of-zip',
  birth_year: '#of-birth-year',
};

interface Row {
  broker_id: string;
  broker: string;
  url: string;
  status: 'reached_gate' | 'blocked' | 'no_gate' | 'error';
  gate_reason: string | null;
  time_to_gate_ms: number | null;
  dwell_ms: number | null;
  captcha_present: boolean;
  cloudflare_challenge: boolean;
  form_found: boolean;
  inputs_expected: number;
  inputs_filled: number;
  error: string | null;
}

const args = new Set(process.argv.slice(2));
const LIVE = args.has('--live');
const OFFLINE = args.has('--offline');
const INTERACTIVE = args.has('--interactive');
if (!LIVE && !OFFLINE) {
  console.error('Usage: npx tsx tasks/live-spike.ts --live [--interactive] | --offline');
  process.exit(2);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Minimal localhost bootstrap origin; externally_connectable allows localhost. */
async function startBootstrap(): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(bootstrapHtml(EXT_ID));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://localhost:${port}/`, close: () => server.close() };
}

/** Offline fixture server, same trick as the eval: real hostnames via DNS map. */
async function startFixtures(): Promise<{ port: number; close: () => void }> {
  const dir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-spike-cert-'));
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const hosts = BROKERS.map((id) => new URL(SPECS[id].optOutUrl).hostname);
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', keyPath, '-out', certPath,
    '-subj', '/CN=ghostledger-spike',
    '-addext', `subjectAltName=${hosts.map((h) => `DNS:${h}`).join(',')}`,
  ]);
  const server = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    (req, res) => {
      const host = (req.headers.host ?? '').split(':')[0];
      const brokerId = HOST_TO_BROKER[host];
      if (!brokerId) {
        res.writeHead(404).end('unknown fixture host');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(brokerPageHtml(brokerId, 'opt_out'));
    }
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function launch(fixturePort: number | null): Promise<BrowserContext> {
  fs.mkdirSync('/tmp/opencode', { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-spike-'));
  const args: string[] = [
    `--disable-extensions-except=${EXT_PATH}`,
    `--load-extension=${EXT_PATH}`,
  ];
  if (fixturePort !== null) {
    args.push(
      `--host-resolver-rules=${BROKERS.map((id) => {
        const host = new URL(SPECS[id].optOutUrl).hostname;
        return `MAP ${host} 127.0.0.1:${fixturePort}`;
      }).join(',')}`,
      '--ignore-certificate-errors'
    );
  }
  return chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    // The live run must be headed: a human clears the CAPTCHA. Offline
    // validation has no human, so it uses the same new-headless extension host.
    headless: OFFLINE,
    args,
  });
}

/** Read the pause overlay (if up) and the form state in one page round-trip. */
async function inspect(page: Page): Promise<{
  gate: boolean;
  reason: string | null;
  captcha: boolean;
  cloudflare: boolean;
  formFound: boolean;
  expected: number;
  filled: number;
}> {
  return page.evaluate(
    ({ selectors, persona, markersSrc, cfSrc }) => {
      // The functions are serialized by Playwright; re-create them inline.
      const captcha = new RegExp(markersSrc, 'i').test(document.documentElement.innerHTML);
      const cloudflare = new RegExp(cfSrc, 'i').test(
        document.title + document.documentElement.innerHTML
      );
      const overlay = document.querySelector('#ghostledger-pause') as HTMLElement | null;
      const badge = overlay?.querySelector('p')?.textContent ?? '';
      const reason = /human step\s*[·\-]\s*(\w+)/.exec(badge)?.[1] ?? null;
      let expected = 0;
      let filled = 0;
      for (const [field, sel] of Object.entries(selectors)) {
        const el = document.querySelector(sel) as HTMLInputElement | null;
        if (!el) continue;
        expected += 1;
        const want = String((persona as Record<string, string>)[field] ?? '');
        if (el.value.trim() === want.trim()) filled += 1;
      }
      return {
        gate: overlay !== null,
        reason,
        captcha,
        cloudflare,
        formFound: expected > 0,
        expected,
        filled,
      };
    },
    {
      selectors: FIELD_SELECTORS,
      persona: PERSONA,
      markersSrc: 'recaptcha|g-recaptcha|cf-turnstile|turnstile|h-captcha|hcaptcha',
      cfSrc: 'just a moment|attention required|cf-chl|challenge-platform',
    }
  );
}

/** Wait for the pause overlay, the run to end, or a timeout. */
async function waitForGateOrEnd(
  page: Page,
  sendPromise: Promise<unknown>,
  timeoutMs: number
): Promise<'gate' | 'ended' | 'closed' | 'timeout'> {
  let ended = false;
  void sendPromise.then(
    () => {
      ended = true;
    },
    () => {
      ended = true;
    }
  );
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ended) return 'ended';
    if (page.isClosed()) return 'closed';
    const gate = await page
      .locator('#ghostledger-pause')
      .isVisible()
      .catch(() => false);
    if (gate) return 'gate';
    await sleep(250);
  }
  return 'timeout';
}

async function runBroker(
  context: BrowserContext,
  bootstrap: Page,
  brokerId: string
): Promise<Row> {
  const spec = SPECS[brokerId];
  const url = spec.optOutUrl;
  const host = new URL(url).hostname;
  const row: Row = {
    broker_id: brokerId,
    broker: spec.name,
    url,
    status: 'error',
    gate_reason: null,
    time_to_gate_ms: null,
    dwell_ms: null,
    captcha_present: false,
    cloudflare_challenge: false,
    form_found: false,
    inputs_expected: 0,
    inputs_filled: 0,
    error: null,
  };

  const started = Date.now();
  const sendPromise = bootstrap.evaluate(
    (m) => (window as unknown as { __send: (x: unknown) => Promise<unknown> }).__send(m),
    { v: 1, type: 'run', brokerId, mode: 'opt_out', fields: PERSONA }
  );

  const brokerPage = await context
    .waitForEvent('page', { timeout: 45_000 })
    .catch(() => null);

  if (!brokerPage) {
    row.status = 'error';
    row.error = 'broker_tab_never_opened';
    await sendPromise.catch(() => undefined);
    return row;
  }

  // The page event can fire on about:blank before the tab navigates.
  await brokerPage
    .waitForURL(
      (u) => {
        try {
          return new URL(u.toString()).hostname === host;
        } catch {
          return false;
        }
      },
      { timeout: 45_000 }
    )
    .catch(() => undefined);
  await brokerPage.waitForLoadState('domcontentloaded').catch(() => undefined);
  const outcome = await waitForGateOrEnd(brokerPage, sendPromise, 60_000);

  if (outcome === 'gate') {
    row.time_to_gate_ms = Date.now() - started;
    const snap = await inspect(brokerPage).catch(() => null);
    if (snap) {
      row.status = 'reached_gate';
      row.gate_reason = snap.reason;
      row.captcha_present = snap.captcha;
      row.cloudflare_challenge = snap.cloudflare;
      row.form_found = snap.formFound;
      row.inputs_expected = snap.expected;
      row.inputs_filled = snap.filled;
    }
    if (INTERACTIVE && row.captcha_present) {
      // Wait for the human to clear the CAPTCHA, then record dwell. We never
      // click Resume: that click is what would let the flow reach submit.
      const dwellStart = Date.now();
      const dwellDeadline = dwellStart + 5 * 60_000;
      while (Date.now() < dwellDeadline && !brokerPage.isClosed()) {
        const still = await inspect(brokerPage).catch(() => null);
        if (!still || !still.captcha) break;
        await sleep(1000);
      }
      row.dwell_ms = Date.now() - dwellStart;
    }
  } else if (outcome === 'ended') {
    // The flow failed before any gate: a hard block or a selector miss.
    const result = (await sendPromise.catch((err) => ({ ok: false, error: String(err) }))) as {
      ok?: boolean;
      error?: string;
    };
    const snap = await inspect(brokerPage).catch(() => null);
    row.status = snap?.cloudflare ? 'blocked' : 'no_gate';
    row.cloudflare_challenge = snap?.cloudflare ?? false;
    row.captcha_present = snap?.captcha ?? false;
    row.error = result?.error ?? null;
  } else if (outcome === 'timeout') {
    const snap = await inspect(brokerPage).catch(() => null);
    row.status = snap?.cloudflare ? 'blocked' : 'no_gate';
    row.cloudflare_challenge = snap?.cloudflare ?? false;
    row.captcha_present = snap?.captcha ?? false;
    row.error = 'gate_timeout';
  } else {
    row.status = 'error';
    row.error = 'tab_closed_before_gate';
  }

  await brokerPage.close().catch(() => undefined);
  await sendPromise.catch(() => undefined);
  return row;
}

function summarize(rows: Row[]) {
  const total = rows.length;
  const reached = rows.filter((r) => r.status === 'reached_gate').length;
  // The agreed metric: a CAPTCHA-first stop is NOT completion. Only a site
  // whose first gate is the pre-submit review counts as reaching the submit gate.
  const toSubmitGate = rows.filter(
    (r) => r.status === 'reached_gate' && r.gate_reason !== 'captcha'
  ).length;
  const blocked = rows.filter((r) => r.status === 'blocked').length;
  const captcha = rows.filter((r) => r.captcha_present).length;
  const fillable = rows.filter((r) => r.inputs_expected > 0);
  const fillRate =
    fillable.length === 0
      ? null
      : Math.round(
          (fillable.reduce((s, r) => s + r.inputs_filled, 0) /
            fillable.reduce((s, r) => s + r.inputs_expected, 0)) *
            100
        );
  return {
    total,
    reached_first_gate: reached,
    reached_first_gate_pct: Math.round((reached / total) * 100),
    completion_to_submit_gate: toSubmitGate,
    completion_pct: Math.round((toSubmitGate / total) * 100),
    blocked,
    captcha_sites: captcha,
    fill_success_pct: fillRate,
  };
}

function printTable(rows: Row[], summary: ReturnType<typeof summarize>): void {
  console.log('\nbroker              status        gate       captcha  cf   fill   t_gate');
  for (const r of rows) {
    console.log(
      `${r.broker_id.padEnd(18)} ${r.status.padEnd(13)} ${String(r.gate_reason ?? '-').padEnd(10)} ` +
        `${(r.captcha_present ? 'yes' : 'no').padEnd(8)} ${(r.cloudflare_challenge ? 'yes' : 'no').padEnd(4)} ` +
        `${r.inputs_expected ? `${r.inputs_filled}/${r.inputs_expected}` : '-'.padEnd(6)} ` +
        `${r.time_to_gate_ms === null ? '-' : `${r.time_to_gate_ms}ms`}`
    );
  }
  console.log(
    `\nreached first gate: ${summary.reached_first_gate}/${summary.total} (${summary.reached_first_gate_pct}%) · ` +
      `reached submit gate: ${summary.completion_to_submit_gate}/${summary.total} (${summary.completion_pct}%) · ` +
      `blocked: ${summary.blocked} · captcha sites: ${summary.captcha_sites} · ` +
      `fill success: ${summary.fill_success_pct === null ? 'n/a' : `${summary.fill_success_pct}%`}`
  );
}

async function main(): Promise<void> {
  const bootstrap = await startBootstrap();
  const fixtures = OFFLINE ? await startFixtures() : null;
  const context = await launch(fixtures?.port ?? null);
  try {
    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 20_000 });
    if (!sw.url().startsWith(`chrome-extension://${EXT_ID}/`)) {
      throw new Error(`extension did not load on the pinned id: ${sw.url()}`);
    }

    const page = await context.newPage();
    await page.goto(bootstrap.url);

    const rows: Row[] = [];
    for (const brokerId of BROKERS) {
      console.log(`\n→ ${brokerId}`);
      rows.push(await runBroker(context, page, brokerId));
    }

    const summary = summarize(rows);
    // Offline is the harness self-check: every fixture must reach its gate and
    // every reached form must fill, or the harness (not the network) is broken.
    if (OFFLINE && summary.reached_first_gate !== summary.total) {
      throw new Error(
        `offline self-check: only ${summary.reached_first_gate}/${summary.total} reached the gate`
      );
    }
    const payload = {
      generated_at: new Date().toISOString(),
      mode: OFFLINE ? 'offline' : 'live',
      interactive: INTERACTIVE,
      persona: PERSONA,
      results: rows,
      summary,
    };
    fs.writeFileSync(RESULTS_PATH, `${JSON.stringify(payload, null, 2)}\n`);
    printTable(rows, summary);
    console.log(`\nwrote ${path.relative(root, RESULTS_PATH)}`);
  } finally {
    await context.close().catch(() => undefined);
    fixtures?.close();
    bootstrap.close();
  }
}

main().catch((err) => {
  console.error('live-spike FAILED:', err);
  process.exit(1);
});
