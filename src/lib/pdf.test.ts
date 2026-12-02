import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  AuditEntry,
  BrokerRecord,
  BrokerSpec,
  Jurisdiction,
  UserProfile,
} from '../types/ghostledger';
import { buildBrokerDossierPdf, escapePdfText } from './pdf';
import { computeStatutoryDeadline } from './notices';

const spec: BrokerSpec = {
  id: 'broker-alpha',
  name: 'Alpha People Search',
  category: 'people_search',
  spec_status: 'verified',
  region: 'us',
  url_base: 'https://alpha.test',
  search_url: 'https://alpha.test/search',
  opt_out_url: 'https://alpha.test/opt-out',
  flow_type: 'web_form',
  recheck_days: 30,
  requires_captcha: false,
  requires_email_verification: false,
  required_fields: ['first_name', 'last_name'],
  notes: 'test fixture',
};

const profile: UserProfile = {
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.test',
  phone: '',
  city: 'London',
  state: 'LDN',
  street_address: '',
  zip_code: '',
  birth_year: '',
  broker_profile_urls: {},
  updated_at: 1_700_000_000_000,
};

function record(evidenceCount: number): BrokerRecord {
  return {
    broker_id: 'broker-alpha',
    state: 'confirmed_removed',
    profile_url: 'https://alpha.test/profile/ada',
    submitted_at: 1_700_000_000_000,
    confirmed_at: 1_700_086_400_000,
    recheck_due: 1_702_678_400_000,
    last_checked_at: 1_700_086_400_000,
    updated_at: 1_700_086_400_000,
    evidence: Array.from({ length: evidenceCount }, (_, i) => ({
      id: `ev-${i}`,
      broker_id: 'broker-alpha',
      kind: 'after_submit' as const,
      origin: 'uploaded_screenshot' as const,
      file_name: `capture-${i}.png`,
      mime_type: 'image/png',
      data_url: 'data:image/png;base64,AAAA',
      sha256: String(i).padStart(64, 'a'),
      taken_at: 1_700_086_400_000 + i,
      note: 'capture',
    })),
  };
}

function auditLog(count: number): AuditEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    seq: i + 1,
    id: `entry-${i}`,
    timestamp: 1_700_000_000_000 + i * 1000,
    action: i === 0 ? ('vault_created' as const) : ('state_transition' as const),
    broker_id: i === 0 ? null : 'broker-alpha',
    from_state: i === 0 ? null : ('submitted' as const),
    to_state: i === 0 ? null : ('confirmed_removed' as const),
    summary: i === 0 ? 'Vault created' : `transition ${i}`,
    prev_hash: '0'.repeat(64),
    entry_hash: String(i).padStart(64, 'b'),
  }));
}

function buildPdf(params: {
  jurisdiction?: Jurisdiction;
  evidenceCount?: number;
  auditCount?: number;
} = {}): Buffer {
  const bytes = buildBrokerDossierPdf({
    spec,
    record: record(params.evidenceCount ?? 0),
    profile,
    auditEntries: auditLog(params.auditCount ?? 3),
    ledgerStatus: { valid: true, count: 3, broken_at_seq: null, reason: null },
    jurisdiction: params.jurisdiction ?? 'ccpa',
  });
  return Buffer.from(bytes);
}

interface XrefEntry {
  objectNumber: number;
  offset: number;
}

/**
 * Real structural walk: read startxref, land on the xref table, then check every in-use
 * slot's byte offset actually points at that object's header.
 */
