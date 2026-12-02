import type { EvidenceItem, VaultData } from '../types/ghostledger';
import { getEvidenceBlobFromServer, putEvidenceBlobOnServer } from './api-client';
import { dataUrlSha256Hex, decryptVaultJson, encryptVaultJson } from './crypto';

/**
 * Evidence blobs at the sync boundary.
 *
 * The vault envelope is capped at 6 MB server-side, and screenshots are the only thing in
 * it that grows without bound. So the wire copy of the vault carries references
 * (`data_url: ''` plus the SHA-256 that was already there) and the bytes travel as
 * separately encrypted, content-addressed blobs. The in-memory vault always keeps inline
 * `data_url`s, so the gallery, ZIP export and PDF dossier are unchanged.
 *
 * A v5 envelope that still has inline data needs no migration: the first write strips it.
 */
const MAX_BLOB_CIPHERTEXT_CHARS = 6_000_000;

/**
 * Per-vault-key record of blobs the server already has. WeakMap, not a plain Set: the
 * same screenshot in two accounts must still upload for the second account, and the entry
 * disappears with the vault key.
 */
const uploadedBlobs = new WeakMap<CryptoKey, Set<string>>();

function seen(vaultKey: CryptoKey): Set<string> {
  let set = uploadedBlobs.get(vaultKey);
  if (!set) {
    set = new Set<string>();
    uploadedBlobs.set(vaultKey, set);
  }
  return set;
}

async function stripOne(vaultKey: CryptoKey, ev: EvidenceItem): Promise<EvidenceItem> {
  if (!ev.data_url) return ev; // already a reference
  const done = seen(vaultKey);
  if (done.has(ev.sha256)) return { ...ev, data_url: '' };

  const { ivB64, ciphertextB64 } = await encryptVaultJson(vaultKey, ev.data_url);
  // shortcut: an oversized capture stays inline in the envelope (today's behaviour);
  // upgrade when evidence larger than the envelope cap has to sync at all.
  if (ciphertextB64.length > MAX_BLOB_CIPHERTEXT_CHARS) return ev;
  try {
    await putEvidenceBlobOnServer({ sha256: ev.sha256, ivB64, ciphertextB64 });
  } catch {
    return ev; // upload failed: keep the bytes inline rather than lose them
  }
  done.add(ev.sha256);
  return { ...ev, data_url: '' };
}

async function hydrateOne(vaultKey: CryptoKey, ev: EvidenceItem): Promise<EvidenceItem> {
  if (ev.data_url) return ev;
  try {
    const blob = await getEvidenceBlobFromServer(ev.sha256);
    if (!blob) return ev;
    const dataUrl = await decryptVaultJson<string>(vaultKey, blob.ivB64, blob.ciphertextB64);
    // Content addressing is the integrity check: a blob whose bytes no longer hash to the
    // id in the ledger is not evidence, so it stays a bare reference.
    if ((await dataUrlSha256Hex(dataUrl)) !== ev.sha256) return ev;
    seen(vaultKey).add(ev.sha256);
    return { ...ev, data_url: dataUrl };
  } catch {
    return ev;
  }
}

function mapEvidence(
  vault: VaultData,
  transform: (ev: EvidenceItem) => Promise<EvidenceItem>
): Promise<VaultData> {
  return Promise.all(
    Object.entries(vault.records).map(async ([id, rec]) => [
      id,
      { ...rec, evidence: await Promise.all(rec.evidence.map(transform)) },
    ] as const)
  ).then((records) => ({ ...vault, records: Object.fromEntries(records) }));
}

/** Upload every inline artifact and return the wire copy (references only). */
export function stripEvidenceBlobs(vaultKey: CryptoKey, vault: VaultData): Promise<VaultData> {
  return mapEvidence(vault, (ev) => stripOne(vaultKey, ev));
}

/** Re-attach blob bytes to the references a stored envelope carries. */
export function hydrateEvidenceBlobs(vaultKey: CryptoKey, vault: VaultData): Promise<VaultData> {
  return mapEvidence(vault, (ev) => hydrateOne(vaultKey, ev));
}
