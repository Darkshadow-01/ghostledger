/**
 * Stage 2.5 Wave B — user-defined custom brokers.
 *
 * These tests are written failing-first: they exercise the public surface of
 * `custom-brokers.ts` plus the vault/state-machine/export seams a custom
 * broker has to ride. Everything here is spec-agnostic by design — a custom
 * broker must take exactly the same evidence gate as a catalog broker.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type {
  BrokerRecord,
  BrokerSpec,
  CustomBroker,
  EvidenceItem,
  UserProfile,
  VaultData,
} from '../types/ghostledger';
import {
  customToSpec,
  listCustomSpecs,
  listEffectiveSpecs,
  nextCustomBrokerId,
  resolveSpec,
  sanitizeCustomBrokerUrl,
  validateCustomBrokerInput,
} from './custom-brokers';
import { BROKER_SPECS, getBrokerSpec } from './brokers';
import {
  addCustomBroker,
  deleteCustomBroker,
  updateCustomBroker,
  verifyLedgerChain,
  type UnlockedSession,
} from './account-vault';
import { encryptVaultJson, decryptVaultJson, importVaultKey, randomBytes } from './crypto';
import {
  MissingConfirmationEvidenceError,
  assertValidTransition,
  validateConfirmationEvidence,
} from './state-machine';
import { generateLegalNotice } from './notices';
import { buildBrokerDossierPdf } from './pdf';
import { setCsrfToken } from './api-client';

const realFetch = globalThis.fetch;

// Every vault mutation persists through the same encrypted envelope + server
// sync, so the network leg is stubbed here — and bodies are captured so a test
// can assert what actually crosses the wire (e.g. nextRecheckAt).
let syncBodies: Array<Record<string, unknown>>;

beforeEach(() => {
  setCsrfToken('test-csrf-token');
  syncBodies = [];
  globalThis.fetch = (async (_input: unknown, init: RequestInit = {}) => {
    if (init.body) {
      syncBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    }
    return new Response(JSON.stringify({ ok: true, csrfToken: 'test-csrf-token' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const T0 = 1_700_000_000_000;

const profile: UserProfile = {
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.test',
  phone: '',
  city: 'London',
  state: 'LDN',
  street_address: '',
  zip_code: '',
  birth_year: '',
  broker_profile_urls: {},
  updated_at: T0,
};

const custom: CustomBroker = {
  id: 'custom-acme-removal',
  name: 'Acme Removal',
  domain: 'acme.example',
  opt_out_url: 'https://acme.example/opt-out',
  jurisdiction: 'gdpr',
  recheck_days: 45,
  created_at: T0,
};

function recordFor(brokerId: string, overrides: Partial<BrokerRecord> = {}): BrokerRecord {
  return {
    broker_id: brokerId,
    state: 'not_scanned',
    profile_url: '',
    submitted_at: null,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: T0,
    evidence: [],
    ...overrides,
  };
}

async function makeSession(): Promise<UnlockedSession> {
  const masterKeyBytes = randomBytes(32);
  return {
    email: 'ada@example.test',
    vaultKey: await importVaultKey(masterKeyBytes),
    masterKeyBytes,
    account: {
      schema_version: 5,
      email: 'ada@example.test',
      created_at: T0,
      password_salt_b64: 'c2FsdA==',
      password_wrapped_master_b64: 'd3JhcA==',
      password_wrap_iv_b64: 'aXY=',
      recovery_salt_b64: 'c2FsdA==',
      recovery_wrapped_master_b64: 'd3JhcA==',
      recovery_wrap_iv_b64: 'aXY=',
      recovery_key_rotated_at: T0,
      iterations: 600_000,
    },
    vault: {
      schema_version: 5,
      created_at: T0,
      profile: null,
      records: {},
      audit_log: [],
    },
  };
}

describe('sanitizeCustomBrokerUrl: https-only, no internal targets', () => {
  const rejected: Array<[string, string]> = [
    ['empty', ''],
    ['whitespace', '   '],
    ['javascript', 'javascript:alert(1)'],
    ['file', 'file:///etc/passwd'],
    ['data', 'data:text/html,x'],
    ['http', 'http://plain.example/'],
    ['ftp', 'ftp://plain.example/'],
    ['loopback v4', 'https://127.0.0.1/x'],
    ['loopback v6', 'https://[::1]/'],
    ['metadata ip', 'https://169.254.169.254/latest/meta-data'],
    ['private 10/8', 'https://10.0.0.1/'],
    ['private 192.168', 'https://192.168.1.1/'],
    ['cgnat', 'https://100.64.0.1/'],
    ['localhost', 'https://localhost/'],
    ['sub.localhost', 'https://box.localhost/'],
    ['mDNS .local', 'https://box.local/'],
    ['internal .internal', 'https://vault.internal/'],
    ['decimal ip', 'https://2130706433/'],
    ['userinfo', 'https://user:pw@evil.test/'],
    ['no tld', 'https://intranet/'],
    ['oversized', `https://example.test/${'a'.repeat(2100)}`],
  ];

  for (const [label, raw] of rejected) {
    it(`rejects ${label}: ${raw.slice(0, 48)}`, () => {
      assert.equal(sanitizeCustomBrokerUrl(raw), null, `${label} must be rejected`);
    });
  }

  const accepted: Array<[string, string, string]> = [
    ['plain opt-out page', 'https://example.com/opt-out', 'https://example.com/opt-out'],
    ['mixed case host', 'https://SUB.Example.org/path?q=1', 'https://sub.example.org/path?q=1'],
    ['trimmed input', '  https://acme.example/removal  ', 'https://acme.example/removal'],
    ['bare host', 'https://acme.example', 'https://acme.example/'],
  ];

  for (const [label, raw, expected] of accepted) {
    it(`accepts ${label}`, () => {
      assert.equal(sanitizeCustomBrokerUrl(raw), expected, `${label} must normalize`);
    });
  }
});

describe('validateCustomBrokerInput', () => {
  it('normalizes a valid request and derives the domain from the URL', () => {
    const out = validateCustomBrokerInput({
      name: '  Acme Removal  ',
      opt_out_url: 'https://ACME.example/opt-out',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });
    assert.deepEqual(out, {
      name: 'Acme Removal',
      opt_out_url: 'https://acme.example/opt-out',
      domain: 'acme.example',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });
  });

  it('rejects out-of-range input', () => {
    const base = { name: 'Acme', opt_out_url: 'https://acme.example/x', jurisdiction: 'ccpa' as const, recheck_days: 90 };
    assert.throws(() => validateCustomBrokerInput({ ...base, name: '' }), /name/i);
    assert.throws(() => validateCustomBrokerInput({ ...base, name: 'x'.repeat(81) }), /name/i);
    assert.throws(() => validateCustomBrokerInput({ ...base, opt_out_url: 'http://acme.example/' }), /https/i);
    assert.throws(
      () => validateCustomBrokerInput({ ...base, jurisdiction: 'lgpd' as never }),
      /jurisdiction/i
    );
    assert.throws(() => validateCustomBrokerInput({ ...base, recheck_days: 0 }), /recheck/i);
    assert.throws(() => validateCustomBrokerInput({ ...base, recheck_days: 366 }), /recheck/i);
    assert.throws(() => validateCustomBrokerInput({ ...base, recheck_days: 45.5 }), /recheck/i);
  });
});

describe('customToSpec', () => {
  it('derives an honest spec view from the stored custom broker', () => {
    const spec = customToSpec(custom);
    assert.equal(spec.id, 'custom-acme-removal');
    assert.equal(spec.name, 'Acme Removal');
    assert.equal(spec.spec_status, 'custom');
    assert.equal(spec.category, 'people_search');
    assert.equal(spec.flow_type, 'web_form');
    assert.equal(spec.opt_out_url, 'https://acme.example/opt-out');
    assert.equal(spec.url_base, 'https://acme.example');
    assert.equal(spec.search_url, 'https://acme.example');
    assert.equal(spec.recheck_days, 45);
    assert.equal(spec.requires_captcha, false);
    assert.equal(spec.requires_email_verification, false);
    assert.deepEqual(spec.required_fields, []);
    assert.equal(spec.region, 'Global');
    assert.equal(spec.jurisdiction, 'gdpr');
    assert.equal(spec.opt_out_url.startsWith('https://'), true);
    assert.equal(getBrokerSpec(spec.id), undefined, 'custom ids never collide with the catalog');
  });

  it('maps the jurisdiction onto the displayed region', () => {
    assert.equal(customToSpec({ ...custom, jurisdiction: 'ccpa' }).region, 'US');
    assert.equal(customToSpec({ ...custom, jurisdiction: 'pdpa' }).region, 'Global');
  });
});

describe('vault storage: round-trip, legacy compatibility, ledger chain', () => {
  it('addCustomBroker appends the definition, its record and a hash-chained audit entry', async () => {
    const session = await makeSession();
    const next = await addCustomBroker(session, {
      name: '  Acme Removal ',
      opt_out_url: 'https://acme.example/opt-out',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });

    assert.equal(next.vault.custom_brokers?.length, 1);
    const stored = next.vault.custom_brokers![0];
    assert.equal(stored.id, 'custom-acme-removal');
    assert.equal(stored.name, 'Acme Removal', 'name must be trimmed');
    assert.equal(stored.domain, 'acme.example');

    const record = next.vault.records[stored.id];
    assert.ok(record, 'a record must be seeded for the custom broker');
    assert.equal(record.state, 'not_scanned');
    assert.deepEqual(record.evidence, []);

    const entry = next.vault.audit_log[next.vault.audit_log.length - 1];
    assert.equal(entry.action, 'custom_broker_added');
    assert.equal(entry.broker_id, stored.id);
    assert.equal(entry.summary, 'Acme Removal', 'audit summary carries the name only — no PII');
    assert.equal(entry.summary.includes('@'), false, 'no email may leak into the ledger');

    const chain = await verifyLedgerChain(next.vault.audit_log);
    assert.equal(chain.valid, true, `chain must verify: ${chain.reason ?? ''}`);
  });

  it('rejects a duplicate id and an invalid URL without mutating the session', async () => {
    const session = await makeSession();
    const first = await addCustomBroker(session, {
      name: 'Acme Removal',
      opt_out_url: 'https://acme.example/opt-out',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });
    await assert.rejects(
      () =>
        addCustomBroker(first, {
          name: 'Acme Removal',
          opt_out_url: 'https://acme.example/opt-out',
          jurisdiction: 'gdpr',
          recheck_days: 45,
        }),
      /already exists/i
    );
    await assert.rejects(
      () =>
        addCustomBroker(first, {
          name: 'Evil',
          opt_out_url: 'https://169.254.169.254/latest/meta-data',
          jurisdiction: 'ccpa',
          recheck_days: 30,
        }),
      /https/i
    );
    assert.equal(first.vault.custom_brokers?.length, 1, 'failed adds must not mutate the vault');
    assert.equal(first.vault.records['custom-evil'], undefined);
  });

  it('a vault written before this feature still reads (absent key == empty list)', () => {
    const legacy: VaultData = {
      schema_version: 5,
      created_at: T0,
      profile: null,
      records: {},
      audit_log: [],
    };
    assert.deepEqual(listCustomSpecs(legacy), []);
    assert.deepEqual(listEffectiveSpecs(legacy), BROKER_SPECS);
    assert.equal(resolveSpec(legacy, 'spokeo')?.id, 'spokeo');
    assert.equal(resolveSpec(legacy, 'custom-acme-removal'), undefined);
    assert.equal(legacy.schema_version, 5, 'no schema bump: the field is optional');
  });

  it('survives the encrypt -> decrypt envelope path unchanged', async () => {
    const session = await makeSession();
    const next = await addCustomBroker(session, {
      name: 'Acme Removal',
      opt_out_url: 'https://acme.example/opt-out',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });
    const { ivB64, ciphertextB64 } = await encryptVaultJson(next.vaultKey, next.vault);
    const back = await decryptVaultJson<VaultData>(next.vaultKey, ivB64, ciphertextB64);
    assert.deepEqual(back.custom_brokers, next.vault.custom_brokers);
    assert.ok(back.records[next.vault.custom_brokers![0].id], 'record survives the envelope');
  });
});

describe('custom brokers ride the exact same state machine gate', () => {
  const spec = customToSpec(custom);

  it('resolves through resolveSpec and listEffectiveSpecs', async () => {
    const session = await makeSession();
    const next = await addCustomBroker(session, {
      name: 'Acme Removal',
      opt_out_url: 'https://acme.example/opt-out',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });
    const resolved = resolveSpec(next.vault, spec.id);
    assert.equal(resolved?.id, spec.id);
    assert.equal(resolved?.spec_status, 'custom');
    const effective = listEffectiveSpecs(next.vault);
    assert.equal(effective.length, BROKER_SPECS.length + 1);
    assert.equal(effective[effective.length - 1].id, spec.id);
    // catalog ids still resolve to the catalog, never to a custom entry
    assert.equal(resolveSpec(next.vault, 'spokeo')?.name, 'Spokeo');
  });

  it('allows the ordinary scan / submit transitions', () => {
    const found = recordFor(spec.id, { state: 'found', profile_url: 'https://acme.example/p/1' });
    assertValidTransition(recordFor(spec.id), 'found');
    assertValidTransition(found, 'submitted');
    assertValidTransition(found, 'awaiting_email');
  });

  it('blocks confirmed_removed without a post-submission SHA-256 capture', () => {
    const submitted = recordFor(spec.id, { state: 'submitted', submitted_at: T0 });
    assert.throws(
      () => assertValidTransition(submitted, 'confirmed_removed'),
      (err: unknown) => err instanceof MissingConfirmationEvidenceError,
      'the catalog evidence gate must apply verbatim to custom brokers'
    );
    assert.equal(validateConfirmationEvidence(submitted, submitted.evidence), null);
  });

  it('accepts confirmed_removed once a valid after_submit item exists', () => {
    const item: EvidenceItem = {
      id: '11111111-2222-3333-4444-555555555555',
      broker_id: spec.id,
      kind: 'after_submit',
      origin: 'self_attested_receipt',
      file_name: 'receipt.png',
      mime_type: 'image/png',
      data_url: 'data:image/png;base64,iVBORw0KGgo=',
      sha256: 'a'.repeat(64),
      taken_at: T0 + 1000,
      note: 'post-submit capture',
    };
    const submitted = recordFor(spec.id, { state: 'submitted', submitted_at: T0, evidence: [item] });
    assert.equal(validateConfirmationEvidence(submitted, submitted.evidence)?.id, item.id);
    assertValidTransition(submitted, 'confirmed_removed');
  });
});

describe('dossier exports carry the custom broker', () => {
  const spec = customToSpec(custom);
  const record = recordFor(spec.id, {
    state: 'submitted',
    profile_url: 'https://acme.example/p/ada',
    submitted_at: T0,
  });

  it('generates a notice in the stored jurisdiction naming the custom broker', () => {
    const notice = generateLegalNotice({
      jurisdiction: spec.jurisdiction!,
      spec,
      record,
      profile,
    });
    assert.equal(notice.jurisdiction, 'gdpr');
    assert.equal(notice.statutory_deadline_days, 30);
    assert.equal(notice.subject.includes('Acme Removal'), true, notice.subject);
    assert.equal(notice.body.includes('Acme Removal'), true, 'notice body must name the broker');
    assert.equal(notice.body.includes('https://acme.example'), true, 'and its endpoint');
  });

  it('renders a dossier PDF carrying the custom name and opt-out endpoint', () => {
    const pdf = buildBrokerDossierPdf({
      spec,
      record,
      profile,
      auditEntries: [],
      ledgerStatus: { valid: true, count: 1, broken_at_seq: null, reason: null },
      jurisdiction: 'gdpr',
    });
    const text = Buffer.from(pdf).toString('latin1');
    assert.equal(text.startsWith('%PDF-1.4'), true);
    assert.equal(text.includes('Acme Removal'), true, 'dossier must name the custom broker');
    assert.equal(text.includes('https://acme.example/opt-out'), true, 'and its endpoint');
  });
});

describe('id generation', () => {
  it('slugs the name and suffixes collisions', async () => {
    const session = await makeSession();
    const first = await addCustomBroker(session, {
      name: 'Acme Removal',
      opt_out_url: 'https://acme.example/opt-out',
      jurisdiction: 'gdpr',
      recheck_days: 45,
    });
    assert.equal(nextCustomBrokerId(first.vault, 'Acme Removal'), 'custom-acme-removal-2');
    assert.equal(nextCustomBrokerId(first.vault, '!! Totally Different !!'), 'custom-totally-different');
    assert.equal(nextCustomBrokerId(session.vault, 'Acme Removal'), 'custom-acme-removal');
    // never collides with a catalog id
    assert.equal(getBrokerSpec(nextCustomBrokerId(session.vault, 'Spokeo')), undefined);
  });
});

describe('custom specs never widen the extension surface', () => {
  it('resolveSpec prefers the catalog so a custom id cannot shadow a real broker', async () => {
    const session = await makeSession();
    // hostile custom entries: one trying to impersonate a catalog id, plus a real one
    const shadowed: VaultData = {
      ...session.vault,
      custom_brokers: [
        { ...custom, id: 'spokeo', domain: 'evil.example', opt_out_url: 'https://evil.example/opt-out' },
        custom,
      ],
    };
    assert.equal(resolveSpec(shadowed, 'spokeo')?.name, 'Spokeo', 'catalog wins over custom');
    assert.equal(
      resolveSpec(shadowed, 'spokeo')?.opt_out_url,
      'https://www.spokeo.com/optout',
      'a custom entry must never displace the catalog endpoint'
    );
    const spec = resolveSpec(shadowed, custom.id) as BrokerSpec;
    assert.equal(spec.opt_out_url, 'https://acme.example/opt-out');
    const ids = listEffectiveSpecs(shadowed).map((s) => s.id);
    assert.equal(
      ids.filter((id) => id === 'spokeo').length,
      1,
      'a colliding custom id must never duplicate a catalog row'
    );
  });
});

/** A session whose custom broker already carries submitted state + evidence. */
async function makeSessionWithSubmittedCustom(): Promise<{
  session: UnlockedSession;
  id: string;
  evidenceId: string;
}> {
  const base = await makeSession();
  const withRecord: UnlockedSession = {
    ...base,
    vault: {
      ...base.vault,
      custom_brokers: [custom],
      records: {
        ...base.vault.records,
        [custom.id]: recordFor(custom.id, {
          state: 'submitted',
          profile_url: 'https://acme.example/p/ada',
          submitted_at: T0,
          evidence: [
            {
              id: '11111111-2222-3333-4444-555555555555',
              broker_id: custom.id,
              kind: 'after_submit',
              origin: 'self_attested_receipt',
              file_name: 'receipt.png',
              mime_type: 'image/png',
              data_url: 'data:image/png;base64,iVBORw0KGgo=',
              sha256: 'a'.repeat(64),
              taken_at: T0 + 1000,
              note: 'post-submit capture',
            },
          ],
        }),
      },
    },
  };
  return { session: withRecord, id: custom.id, evidenceId: '11111111-2222-3333-4444-555555555555' };
}

