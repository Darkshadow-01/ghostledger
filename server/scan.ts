import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Finding {
  severity: 'error' | 'warn';
  message: string;
}

interface SinkCheck {
  label: string;
  rx: RegExp;
  /** Keyword the allowlist directive must name, so one directive cannot silence another sink. */
  allow: string;
}

const SINK_CHECKS: SinkCheck[] = [
  {
    label: 'Unsafe DOM sink',
    rx: /dangerouslySetInnerHTML|\.innerHTML\s*=|\{@html\s/,
    allow: 'innerhtml',
  },
  { label: 'Dynamic code execution (eval)', rx: /\beval\s*\(/, allow: 'eval' },
  {
    label: 'Dynamic code execution (Function constructor)',
    rx: /\bnew\s+Function\s*\(/,
    allow: 'function',
  },
  { label: 'Unsafe srcdoc assignment', rx: /\.srcdoc\s*=/, allow: 'srcdoc' },
];

const SECRET_CHECKS: Array<{ label: string; rx: RegExp }> = [
  { label: 'Google API key literal', rx: /AIza[0-9A-Za-z\-_]{35}/ },
  { label: 'OpenAI/Stripe secret key literal', rx: /sk-[0-9A-Za-z]{20,}/ },
  { label: 'GitHub PAT literal', rx: /ghp_[0-9A-Za-z]{30,}/ },
  { label: 'Client VITE_* secret exposure', rx: /VITE_.*(SECRET|PRIVATE|PASSWORD|DB_)/ },
];

/**
 * `// security-scan-allow: <sink> <reason>` on the same line. The sink keyword is
 * required, so a directive for `eval` can never hide an `srcdoc` assignment.
 */
function isAllowlisted(line: string, sink: SinkCheck): boolean {
  const directive = /security-scan-allow:\s*(.+)$/.exec(line);
  if (!directive) return false;
  return directive[1].toLowerCase().includes(sink.allow);
}

function scanSourceForSinks(root: string, findings: Finding[]): void {
  for (const dir of ['src', 'server']) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) continue;
    const stack = [full];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(abs);
          continue;
        }
        if (!/\.(ts|tsx|js|jsx|svelte|html)$/i.test(entry.name) || entry.name === 'scan.ts') {
          continue;
        }
        // Test files deliberately contain sinks as fixtures and are never shipped.
        if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.js')) continue;
        const lines = fs.readFileSync(abs, 'utf8').split('\n');
        for (const [index, line] of lines.entries()) {
          for (const check of SINK_CHECKS) {
            if (!check.rx.test(line) || isAllowlisted(line, check)) continue;
            findings.push({
              severity: 'error',
              message: `${check.label} detected in ${path.relative(root, abs)}:${index + 1}`,
            });
          }
        }
      }
    }
  }
}

function checkNoExposedEnvInWebDirs(root: string, findings: Finding[]): void {
  for (const webDir of ['public', 'dist']) {
    const full = path.join(root, webDir);
    if (!fs.existsSync(full)) continue;
    const stack = [full];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '.well-known') {
            // RFC 9116 security.txt lives here and is meant to be public.
            stack.push(abs);
          } else if (entry.name.startsWith('.')) {
            findings.push({ severity: 'error', message: `Hidden directory in ${webDir}: ${abs}` });
          } else {
            stack.push(abs);
          }
          continue;
        }
        if (
          entry.name.startsWith('.env') ||
          /\.(db|db-wal|db-shm|sqlite|sqlite3|pem|key)$/i.test(entry.name)
        ) {
          findings.push({ severity: 'error', message: `Sensitive file exposed in ${webDir}: ${abs}` });
        }
      }
    }
  }
}

function scanSourceForHardcodedSecrets(root: string, findings: Finding[]): void {
  for (const dir of ['src', 'server']) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) continue;
    const stack = [full];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(abs);
          continue;
        }
        if (!/\.(ts|tsx|js|jsx|svelte|html)$/i.test(entry.name) || entry.name === 'scan.ts') {
          continue;
        }
        const content = fs.readFileSync(abs, 'utf8');
        for (const check of SECRET_CHECKS) {
          if (check.rx.test(content)) {
            findings.push({
              severity: 'error',
              message: `${check.label} detected in ${path.relative(root, abs)}`,
            });
          }
        }
      }
    }
  }
}

function checkGitignoreAndEnvExample(root: string, findings: Finding[]): void {
  const gitignorePath = path.join(root, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    const gi = fs.readFileSync(gitignorePath, 'utf8');
    if (!gi.includes('.env*') || !gi.includes('.data/')) {
      findings.push({
        severity: 'error',
        message: '.gitignore must exclude .env* and .data/',
      });
    }
  }
  const envExamplePath = path.join(root, '.env.example');
  if (fs.existsSync(envExamplePath)) {
    const content = fs.readFileSync(envExamplePath, 'utf8');
    if (/VITE_.*(SECRET|KEY|PASSWORD)/i.test(content)) {
      findings.push({
        severity: 'error',
        message: '.env.example contains forbidden VITE_ secret variable',
      });
    }
  }
}

export function runScan(root: string): Finding[] {
  const findings: Finding[] = [];
  checkNoExposedEnvInWebDirs(root, findings);
  scanSourceForSinks(root, findings);
  scanSourceForHardcodedSecrets(root, findings);
  checkGitignoreAndEnvExample(root, findings);
  return findings;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const findings = runScan(process.cwd());
  if (findings.length > 0) {
    for (const f of findings) {
      console.error(`[${f.severity.toUpperCase()}] ${f.message}`);
    }
    process.exit(1);
  }
  console.log(
    'GhostLedger security scan passed: zero exposed files, zero secret leaks, zero unsafe DOM or dynamic-code sinks.'
  );
}
