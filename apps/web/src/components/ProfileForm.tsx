'use client';

import { useState } from 'react';
import { saveProfileData } from '@/actions/vault';
import { setupAccount } from '@/actions/account';
import { WipeModal } from './WipeModal';
import { RecoveryKeyPanel } from './RecoveryKeyPanel';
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

  const [password, setPassword] = useState('');
  const [passwordRevealed, setPasswordRevealed] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [nameFirst, setNameFirst] = useState(initialProfile?.name_first ?? '');
  const [nameLast, setNameLast] = useState(initialProfile?.name_last ?? '');
  const [nameMiddle, setNameMiddle] = useState(initialProfile?.name_middle ?? '');
  const [email, setEmail] = useState(initialProfile?.email ?? '');
  const [dobYear, setDobYear] = useState(initialProfile?.dob_year ? String(initialProfile.dob_year) : '');
  const [city, setCity] = useState(initialAddresses[0]?.city ?? '');
  const [state, setState] = useState(initialAddresses[0]?.state ?? 'IL');
  const [zip, setZip] = useState(initialAddresses[0]?.zip ?? '');
  const [phone, setPhone] = useState(initialPhones[0]?.number ?? '');

  const [revealed, setRevealed] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [wipeOpen, setWipeOpen] = useState(false);

  const buildProfile = () => ({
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setStatus(null);
    setIsError(false);

    try {
      if (isLocked) {
        if (password.length < 12) {
          throw new Error('Password must be at least 12 characters.');
        }
        // One round trip: create/sign in the account, unlock the vault with
        // the account-wrapped master key, then save the profile. The
        // recovery key is surfaced even if the profile save fails below.
        const acc = await setupAccount({ email, password, profile: buildProfile() });
        if (acc.recoveryKey) setRecoveryKey(acc.recoveryKey);
        if (!acc.success) throw new Error(acc.error ?? 'Setup failed');
        setStatus('Profile saved securely in local encrypted vault.');
        router.refresh();
        return;
      }

      const res = await saveProfileData(buildProfile());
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

  // PII stays masked until Reveal is pressed (aria-pressed on the toggle).
  const piiType = revealed ? 'text' : 'password';

  const statusEl = status ? (
    <div
      style={{
        padding: '12px',
        borderRadius: '6px',
        marginBottom: '16px',
        fontSize: '14px',
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border)',
        color: isError ? 'var(--danger-text)' : 'var(--ok)',
      }}
    >
      {status}
    </div>
  ) : null;

  if (recoveryKey !== null && !isError) {
    // Recovery step: the form is gone; the key + success copy remain.
    return (
      <div style={{ maxWidth: '640px' }}>
        {statusEl}
        <RecoveryKeyPanel
          recoveryKey={recoveryKey}
          onContinue={() => {
            router.push('/');
            router.refresh();
          }}
        />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '640px' }}>
      <form onSubmit={handleSave}>
        {isLocked && (
          <div className="card" style={{ marginBottom: '24px', borderColor: 'var(--warn)' }}>
            <h3 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px', color: 'var(--warn)' }}>
              Create your GhostLedger account
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
              Email and password only. Your credentials never leave this device. Your account
              email is the Email field below.
            </p>
            <div className="form-group">
              <label htmlFor="passphrase">Password</label>
              <div className="input-affix">
                <input
                  id="passphrase"
                  type={passwordRevealed ? 'text' : 'password'}
                  className="form-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  minLength={12}
                  required={isLocked}
                />
                <button
                  type="button"
                  className="input-affix-btn"
                  aria-pressed={passwordRevealed}
                  onClick={() => setPasswordRevealed((v) => !v)}
                >
                  {passwordRevealed ? 'Hide' : 'Show'}
                </button>
              </div>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
                At least 12 characters — a memorable phrase works best.
              </p>
            </div>
          </div>
        )}

        <div className="card" style={{ marginBottom: '24px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '16px',
            }}
          >
            <h3 style={{ fontSize: '17px', fontWeight: '600' }}>Personal identity</h3>
            <button
              type="button"
              className="pill"
              aria-pressed={revealed}
              onClick={() => setRevealed((v) => !v)}
            >
              Reveal
            </button>
          </div>

          <div className="form-group">
            <label htmlFor="nameFirst">First name</label>
            <input
              id="nameFirst"
              type={piiType}
              className="form-input"
              value={nameFirst}
              onChange={(e) => setNameFirst(e.target.value)}
              placeholder="Required"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="nameLast">Last name</label>
            <input
              id="nameLast"
              type={piiType}
              className="form-input"
              value={nameLast}
              onChange={(e) => setNameLast(e.target.value)}
              placeholder="Required"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="nameMiddle">Middle name (optional)</label>
            <input
              id="nameMiddle"
              type={piiType}
              className="form-input"
              value={nameMiddle}
              onChange={(e) => setNameMiddle(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type={revealed ? 'email' : 'password'}
              className="form-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
            />
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
              Used for broker confirmation links.
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="dobYear">Birth year</label>
            <input
              id="dobYear"
              type={piiType}
              className="form-input"
              value={dobYear}
              onChange={(e) => setDobYear(e.target.value)}
              placeholder="e.g. 1985"
            />
          </div>

          <div className="form-group">
            <label htmlFor="city">City</label>
            <input
              id="city"
              type={piiType}
              className="form-input"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Required"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="state">State (2-letter)</label>
            <input
              id="state"
              type={piiType}
              className="form-input"
              maxLength={2}
              value={state}
              onChange={(e) => setState(e.target.value.toUpperCase())}
              placeholder="e.g. IL"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="zip">Zip (optional)</label>
            <input
              id="zip"
              type={piiType}
              className="form-input"
              value={zip}
              onChange={(e) => setZip(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="phone">Phone (E.164: +1XXXXXXXXXX)</label>
            <input
              id="phone"
              type={piiType}
              className="form-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Optional"
            />
          </div>
        </div>

        {status && (
          <div
            role="status"
            aria-live="polite"
            style={{
              padding: '12px',
              borderRadius: '6px',
              marginBottom: '16px',
              fontSize: '14px',
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border)',
              color: isError ? 'var(--danger-text)' : 'var(--ok)',
            }}
          >
            {status}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Saving...' : 'Save Encrypted Profile'}
          </button>
          <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
            Saved to the encrypted vault on this device.
          </span>

          {!isLocked && (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginLeft: 'auto' }}
              onClick={() => setWipeOpen(true)}
            >
              Wipe All Local Data
            </button>
          )}
        </div>
      </form>

      {recoveryKey && (
        <RecoveryKeyPanel
          recoveryKey={recoveryKey}
          onContinue={() => {
            router.push('/');
            router.refresh();
          }}
        />
      )}

      {wipeOpen && (
        <WipeModal
          onCancel={() => setWipeOpen(false)}
          onWiped={() => {
            router.push('/');
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
