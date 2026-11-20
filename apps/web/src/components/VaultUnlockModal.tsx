'use client';

import { useState } from 'react';
import { unlockVault } from '@/actions/vault';
import { useRouter } from 'next/navigation';

export function VaultUnlockModal() {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await unlockVault(passphrase);
      if (res.success) {
        router.refresh();
      } else {
        setError(res.error ?? 'Invalid passphrase');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unlock failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-color)',
        borderRadius: '8px',
        padding: '32px',
        maxWidth: '480px',
        margin: '60px auto',
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: '36px', marginBottom: '16px' }}>🔒</div>
      <h2 style={{ fontSize: '20px', fontWeight: '700', marginBottom: '8px' }}>Unlock Local Privacy Vault</h2>
      <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '24px' }}>
        Your personal data is encrypted on your device using SQLCipher and Argon2id. Enter your passphrase to view and manage removals.
      </p>

      <form onSubmit={handleUnlock}>
        <div className="form-group" style={{ textAlign: 'left' }}>
          <label htmlFor="passphrase">Vault Passphrase</label>
          <input
            id="passphrase"
            type="password"
            className="form-input"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Enter passphrase"
            required
            autoFocus
          />
        </div>

        {error && (
          <div style={{ color: 'var(--accent-red)', fontSize: '13px', marginBottom: '16px', textAlign: 'left' }}>
            {error}
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          style={{ width: '100%', padding: '10px' }}
          disabled={loading || passphrase.length < 8}
        >
          {loading ? 'Deriving Key & Unlocking...' : 'Unlock Vault'}
        </button>
      </form>
    </div>
  );
}
