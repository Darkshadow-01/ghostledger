import type {
  AccountRecord,
  AuditAction,
  AuditEntry,
  BrokerRecord,
  EvidenceItem,
  RecordState,
  VaultData,
} from '../types/ghostledger';
import type { UnlockedSession } from './account-vault';
import { BROKER_SPECS } from './brokers';
import { generateUuid, importVaultKey, randomBytes, sha256Hex } from './crypto';
import { createDefaultExposureState } from './exposure';
import { CURRENT_SCHEMA_VERSION, GENESIS_HASH, computeEntryHash } from './ledger';

/** Opt-in only: with the flag unset the bundler removes this module's demo entry point. */
export const DEMO_MODE = import.meta.env?.VITE_DEMO_MODE === '1';

const DAY = 86_400_000;
const DEMO_EMAIL = 'sherry.verma@example.com';
const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3kAAAAAElFTkSuQmCC';

export const DEMO_PERSONA = {
  first_name: 'Sherry',
  last_name: 'Verma',
  email: DEMO_EMAIL,
  phone: '(206) 555-0142',
  city: 'Seattle',
  state: 'WA',
  zip_code: '98103',
} as const;

/** One-line summary for the demo banner — the identifiers the seed actually contains. */
export const DEMO_IDENTIFIERS = [
  `Name: ${DEMO_PERSONA.first_name} ${DEMO_PERSONA.last_name}`,
  `Email: ${DEMO_PERSONA.email}`,
  `Phone: ${DEMO_PERSONA.phone}`,
  `Location: ${DEMO_PERSONA.city}, ${DEMO_PERSONA.state}`,
];

interface SeedEvent {
  at: number;
  action: AuditAction;
  broker?: string;
  from?: RecordState | null;
  to?: RecordState | null;
  summary: string;
}

async function buildLedger(events: SeedEvent[]): Promise<AuditEntry[]> {
  const log: AuditEntry[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    const body = {
      seq: i + 1,
      id: generateUuid(),
      timestamp: event.at,
      action: event.action,
      broker_id: event.broker ?? null,
      from_state: event.from ?? null,
      to_state: event.to ?? null,
      summary: event.summary,
      prev_hash: prev,
    };
    const entry: AuditEntry = { ...body, entry_hash: await computeEntryHash(body) };
    log.push(entry);
    prev = entry.entry_hash;
  }
  return log;
}

function blankRecord(id: string, at: number): BrokerRecord {
  return {
    broker_id: id,
    state: 'not_scanned',
    profile_url: '',
    submitted_at: null,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: at,
    evidence: [],
  };
}

function evidence(
  brokerId: string,
  kind: EvidenceItem['kind'],
  sha256: string,
  at: number,
  note: string
): EvidenceItem {
  return {
    id: generateUuid(),
    broker_id: brokerId,
    kind,
    origin: 'self_attested_receipt',
    source: 'user_attested',
    file_name: `${brokerId}-${kind}.png`,
    mime_type: 'image/png',
    data_url: PNG_1PX,
    sha256,
    taken_at: at,
    note,
  };
}

/**
 * Sherry's seeded vault. Everything is in memory: no server call, no account row,
 * no plaintext ever leaves the browser. Timestamps sit relative to `now` so the
 * dashboard always looks live.
 */
