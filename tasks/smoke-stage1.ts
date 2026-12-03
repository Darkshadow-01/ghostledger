/**
 * Stage 1 real-browser smoke check — production build + Playwright against a temp DB.
 *
 *   signup -> recovery key -> onboarding (aliases) -> dashboard (risk card, pending toggle OFF)
 *   -> Profile & Vault -> Security pane (TOTP MFA enroll, sessions, auto-lock)
 *   -> lock (sign out) -> sign in with TOTP challenge -> guided batch sweep
 *   (PauseModal "Broker 1 of N · next:") -> Before/After evidence pairing.
 *
 * Asserts 0 console errors, 0 page errors, 0 unhandled rejections, 0 CSP violations
 * across the whole session. Temp DB + server torn down in `finally`.
 *
 * Run: npx tsx tasks/smoke-stage1.ts   (requires `npm run build` first)
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { totp } from '../server/totp.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Distinct from unit (8900-8959) and e2e (8960-8989) ranges.
const PORT = 8990 + (process.pid % 5);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `smoke-${process.pid}@ghostledger.test`;
const PASSWORD = 'correct-horse-battery';

const dataDir = path.join('/tmp/opencode', `gl-smoke-${process.pid}`);
const dbPath = path.join(dataDir, 'smoke.db');
let child: ChildProcess | null = null;

let steps = 0;
function step(label: string): void {
  steps += 1;
  console.log(`  ${String(steps).padStart(2, ' ')}. ${label}`);
}

function stopServer(): void {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  child = null;
}

async function main(): Promise<void> {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production', // serves the built dist/ (static, server.ts:1127)
      PORT: String(PORT),
      APP_URL: BASE,
      DB_PATH: dbPath,
      MAIL_OUTBOX_PATH: path.join(dataDir, 'outbox.ndjson'),
      MFA_ENCRYPTION_KEY: 'ghostledger-test-mfa-key-0123456789-abcdefghijklmnop',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (c: Buffer) => (log += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (log += c.toString()));

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never ready:\n${log}`);
    await new Promise((r) => setTimeout(r, 300));
  }

  const browser = await chromium.launch();
  const page = await browser.newPage();

  // --- error collectors (asserted empty at the end) -------------------------------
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

  try {
    // --- 1. signup -> recovery key -> onboarding --------------------------------
    step('signup -> one-time recovery key -> onboarding (aliases field)');
    await page.goto(BASE, { waitUntil: 'networkidle' });
    // The auth view opens on sign-in; switch to the signup tab first.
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
    // The recovery step back-checks one random segment of the key.
    const segments = await page
      .locator('[data-testid="one-time-recovery-key"] div.select-all span')
      .allInnerTexts();
    const prompt = await page.locator('label[for="recovery-backcheck"]').innerText();
    const segmentIndex = Number(prompt.match(/segment (\d+)/)?.[1] ?? 0);
    await page.locator('#recovery-backcheck').fill(segments[segmentIndex] ?? '');
    await page.locator('button:has-text("Continue to GhostLedger")').click();

    await page.locator('#onboard-fn').waitFor();
    await page.locator('#onboard-fn').fill('Jamie');
    await page.locator('#onboard-ln').fill('Smoke');
    // #onboard-email is readonly (mirrors the account email) — leave it alone.
    await page.locator('#onboard-city').fill('Seattle');
    await page.locator('#onboard-state').fill('WA');
    await page.locator('#onboard-aliases').fill('Smoke Alias');
    await page.locator('button[type="submit"]:has-text("Save & Continue to Dashboard")').click();

    // --- 2. dashboard: risk card + pending toggle default OFF --------------------
    step('dashboard: risk score card renders, unverified/retired toggle defaults OFF');
    const riskCard = page.locator('section[aria-label="Exposure risk score"]');
    await riskCard.waitFor();
    await riskCard.getByText('Exposure Risk Score').waitFor();
    await riskCard.getByText('Technical details').click();
    await riskCard.getByText('4×A', { exact: false }).waitFor(); // RISK_FORMULA present
    const toggle = page.locator('button[aria-pressed]:has-text("unverified & retired")');
    await toggle.waitFor();
    assert.equal(
      await toggle.getAttribute('aria-pressed'),
      'false',
      'pending toggle must default OFF'
    );
    assert.match(
      (await toggle.textContent())?.trim() ?? '',
      /^Show unverified/,
      'OFF toggle must offer Show'
    );
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'toggle must switch ON');
    assert.match(
      (await toggle.textContent())?.trim() ?? '',
      /^Hide unverified/,
      'ON toggle must offer Hide'
    );
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false', 'toggle must switch back OFF');

    // alias persisted through onboarding -> visible in Data Profile pane
    await page.locator('nav[aria-label="Primary navigation"] button:has-text("Vault")').click();
    await page.getByText('Smoke Alias').first().waitFor();

    // --- 3. Profile -> Security: TOTP MFA, sessions, auto-lock -------------------
    step('Security pane: TOTP MFA enroll (live code), sessions list, auto-lock select');
    await page.locator('button[aria-current="page"]:has-text("Security Activity"), button:has-text("Security Activity")').click();
    await page.locator('button:has-text("Set up two-factor")').waitFor();
    await page.locator('button:has-text("Set up two-factor")').click();
    await page.locator('#mfa-secret').waitFor();
    const secret = await page.locator('#mfa-secret').inputValue();
    assert.match(secret, /^[A-Z2-7]{32}$/, 'MFA secret must be base32');
    await page.locator('#mfa-enable-code').fill(totp(secret, Date.now()));
    await page.locator('button[type="submit"]:has-text("Enable two-factor")').click();
    await page.getByText('Save these 10 recovery codes now', { exact: false }).waitFor();
    await page.locator('button:has-text("I\'ve saved them")').click();
    await page.getByText('Enabled', { exact: true }).waitFor();

    const sessionsCard = page.locator('div.surface-card:has(h2:text("Active Sessions"))');
    await sessionsCard.locator('li').first().waitFor();

    const autoLock = page.locator('select[aria-label="Idle auto-lock timeout"]');
    await autoLock.waitFor();
    assert.equal(await autoLock.inputValue(), '15', 'auto-lock must default to 15 minutes');
    await autoLock.selectOption('30');
    assert.equal(
      await page.evaluate(() => localStorage.getItem('ghostledger.autolock.v1')),
      '30',
      'auto-lock choice must persist'
    );
    await autoLock.selectOption('15');

    // --- 4. sign out -> sign in with TOTP challenge ------------------------------
    step('lock vault -> sign in requires the TOTP challenge before a session issues');
    await page.locator('button:has-text("Lock Vault")').click();
    await page.locator('#signin-email').waitFor();
    await page.locator('#signin-email').fill(EMAIL);
    await page.locator('#signin-password').fill(PASSWORD);
    await page.locator('#signin-password').press('Enter');
    await page.locator('#mfa-code').waitFor({ timeout: 15_000 });
    await page.locator('#mfa-code').fill(totp(secret, Date.now()));
    await page.locator('button[type="submit"]:has-text("Verify & unlock")').click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor({ timeout: 15_000 });

    // --- 5. guided batch sweep ---------------------------------------------------
    step('Check Readiness -> guided sweep shows "Broker 1 of N · next: X"');
    await page.locator('button:has-text("Check Readiness")').click();
    await page.locator('section[aria-label="Batch pre-flight summary"]').waitFor();
    const startBtn = page.locator('button:has-text("Start guided sweep")');
    await startBtn.waitFor();
    assert.equal(await startBtn.isDisabled(), false, 'sweep queue must be non-empty');
    await startBtn.click();

    const dialog = page.locator('[role="dialog"]');
    await dialog.waitFor();
    const header1 = await dialog.getByText(/Broker 1 of \d+/).textContent();
    assert.ok(header1, 'sweep progress header must show "Broker 1 of N"');
    assert.match(header1, /Broker 1 of \d+ · next: /, 'header must name the next broker');

    await dialog.locator('button:has-text("Capture receipt")').click();
    await dialog.locator('button:has-text("Continue (I completed this step)")').click();
    // advance re-opens the modal for broker 2
    await dialog.getByText(/Broker 2 of \d+/).waitFor({ timeout: 15_000 });
    await dialog.locator('button:has-text("End sweep")').click();
    await dialog.waitFor({ state: 'detached' });

    // --- 6. Before/After evidence pairing in BrokerDetailView --------------------
    step('Spokeo detail: scan then opt-out produce Before|After pairing with both sha256s');
    await page.locator('input[aria-label="Search brokers by name or domain"]').fill('spokeo');
    await page.locator('table button:text-is("Spokeo")').click();
    await page.getByText('Evidence gallery', { exact: false }).waitFor();

    // Opt-out is gated to active exposure: land the record on `found` first (this
    // scan also supplies the Before half of the evidence pair).
    const detailScan =
      page.locator('button:has-text("Run Assisted Scan"), button:has-text("Run Recheck Scan")');
    await detailScan.click();
    const scanDialog = page.locator('[role="dialog"]');
    await scanDialog.waitFor();
    await scanDialog.locator('button:has-text("Capture receipt")').click();
    await scanDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await scanDialog.waitFor({ state: 'detached', timeout: 15_000 });

    await page.locator('button:has-text("Launch Assisted Opt-Out")').click();
    const optDialog = page.locator('[role="dialog"]');
    await optDialog.waitFor();
    // Email-verify broker: the modal's honest default is awaiting_email from `found`.
    await optDialog.locator('button:has-text("Capture receipt")').click();
    await optDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await optDialog.waitFor({ state: 'detached', timeout: 15_000 });

    const pair = page.locator('article:has-text("Before → After · opt-out submission")');
    await pair.waitFor({ timeout: 15_000 });
    const digests = await pair.locator('text=/sha256: [0-9a-f]{64}/').count();
    assert.equal(digests, 2, 'pair card must show both Before and After SHA-256 digests');
    await page.getByText('Awaiting email', { exact: true }).first().waitFor();

    // --- 7. error budget ---------------------------------------------------------
    step('error budget: console / page / unhandled / CSP all zero');
    const unhandled = await readWindowArray('__glsUnhandled');
    const csp = await readWindowArray('__glsCsp');
    assert.deepEqual(consoleErrors, [], `console errors:\n${consoleErrors.join('\n')}`);
    assert.deepEqual(pageErrors, [], `page errors:\n${pageErrors.join('\n')}`);
    assert.deepEqual(unhandled, [], `unhandled rejections:\n${unhandled.join('\n')}`);
    assert.deepEqual(csp, [], `CSP violations:\n${csp.join('\n')}`);

    console.log(`\nsmoke-stage1 PASSED — ${steps} steps, 0 console errors, 0 CSP violations, 0 unhandled rejections.`);
  } finally {
    await page.context().browser()?.close();
    stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error('\nsmoke-stage1 FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
