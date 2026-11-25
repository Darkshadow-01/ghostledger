import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrokerSpec } from '@ghostledger/core';
import { FlowRunner } from '../runner.js';
import type { PauseForHuman, RunnerProfile } from '../types.js';

/**
 * HARDENING-AUDIT.md P1-2: pause_for_human was awaited with no deadline and
 * runFlow had no total budget, so a human who never came back left the session
 * paused and Chromium alive forever (the observed 300s hang). Both waits must
 * be bounded, and runFlow must settle — settling is what proves the finally
 * block ran context.close()/browser.close().
 */

const spec = BrokerSpec.parse({
  id: 'timeout-broker',
  name: 'Timeout Broker',
  url_base: 'https://www.timeout-broker.example',
  opt_out_type: 'web_form',
  found_if: { selector: '.listing-card', description: 'listing marker' },
  search_flow: [
    { action: 'screenshot', selector: 'body', description: 'capture entry page' },
    {
      action: 'pause_for_human',
      reason: 'captcha',
      instruction: 'Pass the challenge in the window, then click Continue.',
    },
  ],
  opt_out_flow: [
    { action: 'pause_for_human', reason: 'final_submit', instruction: 'Review, then submit.' },
  ],
});

const profile: RunnerProfile = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
};

/** Never settles — models a human who walked away from the CAPTCHA. */
const hungPause: PauseForHuman = () => new Promise(() => {});

interface PageServer {
  origin: string;
  close: () => Promise<void>;
}

async function startPageServer(): Promise<PageServer> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body><div class="listing-card">listing</div></body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

let server: PageServer | undefined;
let screenshotsDir: string;

async function makeRunner(
  pauseTimeoutMs?: number,
  totalTimeoutMs?: number,
): Promise<FlowRunner> {
  server = await startPageServer();
  screenshotsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghostledger-timeout-'));
  return new FlowRunner({
    headless: true,
    screenshotsDir,
    pauseForHuman: hungPause,
    urlRewriteMap: { 'www.timeout-broker.example': server.origin },
    ...(pauseTimeoutMs !== undefined ? { pauseTimeoutMs } : {}),
    ...(totalTimeoutMs !== undefined ? { totalTimeoutMs } : {}),
  });
}

describe('bounded scan time (P1-2)', () => {
  afterEach(async () => {
    await server?.close();
    server = undefined;
    if (screenshotsDir) fs.rmSync(screenshotsDir, { recursive: true, force: true });
  });

  it('gives up on a pause_for_human that never resolves', async () => {
    const runner = await makeRunner(500);
    const startedAt = Date.now();
    const result = await runner.runFlow(spec, 'search', profile);
    // Red was "never settles" (hung to the 20 s test timeout); 10 s still
    // proves settling while tolerating a loaded machine.
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    expect(result.completed).toBe(false);
    expect(result.aborted).toBe(false);
    expect(result.error).toMatch(/timed out/i);
  }, 20_000);

  it('enforces a total deadline even while a pause is still pending', async () => {
    const runner = await makeRunner(3_000, 400);
    const startedAt = Date.now();
    await expect(runner.runFlow(spec, 'search', profile)).rejects.toThrow(/timed out/i);
    expect(Date.now() - startedAt).toBeLessThan(8_000);
  }, 20_000);

  it('still completes normally when the human continues in time', async () => {
    server = await startPageServer();
    screenshotsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghostledger-timeout-'));
    let calls = 0;
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman: async () => {
        calls += 1;
        return { action: 'continue' as const };
      },
      urlRewriteMap: { 'www.timeout-broker.example': server.origin },
      pauseTimeoutMs: 10_000,
    });
    const result = await runner.runFlow(spec, 'search', profile);
    expect(result.completed, `flow error: ${result.error ?? 'none'}`).toBe(true);
    expect(calls).toBe(1);
  }, 20_000);
});
