import type { AccountRecord, VaultData } from '../types/ghostledger';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** Exported for the restore-side reader (Stage 2.7); the table stays module-private. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return new TextEncoder().encode(dataUrl);
  }
  const meta = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  if (meta.includes(';base64')) {
    const bin = atob(body);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
  mtime?: Date;
}

export function buildStoreZip(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const dt = entry.mtime ?? new Date();
    const dosTime =
      ((dt.getHours() & 0x1f) << 11) | ((dt.getMinutes() & 0x3f) << 5) | ((dt.getSeconds() >> 1) & 0x1f);
    const dosDate =
      (((Math.max(dt.getFullYear(), 1980) - 1980) & 0x7f) << 9) |
      (((dt.getMonth() + 1) & 0xf) << 5) |
      (dt.getDate() & 0x1f);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // store (no compression)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

export function exportVaultZipBundle(vault: VaultData, account: AccountRecord): Uint8Array {
  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [];

  const evidenceMeta: Array<{
    id: string;
    broker_id: string;
    kind: string;
    origin: string;
    sha256: string;
    taken_at: number;
    archive_path: string;
    // Stage 2.7: carried so a restore can rebuild EvidenceItem without guesses.
    // Older archives omit them; the importer falls back to the path extension.
    file_name: string;
    mime_type: string;
    note: string;
  }> = [];

  for (const rec of Object.values(vault.records)) {
    for (const ev of rec.evidence) {
      const ext = ev.mime_type.includes('png')
        ? 'png'
        : ev.mime_type.includes('jpeg') || ev.mime_type.includes('jpg')
          ? 'jpg'
          : ev.mime_type.includes('text/plain')
            ? 'txt'
            : 'bin';
      const archivePath = `evidence/${ev.id}.${ext}`;
      evidenceMeta.push({
        id: ev.id,
        broker_id: ev.broker_id,
        kind: ev.kind,
        origin: ev.origin,
        sha256: ev.sha256,
        taken_at: ev.taken_at,
        archive_path: archivePath,
        file_name: ev.file_name,
        mime_type: ev.mime_type,
        note: ev.note,
      });
      entries.push({
        name: archivePath,
        data: dataUrlToBytes(ev.data_url),
        mtime: new Date(ev.taken_at),
      });
    }
  }

  const manifest = {
    schema_version: vault.schema_version,
    exported_at: new Date().toISOString(),
    unencrypted_notice: 'User-requested unencrypted archive export. Store securely.',
    counts: {
      brokers: Object.keys(vault.records).length,
      evidence_files: evidenceMeta.length,
      audit_entries: vault.audit_log.length,
    },
  };

  const ledgerPayload = {
    records: Object.values(vault.records).map((r) => ({
      broker_id: r.broker_id,
      state: r.state,
      profile_url: r.profile_url,
      submitted_at: r.submitted_at,
      confirmed_at: r.confirmed_at,
      recheck_due: r.recheck_due,
      last_checked_at: r.last_checked_at,
      updated_at: r.updated_at,
    })),
    // Definitions ride along with the records, or the archive would restore
    // custom-broker records whose broker no longer exists. Absent key (legacy
    // vault) exports as an empty list.
    custom_brokers: vault.custom_brokers ?? [],
    evidence: evidenceMeta,
    audit_log: vault.audit_log,
  };

  const profilePayload = {
    account_email: account.email,
    profile: vault.profile,
  };

  entries.unshift(
    { name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) },
    { name: 'ledger.json', data: encoder.encode(JSON.stringify(ledgerPayload, null, 2)) },
    { name: 'profile.json', data: encoder.encode(JSON.stringify(profilePayload, null, 2)) }
  );

  return buildStoreZip(entries);
}
