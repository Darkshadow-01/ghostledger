import { defineConfig } from 'vitest/config';

// Argon2id is deliberately slow (m=65536, t=3 ≈ 164 ms per derivation);
// these suites run several derivations per test. vitest's 5 s default
// flakes on a loaded machine (measured: 841 ms idle → 4.1 s at load 13).
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
