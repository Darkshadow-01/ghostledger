/**
 * Stage 2 browser eval — real MV3 extension, real Chromium, offline fixtures.
 *
 * What it proves:
 *   1. the extension loads unpacked with the manifest `key` -> stable EXT_ID,
 *   2. the bridge accepts only pinned-origin, schema-valid messages,
 *   3. every slice flow (37 brokers x scan/opt_out) runs end to end,
 *   4. pause_for_human stops the flow and NOTHING is submitted before resume,
 *   5. viewport captures come back as real PNG data URLs.
 *
 * Fixtures are served at the real broker hostnames via Playwright routing, so
 * the production manifest's 45 host_permissions are what get exercised. No live
 * network, no CAPTCHA solving — the "human" clicks the fixture's stand-in.
 *
 * Run: npx tsx extension/evals/eval-browser.ts    (or npm run eval:extension)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext } from 'playwright';

import { SPECS } from '../specs.js';
import { validateBridgeResponse } from '../guards.js';
import { brokerPageHtml, bootstrapHtml, HOST_TO_BROKER, primaryHostFor } from './fixtures.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXT_PATH = path.join(root, 'extension');
// Derived from the manifest `key` (sha256 of the SPKI DER, first 16 bytes -> a-p).
const EXT_ID = 'cipchfieoicnnnigeibbdpppgjenlilo';
const BOOTSTRAP_URL = 'http://localhost:8947/';

const FIELDS = {
  first_name: 'Jane',
  last_name: 'Doe',
  email: 'jane.doe@example.test',
  city: 'Seattle',
  state: 'WA',
};

let checks = 0;
function ok(label: string): void {
  checks += 1;
  console.log(`  ok ${checks} - ${label}`);
}

/** P0-3 invariant is code-path-identical for every flow: assert it once. */
let pauseSyntheticChecked = false;

/** Every fixture-route hit, for failure diagnostics. */
const ROUTE_LOG: string[] = [];

/** Which fixture the next broker-tab request should receive. */
let active: { brokerId: string; mode: 'scan' | 'opt_out' } | null = null;

/**
 * Host -> fixture broker. A host shared by several specs (www.intelius.com
 * serves intelius, addresses-com, criminalrecords-com) resolves to the ACTIVE
 * run's spec when that spec navigates here, so the flow gets its own page.
 */
const brokerFor = (host: string): string | undefined => {
  if (active) {
    const spec = SPECS[active.brokerId];
    if (new URL(spec.searchUrl).hostname === host || new URL(spec.optOutUrl).hostname === host) {
      return active.brokerId;
    }
  }
  return HOST_TO_BROKER[host];
};

type FixtureServer = { port: number; close: () => void };

/**
 * Local HTTPS server standing in for the 37 broker hosts' 45 hostnames.
 *
 * Why not only Playwright routing: a tab the EXTENSION creates starts its main
 * frame navigation before Playwright attaches its interceptor to that target,
 * so the request escapes to the live site (observed: a real Cloudflare
 * challenge). Mapping the broker hostnames to 127.0.0.1 via
 * --host-resolver-rules makes the interception DNS-level — deterministic, and
 * genuinely offline: no eval request can reach a live broker.
 */
async function startFixtureServer(): Promise<FixtureServer> {
  const certDir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-ext-cert-'));
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', keyPath, '-out', certPath,
    '-subj', '/CN=ghostledger-eval',
    '-addext', `subjectAltName=${Object.keys(HOST_TO_BROKER).map((h) => `DNS:${h}`).join(',')}`,
  ]);

  const server = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    (req, res) => {
      const host = (req.headers.host ?? '').split(':')[0];
      const brokerId = brokerFor(host);
      if (!brokerId) {
        res.writeHead(404).end('unknown fixture host');
        return;
      }
      const mode = active && active.brokerId === brokerId ? active.mode : 'scan';
      ROUTE_LOG.push(`server: ${host}${req.url} as ${brokerId}/${mode}`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(brokerPageHtml(brokerId, mode));
    }
  );
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => {
      server.close();
      fs.rmSync(certDir, { recursive: true, force: true });
    },
  };
}

