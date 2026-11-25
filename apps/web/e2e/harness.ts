import http from 'node:http';
import type { Socket } from 'node:net';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { expect } from 'vitest';

/** Synthetic profile for e2e — never a real person (AGENTS.md fixture rule). */
export const PASSPHRASE = 'E2eVaultPassphrase1!';
export const PII = {
  first: 'Zebulon',
  last: 'Quixote',
  email: 'zebulon.quixote@example.com',
  city: 'Xanadu',
  state: 'WA',
  phone: '+15550001111',
} as const;

/** Case-sensitive markers that must never appear in logs or console output. */
export const PII_MARKERS: readonly string[] = [
  PII.first,
  PII.last,
  PII.email,
  PII.city,
  PII.phone,
];

export function makeTempVaultDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ghostledger-e2e-'));
}

// ─── Mock broker server ──────────────────────────────────────────────────────

export type Scenario = 'listing' | 'no_listing' | 'stalled_challenge';

export interface MockBroker {
  origin: string;
  setScenario: (scenario: Scenario) => Promise<void>;
  /** Count of page requests served (path only — never query strings, which carry PII). */
  pageRequestCount: () => number;
  close: () => Promise<void>;
}

function searchEntryHtml(brokerId: string): string {
  return `<!DOCTYPE html><html><head><title>Mock ${brokerId}</title></head><body>
<form action="/${brokerId}/search/results" method="get">
<input type="text" name="q" placeholder="Search people" />
<button type="submit" class="header-search-button">Search</button>
</form></body></html>`;
}

function resultsHtml(scenario: Scenario): string {
  const body =
    scenario === 'listing'
      ? '<div class="results"><div class="card" data-name="listing-1"><h2>Profile match</h2></div></div>'
      : '<div class="results"><h2>No results found</h2></div>';
  return `<!DOCTYPE html><html><head><title>Results</title></head><body>${body}</body></html>`;
}

function optOutHtml(brokerId: string): string {
  return `<!DOCTYPE html><html><head><title>Opt out</title></head><body>
<form action="/${brokerId}/optout/submit" method="get">
<input type="url" name="url" placeholder="Enter URL here" required />
<input type="email" name="email" placeholder="Enter email address here" required />
<button type="submit" class="responsive-button">OPT OUT</button>
</form></body></html>`;
}

/** Headers + partial document, response never ends: DOMContentLoaded never fires. */
function stallResponse(res: http.ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.write(
    '<!DOCTYPE html><html><head><title>Checking your browser</title></head>' +
      '<body><div class="challenge">Checking your browser before you continue',
  );
  // No res.end() — mirrors the live challenge stall offline.
}

function serveBrokerPage(pathname: string, scenario: Scenario, res: http.ServerResponse): void {
  const [id, segment, sub] = pathname.split('/').filter(Boolean);
  if (!id || !segment) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  if (segment === 'search' && scenario === 'stalled_challenge' && sub !== 'results') {
    stallResponse(res);
    return;
  }
  const html =
    segment === 'search'
      ? sub === 'results'
        ? resultsHtml(scenario)
        : searchEntryHtml(id)
      : // The offline adapter routes by flowKind ('opt_out'); accept the
        // bare spelling too so fixture forms stay reachable either way.
      segment === 'optout' ||
      segment === 'opt_out'
        ? optOutHtml(id)
        : null;
  if (!html) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

export async function startMockBroker(): Promise<MockBroker> {
  let scenario: Scenario = 'listing';
  let pageRequests = 0;
  const sockets = new Set<Socket>();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/__control' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        const parsed = JSON.parse(body) as { scenario: Scenario };
        scenario = parsed.scenario;
        res.statusCode = 204;
        res.end();
      });
      return;
    }
    // Never log request URLs: search queries carry profile PII.
    pageRequests += 1;
    serveBrokerPage(url.pathname, scenario, res);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('mock broker failed to bind a port');
  }
  const origin = `http://127.0.0.1:${address.port}`;

  return {
    origin,
    setScenario: async (next: Scenario) => {
      const resp = await fetch(`${origin}/__control`, {
        method: 'POST',
        body: JSON.stringify({ scenario: next }),
      });
      if (!resp.ok) {
        throw new Error(`mock control rejected scenario toggle: ${resp.status}`);
      }
    },
    pageRequestCount: () => pageRequests,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

// ─── Next.js server under test ───────────────────────────────────────────────

export interface NextServer {
  baseUrl: string;
  logs: string[];
  stop: () => Promise<void>;
}

function webDir(): string {
  return fileURLToPath(new URL('..', import.meta.url));
}

function nextBin(): string {
  return path.join(webDir(), 'node_modules', 'next', 'dist', 'bin', 'next');
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        reject(new Error('failed to reserve a port'));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

async function waitForServer(baseUrl: string, child: ChildProcess, logs: string[]): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`next server exited early (${child.exitCode}):\n${logs.join('')}`);
    }
    try {
      const resp = await fetch(baseUrl, { signal: AbortSignal.timeout(2_000) });
      if (resp.status < 600) return;
    } catch {
      // Not listening yet — retry.
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`next server did not become ready:\n${logs.join('')}`);
}

function stopChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
    child.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

export async function startNextServer(opts: {
  vaultDir: string;
  mockOrigin: string;
}): Promise<NextServer> {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [nextBin(), 'start', '-p', String(port)], {
    cwd: webDir(),
    env: {
      ...process.env,
      GHOSTLEDGER_VAULT_PATH: opts.vaultDir,
      GHOSTLEDGER_MOCK_BROKERS: JSON.stringify({ spokeo: opts.mockOrigin }),
      GHOSTLEDGER_HEADLESS: '1',
      // D6 read-site clock: +40 days makes the 30-day recheck deadline
      // overdue for the statutory-notice and due-filter tests. Vault writes
      // keep the real Date.now — only appClockNow() reads this offset.
      GHOSTLEDGER_CLOCK_OFFSET_MS: '3456000000',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
  await waitForServer(baseUrl, child, logs);
  return { baseUrl, logs, stop: () => stopChild(child) };
}

// ─── UI browser under test ───────────────────────────────────────────────────

export interface Ui {
  page: Page;
  /** Every browser console message + page error, for zero-PII assertions. */
  consoleLines: string[];
  /** Messages of every dialog (confirm/prompt/alert) the app opened. */
  dialogMessages: string[];
  /** Unique hostnames of every http(s) page request — zero-egress audit. */
  externalHosts: string[];
  setPromptReply: (reply: string) => void;
  close: () => Promise<void>;
}

export async function launchUi(baseUrl: string): Promise<Ui> {
  const browser: Browser = await chromium.launch({ headless: true });
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  const consoleLines: string[] = [];
  const dialogMessages: string[] = [];
  const externalHosts: string[] = [];
  let promptReply = '';

  page.on('console', (msg) => consoleLines.push(`${msg.type()}: ${msg.text()}`));
  page.on('pageerror', (err) => consoleLines.push(`pageerror: ${err.message}`));
  page.on('dialog', (dialog) => {
    dialogMessages.push(dialog.message());
    if (dialog.type() === 'prompt') {
      void dialog.accept(promptReply);
    } else {
      void dialog.accept();
    }
  });
  // Zero-egress rule: only localhost origins may ever be requested. Hostnames
  // only — never full URLs (they can carry profile query params).
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('http://') && !url.startsWith('https://')) return;
    const host = new URL(url).hostname;
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]') {
      if (!externalHosts.includes(host)) externalHosts.push(host);
    }
  });

  return {
    page,
    consoleLines,
    dialogMessages,
    externalHosts,
    setPromptReply: (reply: string) => {
      promptReply = reply;
    },
    close: async () => {
      await context.close();
      await browser.close();
    },
  };
}

// ─── Shared flows & assertions ───────────────────────────────────────────────

/** Creates the vault from first-run state: fills the profile + passphrase. */
export async function completeProfileSetup(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/setup`);
  await page.fill('#nameFirst', PII.first);
  await page.fill('#nameLast', PII.last);
  await page.fill('#email', PII.email);
  await page.fill('#city', PII.city);
  await page.fill('#state', PII.state);
  await page.fill('#phone', PII.phone);
  await page.fill('#passphrase', PASSPHRASE);
  await page.getByRole('button', { name: 'Save Encrypted Profile' }).click();
  await page
    .getByText('Profile saved securely in local encrypted vault.')
    .waitFor({ state: 'visible', timeout: 60_000 });
}

/**
 * vitest has no DOM matchers (no jest-dom), so visibility waits go through
 * Playwright's own locator polling.
 */
export async function expectVisible(locator: Locator, timeout = 20_000): Promise<void> {
  await locator.waitFor({ state: 'visible', timeout });
}

/** Zero-PII gate: no synthetic profile marker may appear in captured output. */
export function assertNoPii(lines: readonly string[], label: string): void {
  for (const line of lines) {
    for (const marker of PII_MARKERS) {
      expect(line, `${label} leaked a PII marker`).not.toContain(marker);
    }
  }
}

/** Minimal store-only ZIP central-directory walker (entry names only). */
export function listZipEntryNames(zip: Buffer): string[] {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('EOCD record not found in export zip');
  }
  const total = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let n = 0; n < total; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) {
      throw new Error('central directory signature mismatch in export zip');
    }
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    names.push(zip.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}
