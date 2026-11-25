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

type FilterKey = 'all' | 'due' | 'action' | 'flight' | 'confirmed';

const matchesFilter = (item: BrokerListItem, filter: FilterKey): boolean => {
  const state = item.record?.state;
  switch (filter) {
    case 'due':
      return item.dueForRecheck;
    case 'action':
      return state === 'found' || state === 'reappeared';
    case 'flight':
      return state === 'submitted' || state === 'awaiting_email';
    case 'confirmed':
      return state === 'confirmed_removed';
    default:
      return true;
  }
};

/** Urgency order for the design's "sorted by urgency": exposed → due → in flight → done → untouched. */
const urgencyRank = (item: BrokerListItem): number => {
  const state = item.record?.state;
  if (state === 'found' || state === 'reappeared') return 0;
  if (item.dueForRecheck) return 1;
  if (state === 'submitted' || state === 'awaiting_email') return 2;
  if (state === 'confirmed_removed') return 3;
  return 4;
};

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
  const [filter, setFilter] = useState<FilterKey>('all');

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

  const visible = brokers
    .filter((item) => matchesFilter(item, filter))
    .sort((a, b) => urgencyRank(a) - urgencyRank(b));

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

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '18px 24px 14px',
        }}
      >
        <h2 style={{ fontSize: '17px', fontWeight: '600' }}>Tracked Data Brokers</h2>
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
          {visible.length} of {brokers.length} shown · sorted by urgency
        </span>
      </div>

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border)',
            padding: '10px 16px',
            borderRadius: '6px',
            margin: '0 24px 16px',
            fontSize: '14px',
            color: 'var(--text-primary)',
          }}
        >
          {statusMessage}
        </div>
      )}

      <div
        data-testid="filter-pills"
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px',
          padding: '0 24px 14px',
        }}
      >
        <button
          type="button"
          className="pill"
          aria-pressed={filter === 'all'}
          onClick={() => setFilter('all')}
        >
          All
        </button>
        <label className="pill" data-active={filter === 'due'} data-testid="due-filter">
          <input
            type="checkbox"
            checked={filter === 'due'}
            onChange={(e) => setFilter(e.target.checked ? 'due' : 'all')}
          />
          Due for Recheck
        </label>
        <button
          type="button"
          className="pill"
          aria-pressed={filter === 'action'}
          onClick={() => setFilter('action')}
        >
          Action Needed
        </button>
        <button
          type="button"
          className="pill"
          aria-pressed={filter === 'flight'}
          onClick={() => setFilter('flight')}
        >
          In Flight
        </button>
        <button
          type="button"
          className="pill"
          aria-pressed={filter === 'confirmed'}
          onClick={() => setFilter('confirmed')}
        >
          Confirmed
        </button>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>BROKER</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>TYPE</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>STATUS</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600' }}>EVIDENCE</th>
              <th style={{ padding: '12px 16px', fontSize: '13px', fontWeight: '600', textAlign: 'right' }}>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => {
              const state = item.record?.state ?? 'not_scanned';
              const isScanning = scanningBrokerId === item.spec.id;

              return (
                <tr
                  key={item.spec.id}
                  style={{
                    borderBottom: '1px solid var(--border)',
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
                        background: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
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
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          focusable="false"
                        >
                          <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" />
                          <circle cx="12" cy="13.5" r="3.2" />
                        </svg>
                        View Evidence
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
                          style={{ padding: '6px 12px', fontSize: '13px', background: 'var(--ok)' }}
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

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
          borderTop: '1px solid var(--border)',
          background: 'var(--bg-app)',
          padding: '12px 24px',
          fontSize: '12px',
          color: 'var(--text-muted)',
        }}
      >
        {ledger && (
          <span
            data-testid="ledger-badge"
            style={{ color: ledger.ok ? 'var(--ok)' : 'var(--danger-text)' }}
          >
            {ledger.ok
              ? `Ledger verified (${ledger.entries}) — hash-chained audit trail, verified locally`
              : 'Ledger integrity BROKEN'}
          </span>
        )}
        <span>Evidence retained on disk · never uploaded</span>
      </div>
    </div>
  );
}
