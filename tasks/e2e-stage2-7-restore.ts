/**
 * Stage 2.7 ZIP restore browser E2E — production build + Playwright against a temp DB.
 *
 *   signup -> onboarding -> Add Custom Broker -> assisted scan with receipt evidence
 *   -> Profile & Vault / Data & Reset -> Export ZIP (PK magic) -> delete the custom broker
 *   -> upload the ZIP -> preview counts -> wrong password rejected -> wrong RESTORE text
 *   rejected (UI gate) -> valid password + RESTORE restores the custom broker, its evidence
 *   and a freshly re-verified hash chain -> 0 console / page / unhandled / CSP errors.
 *
 * Asserts 0 console errors, 0 page errors, 0 unhandled rejections, 0 CSP violations.
 * Temp DB + server torn down in `finally`.
 *
 * Run: npx tsx tasks/e2e-stage2-7-restore.ts   (requires `npm run build` first)
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// E2E port range 8960-8989; offset by 7 so this task never collides with
// e2e-stage2-6-custom's (pid % 30) formula if the two ever overlap.
const PORT = 8960 + ((process.pid + 7) % 30);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `e2e27-${process.pid}@ghostledger.test`;
const PASSWORD = 'correct-horse-battery';
const BROKER_NAME = 'Restore Probe';
const BROKER_URL = 'https://restore-probe.example/opt-out';

const dataDir = path.join('/tmp/opencode', `gl-e2e27-${process.pid}`);
const dbPath = path.join(dataDir, 'e2e.db');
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

  // :text-is on a <button> whose label lives in a <span> fails (rendered text
  // keeps a trailing space); the accessible-name match trims, so role+name.
  const nav = async (label: string): Promise<void> => {
    await page
      .locator('nav[aria-label="Primary navigation"]')
      .getByRole('button', { name: label, exact: true })
      .click();
  };

  const openLauncher = async (query: string): Promise<void> => {
    await page.keyboard.press('ControlOrMeta+k');
    const input = page.locator('input[aria-label="Search brokers or run commands"]');
    await input.waitFor();
    await input.fill(query);
  };

  /** Profile & Vault -> the pane that carries Export / Restore. */
  const openDataResetPane = async (): Promise<void> => {
    await nav('Profile & Vault');
    await page.locator('button:has-text("Data & Reset")').click();
    await page.locator('[data-testid="restore-zip-card"]').waitFor();
  };

  try {
    // --- 1. signup -> recovery key -> onboarding --------------------------------
    step('signup -> one-time recovery key -> onboarding (aliases field)');
    await page.goto(BASE, { waitUntil: 'networkidle' });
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
    // The recovery back-check gates the button; retype the requested segment.
    const keyParts = (
      await page.locator('[data-testid="one-time-recovery-key"] .select-all span').allInnerTexts()
    ).map((t) => t.trim());
    const segIndex = Number(
      (await page.locator('label[for="recovery-backcheck"]').innerText()).match(/segment (\d+)/)?.[1] ??
        0
    );
    await page.locator('#recovery-backcheck').fill(keyParts[segIndex] ?? '');
    await page.locator('button:has-text("Continue to GhostLedger")').click();

    await page.locator('#onboard-fn').waitFor();
    await page.locator('#onboard-fn').fill('Jamie');
    await page.locator('#onboard-ln').fill('Restore');
    await page.locator('#onboard-city').fill('Seattle');
    await page.locator('#onboard-state').fill('WA');
    await page.locator('#onboard-aliases').fill('E2E Restore');
    await page.locator('button[type="submit"]:has-text("Save & Continue to Dashboard")').click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor();

    // --- 2. Add custom broker ----------------------------------------------------
    step('Add custom broker -> lands on its detail view');
    await page.locator('button:has-text("Add custom broker")').click();
    const addForm = page.locator('form:has(h2:text("Add a custom broker"))');
    await addForm.waitFor();
    await addForm.locator('input[placeholder="Acme Removal"]').fill(BROKER_NAME);
    await addForm.locator('input[placeholder="https://example.com/opt-out"]').fill(BROKER_URL);
    await addForm.locator('button[type="submit"]:has-text("Add broker")').click();
    await page.locator('h1:text-is("' + BROKER_NAME + '")').waitFor({ timeout: 15_000 });

    // --- 3. Scan with receipt evidence ------------------------------------------
    step('scan flow: Capture receipt -> Exposure found -> Evidence gallery (1)');
    await page
      .locator('button:has-text("Run Assisted Scan"), button:has-text("Run Recheck Scan")')
      .click();
    const scanDialog = page.locator('[role="dialog"]');
    await scanDialog.waitFor();
    await scanDialog.locator('button:has-text("Capture receipt")').click();
    await scanDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await scanDialog.waitFor({ state: 'detached', timeout: 15_000 });
    await page.getByText('Exposure found', { exact: true }).first().waitFor({ timeout: 15_000 });
    // Prove the evidence exists BEFORE export — the ZIP must carry it.
    await page.getByText('Evidence gallery (1)').waitFor({ timeout: 15_000 });

    // --- 4. Export the ZIP bundle ------------------------------------------------
    step('Export ZIP downloads (PK magic, ghostledger-export.zip)');
    await openDataResetPane();
    const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
    await page.locator('button:has-text("Export ZIP")').click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'ghostledger-export.zip', 'export filename');
    const zipPath = path.join(dataDir, 'ghostledger-export.zip');
    await download.saveAs(zipPath);
    const zipBytes = fs.readFileSync(zipPath);
    assert.ok(zipBytes.subarray(0, 2).toString('latin1') === 'PK', 'ZIP magic bytes');

    // --- 5. Delete the custom broker --------------------------------------------
    step('delete: type exact name -> gone from Dashboard search and ⌘K');
    await nav('Dashboard');
    // The table paginates (PAGE_SIZE 15 over ~101 specs) — search first so the
    // row is on page 1 regardless of catalog size.
    const search = page.locator('input[aria-label="Search brokers by name or domain"]');
    const row = page.getByRole('button', { name: BROKER_NAME, exact: true });
    await search.fill(BROKER_NAME);
    await row.waitFor({ timeout: 15_000 });
    await row.click();
    await page.locator('[data-testid="custom-broker-manage"]').waitFor();
    await page.locator('[data-testid="delete-confirm-input"]').fill(BROKER_NAME);
    const deleteBtn = page.locator('[data-testid="delete-custom-broker"]');
    assert.equal(await deleteBtn.isDisabled(), false, 'exact name enables the delete button');
    await deleteBtn.click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor({ timeout: 15_000 });
    await search.fill(BROKER_NAME);
    assert.equal(await row.count(), 0, 'deleted broker must not be findable on the Dashboard');
    await openLauncher('Restore Probe');
    assert.equal(
      await page.locator('#cmdk-listbox [role="option"]', { hasText: BROKER_NAME }).count(),
      0,
      'deleted broker must vanish from ⌘K'
    );
    await page.keyboard.press('Escape');

    // --- 6. Upload the ZIP -> preview --------------------------------------------
    step('upload ZIP -> preview shows 1 evidence file + 1 custom broker');
    await openDataResetPane();
    await page.locator('[data-testid="restore-zip-input"]').setInputFiles(zipPath);
    const previewLoc = page.locator('[data-testid="restore-preview"]');
    await previewLoc.waitFor({ timeout: 15_000 });
    const preview = (await previewLoc.innerText()).replace(/\s+/g, ' ');
    assert.match(preview, /\d+ broker records/, `preview brokers: ${preview}`);
    assert.match(preview, /· 1 evidence files/, `preview evidence: ${preview}`);
    assert.match(preview, /\d+ audit entries/, `preview audit: ${preview}`);
    assert.match(preview, /· 1 custom brokers/, `preview customs: ${preview}`);

    // --- 7. Wrong password rejected ---------------------------------------------
    step('wrong password -> rejected, nothing consumed');
    const submit = page.locator('[data-testid="restore-submit"]');
    await page.locator('[data-testid="restore-password"]').fill('not-the-password');
    await page.locator('[data-testid="restore-confirm"]').fill('RESTORE');
    assert.equal(await submit.isDisabled(), false, 'password + RESTORE enables submit');
    await submit.click();
    const errorLoc = page.locator('[data-testid="restore-error"]');
    await errorLoc.waitFor({ timeout: 30_000 });
    assert.match(
      (await errorLoc.textContent()) ?? '',
      /Restore rejected: incorrect password\. Nothing was changed\./,
      'wrong password must surface the rejection'
    );
    assert.ok(await previewLoc.isVisible(), 'preview still up after the rejection');

    // --- 8. Wrong RESTORE text rejected -----------------------------------------
    step('wrong RESTORE text -> submit stays disabled (UI gate; handler check unit-covered)');
    await page.locator('[data-testid="restore-password"]').fill(PASSWORD);
    await page.locator('[data-testid="restore-confirm"]').fill('restore');
    assert.equal(
      await submit.isDisabled(),
      true,
      'lowercase restore must keep Restore & Overwrite disabled'
    );

    // --- 9. Valid password + RESTORE --------------------------------------------
    step('valid password + RESTORE -> restore-success');
    await page.locator('[data-testid="restore-confirm"]').fill('RESTORE');
    assert.equal(await submit.isDisabled(), false, 'exact RESTORE enables submit');
    await submit.click();
    await page.locator('[data-testid="restore-success"]').waitFor({ timeout: 30_000 });
    assert.equal(await errorLoc.count(), 0, 'no error alongside the success message');

    // --- 10. Restored state + fresh chain verification --------------------------
    step('restored: findable on Dashboard, Evidence gallery (1), hash chain re-verifies');
    await nav('Dashboard');
    await search.fill(BROKER_NAME);
    await row.waitFor({ timeout: 15_000 });
    assert.equal(await row.count(), 1, 'custom broker must come back from the ZIP');
    await row.click();
    await page.getByText('Evidence gallery (1)').waitFor({ timeout: 15_000 });

    // The launcher command re-runs verifyLedgerChain against the RESTORED vault.
    await openLauncher('Inspect Cryptographic');
    await page.keyboard.press('Enter');
    await page
      .getByText(/Hash chain verified across \d+ entries/)
      .waitFor({ timeout: 15_000 });

    // --- 11. error budget --------------------------------------------------------
    step('error budget: console / page / unhandled / CSP all zero');
    const unhandled = await readWindowArray('__glsUnhandled');
    const csp = await readWindowArray('__glsCsp');
    assert.deepEqual(consoleErrors, [], `console errors:\n${consoleErrors.join('\n')}`);
    assert.deepEqual(pageErrors, [], `page errors:\n${pageErrors.join('\n')}`);
    assert.deepEqual(unhandled, [], `unhandled rejections:\n${unhandled.join('\n')}`);
    assert.deepEqual(csp, [], `CSP violations:\n${csp.join('\n')}`);

    console.log(
      `\ne2e-stage2-7-restore PASSED — ${steps} steps, 0 console errors, 0 CSP violations, 0 unhandled rejections.`
    );
  } finally {
    await page.context().browser()?.close();
    stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error('\ne2e-stage2-7-restore FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
