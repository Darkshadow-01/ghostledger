import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { chromium } from 'playwright';
import { assertSafetyInvariants } from '@ghostledger/core';
import { loadAllSpecs } from '../spec-loader.js';
import { probe, type DriftResult } from './drift-probe.js';

/**
 * `pnpm drift` — opt-in, rate-limited, zero-PII live canary.
 *
 * Probes each spec's landing + opt-out URL with commit-bounded navigation and
 * checks selector PRESENCE only: never fills, never submits, never queries a
 * name — no profile data is loaded here at all. Headless: a challenge is a
 * classification result (challenge_gated), never something to solve.
 *
 * Not a gate: never referenced by test/eval/e2e turbo tasks.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const REPORT_PATH = path.join(REPO_ROOT, 'drift-report.json');

type Summary = Record<DriftResult['classification'], number>;

async function runCanary(): Promise<DriftResult[]> {
  const specs = loadAllSpecs();
  // Live canary safety gate: never probe a spec that could act, not just classify.
  for (const spec of specs) assertSafetyInvariants(spec);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const results: DriftResult[] = [];
    for (const spec of specs) {
      results.push(await probe(page, spec, 'search'));
      results.push(await probe(page, spec, 'opt_out'));
      // shortcut: fixed 2s rate limit, add a --delay flag if brokers exceed ~20
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    await context.close();
    return results;
  } finally {
    await browser.close();
  }
}

function summarize(results: DriftResult[]): Summary {
  const summary: Summary = { healthy: 0, selector_drifted: 0, challenge_gated: 0, unreachable: 0 };
  for (const r of results) summary[r.classification] += 1;
  return summary;
}

function renderMarkdown(results: DriftResult[], summary: Summary): string {
  const rows = results
    .map((r) => `| ${r.brokerId} | ${r.phase} | ${r.classification} | ${r.url} |`)
    .join('\n');
  return [
    `# Drift report — ${new Date().toISOString()}`,
    '',
    `healthy: ${summary.healthy} · selector_drifted: ${summary.selector_drifted} · ` +
      `challenge_gated: ${summary.challenge_gated} · unreachable: ${summary.unreachable}`,
    '',
    '| broker | phase | classification | url |',
    '|---|---|---|---|',
    rows,
    '',
    `Full report: drift-report.json (gitignored, regenerated per run)`,
  ].join('\n');
}

describe('pnpm drift — live broker canary (network, opt-in, never a gate)', () => {
  it('classifies every broker spec and writes drift-report.json', async () => {
    const results = await runCanary();
    expect(results.length).toBeGreaterThan(0);
    const summary = summarize(results);
    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify({ generatedAt: Date.now(), summary, brokers: results }, null, 2),
    );
    console.log(renderMarkdown(results, summary));
  }, 600_000);
});
