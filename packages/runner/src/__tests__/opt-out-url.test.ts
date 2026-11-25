import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { BrokerSpec } from '@ghostledger/core';
import { FlowRunner } from '../runner.js';
import type { PauseForHuman, RunnerProfile } from '../types.js';

/**
 * The opt-out flow must start at spec.opt_out_url when declared — appending
 * /optout to url_base is wrong for 6 of the 7 Phase C brokers. A local
 * recording server (no network) asserts the FIRST requested path for both
 * the declared and the fallback case. Specs are https-only (P1-1), so the
 * spec carries an https base and a rewrite map points it at the local
 * http server — exactly what getMockUrlRewriteMap does in the web layer.
 */

const pauseForHuman: PauseForHuman = async () => ({ action: 'continue' });

const profile: RunnerProfile = {
  name_first: 'Test',
  name_last: 'Person',
  city: 'Springfield',
  state: 'IL',
  email: 'test.person@example.com',
  profile_url: 'https://www.url-broker.test/people/test-person',
};

interface RecordingServer {
  port: number;
  requests: string[];
  close: () => Promise<void>;
}

async function startRecordingServer(): Promise<RecordingServer> {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? '/');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body><input name="url" /></body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    requests,
    close: () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

function makeSpec(urlBase: string, optOutUrl?: string): BrokerSpec {
  return BrokerSpec.parse({
    id: 'url-broker',
    name: 'URL Broker',
    url_base: urlBase,
    ...(optOutUrl ? { opt_out_url: optOutUrl } : {}),
    opt_out_type: 'web_form',
    search_flow: [{ action: 'wait', selector: 'body', description: 'wait for body' }],
    opt_out_flow: [
      {
        action: 'fill',
        selector: 'input[name="url"]',
        value: '{{profile_url}}',
        description: 'fill listing url',
        timeout_ms: 5_000,
      },
      {
        action: 'pause_for_human',
        reason: 'final_submit',
        instruction: 'Review the form, then click Continue to submit it.',
      },
    ],
  });
}

describe('opt-out navigation URL', () => {
  let server: RecordingServer | undefined;
  let screenshotsDir: string | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
    if (screenshotsDir && fs.existsSync(screenshotsDir)) {
      fs.rmSync(screenshotsDir, { recursive: true, force: true });
    }
    screenshotsDir = undefined;
  });

  async function runOptOut(spec: BrokerSpec): Promise<string[]> {
    screenshotsDir = path.join(
      os.tmpdir(),
      `ghostledger-optout-url-${crypto.randomBytes(6).toString('hex')}`,
    );
    // Specs are https-only (P1-1), so rewrite every start URL the flow could
    // derive onto the local http recording server — swapping the scheme only,
    // so the first recorded path is still whichever one the runner picked.
    const rewriteMap: Record<string, string> = {};
    for (const candidate of [spec.opt_out_url, `${spec.url_base}/optout`]) {
      if (!candidate) continue;
      const local = new URL(candidate);
      local.protocol = 'http:';
      rewriteMap[candidate] = local.toString();
    }
    const runner = new FlowRunner({
      headless: true,
      screenshotsDir,
      pauseForHuman,
      urlRewriteMap: rewriteMap,
    });
    const result = await runner.runFlow(spec, 'opt_out', profile);
    expect(result.completed, `flow error: ${result.error ?? 'none'}`).toBe(true);
    return server!.requests;
  }

  it('navigates to spec.opt_out_url when declared', async () => {
    server = await startRecordingServer();
    const base = `https://127.0.0.1:${server.port}`;
    const requests = await runOptOut(makeSpec(base, `${base}/opt-out`));
    expect(requests[0]).toBe('/opt-out');
  }, 30_000);

  it('falls back to ${url_base}/optout when opt_out_url is omitted', async () => {
    server = await startRecordingServer();
    const requests = await runOptOut(makeSpec(`https://127.0.0.1:${server.port}`));
    expect(requests[0]).toBe('/optout');
  }, 30_000);
});