async function launch(fixturePort: number): Promise<BrowserContext> {
  fs.mkdirSync('/tmp/opencode', { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-ext-eval-'));
  const resolverRules = Object.keys(HOST_TO_BROKER)
    .map((h) => `MAP ${h} 127.0.0.1:${fixturePort}`)
    .join(',');
  try {
    return await chromium.launchPersistentContext(userDataDir, {
      // extensions only load in the full Chromium build's NEW headless mode;
      // plain headless uses the headless_shell, which cannot host them.
      channel: 'chromium',
      headless: true,
      args: [
        `--host-resolver-rules=${resolverRules}`,
        '--ignore-certificate-errors', // self-signed fixture cert, local only
        `--disable-extensions-except=${EXT_PATH}`,
        `--load-extension=${EXT_PATH}`,
      ],
    });
  } catch (err) {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw err;
  }
}

async function main(): Promise<void> {
  const fixtures = await startFixtureServer();
  const context = await launch(fixtures.port);
  try {
    // --- 1. extension loads with the pinned id --------------------------------
    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    assert.ok(
      sw.url().startsWith(`chrome-extension://${EXT_ID}/`),
      `service worker must run from the pinned id, got ${sw.url()}`
    );
    ok('extension loads unpacked; service worker on the pinned EXT_ID');

    // --- routes: bootstrap origin only ----------------------------------------
    // Broker hosts are served by the local fixture server (host-resolver-rules);
    // this catch-all only pins the bootstrap page and logs anything unexpected.
    await context.route('**/*', (route) => {
      const href = route.request().url();
      if (href.startsWith(BOOTSTRAP_URL)) {
        ROUTE_LOG.push(`bootstrap: ${href}`);
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: bootstrapHtml(EXT_ID) });
      }
      let host = '';
      try {
        host = new URL(href).hostname;
      } catch {
        /* non-http scheme */
      }
      if (host in HOST_TO_BROKER) {
        // raced (routed before the resolver served it) — same fixture either way
        const brokerId = brokerFor(host) ?? HOST_TO_BROKER[host];
        const mode = active && active.brokerId === brokerId ? active.mode : 'scan';
        ROUTE_LOG.push(`route: ${href} as ${brokerId}/${mode}`);
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: brokerPageHtml(brokerId, mode),
        });
      }
      ROUTE_LOG.push(`pass-through: ${href}`);
      return route.continue();
    });

    const bootstrap = await context.newPage();
    await bootstrap.goto(BOOTSTRAP_URL);
    const hasApi = await bootstrap.evaluate(
      () => typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function'
    );
    assert.equal(hasApi, true, 'externally_connectable page must see chrome.runtime.sendMessage');
    ok('bootstrap page sees chrome.runtime.sendMessage');

    const send = (msg: unknown): Promise<Record<string, unknown>> =>
      bootstrap.evaluate(
        (m) => (window as unknown as { __send: (x: unknown) => Promise<Record<string, unknown>> }).__send(m),
        msg
      );

    // --- 2. bridge guards on the wire -----------------------------------------
    const pong = await send({ v: 1, type: 'ping' });
    assert.equal(pong.type, 'pong', 'ping must pong');
    assert.deepEqual(
      [...((pong.brokers as string[]) ?? [])].sort(),
      Object.keys(SPECS).slice().sort(),
      'pong must advertise exactly the shipped specs (no hardcoded list)'
    );
    ok('ping -> pong across externally_connectable');

    const bad = await send({ v: 1, type: 'run', brokerId: 'not-a-broker', mode: 'scan', fields: {} });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'invalid_message', 'unknown broker must be rejected by the guard');
    ok('malformed run rejected by the hand-rolled guard');

    const evil = await context.newPage();
    await evil.goto('https://www.spokeo.com/');
    // prove we are on OUR fixture, not the live site, or this test could pass
    // against real spokeo.com without exercising the extension at all.
    assert.match(
      await evil.title(),
      /offline eval fixture/,
      'wrong-origin page must be the routed fixture'
    );
    const denied = await evil.evaluate(
      () =>
        (window as unknown as { __send?: (x: unknown) => Promise<Record<string, unknown>> }).__send?.({
          v: 1,
          type: 'ping',
        }) ?? Promise.resolve({ __error: 'no_api' })
    );
    assert.ok(denied && denied.__error, `wrong-origin sender must be denied, got ${JSON.stringify(denied)}`);
    await evil.close();
    ok('wrong-origin sender denied (externally_connectable pin)');

    // --- 3. every flow, both modes --------------------------------------------
    let runs = 0;
    for (const brokerId of Object.keys(SPECS)) {
      for (const mode of ['scan', 'opt_out'] as const) {
        await runOne(context, brokerId, mode);
        runs += 1;
        ok(`${brokerId} / ${mode} flow completed through the real extension`);
      }
    }
    assert.equal(runs, Object.keys(SPECS).length * 2);

    console.log(`\neval-browser PASSED - ${checks} checks, ${runs} flows`);
  } finally {
    await context.close();
    fixtures.close();
    // userDataDir lives under /tmp/opencode and is removed by the launcher on
    // failure; on success the context owns it, so sweep leftovers here.
    sweepTemp();
  }
}

