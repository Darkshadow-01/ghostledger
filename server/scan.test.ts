import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { runScan } from './scan.ts';

const dirs: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join('/tmp/opencode', 'gl-scan-'));
  dirs.push(root);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'server'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gitignore'), '.env*\n.data/\n');
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('security scan sinks', () => {
  it('fails on dynamic code execution and srcdoc assignment', () => {
    const root = fixture({
      'src/a.ts': [
        "eval('x')",
        "const f = new Function('return 1')",
        "el.srcdoc = '<p>x</p>'",
      ].join('\n'),
    });

    const messages = runScan(root).map((f) => f.message).join('\n');
    assert.match(messages, /eval/i);
    assert.match(messages, /Function/i);
    assert.match(messages, /srcdoc/i);
  });

  it('fails on the existing HTML sinks too', () => {
    const root = fixture({
      'src/b.svelte': '<div>{@html payload}</div>',
      'src/c.ts': "el.innerHTML = payload",
    });
    const messages = runScan(root).map((f) => f.message).join('\n');
    assert.match(messages, /innerHTML|Unsafe DOM sink/i);
    assert.match(messages, /@html|Unsafe DOM sink/i);
  });

  it('honours a same-line allowlist directive naming the sink', () => {
    const root = fixture({
      'src/d.ts': "eval('x') // security-scan-allow: eval static config literal",
    });
    assert.equal(runScan(root).length, 0);
  });

  it('does not let an unrelated allowlist directive silence a different sink', () => {
    const root = fixture({
      'src/e.ts': "el.srcdoc = 'x' // security-scan-allow: eval something else",
    });
    assert.match(runScan(root).map((f) => f.message).join('\n'), /srcdoc/i);
  });

  it('passes a clean tree', () => {
    const root = fixture({ 'src/f.ts': 'export const x = 1;' });
    assert.equal(runScan(root).length, 0);
  });

  it('allows RFC 9116 security.txt but still blocks other dotfiles', () => {
    const root = fixture({});
    fs.mkdirSync(path.join(root, 'public', '.well-known'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'public', '.well-known', 'security.txt'),
      'Contact: mailto:security@example.test\n'
    );
    assert.equal(runScan(root).length, 0, 'security.txt is public by design');

    fs.writeFileSync(path.join(root, 'public', '.env'), 'SECRET=1\n');
    fs.mkdirSync(path.join(root, 'public', '.git'));
    const messages = runScan(root)
      .map((f) => f.message)
      .join('\n');
    assert.match(messages, /\.env/);
    assert.match(messages, /Hidden directory/);
  });
});
