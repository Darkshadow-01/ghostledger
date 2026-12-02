import type { BrokerRecord, BrokerSpec, Jurisdiction, UserProfile } from '../types/ghostledger';

export interface LegalNoticeOutput {
  jurisdiction: Jurisdiction;
  title: string;
  citation: string;
  statutory_deadline_days: number;
  subject: string;
  body: string;
}

function formatDateIso(ts: number | null): string {
  if (!ts) return 'Not yet recorded';
  return new Date(ts).toISOString().slice(0, 10);
}

/** Statutory response windows, in calendar days, per jurisdiction. */
const STATUTORY_DEADLINE_DAYS: Record<Jurisdiction, number> = {
  ccpa: 45,
  gdpr: 30,
  pdpa: 30,
};

/**
 * Deadline date for a request received at `now`: exactly N calendar days out. Callers that
 * quote a date to the recipient (dossiers) must derive it from here so it can never drift
 * from the day count the notice body declares.
 */
export function computeStatutoryDeadline(jurisdiction: Jurisdiction, now = Date.now()): number {
  return now + STATUTORY_DEADLINE_DAYS[jurisdiction] * 24 * 60 * 60 * 1000;
}

export function generateLegalNotice(params: {
  jurisdiction: Jurisdiction;
  spec: BrokerSpec;
  record: BrokerRecord;
  profile: UserProfile | null;
  now?: number;
}): LegalNoticeOutput {
  const { jurisdiction, spec, record, profile, now = Date.now() } = params;
  const fullName = profile
    ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || '[Data Subject Full Name]'
    : '[Data Subject Full Name]';
  const contactEmail = profile?.email || '[Your Opt-Out Email]';
  const locationLine =
    profile?.city && profile?.state
      ? `${profile.city}, ${profile.state}`
      : profile?.state || '[City, State]';
  const listingRef = record.profile_url || `${spec.url_base} (record matching subject)`;
  const submittedDate = formatDateIso(record.submitted_at);
  const today = formatDateIso(now);

  if (jurisdiction === 'ccpa') {
    return {
      jurisdiction: 'ccpa',
      title: 'California CCPA / CPRA Deletion & Do-Not-Sell Notice',
      citation: 'California Civil Code §§ 1798.105 and 1798.120',
      statutory_deadline_days: STATUTORY_DEADLINE_DAYS.ccpa,
      subject: `CCPA/CPRA Formal Request to Delete & Opt-Out of Sale/Sharing — ${spec.name}`,
      body: [
        `Date: ${today}`,
        `To: Privacy & Data Compliance Officer, ${spec.name} (${spec.url_base})`,
        ``,
        `Re: Formal Request to Delete Personal Information and Opt-Out of Sale/Sharing under California Civil Code §§ 1798.105 and 1798.120`,
        ``,
        `Dear Privacy Officer,`,
        ``,
        `Pursuant to the California Consumer Privacy Act as amended by the CPRA (Cal. Civ. Code §§ 1798.105 and 1798.120), I formally demand that ${spec.name}:`,
        `1. Delete all personal information you have collected or maintained about me, and direct any service providers or third parties to do the same.`,
        `2. Cease selling or sharing my personal information.`,
        ``,
        `Subject Identifiers:`,
        `- Full Name: ${fullName}`,
        `- Location: ${locationLine}`,
        `- Reply Email: ${contactEmail}`,
        `- Listing / Portal Reference: ${listingRef}`,
        `- Current Compliance State: ${record.state} (Prior Submission Date: ${submittedDate})`,
        ``,
        `Under Cal. Civ. Code § 1798.130, you must confirm receipt within 10 business days and fulfill this deletion request within 45 calendar days. Non-compliance or re-publication after deletion will be documented in a timestamped compliance dossier for referral to the California Privacy Protection Agency (CPPA) and California Attorney General.`,
        ``,
        `Sincerely,`,
        `${fullName}`,
      ].join('\n'),
    };
  }

  if (jurisdiction === 'gdpr') {
    return {
      jurisdiction: 'gdpr',
      title: 'EU / UK GDPR Article 17 Right to Erasure Notice',
      citation: 'Article 17 of Regulation (EU) 2016/679 (GDPR)',
      statutory_deadline_days: STATUTORY_DEADLINE_DAYS.gdpr,
      subject: `GDPR Article 17 Request for Erasure of Personal Data — ${spec.name}`,
      body: [
        `Date: ${today}`,
        `To: Data Protection Officer, ${spec.name} (${spec.url_base})`,
        ``,
        `Re: Formal Request for Erasure under Article 17 of Regulation (EU) 2016/679 (GDPR)`,
        ``,
        `Dear Data Protection Officer,`,
        ``,
        `Pursuant to Article 17 of the General Data Protection Regulation (GDPR), I hereby request the immediate erasure of all personal data you hold or publish concerning me without undue delay.`,
        ``,
        `My personal data is no longer necessary for any lawful purpose to which I have consented, and I object to its continued indexing, profiling, or publication under Article 21(1).`,
        ``,
        `Data Subject Details:`,
        `- Full Name: ${fullName}`,
        `- Associated Region: ${locationLine}`,
        `- Reply Email: ${contactEmail}`,
        `- Listing / Portal Reference: ${listingRef}`,
        `- Prior Opt-Out State: ${record.state} (Submitted: ${submittedDate})`,
        ``,
        `Under Article 12(3), you are required to inform me of actions taken within one month (30 days) of receipt. Failure to erase the data or notify downstream recipients under Article 19 will be escalated to the competent Supervisory Authority.`,
        ``,
        `Yours faithfully,`,
        `${fullName}`,
      ].join('\n'),
    };
  }

  return {
    jurisdiction: 'pdpa',
    title: 'Singapore PDPA Withdrawal of Consent & Erasure Notice',
    citation: 'Sections 16, 21 and 25 of the Personal Data Protection Act 2012 (Singapore)',
    statutory_deadline_days: STATUTORY_DEADLINE_DAYS.pdpa,
    subject: `PDPA Withdrawal of Consent & Retention Cessation Notice — ${spec.name}`,
    body: [
      `Date: ${today}`,
      `To: Data Protection Officer, ${spec.name} (${spec.url_base})`,
      ``,
      `Re: Withdrawal of Consent & Request to Cease Retention under Sections 16, 21 and 25 of the Personal Data Protection Act 2012 (Singapore)`,
      ``,
      `Dear Data Protection Officer,`,
      ``,
      `Pursuant to Sections 16, 21, and 25 of the Personal Data Protection Act 2012 (PDPA), I hereby withdraw any purported consent for the collection, use, or public disclosure of my personal data by ${spec.name}.`,
      ``,
      `Pursuant to Section 25, please cease retaining all documents and records containing my personal data, remove the public profile listed below, and confirm deletion in writing.`,
      ``,
      `Individual Details:`,
      `- Full Name: ${fullName}`,
      `- Location: ${locationLine}`,
      `- Reply Email: ${contactEmail}`,
      `- Listing / Portal Reference: ${listingRef}`,
      `- Recorded Status: ${record.state} (Prior Submission Date: ${submittedDate})`,
      ``,
      `Kindly confirm completion within 30 days. Continued retention or unauthorized disclosure will be archived in an evidence dossier for submission to the Personal Data Protection Commission (PDPC).`,
      ``,
      `Regards,`,
      `${fullName}`,
    ].join('\n'),
  };
}

