import type {
  AuditEntry,
  BrokerRecord,
  BrokerSpec,
  Jurisdiction,
  LedgerVerificationResult,
  UserProfile,
} from '../types/ghostledger';
import { computeStatutoryDeadline, generateLegalNotice } from './notices';
import { EVIDENCE_ORIGIN_LABELS } from './evidence-helper';

export function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLine(line: string, maxChars = 84): string[] {
  if (line.length <= maxChars) return [line];
  const words = line.split(' ');
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Per-image and total caps: a dossier must never balloon because of one capture. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 6 * 1024 * 1024;

interface EmbeddedImage {
  evidenceId: string;
  width: number;
  height: number;
  colorSpace: string;
  filter: 'DCTDecode' | 'FlateDecode';
  decodeParms: string | null;
  bytes: Uint8Array;
}

type ImageSkip = 'size' | 'format';

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function parseImageDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const bytes = base64ToBytes(match[2].replace(/\s+/g, ''));
  return bytes ? { mime: match[1].toLowerCase(), bytes } : null;
}

function readU32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

/** Walks the JPEG marker chain to the first Start-Of-Frame; no pixel decode needed. */
function parseJpeg(bytes: Uint8Array): { width: number; height: number; components: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 3 < bytes.length) {
    if (bytes[pos] !== 0xff) {
      pos += 1;
      continue;
    }
    const marker = bytes[pos + 1];
    if (marker === 0xff) {
      pos += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2;
      continue;
    }
    if (marker === 0xd9) break;
    if (pos + 4 > bytes.length) break;
    const length = (bytes[pos + 2] << 8) | bytes[pos + 3];
    if (length < 2) return null;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (pos + 10 > bytes.length) return null;
      const height = (bytes[pos + 5] << 8) | bytes[pos + 6];
      const width = (bytes[pos + 7] << 8) | bytes[pos + 8];
      const components = bytes[pos + 9];
      return width > 0 && height > 0 ? { width, height, components } : null;
    }
    pos += 2 + length;
  }
  return null;
}

interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
  idat: Uint8Array;
  palette: Uint8Array | null;
}

/**
 * Reads PNG chunks without inflating. The IDAT stream is already zlib, so the PDF
 * FlateDecode filter can consume it directly with the PNG predictor.
 */
