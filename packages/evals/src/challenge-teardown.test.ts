import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Teardown proof for challenge-entry.test.ts: its screenshotsDir lives under
 * os.tmpdir() and must be removed by that file's afterAll. Runs the real test
 * file in a child process with TMPDIR pointed at a probe dir, then asserts no
 * `ghostledger-challenge-*` entry survives. RED before the afterAll rmSync fix.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghostledger-teardown-probe-'));

afterAll(() => {
  fs.rmSync(probeDir, { recursive: true, force: true });
});

describe('challenge-entry temp cleanup', () => {
  it('removes its ghostledger-challenge-* screenshots dir', () => {
    const result = spawnSync('pnpm', ['exec', 'vitest', 'run', 'src/challenge-entry.test.ts'], {
      cwd: pkgRoot,
      env: { ...process.env, TMPDIR: probeDir },
      encoding: 'utf8',
      timeout: 180_000,
    });
    expect(result.status, `child failed:\n${result.stdout.slice(-2000)}`).toBe(0);

    const leaked = fs.readdirSync(probeDir).filter((n) => n.startsWith('ghostledger-challenge-'));
    expect(leaked).toEqual([]);
  }, 240_000);
});
