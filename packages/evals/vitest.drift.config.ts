import { defineConfig } from 'vitest/config';

/**
 * Drift canary config: includes ONLY the live CLI, so the default
 * `pnpm test` / `pnpm eval` gates (which match *.test.ts) never touch it.
 * The classifier itself is offline-tested in drift-classify.test.ts.
 */
export default defineConfig({
  test: {
    include: ['src/drift/drift.cli.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    reporters: ['verbose'],
  },
});
