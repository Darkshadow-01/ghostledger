import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'sri.mjs');
const roots: string[] = [];

function buildFixture(): { root: string; js: Buffer; css: Buffer } {
  const root = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-sri-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  const js = Buffer.from('console.log("hi")');
  const css = Buffer.from('body{color:#fff}');
  fs.writeFileSync(path.join(root, 'assets', 'app-abc.js'), js);
  fs.writeFileSync(path.join(root, 'assets', 'app-def.css'), css);
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<html><head><link rel="stylesheet" href="/assets/app-def.css"></head>' +
      '<body><script type="module" src="/assets/app-abc.js"></script></body></html>'
  );
  return { root, js, css };
}

function digest(bytes: Buffer): string {
  return `sha384-${crypto.createHash('sha384').update(bytes).digest('base64')}`;
}

after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe('scripts/sri.mjs', () => {
  it('stamps the entry script and stylesheet with their real digests', () => {
    const { root, js, css } = buildFixture();
    execFileSync(process.execPath, [SCRIPT, root], { stdio: 'pipe' });

    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes(`integrity="${digest(js)}"`), 'script digest missing');
    assert.ok(html.includes(`integrity="${digest(css)}"`), 'stylesheet digest missing');
  });

  it('is idempotent', () => {
    const { root } = buildFixture();
    execFileSync(process.execPath, [SCRIPT, root], { stdio: 'pipe' });
    const once = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    execFileSync(process.execPath, [SCRIPT, root], { stdio: 'pipe' });
    assert.equal(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), once);
  });

  it('fails when a referenced asset is missing', () => {
    const { root } = buildFixture();
    fs.rmSync(path.join(root, 'assets', 'app-abc.js'));
    assert.throws(() => execFileSync(process.execPath, [SCRIPT, root], { stdio: 'pipe' }));
  });
});
