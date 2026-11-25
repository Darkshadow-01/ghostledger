import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import { BrokerSpec, assertSafetyInvariants, getPauseSteps } from '@ghostledger/core';
import { FlowRunner, type FlowExecutionResult, type RunnerProfile } from '@ghostledger/runner';
import { startFixtureServer, type FixtureServer } from './harness.js';
import { MockPauseHandler } from './mock-pause.js';
import { captureConsole, assertNoPii } from './pii-harness.js';

// Fixture mode: these evals navigate to loopback http:// fixture URLs that
// never pass through BrokerSpec (https-only). The runner's navigation gate
// (P1-1) grants loopback http only while mock brokers are enabled.
process.env.GHOSTLEDGER_MOCK_BROKERS ??= '1';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BROKERS_DIR = path.resolve(__dirname, '../../../brokers');

describe('Offline Broker Evals against Sanitized Fixtures', () => {
  let server: FixtureServer;
  let tempScreenshotsDir: string;

  const testProfile: RunnerProfile = {
    name_first: 'John',
    name_last: 'Smith',
    city: 'Springfield',
    state: 'IL',
    email: 'john.smith.eval@example.com',
    phone: '+12175550143',
    profile_url: 'https://www.spokeo.com/John-Smith/Illinois/Springfield/fixture-id-1',
    dob_year: 1982,
  };

  /** Every profile field value that must never appear in logs (AGENTS.md). */
  const TEST_PII_STRINGS = [
    testProfile.name_first,
    testProfile.name_last,
    testProfile.email,
    testProfile.city,
    testProfile.phone,
    testProfile.profile_url,
  ].filter((s): s is string => Boolean(s));

  beforeAll(async () => {
    server = await startFixtureServer();
    tempScreenshotsDir = path.join(os.tmpdir(), `ghostledger-eval-ss-${crypto.randomBytes(6).toString('hex')}`);
    fs.mkdirSync(tempScreenshotsDir, { recursive: true });
  });

  afterAll(async () => {
    await server.close();
    if (fs.existsSync(tempScreenshotsDir)) {
      fs.rmSync(tempScreenshotsDir, { recursive: true, force: true });
    }
  });

  // Every brokers/<id>/spec.yaml is eval'd — no hardcoded list to drift.
  const brokerIds = fs
    .readdirSync(BROKERS_DIR)
    .filter((id) => fs.existsSync(path.join(BROKERS_DIR, id, 'spec.yaml')));

  for (const id of brokerIds) {
    describe(`Broker: ${id}`, () => {
      const specPath = path.join(BROKERS_DIR, id, 'spec.yaml');
      const rawYaml = fs.readFileSync(specPath, 'utf-8');
      const spec = BrokerSpec.parse(yaml.parse(rawYaml));
      // Pause gates each broker's opt-out flow must trigger (derived, not hand-listed).
      const expectedPauseReasons = getPauseSteps(spec).map((p) => p.reason);

      it('satisfies BrokerSpec schema and safety invariants', () => {
        expect(spec.id).toBe(id);
        expect(() => assertSafetyInvariants(spec)).not.toThrow();
      });

      it('executes search_flow successfully offline against fixture', async () => {
        const pauseHandler = new MockPauseHandler('continue');
        const runner = new FlowRunner({
          headless: true,
          screenshotsDir: tempScreenshotsDir,
          pauseForHuman: pauseHandler.getHandler(),
          urlRewriteMap: server.getUrlRewriteMap('search'),
        });

        let result: FlowExecutionResult | undefined;
        const consoleLines = await captureConsole(async () => {
          result = await runner.runFlow(spec, 'search', testProfile);
        });

        expect(result?.completed).toBe(true);
        expect(result?.aborted).toBe(false);
        expect(result?.error).toBeUndefined();
        expect(result?.steps.length).toBeGreaterThan(0);

        // Declarative found_if classification: fixture contains result cards.
        expect(result?.listingState).toBe('found');

        // Zero PII in logs while the flow ran with the test profile.
        assertNoPii(consoleLines, TEST_PII_STRINGS);

        // Evidence filenames are {uuid}-{kind}.png — never profile-derived.
        for (const p of result?.evidencePaths ?? []) {
          expect(path.basename(p)).toMatch(
            /^[0-9a-f-]{36}-(before_scan|after_submit|recheck|pause)\.png$/,
          );
        }
      }, 30000);

      it('classifies a no-listings page as not_found via found_if', async () => {
        const pauseHandler = new MockPauseHandler('continue');
        const runner = new FlowRunner({
          headless: true,
          screenshotsDir: tempScreenshotsDir,
          pauseForHuman: pauseHandler.getHandler(),
        });

        // Serve the zero-result fixture directly (navigation-free page).
        const initialUrl = `${server.baseUrl}/no-listings/${id}.html`;
        let result: FlowExecutionResult | undefined;
        const consoleLines = await captureConsole(async () => {
          result = await runner.runFlow(spec, 'search', testProfile, initialUrl);
        });

        expect(result?.completed).toBe(true);
        expect(result?.error).toBeUndefined();
        expect(result?.listingState).toBe('not_found');
        assertNoPii(consoleLines, TEST_PII_STRINGS);
      }, 30000);

      it('executes opt_out_flow offline and triggers all required pause gates', async () => {
        const pauseHandler = new MockPauseHandler('continue');
        const runner = new FlowRunner({
          headless: true,
          screenshotsDir: tempScreenshotsDir,
          pauseForHuman: pauseHandler.getHandler(),
          urlRewriteMap: server.getUrlRewriteMap('opt_out'),
        });

        const result = await runner.runFlow(spec, 'opt_out', testProfile);
        expect(result.completed, `flow error: ${result.error ?? 'none'}`).toBe(true);
        expect(result.aborted).toBe(false);
        expect(result.error).toBeUndefined();

        // Verify that all expected human pause gates fired
        const triggeredReasons = pauseHandler.calls.map((c) => c.reason);
        for (const expectedReason of expectedPauseReasons) {
          expect(triggeredReasons).toContain(expectedReason);
        }

        // Verify each pause provided clear, non-empty instructions
        for (const call of pauseHandler.calls) {
          expect(call.instruction.length).toBeGreaterThan(15);
          expect(fs.existsSync(call.screenshotBefore)).toBe(true);
        }
      }, 30000);

      it('honors human abort during verification pauses without proceeding', async () => {
        const pauseHandler = new MockPauseHandler('abort');
        const runner = new FlowRunner({
          headless: true,
          screenshotsDir: tempScreenshotsDir,
          pauseForHuman: pauseHandler.getHandler(),
          urlRewriteMap: server.getUrlRewriteMap('opt_out'),
        });

        const result = await runner.runFlow(spec, 'opt_out', testProfile);
        expect(result.completed).toBe(false);
        expect(result.aborted).toBe(true);
        expect(result.error).toBeDefined();
      }, 30000);
    });
  }
});
