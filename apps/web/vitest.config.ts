import { defineConfig } from 'vitest/config';

// Unit tests only — e2e lives in vitest.e2e.config.ts (own server + browser)
// and must never be picked up by the default `pnpm test` gate.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
