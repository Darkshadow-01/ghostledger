import { getVaultStatus } from '@/actions/vault';
import { getBrokersWithStatus } from '@/actions/scan';
import { BrokerTable } from '@/components/BrokerTable';
import { VaultUnlockModal } from '@/components/VaultUnlockModal';
import Link from 'next/link';

// Vault state is process-local and changes at runtime — a prerendered
// snapshot would freeze the build-time (locked) view of the dashboard.
export const dynamic = 'force-dynamic';

interface KpiDef {
  label: string;
  value: number;
  labelColor: string;
  valueColor: string;
}

export default async function DashboardPage() {
  const vaultStatus = await getVaultStatus();

  if (vaultStatus.isLocked) {
    return <VaultUnlockModal />;
  }

  const brokers = await getBrokersWithStatus();

  const kpis: KpiDef[] = [
    {
      label: 'Total Brokers',
      value: brokers.length,
      labelColor: 'var(--text-secondary)',
      valueColor: 'var(--text-primary)',
    },
    {
      label: 'Action Needed',
      value: brokers.filter((b) => b.record?.state === 'found' || b.record?.state === 'reappeared').length,
      labelColor: 'var(--danger-text)',
      valueColor: 'var(--danger-text)',
    },
    {
      label: 'Due for Recheck',
      value: brokers.filter((b) => b.dueForRecheck).length,
      labelColor: 'var(--warn)',
      valueColor: 'var(--warn)',
    },
    {
      label: 'Confirmed Removed',
      value: brokers.filter((b) => b.record?.state === 'confirmed_removed').length,
      labelColor: 'var(--ok)',
      valueColor: 'var(--ok)',
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '28px', fontWeight: '700', marginBottom: '4px' }}>Removal Dashboard</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
            Encrypted local vault · Zero data exfiltration · Human-in-the-loop verification
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: '12px', marginTop: '4px' }}>
            Export My Data downloads your vault as an unencrypted ZIP — anyone with
            the file can read it, so store it securely.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <Link
            href="/setup"
            className="btn"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border)',
              borderRadius: '8px',
              color: 'var(--text-primary)',
            }}
          >
            Edit Profile
          </Link>
          <a
            href="/api/export"
            download
            className="btn"
            style={{
              background: 'var(--bg-elevated)',
              border: '1px solid var(--accent)',
              borderRadius: '8px',
              color: 'var(--accent)',
            }}
          >
            Export My Data
          </a>
        </div>
      </div>

      {/* KPI strip — one card, four cells, 1px dividers (design 02) */}
      <div
        className="card"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          padding: 0,
          overflow: 'hidden',
          marginBottom: '32px',
        }}
      >
        {kpis.map((kpi, i) => (
          <div
            key={kpi.label}
            style={{
              padding: '24px',
              borderLeft: i === 0 ? 'none' : '1px solid var(--border)',
            }}
          >
            <div style={{ fontSize: '13px', color: kpi.labelColor, marginBottom: '6px' }}>{kpi.label}</div>
            <div style={{ fontSize: '28px', fontWeight: '700', color: kpi.valueColor }}>{kpi.value}</div>
          </div>
        ))}
      </div>

      {/* Broker table card — head/toolbar/footer render inside BrokerTable (client state) */}
      <div className="card" style={{ padding: 0 }}>
        <BrokerTable brokers={brokers} isLocked={false} />
      </div>
    </div>
  );
}
