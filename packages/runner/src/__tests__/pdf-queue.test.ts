import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * HARDENING-AUDIT.md P2-13: renderPdf launched a fresh Chromium per call, so
 * N concurrent dossier requests meant N browsers (measured: 402 ms and +2 MB
 * RSS each; 4 requests could exhaust RAM on a small machine).
 *
 * Only Playwright is faked — the queue under test is the real module — and
 * the fake tracks how many browsers are alive at once, which is the
 * invariant the plan asks for: 4 concurrent renders, <=1 Chromium.
 */
const stats = vi.hoisted(() => ({ alive: 0, maxAlive: 0 }));

vi.mock('playwright', () => ({
  chromium: {
    launch: async () => {
      stats.alive += 1;
      stats.maxAlive = Math.max(stats.maxAlive, stats.alive);
      return {
        newPage: async () => ({
          setContent: async () => undefined,
          pdf: async () => Buffer.from('%PDF-1.4 fake'),
        }),
        close: async () => {
          stats.alive -= 1;
        },
      };
    },
  },
}));

import { renderPdf } from '../pdf.js';

describe('renderPdf concurrency bound (P2-13)', () => {
  beforeEach(() => {
    stats.alive = 0;
    stats.maxAlive = 0;
  });

  it('renders four concurrent documents with at most one browser alive', async () => {
    const results = await Promise.all([
      renderPdf('<p>one</p>'),
      renderPdf('<p>two</p>'),
      renderPdf('<p>three</p>'),
      renderPdf('<p>four</p>'),
    ]);

    expect(results).toHaveLength(4);
    for (const pdf of results) {
      expect(pdf.length).toBeGreaterThan(0);
    }
    expect(stats.maxAlive).toBeLessThanOrEqual(1);
  });

  it('keeps serving after a render, queue intact', async () => {
    await renderPdf('<p>first</p>');
    const again = await renderPdf('<p>second</p>');
    expect(again.length).toBeGreaterThan(0);
    expect(stats.maxAlive).toBe(1);
  });
});
