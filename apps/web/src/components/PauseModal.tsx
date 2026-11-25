'use client';

import { useModalFocus } from '@/lib/useModalFocus';

interface PauseModalProps {
  reason: string;
  instruction: string;
  screenshotFilename: string;
  onAction: (action: 'continue' | 'abort') => void;
  loading: boolean;
}

/** Design 05 copy per pause reason — sentence case (§4.8). */
const PAUSE_COPY: Record<string, { title: string; body: string }> = {
  captcha: {
    title: 'Captcha required',
    body: 'A CAPTCHA blocked the opt-out form. Solve it in the opened browser window, then continue the run — GhostLedger never solves challenges for you.',
  },
  identity_verification: {
    title: 'Identity / phone verification',
    body: 'The broker asked for identity or phone verification. Complete it in the opened browser window, then continue the run.',
  },
  final_submit: {
    title: 'Confirm final submit',
    body: 'The form is filled and ready. Review it in the opened browser window, then continue — GhostLedger never submits for you.',
  },
  email_check: {
    title: 'Verify email link',
    body: 'The broker sent a confirmation link to your inbox. Open it, then continue the run.',
  },
};

const DEFAULT_PAUSE_COPY = {
  title: 'Human action required',
  body: 'GhostLedger paused so you can complete this step in the opened browser window. Continue when it is done.',
};

/** `8f2a1b3c-…-pause.png` → `8f2a…-pause.png` (design shape, zero PII either way). */
function shortEvidenceName(file: string): string {
  const lastDash = file.lastIndexOf('-');
  return file.length > 16 && lastDash > 0 ? `${file.slice(0, 4)}…${file.slice(lastDash)}` : file;
}

export function PauseModal({
  reason,
  instruction,
  screenshotFilename,
  onAction,
  loading,
}: PauseModalProps) {
  const copy = PAUSE_COPY[reason] ?? DEFAULT_PAUSE_COPY;
  // §4.7: Esc closes Pause — via abort, so the run stops and nothing is submitted.
  const containerRef = useModalFocus(() => {
    if (!loading) onAction('abort');
  });

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <div ref={containerRef} tabIndex={-1} className="modal-card">
        <h2 id="pause-title" style={{ fontSize: '17px', fontWeight: '700', marginBottom: '8px' }}>
          {copy.title}
        </h2>
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
          {copy.body}
        </p>

        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'rgba(245, 158, 11, 0.08)',
            borderRadius: '6px',
            padding: '12px 14px',
            fontSize: '13px',
            color: 'var(--text-primary)',
            marginBottom: '16px',
          }}
        >
          {instruction}
        </div>

        {screenshotFilename && (
          <div style={{ marginBottom: '16px' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/evidence/${screenshotFilename}`}
              alt="Pause screenshot"
              style={{
                width: '100%',
                maxHeight: '220px',
                objectFit: 'cover',
                borderRadius: '6px',
                border: '1px solid var(--border)',
              }}
            />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: '12px',
                marginTop: '6px',
                fontSize: '12px',
                color: 'var(--text-muted)',
              }}
            >
              <span>{shortEvidenceName(screenshotFilename)}</span>
              <span>evidence · never uploaded</span>
            </div>
          </div>
        )}

        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '20px' }}>
          Progress is announced via aria-live=&quot;polite&quot; — no focus steal mid-scan.
        </p>

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={loading}
            onClick={() => onAction('abort')}
          >
            Abort
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={loading}
            onClick={() => onAction('continue')}
          >
            {loading ? 'Resuming runner…' : 'Continue (I have completed this step)'}
          </button>
        </div>
      </div>
    </div>
  );
}
