import { describe, it, expect, afterAll } from 'vitest';
import http from 'node:http';
import type { Socket } from 'node:net';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { BrokerSpec } from '@ghostledger/core';
import { FlowRunner, type FlowExecutionResult, type RunnerProfile } from '@ghostledger/runner';
import { MockPauseHandler } from './mock-pause.js';

/**
 * Challenge-entry eval: broker entry points (Whitepages, BeenVerified) serve a
 * Cloudflare challenge whose document gets replaced — DOMContentLoaded never
 * fires for the runner's navigation. The runner must still open the page and
 * surface pause_for_human so a human can pass the challenge manually
 * (whitepages spec: "runner opens the page and immediately pauses").
 *
 * The server sends headers + a partial HTML fragment and never ends the
 * response, so DCL cannot fire — mirroring the live stall offline.
 */

const profile: RunnerProfile = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
};

const spec = BrokerSpec.parse({
  id: 'challenge-entry',
  name: 'Challenge Entry Fixture',
  url_base: 'https://127.0.0.1:9',
  opt_out_type: 'captcha_gated',
  found_if: { selector: '.listing-card', description: 'fixture listing marker' },
  search_flow: [
    { action: 'screenshot', selector: 'body', description: 'capture entry page' },
    {
      action: 'pause_for_human',
      reason: 'captcha',
      instruction: 'Pass the browser challenge in the window, then click Continue.',
    },
  ],
  opt_out_flow: [
    {
      action: 'pause_for_human',
      reason: 'captcha',
      instruction: 'Pass the browser challenge in the window, then click Continue.',
    },
  ],
});

const screenshotsDir = path.join(
  os.tmpdir(),
  `ghostledger-challenge-${crypto.randomBytes(6).toString('hex')}`,
);

// Fixture mode: this eval navigates to a loopback http:// URL that never
// passes through BrokerSpec (https-only). The runner's navigation gate (P1-1)
// grants loopback http only while mock brokers are enabled.
process.env.GHOSTLEDGER_MOCK_BROKERS ??= '1';

let server: http.Server;
let baseUrl: string;
const openSockets = new Set<Socket>();

afterAll(async () => {
  for (const s of openSockets) s.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(screenshotsDir, { recursive: true, force: true });
});

describe('Challenge-entry navigation (DCL never fires)', () => {
  it('opens the stalled page and still surfaces the human pause gate', async () => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      // Partial document: parser starts, then the response stalls forever.
      res.write(
        '<!DOCTYPE html><html><head><title>Checking your browser</title></head>' +
          '<body><div class="challenge">Checking your browser before you continue',
      );
      // No res.end() — DOMContentLoaded must never fire.
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('server did not bind a port');
    baseUrl = `http://127.0.0.1:${addr.port}/`;
    server.on('connection', (socket) => {
      openSockets.add(socket);
      socket.on('close', () => openSockets.delete(socket));
    });

    const pauseHandler = new MockPauseHandler('continue');
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman: pauseHandler.getHandler(),
    });

    let result: FlowExecutionResult | undefined;
    // The DCL-blocking goto (pre-fix) makes this time out at 30s — red run.
    result = await runner.runFlow(spec, 'search', profile, baseUrl);

    expect(result.completed).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.aborted).toBe(false);
    // The human gate must surface even though the document never finished loading.
    expect(pauseHandler.calls.length).toBe(1);
    expect(result.listingState).toBe('not_found');
  }, 45_000);
});
