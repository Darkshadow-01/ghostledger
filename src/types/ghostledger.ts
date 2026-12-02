export type RecordState =
  | 'not_scanned'
  | 'not_found'
  | 'found'
  | 'submitted'
  | 'awaiting_email'
  | 'confirmed_removed'
  | 'reappeared';

export type EvidenceKind =
  | 'scan_found'
  | 'scan_not_found'
  | 'after_submit'
  | 'recheck'
  | 'abort_note'
  | 'broker_reply';

export type FlowType = 'web_form' | 'email_verify' | 'captcha_gate' | 'profile_url';

export type BrokerCategory =
  | 'people_search'
  | 'reverse_phone'
  | 'public_records'
  | 'identity_social'
  | 'social_platform'
  | 'search_engine';

export type SpecVerificationStatus = 'verified' | 'pending_inspection' | 'retired' | 'custom';

export type Jurisdiction = 'ccpa' | 'gdpr' | 'pdpa';

export interface BrokerSpec {
  id: string;
  name: string;
  category: BrokerCategory;
  spec_status: SpecVerificationStatus;
  /**
   * Date (YYYY-MM-DD) the opt-out URL was last confirmed reachable. `null` means never
   * confirmed; a `verified` row without a recent date fails the catalogue gate.
   */
  last_verified?: string | null;
  region: string;
  url_base: string;
  search_url: string;
  opt_out_url: string;
  flow_type: FlowType;
  recheck_days: number;
  requires_captcha: boolean;
  requires_email_verification: boolean;
  required_fields: Array<keyof ProfileFieldValues>;
  notes: string;
  /** Set only on user-defined brokers (`spec_status: 'custom'`); catalog specs omit it. */
  jurisdiction?: Jurisdiction;
  /** Published privacy contact, when the catalog records one. Never invented. */
  contact_email?: string;
}

/**
 * A user-defined broker. Lives exclusively inside the client-side-encrypted
 * vault (`VaultData.custom_brokers`) — never serialized to the server in
 * plaintext, never advertised to the extension.
 */
export interface CustomBroker {
  /** 'custom-<slug>', unique against both the catalog and other custom brokers. */
  id: string;
  name: string;
  /** Hostname of `opt_out_url`, for display and dossier rendering. */
  domain: string;
  /** https-only, validated by `sanitizeCustomBrokerUrl`. */
  opt_out_url: string;
  jurisdiction: Jurisdiction;
  /** Integer 1..365. */
  recheck_days: number;
  created_at: number;
}

export interface ProfileFieldValues {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  city: string;
  state: string;
  street_address: string;
  zip_code: string;
  birth_year: string;
}

export interface UserProfile extends ProfileFieldValues {
  /**
   * Previous names / maiden names / known typos, used to widen broker searches.
   * Vault-only: never sent to the server in plaintext (P0-2).
   */
  aliases?: string[];
  /** Other addresses this person receives mail at (matcher-only; never filled). */
  alt_emails?: string[];
  /** Other numbers a listing may show (matcher-only; never filled). */
  alt_phones?: string[];
  broker_profile_urls: Record<string, string>;
  updated_at: number;
}

/**
 * How the bytes got into the vault — the claim the evidence actually supports.
 * `self_attested_receipt` is a locally rendered receipt (no independent capture), so it is
 * never displayed as proof of a third-party observation.
 */
export type EvidenceOrigin =
  | 'extension_capture'
  | 'uploaded_screenshot'
  | 'self_attested_receipt';

export interface EvidenceItem {
  id: string;
  broker_id: string;
  kind: EvidenceKind;
  origin: EvidenceOrigin;
  /**
   * Strength of the observation. Absent on older vaults and always means
   * `user_attested`: only an automated probe may claim `probe_verified`.
   */
  source?: 'user_attested' | 'probe_verified';
  file_name: string;
  mime_type: string;
  data_url: string;
  sha256: string;
  taken_at: number;
  note: string;
}

