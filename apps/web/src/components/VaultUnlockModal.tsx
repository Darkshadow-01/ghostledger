'use client';

import { useState } from 'react';
import { unlockWithPassword } from '@/actions/account';
import { AccountCorruptedReset } from './AccountCorruptedReset';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useModalFocus } from '@/lib/useModalFocus';

/** §4.8 empty state shown when the user escapes the unlock dialog. */
function LockedScreen({ onUnlock }: { onUnlock: () => void }) {
  return (
    <div style={{ maxWidth: '480px', margin: '80px auto', textAlign: 'center' }}>
      <h1 style={{ fontSize: '20px', fontWeight: '700', marginBottom: '8px' }}>Vault locked</h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '20px' }}>
        Your removals are hidden until you unlock the local vault.
      </p>
      <button type="button" className="btn btn-primary" autoFocus onClick={onUnlock}>
        Unlock Vault
      </button>
      <p style={{ fontSize: '13px', marginTop: '16px' }}>
        <Link href="/setup" style={{ color: 'var(--accent)' }}>
          First time? Set up your vault
        </Link>
      </p>
    </div>
  );
}

function UnlockDialog({ onDismiss }: { onDismiss: () => void }) {
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Damaged account file: no password can ever work, so offer the reset
  // instead of inviting retries (HARDENING-AUDIT.md P1-5).
  const [corrupted, setCorrupted] = useState(false);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  // Escape closes the dialog (§4.7); focus starts on the password input,
  // is trapped, and is restored to the header trigger on close.
  const containerRef = useModalFocus(onDismiss, '#passphrase');

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await unlockWithPassword(password);
      if (res.success) {
        router.refresh();
      } else {
        setCorrupted(res.corrupted === true);
        setError(res.error ?? 'Invalid password');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unlock failed');
    } finally {
      setLoading(false);
    }
  };

  const gated = loading || password.length < 8;

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="unlock-title">
      <div ref={containerRef} tabIndex={-1} className="modal-card" style={{ maxWidth: '480px' }}>
        {/* h1, not h2: while locked this dialog is the whole page, so it
         * carries the page heading (P3-18 — first-run `/` had none). */}
        <h1
          id="unlock-title"
          style={{ fontSize: '17px', fontWeight: '700', marginBottom: '8px' }}
        >
          Unlock Local Privacy Vault
        </h1>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '20px' }}>
          Your credentials never leave this device. Enter your password to unlock your local vault.
        </p>

        <form onSubmit={handleUnlock}>
          <div className="form-group">
            <label htmlFor="passphrase">Password</label>
            <div className="input-affix">
              <input
                id="passphrase"
                type={revealed ? 'text' : 'password'}
                className="form-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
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
            style={{ width: '100%' }}
            disabled={gated}
            aria-disabled={gated}
          >
            {loading ? 'Unlocking…' : 'Unlock Vault'}
          </button>
        </form>

        <p style={{ fontSize: '13px', marginTop: '16px' }}>
          <Link href="/signin" style={{ color: 'var(--accent)' }}>
            Forgot password? Use your recovery key.
          </Link>
        </p>
        <p style={{ fontSize: '13px', marginTop: '8px' }}>
          <Link href="/setup" style={{ color: 'var(--text-muted)' }}>
            First time? Set up your vault
          </Link>
        </p>

        {corrupted && <AccountCorruptedReset />}
      </div>
    </div>
  );
}

export function VaultUnlockModal() {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) {
    return <LockedScreen onUnlock={() => setDismissed(false)} />;
  }
  return <UnlockDialog onDismiss={() => setDismissed(true)} />;
}