/** One calendar day in ms; deadlines are calendar-day windows, not 24h rolling clocks. */
const DAY_MS = 24 * 60 * 60 * 1000;
/** Within a week of the deadline the UI switches from "on track" to "due soon". */
const DUE_SOON_DAYS = 7;

export type DeadlineState = 'not_submitted' | 'on_track' | 'due_soon' | 'violation';

export interface DeadlineStatus {
  jurisdiction: Jurisdiction;
  /** UTC midnight of the last day the broker may respond, or null before submission. */
  deadlineAt: number | null;
  /** Whole calendar days left; negative once the window has lapsed. */
  daysRemaining: number;
  state: DeadlineState;
  deadlineDays: number;
}

function utcMidnight(ts: number): number {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Countdown anchored to the record's own submission date. Using `now` as the anchor
 * would reset the clock on every render and never surface a missed deadline.
 */
export function computeDeadlineStatus(params: {
  jurisdiction: Jurisdiction;
  submittedAt: number | null;
  now?: number;
}): DeadlineStatus {
  const { jurisdiction, submittedAt, now = Date.now() } = params;
  const deadlineDays = STATUTORY_DEADLINE_DAYS[jurisdiction];
  if (!submittedAt) {
    return { jurisdiction, deadlineAt: null, daysRemaining: 0, state: 'not_submitted', deadlineDays };
  }
  const deadlineAt = utcMidnight(submittedAt) + deadlineDays * DAY_MS;
  const daysRemaining = Math.round((deadlineAt - utcMidnight(now)) / DAY_MS);
  const state: DeadlineState =
    daysRemaining < 0 ? 'violation' : daysRemaining <= DUE_SOON_DAYS ? 'due_soon' : 'on_track';
  return { jurisdiction, deadlineAt, daysRemaining, state, deadlineDays };
}

const STATUTE_LABELS: Record<Jurisdiction, string> = {
  ccpa: 'CCPA/CPRA',
  gdpr: 'GDPR Article 17',
  pdpa: 'PDPA Sections 16, 21 and 25',
};

/**
 * Escalation link for a lapsed window. The body deliberately carries no name, email,
 * address or listing URL — the identity-bearing document is the downloaded dossier,
 * not a URL that lands in browser history and clipboard managers.
 */
export function buildEscalationMailto(params: {
  spec: BrokerSpec;
  jurisdiction: Jurisdiction;
  deadlineAt: number;
}): string {
  const { spec, jurisdiction, deadlineAt } = params;
  // Take the first line only: a crafted address must never smuggle a header.
  const raw = (spec.contact_email ?? '').split(/[\r\n]/)[0].trim();
  const recipient = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw) ? raw : '';
  const statute = STATUTE_LABELS[jurisdiction];
  const due = new Date(deadlineAt).toISOString().slice(0, 10);
  const subject = `Statutory escalation — ${statute} request overdue (${spec.name})`;
  const body = [
    `To the Privacy / Data Protection Officer at ${spec.name},`,
    ``,
    `My ${statute} erasure request concerning ${spec.opt_out_url} was due by ${due}.`,
    `The statutory response window has lapsed. Please confirm deletion, or state the lawful`,
    `basis for refusal and the retention period you are relying on.`,
    ``,
    `A timestamped, hash-chained evidence dossier is available on request.`,
  ].join('\n');
  return `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
