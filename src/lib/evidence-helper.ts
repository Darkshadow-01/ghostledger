import type { BrokerSpec, EvidenceKind, EvidenceOrigin, VaultData } from '../types/ghostledger';

/**
 * Evidence captured before v6 carries no `origin`. Default it to the weakest claim —
 * a self-attested receipt — instead of implying a capture that never happened.
 */
export function normalizeEvidenceOrigins(vault: VaultData): VaultData {
  let changed = false;
  const records = Object.fromEntries(
    Object.entries(vault.records).map(([id, rec]) => [
      id,
      {
        ...rec,
        evidence: rec.evidence.map((ev) => {
          if (ev.origin) return ev;
          changed = true;
          return { ...ev, origin: 'self_attested_receipt' as const };
        }),
      },
    ])
  );
  return changed ? { ...vault, records } : vault;
}

/** Shown next to every artifact so the strength of the claim is never implied. */
export const EVIDENCE_ORIGIN_LABELS: Record<EvidenceOrigin, string> = {
  extension_capture: 'Extension capture (in-tab)',
  uploaded_screenshot: 'Uploaded screenshot',
  self_attested_receipt: 'Self-attested receipt',
};

const ALLOWED_UPLOAD_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export async function readFileAsDataUrl(file: File): Promise<{
  fileName: string;
  mimeType: string;
  dataUrl: string;
  origin: 'uploaded_screenshot';
}> {
  if (!ALLOWED_UPLOAD_TYPES.has(file.type)) {
    throw new Error('Only PNG, JPEG, or WebP screenshots are accepted.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Screenshot must be 4 MB or smaller.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not read evidence file.'));
        return;
      }
      resolve({
        fileName: file.name.replace(/[^a-zA-Z0-9._-]/g, '_'),
        mimeType: file.type || 'image/png',
        dataUrl: reader.result,
        origin: 'uploaded_screenshot',
      });
    };
    reader.onerror = () => reject(new Error('Could not read evidence file.'));
    reader.readAsDataURL(file);
  });
}

export function renderLocalReceiptSnapshot(params: {
  spec: BrokerSpec;
  kind: EvidenceKind;
  headline: string;
  detail: string;
  timestamp?: number;
}): { fileName: string; mimeType: string; dataUrl: string; origin: 'self_attested_receipt' } {
  const ts = params.timestamp ?? Date.now();
  const iso = new Date(ts).toISOString();
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(240, 244, 248, 0.16)';
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

    ctx.fillStyle = '#12161f';
    ctx.fillRect(26, 26, canvas.width - 52, 72);

    ctx.fillStyle = '#f0f4f8';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
    ctx.fillText(`GhostLedger Local Verification Receipt`, 48, 68);

    ctx.fillStyle = '#7f8ea3';
    ctx.font = '500 15px ui-monospace, monospace';
    ctx.fillText(`${params.spec.name} (${params.spec.id})  ·  ${params.kind}`, 48, 138);
    ctx.fillText(`Timestamp: ${iso}`, 48, 168);
    ctx.fillText(`Endpoint: ${params.spec.opt_out_url}`, 48, 198);

    ctx.fillStyle = '#f0f4f8';
    ctx.font = '600 26px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
    ctx.fillText(params.headline, 48, 268);

    ctx.fillStyle = '#b0bccb';
    ctx.font = '400 17px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
    ctx.fillText(params.detail.slice(0, 82), 48, 312);

    ctx.fillStyle = '#4ade80';
    ctx.font = '500 14px ui-monospace, monospace';
    ctx.fillText('LOCAL-ONLY RECEIPT · ZERO PII IN FILENAME OR TELEMETRY', 48, 476);
  }

  return {
    fileName: `${params.spec.id}-${params.kind}-${ts}.png`,
    mimeType: 'image/png',
    dataUrl: canvas.toDataURL('image/png'),
    origin: 'self_attested_receipt',
  };
}

export function triggerBlobDownload(bytes: Uint8Array, filename: string, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