describe('updateCustomBroker', () => {
  it('applies the patch, keeps the id, preserves record state + evidence, chains a name-only audit entry', async () => {
    const { session, id, evidenceId } = await makeSessionWithSubmittedCustom();
    const updated = await updateCustomBroker(session, {
      id,
      name: '  Acme Removal LLC  ',
      opt_out_url: 'https://removal.acme.example/opt-out',
      jurisdiction: 'ccpa',
      recheck_days: 30,
    });

    const stored = updated.vault.custom_brokers![0];
    assert.equal(stored.id, id, 'id must stay stable so records and audit refs survive');
    assert.equal(stored.name, 'Acme Removal LLC', 'name must be trimmed');
    assert.equal(stored.opt_out_url, 'https://removal.acme.example/opt-out');
    assert.equal(stored.domain, 'removal.acme.example', 'domain must be recomputed from the URL');
    assert.equal(stored.jurisdiction, 'ccpa');
    assert.equal(stored.recheck_days, 30);

    const rec = updated.vault.records[id];
    assert.equal(rec.state, 'submitted', 'record state must survive an edit');
    assert.equal(rec.submitted_at, T0, 'submission timestamp must survive an edit');
    assert.equal(rec.evidence.length, 1, 'evidence must survive an edit');
    assert.equal(rec.evidence[0].id, evidenceId);

    const entry = updated.vault.audit_log[updated.vault.audit_log.length - 1];
    assert.equal(entry.action, 'custom_broker_updated');
    assert.equal(entry.broker_id, id);
    assert.equal(entry.summary, 'Acme Removal LLC', 'summary carries the name only');
    assert.equal(entry.summary.includes('@'), false, 'no email may leak into the ledger');

    const chain = await verifyLedgerChain(updated.vault.audit_log);
    assert.equal(chain.valid, true, `chain must verify: ${chain.reason ?? ''}`);
  });

  it('accepts a partial patch (only the fields provided change)', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    const updated = await updateCustomBroker(session, { id, recheck_days: 7 });
    const stored = updated.vault.custom_brokers![0];
    assert.equal(stored.recheck_days, 7);
    assert.equal(stored.name, 'Acme Removal', 'unspecified fields keep their values');
    assert.equal(stored.opt_out_url, 'https://acme.example/opt-out');
    assert.equal(stored.jurisdiction, 'gdpr');
  });

  it('rejects catalog ids, unknown ids, duplicate domains and invalid URLs without mutating', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    const other: CustomBroker = {
      ...custom,
      id: 'custom-other',
      name: 'Other Broker',
      domain: 'other.example',
      opt_out_url: 'https://other.example/opt-out',
    };
    const two: UnlockedSession = {
      ...session,
      vault: { ...session.vault, custom_brokers: [session.vault.custom_brokers![0], other] },
    };

    await assert.rejects(
      () => updateCustomBroker(two, { id: 'spokeo', name: 'Hijack' }),
      /built-in/i,
      'catalog brokers must never be editable through this path'
    );
    await assert.rejects(
      () => updateCustomBroker(two, { id: 'custom-missing', name: 'Ghost' }),
      /unknown/i
    );
    await assert.rejects(
      () => updateCustomBroker(two, { id, opt_out_url: 'https://other.example/x' }),
      /already exists/i,
      'two custom brokers may not share a domain'
    );
    await assert.rejects(
      () => updateCustomBroker(two, { id, opt_out_url: 'http://insecure.example/' }),
      /https/i
    );
    await assert.rejects(
      () => updateCustomBroker(two, { id, recheck_days: 0 }),
      /recheck/i
    );

    assert.deepEqual(
      two.vault.custom_brokers,
      [session.vault.custom_brokers![0], other],
      'failed updates must not mutate the vault'
    );
    assert.equal(two.vault.audit_log.length, session.vault.audit_log.length, 'failed updates must not append audit entries');
  });
});

