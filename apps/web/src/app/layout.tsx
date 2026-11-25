import type { Metadata } from 'next';
import './globals.css';
import Link from 'next/link';
import { getVaultStatus } from '@/actions/vault';
import { LockVaultButton } from '@/components/LockVaultButton';

export const metadata: Metadata = {
  title: 'GhostLedger — Local-First Privacy Vault',
  description: 'Local-first personal information removal from data brokers with cryptographic privacy and verified before/after evidence.',
};

function ShieldMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 2.5 4.5 5.5v6c0 4.6 3.2 8.4 7.5 10 4.3-1.6 7.5-5.4 7.5-10v-6L12 2.5Z"
        stroke="var(--accent)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="m8.8 12 2.2 2.2 4.2-4.6" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

async function AppHeader({ isLocked }: { isLocked: boolean }) {
  return (
    <header
      style={{
        borderBottom: '1px solid var(--border)',
        background: 'var(--bg-surface)',
        height: '64px',
        display: 'flex',
        alignItems: 'center',
        padding: '0 20px',
      }}
    >
      <div
        className="container"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0',
          width: '100%',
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
            <ShieldMark />
            GhostLedger
          </Link>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              padding: '2px 8px',
              borderRadius: '4px',
              border: '1px solid var(--border)',
            }}
          >
            Local Encrypted Vault • Zero Server Egress
          </span>
        </div>

        <nav style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
          <Link href="/" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
            Dashboard
          </Link>
          <Link href="/setup" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
            Profile &amp; Vault
          </Link>
          <Link href="/profile" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
            Profile
          </Link>
          <Link href="/signin" style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
            Sign in
          </Link>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: isLocked ? 'var(--warn)' : 'var(--ok)',
              }}
            />
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
              {isLocked ? 'Locked' : 'Unlocked'}
            </span>
          </div>

          <LockVaultButton />
        </nav>
      </div>
    </header>
  );
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const vaultStatus = await getVaultStatus();

  return (
    <html lang="en">
      <body>
        {/* WCAG 2.2 AA 2.4.1: first tabbable element, off-screen until focused. */}
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        <AppHeader isLocked={vaultStatus.isLocked} />
        {/* tabIndex -1 so the skip link can move focus here (not tabbable). */}
        <main id="main" tabIndex={-1} className="container">
          {children}
        </main>
      </body>
    </html>
  );
}
