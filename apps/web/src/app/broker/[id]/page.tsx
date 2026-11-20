import { notFound } from 'next/navigation';
import { generateLegalNotice } from '@ghostledger/core';
import { loadBrokerSpec } from '@/lib/broker-loader';
import { getVaultStatus } from '@/actions/vault';
import { getVault } from '@/lib/vault-instance';
import { appClockNow } from '@/lib/clock';
import { VaultUnlockModal } from '@/components/VaultUnlockModal';
import { OptOutRunner } from '@/components/OptOutRunner';
import Link from 'next/link';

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
  const notice = record
    ? generateLegalNotice({ spec, record, profile: vault.getProfile(), now: appClockNow() })
    : null;

  return (
    <div>
      <div style={{ marginBottom: '20px' }}>
        <Link href="/" style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
          ← Back to Dashboard
        </Link>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' }}>
        <h1 style={{ fontSize: '24px', fontWeight: '700' }}>{spec.name}</h1>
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
          {spec.opt_out_type}
        </span>
      </div>

      <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '24px' }}>
        {spec.notes}
      </p>

      <OptOutRunner
        brokerId={spec.id}
        brokerName={spec.name}
        optOutType={spec.opt_out_type}
      />

      {record && (
        <div style={{ marginTop: '24px' }}>
          <a
            href={`/api/dossier?broker=${spec.id}`}
            className="btn btn-secondary"
            style={{ fontSize: '13px' }}
          >
            ⬇ Download Legal Evidence Dossier (PDF)
          </a>
        </div>
      )}

      {notice && (
        <div
          data-testid="statutory-notice"
          style={{
            marginTop: '16px',
            border: '1px solid #b45309',
            background: '#1c1917',
            borderRadius: '6px',
            padding: '16px',
          }}
        >
          <div style={{ fontWeight: '700', fontSize: '14px', marginBottom: '8px', color: '#fbbf24' }}>
            Statutory Notice — Overdue
          </div>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: '13px', color: 'var(--text-primary)', margin: 0 }}>
            {notice}
          </pre>
        </div>
      )}
    </div>
  );
}
