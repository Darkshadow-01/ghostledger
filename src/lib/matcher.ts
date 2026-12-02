/**
 * Deterministic local entity matcher (Phase 3 P2).
 *
 * People-search listings are fuzzy: nicknames, maiden names, stale ages, old
 * addresses. The matcher therefore never *decides* identity from a score alone —
 * it reports `high` only when the evidence is unambiguous, and everything else is
 * `ambiguous`, which the UI must route to a human. There is no "best guess" path.
 *
 * Pure and synchronous: no I/O, no clock reads (the caller passes `now`), so a
 * verdict is reproducible and testable.
 */
import type { UserProfile } from '../types/ghostledger';

export interface CandidateCard {
  /** Bounded card text captured by the content script (<= 2000 chars). */
  text: string;
  /** The listing URL the card points at, or '' when it has none. */
  profileUrl: string;
}

export type MatchVerdict = 'high' | 'ambiguous' | 'mismatch';

export interface CandidateMatch {
  card: CandidateCard;
  verdict: MatchVerdict;
  score: number;
  reasons: string[];
}

export interface MatchOutcome {
  verdict: MatchVerdict;
  /** Non-null only for `high` — a single unambiguous card. Never a guess. */
  chosen: CandidateCard | null;
  matches: CandidateMatch[];
}

/** Lowercase, punctuation to spaces, collapse. Digits survive for ages/phones. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function hasToken(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(haystack);
}

/**
 * A full-name match only counts when the next token is not another word: "Ada
 * Lovelace-Smith" and "Ada Lovelace Smith" are longer surnames, not this person.
 * Locations, ages and numbers are legitimate continuations of a listing card.
 */
function fullNameMatch(text: string, fullName: string, allowedNext: Set<string>): boolean {
  const tokens = text.split(' ').filter(Boolean);
  const nameTokens = fullName.split(' ').filter(Boolean);
  if (nameTokens.length === 0) return false;
  for (let i = 0; i + nameTokens.length <= tokens.length; i += 1) {
    if (!nameTokens.every((token, j) => tokens[i + j] === token)) continue;
    const next = tokens[i + nameTokens.length];
    if (!next) return true;
    if (/^\d/.test(next)) return true;
    if (allowedNext.has(next)) return true;
    return false;
  }
  return false;
}

function digits(value: string): string {
  return value.replace(/\D+/g, '');
}

/** A 2-digit age: "age 41" first, else a comma-delimited "…, 41, …". */
function extractAge(text: string): number | null {
  const explicit = /\bage[:\s]+(\d{1,3})\b/.exec(text);
  const delimited = /,\s*(\d{2})\s*(?:,|$)/.exec(text);
  const raw = explicit?.[1] ?? delimited?.[1];
  if (!raw) return null;
  const age = Number(raw);
  return Number.isSafeInteger(age) && age >= 18 && age <= 100 ? age : null;
}

