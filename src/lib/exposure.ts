import type {
  BreachFinding,
  ExposureVisibility,
  VaultExposureState,
} from '../types/ghostledger';
import { fetchExposureBreachesOnServer } from './api-client';

export const HIBP_OPT_OUT_URL = 'https://haveibeenpwned.com/OptOut';

export function buildHibpAccountUrl(email: string): string {
  const normalized = email.trim().toLowerCase();
  return `https://haveibeenpwned.com/account/${encodeURIComponent(normalized)}`;
}

export function createDefaultExposureState(): VaultExposureState {
  return {
    findings: [],
    visibility: 'private',
    suppression: null,
    last_checked_at: null,
  };
}

export function normalizeExposureState(raw?: Partial<VaultExposureState> | null): VaultExposureState {
  if (!raw || typeof raw !== 'object') {
    return createDefaultExposureState();
  }
  const visibility: ExposureVisibility =
    raw.visibility === 'suppressed' ? 'suppressed' : 'private';
  const suppression =
    raw.suppression &&
    typeof raw.suppression === 'object' &&
    typeof raw.suppression.email_sha256 === 'string' &&
    raw.suppression.email_sha256.length === 64 &&
    typeof raw.suppression.suppressed_since === 'number'
      ? {
          email_sha256: raw.suppression.email_sha256,
          suppressed_since: raw.suppression.suppressed_since,
        }
      : null;

  const findings =
    visibility === 'suppressed'
      ? []
      : Array.isArray(raw.findings)
        ? raw.findings.filter(
            (f): f is BreachFinding =>
              Boolean(f) &&
              typeof f === 'object' &&
              typeof f.id === 'string' &&
              typeof f.title === 'string'
          )
        : [];

  return {
    findings,
    visibility,
    suppression,
    last_checked_at: typeof raw.last_checked_at === 'number' ? raw.last_checked_at : null,
  };
}

