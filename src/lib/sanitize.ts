const ALLOWED_EVIDENCE_DATA_URL_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/webp;base64,',
  // A pasted broker reply is stored verbatim so its SHA-256 covers real bytes.
  'data:text/plain;base64,',
];

export function sanitizeHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeEvidenceDataUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.slice(0, 64).toLowerCase();
  if (ALLOWED_EVIDENCE_DATA_URL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return trimmed;
  }
  return null;
}