describe('deleteCustomBroker', () => {
  it('removes the definition and its record, leaves other customs, chains a name-only entry', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    const other: CustomBroker = {
      ...custom,
      id: 'custom-other',
      name: 'Other Broker',
      domain: 'other.example',
      opt_out_url: 'https://other.example/opt-out',
    };
    const two: UnlockedSession = {
      ...session,
      vault: {
        ...session.vault,
        custom_brokers: [session.vault.custom_brokers![0], other],
        records: {
          ...session.vault.records,
          'custom-other': {
            broker_id: 'custom-other',
            state: 'not_scanned',
            profile_url: '',
            submitted_at: null,
            confirmed_at: null,
            recheck_due: null,
            last_checked_at: null,
            updated_at: T0,
            evidence: [],
          },
        },
      },
    };

    const deleted = await deleteCustomBroker(two, {
      id,
      confirmationText: 'Acme Removal',
    });

    assert.equal(deleted.vault.custom_brokers?.length, 1, 'only the named broker is removed');
    assert.equal(deleted.vault.custom_brokers![0].id, 'custom-other', 'other customs survive');
    assert.equal(deleted.vault.records[id], undefined, 'the record (and its evidence) is removed');
    assert.ok(deleted.vault.records['custom-other'], 'other records survive');

    const entry = deleted.vault.audit_log[deleted.vault.audit_log.length - 1];
    assert.equal(entry.action, 'custom_broker_deleted');
    assert.equal(entry.broker_id, id);
    assert.equal(entry.summary, 'Acme Removal', 'summary carries the name only');
    assert.equal(entry.summary.includes('@'), false, 'no email may leak into the ledger');

    const chain = await verifyLedgerChain(deleted.vault.audit_log);
    assert.equal(chain.valid, true, `chain must verify: ${chain.reason ?? ''}`);
  });

  it('requires the exact broker name as confirmation and rejects catalog ids without mutating', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();

    await assert.rejects(
      () => deleteCustomBroker(session, { id, confirmationText: 'DELETE' }),
      /exactly/i,
      'the user must type the broker name, not a generic word'
    );
    await assert.rejects(
      () => deleteCustomBroker(session, { id: 'spokeo', confirmationText: 'Spokeo' }),
      /built-in/i,
      'catalog brokers must never be deletable through this path'
    );
    await assert.rejects(
      () => deleteCustomBroker(session, { id: 'custom-missing', confirmationText: 'Ghost' }),
      /unknown/i
    );

    assert.deepEqual(session.vault.custom_brokers, [custom], 'failed deletes must not mutate the vault');
    assert.ok(session.vault.records[id], 'failed deletes must keep the record');
    assert.equal(session.vault.audit_log.length, 0, 'failed deletes must not append audit entries');
  });

  it('is case-sensitive on the confirmation (exact-name friction, like the wipe gate)', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    await assert.rejects(
      () => deleteCustomBroker(session, { id, confirmationText: 'acme removal' }),
      /exactly/i
    );
  });
});

