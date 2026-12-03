/**
 * Guard against `var(--token)` references to custom properties that are never
 * declared. An undefined token silently drops the declaration, which is how the
 * custom-broker inputs shipped with no border and no background.
 *
 * Definitions are read from `src/index.css` only: that is where the design tokens
 * live. Component-scoped `--foo:` declarations are not part of the token set.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const SRC = path.join(import.meta.dirname, '..');
const CSS = path.join(SRC, 'index.css');

function listSvelteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSvelteFiles(abs));
    else if (entry.name.endsWith('.svelte')) out.push(abs);
  }
  return out;
}

const DECLARATION_RE = /(^|[;{\s])--([a-zA-Z0-9-]+)\s*:/g;
const USAGE_RE = /var\(\s*--([a-zA-Z0-9-]+)/g;

function matches(source: string, re: RegExp, group: number): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(re)) out.push(match[group]);
  return out;
}

describe('CSS custom properties', () => {
  it('every var(--token) is declared in src/index.css', () => {
    const declared = new Set(matches(fs.readFileSync(CSS, 'utf8'), DECLARATION_RE, 2));

    const missing = new Map<string, string[]>();
    for (const file of listSvelteFiles(SRC)) {
      for (const token of matches(fs.readFileSync(file, 'utf8'), USAGE_RE, 1)) {
        if (declared.has(token)) continue;
        const rel = path.relative(SRC, file);
        missing.set(token, [...(missing.get(token) ?? []), rel]);
      }
    }

    assert.deepEqual(
      [...missing].map(([token, files]) => `--${token}: ${[...new Set(files)].join(', ')}`),
      []
    );
  });
});
