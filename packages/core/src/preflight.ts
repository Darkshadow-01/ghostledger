/**
 * Pre-Flight Gate — blocks any live/assisted run unless it is provably safe
 * and honest to execute:
 *   (a) the vault is unlocked,
 *   (b) every profile field the executed flow interpolates exists,
 *   (c) the BrokerSpec passes schema validation (and references only known
 *       profile template variables).
 *
 * Fails loudly with actionable error codes. Error messages carry field NAMES
 * only — never profile values (AGENTS.md zero-PII error rule).
 */
import { BrokerSpec, type BrokerSpec as BrokerSpecType } from './schemas/broker-spec.js';

export type PreFlightCode =
  | 'VAULT_LOCKED'
  | 'PROFILE_MISSING'
  | 'SPEC_INVALID'
  | 'PROFILE_INCOMPLETE';

export class PreFlightError extends Error {
  public readonly code: PreFlightCode;
  public readonly missingFields?: readonly string[];

  constructor(code: PreFlightCode, message: string, missingFields?: readonly string[]) {
    super(`[${code}] ${message}`);
    this.name = 'PreFlightError';
    this.code = code;
    if (missingFields !== undefined) {
      this.missingFields = missingFields;
    }
  }
}

/** Profile values a flow may interpolate. `phone` and `dob_year` are
 *  optional-by-contract (interpolate to '' — covered by executor tests);
 *  everything else listed here must exist before a run may start. */
const REQUIRED_TEMPLATE_KEYS = [
  'name_first',
  'name_last',
  'city',
  'state',
  'email',
  'profile_url',
] as const;
const OPTIONAL_TEMPLATE_KEYS = ['phone', 'dob_year'] as const;
const KNOWN_TEMPLATE_KEYS: ReadonlySet<string> = new Set([
  ...REQUIRED_TEMPLATE_KEYS,
  ...OPTIONAL_TEMPLATE_KEYS,
]);

export interface PreFlightProfileView {
  name_first?: string | undefined;
  name_last?: string | undefined;
  city?: string | undefined;
  state?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  profile_url?: string | undefined;
  dob_year?: number | undefined;
}

/**
 * Returns the required profile fields for the given flow, in first-seen
 * order, deduplicated. Throws SPEC_INVALID if the flow references a
 * template variable the runner cannot interpolate.
 */
export function collectRequiredProfileFields(
  spec: BrokerSpecType,
  flowKind: 'search' | 'opt_out',
): string[] {
  const steps = flowKind === 'search' ? spec.search_flow : spec.opt_out_flow;
  const required: string[] = [];
  for (const step of steps) {
    if (!('value' in step) || step.value === undefined) continue;
    for (const match of step.value.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
      const key = match[1]!;
      if (!KNOWN_TEMPLATE_KEYS.has(key)) {
        throw new PreFlightError(
          'SPEC_INVALID',
          `spec references unknown profile template variable "${key}" — only ${[...KNOWN_TEMPLATE_KEYS].join(', ')} are supported`,
        );
      }
      if (
        (REQUIRED_TEMPLATE_KEYS as readonly string[]).includes(key) &&
        !required.includes(key)
      ) {
        required.push(key);
      }
    }
  }
  return required;
}

export interface PreFlightInput {
  vaultUnlocked: boolean;
  profile: PreFlightProfileView | null;
  /** Raw or parsed spec — always re-validated via BrokerSpec.parse(). */
  spec: unknown;
  flowKind: 'search' | 'opt_out';
}

/** Throws PreFlightError with an actionable code; returns void when the run may proceed. */
export function runPreFlight(input: PreFlightInput): void {
  if (!input.vaultUnlocked) {
    throw new PreFlightError(
      'VAULT_LOCKED',
      'vault is locked — unlock it with your passphrase before running a scan or opt-out.',
    );
  }
  if (!input.profile) {
    throw new PreFlightError(
      'PROFILE_MISSING',
      'no profile configured — complete the Setup page before running a scan or opt-out.',
    );
  }

  let spec: BrokerSpecType;
  try {
    spec = BrokerSpec.parse(input.spec);
  } catch (err) {
    throw new PreFlightError('SPEC_INVALID', formatSpecIssues(err));
  }

  const required = collectRequiredProfileFields(spec, input.flowKind);
  const profileView = input.profile;
  const missing = required.filter((key) =>
    isMissing(profileView![key as keyof PreFlightProfileView]),
  );
  if (missing.length > 0) {
    throw new PreFlightError(
      'PROFILE_INCOMPLETE',
      `missing required profile field(s) for this broker flow: ${missing.join(', ')} — save them on the Setup page.`,
      missing,
    );
  }
}

function isMissing(value: string | number | undefined): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  return false;
}

/** Formats Zod issues as path:message pairs (spec data only — no PII possible). */
function formatSpecIssues(err: unknown): string {
  if (err && typeof err === 'object' && 'issues' in err) {
    const issues = (err as { issues: Array<{ path: (string | number)[]; message: string }> })
      .issues;
    const detail = issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    return `broker spec failed schema validation — ${detail}`;
  }
  return 'broker spec failed schema validation.';
}
