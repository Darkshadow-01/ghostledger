/**
 * Stage 2 mocked-offline MV3 E2E (plan rule 4) — SPA + real extension +
 * broker fixtures + record state transition + hash-chained ledger, zero live
 * network.
 *
 * Loads the BUILT SPA (temp-DB server, NODE_ENV=production) and the REAL
 * unpacked extension into one Chromium (`channel: 'chromium'`), maps all 5
 * broker hostnames to a local HTTPS fixture server via `--host-resolver-rules`
 * (DNS-level interception — an extension-created tab cannot escape to a live
 * site), then drives the assisted path end to end:
 *
 *   SPA-origin ping -> extension advertises its spec brokers (control broker
 *   NOT among them) -> PauseModal renders the assisted button only for slice
 *   brokers -> Run Assisted Check -> fixture pauses worked in the tab ->
 *   capture gate prompt -> captureBlocked -> Stage-1 upload fallback
 *   (setInputFiles) -> Continue -> found / awaiting_email state transition ->
 *   Before -> After evidence pair with both SHA-256s -> ledger re-verifies
 *   across the new entries -> error budget all zero.
 *
 * The assisted UI is on by default (the extension must still answer `ping`); this
 * suite builds once more with `VITE_EXPERIMENTAL_EXTENSION=1` so the environment
 * is explicit:
 *
 *   VITE_EXPERIMENTAL_EXTENSION=1 npm run build
 *   npx tsx tasks/e2e-stage2-extension.ts
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { EXTENSION_ID } from '../src/lib/extension.ts';
import { brokerPageHtml, HOST_TO_BROKER } from '../extension/evals/fixtures.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_PATH = path.join(projectRoot, 'extension');
// Distinct from unit (8900-8959); offset off e2e-stage1's pid pick.
const PORT = 8960 + ((process.pid + 11) % 30);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `e2e-ext-${process.pid}@ghostledger.test`;
const PASSWORD = 'correct-horse-battery';

const dataDir = path.join('/tmp/opencode', `gl-e2e-ext-${process.pid}`);
const dbPath = path.join(dataDir, 'e2e.db');
const uploadDir = path.join(dataDir, 'uploads');

let server: ChildProcess | null = null;
let profileDir: string | null = null;

function stopServer(): void {
  if (server && server.exitCode === null) server.kill('SIGTERM');
  server = null;
}

let steps = 0;
function step(label: string): void {
  steps += 1;
  console.log(`  ${String(steps).padStart(2, ' ')}. ${label}`);
}

/** 1x1 PNG — the upload-fallback proof file the human would attach. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** Which fixture the next broker-tab request receives (set before each run). */
let active: { brokerId: string; mode: 'scan' | 'opt_out' } | null = null;

/** Fixture requests, dumped when a wait fails (proves which mode was served). */
const fixtureLog: string[] = [];

type FixtureServer = { port: number; close: () => void };

