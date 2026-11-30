/**
 * Stage 2.5 Wave B — user-defined ("custom") brokers.
 *
 * Pure helpers: no session, no crypto, no network. A custom broker is a
 * vault-local record only — it is never sent to the server in plaintext, never
 * advertised to the MV3 extension (which validates run requests against its own
 * SPEC_KEYS), and it rides the identical state-machine / evidence gates as a
 * catalog broker.
 */
import type { BrokerSpec, CustomBroker, Jurisdiction, VaultData } from '../types/ghostledger';
import { BROKER_MAP, BROKER_SPECS } from './brokers';

const MAX_NAME_CHARS = 80;
const MAX_URL_CHARS = 2048;
const MIN_RECHECK_DAYS = 1;
const MAX_RECHECK_DAYS = 365;

const JURISDICTIONS: Jurisdiction[] = ['ccpa', 'gdpr', 'pdpa'];

/** Dotted-quad IPv4 as the WHATWG parser normalizes it (decimal/hex forms included). */
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Accepts only a public https URL.
 *
 * Everything internal is refused up front rather than enumerated by range: the
 * parser collapses `2130706433` and `0x7f.1` to `127.0.0.1`, so testing the
 * *normalized* hostname for an IP literal rejects loopback, RFC-1918,
 * link-local (including the cloud metadata address) and CGNAT in one branch.
 * `file:`, `javascript:`, `data:` and plain `http:` never parse to `https:`.
 */
export function sanitizeCustomBrokerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_CHARS) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  // IPv6 literals keep their brackets; every IPv4 form arrives as a dotted quad.
  if (host.includes(':') || IPV4_RE.test(host)) return null;
  if (host === 'localhost' || host.endsWith('.localhost')) return null;
  if (host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (!host.includes('.')) return null; // no dot == no public TLD

  return parsed.toString();
}

export interface ValidatedCustomBroker {
  name: string;
  opt_out_url: string;
  domain: string;
  jurisdiction: Jurisdiction;
  recheck_days: number;
}

/** Normalizes the Add-form input or throws a message safe to show the user. */
export function validateCustomBrokerInput(params: {
  name: string;
  opt_out_url: string;
  jurisdiction: Jurisdiction;
  recheck_days: number;
}): ValidatedCustomBroker {
  const name = params.name.trim();
  if (!name || name.length > MAX_NAME_CHARS) {
    throw new Error(`Broker name is required and must be at most ${MAX_NAME_CHARS} characters.`);
  }

  const opt_out_url = sanitizeCustomBrokerUrl(params.opt_out_url);
  if (!opt_out_url) {
    throw new Error(
      'Opt-out URL must be a valid https:// address on a public host — internal, local and IP addresses are not allowed.'
    );
  }

  if (!JURISDICTIONS.includes(params.jurisdiction)) {
    throw new Error('Jurisdiction must be one of: ccpa, gdpr, pdpa.');
  }

  const recheck_days = params.recheck_days;
  if (
    !Number.isInteger(recheck_days) ||
    recheck_days < MIN_RECHECK_DAYS ||
    recheck_days > MAX_RECHECK_DAYS
  ) {
    throw new Error(
      `Recheck interval must be a whole number of days between ${MIN_RECHECK_DAYS} and ${MAX_RECHECK_DAYS}.`
    );
  }

  return {
    name,
    opt_out_url,
    domain: new URL(opt_out_url).hostname.toLowerCase(),
    jurisdiction: params.jurisdiction,
    recheck_days,
  };
}

/** Spec-shaped view of a custom broker: manual-only, no gates, no required fields. */
export function customToSpec(cb: CustomBroker): BrokerSpec {
  const base = `https://${cb.domain}`;
  return {
    id: cb.id,
    name: cb.name,
    category: 'people_search',
    spec_status: 'custom',
    region: cb.jurisdiction === 'ccpa' ? 'US' : 'Global',
    url_base: base,
    search_url: base,
    opt_out_url: cb.opt_out_url,
    flow_type: 'web_form',
    recheck_days: cb.recheck_days,
    requires_captcha: false,
    requires_email_verification: false,
    required_fields: [],
    jurisdiction: cb.jurisdiction,
    notes: `Custom broker added on ${new Date(cb.created_at).toISOString().slice(0, 10)}. Manual opt-out: open the portal, submit the request, then attach local SHA-256 receipt proof.`,
  };
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * `custom-<slug>` with a numeric suffix on collision. The catalog is always
 * reserved, so a custom id can never land on a real broker id.
 */
export function nextCustomBrokerId(vault: VaultData, name: string): string {
  const taken = new Set<string>([
    ...Object.keys(BROKER_MAP),
    ...(vault.custom_brokers ?? []).map((cb) => cb.id),
  ]);
  const base = `custom-${slugify(name) || 'broker'}`;
  let id = base;
  for (let n = 1; taken.has(id); n += 1) id = `${base}-${n + 1}`;
  return id;
}

/** Absent key (pre-Stage-2.5 vault) reads as an empty list, never a throw. */
export function listCustomSpecs(vault: VaultData): BrokerSpec[] {
  // A hand-edited vault could carry a catalog-colliding id; never render it twice.
  return (vault.custom_brokers ?? [])
    .filter((cb) => !BROKER_MAP[cb.id])
    .map(customToSpec);
}

/** The full visible catalog: every catalog spec, then the user's own brokers. */
export function listEffectiveSpecs(vault: VaultData): BrokerSpec[] {
  return [...BROKER_SPECS, ...listCustomSpecs(vault)];
}

/** Catalog wins over custom: a user-defined id can never shadow a real broker. */
export function resolveSpec(vault: VaultData, id: string): BrokerSpec | undefined {
  const catalog = BROKER_MAP[id];
  if (catalog) return catalog;
  const custom = (vault.custom_brokers ?? []).find((cb) => cb.id === id);
  return custom ? customToSpec(custom) : undefined;
}
