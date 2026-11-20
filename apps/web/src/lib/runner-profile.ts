import type { Profile, Vault } from '@ghostledger/core';
import type { RunnerProfile } from '@ghostledger/runner';

/**
 * Builds the runner-facing profile from the encrypted vault.
 * The email comes from the vault (required by Profile schema) — never a
 * hardcoded placeholder.
 */
export function buildRunnerProfile(
  vault: Vault,
  profile: Profile,
  profileUrl?: string,
): RunnerProfile {
  const addresses = vault.getAddresses();
  const phones = vault.getPhones();
  const primaryAddress = addresses.find((a) => a.is_current) ?? addresses[0];
  const primaryPhone = phones[0];

  return {
    name_first: profile.name_first,
    name_last: profile.name_last,
    city: primaryAddress?.city ?? 'Unknown',
    state: primaryAddress?.state ?? 'US',
    email: profile.email,
    phone: primaryPhone?.number,
    profile_url: profileUrl,
    dob_year: profile.dob_year,
    dob_month: profile.dob_month,
    dob_day: profile.dob_day,
  };
}
