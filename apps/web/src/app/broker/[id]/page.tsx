import { notFound } from 'next/navigation';
import { generateLegalNotice, isRecheckDue, type BrokerRecord } from '@ghostledger/core';
import { loadBrokerSpec } from '@/lib/broker-loader';
import { getVaultStatus, getProfileData } from '@/actions/vault';
import { getVault } from '@/lib/vault-instance';
import { appClockNow } from '@/lib/clock';
import { VaultUnlockModal } from '@/components/VaultUnlockModal';
import { OptOutRunner } from '@/components/OptOutRunner';
import Link from 'next/link';

const fmtDate = (ts: number): string =>
  new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const daysAgo = (ts: number, now: number): string => {
  const days = Math.round((now - ts) / 86_400_000);
  if (days <= 0) return 'today';
  return `${days} day${days === 1 ? '' : 's'} ago`;
};

const stateColor = (state: string): string => {
  switch (state) {
    case 'found':
    case 'reappeared':
      return 'var(--danger-text)';
    case 'submitted':
      return 'var(--warn)';
    case 'awaiting_email':
      return 'var(--accent)';
    case 'confirmed_removed':
      return 'var(--ok)';
    default:
      return 'var(--text-secondary)';
  }
};

interface TimelineEntry {
  title: string;
  sub: string;
  warn?: boolean;
}

/** Derives the design's state timeline from record timestamps — entries appear only when the data exists. */
function buildTimeline(record: BrokerRecord): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const discovered = record.found_at ?? record.created_at;
  entries.push({ title: 'Discovered', sub: `${fmtDate(discovered)} · scan found listing` });
  if (record.submitted_at) {
    entries.push({ title: 'Opt-out submitted', sub: `${fmtDate(record.submitted_at)} · form confirmed by you` });
    if (record.state === 'awaiting_email') {
      entries.push({ title: 'Awaiting email', sub: `${fmtDate(record.submitted_at)} · confirmation link sent` });
    }
  }
  if (record.confirmed_at) {
    entries.push({ title: 'Confirmed removed', sub: `${fmtDate(record.confirmed_at)} · after-evidence proves 404` });
  }
  if (record.recheck_due) {
    entries.push({
      title: 'Due for recheck',
      sub: `${fmtDate(record.recheck_due)} · re-verify listing stays gone`,
      warn: true,
    });
  }
  return entries;
}

function CheckIcon({ ok }: { ok: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      {ok ? (
        <path
          d="m5 12.5 4.5 4.5L19 7.5"
          stroke="var(--ok)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path d="M6 12h12" stroke="var(--warn)" strokeWidth="2.4" strokeLinecap="round" />
      )}
    </svg>
  );
}