export async function buildDemoSession(): Promise<UnlockedSession> {
  const now = Date.now();
  const createdAt = now - 21 * DAY;
  const masterKeyBytes = randomBytes(32);
  const vaultKey = await importVaultKey(masterKeyBytes);

  const [beforeDigest, afterDigest, recheckDigest, notFoundDigest] = await Promise.all([
    sha256Hex(new TextEncoder().encode('demo-before')),
    sha256Hex(new TextEncoder().encode('demo-after')),
    sha256Hex(new TextEncoder().encode('demo-recheck')),
    sha256Hex(new TextEncoder().encode('demo-not-found')),
  ]);

  const records: Record<string, BrokerRecord> = {};
  for (const spec of BROKER_SPECS) records[spec.id] = blankRecord(spec.id, createdAt);

  Object.assign(records.spokeo, {
    state: 'found',
    profile_url: 'https://www.spokeo.com/Sherry-Verma/WA/Seattle',
    last_checked_at: now - 2 * DAY,
    updated_at: now - 2 * DAY,
    recheck_due: now + 20 * DAY,
    last_probe: { at: now - 2 * DAY, record_present: true },
    evidence: [evidence('spokeo', 'scan_found', beforeDigest, now - 2 * DAY, 'Listing shows Sherry in Seattle, WA.')],
  } satisfies Partial<BrokerRecord>);

  Object.assign(records.whitepages, {
    state: 'confirmed_removed',
    profile_url: 'https://www.whitepages.com/name/Sherry-Verma/Seattle-WA',
    submitted_at: now - 17 * DAY,
    confirmed_at: now - 9 * DAY,
    last_checked_at: now - 9 * DAY,
    updated_at: now - 9 * DAY,
    recheck_due: now + 81 * DAY,
    last_probe: { at: now - 9 * DAY, record_present: false },
    evidence: [
      evidence('whitepages', 'scan_found', beforeDigest, now - 17 * DAY, 'Listing before opt-out.'),
      evidence('whitepages', 'after_submit', afterDigest, now - 9 * DAY, 'Confirmation page after removal.'),
    ],
  } satisfies Partial<BrokerRecord>);

  Object.assign(records.beenverified, {
    state: 'submitted',
    submitted_at: now - 4 * DAY,
    last_checked_at: now - 4 * DAY,
    updated_at: now - 4 * DAY,
    recheck_due: now + 26 * DAY,
    evidence: [evidence('beenverified', 'scan_found', beforeDigest, now - 4 * DAY, 'Opt-out form submitted.')],
  } satisfies Partial<BrokerRecord>);

  Object.assign(records.intelius, {
    state: 'awaiting_email',
    submitted_at: now - 3 * DAY,
    last_checked_at: now - 3 * DAY,
    updated_at: now - 3 * DAY,
    recheck_due: now + 27 * DAY,
    evidence: [evidence('intelius', 'scan_found', beforeDigest, now - 3 * DAY, 'Waiting on the confirmation email.')],
  } satisfies Partial<BrokerRecord>);

  Object.assign(records.peoplelooker, {
    state: 'reappeared',
    profile_url: 'https://www.peoplelooker.com/find/Sherry-Verma/Seattle-WA',
    submitted_at: now - 40 * DAY,
    last_checked_at: now - 1 * DAY,
    updated_at: now - 1 * DAY,
    recheck_due: now + 7 * DAY,
    last_probe: { at: now - 1 * DAY, record_present: true },
    evidence: [evidence('peoplelooker', 'recheck', recheckDigest, now - 1 * DAY, 'Listing reappeared after removal.')],
  } satisfies Partial<BrokerRecord>);

  Object.assign(records.peoplefinders, {
    state: 'not_found',
    last_checked_at: now - 6 * DAY,
    updated_at: now - 6 * DAY,
    recheck_due: now + 84 * DAY,
    last_probe: { at: now - 6 * DAY, record_present: false },
    evidence: [evidence('peoplefinders', 'scan_not_found', notFoundDigest, now - 6 * DAY, 'No listing found.')],
  } satisfies Partial<BrokerRecord>);

  Object.assign(records.mylife, {
    state: 'found',
    last_checked_at: now - 35 * DAY,
    updated_at: now - 35 * DAY,
    recheck_due: now - 5 * DAY,
    last_probe: { at: now - 35 * DAY, record_present: true },
    evidence: [evidence('mylife', 'scan_found', beforeDigest, now - 35 * DAY, 'Stale listing still online.')],
  } satisfies Partial<BrokerRecord>);

  const exposure = createDefaultExposureState();
  exposure.findings = [
    {
      id: generateUuid(),
      name: 'LinkedIn',
      title: 'LinkedIn',
      domain: 'linkedin.com',
      breach_date: '2021-06-22',
      pwn_count: 700_000_000,
      data_classes: ['Email addresses', 'Passwords', 'Phone numbers'],
      description: 'Scraped public profiles sold on a hacking forum.',
      is_verified: true,
      source: 'hibp_api',
    },
    {
      id: generateUuid(),
      name: 'Dropbox',
      title: 'Dropbox',
      domain: 'dropbox.com',
      breach_date: '2012-07-01',
      pwn_count: 68_648_009,
      data_classes: ['Email addresses', 'Passwords'],
      description: 'Credentials from a 2012 breach resurfaced in 2016.',
      is_verified: true,
      source: 'hibp_api',
    },
  ];
  exposure.last_checked_at = now - 2 * DAY;

  const vault: VaultData = {
    schema_version: CURRENT_SCHEMA_VERSION,
    created_at: createdAt,
    profile: {
      first_name: DEMO_PERSONA.first_name,
      last_name: DEMO_PERSONA.last_name,
      email: DEMO_PERSONA.email,
      phone: DEMO_PERSONA.phone,
      city: DEMO_PERSONA.city,
      state: DEMO_PERSONA.state,
      street_address: '4821 Fremont Ave N',
      zip_code: DEMO_PERSONA.zip_code,
      birth_year: '1988',
      aliases: ['Sherry V.', 'S. Verma'],
      alt_emails: [],
      alt_phones: [],
      broker_profile_urls: {},
      updated_at: createdAt + DAY,
    },
    records,
    audit_log: await buildLedger([
      {
        at: createdAt,
        action: 'vault_created',
        summary: 'Initialized AES-GCM-256 encrypted vault and hash-chained ledger',
      },
      { at: createdAt + DAY, action: 'save_profile', summary: 'Saved profile for Sherry Verma' },
      {
        at: now - 17 * DAY,
        action: 'state_transition',
        broker: 'whitepages',
        from: 'found',
        to: 'submitted',
        summary: 'Submitted opt-out to Whitepages',
      },
      {
        at: now - 9 * DAY,
        action: 'state_transition',
        broker: 'whitepages',
        from: 'submitted',
        to: 'confirmed_removed',
        summary: 'Confirmed removal from Whitepages',
      },
      {
        at: now - 4 * DAY,
        action: 'state_transition',
        broker: 'beenverified',
        from: 'found',
        to: 'submitted',
        summary: 'Submitted opt-out to BeenVerified',
      },
      {
        at: now - 1 * DAY,
        action: 'recheck',
        broker: 'peoplelooker',
        from: 'confirmed_removed',
        to: 'reappeared',
        summary: 'Listing reappeared at PeopleLooker',
      },
    ]),
    exposure,
  };

  const account: AccountRecord = {
    schema_version: 5,
    email: DEMO_EMAIL,
    created_at: createdAt,
    password_salt_b64: '',
    password_wrapped_master_b64: '',
    password_wrap_iv_b64: '',
    recovery_salt_b64: '',
    recovery_wrapped_master_b64: '',
    recovery_wrap_iv_b64: '',
    recovery_key_rotated_at: createdAt,
    iterations: 0,
  };

  return { email: DEMO_EMAIL, vaultKey, masterKeyBytes, vault, account };
}