export function matchCandidate(
  profile: UserProfile,
  card: CandidateCard,
  now: number = Date.now()
): CandidateMatch {
  const text = normalize(card.text);
  const reasons: string[] = [];
  let score = 0;

  // --- name: the only signal that can make a card "this person" -------------
  const fullName = normalize(`${profile.first_name} ${profile.last_name}`);
  // Listings commonly print "Last, First"; both orders are the same claim.
  const reversedName = normalize(`${profile.last_name} ${profile.first_name}`);
  const lastName = normalize(profile.last_name);
  const city = normalize(profile.city);
  const state = normalize(profile.state);
  const aliases = (profile.aliases ?? []).map(normalize).filter((a) => a.length > 0);
  const allowedNext = new Set([city, state, 'age'].filter((token) => token.length > 0));

  let nameSignal = 0;
  if (
    (fullName && fullNameMatch(text, fullName, allowedNext)) ||
    (reversedName && fullNameMatch(text, reversedName, allowedNext))
  ) {
    nameSignal = 4;
    reasons.push('name:full');
  } else {
    const alias = aliases.find((a) => text.includes(a));
    if (alias) {
      // A two-token alias is as specific as the legal name; a single token is not.
      nameSignal = alias.includes(' ') ? 4 : 3;
      reasons.push(`alias:${alias}`);
    }
  }
  const lastNamePresent =
    (lastName.length > 0 && hasToken(text, lastName)) ||
    aliases.some((a) => hasToken(text, a.split(' ').pop() ?? ''));
  score += nameSignal;

  // --- location ------------------------------------------------------------
  let corroborated = false;
  const cityPresent = city.length > 0 && hasToken(text, city);
  const statePresent = state.length > 0 && hasToken(text, state);
  if (cityPresent && statePresent) {
    score += 2;
    corroborated = true;
    reasons.push('location:city+state');
  } else if (cityPresent || statePresent) {
    score += 1;
    corroborated = true;
    reasons.push(cityPresent ? 'location:city' : 'location:state');
  }

  // --- age: +/- 1 year is noise; further off is evidence against -----------
  const birthYear = Number(profile.birth_year);
  if (Number.isSafeInteger(birthYear) && birthYear >= 1900 && birthYear <= 2100) {
    const expectedAge = new Date(now).getUTCFullYear() - birthYear;
    // Raw text: the delimited-age pattern needs its commas.
    const age = extractAge(card.text);
    if (age !== null) {
      const delta = Math.abs(age - expectedAge);
      if (delta <= 1) {
        score += 2;
        reasons.push(`age:${delta === 0 ? 'exact' : '+/-1'}`);
      } else if (delta === 2) {
        score -= 1;
        reasons.push('age:off-by-2');
      } else {
        score -= 3;
        reasons.push('age:off');
      }
    }
  }

  // --- street / ZIP / phone: confirmation, never identity ------------------
  const street = normalize(profile.street_address);
  if (street.length > 0) {
    const streetName = street.replace(/^\d+\s*/, '');
    const houseNumber = /^(\d+)\s/.exec(street)?.[1] ?? '';
    if (streetName && text.includes(streetName)) {
      if (houseNumber && hasToken(text, houseNumber)) {
        score += 2;
        corroborated = true;
        reasons.push('street:number+name');
      } else {
        score += 1;
        corroborated = true;
        reasons.push('street:name');
      }
    }
  }

  const zip = digits(profile.zip_code);
  if (zip.length === 5 && hasToken(text, zip)) {
    score += 1;
    corroborated = true;
    reasons.push('zip');
  }

  const phones = [profile.phone, ...(profile.alt_phones ?? [])]
    .map((p) => digits(p))
    .filter((p) => p.length >= 7);
  if (phones.some((p) => hasToken(text, p.slice(-4)))) {
    score += 2;
    corroborated = true;
    reasons.push('phone:suffix');
  }

  // --- verdict -------------------------------------------------------------
  // No last-name signal at all is a different person, whatever else matches.
  if (!lastNamePresent) return { card, verdict: 'mismatch', score, reasons: ['name:absent'] };
  // A high verdict requires a real name match and one independent corroborator.
  // Age alone is not identity: namesakes share birthdays. The other fields alone
  // cannot promote a card either (street+zip+phone on a namesake is not identity).
  if (nameSignal > 0 && corroborated && score >= 6) {
    return { card, verdict: 'high', score, reasons };
  }
  return { card, verdict: 'ambiguous', score, reasons };
}

export function matchCandidates(
  profile: UserProfile,
  cards: CandidateCard[],
  now: number = Date.now()
): MatchOutcome {
  const matches = cards.map((card) => matchCandidate(profile, card, now));
  const high = matches.filter((m) => m.verdict === 'high');
  const ambiguous = matches.filter((m) => m.verdict === 'ambiguous');

  // Exactly one high and no competing ambiguity: the only auto-resolvable case.
  if (high.length === 1 && ambiguous.length === 0) {
    return { verdict: 'high', chosen: high[0].card, matches };
  }
  if (high.length > 0 || ambiguous.length > 0) {
    return { verdict: 'ambiguous', chosen: null, matches };
  }
  return { verdict: 'mismatch', chosen: null, matches };
}

/** The only three things a caller may do with a match outcome. */
export type MatchAction =
  | { action: 'select'; profileUrl: string }
  | { action: 'pause_for_human' }
  | { action: 'not_found' };

/**
 * The single sanctioned consumer mapping. `ambiguous` is structurally unable to
 * produce a selection — there is no branch that can pick a card for a human.
 */
export function resolveMatchAction(outcome: MatchOutcome): MatchAction {
  if (outcome.verdict === 'high' && outcome.chosen) {
    return { action: 'select', profileUrl: outcome.chosen.profileUrl };
  }
  if (outcome.verdict === 'ambiguous') return { action: 'pause_for_human' };
  return { action: 'not_found' };
}