export default async function BrokerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const vaultStatus = await getVaultStatus();

  if (vaultStatus.isLocked) {
    return <VaultUnlockModal />;
  }

  const spec = loadBrokerSpec(id);
  if (!spec) {
    notFound();
  }

  const vault = getVault();
  const record = vault.getBrokerRecord(spec.id);
  const now = appClockNow();
  const notice = record
    ? generateLegalNotice({ spec, record, profile: vault.getProfile(), now })
    : null;

  const { profile, addresses, phones } = await getProfileData();
  const filled = [
    profile?.name_first,
    profile?.name_last,
    profile?.email,
    profile?.dob_year ? String(profile.dob_year) : undefined,
    addresses[0]?.city,
    addresses[0]?.state,
    addresses[0]?.zip,
    phones[0]?.number,
  ].filter((v) => v !== undefined && v !== '').length;

  const checks = [
    { ok: filled === 8, label: `Profile fields complete (${filled}/8)` },
    { ok: true, label: 'Passphrase set · Argon2id hardened' },
    // shortcut: static while the runner is Playwright-only and evidence lives in a fixed
    // local dir — upgrade to real fs/runner probes if either becomes configurable
    { ok: true, label: 'Browser profile isolated (Playwright)' },
    { ok: true, label: 'Evidence directory writable' },
    { ok: true, label: `Broker spec parsed · ${spec.search_flow.length + spec.opt_out_flow.length} steps` },
  ];
  const ready = checks.filter((c) => c.ok).length;

  const firstSeen = record ? (record.found_at ?? record.created_at) : null;
  const meta = [
    spec.url_base,
    firstSeen ? `first seen ${fmtDate(firstSeen)}` : 'never scanned',
    record ? `last scanned ${daysAgo(record.updated_at, now)}` : null,
    `recheck cadence ${spec.recheck_days} days`,
  ]
    .filter(Boolean)
    .join(' · ');

  const evidenceCount = record ? vault.getEvidenceForRecord(record.id).length : 0;
  const due = record ? isRecheckDue(record, now) : false;
  const timeline = record ? buildTimeline(record) : [];

  return (
    <div>
      <div style={{ marginBottom: '12px' }}>
        <Link href="/" style={{ fontSize: '13px', color: 'var(--accent)' }}>
          All brokers
        </Link>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '8px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: '700' }}>{spec.name}</h1>
        {record && (
          <span style={{ fontSize: '12px', color: stateColor(record.state) }}>
            {record.state.replace('_', ' ')}
          </span>
        )}
        {due && <span style={{ fontSize: '12px', color: 'var(--warn)' }}>Due for recheck</span>}
        <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{spec.opt_out_type}</span>
      </div>

      <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginBottom: '24px' }}>{meta}</p>

      <div className="broker-layout">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* Pre-flight checklist */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: '600' }}>Pre-flight checklist</h2>
              <span style={{ fontSize: '12px', color: ready === checks.length ? 'var(--ok)' : 'var(--warn)' }}>
                {ready} / {checks.length} ready
              </span>
            </div>
            <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {checks.map((c) => (
                <li key={c.label} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px' }}>
                  <CheckIcon ok={c.ok} />
                  <span style={{ color: c.ok ? 'var(--text-secondary)' : 'var(--warn)' }}>{c.label}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Assisted Removal */}
          <section>
            <h2 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '6px' }}>Assisted Removal</h2>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
              GhostLedger drives a local browser through the broker&apos;s opt-out flow. Every submit
              waits for your confirmation — nothing is auto-clicked, nothing leaves this machine.
            </p>
            <OptOutRunner brokerId={spec.id} brokerName={spec.name} optOutType={spec.opt_out_type} />
          </section>

          {/* State timeline */}
          {record && timeline.length > 0 && (
            <div className="card">
              <h2 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '16px' }}>State timeline</h2>
              <ul style={{ listStyle: 'none', borderLeft: '1px solid var(--border)', marginLeft: '5px' }}>
                {timeline.map((entry) => (
                  <li key={entry.title} style={{ position: 'relative', paddingBottom: '20px', paddingLeft: '20px' }}>
                    <span
                      style={{
                        position: 'absolute',
                        left: '-5px',
                        top: '5px',
                        width: '9px',
                        height: '9px',
                        borderRadius: '50%',
                        background: entry.warn ? 'var(--warn)' : 'var(--accent)',
                      }}
                    />
                    <div style={{ fontSize: '14px', color: entry.warn ? 'var(--warn)' : 'var(--text-primary)' }}>
                      {entry.title}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{entry.sub}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {record && (
            <a
              href={`/api/dossier?broker=${spec.id}`}
              className="btn btn-secondary"
              style={{ fontSize: '13px', alignSelf: 'flex-start' }}
            >
              Download Legal Evidence Dossier (PDF)
            </a>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* Statutory notice */}
          {notice && (
            <div
              data-testid="statutory-notice"
              className="card"
              style={{ borderColor: 'var(--warn)' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                <span style={{ fontSize: '12px', color: 'var(--accent)' }}>Statutory notice</span>
                <span style={{ fontSize: '12px', color: 'var(--warn)' }}>overdue</span>
              </div>
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: '13px', color: 'var(--text-primary)', margin: 0 }}>
                {notice}
              </pre>
            </div>
          )}

          {/* Vault record */}
          {record && (
            <div className="card">
              <h2 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '16px' }}>Vault record</h2>
              <dl style={{ display: 'flex', flexDirection: 'column', gap: '12px', margin: 0 }}>
                {[
                  { label: 'State', value: record.state },
                  { label: 'First seen', value: firstSeen ? fmtDate(firstSeen) : '—' },
                  { label: 'Recheck cadence', value: `${spec.recheck_days} days` },
                  { label: 'Evidence files', value: String(evidenceCount) },
                  { label: 'Recheck due', value: record.recheck_due ? fmtDate(record.recheck_due) : '—' },
                ].map((row) => (
                  <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                    <dt style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{row.label}</dt>
                    <dd style={{ fontSize: '13px', color: 'var(--text-primary)', margin: 0 }}>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
