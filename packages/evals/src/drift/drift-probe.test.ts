import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import type { Page, Response } from 'playwright';
import { BrokerSpec } from '@ghostledger/core';
import { probe } from './drift-probe.js';

/**
 * Drift must bound every navigation: a stalled broker page must not eat the
 * whole canary budget, otherwise drift-report.json never gets written.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const specPath = path.join(__dirname, '../../../../brokers/spokeo/spec.yaml');
const spec = BrokerSpec.parse(yaml.parse(fs.readFileSync(specPath, 'utf8')));

function fakePage(): { page: Page; goto: ReturnType<typeof vi.fn> } {
  const goto = vi.fn(async () => ({ status: () => 200 }) as unknown as Response);
  const page = {
    goto,
    waitForFunction: vi.fn(async () => undefined),
    content: vi.fn(async () => '<html><body></body></html>'),
    locator: vi.fn(() => ({ count: async () => 0 })),
  };
  return { page: page as unknown as Page, goto };
}

describe('drift probe navigation timeout', () => {
  it('bounds each goto to 10s so a stalled broker cannot stall the canary', async () => {
    const { page, goto } = fakePage();
    await probe(page, spec, 'search');

    expect(goto).toHaveBeenCalledTimes(1);
    expect(goto).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ waitUntil: 'commit', timeout: 10_000 }),
    );
  });
});
