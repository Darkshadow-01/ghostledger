/**
 * Phase 1 exit evidence — password-reset form traced end-to-end in a real browser:
 *
 *   signup form -> one-time recovery key -> forgot-password form (generic notice)
 *   -> outbox token -> reset URL -> masked email display (raw address absent)
 *   -> recovery key + new password -> authenticated -> old password rejected
 *   -> new password accepted
 *
 * Asserts 0 console/page errors. Temp DB + server torn down in `finally`.
 *
 * Run: npx tsx tasks/reset-form-trace.ts   (requires `npm run build` first)
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Outside the unit (8900-8959), e2e (8960-8989) and smoke (8990-8994) ranges.
const PORT = 9300 + (process.pid % 50);
const BASE = `http://localhost:${PORT}`;

const EMAIL = `trace-${process.pid}@ghostledger.test`;
const OLD_PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'Tr0ub4dor-and3-passphrase';

const dataDir = path.join('/tmp/opencode', `gl-reset-trace-${process.pid}`);
const outboxPath = path.join(dataDir, 'outbox.ndjson');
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

function readOutboxToken(email: string): Promise<string> {
  const deadline = Date.now() + 10_000;
  const poll = async (): Promise<string> => {
    try {
      const raw = fs.readFileSync(outboxPath, 'utf8');
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { to: string; text: string };
        if (msg.to !== email) continue;
        const match = msg.text.match(/reset_token=([^&\s"'<>]+)/);
        if (match) return decodeURIComponent(match[1]);
      }
    } catch {
      /* outbox not written yet */
    }
    if (Date.now() > deadline) throw new Error(`no reset message for ${email} in outbox`);
    await new Promise((r) => setTimeout(r, 100));
    return poll();
  };
  return poll();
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
      DB_PATH: path.join(dataDir, 'trace.db'),
      MAIL_OUTBOX_PATH: outboxPath,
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

  try {
    // --- 1. signup form -> one-time recovery key --------------------------------
    step('signup form creates the account and shows the one-time recovery key');
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('button[type="button"]:has-text("Create account")').click();
    await page.locator('#signup-email').waitFor();
    await page.locator('#signup-email').fill(EMAIL);
    await page.locator('#signup-password').fill(OLD_PASSWORD);
    await page.locator('label:has-text("I agree to the") input[type="checkbox"]').check();
    await page.locator('button[type="submit"]:has-text("Create account")').click();
    await page.locator('[data-testid="one-time-recovery-key"]').waitFor();
    const recoveryKey = await page.$$eval(
      '[data-testid="one-time-recovery-key"] .select-all > span',
      (els) => els.map((e) => (e.textContent ?? '').trim()).join('-')
    );
    assert.match(recoveryKey, /^GL(-\w+)+$/, `extracted key looks wrong: ${recoveryKey}`);

    // --- 2. forgot-password form (generic notice, no enumeration) ---------------
    step('forgot-password form answers identically for a registered address');
    await page.context().clearCookies(); // signup session must not shadow the reset flow
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('button:has-text("Get 15-min reset link")').click();
    await page.locator('#reset-req-email').waitFor();
    await page.locator('#reset-req-email').fill(EMAIL);
    await page.locator('button[type="submit"]:has-text("Send 15-minute reset link")').click();
    await page.getByText('If that email address is registered', { exact: false }).waitFor();

    // --- 3. outbox token -> reset URL -> masked display --------------------------
    step('reset URL shows the masked address; the raw email never renders');
    const token = await readOutboxToken(EMAIL);
    assert.ok(token.length >= 32, 'outbox must carry a real token');
    await page.goto(`${BASE}/?reset_token=${encodeURIComponent(token)}`, {
      waitUntil: 'networkidle',
    });
    await page.locator('#reset-rec-key').waitFor({ timeout: 15_000 });
    const intro = (await page.locator('p:has-text("Resetting password for")').textContent()) ?? '';
    assert.match(intro, /\w\*\*\*@/, `masked address must render, got: ${intro}`);
    assert.ok(!intro.includes(EMAIL), `raw email leaked into the reset form: ${intro}`);

    // --- 4. recovery key + new password -> authenticated -------------------------
    step('recovery key + new password complete the reset and authenticate');
    await page.locator('#reset-rec-key').fill(recoveryKey);
    await page.locator('#reset-new-pw').fill(NEW_PASSWORD);
    await page.locator('button[type="submit"]:has-text("Confirm password reset")').click();
    await page.locator('#reset-rec-key').waitFor({ state: 'detached', timeout: 15_000 });
    assert.equal(
      await page.locator('#signin-email').count(),
      0,
      'reset success must authenticate straight into the app'
    );
    let session = await page.request.get(`${BASE}/api/auth/session`);
    assert.equal((await session.json()).authenticated, true, 'session must be authenticated');

    // --- 5. old password rejected, new password accepted -------------------------
    step('old password is rejected; the new password signs in');
    await page.context().clearCookies();
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('#signin-email').waitFor();
    await page.locator('#signin-email').fill(EMAIL);
    await page.locator('#signin-password').fill(OLD_PASSWORD);
    await page.locator('#signin-password').press('Enter');
    const alert = page.locator('[role="alert"]');
    await alert.first().waitFor({ timeout: 15_000 });
    assert.ok(
      ((await alert.first().textContent()) ?? '').trim().length > 0,
      'wrong password must surface an error'
    );
    assert.equal(
      await page.locator('#signin-email').count(),
      1,
      'wrong password must stay on the sign-in form'
    );

    await page.locator('#signin-password').fill(NEW_PASSWORD);
    await page.locator('#signin-password').press('Enter');
    await page.locator('#signin-email').waitFor({ state: 'detached', timeout: 15_000 });
    session = await page.request.get(`${BASE}/api/auth/session`);
    assert.equal((await session.json()).authenticated, true, 'new password must authenticate');

    // --- 6. error budget ---------------------------------------------------------
    step('error budget: console / page / unhandled / CSP all zero');
    const unhandled = await readWindowArray('__glsUnhandled');
    const csp = await readWindowArray('__glsCsp');
    // Step 5's wrong-password attempt is the one deliberate 401 in this trace.
    const deliberate401 =
      'Failed to load resource: the server responded with a status of 401 (Unauthorized)';
    const deliberate = consoleErrors.filter((e) => e === deliberate401);
    assert.equal(deliberate.length, 1, `expected exactly one deliberate 401, got ${deliberate.length}`);
    assert.deepEqual(
      consoleErrors.filter((e) => e !== deliberate401),
      [],
      `console errors:\n${consoleErrors.join('\n')}`
    );
    assert.deepEqual(pageErrors, [], `page errors:\n${pageErrors.join('\n')}`);
    assert.deepEqual(unhandled, [], `unhandled rejections:\n${unhandled.join('\n')}`);
    assert.deepEqual(csp, [], `CSP violations:\n${csp.join('\n')}`);

    console.log(
      `\nreset-form-trace PASSED — ${steps} steps, masked display verified, 0 console errors.`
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
  console.error('\nreset-form-trace FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