describe('update + delete survive the encrypt -> decrypt envelope path', () => {
  it('round-trips an edited custom broker with its record', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    const updated = await updateCustomBroker(session, { id, name: 'Acme Removal LLC' });
    const { ivB64, ciphertextB64 } = await encryptVaultJson(updated.vaultKey, updated.vault);
    const back = await decryptVaultJson<VaultData>(updated.vaultKey, ivB64, ciphertextB64);
    assert.equal(back.custom_brokers![0].name, 'Acme Removal LLC');
    assert.ok(back.records[id], 'record survives the envelope');
    assert.equal(back.records[id].evidence.length, 1, 'evidence survives the envelope');
  });

  it('round-trips a deletion (no dangling definition or record)', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    const deleted = await deleteCustomBroker(session, {
      id,
      confirmationText: 'Acme Removal',
    });
    const { ivB64, ciphertextB64 } = await encryptVaultJson(deleted.vaultKey, deleted.vault);
    const back = await decryptVaultJson<VaultData>(deleted.vaultKey, ivB64, ciphertextB64);
    assert.deepEqual(back.custom_brokers, []);
    assert.equal(back.records[id], undefined);
  });
});

describe('vault sync carries the zero-PII recheck timestamp', () => {
  it('every sync body includes nextRecheckAt (integer epoch or null)', async () => {
    const { session, id } = await makeSessionWithSubmittedCustom();
    syncBodies = [];
    await updateCustomBroker(session, { id, recheck_days: 7 });
    assert.ok(syncBodies.length > 0, 'update must persist through PUT /api/vault');
    const body = syncBodies[syncBodies.length - 1];
    assert.ok('nextRecheckAt' in body, 'sync body must carry nextRecheckAt');
    const value = body.nextRecheckAt;
    assert.ok(value === null || Number.isSafeInteger(value), `nextRecheckAt must be null or an integer, got ${String(value)}`);

    // An eligible record with a recheck due pushes a real timestamp.
    const due: UnlockedSession = {
      ...session,
      vault: {
        ...session.vault,
        records: {
          ...session.vault.records,
          [id]: { ...session.vault.records[id], recheck_due: T0 + 3_600_000 },
        },
      },
    };
    syncBodies = [];
    await updateCustomBroker(due, { id, recheck_days: 7 });
    const body2 = syncBodies[syncBodies.length - 1];
    assert.equal(body2.nextRecheckAt, T0 + 3_600_000, 'the earliest due time must cross the wire');
  });
});
