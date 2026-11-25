import type { Address, Phone, Profile } from '@ghostledger/core';
import { getVaultStatus, getProfileData } from '@/actions/vault';
import { ProfileForm } from '@/components/ProfileForm';

// The setup form renders lock-state-dependent UI — must render per request,
// never from a build-time prerender (the vault does not exist at build).
export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  const vaultStatus = await getVaultStatus();
  let profile: Profile | null = null;
  let addresses: Address[] = [];
  let phones: Phone[] = [];

  if (!vaultStatus.isLocked) {
    const data = await getProfileData();
    profile = data.profile;
    addresses = data.addresses;
    phones = data.phones;
  }

  return (
    <div>
      <div style={{ marginBottom: '24px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: '700', marginBottom: '4px' }}>Setup &amp; Vault</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
          Your profile lives in an encrypted local vault. Nothing is uploaded, ever.
        </p>
        <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginTop: '4px' }}>
          Fields are masked by default — Reveal shows a value only when you ask.
        </p>
      </div>

      <ProfileForm
        initialProfile={profile}
        initialAddresses={addresses}
        initialPhones={phones}
        isLocked={vaultStatus.isLocked}
      />
    </div>
  );
}
