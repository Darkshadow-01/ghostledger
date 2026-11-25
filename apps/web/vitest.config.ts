import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Unit tests only — e2e lives in vitest.e2e.config.ts (own server + browser)
// and must never be picked up by the default `pnpm test` gate.
export default defineConfig({
  // Mirror tsconfig's "@/*" so route handlers (which import via @/lib/...)
  // can be unit-tested directly instead of only through e2e.
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
