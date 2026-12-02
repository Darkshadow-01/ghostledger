import type {
  SecurityEventsResponse,
  ServerSessionBootstrap,
  ServerUserPayload,
} from '../types/ghostledger';

let inMemoryCsrfToken = '';
let inFlightBootstrap: Promise<ServerSessionBootstrap> | null = null;

/** No request may hang forever: a stuck socket is a user-visible failure. */
const REQUEST_TIMEOUT_MS = 15_000;

function isAbortLike(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

export function setCsrfToken(token: string): void {
  inMemoryCsrfToken = token;
}

export function getCsrfToken(): string {
  return inMemoryCsrfToken;
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    retriedCsrf?: boolean;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  if (method !== 'GET' && !inMemoryCsrfToken && path !== '/api/auth/session') {
    await bootstrapServerSession().catch(() => undefined);
  }

  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (method !== 'GET' && inMemoryCsrfToken) {
    headers['X-CSRF-Token'] = inMemoryCsrfToken;
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    if (isAbortLike(err)) {
      throw new Error('The request timed out. Check your connection and try again.');
    }
    throw err instanceof Error ? err : new Error('Network request failed.');
  }

  const contentType = res.headers.get('content-type') || '';
  let data: Record<string, unknown> | null = null;
  if (contentType.includes('application/json') && res.status !== 204) {
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new Error('The server returned an invalid response. Try again.');
    }
  }

  if (data && typeof data.csrfToken === 'string' && data.csrfToken) {
    inMemoryCsrfToken = data.csrfToken;
  }

  if (res.status === 403 && method !== 'GET' && !options.retriedCsrf) {
    await bootstrapServerSession().catch(() => undefined);
    if (inMemoryCsrfToken) {
      return apiRequest<T>(path, { ...options, retriedCsrf: true });
    }
  }

  if (!res.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data as T;
}

export async function bootstrapServerSession(): Promise<ServerSessionBootstrap> {
  if (inFlightBootstrap) {
    return inFlightBootstrap;
  }
  inFlightBootstrap = apiRequest<ServerSessionBootstrap>('/api/auth/session')
    .then((result) => {
      if (result.csrfToken) {
        setCsrfToken(result.csrfToken);
      }
      return result;
    })
    .finally(() => {
      inFlightBootstrap = null;
    });
  return inFlightBootstrap;
}

export async function signupOnServer(params: {
  email: string;
  password: string;
  recoveryVerifier: string;
  accountEnvelope: string;
  vaultEnvelope: string;
}): Promise<{ authenticated: true; csrfToken: string; user: ServerUserPayload }> {
  return apiRequest('/api/auth/signup', {
    method: 'POST',
    body: params,
  });
}

export type SigninResult =
  | { authenticated: true; csrfToken: string; user: ServerUserPayload }
  | { mfaRequired: true; challengeToken: string; expiresAt: number };

export async function signinOnServer(params: {
  email: string;
  password: string;
}): Promise<SigninResult> {
  return apiRequest('/api/auth/signin', {
    method: 'POST',
    body: params,
  });
}

/** Second factor: exactly one of `code` (TOTP) or `recoveryCode`, against a challenge token. */
export async function completeMfaChallengeOnServer(params: {
  challengeToken: string;
  code?: string;
  recoveryCode?: string;
}): Promise<{ authenticated: true; csrfToken: string; user: ServerUserPayload }> {
  return apiRequest('/api/auth/mfa/challenge', {
    method: 'POST',
    body: params,
  });
}

export async function signoutOnServer(): Promise<void> {
  try {
    await apiRequest('/api/auth/signout', { method: 'POST', body: {} });
  } catch {
    // Clearing local state still completes lock flow cleanly
  }
}

export async function recoverChallengeOnServer(params: {
  email: string;
  recoveryVerifier: string;
}): Promise<{ verified: true; accountEnvelope: string; vaultEnvelope: string }> {
  return apiRequest('/api/auth/recover-offline', {
    method: 'POST',
    body: { ...params, stage: 'challenge' },
  });
}

export async function recoverCommitOnServer(params: {
  email: string;
  recoveryVerifier: string;
  newPassword: string;
  accountEnvelope: string;
  vaultEnvelope: string;
}): Promise<{ authenticated: true; csrfToken: string; user: ServerUserPayload }> {
  return apiRequest('/api/auth/recover-offline', {
    method: 'POST',
    body: { ...params, stage: 'commit' },
  });
}

export async function requestResetLinkOnServer(email: string): Promise<{ ok: boolean }> {
  return apiRequest('/api/auth/reset-request', {
    method: 'POST',
    body: { email },
  });
}

export async function validateResetTokenOnServer(token: string): Promise<{
  valid: boolean;
  maskedEmail: string;
  expiresAt: number;
  remainingSeconds: number;
}> {
  return apiRequest(`/api/auth/reset-validate?token=${encodeURIComponent(token)}`);
}

/**
 * Releases the encrypted envelopes, but only to a holder of BOTH reset
 * factors: the emailed token and the offline recovery verifier (P0-1 —
 * validate itself is metadata-only).
 */
export async function resetChallengeOnServer(params: {
  token: string;
  recoveryVerifier: string;
}): Promise<{ accountEnvelope: string; vaultEnvelope: string }> {
  return apiRequest('/api/auth/reset-challenge', {
    method: 'POST',
    body: params,
  });
}

export async function confirmResetOnServer(params: {
  token: string;
  newPassword: string;
  recoveryVerifier: string;
  accountEnvelope: string;
  vaultEnvelope: string;
}): Promise<{ authenticated: true; csrfToken: string; user: ServerUserPayload }> {
  return apiRequest('/api/auth/reset-confirm', {
    method: 'POST',
    body: params,
  });
}

export async function syncVaultOnServer(params: {
  vaultEnvelope: string;
  /** Upgraded account envelope (KDF re-wrap). Omitted for ordinary vault syncs. */
  accountEnvelope?: string;
  /**
   * Earliest scheduled recheck as a bare integer epoch (ms), or null/omitted
   * when none. Zero broker ids, zero names — the only scheduling hint the
   * server ever receives (Stage 2.6 Wave B zero-knowledge boundary).
   */
  nextRecheckAt?: number | null;
  /**
   * Recheck digest opt-in. Omitted = keep the server-side flag; false clears
   * both scheduling timestamps server-side.
   */
  recheckAlertsEnabled?: boolean;
}): Promise<{ ok: true; user: ServerUserPayload }> {
  return apiRequest('/api/vault', {
    method: 'PUT',
    body: params,
  });
}

/** The one read the Profile toggle needs: the flag only, never vault data. */
export async function getRecheckAlertsOnServer(): Promise<{ recheckAlertsEnabled: boolean }> {
  return apiRequest('/api/recheck-alerts', { method: 'GET' });
}

/**
 * Content-addressed encrypted evidence. The id is the plaintext SHA-256, so a retry is
 * idempotent and the server can never address a blob it was not handed by this account.
 */
export async function putEvidenceBlobOnServer(params: {
  sha256: string;
  ivB64: string;
  ciphertextB64: string;
}): Promise<void> {
  await apiRequest(`/api/evidence-blob/${params.sha256}`, {
    method: 'PUT',
    body: { ivB64: params.ivB64, ciphertextB64: params.ciphertextB64 },
  });
}

/** Null on 404 (or offline): the vault keeps the reference and the gallery shows no preview. */
export async function getEvidenceBlobFromServer(
  sha256: string
): Promise<{ ivB64: string; ciphertextB64: string } | null> {
  try {
    return await apiRequest<{ ivB64: string; ciphertextB64: string }>(
      `/api/evidence-blob/${sha256}`
    );
  } catch {
    return null;
  }
}

export async function changePasswordOnServer(params: {
  currentPassword: string;
  newPassword: string;
  accountEnvelope: string;
  vaultEnvelope: string;
}): Promise<{ ok: true; csrfToken: string }> {
  return apiRequest('/api/auth/change-password', {
    method: 'POST',
    body: params,
  });
}

export async function rotateRecoveryOnServer(params: {
  currentPassword: string;
  recoveryVerifier: string;
  accountEnvelope: string;
  vaultEnvelope: string;
}): Promise<{ ok: true }> {
  return apiRequest('/api/auth/rotate-recovery', {
    method: 'POST',
    body: params,
  });
}

export async function deleteAccountOnServer(params: {
  password: string;
  confirmationText: string;
}): Promise<{ ok: true; csrfToken: string }> {
  return apiRequest('/api/account', {
    method: 'DELETE',
    body: params,
  });
}

export async function fetchSecurityEvents(): Promise<SecurityEventsResponse> {
  return apiRequest('/api/security/events');
}

export interface ActiveSessionInfo {
  id: string;
  ip: string;
  user_agent: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  current: boolean;
}

export async function fetchSessionsOnServer(): Promise<{ sessions: ActiveSessionInfo[] }> {
  return apiRequest('/api/auth/sessions');
}

export async function revokeSessionOnServer(sessionId: string): Promise<{ ok: true }> {
  return apiRequest(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
}

export async function signOutOtherDevicesOnServer(): Promise<{ revoked: number }> {
  return apiRequest('/api/auth/sessions', { method: 'DELETE' });
}

export async function fetchMfaStatusOnServer(): Promise<{ enabled: boolean }> {
  return apiRequest('/api/auth/mfa');
}

export async function mfaSetupOnServer(): Promise<{ secret: string; otpauthUri: string }> {
  return apiRequest('/api/auth/mfa/setup', { method: 'POST', body: {} });
}

export async function mfaEnableOnServer(code: string): Promise<{ recoveryCodes: string[] }> {
  return apiRequest('/api/auth/mfa/enable', { method: 'POST', body: { code } });
}

export async function mfaDisableOnServer(password: string): Promise<{ ok: true }> {
  return apiRequest('/api/auth/mfa/disable', { method: 'POST', body: { password } });
}

export interface ExposureBreachProxyResponse {
  configured: boolean;
  findings: Array<{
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
  }>;
}

export async function fetchExposureBreachesOnServer(
  email: string
): Promise<ExposureBreachProxyResponse> {
  return apiRequest(`/api/exposure/breaches?email=${encodeURIComponent(email.trim().toLowerCase())}`);
}