function parsePng(bytes: Uint8Array): PngInfo | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) return null;
  let pos = 8;
  let header: Omit<PngInfo, 'idat' | 'palette'> | null = null;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const length = readU32(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) return null;
    if (type === 'IHDR') {
      if (length !== 13) return null;
      header = {
        width: readU32(bytes, dataStart),
        height: readU32(bytes, dataStart + 4),
        bitDepth: bytes[dataStart + 8],
        colorType: bytes[dataStart + 9],
        interlace: bytes[dataStart + 12],
      };
    } else if (type === 'PLTE') {
      palette = bytes.slice(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idat.push(bytes.slice(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }
  if (!header || idat.length === 0) return null;
  const total = idat.reduce((sum, part) => sum + part.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of idat) {
    joined.set(part, offset);
    offset += part.length;
  }
  return { ...header, idat: joined, palette };
}

function toEmbeddedImage(evidenceId: string, dataUrl: string): EmbeddedImage | ImageSkip {
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) return 'format';
  if (parsed.bytes.length > MAX_IMAGE_BYTES) return 'size';

  if (parsed.mime === 'image/jpeg') {
    const jpeg = parseJpeg(parsed.bytes);
    if (!jpeg) return 'format';
    const colorSpace =
      jpeg.components === 1 ? '/DeviceGray' : jpeg.components === 3 ? '/DeviceRGB' : null;
    if (!colorSpace) return 'format';
    return {
      evidenceId,
      width: jpeg.width,
      height: jpeg.height,
      colorSpace,
      filter: 'DCTDecode',
      decodeParms: null,
      bytes: parsed.bytes,
    };
  }

  const png = parsePng(parsed.bytes);
  if (!png || png.bitDepth !== 8 || png.interlace !== 0) return 'format';
  let colorSpace: string;
  let colors: number;
  if (png.colorType === 0) {
    colorSpace = '/DeviceGray';
    colors = 1;
  } else if (png.colorType === 2) {
    colorSpace = '/DeviceRGB';
    colors = 3;
  } else if (png.colorType === 3 && png.palette) {
    const entries = png.palette.length / 3;
    const hex = Array.from(png.palette, (b) => b.toString(16).padStart(2, '0')).join('');
    colorSpace = `[/Indexed /DeviceRGB ${entries - 1} <${hex}>]`;
    colors = 1;
  } else {
    return 'format';
  }
  return {
    evidenceId,
    width: png.width,
    height: png.height,
    colorSpace,
    filter: 'FlateDecode',
    decodeParms: `/Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${png.width}`,
    bytes: png.idat,
  };
}


export function buildBrokerDossierPdf(params: {
  spec: BrokerSpec;
  record: BrokerRecord;
  profile: UserProfile | null;
  auditEntries: AuditEntry[];
  ledgerStatus: LedgerVerificationResult;
  jurisdiction: Jurisdiction;
}): Uint8Array {
  const { spec, record, profile, auditEntries, ledgerStatus, jurisdiction } = params;
  const notice = generateLegalNotice({ jurisdiction, spec, record, profile });
  const brokerAudits = auditEntries.filter(
    (e) => e.broker_id === spec.id || e.action === 'vault_created'
  );

  const embedded: EmbeddedImage[] = [];
  const skipped = new Map<string, ImageSkip>();
  let embeddedBytes = 0;
  for (const ev of record.evidence) {
    if (!ev.data_url) continue;
    const result = toEmbeddedImage(ev.id, ev.data_url);
    if (typeof result === 'string') {
      skipped.set(ev.id, result);
      continue;
    }
    if (embeddedBytes + result.bytes.length > MAX_TOTAL_IMAGE_BYTES) {
      skipped.set(ev.id, 'size');
      continue;
    }
    embeddedBytes += result.bytes.length;
    embedded.push(result);
  }

  const lines: Array<{ text: string; bold?: boolean }> = [
    { text: `GhostLedger — Legal Compliance & Deletion Evidence Dossier`, bold: true },
    { text: `Generated: ${new Date().toISOString()}   |   Broker: ${spec.name} (${spec.id})`, bold: false },
    { text: `------------------------------------------------------------------------------------` },
    { text: `1. Compliance Summary`, bold: true },
    { text: `   Current State: ${record.state}` },
    { text: `   Opt-Out Endpoint: ${spec.opt_out_url}` },
    { text: `   Submitted At: ${record.submitted_at ? new Date(record.submitted_at).toISOString() : 'Not submitted'}` },
    { text: `   Confirmed At: ${record.confirmed_at ? new Date(record.confirmed_at).toISOString() : 'Pending'}` },
    { text: `   Recheck Due: ${record.recheck_due ? new Date(record.recheck_due).toISOString().slice(0, 10) : 'N/A'}` },
    {
      text: `   Hash-Chain Integrity: ${ledgerStatus.valid ? 'VERIFIED' : 'FAILED'} (${ledgerStatus.count} entries)`,
    },
    { text: `` },
    { text: `2. Cryptographic Evidence Artifacts (${record.evidence.length})`, bold: true },
  ];

  if (record.evidence.length === 0) {
    lines.push({ text: `   No local screenshots or verification receipts attached yet.` });
  } else {
    for (const ev of record.evidence) {
      lines.push({
        text: `   [${ev.kind}] ${new Date(ev.taken_at).toISOString()} — ${ev.file_name}`,
      });
      lines.push({ text: `     Origin: ${EVIDENCE_ORIGIN_LABELS[ev.origin]}` });
      lines.push({ text: `     SHA-256: ${ev.sha256}` });
      const skip = skipped.get(ev.id);
      if (skip) lines.push({ text: `     Image: image omitted (${skip})` });
    }
  }

  lines.push({ text: `` });
  lines.push({ text: `3. Hash-Chained Audit Log (${brokerAudits.length} relevant entries)`, bold: true });
  for (const entry of brokerAudits.slice(-12)) {
    lines.push({
      text: `   #${entry.seq} ${new Date(entry.timestamp).toISOString()} [${entry.action}] ${entry.from_state ?? '-'} -> ${entry.to_state ?? '-'}`,
    });
    lines.push({ text: `     entry_hash: ${entry.entry_hash.slice(0, 32)}...` });
  }

  lines.push({ text: `` });
  lines.push({ text: `4. Statutory Notice (${notice.citation})`, bold: true });
  // Date the recipient owes a response by, derived from the same day count the body quotes.
  const deadlineDate = new Date(computeStatutoryDeadline(jurisdiction))
    .toISOString()
    .slice(0, 10);
  lines.push({
    // This notice is dated today, so its clock starts today; the submission-anchored
    // countdown lives in the app UI. Label the anchor so the two cannot be confused.
    text: `   Statutory Response Deadline (from this notice): ${deadlineDate} (${notice.statutory_deadline_days} calendar days)`,
  });
  for (const rawLine of notice.body.split('\n')) {
    for (const wrapped of wrapLine(rawLine, 84)) {
      lines.push({ text: `   ${wrapped}` });
    }
  }

  // Paginate lines (~46 lines per page)
  const pages: Array<Array<{ text: string; bold?: boolean }>> = [];
  const linesPerPage = 46;
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) {
    pages.push([{ text: 'Empty Dossier' }]);
  }

  const encoder = new TextEncoder();
  const objectParts: Array<Array<string | Uint8Array>> = [];
  const setObject = (id: number, parts: Array<string | Uint8Array>): void => {
    objectParts[id - 1] = parts;
  };

  const textPageIds: number[] = [];
  for (let p = 0; p < pages.length; p += 1) {
    const contentLines: string[] = ['BT', '48 752 Td', '14 TL'];
    for (const item of pages[p]) {
      const font = item.bold ? '/F2 10.5 Tf' : '/F1 9.5 Tf';
      contentLines.push(`${font} (${escapePdfText(item.text)}) Tj T*`);
    }
    contentLines.push('ET');
    const stream = contentLines.join('\n');
    const contentId = 5 + p * 2;
    const pageId = 6 + p * 2;
    textPageIds.push(pageId);
    setObject(contentId, [
      `${contentId} 0 obj\n<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    ]);
    setObject(pageId, [
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    ]);
  }

  // Evidence gallery: one page per embeddable image, caption above the picture.
  const imagePageIds: number[] = [];
  const galleryBase = 5 + pages.length * 2;
  embedded.forEach((image, index) => {
    const evidence = record.evidence.find((ev) => ev.id === image.evidenceId);
    const imageId = galleryBase + index * 3;
    const contentId = imageId + 1;
    const pageId = imageId + 2;
    const name = `Im${index + 1}`;
    imagePageIds.push(pageId);

    const scale = Math.min(480 / image.width, 520 / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    const drawX = (612 - drawWidth) / 2;
    const drawY = 120;

    const caption = [
      `Evidence ${index + 1} — ${evidence?.kind ?? 'capture'} · ${evidence?.file_name ?? image.evidenceId}`,
      `Origin: ${evidence ? EVIDENCE_ORIGIN_LABELS[evidence.origin] : 'Unknown'}`,
      `Captured: ${evidence ? new Date(evidence.taken_at).toISOString() : 'Unknown'}`,
      `SHA-256: ${evidence?.sha256 ?? ''}`,
    ];
    const contentLines = [
      'BT',
      '/F2 12 Tf',
      '48 736 Td',
      `(${escapePdfText(caption[0])}) Tj`,
      '/F1 9 Tf',
      '0 -16 Td',
      `(${escapePdfText(caption[1])}) Tj T*`,
      `(${escapePdfText(caption[2])}) Tj T*`,
      `(${escapePdfText(caption[3])}) Tj`,
      'ET',
      'q',
      `${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm`,
      `/${name} Do`,
      'Q',
    ].join('\n');

    const dict =
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ` +
      `/ColorSpace ${image.colorSpace} /BitsPerComponent 8 /Filter /${image.filter}` +
      (image.decodeParms ? ` /DecodeParms << ${image.decodeParms} >>` : '') +
      ` /Length ${image.bytes.length} >>`;
    setObject(imageId, [`${imageId} 0 obj\n${dict}\nstream\n`, image.bytes, `\nendstream\nendobj\n`]);
    setObject(contentId, [
      `${contentId} 0 obj\n<< /Length ${encoder.encode(contentLines).length} >>\nstream\n${contentLines}\nendstream\nendobj\n`,
    ]);
    setObject(pageId, [
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /${name} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    ]);
  });

  const allPageIds = [...textPageIds, ...imagePageIds];
  setObject(1, ['1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n']);
  setObject(2, [
    `2 0 obj\n<< /Type /Pages /Kids [${allPageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${allPageIds.length} >>\nendobj\n`,
  ]);
  setObject(3, ['3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n']);
  setObject(4, ['4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n']);

  // Byte assembly: image streams are binary, so text is encoded piecewise and offsets
  // are measured in bytes rather than UTF-16 code units.
  const chunks: Uint8Array[] = [encoder.encode('%PDF-1.4\n')];
  let byteLength = chunks[0].length;
  const offsets: number[] = [0];
  for (let i = 0; i < objectParts.length; i += 1) {
    offsets.push(byteLength);
    const parts = objectParts[i];
    if (!parts) throw new Error(`pdf: missing object ${i + 1}`);
    for (const part of parts) {
      const bytes = typeof part === 'string' ? encoder.encode(part) : part;
      chunks.push(bytes);
      byteLength += bytes.length;
    }
  }

  const xrefOffset = byteLength;
  let xref = `xref\n0 ${objectParts.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objectParts.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objectParts.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(encoder.encode(xref));

  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const pdfBytes = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const chunk of chunks) {
    pdfBytes.set(chunk, cursor);
    cursor += chunk.length;
  }
  return pdfBytes;
}
