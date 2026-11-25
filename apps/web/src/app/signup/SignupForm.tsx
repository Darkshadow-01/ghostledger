'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { signUpAccount } from '@/actions/account';
import { RecoveryKeyPanel } from '@/components/RecoveryKeyPanel';

/** Inline SVG marks only — zero emoji, zero external assets (§zero-bloat). */
const BADGE_ICONS: Record<string, React.ReactNode> = {
  'Local Encrypted Vault': (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  ),
  'Zero Server Egress': (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </svg>
  ),
  'Works Offline': (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 13a7 7 0 0 1 14 0" />
      <path d="M9 17a3 3 0 0 1 6 0" />
      <circle cx="12" cy="20" r="0.5" />
    </svg>
  ),
};

const TRUST_BADGES = ['Local Encrypted Vault', 'Zero Server Egress', 'Works Offline'];

/**
 * Sign-up (design page 07): email + password + consent, then the one-time
 * recovery key step. Client-side only — the server action stores the
 * Argon2id-derived credentials on this device and returns the key once.
 */
export function SignupForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

  const gated = loading || !email || password.length < 12 || !consent;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (gated) return;
    setError(null);
    setLoading(true);
    try {
      const res = await signUpAccount(email, password);
      if (res.success && res.recoveryKey) {
        setRecoveryKey(res.recoveryKey);
      } else {
        setError(res.error ?? 'Account creation failed.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Account creation failed.');
    } finally {
      setLoading(false);
    }
  };

  if (recoveryKey) {
    return (
      <div style={{ maxWidth: '640px' }}>
        <RecoveryKeyPanel
          recoveryKey={recoveryKey}
          onContinue={() => {
            router.push('/');
            router.refresh();
          }}
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '640px' }}>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '24px' }}>
        {TRUST_BADGES.map((label) => (
          <span
            key={label}
            className="badge"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            {BADGE_ICONS[label]}
            {label}
          </span>
        ))}
      </div>

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            className="form-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="password">Password</label>
          <div className="input-affix">
            <input
              id="password"
              type={revealed ? 'text' : 'password'}
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              autoComplete="new-password"
              minLength={12}
              required
            />
            <button
              type="button"
              className="input-affix-btn"
              aria-pressed={revealed}
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? 'Hide' : 'Show'}
            </button>
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
            At least 12 characters — a memorable phrase works best.
          </p>
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '14px',
            marginBottom: '16px',
          }}
        >
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            style={{ width: '16px', height: '16px' }}
            required
          />
          I agree to the Privacy Policy and local data terms.
        </label>

        {error && (
          <div
            role="alert"
            style={{ color: 'var(--danger-text)', fontSize: '13px', marginBottom: '16px' }}
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={gated}
          aria-disabled={gated}
          style={{ width: '100%' }}
        >
          {loading ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      <p style={{ fontSize: '14px', marginTop: '16px', color: 'var(--text-secondary)' }}>
        Already have an account?{' '}
        <Link href="/signin" style={{ color: 'var(--accent)' }}>
          Sign in
        </Link>
      </p>
    </div>
  );
}
