'use client';

import { useState } from 'react';
import { saveProfileData, unlockVault, wipeAllData } from '@/actions/vault';
import { useRouter } from 'next/navigation';

interface ProfileFormProps {
  initialProfile: {
    name_first: string;
    name_last: string;
    name_middle?: string;
    email?: string;
    dob_year?: number;
    dob_month?: number;
    dob_day?: number;
  } | null;
  initialAddresses: Array<{
    city: string;
    state: string;
    zip?: string;
    street?: string;
    is_current: boolean;
  }>;
  initialPhones: Array<{
    number: string;
    label?: string;
  }>;
  isLocked: boolean;
}

export function ProfileForm({
  initialProfile,
  initialAddresses,
  initialPhones,
  isLocked,
}: ProfileFormProps) {
  const router = useRouter();

  const [passphrase, setPassphrase] = useState('');
  const [nameFirst, setNameFirst] = useState(initialProfile?.name_first ?? '');
  const [nameLast, setNameLast] = useState(initialProfile?.name_last ?? '');
  const [nameMiddle, setNameMiddle] = useState(initialProfile?.name_middle ?? '');
  const [email, setEmail] = useState(initialProfile?.email ?? '');
  const [dobYear, setDobYear] = useState(initialProfile?.dob_year ? String(initialProfile.dob_year) : '');
  const [city, setCity] = useState(initialAddresses[0]?.city ?? '');
  const [state, setState] = useState(initialAddresses[0]?.state ?? 'IL');
  const [zip, setZip] = useState(initialAddresses[0]?.zip ?? '');
  const [phone, setPhone] = useState(initialPhones[0]?.number ?? '');

  const [status, setStatus] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setStatus(null);
    setIsError(false);

    try {
      if (isLocked) {
        if (passphrase.length < 8) {
          throw new Error('Passphrase must be at least 8 characters long to initialize vault.');
        }
        const unlockRes = await unlockVault(passphrase);
        if (!unlockRes.success) {
          throw new Error(unlockRes.error ?? 'Unlock failed');
        }
      }

      const res = await saveProfileData({
        name_first: nameFirst,
        name_last: nameLast,
        name_middle: nameMiddle || undefined,
        email,
        dob_year: dobYear ? parseInt(dobYear, 10) : undefined,
        addresses: [
          {
            city,
            state,
            zip: zip || undefined,
            is_current: true,
          },
        ],
        phones: phone ? [{ number: phone }] : [],
      });

      if (res.success) {
        setStatus('Profile saved securely in local encrypted vault.');
        router.refresh();
      } else {
        setIsError(true);
        setStatus(res.error ?? 'Failed to save');
      }
    } catch (err: unknown) {
      setIsError(true);
      setStatus(err instanceof Error ? err.message : 'Error saving profile');
    } finally {
      setLoading(false);
    }
  };

  const handleWipe = async () => {
    if (!confirm('CRITICAL WARNING: This will permanently delete your encrypted vault and all local evidence screenshots. Are you absolutely sure?')) {
      return;
    }
    const wipePass = prompt('Enter your vault passphrase to confirm the wipe:');
    if (!wipePass) {
      return;
    }
    const res = await wipeAllData(wipePass);
    if (!res.success) {
      alert(res.error ?? 'Wipe failed. Nothing was deleted.');
      return;
    }
    alert('Vault and local data wiped successfully.');
    router.push('/');
    router.refresh();
  };

  return (
    <div style={{ maxWidth: '640px' }}>
      <form onSubmit={handleSave}>
        {isLocked && (
          <div className="card" style={{ marginBottom: '24px', borderColor: 'var(--accent-amber)' }}>
            <h3 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px', color: 'var(--accent-amber)' }}>
              Vault Passphrase Setup / Unlock
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
              Your passphrase derives the 256-bit encryption key via Argon2id. We never store this key.
            </p>
            <div className="form-group">
              <label htmlFor="passphrase">Passphrase (min 8 characters)</label>
              <input
                id="passphrase"
                type="password"
                className="form-input"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter passphrase"
                required={isLocked}
              />
            </div>
          </div>
        )}

        <div className="card" style={{ marginBottom: '24px' }}>
          <h3 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '16px' }}>Personal Identity</h3>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label htmlFor="nameFirst">First Name</label>
              <input
                id="nameFirst"
                type="text"
                className="form-input"
                value={nameFirst}
                onChange={(e) => setNameFirst(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="nameLast">Last Name</label>
              <input
                id="nameLast"
                type="text"
                className="form-input"
                value={nameLast}
                onChange={(e) => setNameLast(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="email">Email (used for broker confirmation links)</label>
            <input
              id="email"
              type="email"
              className="form-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label htmlFor="nameMiddle">Middle Name (optional)</label>
              <input
                id="nameMiddle"
                type="text"
                className="form-input"
                value={nameMiddle}
                onChange={(e) => setNameMiddle(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label htmlFor="dobYear">Birth Year</label>
              <input
                id="dobYear"
                type="number"
                className="form-input"
                value={dobYear}
                onChange={(e) => setDobYear(e.target.value)}
                placeholder="e.g. 1985"
              />
            </div>
          </div>
        </div>

        <div className="card" style={{ marginBottom: '24px' }}>
          <h3 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '16px' }}>Location & Phone</h3>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label htmlFor="city">City</label>
              <input
                id="city"
                type="text"
                className="form-input"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="state">State (2-letter)</label>
              <input
                id="state"
                type="text"
                className="form-input"
                maxLength={2}
                value={state}
                onChange={(e) => setState(e.target.value.toUpperCase())}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="zip">Zip (optional)</label>
              <input
                id="zip"
                type="text"
                className="form-input"
                value={zip}
                onChange={(e) => setZip(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="phone">Phone (E.164: +1XXXXXXXXXX, optional)</label>
            <input
              id="phone"
              type="text"
              className="form-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+12175550143"
            />
          </div>
        </div>

        {status && (
          <div
            style={{
              padding: '12px',
              borderRadius: '6px',
              marginBottom: '16px',
              fontSize: '14px',
              background: isError ? '#451010' : '#133c24',
              color: isError ? '#fca5a5' : '#86efac',
            }}
          >
            {status}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Saving...' : 'Save Encrypted Profile'}
          </button>

          {!isLocked && (
            <button type="button" className="btn btn-danger" onClick={handleWipe}>
              ⚠️ Wipe All Local Data
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
