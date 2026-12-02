/**
 * Phase 2 exit evidence — one real-browser pass over the whole vault lifecycle:
 *
 *   signup -> recovery key -> onboarding -> assisted scan with receipt evidence
 *   -> vault sync (evidence travels as a server blob) -> .glvault export
 *   -> reload + unlock (evidence hydrated back from its blob) -> restore the
 *   .glvault -> hash chain re-verifies -> wipe -> account, blobs and vault gone
 *
 * Asserts 0 console/page errors. Temp DB + server torn down in `finally`.
 *
 * Run: npx tsx tasks/smoke-phase2.ts   (requires `npm run build` first)
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';


/**
 * Runs inside the page. Kept free of inner named helpers because the bundler's
 * `keepNames` shim cannot travel through Playwright's function serialization.
 */
function collectA11yViolations(): string[] {
  const issues: string[] = [];
  if (!document.querySelector('main')) issues.push('missing main landmark');
  if (!document.querySelector('nav[aria-label]')) issues.push('nav without aria-label');
  const h1s = document.querySelectorAll('h1');
  if (h1s.length !== 1) issues.push(`expected exactly one h1, found ${h1s.length}`);
  const ids = new Set<string>();
  for (const el of document.querySelectorAll('[id]')) {
    if (ids.has(el.id)) issues.push(`duplicate id: ${el.id}`);
    ids.add(el.id);
  }
  for (const el of document.querySelectorAll('button')) {
    const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
    if (!name) issues.push(`button without accessible name: ${el.outerHTML.slice(0, 80)}`);
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && (box.width < 24 || box.height < 24)) {
      issues.push(`button target under 24px: ${name.slice(0, 40)}`);
    }
  }
  for (const el of document.querySelectorAll('a[href]')) {
    if (!(el.getAttribute('aria-label') ?? el.textContent ?? '').trim()) {
      issues.push(`link without accessible name: ${el.getAttribute('href')}`);
    }
  }
  for (const el of document.querySelectorAll('input, select, textarea')) {
    if ((el as HTMLInputElement).type === 'hidden') continue;
    const labelled =
      el.hasAttribute('aria-label') ||
      el.hasAttribute('aria-labelledby') ||
      (el.id && document.querySelector(`label[for="${el.id}"]`)) ||
      el.closest('label');
    if (!labelled) issues.push(`form control without label: ${el.outerHTML.slice(0, 80)}`);
  }
  for (const img of document.querySelectorAll('img')) {
    if (!img.hasAttribute('alt')) {
      issues.push(`img without alt: ${img.getAttribute('src')?.slice(0, 40)}`);
    }
  }
  return issues;
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Outside the unit (8900-8959), e2e (8960-8989) and smoke (8990-8994) ranges.
const PORT = 9300 + (process.pid % 50);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `phase2-${process.pid}@ghostledger.test`;
const PASSWORD = 'correct-horse-battery';
const BACKUP_PASSPHRASE = 'phase2-backup-passphrase';
const BROKER_NAME = 'Phase Two Probe';
const BROKER_URL = 'https://phase-two.example.test/opt-out';

const dataDir = path.join('/tmp/opencode', `gl-phase2-smoke-${process.pid}`);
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