export async function computeEmailSuppressionHash(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const encoded = new TextEncoder().encode(normalized);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function checkEmailSuppression(
  exposure: VaultExposureState,
  email: string
): Promise<{ suppressed: true; suppressed_since: number } | { suppressed: false }> {
  if (!exposure.suppression) {
    return { suppressed: false };
  }
  const hash = await computeEmailSuppressionHash(email);
  if (hash === exposure.suppression.email_sha256) {
    return {
      suppressed: true,
      suppressed_since: exposure.suppression.suppressed_since,
    };
  }
  return { suppressed: false };
}

/**
 * Option 2 ("Hide + delete your breach records — address kept only to block future breaches"):
 * Permanently deletes stored breach findings and retains only a one-way sha256(email) marker.
 */
export async function applyPermanentSuppression(
  _exposure: VaultExposureState,
  email: string,
  now = Date.now()
): Promise<VaultExposureState> {
  const emailHash = await computeEmailSuppressionHash(email);
  return {
    findings: [],
    visibility: 'suppressed',
    suppression: {
      email_sha256: emailHash,
      suppressed_since: now,
    },
    last_checked_at: now,
  };
}

export async function queryBreachesForVault(params: {
  email: string;
  exposure: VaultExposureState;
}): Promise<
  | { kind: 'suppressed'; suppressed_since: number }
  | { kind: 'unconfigured'; freeUrl: string }
  | { kind: 'findings'; findings: BreachFinding[] }
> {
  const suppressedCheck = await checkEmailSuppression(params.exposure, params.email);
  if (suppressedCheck.suppressed) {
    return { kind: 'suppressed', suppressed_since: suppressedCheck.suppressed_since };
  }

  const res = await fetchExposureBreachesOnServer(params.email);
  if (!res.configured) {
    return {
      kind: 'unconfigured',
      freeUrl: buildHibpAccountUrl(params.email),
    };
  }

  return {
    kind: 'findings',
    findings: res.findings,
  };
}

function stripTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeJsonFinding(raw: unknown): BreachFinding | null {
  if (typeof raw === 'string') {
    const title = raw.trim();
    if (!title) return null;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return {
      id: `paste:${slug}`,
      name: title,
      title,
      domain: '',
      breach_date: '',
      pwn_count: 0,
      data_classes: [],
      description: 'Imported from free Have I Been Pwned web lookup.',
      is_verified: true,
      source: 'hibp_paste',
    };
  }
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name =
    typeof obj.Name === 'string'
      ? obj.Name.trim()
      : typeof obj.name === 'string'
        ? obj.name.trim()
        : '';
  const title =
    typeof obj.Title === 'string'
      ? obj.Title.trim()
      : typeof obj.title === 'string'
        ? obj.title.trim()
        : name;
  if (!title) return null;

  const domain =
    typeof obj.Domain === 'string'
      ? obj.Domain.trim()
      : typeof obj.domain === 'string'
        ? obj.domain.trim()
        : '';
  const breachDate =
    typeof obj.BreachDate === 'string'
      ? obj.BreachDate.trim()
      : typeof obj.breach_date === 'string'
        ? obj.breach_date.trim()
        : '';
  const pwnCount =
    typeof obj.PwnCount === 'number'
      ? obj.PwnCount
      : typeof obj.pwn_count === 'number'
        ? obj.pwn_count
        : 0;
  const rawClasses = Array.isArray(obj.DataClasses)
    ? obj.DataClasses
    : Array.isArray(obj.data_classes)
      ? obj.data_classes
      : [];
  const dataClasses = rawClasses.filter(
    (d): d is string => typeof d === 'string' && d.trim().length > 0
  );
  const rawDesc =
    typeof obj.Description === 'string'
      ? obj.Description
      : typeof obj.description === 'string'
        ? obj.description
        : '';
  const slug = (name || title).toLowerCase().replace(/[^a-z0-9]+/g, '-');

  return {
    id: `paste:${slug}:${breachDate || 'imported'}`,
    name: name || title,
    title,
    domain,
    breach_date: breachDate,
    pwn_count: pwnCount,
    data_classes: dataClasses,
    description: rawDesc ? stripTags(rawDesc) : 'Imported from free Have I Been Pwned web lookup.',
    is_verified: obj.IsVerified !== false && obj.is_verified !== false,
    source: 'hibp_paste',
  };
}

export function parseHibpFallbackInput(rawText: string): BreachFinding[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).findings)
          ? ((parsed as Record<string, unknown>).findings as unknown[])
          : [parsed];
      return list
        .map((item) => normalizeJsonFinding(item))
        .filter((item): item is BreachFinding => item !== null);
    } catch {
      // Fall through to plain-text line parsing
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const ignorePrefixes = /^(oh no|good news|breaches you were pwned in|pastes you were|no pastes|search)/i;
  const findings: BreachFinding[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (ignorePrefixes.test(line)) continue;
    if (/^compromised data:/i.test(line) && findings.length > 0) {
      const rawClasses = line.replace(/^compromised data:/i, '');
      const classes = rawClasses
        .split(/[,•|]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      findings[findings.length - 1] = {
        ...findings[findings.length - 1],
        data_classes: Array.from(
          new Set([...findings[findings.length - 1].data_classes, ...classes])
        ),
      };
      continue;
    }

    // Support formats like "Adobe · 2013-10-04 · Email addresses, Passwords" or "LinkedIn (2012-05-05)" or plain name "Canva"
    const dateMatch = line.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    const breachDate = dateMatch ? dateMatch[1] : '';
    const segments = line.split(/\s*[·|]\s*/);
    const rawTitle = segments[0]
      .replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/, '')
      .replace(/^[-*•\d.)\s]+/, '')
      .trim();
    if (!rawTitle) continue;

    const classes: string[] = [];
    for (const seg of segments.slice(1)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(seg.trim())) continue;
      for (const item of seg.split(',')) {
        const cleaned = item.trim();
        if (cleaned) classes.push(cleaned);
      }
    }

    const key = rawTitle.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const slug = key.replace(/[^a-z0-9]+/g, '-');
    findings.push({
      id: `paste:${slug}:${breachDate || 'manual'}`,
      name: rawTitle,
      title: rawTitle,
      domain: '',
      breach_date: breachDate,
      pwn_count: 0,
      data_classes: classes,
      description: 'Imported from free Have I Been Pwned web lookup.',
      is_verified: true,
      source: 'hibp_paste',
    });
  }

  return findings;
}

export function mergeBreachFindings(
  existing: BreachFinding[],
  incoming: BreachFinding[]
): BreachFinding[] {
  const map = new Map<string, BreachFinding>();
  for (const item of existing) {
    map.set(item.name.toLowerCase(), item);
  }
  for (const item of incoming) {
    map.set(item.name.toLowerCase(), item);
  }
  return Array.from(map.values()).sort((a, b) =>
    (b.breach_date || '').localeCompare(a.breach_date || '')
  );
}
