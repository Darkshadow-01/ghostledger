export interface NormalizedBreachFinding {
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
}

export type BreachProxyResult =
  | {
      status: 200;
      body: {
        configured: false;
        findings: [];
      };
    }
  | {
      status: 200;
      body: {
        configured: true;
        findings: NormalizedBreachFinding[];
      };
    }
  | {
      status: 400 | 429 | 502;
      retryAfter?: string;
      body: {
        configured: true;
        error: string;
        retryAfter?: number;
      };
    };

export const HIBP_USER_AGENT = 'GhostLedger-ExposureFinder/1.0';

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidLookupEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return (
    normalized.length >= 5 &&
    normalized.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
  );
}

export function normalizeHibpApiRecord(raw: unknown): NormalizedBreachFinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const name = typeof item.Name === 'string' ? item.Name.trim() : '';
  const title = typeof item.Title === 'string' ? item.Title.trim() : name;
  if (!title) return null;
  const domain = typeof item.Domain === 'string' ? item.Domain.trim() : '';
  const breachDate = typeof item.BreachDate === 'string' ? item.BreachDate.trim() : '';
  const pwnCount = typeof item.PwnCount === 'number' && Number.isFinite(item.PwnCount)
    ? item.PwnCount
    : 0;
  const dataClasses = Array.isArray(item.DataClasses)
    ? item.DataClasses.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
    : [];
  const description = typeof item.Description === 'string' ? stripHtmlTags(item.Description) : '';
  const isVerified = item.IsVerified !== false;
  const slug = (name || title).toLowerCase().replace(/[^a-z0-9]+/g, '-');

  return {
    id: `hibp:${slug}:${breachDate || 'unknown'}`,
    name: name || title,
    title,
    domain,
    breach_date: breachDate,
    pwn_count: pwnCount,
    data_classes: dataClasses,
    description,
    is_verified: isVerified,
    source: 'hibp_api',
  };
}

/**
 * Stateless HIBP v3 proxy lookup.
 * Never logs, persists, or echoes the queried email address.
 */
export async function lookupBreachesStateless(params: {
  email: string;
  hibpApiKey: string | null;
  fetchImpl?: typeof fetch;
}): Promise<BreachProxyResult> {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!isValidLookupEmail(normalizedEmail)) {
    return {
      status: 400,
      body: {
        configured: true,
        error: 'Enter a valid email address.',
      },
    };
  }

  if (!params.hibpApiKey || !params.hibpApiKey.trim()) {
    return {
      status: 200,
      body: {
        configured: false,
        findings: [],
      },
    };
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint = `https://haveibeenpwned.com/api/v3/breachedAccount/${encodeURIComponent(
    normalizedEmail
  )}?truncateResponse=false`;

  let upstream: Response;
  try {
    upstream = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        'hibp-api-key': params.hibpApiKey.trim(),
        'user-agent': HIBP_USER_AGENT,
        accept: 'application/json',
      },
    });
  } catch {
    return {
      status: 502,
      body: {
        configured: true,
        error: 'Unable to reach Have I Been Pwned API right now. Use the free web check fallback.',
      },
    };
  }

  if (upstream.status === 404) {
    return {
      status: 200,
      body: {
        configured: true,
        findings: [],
      },
    };
  }

  if (upstream.status === 429) {
    const rawRetry = upstream.headers.get('retry-after');
    const retrySeconds = rawRetry && /^\d+$/.test(rawRetry.trim())
      ? Math.max(1, Number.parseInt(rawRetry.trim(), 10))
      : 10;
    return {
      status: 429,
      retryAfter: String(retrySeconds),
      body: {
        configured: true,
        error: `Have I Been Pwned rate limit reached. Retry after ${retrySeconds} seconds.`,
        retryAfter: retrySeconds,
      },
    };
  }

  if (!upstream.ok) {
    return {
      status: 502,
      body: {
        configured: true,
        error: `Have I Been Pwned API returned status ${upstream.status}.`,
      },
    };
  }

  let rawJson: unknown;
  try {
    rawJson = await upstream.json();
  } catch {
    return {
      status: 502,
      body: {
        configured: true,
        error: 'Received invalid JSON response from Have I Been Pwned.',
      },
    };
  }

  const findings = Array.isArray(rawJson)
    ? rawJson
        .map((entry) => normalizeHibpApiRecord(entry))
        .filter((entry): entry is NormalizedBreachFinding => entry !== null)
    : [];

  return {
    status: 200,
    body: {
      configured: true,
      findings,
    },
  };
}