export interface BrokerRecord {
  broker_id: string;
  state: RecordState;
  profile_url: string;
  submitted_at: number | null;
  confirmed_at: number | null;
  recheck_due: number | null;
  last_checked_at: number | null;
  updated_at: number;
  /**
   * Latest automated scan result. `record_present: true` is independent evidence
   * that the listing still exists, so it blocks `confirmed_removed` even when the
   * user uploads a screenshot claiming otherwise.
   */
  last_probe?: { at: number; record_present: boolean };
  evidence: EvidenceItem[];
}

export type AuditAction =
  | 'vault_created'
  | 'save_profile'
  | 'state_transition'
  | 'recheck'
  | 'scan_aborted'
  | 'recovery_rotated'
  | 'password_changed'
  | 'exposure_updated'
  | 'exposure_suppressed'
  | 'broker_reply_attached'
  | 'custom_broker_added'
  | 'custom_broker_updated'
  | 'custom_broker_deleted'
  | 'vault_restored';

export interface AuditEntry {
  seq: number;
  id: string;
  timestamp: number;
  action: AuditAction;
  broker_id: string | null;
  from_state: RecordState | null;
  to_state: RecordState | null;
  summary: string;
  prev_hash: string;
  entry_hash: string;
}

export interface BreachFinding {
  id: string;
  name: string;
  title: string;
  domain: string;
  breach_date: string;
  pwn_count: number;
  data_classes: string[];
  description: string;
  is_verified: boolean;
  source: 'hibp_api' | 'hibp_paste';
}

export type ExposureVisibility = 'private' | 'suppressed';

export interface ExposureSuppression {
  email_sha256: string;
  suppressed_since: number;
}

export interface VaultExposureState {
  findings: BreachFinding[];
  visibility: ExposureVisibility;
  suppression: ExposureSuppression | null;
  last_checked_at?: number | null;
}

export interface VaultData {
  /** 6 binds `entry.id` into the ledger pre-image; 5 loads and re-stamps on read. */
  schema_version: 5 | 6;
  created_at: number;
  profile: UserProfile | null;
  records: Record<string, BrokerRecord>;
  audit_log: AuditEntry[];
  exposure?: VaultExposureState;
  /** Optional so vaults written before Stage 2.5 still parse unchanged. */
  custom_brokers?: CustomBroker[];
}

export interface AccountRecord {
  schema_version: 5;
  email: string;
  created_at: number;
  password_salt_b64: string;
  password_wrapped_master_b64: string;
  password_wrap_iv_b64: string;
  recovery_salt_b64: string;
  recovery_wrapped_master_b64: string;
  recovery_wrap_iv_b64: string;
  recovery_key_rotated_at: number;
  iterations: number;
  /** PBKDF2 count for the password wrap. Absent on pre-migration envelopes (see passwordWrapIterations). */
  password_iterations?: number;
  /** PBKDF2 count for the recovery wrap. Absent on pre-migration envelopes (see recoveryWrapIterations). */
  recovery_iterations?: number;
}

export interface LedgerVerificationResult {
  valid: boolean;
  count: number;
  broken_at_seq: number | null;
  reason: string | null;
}

export type PreflightCode =
  | 'VAULT_LOCKED'
  | 'PROFILE_MISSING'
  | 'PROFILE_INCOMPLETE'
  | 'SPEC_INVALID';

export interface PreflightResult {
  ok: boolean;
  code?: PreflightCode;
  message?: string;
  missing_fields: string[];
  present_fields: string[];
}

export interface ServerUserPayload {
  id: string;
  email: string;
  accountEnvelope: string;
  vaultEnvelope: string;
}

export interface ServerSessionBootstrap {
  authenticated: boolean;
  csrfToken: string;
  user?: ServerUserPayload;
}

export interface SecurityEventItem {
  id: string;
  user_id: string | null;
  event_type: string;
  severity: 'info' | 'warning' | 'critical';
  ip_address: string;
  user_agent: string;
  summary: string;
  created_at: number;
}

export interface SecurityPosture {
  httpsEnforced: boolean;
  cspActive: boolean;
  csrfActive: boolean;
  corsRestricted: boolean;
  rateLimitingActive: boolean;
  parameterizedSql: boolean;
  httpOnlySessionCookies: boolean;
  envHealthy: boolean;
  blockedProbes24h: number;
}

export interface SecurityEventsResponse {
  events: SecurityEventItem[];
  posture: SecurityPosture;
}