function parseXref(pdf: Buffer): { entries: XrefEntry[]; tableOffset: number } {
  const startxrefIdx = pdf.indexOf('startxref\n');
  assert.notEqual(startxrefIdx, -1, 'PDF must contain startxref');
  const after = pdf.subarray(startxrefIdx + 'startxref\n'.length);
  const endOfOffset = after.indexOf('\n');
  const tableOffset = Number(after.subarray(0, endOfOffset).toString('ascii'));
  assert.ok(Number.isInteger(tableOffset) && tableOffset > 0, 'startxref must be an offset');

  const table = pdf.subarray(tableOffset).toString('ascii');
  assert.match(table, /^xref\n/, 'startxref must land on the xref table');

  const lines = table.split('\n');
  assert.match(lines[1], /^0 \d+$/, 'xref section header must be "0 <count>"');
  const count = Number(lines[1].split(' ')[1]);
  assert.ok(count >= 2, 'xref must list at least the free entry plus one object');

  const entries: XrefEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const line = lines[2 + i];
    const m = /^(\d{10}) (\d{5}) ([fn]) $/.exec(line);
    assert.ok(m, `xref entry ${i} must be a 20-byte field, got ${JSON.stringify(line)}`);
    entries.push({ objectNumber: i, offset: Number(m[1]) });
  }
  return { entries, tableOffset };
}

describe('buildBrokerDossierPdf structure', () => {
  it('starts with the PDF header and ends with %%EOF', () => {
    const pdf = buildPdf();
    assert.equal(pdf.subarray(0, 8).toString('ascii'), '%PDF-1.4');
    assert.match(pdf.subarray(-20).toString('ascii'), /%%EOF\s*$/);
  });

  it('has an xref table whose every in-use offset points at that "N 0 obj"', () => {
    const pdf = buildPdf();
    const { entries } = parseXref(pdf);

    let inUse = 0;
    for (const entry of entries) {
      if (entry.offset === 0) continue; // object 0 is the free-list head
      inUse += 1;
      const at = pdf.subarray(entry.offset).toString('ascii');
      const m = /^(\d+) 0 obj\b/.exec(at);
      assert.ok(
        m,
        `offset ${entry.offset} (object ${entry.objectNumber}) must point at an object header, got ${JSON.stringify(at.slice(0, 24))}`
      );
      assert.equal(
        Number(m[1]),
        entry.objectNumber,
        `offset ${entry.offset} must point at object ${entry.objectNumber}, found ${m[1]}`
      );
    }
    assert.ok(inUse >= 4, 'catalog, pages, and both fonts must be present');
  });

  it('reports /Count equal to the real number of page objects', () => {
    // 60 evidence captures push the dossier past one page (~46 lines each).
    const pdf = buildPdf({ evidenceCount: 60 });
    const count = Number(/\/Count (\d+)/.exec(pdf.toString('ascii'))?.[1]);
    assert.ok(count >= 2, `expected a multi-page dossier, got /Count ${count}`);

    // "/Type /Pages " must NOT match: the pattern demands a space right after "Page".
    const pageObjects = pdf.toString('ascii').match(/\/Type \/Page /g) ?? [];
    assert.equal(pageObjects.length, count, '/Count must match the page objects');
  });

  it('includes the statutory response deadline date for the jurisdiction', () => {
    const pdf = buildPdf({ jurisdiction: 'ccpa' }).toString('ascii');
    const expected = new Date(computeStatutoryDeadline('ccpa')).toISOString().slice(0, 10);
    assert.ok(
      pdf.includes(expected),
      `dossier must state the CCPA deadline date ${expected}`
    );
    assert.match(pdf, /Statutory Response Deadline/);
  });

  it('embeds the notice body and the hash-chain verdict', () => {
    const pdf = buildPdf().toString('ascii');
    assert.match(pdf, /Hash-Chain Integrity: VERIFIED/);
    assert.match(pdf, /California Civil Code/);
    assert.match(pdf, /Ada Lovelace/);
  });
});

describe('escapePdfText', () => {
  it('neutralises the PDF string delimiters and backslash', () => {
    assert.equal(escapePdfText('a(b)c'), 'a\\(b\\)c');
    assert.equal(escapePdfText('C:\\path'), 'C:\\\\path');
    assert.equal(escapePdfText('())('), '\\(\\)\\)\\(');
    assert.equal(escapePdfText('mixed (x) \\ y'), 'mixed \\(x\\) \\\\ y');
  });

  it('replaces non-printable and non-ASCII bytes rather than emitting them raw', () => {
    assert.equal(escapePdfText('café'), 'caf?');
    assert.equal(escapePdfText('line\nbreak'), 'line?break');
    assert.equal(escapePdfText('tab\there'), 'tab?here');
    // Nothing outside printable ASCII may survive into a literal string.
    assert.equal(/[^\x20-\x7e]/.test(escapePdfText('ünïcødé ∞')), false);
  });
});

