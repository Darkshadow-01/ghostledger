import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

/**
 * Import cycles are invisible to TypeScript and to the bundler until they produce an
 * `undefined` binding at module-evaluation time. The vault/zip pair had exactly that shape
 * (`account-vault` → `zip-import` → `account-vault`), so this guard parses the relative
 * import graph and refuses any cycle.
 *
 * Relative imports only: `@/…` aliases and packages are resolved elsewhere and cannot be
 * parsed statically without duplicating the bundler's resolution rules.
 */

const ROOT = path.join(import.meta.dirname, '..');
const LIB = path.join(ROOT, 'lib');

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(abs));
    else if (entry.name.endsWith('.ts')) out.push(abs);
  }
  return out;
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/g;

function resolveRelative(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [`${base}.ts`, path.join(base, 'index.ts'), base];
  for (const candidate of candidates) {
    if (candidate.endsWith('.ts') && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function buildGraph(files: string[]): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const deps: string[] = [];
    for (const match of source.matchAll(IMPORT_RE)) {
      const resolved = resolveRelative(file, match[1]);
      if (resolved) deps.push(resolved);
    }
    graph.set(file, deps);
  }
  return graph;
}

function findCycle(graph: Map<string, string[]>): string[] | null {
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];

  function visit(node: string): string[] | null {
    const current = state.get(node);
    if (current === 'visiting') return [...stack.slice(stack.indexOf(node)), node];
    if (current === 'done') return null;
    state.set(node, 'visiting');
    stack.push(node);
    for (const dep of graph.get(node) ?? []) {
      const cycle = visit(dep);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(node, 'done');
    return null;
  }

  for (const node of graph.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return null;
}

describe('module import graph', () => {
  it('contains no relative-import cycle', () => {
    const files = listTsFiles(LIB).filter((f) => !f.endsWith('.test.ts'));
    const cycle = findCycle(buildGraph(files));
    const rendered = cycle?.map((f) => path.relative(ROOT, f)).join(' → ') ?? '';
    assert.equal(cycle, null, `import cycle detected: ${rendered}`);
  });
});
