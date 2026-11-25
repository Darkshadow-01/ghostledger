'use client';

import { useState } from 'react';

interface RecoveryKeyPanelProps {
  recoveryKey: string;
  onContinue: () => void;
}

/**
 * One-time recovery key display (design 07 recovery step): monospace block,
 * shown-once badge, copy/download, honest microcopy, continue gated on the
 * "I've stored it" checkbox. Used by sign-up, Setup, and key rotation.
 */
export function RecoveryKeyPanel({ recoveryKey, onContinue }: RecoveryKeyPanelProps) {
  const [saved, setSaved] = useState(false);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopyNote('Copied to clipboard.');
    } catch {
      setCopyNote('Copy failed — select the key and copy it manually.');
    }
  };

  const downloadKey = () => {
    const blob = new Blob([`${recoveryKey}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'ghostledger-recovery-key.txt';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="card"
      role="region"
      aria-labelledby="recovery-key-title"
      style={{ marginTop: '24px', maxWidth: '640px' }}
    >
      <h3 id="recovery-key-title" style={{ fontSize: '17px', fontWeight: '600', marginBottom: '8px' }}>
        Save your recovery key
      </h3>
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        Write it down or download it now. This key is shown exactly once — GhostLedger can never
        show it again.
      </p>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border)',
          borderRadius: '6px',
          padding: '14px 16px',
          marginBottom: '12px',
        }}
      >
        <code
          style={{
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: '15px',
            letterSpacing: '0.05em',
            color: 'var(--text-primary)',
            wordBreak: 'break-all',
          }}
        >
          {recoveryKey}
        </code>
        <span
          className="badge"
          style={{
            marginLeft: 'auto',
            flexShrink: 0,
            color: 'var(--warn)',
            border: '1px solid var(--warn)',
          }}
        >
          shown once
        </span>
      </div>

      <div style={{ display: 'flex', gap: '12px', marginBottom: '16px' }}>
        <button type="button" className="btn btn-secondary" onClick={() => void copyKey()}>
          Copy key
        </button>
        <button type="button" className="btn btn-secondary" onClick={downloadKey}>
          Download
        </button>
      </div>

      {copyNote && (
        <p role="status" style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
          {copyNote}
        </p>
      )}

      <p style={{ fontSize: '13px', color: 'var(--danger-text)', marginBottom: '16px' }}>
        If you lose both your password and this key, your vault cannot be opened — by design.
      </p>

      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', marginBottom: '16px' }}>
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          style={{ width: '16px', height: '16px' }}
        />
        I&apos;ve stored it somewhere safe
      </label>

      <button
        type="button"
        className="btn btn-primary"
        disabled={!saved}
        aria-disabled={!saved}
        onClick={onContinue}
      >
        Continue
      </button>
    </div>
  );
}
