'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { signInAccount, recoverAccount } from '@/actions/account';
import { AccountCorruptedReset } from '@/components/AccountCorruptedReset';

/**
 * Sign-in + offline recovery (design page 08). Both modes are local-only:
 * credentials are checked on this device, and recovery reads the account
 * email from the store — no email field, no server call.
 */
export function SigninForm() {
  const router = useRouter();
  const [mode, setMode] = useState<'signin' | 'recover'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pwRevealed, setPwRevealed] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRevealed, setNewRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set only when the account file itself is damaged — then retries are
  // pointless and the delete/reset path is offered instead (P1-5).
  const [corrupted, setCorrupted] = useState(false);
  const [loading, setLoading] = useState(false);

  const signinGated = loading || !email || password.length < 8;
  const recoverGated = loading || !recoveryKey || newPassword.length < 12;

  const switchMode = (next: 'signin' | 'recover') => {
    setMode(next);
    setError(null);
    setCorrupted(false);
    setPassword('');
    setRecoveryKey('');
    setNewPassword('');
  };

  const handleSignin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signinGated) return;
    setError(null);
    setLoading(true);
    try {
      const res = await signInAccount(email, password);
      if (res.success) {
        router.push('/');
        router.refresh();
      } else {
        setCorrupted(res.corrupted === true);
        setError(res.error ?? 'Email or password is incorrect — no account details revealed.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recoverGated) return;
    setError(null);
    setLoading(true);
    try {
      const res = await recoverAccount(recoveryKey, newPassword);
      if (res.success) {
        router.push('/');
        router.refresh();
      } else {
        setCorrupted(res.corrupted === true);
        setError(res.error ?? 'Recovery failed — no account details revealed.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Recovery failed.');
    } finally {
      setLoading(false);
    }
  };

  if (mode === 'recover') {
    return (
      <div style={{ maxWidth: '640px' }}>
        <h2 style={{ fontSize: '19px', fontWeight: '700', marginBottom: '8px' }}>
          Use your recovery key
        </h2>
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '24px' }}>
          Enter the key you saved at sign-up, then choose a new password. No email — everything
          happens on this device.
        </p>

        <form onSubmit={handleRecover}>
          <div className="form-group">
            <label htmlFor="recoveryKey">Recovery key</label>
            <input
              id="recoveryKey"
              type="text"
              className="form-input"
              value={recoveryKey}
              onChange={(e) => setRecoveryKey(e.target.value)}
              placeholder="GL-XXXX-XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="newPassword">New password</label>
            <div className="input-affix">
              <input
                id="newPassword"
                type={newRevealed ? 'text' : 'password'}
                className="form-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••••••"
                autoComplete="new-password"
                minLength={12}
                required
              />
              <button
                type="button"
                className="input-affix-btn"
                aria-pressed={newRevealed}
                onClick={() => setNewRevealed((v) => !v)}
              >
                {newRevealed ? 'Hide' : 'Show'}
              </button>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
              At least 12 characters.
            </p>
          </div>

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
            disabled={recoverGated}
            aria-disabled={recoverGated}
            style={{ width: '100%' }}
          >
            {loading ? 'Continuing…' : 'Continue'}
          </button>
        </form>

        {corrupted && <AccountCorruptedReset />}

        <p style={{ fontSize: '14px', marginTop: '16px' }}>
          <button
            type="button"
            className="btn-link"
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              color: 'var(--accent)',
              fontSize: '14px',
              cursor: 'pointer',
            }}
            onClick={() => switchMode('signin')}
          >
            Back to sign in
          </button>
        </p>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '640px' }}>
      <h2 style={{ fontSize: '19px', fontWeight: '700', marginBottom: '8px' }}>Sign in</h2>
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '24px' }}>
        Your credentials are checked on this device — sign-in works offline.
      </p>

      <form onSubmit={handleSignin}>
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
              type={pwRevealed ? 'text' : 'password'}
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="input-affix-btn"
              aria-pressed={pwRevealed}
              onClick={() => setPwRevealed((v) => !v)}
            >
              {pwRevealed ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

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
          disabled={signinGated}
          aria-disabled={signinGated}
          style={{ width: '100%' }}
        >
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

      {corrupted && <AccountCorruptedReset />}

      <p style={{ fontSize: '14px', marginTop: '16px', color: 'var(--text-secondary)' }}>
        Forgot password?{' '}
        <button
          type="button"
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            color: 'var(--accent)',
            fontSize: '14px',
            cursor: 'pointer',
            textDecoration: 'underline',
          }}
          onClick={() => switchMode('recover')}
        >
          Use your recovery key.
        </button>
      </p>

      <p style={{ fontSize: '14px', marginTop: '8px', color: 'var(--text-secondary)' }}>
        No account yet?{' '}
        <Link href="/signup" style={{ color: 'var(--accent)' }}>
          Create one
        </Link>
      </p>
    </div>
  );
}
