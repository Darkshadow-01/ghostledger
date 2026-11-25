'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { lockVault } from '@/actions/vault';

/**
 * Header lock control. A plain `<form action={lockVault}>` in the layout did
 * run the action but Next's response carried only the return value — no
 * re-rendered tree — so the UI never flipped to locked. Calling the action
 * from the client and refreshing explicitly is the same pattern the unlock
 * modal uses, and it is what the e2e lock check asserts.
 */
export function LockVaultButton() {
  const router = useRouter();
  const [locking, setLocking] = useState(false);

  const handleLock = async () => {
    setLocking(true);
    try {
      await lockVault();
      router.refresh();
    } finally {
      setLocking(false);
    }
  };

  return (
    <button
      type="button"
      className="btn"
      style={{
        background: 'transparent',
        border: '1px solid var(--border)',
        borderRadius: '8px',
        color: 'var(--text-primary)',
        height: '32px',
        padding: '0 12px',
        fontSize: '14px',
      }}
      disabled={locking}
      aria-disabled={locking}
      onClick={() => void handleLock()}
    >
      Lock Vault
    </button>
  );
}