// 4x3 RGB fixtures, generated once and pinned so the byte-level paths are deterministic.
const PNG_4x3 =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAGElEQVR4nGNkYGiwYWCAIBaGAAY4QOEAADRaAd5bUJu1AAAAAElFTkSuQmCC';
const JPEG_4x3 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAADAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCx8PvhF4O/4Ri2/wCKfs/++T6D3ooorw8VjsV7ef72W7+0/wDM9XIcxxv9lYb9/P4I/afb1P/Z';

function pdfWithEvidence(items: Array<Partial<BrokerRecord['evidence'][number]>>): Buffer {
  const base = record(items.length);
  const rec: BrokerRecord = {
    ...base,
    evidence: items.map((item, i) => ({ ...base.evidence[i], ...item })),
  };
  return Buffer.from(
    buildBrokerDossierPdf({
      spec,
      record: rec,
      profile,
      auditEntries: auditLog(3),
      ledgerStatus: { valid: true, count: 3, broken_at_seq: null, reason: null },
      jurisdiction: 'ccpa',
    })
  );
}

describe('buildBrokerDossierPdf evidence images', () => {
  it('embeds a JPEG as a DCTDecode image XObject', () => {
    const pdf = pdfWithEvidence([
      { mime_type: 'image/jpeg', data_url: `data:image/jpeg;base64,${JPEG_4x3}`, origin: 'extension_capture' },
    ]);
    const text = pdf.toString('latin1');
    assert.match(text, /\/Subtype \/Image/);
    assert.match(text, /\/Filter \/DCTDecode/);
    assert.match(text, /\/XObject << \/Im1 \d+ 0 R >>/);
    assert.match(text, /\/Width 4 \/Height 3/);
    assert.match(text, /Extension capture/);
  });

  it('embeds an 8-bit RGB PNG through FlateDecode with the PNG predictor', () => {
    const pdf = pdfWithEvidence([
      { mime_type: 'image/png', data_url: `data:image/png;base64,${PNG_4x3}`, origin: 'uploaded_screenshot' },
    ]);
    const text = pdf.toString('latin1');
    assert.match(text, /\/Subtype \/Image/);
    assert.match(text, /\/Filter \/FlateDecode/);
    assert.match(text, /\/Predictor 15/);
    assert.match(text, /\/Colors 3/);
    assert.match(text, /\/Columns 4/);
    assert.match(text, /Uploaded screenshot/);
  });

  it('keeps the xref valid once image objects are appended', () => {
    const pdf = pdfWithEvidence([
      { mime_type: 'image/jpeg', data_url: `data:image/jpeg;base64,${JPEG_4x3}` },
      { mime_type: 'image/png', data_url: `data:image/png;base64,${PNG_4x3}` },
    ]);
    const { entries } = parseXref(pdf);
    for (const entry of entries) {
      if (entry.offset === 0) continue;
      const at = pdf.subarray(entry.offset).toString('ascii');
      const m = /^(\d+) 0 obj\b/.exec(at);
      assert.ok(m, `offset ${entry.offset} must point at an object header`);
      assert.equal(Number(m[1]), entry.objectNumber);
    }
  });

  it('falls back to a hash-only line for undecodable evidence bytes', () => {
    const pdf = pdfWithEvidence([
      { mime_type: 'image/png', data_url: 'data:image/png;base64,AAAA' },
    ]);
    const text = pdf.toString('latin1');
    assert.doesNotMatch(text, /\/Subtype \/Image/);
    assert.match(text, /image omitted/);
  });

  it('skips an oversized image instead of bloating the dossier', () => {
    const huge = 'A'.repeat(3 * 1024 * 1024);
    const pdf = pdfWithEvidence([
      { mime_type: 'image/jpeg', data_url: `data:image/jpeg;base64,${huge}` },
    ]);
    const text = pdf.toString('latin1');
    assert.doesNotMatch(text, /\/Subtype \/Image/);
    assert.match(text, /image omitted \\\(size\\\)/);
  });
});
