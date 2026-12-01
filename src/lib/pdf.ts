import type {
  AuditEntry,
  BrokerRecord,
  BrokerSpec,
  Jurisdiction,
  LedgerVerificationResult,
  UserProfile,
} from '../types/ghostledger';
import { computeStatutoryDeadline, generateLegalNotice } from './notices';
import { EVIDENCE_ORIGIN_LABELS } from './evidence-helper';

export function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLine(line: string, maxChars = 84): string[] {
  if (line.length <= maxChars) return [line];
  const words = line.split(' ');
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

export function buildBrokerDossierPdf(params: {
  spec: BrokerSpec;
  record: BrokerRecord;
  profile: UserProfile | null;
  auditEntries: AuditEntry[];
  ledgerStatus: LedgerVerificationResult;
  jurisdiction: Jurisdiction;
}): Uint8Array {
  const { spec, record, profile, auditEntries, ledgerStatus, jurisdiction } = params;
  const notice = generateLegalNotice({ jurisdiction, spec, record, profile });
  const brokerAudits = auditEntries.filter(
    (e) => e.broker_id === spec.id || e.action === 'vault_created'
  );

  const lines: Array<{ text: string; bold?: boolean }> = [
    { text: `GhostLedger — Legal Compliance & Deletion Evidence Dossier`, bold: true },
    { text: `Generated: ${new Date().toISOString()}   |   Broker: ${spec.name} (${spec.id})`, bold: false },
    { text: `------------------------------------------------------------------------------------` },
    { text: `1. Compliance Summary`, bold: true },
    { text: `   Current State: ${record.state}` },
    { text: `   Opt-Out Endpoint: ${spec.opt_out_url}` },
    { text: `   Submitted At: ${record.submitted_at ? new Date(record.submitted_at).toISOString() : 'Not submitted'}` },
    { text: `   Confirmed At: ${record.confirmed_at ? new Date(record.confirmed_at).toISOString() : 'Pending'}` },
    { text: `   Recheck Due: ${record.recheck_due ? new Date(record.recheck_due).toISOString().slice(0, 10) : 'N/A'}` },
    {
      text: `   Hash-Chain Integrity: ${ledgerStatus.valid ? 'VERIFIED' : 'FAILED'} (${ledgerStatus.count} entries)`,
    },
    { text: `` },
    { text: `2. Cryptographic Evidence Artifacts (${record.evidence.length})`, bold: true },
  ];

  if (record.evidence.length === 0) {
    lines.push({ text: `   No local screenshots or verification receipts attached yet.` });
  } else {
    for (const ev of record.evidence) {
      lines.push({
        text: `   [${ev.kind}] ${new Date(ev.taken_at).toISOString()} — ${ev.file_name}`,
      });
      lines.push({ text: `     Origin: ${EVIDENCE_ORIGIN_LABELS[ev.origin]}` });
      lines.push({ text: `     SHA-256: ${ev.sha256}` });
    }
  }

  lines.push({ text: `` });
  lines.push({ text: `3. Hash-Chained Audit Log (${brokerAudits.length} relevant entries)`, bold: true });
  for (const entry of brokerAudits.slice(-12)) {
    lines.push({
      text: `   #${entry.seq} ${new Date(entry.timestamp).toISOString()} [${entry.action}] ${entry.from_state ?? '-'} -> ${entry.to_state ?? '-'}`,
    });
    lines.push({ text: `     entry_hash: ${entry.entry_hash.slice(0, 32)}...` });
  }

  lines.push({ text: `` });
  lines.push({ text: `4. Statutory Notice (${notice.citation})`, bold: true });
  // Date the recipient owes a response by, derived from the same day count the body quotes.
  const deadlineDate = new Date(computeStatutoryDeadline(jurisdiction))
    .toISOString()
    .slice(0, 10);
  lines.push({
    text: `   Statutory Response Deadline: ${deadlineDate} (${notice.statutory_deadline_days} calendar days)`,
  });
  for (const rawLine of notice.body.split('\n')) {
    for (const wrapped of wrapLine(rawLine, 84)) {
      lines.push({ text: `   ${wrapped}` });
    }
  }

  // Paginate lines (~46 lines per page)
  const pages: Array<Array<{ text: string; bold?: boolean }>> = [];
  const linesPerPage = 46;
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) {
    pages.push([{ text: 'Empty Dossier' }]);
  }

  const encoder = new TextEncoder();
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: F1 Regular, 4: F2 Bold
  const pageObjIds: number[] = [];

  for (let p = 0; p < pages.length; p += 1) {
    const contentLines: string[] = ['BT', '48 752 Td', '14 TL'];
    for (const item of pages[p]) {
      const font = item.bold ? '/F2 10.5 Tf' : '/F1 9.5 Tf';
      contentLines.push(`${font} (${escapePdfText(item.text)}) Tj T*`);
    }
    contentLines.push('ET');
    const stream = contentLines.join('\n');
    const contentId = 5 + p * 2;
    const pageId = 6 + p * 2;
    pageObjIds.push(pageId);

    objects[contentId - 1] = `${contentId} 0 obj\n<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream\nendobj\n`;
    objects[pageId - 1] = `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`;
  }

  objects[0] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`;
  objects[2] = `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;
  objects[3] = `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(encoder.encode(pdf).length);
    pdf += objects[i];
  }
  const xrefOffset = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return encoder.encode(pdf);
}
