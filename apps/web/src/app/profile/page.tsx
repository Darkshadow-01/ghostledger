import type { Address, Phone, Profile } from '@ghostledger/core';
import { getVaultStatus, getProfileData } from '@/actions/vault';
import { getAccountStatus } from '@/actions/account';
import { AccountSection } from '@/components/AccountSection';
import { AccountCorruptedReset } from '@/components/AccountCorruptedReset';
import { ProfileForm } from '@/components/ProfileForm';

// Reads live vault/account state — must render per request, never prerender.
export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'User Profile · GhostLedger',
};

export default async function ProfilePage() {
  const [vaultStatus, account] = await Promise.all([getVaultStatus(), getAccountStatus()]);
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
        <h1 style={{ fontSize: '28px', fontWeight: '700', marginBottom: '4px' }}>User Profile</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
          Your account and profile stay on this device. Nothing is uploaded.
        </p>
        <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginTop: '4px' }}>
          Fields are masked until you select Reveal.
        </p>
      </div>

      {account.exists && account.email && <AccountSection email={account.email} />}
      {/* Damaged account file has no email to render an AccountSection from,
          but the typed-DELETE reset must still be reachable (P1-5). */}
      {account.corrupted && <AccountCorruptedReset />}

      <h2 style={{ fontSize: '19px', fontWeight: '700', marginBottom: '16px' }}>Local data</h2>
      <ProfileForm
        initialProfile={profile}
        initialAddresses={addresses}
        initialPhones={phones}
        isLocked={vaultStatus.isLocked}
      />
    </div>
  );
}
