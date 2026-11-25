'use client';

import { useState } from 'react';
import { deleteAccount } from '@/actions/account';
import { useModalFocus } from '@/lib/useModalFocus';
import { useRouter } from 'next/navigation';

interface DeleteAccountDialogProps {
  onCancel: () => void;
  /** Where to land after a successful delete; defaults to the dashboard. */
  redirectTo?: string;
  /**
   * Ask for the current password (the normal case, P2-14). False only for a
   * damaged account.json — no password can ever verify against it, and asking
   * for one would promise a check that cannot happen (P1-5).
   */
  passwordRequired?: boolean;
}

/**
 * Typed-confirmation delete (design 09 frame 1152): exact `DELETE` match
 * gates the destructive button; Escape closes and focus is restored to the
 * trigger; focus starts on the confirm input — never on the destructive
 * action (§4.7). No <form>: Enter must never trigger the delete.
 */
export function DeleteAccountDialog({
  onCancel,
  redirectTo = '/',
  passwordRequired = true,
}: DeleteAccountDialogProps) {
  const [value, setValue] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const containerRef = useModalFocus(onCancel, '#deleteConfirm');
  const gated =
    value !== 'DELETE' || loading || (passwordRequired && password.length === 0);

  const handleDelete = async () => {
    if (gated || loading) return;
    setLoading(true);
    setError(null);
    const res = await deleteAccount(value, password);
    if (!res.success) {
      setError(res.error ?? 'Delete failed.');
      setLoading(false);
      return;
    }
    router.push(redirectTo);
    router.refresh();
  };

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="delete-title">
      <div ref={containerRef} tabIndex={-1} className="modal-card" style={{ maxWidth: '520px' }}>
        <h2 id="delete-title" style={{ fontSize: '17px', fontWeight: '700', marginBottom: '12px' }}>
          Delete local account
        </h2>
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
          This permanently removes your account, credentials, and vault from this device —
          including every broker record and the decryption key for your profile. There is no
          server copy and no way to undo it.
        </p>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '20px' }}>
          Your encrypted profile data will be unrecoverable without your recovery key, and only
          if you exported it before deleting.
        </p>

        {passwordRequired && (
          <div className="form-group">
            <label htmlFor="deletePassword">Current password</label>
            <input
              id="deletePassword"
              type="password"
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
              Required — deleting needs proof that it is you.
            </p>
          </div>
        )}

        <div className="form-group">
          <label htmlFor="deleteConfirm">Type DELETE to confirm</label>
          <input
            id="deleteConfirm"
            type="text"
            className="form-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="DELETE"
            autoComplete="off"
            spellCheck={false}
          />
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
            Must match exactly — the Delete button stays disabled otherwise.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              color: 'var(--danger-text)',
              fontSize: '13px',
              marginBottom: '12px',
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ borderColor: 'var(--accent-soft)' }}
            disabled={loading}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={gated}
            aria-disabled={gated}
            onClick={() => void handleDelete()}
          >
            {loading ? 'Deleting…' : 'Delete forever'}
          </button>
        </div>
      </div>
    </div>
  );
}
