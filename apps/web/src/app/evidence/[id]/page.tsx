import { notFound } from 'next/navigation';
import { loadBrokerSpec } from '@/lib/broker-loader';
import { getVaultStatus } from '@/actions/vault';
import { getVault } from '@/lib/vault-instance';
import { VaultUnlockModal } from '@/components/VaultUnlockModal';
import Link from 'next/link';

export default async function EvidencePage({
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
  const record = vault.getBrokerRecord(id);
  const evidenceList = record ? vault.getEvidenceForRecord(record.id) : [];

  return (
    <div>
      <div style={{ marginBottom: '20px' }}>
        <Link href="/" style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
          ← Back to Dashboard
        </Link>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: '700', marginBottom: '4px' }}>
            Removal Evidence: {spec.name}
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
            Current State: <strong style={{ color: 'var(--text-primary)' }}>{record?.state.toUpperCase() ?? 'NONE'}</strong>
          </p>
        </div>

        {record?.notes && (
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', maxWidth: '400px', textAlign: 'right' }}>
            {record.notes}
          </div>
        )}
      </div>

      {evidenceList.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '40px' }}>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '16px' }}>
            No screenshots have been captured for this broker yet. Run a scan or start removal to capture evidence.
          </p>
          <Link href={`/broker/${spec.id}`} className="btn btn-primary">
            Launch Removal
          </Link>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px' }}>
          {evidenceList.map((ev) => (
            <div key={ev.id} className="card" style={{ padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <span className="badge badge-blue">{ev.kind.replace('_', ' ')}</span>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {new Date(ev.taken_at).toLocaleString()}
                </span>
              </div>

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/evidence/${ev.file_path}`}
                alt={`${ev.kind} evidence`}
                style={{
                  width: '100%',
                  height: '240px',
                  objectFit: 'cover',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  marginBottom: '12px',
                }}
              />

              <div style={{ fontSize: '11px', color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                File: {ev.file_path}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
