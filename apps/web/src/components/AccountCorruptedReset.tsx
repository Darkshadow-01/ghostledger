'use client';

import { useState } from 'react';
import { DeleteAccountDialog } from './DeleteAccountDialog';

/**
 * Recovery path for a damaged `account.json` (HARDENING-AUDIT.md P1-5).
 *
 * When the account file is unreadable no password, recovery key or wipe can
 * ever succeed, so the only way out is the typed-DELETE reset — which must be
 * reachable *without* unlocking, because unlocking is exactly what is broken.
 * Rendered by the sign-in form, the unlock dialog and the profile page.
 */
export function AccountCorruptedReset() {
  const [confirming, setConfirming] = useState(false);

  return (
    <div
      role="alert"
      style={{
        border: '1px solid var(--danger-text)',
        borderRadius: '8px',
        padding: '16px',
        marginTop: '16px',
        background: 'var(--bg-elevated)',
      }}
    >
      <p style={{ fontSize: '14px', fontWeight: '600', marginBottom: '6px' }}>
        Local account file is damaged
      </p>
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
        No password or recovery key can open it. Deleting the local account clears the damaged
        file and the vault, after which you can set up again from scratch.
      </p>
      <button
        type="button"
        className="btn btn-danger"
        onClick={() => setConfirming(true)}
      >
        Delete local account…
      </button>
      {confirming && (
        <DeleteAccountDialog
          onCancel={() => setConfirming(false)}
          redirectTo="/setup"
          passwordRequired={false}
        />
      )}
    </div>
  );
}
