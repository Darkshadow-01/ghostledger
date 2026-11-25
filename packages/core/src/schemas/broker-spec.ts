/**
 * BrokerSpec — Zod schema for declarative YAML broker specs.
 *
 * Rules (from AGENTS.md):
 *   - Use .parse() — never .safeParse() without handling the error.
 *   - Any broker YAML that fails parse() throws hard. No silent fallback.
 *   - Broker specs contain zero PII — only selectors, URLs, and flow logic.
 */
import { z } from 'zod';

// ─── Individual Step Types ────────────────────────────────────────────────────

const SelectorStep = z.object({
  action: z.enum(['fill', 'click', 'select', 'wait', 'screenshot']),
  selector: z.string().min(1, 'selector must be non-empty'),
  /** Template values: {{name_first}}, {{name_last}}, {{city}}, {{state}},
   *  {{email}}, {{profile_url}}, {{dob_year}}, {{phone}} */
  value: z.string().optional(),
  description: z.string().min(1, 'description must be non-empty'),
  timeout_ms: z.number().int().positive().default(10_000),
});

const PauseStep = z.object({
  action: z.literal('pause_for_human'),
  reason: z.enum(['captcha', 'identity_verification', 'final_submit', 'email_check']),
  instruction: z.string().min(10, 'instruction must be at least 10 characters'),
});

export const Step = z.discriminatedUnion('action', [
  SelectorStep.extend({ action: z.enum(['fill', 'click', 'select', 'wait', 'screenshot']) }),
  PauseStep,
]);

export type Step = z.infer<typeof Step>;
export type SelectorStep = z.infer<typeof SelectorStep>;
export type PauseStep = z.infer<typeof PauseStep>;

// ─── BrokerSpec ───────────────────────────────────────────────────────────────

/**
 * Declarative classification rule: after search_flow executes, presence of
 * `selector` in the DOM means a listing was found; absence means not_found.
 * Replaces the old always-mark-'found' behavior (PRD §4.2).
 */
export const FoundIf = z.object({
  selector: z.string().min(1, 'found_if.selector must be non-empty'),
  description: z.string().min(1, 'found_if.description must be non-empty'),
});
export type FoundIf = z.infer<typeof FoundIf>;

/** Statute family a broker's opt-out is framed under (legal notices). */
export const Jurisdiction = z.enum(['ccpa', 'gdpr', 'pdpa']);
export type Jurisdiction = z.infer<typeof Jurisdiction>;

/**
 * Broker id grammar — lowercase alphanumeric with hyphens only. Exported so
 * callers that build filesystem paths from an id (broker-loader) apply the
 * exact same rule as the schema instead of trusting user input (P2-7).
 */
export const BROKER_ID_PATTERN = /^[a-z0-9-]+$/;

export const BrokerSpec = z.object({
  id: z.string().regex(
    BROKER_ID_PATTERN,
    'id must be lowercase alphanumeric with hyphens only',
  ),
  name: z.string().min(1),
  url_base: z
    .string()
    .url('url_base must be a valid URL')
    // P1-1: z.string().url() alone accepted file://, javascript:, data: and
    // plain http:// — the runner then navigated there and screenshotted it.
    // Loopback http:// is granted at navigation time by the runner, never here.
    .refine((v) => new URL(v).protocol === 'https:', 'url_base must use https://'),
  /** Exact opt-out entry URL from inspection; omitted => legacy /optout guess. */
  opt_out_url: z
    .string()
    .url('opt_out_url must be a valid URL')
    .refine((v) => new URL(v).protocol === 'https:', 'opt_out_url must use https://')
    .optional(),
  opt_out_type: z.enum(['email', 'web_form', 'captcha_gated']),
  /** Statute the opt-out is framed under; UI may override per notice. */
  jurisdiction: Jurisdiction.optional(),
  found_if: FoundIf.optional(),
  search_flow: z.array(Step).min(1, 'search_flow must have at least one step'),
  opt_out_flow: z.array(Step).min(1, 'opt_out_flow must have at least one step'),
  recheck_days: z.number().int().min(1).default(30),
  notes: z.string().optional(),
});

export type BrokerSpec = z.infer<typeof BrokerSpec>;

// ─── Validation helpers ───────────────────────────────────────────────────────

/** Returns all pause_for_human steps in a spec's opt_out_flow. */
export function getPauseSteps(spec: BrokerSpec): PauseStep[] {
  return spec.opt_out_flow.filter(
    (s): s is PauseStep => s.action === 'pause_for_human',
  );
}

/** Returns the spec's found_if rule or throws loudly — classification must
 *  never silently default to 'found'. */
export function requireFoundIf(spec: BrokerSpec): FoundIf {
  if (!spec.found_if) {
    throw new Error(
      `BrokerSpec "${spec.id}" has no found_if selector. A scan cannot classify found/not_found without it. Add found_if to brokers/${spec.id}/spec.yaml.`,
    );
  }
  return spec.found_if;
}

/** Throws if a spec has no pause_for_human step covering 'final_submit' or 'captcha'
 *  for captcha_gated broker types. This is a safety invariant. */
export function assertSafetyInvariants(spec: BrokerSpec): void {
  const pauses = getPauseSteps(spec);
  if (spec.opt_out_type === 'captcha_gated') {
    const hasCaptchaPause = pauses.some((p) => p.reason === 'captcha');
    if (!hasCaptchaPause) {
      throw new Error(
        `BrokerSpec "${spec.id}" is captcha_gated but has no pause_for_human(captcha) step in opt_out_flow. This violates the safety invariant.`,
      );
    }
  }
  const hasFinalSubmitOrCaptcha = pauses.some(
    (p) => p.reason === 'final_submit' || p.reason === 'captcha',
  );
  if (!hasFinalSubmitOrCaptcha) {
    throw new Error(
      `BrokerSpec "${spec.id}" has no pause_for_human(final_submit) or pause_for_human(captcha) step. All opt-out flows must gate the final submission.`,
    );
  }
}
