import fs from 'node:fs';
import path from 'node:path';

interface Finding {
  severity: 'error' | 'warn';
  message: string;
}

const root = process.cwd();
const findings: Finding[] = [];

function checkNoExposedEnvInWebDirs(): void {
  for (const webDir of ['public', 'dist']) {
    const full = path.join(root, webDir);
    if (!fs.existsSync(full)) continue;
    const stack = [full];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.')) {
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

function scanSourceForHardcodedSecrets(): void {
  const secretRegexes: Array<{ label: string; rx: RegExp }> = [
    { label: 'Google API key literal', rx: /AIza[0-9A-Za-z\-_]{35}/ },
    { label: 'OpenAI/Stripe secret key literal', rx: /sk-[0-9A-Za-z]{20,}/ },
    { label: 'GitHub PAT literal', rx: /ghp_[0-9A-Za-z]{30,}/ },
    { label: 'Client VITE_* secret exposure', rx: /VITE_.*(SECRET|PRIVATE|PASSWORD|DB_)/ },
    { label: 'Unsafe DOM sink', rx: /dangerouslySetInnerHTML|\.innerHTML\s*=|\{@html\s/ },
  ];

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
        for (const check of secretRegexes) {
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

function checkGitignoreAndEnvExample(): void {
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

checkNoExposedEnvInWebDirs();
scanSourceForHardcodedSecrets();
checkGitignoreAndEnvExample();

if (findings.length > 0) {
  for (const f of findings) {
    console.error(`[${f.severity.toUpperCase()}] ${f.message}`);
  }
  process.exit(1);
}

console.log('GhostLedger security scan passed: zero exposed files, zero secret leaks, zero unsafe DOM sinks.');