/** Read-only count straight from the server's DB — the invariant, not a log line. */
function count(sql: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return Number((db.prepare(sql).get() as { n: number }).n);
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  child = spawn(path.join(projectRoot, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production', // serves the built dist/
      PORT: String(PORT),
      APP_URL: BASE,
      DB_PATH: dbPath,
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

  /** Profile & Vault -> the pane that carries Export / Restore / Wipe. */
  const openDataResetPane = async (): Promise<void> => {
    await nav('Vault');
    await page.locator('button:has-text("Data & Reset")').click();
    await page.locator('[data-testid="restore-zip-card"]').waitFor();
  };

  const signIn = async (): Promise<void> => {
    await page.locator('#signin-email').fill(EMAIL);
    await page.locator('#signin-password').fill(PASSWORD);
    await page.locator('#signin-password').press('Enter');
    await page.locator('section[aria-label="Exposure risk score"]').waitFor({ timeout: 30_000 });
  };

  const openBroker = async (): Promise<void> => {
    await nav('Cases');
    const search = page.locator('input[aria-label="Search brokers by name or domain"]');
    await search.fill(BROKER_NAME);
    const row = page.getByRole('button', { name: BROKER_NAME, exact: true });
    await row.waitFor({ timeout: 15_000 });
    await row.click();
  };

  try {
    // --- 1. signup -> recovery key -> onboarding --------------------------------
    step('signup -> one-time recovery key -> onboarding');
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
    await page.locator('#onboard-ln').fill('Phase');
    await page.locator('#onboard-city').fill('Seattle');
    await page.locator('#onboard-state').fill('WA');
    await page.locator('button[type="submit"]:has-text("Save & Continue to Dashboard")').click();
    await page.locator('section[aria-label="Exposure risk score"]').waitFor();

    // --- 2. custom broker + receipt evidence ------------------------------------
    step('custom broker -> assisted scan with receipt evidence (gallery 1)');
    await page.locator('button:has-text("Add custom broker")').click();
    const addForm = page.locator('form:has(h2:text("Add a custom broker"))');
    await addForm.waitFor();
    await addForm.locator('input[placeholder="Acme Removal"]').fill(BROKER_NAME);
    await addForm.locator('input[placeholder="https://example.com/opt-out"]').fill(BROKER_URL);
    await addForm.locator('button[type="submit"]:has-text("Add broker")').click();
    await page.locator('h1:text-is("' + BROKER_NAME + '")').waitFor({ timeout: 15_000 });

    await page
      .locator('button:has-text("Run Assisted Scan"), button:has-text("Run Recheck Scan")')
      .click();
    const scanDialog = page.locator('[role="dialog"]');
    await scanDialog.waitFor();
    await scanDialog.locator('button:has-text("Capture receipt")').click();
    await scanDialog.locator('button:has-text("Continue (I completed this step)")').click();
    await scanDialog.waitFor({ state: 'detached', timeout: 15_000 });
    await page.getByText('Evidence gallery (1)').waitFor({ timeout: 15_000 });

    // --- 3. vault sync: the evidence left the envelope as a blob ----------------
    step('vault sync: evidence stored as a server-side encrypted blob');
    await page.waitForFunction(
      () =>
        performance
          .getEntriesByType('resource')
          .some((e) => e.name.includes('/api/evidence-blob/')),
      undefined,
      { timeout: 20_000 }
    );
    assert.equal(count('SELECT COUNT(*) AS n FROM evidence_blobs'), 1, 'exactly one blob');
    const blobRow = (() => {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        return db
          .prepare('SELECT blob_sha256, iv_b64, ciphertext_b64 FROM evidence_blobs')
          .get() as { blob_sha256: string; iv_b64: string; ciphertext_b64: string };
      } finally {
        db.close();
      }
    })();
    assert.match(blobRow.blob_sha256, /^[0-9a-f]{64}$/, 'blob id is a plaintext SHA-256');
    assert.ok(!blobRow.ciphertext_b64.includes('data:image'), 'no plaintext data URL in the blob');

    // --- 4. encrypted export ----------------------------------------------------
    step('.glvault export downloads sealed; the ZIP export warns it is plaintext');
    await openDataResetPane();
    await page.getByText('This ZIP is NOT encrypted', { exact: false }).waitFor();
    await page.locator('[data-testid="glvault-passphrase"]').fill(BACKUP_PASSPHRASE);
    const glvaultDownload = page.waitForEvent('download', { timeout: 20_000 });
    await page.locator('[data-testid="export-glvault"]').click();
    const glvault = await glvaultDownload;
    assert.equal(glvault.suggestedFilename(), 'ghostledger-backup.glvault');
    const glvaultPath = path.join(dataDir, 'ghostledger-backup.glvault');
    await glvault.saveAs(glvaultPath);
    const glvaultText = fs.readFileSync(glvaultPath, 'utf8');
    assert.match(glvaultText, /"format":"ghostledger-glvault"/);
    assert.ok(!glvaultText.includes(EMAIL), 'account email must not appear in the clear');
    assert.ok(!glvaultText.includes('manifest.json'), 'no ZIP entry names in the clear');

    // --- 5. reload + unlock: evidence hydrated back from its blob ---------------
    step('reload + unlock: the gallery still renders the captured image');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#signin-email').waitFor({ timeout: 30_000 });
    await signIn();
    await openBroker();
    await page.getByText('Evidence gallery (1)').waitFor({ timeout: 20_000 });
    const src = await page
      .locator('img[src^="data:image/"]')
      .first()
      .getAttribute('src');
    assert.ok(src && src.startsWith('data:image/png;base64,'), 'hydrated evidence is a PNG data URL');

    // --- 6. restore the .glvault ------------------------------------------------
    step('restore .glvault -> unlock -> preview -> RESTORE -> chain re-verifies');
    await openDataResetPane();
    await page.locator('[data-testid="restore-zip-input"]').setInputFiles(glvaultPath);
    await page.locator('[data-testid="restore-glvault-passphrase"]').fill(BACKUP_PASSPHRASE);
    await page.locator('[data-testid="restore-glvault-unlock"]').click();
    const preview = page.locator('[data-testid="restore-preview"]');
    await preview.waitFor({ timeout: 30_000 });
    assert.match((await preview.innerText()).replace(/\s+/g, ' '), /· 1 evidence files/);
    await page.locator('[data-testid="restore-password"]').fill(PASSWORD);
    await page.locator('[data-testid="restore-confirm"]').fill('RESTORE');
    await page.locator('[data-testid="restore-submit"]').click();
    await page.locator('[data-testid="restore-success"]').waitFor({ timeout: 60_000 });

    await openBroker();
    await page.getByText('Evidence gallery (1)').waitFor({ timeout: 20_000 });
    await openLauncher('Open Proof File');
    await page.keyboard.press('Enter');
    await page.getByText(/Intact: \d+ entries linked by SHA-256/).waitFor({ timeout: 20_000 });

    // --- 7. accessibility across the four journeys ------------------------------
    step('a11y: Exposure, Cases, Proof and Vault pass the programmatic AA spot-check');
    for (const view of ['Exposure', 'Cases', 'Proof', 'Vault']) {
      await nav(view);
      await page.waitForTimeout(250);
      const violations = await page.evaluate(collectA11yViolations);
      assert.deepEqual(violations, [], `${view} accessibility violations:\n${violations.join('\n')}`);
    }

    // --- 8. wipe ----------------------------------------------------------------
    step('wipe: password + DELETE removes the account, the vault and its blobs');
    await openDataResetPane();
    await page.locator('button:has-text("Wipe All Local Data")').click();
    const wipeDialog = page.locator('#wipe-modal-title');
    await wipeDialog.waitFor();
    await page.locator('#wipe-password').fill(PASSWORD);
    await page.locator('#wipe-confirm-input').fill('DELETE');
    await page.locator('button[type="submit"]:has-text("Wipe All Local Data")').click();
    await page.locator('#signin-email, #signup-email').first().waitFor({ timeout: 30_000 });
    assert.equal(count('SELECT COUNT(*) AS n FROM evidence_blobs'), 0, 'blobs cascaded');
    assert.equal(count('SELECT COUNT(*) AS n FROM users'), 0, 'account gone');

    // --- 8. error budget --------------------------------------------------------
    step('error budget: console / page / unhandled / CSP all zero');
    const unhandled = await readWindowArray('__glsUnhandled');
    const csp = await readWindowArray('__glsCsp');
    assert.deepEqual(consoleErrors, [], `console errors:\n${consoleErrors.join('\n')}`);
    assert.deepEqual(pageErrors, [], `page errors:\n${pageErrors.join('\n')}`);
    assert.deepEqual(unhandled, [], `unhandled rejections:\n${unhandled.join('\n')}`);
    assert.deepEqual(csp, [], `CSP violations:\n${csp.join('\n')}`);

    console.log(`\nsmoke-phase2 PASSED — ${steps} steps, 0 console errors, 0 CSP violations.`);
  } finally {
    await page.context().browser()?.close();
    stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error('\nsmoke-phase2 FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
