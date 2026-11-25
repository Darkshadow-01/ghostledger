'use client';

import { useEffect, useState } from 'react';
import { getWipeInventory, wipeAllData } from '@/actions/vault';
import { useModalFocus } from '@/lib/useModalFocus';

interface WipeModalProps {
  onCancel: () => void;
  onWiped: () => void;
}

type Inventory = Awaited<ReturnType<typeof getWipeInventory>>;

function AlertIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M12 3.5 2.5 20h19L12 3.5Z"
        stroke="var(--danger)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M12 10v4.5" stroke="var(--danger)" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="17.4" r="1" fill="var(--danger)" />
    </svg>
  );
}

export function WipeModal({ onCancel, onWiped }: WipeModalProps) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // undefined = counting, null = unavailable, object = counts (design inventory).
  const [inventory, setInventory] = useState<Inventory | null | undefined>(undefined);
  // No onEscape: a destructive modal never closes on Escape (§4.7).
  // Initial focus = first button (Cancel) — captured after the trigger, so
  // closing restores focus to the button that opened the modal.
  const containerRef = useModalFocus(undefined, 'button');

  useEffect(() => {
    let cancelled = false;
    void getWipeInventory()
      .then((inv) => {
        if (!cancelled) setInventory(inv);
      })
      .catch(() => {
        if (!cancelled) setInventory(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Explicit button press only — no form, so Enter never triggers the wipe.
  const handleWipe = async () => {
    if (passphrase.length === 0 || loading) return;
    setLoading(true);
    setError(null);
    const res = await wipeAllData(passphrase);
    if (!res.success) {
      // Core's VaultAuthError (passphrase) and the account store's
      // AccountAuthError (password) both map to the design copy. Anything
      // else surfaces the server message (zero-PII rule).
      setError(
        /passphrase|password/i.test(res.error ?? '')
          ? 'Incorrect passphrase — nothing was deleted.'
          : (res.error ?? 'Wipe failed. Nothing was deleted.'),
      );
      setLoading(false);
      return;
    }
    onWiped();
  };

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="wipe-title">
      <div ref={containerRef} tabIndex={-1} className="modal-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
          <AlertIcon />
          <h2 id="wipe-title" style={{ fontSize: '17px', fontWeight: '700' }}>
            Wipe All Local Data
          </h2>
        </div>
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
          Deletes the vault, every evidence file, and the audit ledger permanently. This cannot be
          undone.
        </p>

        {inventory === undefined ? (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '20px' }}>
            Counting local data…
          </p>
        ) : inventory === null ? (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '20px' }}>
            Local inventory unavailable.
          </p>
        ) : (
          <ul
            style={{
              listStyle: 'none',
              background: 'rgba(239, 68, 68, 0.04)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              borderRadius: '6px',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              marginBottom: '20px',
              fontSize: '13px',
              color: 'var(--text-primary)',
            }}
          >
            {[
              `${inventory.brokerRecords} broker records`,
              `${inventory.evidenceScreenshots} evidence screenshots`,
              `${inventory.ledgerEntries} hash-chained ledger entries`,
              `Your encrypted profile (${inventory.profileFields} fields)`,
            ].map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        )}

        <div className="form-group">
          <label htmlFor="wipePassphrase">Confirm with your passphrase</label>
          <input
            id="wipePassphrase"
            type="password"
            className="form-input"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="••••••••"
            autoComplete="off"
          />
        </div>

        {error && (
          <div
            role="alert"
            style={{
              background: 'rgba(239, 68, 68, 0.04)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              borderRadius: '6px',
              padding: '10px 14px',
              fontSize: '13px',
              color: 'var(--text-primary)',
              marginBottom: '12px',
            }}
          >
            {error}
          </div>
        )}

        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '20px' }}>
          A wrong passphrase deletes nothing: the wipe verifies before it touches a file.
        </p>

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
            data-testid="wipe-confirm"
            disabled={passphrase.length === 0 || loading}
            aria-disabled={passphrase.length === 0 || loading}
            onClick={() => void handleWipe()}
          >
            {loading ? 'Wiping…' : 'Wipe All Local Data'}
          </button>
        </div>
      </div>
    </div>
  );
}
