'use client';

import { useState, useEffect } from 'react';
import { startOptOutSession, getSessionStatus, submitHumanAction } from '@/actions/optout';
import { PauseModal } from './PauseModal';
import Link from 'next/link';

interface OptOutRunnerProps {
  brokerId: string;
  brokerName: string;
  optOutType: string;
}

export function OptOutRunner({ brokerId, brokerName, optOutType }: OptOutRunnerProps) {
  const [profileUrl, setProfileUrl] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string>('idle');
  const [pauseData, setPauseData] = useState<{
    reason: string;
    instruction: string;
    screenshotFilename: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [urlRevealed, setUrlRevealed] = useState(false);

  // Poll session status while running or paused
  useEffect(() => {
    if (!sessionId || sessionStatus === 'completed' || sessionStatus === 'aborted' || sessionStatus === 'error') {
      return;
    }

    const interval = setInterval(async () => {
      try {
        const res = await getSessionStatus(sessionId);
        setSessionStatus(res.status);
        if (res.pauseContext) {
          setPauseData(res.pauseContext);
        } else {
          setPauseData(null);
        }
        if (res.error) {
          setError(res.error);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Polling error');
      }
    }, 600);

    return () => clearInterval(interval);
  }, [sessionId, sessionStatus]);

  const handleStart = async () => {
    setError(null);
    setSessionStatus('starting');
    try {
      const res = await startOptOutSession(brokerId, profileUrl || undefined);
      if (res.error) {
        setError(res.error);
        setSessionStatus('error');
      } else {
        setSessionId(res.sessionId);
        setSessionStatus('running');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to launch runner');
      setSessionStatus('error');
    }
  };

  const handleHumanAction = async (action: 'continue' | 'abort') => {
    if (!sessionId) return;
    setActionLoading(true);
    try {
      await submitHumanAction(sessionId, action);
      if (action === 'abort') {
        setSessionStatus('aborted');
        // Abort closes the pause gate (§4.7 Esc = Abort; the run stops).
        setPauseData(null);
      } else {
        setSessionStatus('running');
        setPauseData(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Action submission error');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div>
      {pauseData && (
        <PauseModal
          reason={pauseData.reason}
          instruction={pauseData.instruction}
          screenshotFilename={pauseData.screenshotFilename}
          onAction={handleHumanAction}
          loading={actionLoading}
        />
      )}

      <div className="card">
        <div className="form-group">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label htmlFor="profileUrl">Profile URL</label>
            <button
              type="button"
              className="pill"
              aria-pressed={urlRevealed}
              onClick={() => setUrlRevealed((v) => !v)}
            >
              Reveal
            </button>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              id="profileUrl"
              type={urlRevealed ? 'url' : 'password'}
              className="form-input"
              value={profileUrl}
              onChange={(e) => setProfileUrl(e.target.value)}
              placeholder="https://www.spokeo.com/profile/••••••••"
              disabled={sessionStatus === 'running' || sessionStatus === 'paused'}
            />
          </div>
        </div>

        {error && (
          <div
            role="status"
            aria-live="polite"
            style={{
              padding: '12px',
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border)',
              color: 'var(--danger-text)',
              borderRadius: '6px',
              marginBottom: '16px',
              fontSize: '14px',
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          {sessionStatus === 'idle' || sessionStatus === 'error' || sessionStatus === 'aborted' ? (
            <button className="btn btn-primary" onClick={handleStart}>
              Launch Assisted Removal
            </button>
          ) : sessionStatus === 'running' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span className="badge badge-amber">RUNNING IN BROWSER</span>
              <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Automating steps...</span>
            </div>
          ) : sessionStatus === 'paused' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span className="badge badge-blue">AWAITING YOU IN BROWSER</span>
              <span style={{ fontSize: '13px', color: 'var(--text-primary)' }}>See verification dialog</span>
            </div>
          ) : sessionStatus === 'completed' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <span className="badge badge-green">COMPLETED</span>
              <Link href="/" className="btn btn-secondary">
                Return to Dashboard
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
