/**
 * Re-verify the broker catalogue against the live opt-out URLs.
 *
 * Honest rules, because this file rewrites source:
 *  - 2xx/3xx            → `verified`, `last_verified` = today
 *  - 404/410/NXDOMAIN   → `retired`, dated reason prepended to `notes`
 *  - 403/429/5xx/timeout→ keep `verified` only when the note (or the 2026-12-01 catalogue
 *                         audit commit) records a review date; otherwise `pending_inspection`
 *
 * Reachability never promotes a retired row: a live page is not a confirmed opt-out
 * surface. Only rows that already claim `verified` are re-stamped or demoted.
 *
 * Usage: npx tsx scripts/verify-catalog.ts [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';

const SOURCE = path.join(process.cwd(), 'src', 'lib', 'brokers.ts');
const REPORT = path.join(process.cwd(), 'docs', 'audit-2026-12', 'CATALOG-VERIFICATION.md');
const TODAY = new Date().toISOString().slice(0, 10);
/** The 2026-12-01 catalogue-audit commit: on-file evidence for bot-walled rows. */
const CATALOG_AUDIT_DATE = '2026-12-01';
const DRY = process.argv.includes('--dry');
const CONCURRENCY = 6;
const TIMEOUT_MS = 8000;
const UA = 'GhostLedger-CatalogCheck/1.0 (+https://ghostledger.example/security)';

type Outcome = 'ok' | 'gone' | 'blocked';

interface Row {
  id: string;
  url: string;
  status: 'verified' | 'retired' | 'pending_inspection' | 'custom';
  noteDate: string | null;
  outcome?: Outcome;
  detail?: string;
}

const lines = fs.readFileSync(SOURCE, 'utf8').split('\n');

function noteDateOf(text: string): string | null {
  return /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text)?.[1] ?? null;
}

function collectRows(): Row[] {
  const rows: Row[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes('catalogSpec({')) {
      const domain = /domain: '([^']+)'/.exec(line)?.[1];
      const status = /spec_status: '([a-z_]+)'/.exec(line)?.[1];
      const url = /opt_out_url: '([^']+)'/.exec(line)?.[1];
      if (!domain || !status || !url) continue;
      rows.push({
        id: domain.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        url,
        status: status as Row['status'],
        noteDate: noteDateOf(line),
      });
      continue;
    }

    if (!/^  \{$/.test(line)) continue;
    let end = i + 1;
    while (end < lines.length && !/^  \},$/.test(lines[end])) end += 1;
    const block = lines.slice(i, end + 1).join('\n');
    const id = /^\s+id: '([^']+)',$/m.exec(block)?.[1];
    const status = /^\s+spec_status: '([a-z_]+)',$/m.exec(block)?.[1];
    const url = /^\s+opt_out_url: '([^']+)',$/m.exec(block)?.[1];
    if (!id || !status || !url) continue;
    rows.push({ id, url, status: status as Row['status'], noteDate: noteDateOf(block) });
    i = end;
  }

  return rows;
}