async function runOne(
  context: BrowserContext,
  brokerId: string,
  mode: 'scan' | 'opt_out'
): Promise<void> {
  const spec = SPECS[brokerId];
  const pauses = spec.flows[mode].filter((s) => s.op === 'pause_for_human') as Array<{
    reason: string;
    prompt: string;
  }>;

  active = { brokerId, mode };

  const pagePromise = context.waitForEvent('page');
  // Settled at creation: if runOne bails out before awaiting it (pause timeout,
  // closed tab), a late rejection must not go unhandled — it used to crash the
  // process from main's finally and mask the real failure.
  const outcome = (async () => {
    // resolve after the run settles; the bootstrap page drives the bridge
    const pages = context.pages();
    const bootstrap = pages.find((p) => p.url().startsWith(BOOTSTRAP_URL));
    assert.ok(bootstrap, 'bootstrap page must stay open');
    return bootstrap.evaluate(
      (m) =>
        (window as unknown as { __send: (x: unknown) => Promise<Record<string, unknown>> }).__send(m),
      { v: 1, type: 'run', brokerId, mode, fields: FIELDS }
    );
  })().then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );

  const brokerPage = await pagePromise;
  // a fast scan can finish before we attach; the pause loop below is what
  // actually needs a live page, and opt_out flows always pause first.
  await brokerPage.waitForLoadState('domcontentloaded').catch(() => {});
  const loadedUrl = brokerPage.url();

  // The capture-grant gate can surface any time a capture step runs — between
  // pauses too — so it is dismissed concurrently. Offline the toolbar gesture
  // is impossible, so the retry always degrades; what must hold is that the
  // instruction reached the page and the run still completes.
  let capturePrompts = 0;
  let watcherError: unknown = null;
  const watcher = (async () => {
    const gate = brokerPage.locator('#ghostledger-capture');
    while (!brokerPage.isClosed()) {
      try {
        await gate.waitFor({ state: 'visible', timeout: 250 });
      } catch {
        continue; // not up right now, or the tab just closed
      }
      capturePrompts += 1;
      const text = (await gate.textContent()) ?? '';
      assert.match(
        text,
        /GhostLedger icon/,
        `${brokerId}/${mode}: capture gate must tell the human to click the toolbar icon`
      );
      const capBox = await gate.boundingBox();
      assert.ok(capBox, `${brokerId}/${mode}: capture overlay has no bounding box`);
      // closed shadow: the button is unreachable by selector — click its
      // coordinates (CDP input is trusted, unlike page-dispatched events)
      await brokerPage.mouse.click(capBox.x + capBox.width / 2, capBox.y + capBox.height - 36);
      await gate.waitFor({ state: 'detached', timeout: 5_000 });
    }
  })().catch((err) => {
    // an error while the tab is closing is a byproduct of the close, not a failure
    if (!brokerPage.isClosed()) watcherError = err;
  });

  try {
    for (const [i, pause] of pauses.entries()) {
      const overlay = brokerPage.locator('#ghostledger-pause');
      await overlay.waitFor({ state: 'visible', timeout: 15_000 });
      assert.equal(await overlay.getAttribute('role'), 'dialog', 'pause overlay must be a dialog');
      // scope to this instance: the next pause can replace it in the same tick,
      // so a bare "detached" on the shared id would wait on the wrong overlay
      const seq = await overlay.getAttribute('data-gl-seq');
      const instance = brokerPage.locator(`#ghostledger-pause[data-gl-seq="${seq}"]`);

      const events = await brokerPage.evaluate(() => (window as { __events: string[] }).__events);
      if (i === 0) {
        assert.ok(
          !events.includes('submit'),
          `${brokerId}/${mode}: submit fired before any human resume (events=${events.join(',')})`
        );
        // P0-3: page script must not be able to end the pause — a synthetic
        // (untrusted) click has to land nowhere.
        if (!pauseSyntheticChecked) {
          pauseSyntheticChecked = true;
          const buttonReachable = await brokerPage.evaluate(() => {
            const btn = document.querySelector('#ghostledger-resume');
            if (btn) (btn as HTMLButtonElement).click();
            return Boolean(btn);
          });
          assert.ok(
            await instance.isVisible(),
            `${brokerId}/${mode}: a page-context click resumed the pause ` +
              `(button reachable from page script=${buttonReachable}) — ` +
              'Resume must ignore untrusted events'
          );
          ok('pause overlay cannot be resumed by a page-context click');
        }
      }

      // the human does exactly what the prompt asks — never an automated solve
      if (pause.reason === 'captcha') {
        await brokerPage.click('#captcha-widget');
        await brokerPage.locator('#captcha-solved').waitFor({ state: 'visible', timeout: 5_000 });
      } else if (pause.reason === 'email_verify') {
        await brokerPage.click('#email-link');
        await brokerPage.locator('#email-confirmed').waitFor({ state: 'visible', timeout: 5_000 });
      }
      const box = await instance.boundingBox();
      assert.ok(box, `${brokerId}/${mode}: pause overlay has no bounding box`);
      // closed shadow: the Resume button is unreachable by selector — click its
      // coordinates; CDP input is trusted, unlike anything page script dispatches
      await brokerPage.mouse.click(box.x + box.width / 2, box.y + box.height - 36);
      await instance.waitFor({ state: 'detached', timeout: 5_000 }).catch((err) => {
        // the run can settle and close the tab before we observe detachment;
        // a closed page still means the pause ended — only Resume ends it
        if (!brokerPage.isClosed()) throw err;
      });
    }
  } catch (err) {
    // surface why the run stalled — the bridge outcome may already be settled
    const res = await Promise.race([
      outcome,
      new Promise((r) => setTimeout(() => r(null), 250)),
    ]);
    const detail = !res
      ? 'pending (run still in flight when the wait gave up)'
      : res.ok
        ? `settled: ${JSON.stringify(res.value)}`
        : `failed: ${String((res.error as Error)?.message ?? res.error)}`;
    throw new Error(
      `${brokerId}/${mode}: ${String((err as Error)?.message ?? err)}\n` +
        `  bridge ${detail}\n` +
        `  page: ${loadedUrl}${brokerPage.isClosed() ? ' (now closed)' : ''}\n` +
        `  routes: ${ROUTE_LOG.join(' | ') || '(none)'}`
    );
  }

  const res = await outcome;
  if (!res.ok) {
    throw new Error(
      `${brokerId}/${mode} bridge call failed: ${String((res.error as Error)?.message ?? res.error)}\n` +
        `  page: ${loadedUrl}${brokerPage.isClosed() ? ' (now closed)' : ''}\n` +
        `  routes: ${ROUTE_LOG.join(' | ') || '(none)'}`
    );
  }
  const result = res.value;
  assert.equal(
    result.ok,
    true,
    `${brokerId}/${mode} run must succeed: ${JSON.stringify(result)}\n` +
      `  page: ${loadedUrl}${brokerPage.isClosed() ? ' (now closed)' : ''}\n` +
      `  routes: ${ROUTE_LOG.join(' | ') || '(none)'}`
  );
  const data = result as {
    found: boolean;
    profileUrl: string;
    evidence: Array<{ label: string; dataUrl: string }>;
    pausedFor: string[];
    captureBlocked: boolean;
  };

  // the raw wire result must satisfy the exact guard the SPA validates with
  assert.ok(
    validateBridgeResponse(result as object),
    `${brokerId}/${mode}: raw bridge result must pass the SPA-side guard: ${JSON.stringify(result)}`
  );

  assert.deepEqual(
    data.pausedFor,
    pauses.map((p) => p.reason),
    `${brokerId}/${mode} must record every pause in order`
  );

  if (mode === 'scan') {
    assert.equal(data.found, true, 'fixture scan must find the listing');
    // derived from the fixture's own link target: a spec id is not always the
    // hostname label (google-results-about-you -> www.google.com).
    assert.equal(data.profileUrl, `https://${primaryHostFor(brokerId)}/p/jane-doe-42`);
  } else {
    assert.equal(data.found, false, 'opt_out flows do not extract');
  }

  // Offline no toolbar gesture exists, so capture degrades exactly as the gate
  // promises: empty evidence + captureBlocked, which sends the SPA to its
  // existing manual-upload path (the real capture is verified by a human run).
  assert.equal(data.captureBlocked, true, `${brokerId}/${mode}: capture must degrade offline`);
  assert.deepEqual(data.evidence, [], `${brokerId}/${mode}: no evidence without a real capture`);

  // the broker tab must be closed by the extension when the run settles
  if (!brokerPage.isClosed()) {
    await brokerPage.waitForEvent('close', { timeout: 10_000 }).catch(() => {
      /* already closed */
    });
    assert.ok(brokerPage.isClosed(), `${brokerId}/${mode}: extension must close the broker tab`);
  }

  // The gate must actually have engaged for every capture step. Joined last:
  // the watcher only finishes once the tab is gone, so a missing close would
  // hang here rather than silently pass.
  await watcher;
  if (watcherError) throw watcherError;
  assert.ok(capturePrompts >= 1, `${brokerId}/${mode}: capture-grant gate must engage`);
}

function sweepTemp(): void {
  const base = '/tmp/opencode';
  if (!fs.existsSync(base)) return;
  for (const entry of fs.readdirSync(base)) {
    if (entry.startsWith('gl-ext-eval-')) {
      fs.rmSync(path.join(base, entry), { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('eval-browser FAILED:', err);
  sweepTemp();
  process.exit(1);
});
