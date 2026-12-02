/**
 * Phase 3 P3 — per-host connectors.
 *
 * The five live-spike brokers render their opt-out forms with React/Vue. A plain
 * `el.value = x` is reverted on the next render, so a fill can look successful
 * and submit an empty form. These are source-level invariants: the eval proves
 * the behaviour in a real browser, and this pins the shape that makes it work.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const connectorDir = path.join(root, 'extension', 'connectors');

const HOSTS = [
  'www.whitepages.com',
  'www.spokeo.com',
  'www.fastpeoplesearch.com',
  'www.truepeoplesearch.com',
  'www.intelius.com',
];

const read = (rel: string): string => fs.readFileSync(path.join(root, 'extension', rel), 'utf8');

describe('connectors: one framework-safe implementation, selected by hostname', () => {
  it('ships a connector file for every live-spike host', () => {
    for (const host of HOSTS) {
      const file = path.join(connectorDir, `${host}.js`);
      assert.ok(fs.existsSync(file), `missing connector for ${host}`);
    }
  });

  it('each host file registers that exact hostname', () => {
    for (const host of HOSTS) {
      const text = fs.readFileSync(path.join(connectorDir, `${host}.js`), 'utf8');
      assert.match(
        text,
        new RegExp(`GL_CONNECTORS\\[['"]${host.replace(/\./g, '\\.')}['"]\\]`),
        `${host}.js must register its own hostname`
      );
    }
  });

  it('fills through the native prototype setter, not a plain assignment', () => {
    const text = read('connectors/framework.js');
    assert.match(text, /getOwnPropertyDescriptor\(\s*proto\s*,\s*['"]value['"]\s*\)/, 'must read the prototype value setter');
    assert.match(text, /setter\.call\(/, 'must invoke the native setter with the element as receiver');
  });

  it('fires input, change and blur so framework state updates', () => {
    const text = read('connectors/framework.js');
    for (const event of ['input', 'change', 'blur']) {
      assert.match(text, new RegExp(`new Event\\(['"]${event}['"]`), `must dispatch ${event}`);
    }
  });

  it('reads the value back and throws when the fill did not stick', () => {
    const text = read('connectors/framework.js');
    assert.match(text, /fill_not_applied/, 'a reverted fill must be an error, not a silent no-op');
    assert.match(text, /el\.value/, 'must compare against the element value after setting');
  });

  it('content.js routes fill through the host connector when one exists', () => {
    const text = read('content.js');
    assert.match(text, /GL_CONNECTORS\??\.?\s*\[\s*location\.hostname\s*\]/, 'fill must consult the host connector');
  });

  it('background.js injects the connector before the content script', () => {
    const text = read('background.js');
    assert.match(text, /connectors\/framework\.js/, 'framework must be injected');
    assert.match(
      text,
      /files:\s*\[[^\]]*content\.js[^\]]*\]/,
      'injection must still load content.js'
    );
    assert.match(text, /tabs\.get\(/, 'the hostname must come from the tab being driven');
  });
});
