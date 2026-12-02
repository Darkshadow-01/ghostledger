/**
 * Evidence blob boundary: the vault keeps inline data_urls, the wire copy keeps references.
 * These tests exercise the transform itself — account-vault calls it on every serialize and
 * deserialize, so a round-trip here is a round-trip of the sync path.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { BrokerRecord, EvidenceItem, VaultData } from '../types/ghostledger';
import { dataUrlSha256Hex, importVaultKey, randomBytes } from './crypto';
import { hydrateEvidenceBlobs, stripEvidenceBlobs } from './evidence-blobs';
import { setCsrfToken } from './api-client';

const T0 = 1_700_000_000_000;
const DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

const realFetch = globalThis.fetch;
let stored: Map<string, { ivB64: string; ciphertextB64: string }>;
let uploads: string[];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  setCsrfToken('test-csrf-token');
  stored = new Map();
  uploads = [];
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    const sha = String(input).split('/').pop()!;
    if (init.method === 'PUT') {
      uploads.push(sha);
      stored.set(sha, JSON.parse(String(init.body)) as { ivB64: string; ciphertextB64: string });
      return json({ ok: true });
    }
    const blob = stored.get(sha);
    return blob ? json(blob) : json({ error: 'Blob not found.' }, 404);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function fixture(): Promise<{ vaultKey: CryptoKey; vault: VaultData }> {
  const record: BrokerRecord = {
    broker_id: 'broker-alpha',
    state: 'submitted',
    profile_url: '',
    submitted_at: T0,
    confirmed_at: null,
    recheck_due: null,
    last_checked_at: null,
    updated_at: T0,
    evidence: [
      {
        id: 'ev-1',
        broker_id: 'broker-alpha',
        kind: 'after_submit',
        origin: 'uploaded_screenshot',
        file_name: 'shot.png',
        mime_type: 'image/png',
        data_url: DATA_URL,
        sha256: await dataUrlSha256Hex(DATA_URL),
        taken_at: T0,
        note: '',
      } satisfies EvidenceItem,
    ],
  };
  return {
    vaultKey: await importVaultKey(randomBytes(32)),
    vault: {
      schema_version: 6,
      created_at: T0,
      profile: null,
      records: { 'broker-alpha': record },
      audit_log: [],
    },
  };
}

describe('stripEvidenceBlobs / hydrateEvidenceBlobs', () => {
  it('moves bytes out of the envelope and re-attaches them unchanged', async () => {
    const { vaultKey, vault } = await fixture();
    const sha = vault.records['broker-alpha'].evidence[0].sha256;

    const wire = await stripEvidenceBlobs(vaultKey, vault);
    assert.equal(wire.records['broker-alpha'].evidence[0].data_url, '', 'wire copy keeps a reference');
    assert.equal(uploads.length, 1, 'the blob is uploaded exactly once');
    assert.equal(uploads[0], sha, 'the blob id is the plaintext SHA-256');
    assert.equal(vault.records['broker-alpha'].evidence[0].data_url, DATA_URL, 'caller vault untouched');

    const hydrated = await hydrateEvidenceBlobs(vaultKey, wire);
    assert.equal(hydrated.records['broker-alpha'].evidence[0].data_url, DATA_URL);
  });

  it('does not re-upload a blob the same vault key already synced', async () => {
    const { vaultKey, vault } = await fixture();
    await stripEvidenceBlobs(vaultKey, vault);
    await stripEvidenceBlobs(vaultKey, vault);
    assert.equal(uploads.length, 1);
  });

  it('leaves a reference alone when the blob is missing', async () => {
    const { vaultKey, vault } = await fixture();
    const wire = await stripEvidenceBlobs(vaultKey, vault);
    stored.clear();
    const hydrated = await hydrateEvidenceBlobs(vaultKey, wire);
    assert.equal(hydrated.records['broker-alpha'].evidence[0].data_url, '');
  });

  it('rejects a blob whose bytes no longer match the content address', async () => {
    const { vaultKey, vault } = await fixture();
    const wire = await stripEvidenceBlobs(vaultKey, vault);
    const sha = vault.records['broker-alpha'].evidence[0].sha256;
    const blob = stored.get(sha)!;
    stored.set(sha, { ...blob, ciphertextB64: `A${blob.ciphertextB64.slice(1)}` });

    const hydrated = await hydrateEvidenceBlobs(vaultKey, wire);
    assert.equal(
      hydrated.records['broker-alpha'].evidence[0].data_url,
      '',
      'tampered ciphertext must not surface as evidence'
    );
  });

  it('keeps an inline artifact inline and never uploads it', async () => {
    const { vaultKey, vault } = await fixture();
    const hydrated = await hydrateEvidenceBlobs(vaultKey, vault);
    assert.equal(hydrated.records['broker-alpha'].evidence[0].data_url, DATA_URL);
    assert.equal(uploads.length, 0);
  });
});
