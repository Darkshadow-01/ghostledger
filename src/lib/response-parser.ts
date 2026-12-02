/**
 * Experimental, client-side broker-reply classifier.
 *
 * It reads pasted text only: no network, no model, no state. The output is a
 * suggestion the user can act on; `unknown` is inert and can never move a case
 * to `confirmed_removed`. The caller hashes the reply and attaches it as
 * `broker_reply` evidence, which is deliberately not the same evidence kind the
 * confirmation gate accepts.
 */
export type ReplyOutcome = 'removed' | 'refused' | 'more_info' | 'acknowledged' | 'unknown';

export interface ParsedReply {
  outcome: ReplyOutcome;
  /** The phrases that produced the verdict; shown to the user, never hidden. */
  signals: string[];
}

const REFUSED: Array<[string, RegExp]> = [
  ['cannot remove', /\b(?:cannot|can't|can not|unable to|not able to|will not|won't)\s+(?:remove|delete|suppress|process)\b/],
  ['not removed', /\bnot\s+(?:been\s+)?(?:removed|deleted|suppressed)\b/],
  ['declined', /\b(?:decline[ds]?|refuse[ds]?|denied|rejected)\b/],
  ['not eligible', /\b(?:not eligible|ineligible|no legal basis|does not apply)\b/],
];

const MORE_INFO: Array<[string, RegExp]> = [
  ['needs information', /\b(?:need|require|request)\w*\s+(?:additional\s+)?(?:information|documentation|details|proof)\b/],
  ['verify identity', /\b(?:verify|confirm)\s+(?:your\s+)?(?:identity|address|request)\b/],
  ['provide id', /\b(?:government[- ]issued|photo)\s+id\b/],
  ['needs your id', /\bneed(?:s|ed)?\s+your\s+(?:id|identification)\b/],
];

const REMOVED: Array<[string, RegExp]> = [
  ['removed', /\b(?:has been|have been|was|were|successfully)?\s*(?:removed|deleted|suppressed)\b/],
  ['opted out', /\b(?:opt(?:ed)?[- ]out|suppression)\s+(?:is\s+)?(?:complete|confirmed|processed)\b/],
  ['no longer listed', /\bno longer\s+(?:listed|available|published|displayed)\b/],
  [
    'request completed',
    /\b(?:deletion|removal|opt[- ]out)\s+(?:request\s+)?(?:has been\s+|was\s+|is\s+)?(?:processed|completed|fulfilled)\b/,
  ],
];

const ACKNOWLEDGED: Array<[string, RegExp]> = [
  ['received', /\b(?:we\s+)?(?:have\s+)?received\b/],
  ['processing', /\b(?:under review|processing|will process|in progress)\b/],
  ['deadline', /\bwithin\s+\d+\s+(?:business\s+)?days\b/],
];

function firstMatch(text: string, patterns: Array<[string, RegExp]>): string[] {
  return patterns.filter(([, rx]) => rx.test(text)).map(([label]) => label);
}

export function parseBrokerReply(raw: string): ParsedReply {
  const text = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text) return { outcome: 'unknown', signals: [] };

  // Refusal and information requests outrank a stray "removed" in the same mail
  // ("we cannot remove this until you provide ID").
  const refused = firstMatch(text, REFUSED);
  if (refused.length > 0) return { outcome: 'refused', signals: refused };

  const moreInfo = firstMatch(text, MORE_INFO);
  if (moreInfo.length > 0) return { outcome: 'more_info', signals: moreInfo };

  // "It will be removed within 30 days" is a promise, not an observation.
  if (
    /\b(?:will|would|may|might|should|to)\s+be\s+(?:removed|deleted|suppressed)\b/.test(text) ||
    /\b(?:will|would|may|might|could|should)\s+(?:be able to\s+)?(?:remove|delete|suppress)\b/.test(text)
  ) {
    return { outcome: 'acknowledged', signals: ['promised removal'] };
  }

  const removed = firstMatch(text, REMOVED);
  if (removed.length > 0) return { outcome: 'removed', signals: removed };

  const acknowledged = firstMatch(text, ACKNOWLEDGED);
  if (acknowledged.length > 0) return { outcome: 'acknowledged', signals: acknowledged };

  return { outcome: 'unknown', signals: [] };
}

/** Only an explicit removal statement may be offered as a confirmation. */
export function replySupportsRemoval(outcome: ReplyOutcome): boolean {
  return outcome === 'removed';
}
