import type { Metadata } from 'next';
import { SignupForm } from './SignupForm';

// Prerendering bakes the HTML at build time, so Next can't stamp the
// per-request CSP nonce onto the inline RSC scripts and hydration dies
// (HARDENING-AUDIT.md P1-6). Render per request, like every other page.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sign up · GhostLedger',
};

export default function SignupPage() {
  return (
    <div style={{ padding: '40px 24px', maxWidth: '720px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '24px', fontWeight: '700', marginBottom: '8px' }}>
        Create your GhostLedger account
      </h1>
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '32px' }}>
        Credentials never leave this device — nothing is uploaded, ever.
      </p>
      <SignupForm />
    </div>
  );
}
