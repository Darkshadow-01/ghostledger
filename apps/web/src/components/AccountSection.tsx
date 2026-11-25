'use client';

import { useState } from 'react';
import { changeAccountPassword, rotateRecoveryKey } from '@/actions/account';
import { RecoveryKeyPanel } from './RecoveryKeyPanel';
import { DeleteAccountDialog } from './DeleteAccountDialog';

interface AccountSectionProps {
  email: string;
}

type SectionStatus = { ok: boolean; msg: string } | null;

/** First char + fixed mask + domain (design 09: `y••••••@example.com`). */
function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return '••••••';
  return `${email[0]}••••••${email.slice(at)}`;
}

function statusEl(status: SectionStatus, role: 'alert' | 'status') {
  if (!status) return null;
  return (
    <div
      role={role}
      style={{
        fontSize: '13px',
        marginBottom: '12px',
        color: status.ok ? 'var(--ok)' : 'var(--danger-text)',
      }}
    >
      {status.msg}
    </div>
  );
}

/**
 * Account card (design 09): masked email + Reveal (aria-pressed), change
 * password, one-time recovery key status + rotation, typed-confirmation
 * delete. Profile PII stays in ProfileForm below.
 */
export function AccountSection({ email }: AccountSectionProps) {
  const [emailRevealed, setEmailRevealed] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [curRevealed, setCurRevealed] = useState(false);
  const [newRevealed, setNewRevealed] = useState(false);
  const [pwStatus, setPwStatus] = useState<SectionStatus>(null);
  const [pwLoading, setPwLoading] = useState(false);

  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotatePw, setRotatePw] = useState('');
  const [rotateRevealed, setRotateRevealed] = useState(false);
  const [rotateKey, setRotateKey] = useState<string | null>(null);
  const [rotateStatus, setRotateStatus] = useState<SectionStatus>(null);
  const [rotateLoading, setRotateLoading] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);

  const handleUpdatePassword = async () => {
    if (pwLoading) return;
    setPwLoading(true);
    setPwStatus(null);
    const res = await changeAccountPassword(currentPw, newPw);
    if (res.success) {
      setPwStatus({ ok: true, msg: 'Password updated.' });
      setCurrentPw('');
      setNewPw('');
    } else {
      setPwStatus({ ok: false, msg: res.error ?? 'Password change failed.' });
    }
    setPwLoading(false);
  };

  const handleRotate = async () => {
    if (rotateLoading) return;
    setRotateLoading(true);
    setRotateStatus(null);
    const res = await rotateRecoveryKey(rotatePw);
    if (res.success && res.recoveryKey) {
      setRotateKey(res.recoveryKey);
      setRotatePw('');
      setRotateOpen(false);
    } else {
      setRotateStatus({ ok: false, msg: res.error ?? 'Rotation failed.' });
    }
    setRotateLoading(false);
  };

  const updateGated = !currentPw || newPw.length < 12 || pwLoading;
  const rotateGated = rotatePw.length < 12 || rotateLoading;

  return (
    <div className="card" style={{ marginBottom: '24px' }}>
      <h3 style={{ fontSize: '17px', fontWeight: '600', marginBottom: '4px' }}>Account</h3>
      <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Stored in your local vault · nothing is uploaded
      </p>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '4px',
        }}
      >
        <span style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>Email</span>
        <button
          type="button"
          className="pill"
          aria-pressed={emailRevealed}
          onClick={() => setEmailRevealed((v) => !v)}
        >
          Reveal
        </button>
      </div>
      <div style={{ fontSize: '15px', marginBottom: '4px' }}>
        {emailRevealed ? email : maskEmail(email)}
      </div>
      <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Credentials never leave this device.
      </p>

      <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '16px 0' }} />

      <h4 style={{ fontSize: '15px', fontWeight: '600', marginBottom: '12px' }}>
        Change password
      </h4>
      <div className="form-group">
        <label htmlFor="currentPassword">Current password</label>
        <div className="input-affix">
          <input
            id="currentPassword"
            type={curRevealed ? 'text' : 'password'}
            className="form-input"
            value={currentPw}
            onChange={(e) => setCurrentPw(e.target.value)}
            placeholder="••••••••••••"
            autoComplete="current-password"
          />
          <button
            type="button"
            className="input-affix-btn"
            aria-pressed={curRevealed}
            onClick={() => setCurRevealed((v) => !v)}
          >
            {curRevealed ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>
      <div className="form-group">
        <label htmlFor="newPassword">New password</label>
        <div className="input-affix">
          <input
            id="newPassword"
            type={newRevealed ? 'text' : 'password'}
            className="form-input"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            placeholder="••••••••••••"
            autoComplete="new-password"
          />
          <button
            type="button"
            className="input-affix-btn"
            aria-pressed={newRevealed}
            onClick={() => setNewRevealed((v) => !v)}
          >
            {newRevealed ? 'Hide' : 'Show'}
          </button>
        </div>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
          At least 12 characters — a memorable phrase works best.
        </p>
      </div>
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
        Forgotten password? Your recovery key resets it.
      </p>
      {statusEl(pwStatus, pwStatus?.ok ? 'status' : 'alert')}
      <button
        type="button"
        className="btn btn-primary"
        disabled={updateGated}
        aria-disabled={updateGated}
        onClick={() => void handleUpdatePassword()}
      >
        {pwLoading ? 'Updating…' : 'Update password'}
      </button>

      <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '20px 0 16px' }} />

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          marginBottom: '12px',
        }}
      >
        <div>
          <h4 style={{ fontSize: '15px', fontWeight: '600', marginBottom: '2px' }}>
            Recovery key
          </h4>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
            Saved at sign-up · can never be re-shown
          </p>
        </div>
        {!rotateOpen && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRotateOpen(true)}
          >
            Generate new key
          </button>
        )}
      </div>

      {rotateOpen && (
        <div
          className="card"
          style={{ background: 'var(--bg-elevated)', marginBottom: '12px' }}
        >
          <div className="form-group">
            <label htmlFor="rotatePassword">Current password</label>
            <div className="input-affix">
              <input
                id="rotatePassword"
                type={rotateRevealed ? 'text' : 'password'}
                className="form-input"
                value={rotatePw}
                onChange={(e) => setRotatePw(e.target.value)}
                placeholder="••••••••••••"
                autoComplete="current-password"
              />
              <button
                type="button"
                className="input-affix-btn"
                aria-pressed={rotateRevealed}
                onClick={() => setRotateRevealed((v) => !v)}
              >
                {rotateRevealed ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
          {statusEl(rotateStatus, 'alert')}
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={rotateGated}
              aria-disabled={rotateGated}
              onClick={() => void handleRotate()}
            >
              {rotateLoading ? 'Generating…' : 'Generate new key'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setRotateOpen(false);
                setRotateStatus(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {rotateKey && (
        <RecoveryKeyPanel recoveryKey={rotateKey} onContinue={() => setRotateKey(null)} />
      )}

      <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '20px 0 16px' }} />

      <h4 style={{ fontSize: '15px', fontWeight: '600', marginBottom: '4px' }}>
        Delete local account
      </h4>
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
        Removes your account and vault from this device permanently.
      </p>
      <button type="button" className="btn btn-danger" onClick={() => setDeleteOpen(true)}>
        Delete local account
      </button>

      {deleteOpen && <DeleteAccountDialog onCancel={() => setDeleteOpen(false)} />}
    </div>
  );
}
