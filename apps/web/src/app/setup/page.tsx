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
        <h1 style={{ fontSize: '24px', fontWeight: '700', marginBottom: '4px' }}>Profile & Vault Configuration</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
          This data is stored encrypted strictly on your machine. It is used exclusively to populate opt-out requests in the local browser runner.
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
