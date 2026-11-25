import type { Metadata } from 'next';
import { SigninForm } from './SigninForm';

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
