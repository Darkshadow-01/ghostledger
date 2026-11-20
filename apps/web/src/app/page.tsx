import { getVaultStatus } from '@/actions/vault';
import { getBrokersWithStatus } from '@/actions/scan';
import { BrokerTable } from '@/components/BrokerTable';
import { VaultUnlockModal } from '@/components/VaultUnlockModal';
import Link from 'next/link';

// Vault state is process-local and changes at runtime — a prerendered
// snapshot would freeze the build-time (locked) view of the dashboard.
export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const vaultStatus = await getVaultStatus();

  if (vaultStatus.isLocked) {
    return <VaultUnlockModal />;
  }

  const brokers = await getBrokersWithStatus();

  const totalBrokers = brokers.length;
  const exposed = brokers.filter((b) => b.record?.state === 'found' || b.record?.state === 'reappeared').length;
  const inProgress = brokers.filter((b) => b.record?.state === 'submitted' || b.record?.state === 'awaiting_email').length;
  const removed = brokers.filter((b) => b.record?.state === 'confirmed_removed').length;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: '700', marginBottom: '4px' }}>Removal Dashboard</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
            Encrypted local vault · Zero data exfiltration · Human-in-the-loop verification
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: '12px', marginTop: '4px' }}>
            Export My Data downloads your vault as an unencrypted ZIP — anyone with
            the file can read it, so store it securely.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '12px' }}>
          <Link href="/setup" className="btn btn-secondary">
            ⚙️ Edit Profile
          </Link>
          <a href="/api/export" download className="btn btn-secondary">
            Export My Data
          </a>
        </div>
      </div>

      {/* Metrics Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '16px',
          marginBottom: '28px',
        }}
      >
        <div className="card" style={{ padding: '20px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px' }}>TOTAL BROKERS</div>
          <div style={{ fontSize: '28px', fontWeight: '700' }}>{totalBrokers}</div>
        </div>

        <div className="card" style={{ padding: '20px' }}>
          <div style={{ fontSize: '12px', color: 'var(--accent-red)', marginBottom: '6px' }}>EXPOSED LISTINGS</div>
          <div style={{ fontSize: '28px', fontWeight: '700', color: 'var(--accent-red)' }}>{exposed}</div>
        </div>

        <div className="card" style={{ padding: '20px' }}>
          <div style={{ fontSize: '12px', color: 'var(--accent-amber)', marginBottom: '6px' }}>IN PROGRESS</div>
          <div style={{ fontSize: '28px', fontWeight: '700', color: 'var(--accent-amber)' }}>{inProgress}</div>
        </div>

        <div className="card" style={{ padding: '20px' }}>
          <div style={{ fontSize: '12px', color: 'var(--accent-green)', marginBottom: '6px' }}>VERIFIED REMOVED</div>
          <div style={{ fontSize: '28px', fontWeight: '700', color: 'var(--accent-green)' }}>{removed}</div>
        </div>
      </div>

      {/* Broker Removal Table */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <h2 style={{ fontSize: '16px', fontWeight: '600' }}>Tracked Data Brokers</h2>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Headed Playwright Automation</span>
        </div>
        <BrokerTable brokers={brokers} isLocked={false} />
      </div>
    </div>
  );
}
