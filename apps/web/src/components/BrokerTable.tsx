'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import type { BrokerListItem } from '@/actions/scan';
import { startBrokerScan, getBrokersWithStatus } from '@/actions/scan';
import { getSessionStatus, submitHumanAction, markEmailConfirmed } from '@/actions/optout';
import type { SessionStatus } from '@/lib/sessions';
import { PauseModal } from './PauseModal';

interface BrokerTableProps {
  brokers: BrokerListItem[];
  isLocked: boolean;
}

type ScanStatus = SessionStatus | 'idle';

interface ScanPauseData {
  reason: string;
  instruction: string;
  screenshotFilename: string;
}

export function BrokerTable({ brokers: initialBrokers, isLocked }: BrokerTableProps) {
  const [brokers, setBrokers] = useState(initialBrokers);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [scanningBrokerId, setScanningBrokerId] = useState<string | null>(null);
  const [scanSessionId, setScanSessionId] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<ScanStatus>('idle');
  const [pauseData, setPauseData] = useState<ScanPauseData | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [ledger, setLedger] = useState<{ ok: boolean; entries: number } | null>(null);
  const [dueOnly, setDueOnly] = useState(false);

  /** Re-fetch the ledger badge — scans/confirms append audit rows. Decorative: a failed fetch just leaves the badge as-is. */
  const refreshLedger = () => {
    if (isLocked) return;
    fetch('/api/ledger')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok: boolean; entries: number } | null) => {
        if (d) setLedger(d);
      })
      .catch(() => undefined);
  };

  // Ledger status badge on mount / unlock.
  useEffect(() => {
    refreshLedger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLocked]);

  // Poll scan session status while running or paused
  useEffect(() => {
    if (!scanSessionId || scanStatus === 'completed' || scanStatus === 'aborted' || scanStatus === 'error') {
      return;
    }

    const interval = setInterval(async () => {
      try {
        const res = await getSessionStatus(scanSessionId);
        setScanStatus(res.status);
        setPauseData(res.pauseContext ?? null);
        await settleScan(res.status, res.state, res.error, res.brokerId);
      } catch (err: unknown) {
        setStatusMessage(`Scan polling failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }, 600);

    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanSessionId, scanStatus]);

  /** Refresh rows from the vault and stop polling on terminal status. */
  const settleScan = async (
    status: ScanStatus,
    state?: string,
    error?: string,
    brokerId?: string,
  ) => {
    if (status !== 'completed' && status !== 'aborted' && status !== 'error') return;
    setScanSessionId(null);
    setScanningBrokerId(null);
    setBrokers(await getBrokersWithStatus());
    refreshLedger();
    if (status === 'completed') {
      setStatusMessage(`Scan complete: listing status is "${state ?? 'unknown'}".`);
    } else if (status === 'aborted') {
      setStatusMessage(`Scan aborted for ${brokerId ?? 'broker'} — state unchanged.`);
    } else {
      setStatusMessage(`Scan error: ${error ?? 'unknown error'}`);
    }
  };

  const handleScan = async (brokerId: string) => {
    setStatusMessage(`Scanning ${brokerId}...`);
    setPauseData(null);
    try {
      const res = await startBrokerScan(brokerId);
      if (res.error) {
        setStatusMessage(`Scan error: ${res.error}`);
        return;
      }
      setScanningBrokerId(brokerId);
      setScanSessionId(res.sessionId);
      setScanStatus('running');
    } catch (err: unknown) {
      setStatusMessage(`Scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleHumanAction = async (action: 'continue' | 'abort') => {
    if (!scanSessionId) return;
    setActionLoading(true);
    try {
      const res = await submitHumanAction(scanSessionId, action);
      if (!res.success) {
        setStatusMessage(`Pause action failed: ${res.error ?? 'unknown error'}`);
        return;
      }
      // Keep polling either way: 'abort' still needs the runner to shut down.
      setStatusMessage(action === 'abort' ? 'Aborting scan...' : 'Resuming scan...');
      setScanStatus('running');
      setPauseData(null);
    } catch (err: unknown) {
      setStatusMessage(`Pause action failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmEmail = async (brokerId: string) => {
    try {
      const res = await markEmailConfirmed(brokerId);
      if (!res.success) {
        setStatusMessage(res.error ?? 'Failed to confirm removal.');
        return;
      }
      setBrokers(await getBrokersWithStatus());
      refreshLedger();
      setStatusMessage(`Confirmed removal for ${brokerId}!`);
    } catch (err: unknown) {
      setStatusMessage(`Confirm failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const getBadgeClass = (state?: string) => {
    switch (state) {
      case 'found':
      case 'reappeared':
        return 'badge badge-red';
      case 'submitted':
        return 'badge badge-amber';
      case 'awaiting_email':
        return 'badge badge-blue';
      case 'confirmed_removed':
        return 'badge badge-green';
      default:
        return 'badge badge-gray';
    }
  };

  const isScanningAny = scanningBrokerId !== null;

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

      {statusMessage && (
        <div
          style={{
            background: '#1e293b',
            border: '1px solid #334155',
            padding: '10px 16px',
            borderRadius: '6px',
            marginBottom: '16px',
            fontSize: '14px',
            color: 'var(--text-primary)',
          }}
        >
          {statusMessage}
        </div>
      )}

      <div
        data-testid="due-filter"
        style={{ marginBottom: '12px', fontSize: '13px', color: 'var(--text-secondary)' }}
      >
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={dueOnly}
            onChange={(e) => setDueOnly(e.target.checked)}
          />
          Due for Recheck only
        </label>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>BROKER</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>TYPE</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>STATUS</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>EVIDENCE</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600', textAlign: 'right' }}>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {brokers.filter((item) => !dueOnly || item.dueForRecheck).map((item) => {
              const state = item.record?.state ?? 'not_scanned';
              const isScanning = scanningBrokerId === item.spec.id;

              return (
                <tr
                  key={item.spec.id}
                  style={{
                    borderBottom: '1px solid var(--border-color)',
                    transition: 'background 0.1s',
                  }}
                >
                  <td style={{ padding: '16px' }}>
                    <div style={{ fontWeight: '600', fontSize: '15px' }}>{item.spec.name}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{item.spec.url_base}</div>
                  </td>

                  <td style={{ padding: '16px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        background: '#1e293b',
                        color: '#94a3b8',
                        padding: '3px 8px',
                        borderRadius: '4px',
                        textTransform: 'uppercase',
                      }}
                    >
                      {item.spec.opt_out_type}
                    </span>
                  </td>

                  <td style={{ padding: '16px' }}>
                    <span className={getBadgeClass(item.record?.state)}>
                      {item.record?.state ? item.record.state.replace('_', ' ') : 'NOT SCANNED'}
                    </span>
                    {item.dueForRecheck && (
                      <span
                        data-testid="recheck-due-badge"
                        className="badge badge-amber"
                        style={{ marginLeft: '6px' }}
                      >
                        Due for Recheck
                      </span>
                    )}
                  </td>

                  <td style={{ padding: '16px' }}>
                    {item.latestEvidence ? (
                      <Link
                        href={`/evidence/${item.spec.id}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12px',
                        }}
                      >
                        📸 View Evidence
                      </Link>
                    ) : (
                      <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>None yet</span>
                    )}
                  </td>

                  <td style={{ padding: '16px', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '8px' }}>
                      <button
                        className="btn btn-secondary"
                        style={{ padding: '6px 12px', fontSize: '13px' }}
                        disabled={isLocked || isScanningAny}
                        onClick={() => handleScan(item.spec.id)}
                      >
                        {isScanning ? 'Scanning...' : 'Scan'}
                      </button>

                      {state === 'awaiting_email' ? (
                        <button
                          className="btn btn-primary"
                          style={{ padding: '6px 12px', fontSize: '13px', background: 'var(--accent-green)' }}
                          onClick={() => handleConfirmEmail(item.spec.id)}
                        >
                          Verify Email
                        </button>
                      ) : (
                        <Link
                          href={`/broker/${item.spec.id}`}
                          className="btn btn-primary"
                          style={{ padding: '6px 12px', fontSize: '13px' }}
                        >
                          Opt-Out
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {ledger && (
        <div
          data-testid="ledger-badge"
          style={{
            marginTop: '12px',
            fontSize: '12px',
            color: ledger.ok ? 'var(--accent-green, #4ade80)' : '#f87171',
            textAlign: 'right',
          }}
        >
          {ledger.ok ? `Ledger verified (${ledger.entries})` : 'Ledger integrity BROKEN'}
        </div>
      )}
    </div>
  );
}