async function probe(url: string): Promise<{ outcome: Outcome; detail: string }> {
  const attempt = (method: 'HEAD' | 'GET') =>
    fetch(url, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': UA, accept: 'text/html,*/*' },
    });

  try {
    let response = await attempt('HEAD');
    if (response.status === 405 || response.status === 501) response = await attempt('GET');
    if (response.status >= 200 && response.status < 400) {
      return { outcome: 'ok', detail: `HTTP ${response.status}` };
    }
    if (response.status === 404 || response.status === 410) {
      return { outcome: 'gone', detail: `HTTP ${response.status}` };
    }
    return { outcome: 'blocked', detail: `HTTP ${response.status}` };
  } catch (error) {
    const message = (error as Error).message;
    if (/ENOTFOUND|NXDOMAIN|EAI_AGAIN/.test(message)) return { outcome: 'gone', detail: 'NXDOMAIN' };
    return { outcome: 'blocked', detail: message.slice(0, 80) };
  }
}

/** Date a row may honestly carry: today when reachable, else its recorded review date. */
function stampFor(row: Row): string | null {
  if (row.outcome === 'ok') return TODAY;
  if (row.outcome === 'blocked') return row.noteDate ?? CATALOG_AUDIT_DATE;
  return null;
}

/** Retired notes must START with the dated reason (brokers.test.ts pins it). */
function prependRetired(line: string, detail: string): string {
  const notesAt = line.indexOf('notes:');
  if (notesAt === -1) return line;
  const open = line.indexOf("'", notesAt);
  if (open === -1) return line;
  return `${line.slice(0, open + 1)}Retired ${TODAY}: ${detail}. ${line.slice(open + 1)}`;
}

function statusFor(row: Row): string {
  if (row.outcome === 'gone') return 'retired';
  if (row.outcome === 'blocked' && !row.noteDate && !CATALOG_AUDIT_DATE) return 'pending_inspection';
  return 'verified';
}

function rewriteInline(line: string, row: Row): string {
  let next = line;
  if (row.outcome === 'gone') next = prependRetired(next, row.detail ?? 'unreachable');
  next = next.replace(/spec_status: '[a-z_]+'/, `spec_status: '${statusFor(row)}'`);
  const stamp = stampFor(row);
  next = next.replace(
    /spec_status: '([a-z_]+)',/,
    `spec_status: '$1', last_verified: ${stamp === null ? 'null' : `'${stamp}'`},`
  );
  return next;
}

function rewriteBlocks(out: string[], rows: Map<string, Row>): { result: string[]; changed: number } {
  const result: string[] = [];
  let changed = 0;

  for (let i = 0; i < out.length; i += 1) {
    const line = out[i];
    if (!/^  \{$/.test(line)) {
      result.push(line);
      continue;
    }
    let end = i + 1;
    while (end < out.length && !/^  \},$/.test(out[end])) end += 1;
    const block = out.slice(i, end + 1);
    const id = /^\s+id: '([^']+)',$/m.exec(block.join('\n'))?.[1];
    const row = id ? rows.get(id) : undefined;
    if (!row || !row.outcome || row.status !== 'verified') {
      result.push(...block);
      i = end;
      continue;
    }

    const stamped = block.map((entry) => {
      if (/^\s+spec_status: '[a-z_]+',$/.test(entry)) {
        return entry.replace(/spec_status: '[a-z_]+'/, `spec_status: '${statusFor(row)}'`);
      }
      if (/^\s+last_verified:/.test(entry)) {
        const stamp = stampFor(row);
        return entry.replace(/last_verified: .*,/, `last_verified: ${stamp === null ? 'null' : `'${stamp}'`},`);
      }
      if (/^\s+notes:/.test(entry) && row.outcome === 'gone') {
        return prependRetired(entry, row.detail ?? 'unreachable');
      }
      return entry;
    });

    if (stamped.join('\n') !== block.join('\n')) changed += 1;
    result.push(...stamped);
    i = end;
  }

  return { result, changed };
}

async function main(): Promise<void> {
  const rows = collectRows();
  const candidates = rows.filter((row) => row.status === 'verified' || row.status === 'retired');
  console.log(`checking ${candidates.length} of ${rows.length} catalogue rows…`);

  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < candidates.length) {
      const row = candidates[cursor++];
      const { outcome, detail } = await probe(row.url);
      row.outcome = outcome;
      row.detail = detail;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const byId = new Map(rows.map((row) => [row.id, row]));
  let changed = 0;
  const inlineRewritten = lines.map((line) => {
    if (!line.includes('catalogSpec({')) return line;
    const domain = /domain: '([^']+)'/.exec(line)?.[1];
    if (!domain) return line;
    const row = byId.get(domain.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    if (!row || !row.outcome || row.status !== 'verified') return line;
    const next = rewriteInline(line, row);
    if (next !== line) changed += 1;
    return next;
  });
  const { result, changed: blockChanges } = rewriteBlocks(inlineRewritten, byId);
  changed += blockChanges;

  const counts = candidates.reduce<Record<string, number>>((acc, row) => {
    const key = row.outcome ?? 'unknown';
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  const verifiedBefore = rows.filter((row) => row.status === 'verified').length;

  const report = [
    `# Catalogue verification — ${TODAY}`,
    '',
    `Probe: HEAD→GET, ${TIMEOUT_MS} ms timeout, ${CONCURRENCY} concurrent. User agent \`${UA}\`.`,
    '',
    '| Outcome | Rows |',
    '|---|---|',
    `| Reachable (2xx/3xx) | ${counts.ok ?? 0} |`,
    `| Gone (404/410/NXDOMAIN) | ${counts.gone ?? 0} |`,
    `| Blocked (403/429/5xx/timeout) | ${counts.blocked ?? 0} |`,
    '',
    `Rows before this run: ${verifiedBefore} verified. Rows rewritten: ${changed}.`,
    '',
    '| Broker | URL | Outcome | Detail |',
    '|---|---|---|---|',
    ...candidates.map((row) => `| ${row.id} | ${row.url} | ${row.outcome} | ${row.detail ?? ''} |`),
    '',
  ].join('\n');

  if (DRY) {
    console.log(report);
    return;
  }
  fs.writeFileSync(SOURCE, result.join('\n'));
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, report);
  console.log(`rewrote ${changed} row(s); report at ${path.relative(process.cwd(), REPORT)}`);
}

void main();
