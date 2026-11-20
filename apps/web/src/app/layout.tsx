import type { Metadata } from 'next';
import './globals.css';
import Link from 'next/link';
import { getVaultStatus } from '@/actions/vault';

export const metadata: Metadata = {
  title: 'GhostLedger — Local-First Privacy Vault',
  description: 'Local-first personal information removal from data brokers with cryptographic privacy and verified before/after evidence.',
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const vaultStatus = await getVaultStatus();

  return (
    <html lang="en">
      <body>
        <header
          style={{
            borderBottom: '1px solid var(--border-color)',
            background: 'var(--bg-surface)',
            padding: '12px 20px',
          }}
        >
          <div
            className="container"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <Link
                href="/"
                style={{
                  fontSize: '18px',
                  fontWeight: '700',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  textDecoration: 'none',
                }}
              >
                <span style={{ color: 'var(--accent-blue)' }}>🛡️</span>
                GhostLedger
              </Link>
              <span
                style={{
                  fontSize: '11px',
                  background: '#1e293b',
                  color: '#94a3b8',
                  padding: '2px 8px',
                  borderRadius: '4px',
                  border: '1px solid #334155',
                }}
              >
                LOCAL-FIRST VAULT
              </span>
            </div>

            <nav style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
              <Link href="/" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                Dashboard
              </Link>
              <Link href="/setup" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                Profile & Vault
              </Link>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    background: vaultStatus.isLocked ? 'var(--accent-amber)' : 'var(--accent-green)',
                  }}
                />
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  {vaultStatus.isLocked ? 'Locked' : 'Unlocked'}
                </span>
              </div>
            </nav>
          </div>
        </header>

        <main className="container">{children}</main>
      </body>
    </html>
  );
}
