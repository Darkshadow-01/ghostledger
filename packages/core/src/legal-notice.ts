/**
 * Jurisdiction-aware statutory notice generator — pure, zero network.
 *
 * Eligibility: record state ∈ {submitted, reappeared} AND overdue
 * (recheck_due set and <= now) AND a profile exists to identify the
 * data subject. Ineligible → null. Unknown jurisdiction → throws.
 *
 * Citations (verified): CCPA/CPRA Cal. Civ. Code §§ 1798.105 / 1798.120 ·
 * GDPR Art. 17 (Reg. (EU) 2016/679) · Singapore PDPA 2012 ss. 21 / 25.
 */
import type { BrokerSpec, Jurisdiction } from './schemas/broker-spec.js';
import type { BrokerRecord } from './schemas/record.js';
import type { Profile } from './schemas/profile.js';

const JURISDICTIONS: readonly Jurisdiction[] = ['ccpa', 'gdpr', 'pdpa'];

export interface LegalNoticeInput {
  /** Overrides spec.jurisdiction (UI-level selection); defaults to ccpa. */
  jurisdiction?: Jurisdiction;
  spec: BrokerSpec;
  record: BrokerRecord;
  profile: Profile | null;
  now: number;
}

export function isoDate(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function citeFor(j: Jurisdiction): string {
  switch (j) {
    case 'ccpa':
      return 'California Civil Code §§ 1798.105 (right to delete) and 1798.120 (right to opt out of sale or sharing), as amended by the CPRA.';
    case 'gdpr':
      return 'Article 17 of Regulation (EU) 2016/679 (GDPR) — the right to erasure.';
    case 'pdpa':
      return 'Sections 21 and 25 of the Personal Data Protection Act 2012 (Singapore) — right of access and retention limitation.';
  }
}

function demandFor(j: Jurisdiction): string {
  switch (j) {
    case 'ccpa':
      return 'Delete all personal information you have collected about the consumer and cease selling or sharing it.';
    case 'gdpr':
      return 'Erase all personal data you hold about the data subject without undue delay.';
    case 'pdpa':
      return 'Cease retaining all documents containing the personal data you hold about the individual, and confirm deletion.';
  }
}

export function generateLegalNotice(input: LegalNoticeInput): string | null {
  const { spec, record, profile, now } = input;
  if (!profile) return null;
  if (record.state !== 'submitted' && record.state !== 'reappeared') return null;
  if (record.recheck_due === undefined || record.recheck_due > now) return null;
  const jurisdiction = input.jurisdiction ?? spec.jurisdiction ?? 'ccpa';
  if (!JURISDICTIONS.includes(jurisdiction)) {
    throw new Error(
      `Unknown jurisdiction "${String(jurisdiction)}" — expected one of ccpa, gdpr, pdpa.`,
    );
  }
  return [
    `STATUTORY NOTICE — ${spec.name}`,
    `To: ${spec.name} (${spec.url_base})`,
    `Re: Deletion request for ${profile.name_first} ${profile.name_last} (${profile.email})`,
    '',
    `Opt-out submitted: ${isoDate(record.submitted_at ?? record.updated_at)}; recheck due: ${isoDate(record.recheck_due)}.`,
    `Legal basis: ${citeFor(jurisdiction)}`,
    `Demand: ${demandFor(jurisdiction)}`,
    '',
    'A chronological evidence dossier with SHA-256 hash-chain verification accompanies this notice. The response to this overdue notice is being tracked.',
  ].join('\n');
}
