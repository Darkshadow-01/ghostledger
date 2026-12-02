// Wire protocol guards for the SPA <-> extension bridge. Hand-rolled, strict,
// zero dependencies (decision: no Zod in the MV3 bundle). Used at BOTH ends:
// background.js validates every external message, the SPA validates every
// response before it can touch vault state. No plaintext PII is ever stored —
// messages are transient by construction.

export const PROTOCOL_VERSION = 1;
// Base64 of a PNG/JPEG/WebP viewport capture; generous cap, still bounded.
export const MAX_DATA_URL_CHARS = 6_000_000;
const MAX_FIELD_CHARS = 200;
const MAX_ALIASES = 20;
const MAX_ALT_CONTACTS = 5;
const MAX_CARDS = 20;
const MAX_CARD_CHARS = 2000;
const MAX_ALIAS_CHARS = 80;
const MAX_URL_CHARS = 2048;
const MAX_ERROR_CHARS = 500;

function exactKeys(obj, keys) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const got = Object.keys(obj);
  return got.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

function isBoundedString(v, max) {
  return typeof v === 'string' && v.length > 0 && v.length <= max;
}

function isProfileUrl(v) {
  if (v === '') return true;
  if (typeof v !== 'string' || v.length > MAX_URL_CHARS) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Origin pin for externally_connectable: local SPA only. */
export function isAllowedOrigin(origin) {
  if (typeof origin !== 'string') return false;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

/** { v, type:'ping' } -> boolean */
export function isPing(msg) {
  return exactKeys(msg, ['v', 'type']) && msg.v === PROTOCOL_VERSION && msg.type === 'ping';
}

/**
 * { v, type:'run', brokerId, mode, fields } -> normalized run request or null.
 * `brokerIds` is the extension's own spec key set (never trusts the caller's
 * idea of what brokers exist).
 */
export function validateRun(msg, brokerIds) {
  if (!exactKeys(msg, ['v', 'type', 'brokerId', 'mode', 'fields'])) return null;
  if (msg.v !== PROTOCOL_VERSION || msg.type !== 'run') return null;
  if (typeof msg.brokerId !== 'string' || !brokerIds.includes(msg.brokerId)) return null;
  if (msg.mode !== 'scan' && msg.mode !== 'opt_out') return null;

  const f = msg.fields;
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const allowed = [
    'first_name',
    'last_name',
    'email',
    'phone',
    'city',
    'state',
    'street_address',
    'zip_code',
    'birth_year',
    'profile_url',
    'aliases',
    'alt_emails',
    'alt_phones',
  ];
  if (!Object.keys(f).every((k) => allowed.includes(k))) return null;

  const fields = {};
  for (const key of [
    'first_name',
    'last_name',
    'email',
    'phone',
    'city',
    'state',
    'street_address',
    'zip_code',
    'birth_year',
  ]) {
    if (f[key] === undefined) continue;
    if (!isBoundedString(f[key], MAX_FIELD_CHARS)) return null;
    fields[key] = f[key].trim();
  }
  // Alternate contacts are matcher input only — bounded like aliases, never
  // allowed to grow the transient payload without limit.
  for (const key of ['alt_emails', 'alt_phones']) {
    if (f[key] === undefined) continue;
    if (!Array.isArray(f[key]) || f[key].length > MAX_ALT_CONTACTS) return null;
    if (!f[key].every((a) => isBoundedString(a, MAX_FIELD_CHARS))) return null;
    fields[key] = f[key].slice();
  }
  if (f.profile_url !== undefined) {
    if (!isProfileUrl(f.profile_url)) return null;
    fields.profile_url = f.profile_url;
  }
  if (f.aliases !== undefined) {
    if (!Array.isArray(f.aliases) || f.aliases.length > MAX_ALIASES) return null;
    if (!f.aliases.every((a) => isBoundedString(a, MAX_ALIAS_CHARS))) return null;
    fields.aliases = f.aliases.slice();
  }
  return { v: PROTOCOL_VERSION, type: 'run', brokerId: msg.brokerId, mode: msg.mode, fields };
}

/** Background's reply to a run/ping, as seen by the SPA -> typed result or null. */
export function validateBridgeResponse(resp) {
  if (!resp || typeof resp !== 'object' || Array.isArray(resp)) return null;
  if (resp.v !== PROTOCOL_VERSION) return null;

  if (resp.type === 'pong') {
    return exactKeys(resp, ['v', 'type', 'version', 'brokers']) &&
      isBoundedString(resp.version, 32) &&
      Array.isArray(resp.brokers) &&
      resp.brokers.length <= 64 &&
      resp.brokers.every((b) => typeof b === 'string' && b.length <= 64)
      ? { type: 'pong', version: resp.version, brokers: resp.brokers }
      : null;
  }
  if (resp.type !== 'result') return null;

  if (resp.ok === false) {
    return exactKeys(resp, ['v', 'type', 'ok', 'error']) && isBoundedString(resp.error, MAX_ERROR_CHARS)
      ? { type: 'result', ok: false, error: resp.error }
      : null;
  }
  if (resp.ok !== true) return null;
  // `cards` is optional so older workers stay compatible; nothing else may be added.
  const baseKeys = ['v', 'type', 'ok', 'found', 'profileUrl', 'evidence', 'pausedFor', 'captureBlocked'];
  const keys = Object.keys(resp);
  if (!baseKeys.every((k) => keys.includes(k))) return null;
  if (!keys.every((k) => baseKeys.includes(k) || k === 'cards')) return null;
  if (typeof resp.found !== 'boolean') return null;
  if (typeof resp.captureBlocked !== 'boolean') return null;
  if (!isProfileUrl(resp.profileUrl)) return null;
  if (!Array.isArray(resp.evidence) || resp.evidence.length > 4) return null;
  for (const ev of resp.evidence) {
    if (!ev || typeof ev !== 'object') return null;
    if (!exactKeys(ev, ['label', 'dataUrl'])) return null;
    if (ev.label !== 'before' && ev.label !== 'after') return null;
    if (typeof ev.dataUrl !== 'string' || ev.dataUrl.length > MAX_DATA_URL_CHARS) return null;
    if (!DATA_URL_RE.test(ev.dataUrl)) return null;
  }
  if (!Array.isArray(resp.pausedFor) || resp.pausedFor.length > 8) return null;
  if (!resp.pausedFor.every((r) => typeof r === 'string' && r.length <= 32)) return null;
  let cards = [];
  if (resp.cards !== undefined) {
    if (!Array.isArray(resp.cards) || resp.cards.length > MAX_CARDS) return null;
    for (const c of resp.cards) {
      if (!c || typeof c !== 'object') return null;
      if (!exactKeys(c, ['text', 'profileUrl'])) return null;
      if (!isBoundedString(c.text, MAX_CARD_CHARS)) return null;
      if (!isProfileUrl(c.profileUrl)) return null;
    }
    cards = resp.cards;
  }
  return {
    type: 'result',
    ok: true,
    found: resp.found,
    profileUrl: resp.profileUrl,
    evidence: resp.evidence,
    pausedFor: resp.pausedFor,
    captureBlocked: resp.captureBlocked,
    cards,
  };
}
