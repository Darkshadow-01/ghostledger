'use client';

interface PauseModalProps {
  reason: string;
  instruction: string;
  screenshotFilename: string;
  onAction: (action: 'continue' | 'abort') => void;
  loading: boolean;
}

export function PauseModal({
  reason,
  instruction,
  screenshotFilename,
  onAction,
  loading,
}: PauseModalProps) {
  const getReasonBadge = (r: string) => {
    switch (r) {
      case 'captcha':
        return { label: 'CAPTCHA REQUIRED', color: 'var(--accent-red)' };
      case 'identity_verification':
        return { label: 'IDENTITY / PHONE VERIFICATION', color: 'var(--accent-amber)' };
      case 'final_submit':
        return { label: 'CONFIRM FINAL SUBMIT', color: 'var(--accent-blue)' };
      case 'email_check':
        return { label: 'VERIFY EMAIL LINK', color: 'var(--accent-green)' };
      default:
        return { label: 'HUMAN ACTION REQUIRED', color: 'var(--accent-blue)' };
    }
  };

  const badge = getReasonBadge(reason);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.8)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '20px',
      }}
    >
      <div
        className="card"
        style={{
          maxWidth: '560px',
          width: '100%',
          background: 'var(--bg-surface)',
          borderColor: badge.color,
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <span
            style={{
              fontSize: '11px',
              fontWeight: '700',
              padding: '3px 8px',
              borderRadius: '4px',
              background: '#1e293b',
              color: badge.color,
              border: `1px solid ${badge.color}`,
              letterSpacing: '0.5px',
            }}
          >
            {badge.label}
          </span>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Headed Browser Gate</span>
        </div>

        <h3 style={{ fontSize: '18px', fontWeight: '700', marginBottom: '12px' }}>
          Action Needed in Browser Window
        </h3>

        <div
          style={{
            background: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-color)',
            padding: '14px 16px',
            borderRadius: '6px',
            fontSize: '14px',
            lineHeight: 1.6,
            marginBottom: '16px',
            color: 'var(--text-primary)',
          }}
        >
          {instruction}
        </div>

        {screenshotFilename && (
          <div style={{ marginBottom: '20px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px' }}>
              Snapshot before pause:
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/evidence/${screenshotFilename}`}
              alt="Snapshot before pause"
              style={{
                width: '100%',
                maxHeight: '220px',
                objectFit: 'cover',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
              }}
            />
          </div>
        )}

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
          <button
            className="btn btn-secondary"
            disabled={loading}
            onClick={() => onAction('abort')}
          >
            Abort / Cancel
          </button>

          <button
            className="btn btn-primary"
            style={{ background: 'var(--accent-green)', color: '#031c0e' }}
            disabled={loading}
            onClick={() => onAction('continue')}
          >
            {loading ? 'Resuming Runner...' : 'Continue (I have completed this step)'}
          </button>
        </div>
      </div>
    </div>
  );
}
