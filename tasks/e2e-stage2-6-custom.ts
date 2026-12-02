/**
 * Stage 2.6 custom-broker lifecycle E2E — production build + Playwright against a temp DB.
 *
 *   signup -> onboarding -> Add Custom Broker (Dashboard form, lands on detail)
 *   -> ⌘K finds the custom broker + Enter navigates -> Edit (name change, header updates)
 *   -> state transition (Assisted Scan: not_scanned -> Exposure found)
 *   -> PDF dossier download (%PDF header + broker name in bytes)
 *   -> Delete (type exact name) -> Dashboard row gone, ⌘K item gone.
 *
 * Asserts 0 console errors, 0 page errors, 0 unhandled rejections, 0 CSP violations.
 * Temp DB + server torn down in `finally`.
 *
 * Run: npx tsx tasks/e2e-stage2-6-custom.ts   (requires `npm run build` first)
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// E2E port range 8960-8989 (unit 8900-8959, smoke 8990+).
const PORT = 8960 + (process.pid % 30);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `e2e26-${process.pid}@ghostledger.test`;
const PASSWORD = 'correct-horse-battery';
const BROKER_NAME = 'Zeta Removal';
const EDITED_NAME = 'Zeta Removal LLC';
const BROKER_URL = 'https://zeta-removal.example/opt-out';

const dataDir = path.join('/tmp/opencode', `gl-e2e26-${process.pid}`);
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

  const openLauncher = async (query: string): Promise<void> => {
    await page.keyboard.press('ControlOrMeta+k');
    const input = page.locator('input[aria-label="Search brokers or run commands"]');
    await input.waitFor();
    await input.fill(query);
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
    await page.locator('#onboard-ln').fill('Custom');
    await page.locator('#onboard-city').fill('Seattle');
    await page.locator('#onboard-state').fill('WA');
    await page.locator('#onboard-aliases').fill('E2E Alias');
    await page.locator('button[type="submit"]:has-text("Save & Continue to Dashboard")').click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor();

    // --- 2. Add Custom Broker from the Dashboard form ----------------------------
    step('Add custom broker -> lands on its detail view with the manage card');
    await page.locator('button:has-text("Add custom broker")').click();
    const addForm = page.locator('form:has(h2:text("Add a custom broker"))');
    await addForm.waitFor();
    await addForm.locator('input[placeholder="Acme Removal"]').fill(BROKER_NAME);
    await addForm.locator('input[placeholder="https://example.com/opt-out"]').fill(BROKER_URL);
    await addForm.locator('button[type="submit"]:has-text("Add broker")').click();

    const header = page.locator('h1:text-is("' + BROKER_NAME + '")');
    await header.waitFor({ timeout: 15_000 });
    // Subtitle element also carries category/URL text — substring match is enough.
    await page.getByText('Custom broker', { exact: false }).first().waitFor();
    await page.locator('[data-testid="custom-broker-manage"]').waitFor();

    // --- 3. ⌘K finds the custom broker and navigates to it ----------------------
    step('⌘K launcher lists the custom broker (Custom meta) and Enter opens it');
    await page.locator('button:has-text("Back to Dashboard")').click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor();
    await openLauncher('zeta');
    const option = page.locator('#cmdk-listbox [role="option"]', { hasText: BROKER_NAME });
    await option.first().waitFor();
    assert.match(
      (await option.first().textContent()) ?? '',
      /Custom/,
      'custom broker must be labelled Custom in the launcher meta'
    );
    await page.keyboard.press('Enter');
    await header.waitFor({ timeout: 10_000 });

    // --- 4. Edit the custom broker ----------------------------------------------
    step('edit: rename via the manage card, header + ledger stay consistent');
    await page.locator('[data-testid="edit-broker-name"]').fill(EDITED_NAME);
    await page.locator('[data-testid="save-broker-edit"]').click();
    await page.getByText('Custom broker updated.', { exact: true }).waitFor({ timeout: 10_000 });
    await page.locator('h1:text-is("' + EDITED_NAME + '")').waitFor();

    // --- 5. State transition through the manual scan flow ------------------------
    step('scan flow: not_scanned -> Exposure found (receipt evidence attached)');
    await page
      .locator('button:has-text("Run Assisted Scan"), button:has-text("Run Recheck Scan")')
      .click();
    const scanDialog = page.locator('[role="dialog"]');
    await scanDialog.waitFor();
    await scanDialog.locator('button:has-text("Capture receipt")').click();
    await scanDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await scanDialog.waitFor({ state: 'detached', timeout: 15_000 });
    await page.getByText('Exposure found', { exact: true }).first().waitFor({ timeout: 15_000 });

    // --- 6. PDF dossier download -------------------------------------------------
    step('PDF dossier downloads with %PDF header and the broker name in bytes');
    const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
    await page.locator('button:has-text("Download PDF Dossier")').click();
    const download = await downloadPromise;
    const pdfPath = path.join(dataDir, 'dossier.pdf');
    await download.saveAs(pdfPath);
    const pdfBytes = fs.readFileSync(pdfPath);
    assert.ok(pdfBytes.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'), 'PDF header');
    assert.ok(
      pdfBytes.includes(Buffer.from(EDITED_NAME, 'latin1')),
      'dossier must carry the edited broker name'
    );

    // --- 7. Delete with type-name confirmation -----------------------------------
    step('delete: type exact name -> Dashboard row and ⌘K item both gone');
    await page.locator('[data-testid="delete-confirm-input"]').fill(EDITED_NAME);
    const deleteBtn = page.locator('[data-testid="delete-custom-broker"]');
    assert.equal(await deleteBtn.isDisabled(), false, 'exact name enables the delete button');
    await deleteBtn.click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor({ timeout: 15_000 });
    assert.equal(
      await page.locator(`table button:text-is("${EDITED_NAME}")`).count(),
      0,
      'deleted broker must vanish from the Dashboard table'
    );

    await openLauncher('zeta');
    assert.equal(
      await page.locator('#cmdk-listbox [role="option"]', { hasText: 'Zeta' }).count(),
      0,
      'deleted broker must vanish from ⌘K'
    );
    await page.keyboard.press('Escape');

    // --- 8. error budget ---------------------------------------------------------
    step('error budget: console / page / unhandled / CSP all zero');
    const unhandled = await readWindowArray('__glsUnhandled');
    const csp = await readWindowArray('__glsCsp');
    assert.deepEqual(consoleErrors, [], `console errors:\n${consoleErrors.join('\n')}`);
    assert.deepEqual(pageErrors, [], `page errors:\n${pageErrors.join('\n')}`);
    assert.deepEqual(unhandled, [], `unhandled rejections:\n${unhandled.join('\n')}`);
    assert.deepEqual(csp, [], `CSP violations:\n${csp.join('\n')}`);

    console.log(
      `\ne2e-stage2-6-custom PASSED — ${steps} steps, 0 console errors, 0 CSP violations, 0 unhandled rejections.`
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
  console.error('\ne2e-stage2-6-custom FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