/** Local HTTPS server standing in for the 37 broker hosts (see eval-browser). */
async function startFixtureServer(): Promise<FixtureServer> {
  const certDir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-e2e-ext-cert-'));
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', keyPath, '-out', certPath,
    '-subj', '/CN=ghostledger-e2e-ext',
    '-addext', `subjectAltName=${Object.keys(HOST_TO_BROKER).map((h) => `DNS:${h}`).join(',')}`,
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
      const mode = active && active.brokerId === brokerId ? active.mode : 'scan';
      fixtureLog.push(`${host}${req.url} as ${brokerId}/${mode}`);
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
  profileDir = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-e2e-ext-profile-'));
  const resolverRules = Object.keys(HOST_TO_BROKER)
    .map((h) => `MAP ${h} 127.0.0.1:${fixturePort}`)
    .join(',');
  try {
    return await chromium.launchPersistentContext(profileDir, {
      // extensions only load in the full Chromium build's NEW headless mode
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
    fs.rmSync(profileDir, { recursive: true, force: true });
    profileDir = null;
    throw err;
  }
}

/**
 * Works one broker tab the way the human prompt instructs: pauses are resumed
 * IN THE TAB (the fixture's captcha/email stand-ins are what a human performs
 * there — never an automated solve), the capture gate's "click the GhostLedger
 * icon, then Resume" is acknowledged, and the loop keeps running because the
 * flow interleaves captures with pauses — the gate is NOT the last step.
 * Headless has no toolbar gesture, so each retry fails and the run degrades to
 * captureBlocked — the exact offline outcome the SPA's upload fallback gates on.
 * Ends when the extension closes the tab.
 */
async function workTab(brokerPage: Page): Promise<void> {
  console.log(`    workTab: start ${brokerPage.url()}`);
  for (;;) {
    if (brokerPage.isClosed()) return;
    // whatever comes next: a pause, a capture gate, or the tab closing
    const next = await Promise.race([
      brokerPage
        .locator('#ghostledger-pause')
        .waitFor({ state: 'visible', timeout: 4_000 })
        .then(() => 'pause' as const)
        .catch(() => null),
      brokerPage
        .locator('#ghostledger-capture')
        .waitFor({ state: 'visible', timeout: 4_000 })
        .then(() => 'gate' as const)
        .catch(() => null),
      brokerPage
        .waitForEvent('close', { timeout: 4_000 })
        .then(() => 'close' as const)
        .catch(() => null),
    ]);
    if (next === 'close' || brokerPage.isClosed()) {
      console.log('    workTab: tab closed, done');
      return;
    }
    if (next === 'gate') {
      const gate = brokerPage.locator('#ghostledger-capture');
      assert.match(
        (await gate.textContent()) ?? '',
        /GhostLedger icon/,
        'capture gate must tell the human to click the toolbar icon'
      );
      const capBox = await gate.boundingBox();
      assert.ok(capBox, 'capture overlay has no bounding box');
      // closed shadow: the button is unreachable by selector — click its
      // coordinates (CDP input is trusted, unlike page-dispatched events)
      await brokerPage.mouse.click(capBox.x + capBox.width / 2, capBox.y + capBox.height - 36);
      await gate.waitFor({ state: 'detached', timeout: 5_000 }).catch((err) => {
        if (!brokerPage.isClosed()) throw err;
      });
      console.log('    workTab: capture gate acknowledged');
      continue;
    }
    if (next !== 'pause') continue; // idle tick

    // scope to this instance: the next pause can replace it in the same tick
    const overlay = brokerPage.locator('#ghostledger-pause');
    const seq = await overlay.getAttribute('data-gl-seq');
    const instance = brokerPage.locator(`#ghostledger-pause[data-gl-seq="${seq}"]`);
    const text = (await instance.textContent()) ?? '';
    // badge and prompt run together in textContent ("· captcha" + "Solve…"),
    // so match the known reasons explicitly instead of \w+
    const reason = /human step · (captcha|email_verify|review)/.exec(text)?.[1] ?? '';
    console.log(`    workTab: pause seq=${seq} reason=${reason}`);
    if (reason === 'captcha') {
      await brokerPage.click('#captcha-widget');
      await brokerPage.locator('#captcha-solved').waitFor({ state: 'visible', timeout: 5_000 });
    } else if (reason === 'email_verify') {
      await brokerPage.click('#email-link');
      await brokerPage.locator('#email-confirmed').waitFor({ state: 'visible', timeout: 5_000 });
    }
    const box = await instance.boundingBox();
    assert.ok(box, 'pause overlay has no bounding box');
    // closed shadow: the Resume button is unreachable by selector — click its
    // coordinates; CDP input is trusted, unlike anything page script dispatches
    await brokerPage.mouse.click(box.x + box.width / 2, box.y + box.height - 36);
    await instance.waitFor({ state: 'detached', timeout: 5_000 }).catch((err) => {
      // the run can settle and close the tab before we observe detachment
      if (!brokerPage.isClosed()) throw err;
    });
    console.log(`    workTab: resumed seq=${seq}`);
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(uploadDir, { recursive: true });
  const pngPath = path.join(uploadDir, 'assisted-proof.png');
  fs.writeFileSync(pngPath, Buffer.from(PNG_BASE64, 'base64'));

  const fixtures = await startFixtureServer();

  // --- SPA: built dist + temp DB, torn down in finally --------------------------
  server = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      APP_URL: BASE,
      DB_PATH: dbPath,
      MAIL_OUTBOX_PATH: path.join(dataDir, 'outbox.ndjson'),
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout?.on('data', (c: Buffer) => (serverLog += c.toString()));
  server.stderr?.on('data', (c: Buffer) => (serverLog += c.toString()));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never ready:\n${serverLog}`);
    await new Promise((r) => setTimeout(r, 300));
  }

  const context = await launch(fixtures.port);
  try {
    // The assisted UI is compiled out by default. Build it here so this suite
    // cannot silently depend on an out-of-band build and time out later.
    execFileSync('npm', ['run', 'build'], {
      cwd: projectRoot,
      env: { ...process.env, VITE_EXPERIMENTAL_EXTENSION: '1' },
      stdio: 'ignore',
    });

    const page = context.pages()[0] ?? (await context.newPage());

    // --- error collectors (asserted empty at the end) ---------------------------
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__glsUnhandled = [] as string[];
      w.__glsCsp = [] as string[];
      window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
        (w.__glsUnhandled as string[]).push(String(e.reason));
      });
      window.addEventListener('securitypolicyviolation', (e: SecurityPolicyViolationEvent) => {
        (w.__glsCsp as string[]).push(`${e.violatedDirective} ${e.blockedURI}`);
      });
    });
    const readWindowArray = (name: string): Promise<string[]> =>
      page.evaluate((n) => ((window as unknown as Record<string, unknown>)[n] as string[]) ?? [], name);

    // --- 1. extension reachable from the SPA origin ----------------------------
    step('SPA-origin ping: extension advertises its specs (control broker absent)');
    await page.goto(BASE, { waitUntil: 'networkidle' });
    // Record every bridge response (and lastError) the SPA's callback receives —
    // the one fact a stuck assisted run cannot otherwise reveal.
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown> & {
        chrome?: { runtime?: Record<string, unknown> };
      };
      const runtime = w.chrome?.runtime;
      if (!runtime || typeof runtime.sendMessage !== 'function') return;
      const original = runtime.sendMessage.bind(runtime);
      const log: unknown[] = [];
      w.__bridgeLog = log;
      runtime.sendMessage = ((
        id: string,
        msg: unknown,
        cb: (resp: unknown) => void
      ) => {
        original(id, msg, (resp: unknown) => {
          const lastError = (runtime as { lastError?: { message?: string } }).lastError;
          log.push({ msg, resp: resp ?? null, lastError: lastError?.message ?? null });
          cb(resp);
        });
      }) as typeof runtime.sendMessage;
    });
    const brokers = await page.evaluate(
      (extId) =>
        new Promise<unknown>((resolve) => {
          const chrome = (window as unknown as { chrome?: { runtime?: unknown } }).chrome;
          const runtime = chrome?.runtime as
            | {
                sendMessage?: (
                  id: string,
                  msg: unknown,
                  cb: (resp: unknown) => void
                ) => void;
              }
            | undefined;
          if (!runtime?.sendMessage) return resolve(null);
          runtime.sendMessage(extId, { v: 1, type: 'ping' }, (resp) => resolve(resp));
        }),
      EXTENSION_ID
    ) as { brokers?: string[] } | null;
    assert.ok(brokers?.brokers, 'ping must pong from the pinned extension id');
    assert.ok(
      brokers.brokers.includes('peoplefinders'),
      `slice broker must be advertised, got ${JSON.stringify(brokers.brokers)}`
    );
    assert.ok(
      // quora is verified (visible in the dashboard by default) but outside the
      // extension slice — a control that isolates "not advertised" from "hidden".
      !brokers.brokers.includes('quora'),
      'control broker must NOT be advertised (button is spec-driven, not hardcoded)'
    );

    // --- 2. signup -> recovery key -> onboarding -> dashboard -------------------
    step('signup -> one-time recovery key -> onboarding -> dashboard');
    await page.locator('button[type="button"]:has-text("Create account")').click();
    await page.locator('#signup-email').waitFor();
    await page.locator('#signup-email').fill(EMAIL);
    await page.locator('#signup-password').fill(PASSWORD);
    await page.locator('label:has-text("I agree to the") input[type="checkbox"]').check();
    await page.locator('button[type="submit"]:has-text("Create account")').click();
    await page.locator('[data-testid="one-time-recovery-key"]').waitFor();
    await page
      .locator('label:has-text("I have stored this recovery key") input[type="checkbox"]')
      .check();
    // Phase 4 gate: the checkbox alone is not enough; one segment must be retyped.
    const continueBtn = page.locator('button:has-text("Continue to GhostLedger")');
    if (await continueBtn.isEnabled()) {
      throw new Error('recovery back-check did not gate the continue button');
    }
    // The key renders one span per segment, so read them in order.
    const keyParts = (
      await page.locator('[data-testid="one-time-recovery-key"] .select-all span').allInnerTexts()
    ).map((t) => t.trim());
    const segIndex = Number(
      (await page.locator('label[for="recovery-backcheck"]').innerText()).match(/segment (\d+)/)?.[1] ??
        0
    );
    const segment = keyParts[segIndex] ?? '';
    await page.locator('#recovery-backcheck').fill(segment);
    await continueBtn.click();
    await page.locator('#onboard-fn').waitFor();
    await page.locator('#onboard-fn').fill('Jamie');
    await page.locator('#onboard-ln').fill('Extension');
    await page.locator('#onboard-city').fill('Seattle');
    await page.locator('#onboard-state').fill('WA');
    await page.locator('#onboard-aliases').fill('E2E Alias');
    await page.locator('button[type="submit"]:has-text("Save & Continue to Dashboard")').click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor();

    // --- 3. control: no assisted button outside the 37-broker slice ------------
    step('control: Quora PauseModal renders no assisted button');
    await page.locator('input[aria-label="Search brokers by name or domain"]').fill(
      'quora'
    );
    await page.locator('table button:text-is("Quora")').click();
    await page.getByText('Evidence gallery', { exact: false }).waitFor();
    await page.locator('button:has-text("Run Assisted Scan")').click();
    const controlDialog = page.locator('[role="dialog"]');
    await controlDialog.waitFor();
    // the pong (and therefore the button) would arrive within this window
    await page.waitForTimeout(1_500);
    assert.equal(
      await controlDialog.locator('button:has-text("Run Assisted Check in Tab")').count(),
      0,
      'assisted button must not render for a broker the extension cannot assist'
    );
    await controlDialog.locator('button:has-text("Abort")').click();
    await controlDialog.waitFor({ state: 'detached' });

    // --- 4. assisted scan: in-tab run -> captureBlocked -> upload fallback ------
    step('peoplefinders assisted scan: capture gate, upload fallback, found state');
    await page.locator('button:has-text("Back to Dashboard")').click();
    await page.locator('input[aria-label="Search brokers by name or domain"]').fill(
      'peoplefinders'
    );
    await page.locator('table button:text-is("PeopleFinders")').click();
    await page.getByText('Evidence gallery', { exact: false }).waitFor();

    active = { brokerId: 'peoplefinders', mode: 'scan' };
    await page.locator('button:has-text("Run Assisted Scan")').click();
    const scanDialog = page.locator('[role="dialog"]');
    await scanDialog.waitFor();
    await scanDialog
      .locator('button:has-text("Run Assisted Check in Tab")')
      .waitFor({ timeout: 10_000 });
    const scanTab = context.waitForEvent('page', { timeout: 15_000 });
    await scanDialog.locator('button:has-text("Run Assisted Check in Tab")').click();
    const scanPage = await scanTab;
    await workTab(scanPage);
    await scanDialog.getByText(/toolbar click/).waitFor({ timeout: 30_000 });

    // --- 4a. human confirmation: reject the namesake, confirm the real card ---
    step('scan cards: Not Me on the namesake, Confirm Match on the listing');
    await scanDialog
      .getByText('Captured results — confirm the one that is you')
      .waitFor({ timeout: 15_000 });
    const candidates = scanDialog.locator('[data-testid="candidate-card"]');
    assert.equal(await candidates.count(), 2, 'both captured cards must render');
    // The matcher never selects: the default outcome is not_found.
    assert.equal(
      await candidates.nth(1).getAttribute('data-decision'),
      'pending',
      'no card may be pre-confirmed by the matcher'
    );
    await candidates.nth(0).locator('button:has-text("Not Me")').click();
    await candidates.nth(1).locator('button:has-text("Confirm Match")').click();
    assert.equal(await candidates.nth(0).getAttribute('data-decision'), 'rejected');
    assert.equal(await candidates.nth(1).getAttribute('data-decision'), 'confirmed');

    // captureBlocked -> the SPA's own gate: Continue must demand proof...
    await scanDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await scanDialog.getByText(/Attach a screenshot/).waitFor();
    // ...and the Stage-1 upload path supplies it (byte-for-byte the manual gate).
    await scanDialog.locator('input[type="file"]').setInputFiles(pngPath);
    await scanDialog.getByText('Ready to hash & store locally').waitFor({ timeout: 10_000 });
    await scanDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await scanDialog.waitFor({ state: 'detached', timeout: 15_000 });

    // The confirmed card's URL is what the vault stored: reopening the scan
    // modal must prefill exactly that listing.
    await page.locator('button:has-text("Run Recheck Scan")').click();
    const recheckDialog = page.locator('[role="dialog"]');
    await recheckDialog.waitFor();
    assert.equal(
      await recheckDialog.locator('#pause-listing-url').inputValue(),
      'https://www.peoplefinders.com/p/jamie-extension-77',
      'the confirmed listing URL must be the one saved'
    );
    await recheckDialog.locator('button:has-text("Abort")').click();
    await recheckDialog.waitFor({ state: 'detached' });

    await page.locator('button:has-text("Launch Assisted Opt-Out")').waitFor({
      timeout: 10_000,
    });

    // --- 5. assisted opt-out: pauses in-tab -> pair + state transition ----------
    step('peoplefinders assisted opt-out: pauses, upload fallback, Before -> After pair');
    active = { brokerId: 'peoplefinders', mode: 'opt_out' };
    await page.locator('button:has-text("Launch Assisted Opt-Out")').click();
    const optDialog = page.locator('[role="dialog"]');
    await optDialog.waitFor();
    await optDialog.locator('button:has-text("Run Assisted Check in Tab")').waitFor({
      timeout: 10_000,
    });
    const optTab = context.waitForEvent('page', { timeout: 15_000 });
    await optDialog.locator('button:has-text("Run Assisted Check in Tab")').click();
    const optPage = await optTab;
    await workTab(optPage);
    await optDialog.getByText(/toolbar click/).waitFor({ timeout: 30_000 }).catch(async (err) => {
      console.error('--- diagnostics ---');
      console.error('dialog:', (await optDialog.textContent().catch(() => null))?.slice(0, 600));
      console.error('tab url:', optPage.isClosed() ? '(closed)' : optPage.url());
      console.error('pause overlays:', await optPage.locator('#ghostledger-pause').count().catch(() => -1));
      console.error('capture gate:', await optPage.locator('#ghostledger-capture').count().catch(() => -1));
      console.error('fixture:', fixtureLog.join(' | '));
      console.error(
        'bridge log:',
        JSON.stringify(await readWindowArray('__bridgeLog').catch(() => []), null, 1).slice(0, 2_000)
      );
      throw err;
    });
    await optDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await optDialog.getByText(/Attach a screenshot/).waitFor();
    await optDialog.locator('input[type="file"]').setInputFiles(pngPath);
    await optDialog.getByText('Ready to hash & store locally').waitFor({ timeout: 10_000 });
    await optDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await optDialog.waitFor({ state: 'detached', timeout: 15_000 });

    const pair = page.locator('article:has-text("Before → After · opt-out submission")');
    await pair.waitFor({ timeout: 15_000 });
    const digests = await pair.locator('text=/sha256: [0-9a-f]{64}/').count();
    assert.equal(digests, 2, 'pair card must show both Before and After SHA-256 digests');
    await page.getByText('Awaiting email', { exact: true }).first().waitFor();

    // --- 6. hash-chained ledger covers the assisted transitions -----------------
    step('ledger: chain re-verifies across the assisted state transitions');
    await page.locator('button:has-text("Back to Dashboard")').click();
    const ledgerBtn = page.locator('button:has-text("Ledger verified")');
    await ledgerBtn.waitFor({ timeout: 10_000 });
    const beforeCount = Number(/Ledger verified \((\d+)\)/.exec(await ledgerBtn.textContent() ?? '')?.[1] ?? '0');
    assert.ok(beforeCount >= 4, `signup+onboarding+scan+opt-out entries expected, got ${beforeCount}`);
    await ledgerBtn.click();
    await page.locator('button:has-text("Re-verify chain")').waitFor();
    await page.locator('button:has-text("Re-verify chain")').click();
    const verified = page.getByText(/Intact: \d+ entries linked by SHA-256/);
    await verified.waitFor({ timeout: 10_000 });
    const afterCount = Number(/Intact: (\d+) entries/.exec(await verified.textContent() ?? '')?.[1] ?? '0');
    assert.equal(afterCount, beforeCount, 're-verify must confirm every ledger entry');

    // --- 7. error budget ---------------------------------------------------------
    step('error budget: console / page / unhandled / CSP all zero');
    const unhandled = await readWindowArray('__glsUnhandled');
    const csp = await readWindowArray('__glsCsp');
    assert.deepEqual(consoleErrors, [], `console errors:\n${consoleErrors.join('\n')}`);
    assert.deepEqual(pageErrors, [], `page errors:\n${pageErrors.join('\n')}`);
    assert.deepEqual(unhandled, [], `unhandled rejections:\n${unhandled.join('\n')}`);
    assert.deepEqual(csp, [], `CSP violations:\n${csp.join('\n')}`);

    console.log(
      `\ne2e-stage2-extension PASSED — ${steps} steps, 0 console errors, 0 CSP violations, 0 unhandled rejections.`
    );
  } finally {
    await context.close().catch(() => {});
    stopServer();
    fixtures.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (profileDir) fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error('\ne2e-stage2-extension FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
