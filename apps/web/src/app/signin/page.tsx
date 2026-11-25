import type { Metadata } from 'next';
import { SigninForm } from './SigninForm';

// Prerendering bakes the HTML at build time, so Next can't stamp the
// per-request CSP nonce onto the inline RSC scripts and hydration dies
// (HARDENING-AUDIT.md P1-6). Render per request, like every other page.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sign in · GhostLedger',
};

export default function SigninPage() {
  return (
    <div style={{ padding: '40px 24px', maxWidth: '720px', margin: '0 auto' }}>
      <SigninForm />
    </div>
  );
}
