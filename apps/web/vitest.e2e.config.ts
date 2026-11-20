import { defineConfig } from 'vitest/config';

/**
 * End-to-end suite: real `next start` server + Playwright-driven UI against a
 * local mock broker. One temp vault per test file; files never run in parallel
 * (each spawns its own server + browser pair).
 */
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    teardownTimeout: 30_000,
    fileParallelism: false,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    // 'verbose' prints every test line — the default reporter intermittently
    // omits passing tests from the stream, which breaks exact gate reports.
    reporters: ['verbose'],
  },
});
