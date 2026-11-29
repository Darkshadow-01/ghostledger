import type { BrokerRecord } from '../types/ghostledger';
import { isRecheckDue } from './state-machine';

/**
 * Unified Exposure Risk Score — the ONLY scoring function in the app. DashboardView and
 * ExposureView both call it, so the two surfaces can never disagree.
 *
 *   A = records in state 'found' or 'reappeared'   (active listings)
 *   O = records where isRecheckDue(record, now)    (overdue rechecks)
 *   B = exposure.findings.length                   (breaches — see honesty note)
 *   score = min(100, 4*A + 2*O + 3*B)
 *
 * Honesty: suppression does not reduce the score. Hiding a finding is not remediating it,
 * so B counts every finding regardless of its visibility.
 */
export const RISK_FORMULA = 'score = min(100, 4×A + 2×O + 3×B)';

export const RISK_HONESTY_NOTE =
  'Suppression does not reduce the score — hiding a finding is not remediating it. ' +
  'B counts every finding regardless of visibility.';

export type RiskBand = 'Clear' | 'Low' | 'Elevated' | 'High' | 'Critical';

export const RISK_BANDS: ReadonlyArray<{ min: number; max: number; label: RiskBand }> = [
  { min: 75, max: 100, label: 'Critical' },
  { min: 50, max: 74, label: 'High' },
  { min: 25, max: 49, label: 'Elevated' },
  { min: 1, max: 24, label: 'Low' },
  { min: 0, max: 0, label: 'Clear' },
];

export function riskBand(score: number): RiskBand {
  for (const band of RISK_BANDS) {
    if (score >= band.min && score <= band.max) return band.label;
  }
  // Scores are clamped to 0..100 before banding; unreachable for valid input.
  return score < 0 ? 'Clear' : 'Critical';
}

export interface RiskScoreBreakdown {
  score: number;
  band: RiskBand;
  activeListings: number;
  overdueRechecks: number;
  breachFindings: number;
}

export function computeRiskScore(params: {
  records: Readonly<Record<string, BrokerRecord>>;
  /** Every finding counts — pass the raw array, never a visibility-filtered view. */
  findings: ReadonlyArray<unknown>;
  now?: number;
}): RiskScoreBreakdown {
  const now = params.now ?? Date.now();

  let activeListings = 0;
  let overdueRechecks = 0;
  for (const record of Object.values(params.records)) {
    if (record.state === 'found' || record.state === 'reappeared') activeListings += 1;
    if (isRecheckDue(record, now)) overdueRechecks += 1;
  }

  const breachFindings = params.findings.length;
  const raw = 4 * activeListings + 2 * overdueRechecks + 3 * breachFindings;
  const score = Math.min(100, raw);

  return {
    score,
    band: riskBand(score),
    activeListings,
    overdueRechecks,
    breachFindings,
  };
}
