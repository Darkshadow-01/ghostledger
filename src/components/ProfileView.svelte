<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    CheckCircle2,
    Database,
    Download,
    KeyRound,
    Lock,
    Moon,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    Sun,
    Trash2,
    User,
  } from 'lucide-svelte';
  import type { SecurityEventsResponse, UserProfile } from '../types/ghostledger';
  import type { UnlockedSession } from '../lib/account-vault';
  import { MIN_PASSWORD_LENGTH } from '../lib/auth-validation';
  import {
    fetchMfaStatusOnServer,
    fetchSecurityEvents,
    fetchSessionsOnServer,
    mfaDisableOnServer,
    mfaEnableOnServer,
    mfaSetupOnServer,
    revokeSessionOnServer,
    signOutOtherDevicesOnServer,
    type ActiveSessionInfo,
  } from '../lib/api-client';
  import {
    AUTOLOCK_OPTIONS_MIN,
    loadAutoLockMinutes,
    normalizeAutoLockMinutes,
    saveAutoLockMinutes,
  } from '../lib/auto-lock';
  import { exportVaultZipBundle } from '../lib/zip';
  import { MIN_GLVAULT_PASSPHRASE, decryptGlvault, exportVaultGlvault } from '../lib/glvault';
  import { parseRestoreArchive } from '../lib/zip-import';
  import { triggerBlobDownload } from '../lib/evidence-helper';
  import SkeletonLoader from './SkeletonLoader.svelte';
  import { encodeQr, qrPathData } from '../lib/qr';

  type SettingsPane = 'data-profile' | 'account-keys' | 'security' | 'appearance' | 'ownership';

  const PANE_META: Record<SettingsPane, { title: string; subtitle: string }> = {
    'data-profile': {
      title: 'Local Data Profile',
      subtitle:
        'First name, last name, and email are locked to your vault. Location and previous names can be updated anytime.',
    },
    'account-keys': {
      title: 'Password & Recovery',
      subtitle: 'Scrypt server authentication and AES-256-GCM key wrapping.',
    },
    security: {
      title: 'Security Activity & Controls',
      subtitle: 'Active transport protections, session hardening, and suspicious activity monitoring.',
    },
    appearance: {
      title: 'Appearance',
      subtitle: 'Choose light or dark surface styling for this workspace.',
    },
    ownership: {
      title: 'Data & Reset',
      subtitle: 'Export your unencrypted ZIP dossier or permanently erase all encrypted records.',
    },
  };

  let {
    session,
    theme,
    onToggleTheme,
    onSaveProfile,
    onChangePassword,
    onRotateRecoveryKey,
    onOpenWipeModal,
    recheckAlertsEnabled,
    onSetRecheckAlerts,
    onRestoreBackup,
  }: {
    session: UnlockedSession;
    theme: 'dark' | 'light';
    onToggleTheme: (next: 'dark' | 'light') => void;
    onSaveProfile: (profile: UserProfile) => Promise<void>;
    onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
    onRotateRecoveryKey: (currentPassword: string) => Promise<string>;
    onOpenWipeModal: () => void;
    recheckAlertsEnabled: boolean;
    onSetRecheckAlerts: (enabled: boolean) => Promise<void>;
    onRestoreBackup: (bytes: Uint8Array, password: string, confirmationText: string) => Promise<void>;
  } = $props();

  const existing = $derived(session.vault.profile);
  const firstName = $derived(existing?.first_name ?? '');
  const lastName = $derived(existing?.last_name ?? '');
  const email = $derived(existing?.email || session.email);

  let activePane = $state<SettingsPane>('data-profile');
  let city = $state('');
  let stateCode = $state('');
  let phone = $state('');
  let streetAddress = $state('');
  let zipCode = $state('');
  let birthYear = $state('');
  let altEmailsText = $state('');
  let altPhonesText = $state('');
  let aliases = $state<string[]>([]);
  let aliasInput = $state('');
  let locationHydrated = $state(false);

  $effect(() => {
    if (existing && !locationHydrated) {
      city = existing.city ?? '';
      stateCode = existing.state ?? '';
      phone = existing.phone ?? '';
      streetAddress = existing.street_address ?? '';
      zipCode = existing.zip_code ?? '';
      birthYear = existing.birth_year ?? '';
      altEmailsText = (existing.alt_emails ?? []).join(', ');
      altPhonesText = (existing.alt_phones ?? []).join(', ');
      aliases = existing.aliases ?? [];
      locationHydrated = true;
    }
  });

  /** Comma-separated contacts → bounded, deduped list (matcher-only). */
  function parseContacts(raw: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of raw.split(',')) {
      const value = part.trim();
      if (!value || value.length > 200) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(value);
      if (out.length >= 5) break;
    }
    return out;
  }

  const aliasInputValid = $derived(
    aliasInput.trim().length > 0 && aliasInput.trim().length <= 80 && aliases.length < 20
  );

  function addAlias() {
    const value = aliasInput.trim();
    if (!value || value.length > 80 || aliases.length >= 20) return;
    if (!aliases.some((alias) => alias.toLowerCase() === value.toLowerCase())) {
      aliases = [...aliases, value];
    }
    aliasInput = '';
  }

  function removeAlias(index: number) {
    aliases = aliases.filter((_, i) => i !== index);
  }

  let currentPassword = $state('');
  let newPassword = $state('');
  let rotatePassword = $state('');
  let rotatedKey = $state<string | null>(null);

  let busy = $state(false);
  let statusMessage = $state<string | null>(null);
  let error = $state<string | null>(null);
  let securityFeed = $state<SecurityEventsResponse | null>(null);
  let loadingSecurity = $state(false);

  async function loadSecurityFeed() {
    loadingSecurity = true;
    try {
      securityFeed = await fetchSecurityEvents();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load security activity.';
    } finally {
      loadingSecurity = false;
    }
  }

  $effect(() => {
    if (activePane === 'security') {
      void loadSecurityFeed();
      void loadSessions();
      void loadMfaStatus();
    }
  });

  // --- Active sessions --------------------------------------------------------------
  let sessions = $state<ActiveSessionInfo[] | null>(null);
  let sessionsBusy = $state(false);

  async function loadSessions(): Promise<void> {
    try {
      sessions = (await fetchSessionsOnServer()).sessions;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load active sessions.';
    }
  }

  async function handleRevokeSession(sessionId: string): Promise<void> {
    sessionsBusy = true;
    error = null;
    statusMessage = null;
    try {
      await revokeSessionOnServer(sessionId);
      await loadSessions();
      statusMessage = 'Session signed out.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to revoke that session.';
    } finally {
      sessionsBusy = false;
    }
  }

  async function handleSignOutOtherDevices(): Promise<void> {
    sessionsBusy = true;
    error = null;
    statusMessage = null;
    try {
      const { revoked } = await signOutOtherDevicesOnServer();
      await loadSessions();
      statusMessage = `${revoked} other session${revoked === 1 ? '' : 's'} signed out.`;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to sign out other devices.';
    } finally {
      sessionsBusy = false;
    }
  }

  // --- TOTP MFA ---------------------------------------------------------------------
  let mfaEnabled = $state<boolean | null>(null); // null = not loaded yet
  let mfaPhase = $state<'idle' | 'setup'>('idle');
  let mfaSecret = $state('');
  let mfaUri = $state('');
  let mfaCode = $state('');
  let mfaRecoveryCodes = $state<string[] | null>(null); // shown exactly once, after enable
  let mfaDisablePassword = $state('');
  let mfaBusy = $state(false);
  /** Local path data only: no QR image request ever leaves the browser. */
  const mfaQr = $derived.by(() => {
    if (!mfaUri) return null;
    try {
      return qrPathData(encodeQr(mfaUri));
    } catch {
      return null;
    }
  });

  async function loadMfaStatus(): Promise<void> {
    try {
      mfaEnabled = (await fetchMfaStatusOnServer()).enabled;
    } catch {
      mfaEnabled = null;
    }
  }

  async function handleMfaSetup(): Promise<void> {
    mfaBusy = true;
    error = null;
    statusMessage = null;
    try {
      const res = await mfaSetupOnServer();
      mfaSecret = res.secret;
      mfaUri = res.otpauthUri;
      mfaPhase = 'setup';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to start MFA setup.';
    } finally {
      mfaBusy = false;
    }
  }

  async function handleMfaEnable(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (mfaBusy) return;
    mfaBusy = true;
    error = null;
    statusMessage = null;
    try {
      const res = await mfaEnableOnServer(mfaCode.trim());
      mfaRecoveryCodes = res.recoveryCodes;
      mfaCode = '';
      mfaEnabled = true;
      mfaPhase = 'idle';
      statusMessage = 'Two-factor authentication enabled.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'That code was not accepted.';
    } finally {
      mfaBusy = false;
    }
  }

  async function handleMfaDisable(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (mfaBusy) return;
    mfaBusy = true;
    error = null;
    statusMessage = null;
    try {
      await mfaDisableOnServer(mfaDisablePassword);
      mfaDisablePassword = '';
      mfaEnabled = false;
      mfaRecoveryCodes = null;
      statusMessage = 'Two-factor authentication disabled.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Password incorrect — MFA was not disabled.';
    } finally {
      mfaBusy = false;
    }
  }

  async function handleCopyRecoveryCodes(): Promise<void> {
    if (!mfaRecoveryCodes) return;
    try {
      await navigator.clipboard.writeText(mfaRecoveryCodes.join('\n'));
      statusMessage = 'Recovery codes copied to clipboard.';
    } catch {
      error = 'Clipboard unavailable — copy the codes by hand.';
    }
  }

  function handleDownloadRecoveryCodes(): void {
    if (!mfaRecoveryCodes) return;
    const bytes = new TextEncoder().encode(`${mfaRecoveryCodes.join('\n')}\n`);
    triggerBlobDownload(bytes, 'ghostledger-recovery-codes.txt', 'text/plain');
  }

  // --- Idle auto-lock ----------------------------------------------------------------
  let autoLockMin = $state(loadAutoLockMinutes());

  function handleAutoLockChange(e: Event): void {
    const value = normalizeAutoLockMinutes((e.currentTarget as HTMLSelectElement).value);
    autoLockMin = value;
    saveAutoLockMinutes(value);
  }

  // --- Opt-in recheck digest (Stage 2.6 Wave B) ---------------------------------------
  let recheckBusy = $state(false);
  let recheckError = $state<string | null>(null);

  async function handleRecheckToggle(): Promise<void> {
    recheckError = null;
    recheckBusy = true;
    try {
      await onSetRecheckAlerts(!recheckAlertsEnabled);
    } catch (err) {
      recheckError = err instanceof Error ? err.message : String(err);
    } finally {
      recheckBusy = false;
    }
  }

  async function handleSaveLocation(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = null;
    statusMessage = null;
    busy = true;
    try {
      await onSaveProfile({
        first_name: firstName,
        last_name: lastName,
        email,
        phone: phone.trim(),
        city: city.trim(),
        state: stateCode.trim(),
        street_address: streetAddress.trim(),
        zip_code: zipCode.trim(),
        birth_year: birthYear.trim(),
        alt_emails: parseContacts(altEmailsText),
        alt_phones: parseContacts(altPhonesText),
        aliases,
        broker_profile_urls: existing?.broker_profile_urls ?? {},
        updated_at: Date.now(),
      });
      statusMessage = 'Profile details updated securely in the local encrypted vault.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to save location.';
    } finally {
      busy = false;
    }
  }

  async function handlePasswordUpdate(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = null;
    statusMessage = null;
    busy = true;
    try {
      await onChangePassword(currentPassword, newPassword);
      currentPassword = '';
      newPassword = '';
      statusMessage = 'Local vault password updated.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Password change failed.';
    } finally {
      busy = false;
    }
  }

  async function handleRotateKey(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = null;
    statusMessage = null;
    busy = true;
    try {
      const nextKey = await onRotateRecoveryKey(rotatePassword);
      rotatePassword = '';
      rotatedKey = nextKey;
      statusMessage = 'Generated new recovery key. Previous key is now invalid.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not rotate recovery key.';
    } finally {
      busy = false;
    }
  }

  function handleExportZip() {
    const zipBytes = exportVaultZipBundle(session.vault, session.account);
    triggerBlobDownload(zipBytes, 'ghostledger-export.zip', 'application/zip');
  }

  // --- Encrypted backup (.glvault) ----------------------------------------------------
  let glvaultPassphrase = $state('');
  let glvaultError = $state<string | null>(null);
  let glvaultStatus = $state<string | null>(null);
  let glvaultBusy = $state(false);

  async function handleExportGlvault(): Promise<void> {
    glvaultError = null;
    glvaultStatus = null;
    glvaultBusy = true;
    try {
      const sealed = await exportVaultGlvault(session.vault, session.account, glvaultPassphrase);
      triggerBlobDownload(sealed, 'ghostledger-backup.glvault', 'application/octet-stream');
      glvaultPassphrase = '';
      glvaultStatus = 'Encrypted backup downloaded. Without the passphrase it cannot be opened.';
    } catch (err) {
      glvaultError = err instanceof Error ? err.message : 'Could not export encrypted backup.';
    } finally {
      glvaultBusy = false;
    }
  }

  // --- Restore from Backup ZIP (Stage 2.7 Wave A) ------------------------------------
  // Preview parses first (same full validation as the restore itself), so a bad
  // archive is rejected before the password prompt.
  let restoreBytes = $state<Uint8Array | null>(null);
  let restorePreview = $state<{ brokers: number; evidence: number; audit: number; customs: number } | null>(
    null
  );
  /** A .glvault stays sealed until its passphrase unlocks the ZIP inside it. */
  let restoreSealed = $state<Uint8Array | null>(null);
  let restorePassphrase = $state('');
  let restorePassword = $state('');
  let restoreConfirm = $state('');
  let restoreBusy = $state(false);
  let restoreError = $state<string | null>(null);
  let restoreDone = $state(false);

  async function previewRestoreZip(bytes: Uint8Array): Promise<void> {
    const parsed = await parseRestoreArchive(bytes, { accountEmail: session.account.email });
    let evidence = 0;
    for (const record of Object.values(parsed.records)) evidence += record.evidence.length;
    restoreBytes = bytes;
    restorePreview = {
      brokers: Object.keys(parsed.records).length,
      evidence,
      audit: parsed.audit_log.length,
      customs: parsed.custom_brokers.length,
    };
  }

  async function handleRestoreFile(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    restoreBytes = null;
    restorePreview = null;
    restoreSealed = null;
    restorePassphrase = '';
    restoreError = null;
    restoreDone = false;
    restorePassword = '';
    restoreConfirm = '';
    if (!file) return;
    // A .glvault wraps the ZIP, so it is larger; the archive's own bounds still apply.
    const limit = file.name.toLowerCase().endsWith('.glvault') ? 8_000_000 : 4_000_000;
    if (file.size > limit) {
      restoreError = 'Backup file is larger than this vault can accept.';
      input.value = '';
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (file.name.toLowerCase().endsWith('.glvault')) {
        restoreSealed = bytes;
      } else {
        await previewRestoreZip(bytes);
      }
    } catch (err) {
      restoreError = err instanceof Error ? err.message : String(err);
    } finally {
      input.value = ''; // allow re-selecting the same file
    }
  }

  async function handleUnlockGlvault(): Promise<void> {
    if (!restoreSealed) return;
    restoreError = null;
    restoreBusy = true;
    try {
      await previewRestoreZip(await decryptGlvault(restoreSealed, restorePassphrase));
      restoreSealed = null;
      restorePassphrase = '';
    } catch (err) {
      restoreError = err instanceof Error ? err.message : String(err);
    } finally {
      restoreBusy = false;
    }
  }

  async function handleRestoreSubmit(): Promise<void> {
    if (!restoreBytes) return;
    restoreError = null;
    restoreDone = false;
    restoreBusy = true;
    try {
      await onRestoreBackup(restoreBytes, restorePassword, restoreConfirm);
      restoreDone = true;
      restoreBytes = null;
      restorePreview = null;
      restorePassword = '';
      restoreConfirm = '';
      // The restored profile may differ: re-hydrate the one-shot city/state/alias fields.
      locationHydrated = false;
    } catch (err) {
      restoreError = err instanceof Error ? err.message : String(err);
    } finally {
      restoreBusy = false;
    }
  }

  const navPanes: Array<{ id: SettingsPane; label: string }> = [
    { id: 'data-profile', label: 'Data Profile' },
    { id: 'account-keys', label: 'Password & Recovery' },
    { id: 'security', label: 'Security Activity' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'ownership', label: 'Data & Reset' },
  ];

  const initials = $derived(
    firstName.trim() || lastName.trim()
      ? `${firstName.trim()[0] ?? ''}${lastName.trim()[0] ?? ''}`.toUpperCase()
      : email[0]?.toUpperCase() ?? 'G'
  );

  const locationSummary = $derived(
    city.trim() && stateCode.trim()
      ? `${city.trim()}, ${stateCode.trim()}`
      : city.trim() || stateCode.trim() || 'Not set'
  );
</script>

<div class="grid grid-cols-1 items-start gap-8 lg:grid-cols-[240px_minmax(0,1fr)]">
  <aside class="space-y-4 lg:sticky lg:top-[76px]">
    <div class="surface-tint rounded-xl p-4">
      <div class="flex items-center gap-3">
        <div
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-tabular text-xs font-semibold text-[var(--text-primary)]"
        >
          {initials}
        </div>
        <div class="min-w-0">
          <div class="truncate text-sm font-medium text-[var(--text-primary)]">
            {firstName.trim() || lastName.trim()
              ? `${firstName.trim()} ${lastName.trim()}`.trim()
              : 'Local Vault'}
          </div>
          <div class="truncate font-mono-tabular text-[11px] text-[var(--text-muted)]">
            {email}
          </div>
        </div>
      </div>

      <dl class="mt-3.5 space-y-2 border-t border-[var(--border-hairline)] pt-3 text-xs">
        <div class="flex items-center justify-between gap-2">
          <dt class="text-[var(--text-secondary)]">Identity</dt>
          <dd class="inline-flex items-center gap-1 text-[var(--text-primary)]">
            <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
            <span>Locked</span>
          </dd>
        </div>
        <div class="flex items-center justify-between gap-2">
          <dt class="text-[var(--text-secondary)]">Location</dt>
          <dd class="truncate font-mono-tabular text-[var(--text-primary)]">
            {locationSummary}
          </dd>
        </div>
      </dl>
    </div>

    <nav
      aria-label="Vault settings sections"
      class="surface-card flex lg:flex-col gap-1 overflow-x-auto rounded-xl p-1.5"
    >
      {#each navPanes as pane (pane.id)}
        {@const active = activePane === pane.id}
        <button
          type="button"
          onclick={() => {
            error = null;
            statusMessage = null;
            activePane = pane.id;
          }}
          aria-current={active ? 'page' : undefined}
          class="flex min-h-[40px] lg:w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium whitespace-nowrap shrink-0 transition-colors {active
            ? 'border border-[var(--border-accent)] bg-[var(--bg-tint-strong)] text-[var(--accent-soft-text)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
        >
          {#if pane.id === 'data-profile'}
            <User class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {:else if pane.id === 'account-keys'}
            <KeyRound class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {:else if pane.id === 'security'}
            <ShieldCheck class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {:else if pane.id === 'appearance'}
            {#if theme === 'dark'}
              <Moon class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {:else}
              <Sun class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {/if}
          {:else}
            <Database class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {/if}
          <span>{pane.label}</span>
        </button>
      {/each}
    </nav>
  </aside>

  <div class="min-w-0 space-y-6">
    <div class="border-b border-[var(--border-hairline)] pb-4">
      <h1 class="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
        {PANE_META[activePane].title}
      </h1>
      <p class="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
        {PANE_META[activePane].subtitle}
      </p>
    </div>

    {#if error}
      <div
        role="alert"
        class="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
      >
        {error}
      </div>
    {/if}

    {#if statusMessage}
      <div
        role="status"
        aria-live="polite"
        class="rounded-lg border border-[var(--border-strong)] bg-[var(--success-bg)] px-4 py-3 text-sm text-[var(--success-text)]"
      >
        {statusMessage}
      </div>
    {/if}

    {#if activePane === 'data-profile'}
      <form in:fly={{ y: 4, duration: 140 }} onsubmit={handleSaveLocation} class="space-y-6">
        <div class="surface-card rounded-xl overflow-hidden divide-y divide-[var(--border-hairline)]">
          <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm">
            <span class="text-[var(--text-secondary)]">First name</span>
            <span class="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
              <span>{firstName || '—'}</span>
              <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm">
            <span class="text-[var(--text-secondary)]">Last name</span>
            <span class="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
              <span>{lastName || '—'}</span>
              <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm">
            <span class="text-[var(--text-secondary)]">Email</span>
            <span class="inline-flex items-center gap-2 font-mono-tabular text-[var(--text-primary)]">
              <span>{email}</span>
              <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
            </span>
          </div>
        </div>

        <div class="surface-card rounded-xl p-5">
          <h2 class="text-sm font-medium text-[var(--text-primary)]">Previous names</h2>
          <p class="mt-0.5 text-xs text-[var(--text-muted)]">
            Maiden names, former names, and known typos widen broker searches. Stored only in your
            encrypted vault — never sent to the server.
          </p>

          {#if aliases.length > 0}
            <ul class="mt-3 flex flex-wrap gap-2">
              {#each aliases as alias, i (alias)}
                <li
                  class="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
                >
                  <span>{alias}</span>
                  <button
                    type="button"
                    onclick={() => removeAlias(i)}
                    aria-label={`Remove previous name ${alias}`}
                    class="text-[var(--text-muted)] hover:text-[var(--danger-text)]"
                  >
                    ×
                  </button>
                </li>
              {/each}
            </ul>
          {/if}

          <div class="mt-3 flex gap-2">
            <input
              id="prof-alias"
              type="text"
              aria-label="Add an alias"
              bind:value={aliasInput}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addAlias();
                }
              }}
              maxlength={80}
              placeholder="e.g. Jane Doe Smith"
              class="w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              onclick={addAlias}
              disabled={!aliasInputValid}
              class="min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              Add
            </button>
          </div>
          <p class="mt-1.5 text-xs text-[var(--text-muted)]">
            {aliases.length}/20 · up to 80 characters each
          </p>
        </div>

        <div class="surface-card rounded-xl p-5">
          <h2 class="text-sm font-medium text-[var(--text-primary)]">Location</h2>
          <p class="mt-0.5 text-xs text-[var(--text-muted)]">
            Used locally to match people-search listings in your area.
          </p>

          <div class="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="prof-city"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                City
              </label>
              <input
                id="prof-city"
                type="text"
                bind:value={city}
                placeholder="Seattle"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="prof-state"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                State
              </label>
              <input
                id="prof-state"
                type="text"
                bind:value={stateCode}
                placeholder="WA"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div class="sm:col-span-2">
              <label
                for="prof-street"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Street address
              </label>
              <input
                id="prof-street"
                type="text"
                bind:value={streetAddress}
                placeholder="123 Analytical Engine Way"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label for="prof-zip" class="block text-xs font-medium text-[var(--text-secondary)]">
                ZIP code
              </label>
              <input
                id="prof-zip"
                type="text"
                inputmode="numeric"
                bind:value={zipCode}
                placeholder="98101"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="prof-birth-year"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Birth year
              </label>
              <input
                id="prof-birth-year"
                type="number"
                min="1900"
                max="2020"
                inputmode="numeric"
                bind:value={birthYear}
                placeholder="1985"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="prof-phone"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Phone
              </label>
              <input
                id="prof-phone"
                type="tel"
                bind:value={phone}
                placeholder="+1 206 555 0142"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>

          <div class="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="prof-alt-emails"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Other emails
              </label>
              <input
                id="prof-alt-emails"
                type="text"
                bind:value={altEmailsText}
                placeholder="old@example.com, work@example.com"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="prof-alt-phones"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Other phone numbers
              </label>
              <input
                id="prof-alt-phones"
                type="text"
                bind:value={altPhonesText}
                placeholder="+1 206 555 0199"
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>
          <p class="mt-3 text-xs text-[var(--text-muted)]">
            Street, ZIP, birth year and the other contacts are used only to recognise your own
            listings. They never leave the encrypted vault except into a broker form that asks for
            them.
          </p>
        </div>

        <div class="flex items-center justify-between gap-4">
          <span class="text-xs text-[var(--text-muted)]">
            Encrypted locally with AES-256-GCM on save
          </span>
          <button
            type="submit"
            disabled={busy}
            class="min-h-[40px] rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 active:scale-[0.97]"
          >
            {busy ? 'Encrypting...' : 'Save Profile'}
          </button>
        </div>
      </form>
    {:else if activePane === 'account-keys'}
      <div in:fly={{ y: 4, duration: 140 }} class="space-y-6">
        <div
          class="surface-card rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm"
        >
          <span class="text-[var(--text-secondary)]">Account email</span>
          <span class="inline-flex items-center gap-2 font-mono-tabular text-[var(--text-primary)]">
            <span>{email}</span>
            <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
          </span>
        </div>

        <div class="grid gap-6 md:grid-cols-2">
          <form onsubmit={handlePasswordUpdate} class="surface-card rounded-xl p-5 space-y-3.5">
            <h2 class="text-sm font-semibold text-[var(--text-primary)]">Change password</h2>
            <div>
              <label for="acct-current-pw" class="block text-xs text-[var(--text-secondary)]">
                Current password
              </label>
              <input
                id="acct-current-pw"
                type="password"
                autocomplete="current-password"
                bind:value={currentPassword}
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label for="acct-new-pw" class="block text-xs text-[var(--text-secondary)]">
                New password (min 10 chars)
              </label>
              <input
                id="acct-new-pw"
                type="password"
                autocomplete="new-password"
                bind:value={newPassword}
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !currentPassword || newPassword.length < MIN_PASSWORD_LENGTH}
              class="min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 active:scale-[0.97]"
            >
              Update password
            </button>
          </form>

          <form onsubmit={handleRotateKey} class="surface-card rounded-xl p-5 space-y-3.5">
            <div class="flex items-center gap-1.5">
              <KeyRound class="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <h2 class="text-sm font-semibold text-[var(--text-primary)]">Recovery key</h2>
            </div>
            <p class="text-xs leading-relaxed text-[var(--text-muted)]">
              Saved at sign-up — cannot be re-shown. Rotate below to invalidate the old key and view
              a new one once.
            </p>
            <div>
              <label for="rotate-pw" class="block text-xs text-[var(--text-secondary)]">
                Confirm current password
              </label>
              <input
                id="rotate-pw"
                type="password"
                autocomplete="current-password"
                bind:value={rotatePassword}
                class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !rotatePassword}
              class="min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 active:scale-[0.97]"
            >
              Generate new recovery key
            </button>

            {#if rotatedKey}
              <div
                in:fly={{ y: 4, duration: 140 }}
                class="rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3"
              >
                <div class="mb-1 text-xs text-[var(--warning-text)]">Save now — shown once</div>
                <code class="font-mono-tabular text-xs font-semibold text-[var(--text-primary)] select-all break-all">
                  {rotatedKey}
                </code>
              </div>
            {/if}
          </form>
        </div>
      </div>
    {:else if activePane === 'security'}
      <div in:fly={{ y: 4, duration: 140 }} class="space-y-6">
        <div class="surface-tint rounded-xl p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-[var(--text-primary)]">
                Active Security Safeguards
              </h2>
              <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
                Verified server-side controls protecting authentication, database queries, and
                cookies.
              </p>
            </div>
            <button
              type="button"
              onclick={() => void loadSecurityFeed()}
              disabled={loadingSecurity}
              class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <RefreshCw
                class="w-3.5 h-3.5 {loadingSecurity ? 'animate-spin' : ''}"
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>

          {#if securityFeed}
            <dl class="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              {#each [
                { label: 'Password KDF', value: 'scrypt + AES-256' },
                {
                  label: 'Session cookies',
                  value: securityFeed.posture.httpOnlySessionCookies
                    ? 'HttpOnly active'
                    : 'Inactive',
                },
                {
                  label: 'CSRF & Origin guard',
                  value: securityFeed.posture.csrfActive ? 'Enforced' : 'Inactive',
                },
                {
                  label: 'SQL queries',
                  value: securityFeed.posture.parameterizedSql ? 'Parameterized' : 'Standard',
                },
                {
                  label: 'CORS policy',
                  value: securityFeed.posture.corsRestricted ? 'Strict allowlist' : 'Open',
                },
                {
                  label: 'Rate limiting',
                  value: securityFeed.posture.rateLimitingActive ? 'Active' : 'Off',
                },
                {
                  label: 'CSP & headers',
                  value: securityFeed.posture.cspActive ? 'Hardened' : 'Default',
                },
                {
                  label: 'Blocked probes (24h)',
                  value: String(securityFeed.posture.blockedProbes24h),
                },
              ] as item (item.label)}
                <div
                  class="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5"
                >
                  <dt class="text-[var(--text-muted)]">{item.label}</dt>
                  <dd
                    class="mt-1 inline-flex items-center gap-1 font-mono-tabular font-medium text-[var(--text-primary)]"
                  >
                    <CheckCircle2
                      class="w-3 h-3 text-[var(--success-text)] shrink-0"
                      aria-hidden="true"
                    />
                    <span>{item.value}</span>
                  </dd>
                </div>
              {/each}
            </dl>
          {:else}
            <div class="mt-4">
              <SkeletonLoader variant="security" />
            </div>
          {/if}
        </div>

        <!-- Two-factor authentication -->
        <div class="surface-card rounded-xl p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-[var(--text-primary)]">
                Two-Factor Authentication
              </h2>
              <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
                Time-based one-time codes (RFC 6238) from an authenticator app. Codes are never
                sent to a third-party service.
              </p>
            </div>
            {#if mfaEnabled === null}
              <span class="font-mono-tabular text-[11px] text-[var(--text-muted)]">Checking...</span>
            {:else if mfaEnabled}
              <span
                class="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--success-bg)] px-2.5 py-1 font-mono-tabular text-[11px] font-medium text-[var(--success-text)]"
              >
                <ShieldCheck class="w-3 h-3" aria-hidden="true" />
                Enabled
              </span>
            {/if}
          </div>

          {#if error}
            <div
              role="alert"
              class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-text)]"
            >
              {error}
            </div>
          {/if}
          {#if statusMessage}
            <div
              class="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-tint)] px-3 py-2 text-xs text-[var(--text-secondary)]"
            >
              {statusMessage}
            </div>
          {/if}

          {#if mfaRecoveryCodes}
            <div class="mt-4 rounded-lg border border-[var(--border-strong)] bg-[var(--warning-bg)] p-4">
              <p class="text-xs font-medium text-[var(--warning-text)]">
                Save these 10 recovery codes now — each works exactly once and they are shown only
                this time.
              </p>
              <ul class="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
                {#each mfaRecoveryCodes as code (code)}
                  <li class="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-center font-mono-tabular text-[11px] text-[var(--text-primary)]">
                    {code}
                  </li>
                {/each}
              </ul>
              <div class="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onclick={() => void handleCopyRecoveryCodes()}
                  class="inline-flex min-h-[34px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  Copy codes
                </button>
                <button
                  type="button"
                  onclick={handleDownloadRecoveryCodes}
                  class="inline-flex min-h-[34px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  Download .txt
                </button>
                <button
                  type="button"
                  onclick={() => (mfaRecoveryCodes = null)}
                  class="inline-flex min-h-[34px] items-center rounded-md bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)]"
                >
                  I've saved them
                </button>
              </div>
            </div>
          {:else if mfaPhase === 'setup' && mfaEnabled === false}
            <form onsubmit={handleMfaEnable} class="mt-4 space-y-4">
              {#if mfaQr}
                <div class="flex flex-col items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-white p-4">
                  <svg
                    viewBox="0 0 {mfaQr.dim} {mfaQr.dim}"
                    class="h-44 w-44"
                    shape-rendering="crispEdges"
                    role="img"
                    aria-label="TOTP setup QR code"
                  >
                    <rect width={mfaQr.dim} height={mfaQr.dim} fill="#fff" />
                    <path d={mfaQr.d} fill="#000" />
                  </svg>
                  <p class="text-[11px] text-[var(--text-muted)]">Scan with your authenticator app</p>
                </div>
              {/if}
              <div>
                <label for="mfa-secret" class="block text-xs font-medium text-[var(--text-secondary)]">
                  Manual-entry secret (add this to your authenticator app)
                </label>
                <div class="mt-1.5 flex items-center gap-2">
                  <input
                    id="mfa-secret"
                    readonly
                    value={mfaSecret}
                    class="w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm tracking-wider text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onclick={() => void navigator.clipboard.writeText(mfaSecret)}
                    class="shrink-0 inline-flex min-h-[40px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Copy
                  </button>
                </div>
                <p class="mt-1.5 break-all font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  {mfaUri}
                </p>
              </div>
              <div>
                <label for="mfa-enable-code" class="block text-xs font-medium text-[var(--text-secondary)]">
                  Enter the 6-digit code to confirm
                </label>
                <input
                  id="mfa-enable-code"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  maxlength="6"
                  bind:value={mfaCode}
                  placeholder="123456"
                  class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm tracking-[0.3em] text-[var(--text-primary)] placeholder:tracking-normal placeholder:text-[var(--text-muted)]"
                />
              </div>
              <div class="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={mfaBusy || !/^\d{6}$/.test(mfaCode.trim())}
                  class="inline-flex min-h-[40px] items-center rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
                >
                  {mfaBusy ? 'Verifying...' : 'Enable two-factor'}
                </button>
                <button
                  type="button"
                  onclick={() => {
                    mfaPhase = 'idle';
                    mfaCode = '';
                  }}
                  class="inline-flex min-h-[40px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  Cancel
                </button>
              </div>
            </form>
          {:else if mfaEnabled}
            <form onsubmit={handleMfaDisable} class="mt-4 flex flex-wrap items-end gap-3">
              <div>
                <label for="mfa-disable-password" class="block text-xs font-medium text-[var(--text-secondary)]">
                  Password to disable MFA
                </label>
                <input
                  id="mfa-disable-password"
                  type="password"
                  autocomplete="current-password"
                  bind:value={mfaDisablePassword}
                  class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>
              <button
                type="submit"
                disabled={mfaBusy || mfaDisablePassword.length === 0}
                class="inline-flex min-h-[40px] items-center rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-2 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-40"
              >
                Disable
              </button>
            </form>
          {:else if mfaEnabled === false}
            <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p class="max-w-lg text-xs text-[var(--text-secondary)]">
                Your password is the only factor today. Adding an authenticator app means a stolen
                password alone cannot unlock or sync your vault.
              </p>
              <button
                type="button"
                onclick={() => void handleMfaSetup()}
                disabled={mfaBusy}
                class="inline-flex min-h-[40px] items-center rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
              >
                Set up two-factor
              </button>
            </div>
          {/if}
        </div>

        <!-- Active sessions -->
        <div class="surface-card rounded-xl overflow-hidden">
          <div
            class="border-b border-[var(--border-hairline)] px-5 py-3.5 flex flex-wrap items-center justify-between gap-2"
          >
            <div>
              <h2 class="text-sm font-semibold text-[var(--text-primary)]">Active Sessions</h2>
              <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
                Signed-in devices with a live HttpOnly cookie. Revoking takes effect immediately.
              </p>
            </div>
            <button
              type="button"
              onclick={() => void handleSignOutOtherDevices()}
              disabled={sessionsBusy || !sessions || sessions.length <= 1}
              class="inline-flex min-h-[38px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              Sign out other devices
            </button>
          </div>
          {#if !sessions}
            <div class="p-4">
              <SkeletonLoader variant="security" />
            </div>
          {:else}
            <ul class="divide-y divide-[var(--border-hairline)]">
              {#each sessions as active (active.id)}
                <li class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono-tabular font-medium text-[var(--text-primary)]">
                        {active.ip || 'unknown IP'}
                      </span>
                      {#if active.current}
                        <span
                          class="rounded-full border border-[var(--accent-blue)] bg-[var(--bg-tint)] px-2 py-0.5 font-mono-tabular text-[10px] font-medium text-[var(--accent-soft-text)]"
                        >
                          This device
                        </span>
                      {/if}
                    </div>
                    <p class="mt-1 truncate text-[var(--text-secondary)]">
                      {active.user_agent || 'unidentified client'}
                    </p>
                    <div class="mt-1 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      Last seen {new Date(active.last_seen_at).toISOString().slice(0, 19).replace('T', ' ')} UTC
                      · expires {new Date(active.expires_at).toISOString().slice(0, 10)}
                    </div>
                  </div>
                  {#if !active.current}
                    <button
                      type="button"
                      onclick={() => void handleRevokeSession(active.id)}
                      disabled={sessionsBusy}
                      class="shrink-0 inline-flex min-h-[34px] items-center rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-1.5 text-[11px] font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-40"
                    >
                      Revoke
                    </button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>

        <!-- Idle auto-lock -->
        <div class="surface-card rounded-xl p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-[var(--text-primary)]">Idle Auto-Lock</h2>
              <p class="mt-0.5 max-w-lg text-xs text-[var(--text-secondary)]">
                Locks the vault and ends the session after this much inactivity. Any click, keypress,
                or scroll resets the timer. Encryption keys are cleared from memory on lock.
              </p>
            </div>
            <select
              aria-label="Idle auto-lock timeout"
              value={autoLockMin}
              onchange={handleAutoLockChange}
              class="min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
            >
              {#each AUTOLOCK_OPTIONS_MIN as minutes (minutes)}
                <option value={minutes}>{minutes} minutes</option>
              {/each}
              <option value={0}>Never</option>
            </select>
          </div>
        </div>

        <!-- Opt-in recheck digest: one generic email, zero PII -->
        <div class="surface-card rounded-xl p-5" data-testid="recheck-alerts-card">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-semibold text-[var(--text-primary)]">Recheck Alerts</h2>
              <p class="mt-0.5 max-w-lg text-xs text-[var(--text-secondary)]">
                Email me when a broker recheck comes due. One generic email per day — no broker
                names, no profile data, no counts. The server only ever stores a yes/no flag and a
                timestamp; your vault stays encrypted.
              </p>
              {#if recheckError}
                <p class="mt-1 text-xs text-[var(--error-text)]" role="alert">{recheckError}</p>
              {/if}
            </div>
            <button
              type="button"
              aria-pressed={recheckAlertsEnabled}
              aria-label="Email recheck alerts"
              data-testid="recheck-alerts-toggle"
              disabled={recheckBusy}
              onclick={() => void handleRecheckToggle()}
              class="min-h-[40px] shrink-0 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors active:scale-[0.97] disabled:opacity-50 {recheckAlertsEnabled
                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
            >
              {recheckBusy ? 'Saving…' : recheckAlertsEnabled ? 'On — email me' : 'Off'}
            </button>
          </div>
        </div>

        <div class="surface-card rounded-xl overflow-hidden">
          <div
            class="border-b border-[var(--border-hairline)] px-5 py-3.5 flex items-center justify-between gap-2"
          >
            <h2 class="text-sm font-semibold text-[var(--text-primary)]">
              Recent Account Security Log
            </h2>
            <span class="font-mono-tabular text-[11px] text-[var(--text-muted)]">
              {securityFeed ? `${securityFeed.events.length} recent events` : 'Syncing...'}
            </span>
          </div>

          {#if loadingSecurity && !securityFeed}
            <div class="p-4">
              <SkeletonLoader variant="security" />
            </div>
          {:else if !securityFeed || securityFeed.events.length === 0}
            <p class="px-5 py-6 text-xs text-[var(--text-muted)]">
              No security events recorded for this account yet.
            </p>
          {:else}
            <ul class="divide-y divide-[var(--border-hairline)]">
              {#each securityFeed.events as ev (ev.id)}
                {@const isWarn = ev.severity === 'warning' || ev.severity === 'critical'}
                <li class="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 text-xs">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      {#if isWarn}
                        <ShieldAlert
                          class="w-3.5 h-3.5 text-[var(--warning-text)] shrink-0"
                          aria-hidden="true"
                        />
                      {:else}
                        <ShieldCheck
                          class="w-3.5 h-3.5 text-[var(--success-text)] shrink-0"
                          aria-hidden="true"
                        />
                      {/if}
                      <span class="font-mono-tabular font-medium text-[var(--text-primary)]">
                        {ev.event_type}
                      </span>
                    </div>
                    <p class="mt-1 text-[var(--text-secondary)]">{ev.summary}</p>
                    <div class="mt-1 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      IP: {ev.ip_address}
                    </div>
                  </div>
                  <span class="font-mono-tabular text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    {new Date(ev.created_at).toISOString().slice(0, 19).replace('T', ' ')} UTC
                  </span>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      </div>
    {:else if activePane === 'appearance'}
      <div in:fly={{ y: 4, duration: 140 }} class="surface-card rounded-xl p-5">
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">Color Theme</h2>
        <p class="mt-1 text-xs text-[var(--text-secondary)]">
          Switch between light and dark workspace surfaces. You can also toggle this anytime from
          the top bar.
        </p>

        <div class="mt-4 grid gap-4 sm:grid-cols-2">
          {#each ['dark', 'light'] as const as option (option)}
            {@const selected = theme === option}
            <button
              type="button"
              onclick={() => onToggleTheme(option)}
              aria-pressed={selected}
              class="rounded-xl border p-4 text-left transition-colors {selected
                ? 'border-[var(--accent-primary)] bg-[var(--bg-tint)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'}"
            >
              <div class="flex items-center justify-between">
                <span class="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                  {#if option === 'dark'}
                    <Moon class="w-4 h-4 text-[var(--accent-blue)]" aria-hidden="true" />
                  {:else}
                    <Sun class="w-4 h-4 text-[var(--accent-blue)]" aria-hidden="true" />
                  {/if}
                  <span class="capitalize">{option} mode</span>
                </span>
                <span
                  class="font-mono-tabular text-[11px] font-medium {selected
                    ? 'text-[var(--accent-soft-text)]'
                    : 'text-[var(--text-muted)]'}"
                >
                  {selected ? 'Active' : 'Select'}
                </span>
              </div>
              <p class="mt-2 text-xs text-[var(--text-secondary)]">
                {option === 'dark'
                  ? 'Midnight Obsidian canvas with luminous cobalt-indigo accents.'
                  : 'Warm alabaster canvas with crisp cobalt-indigo accents.'}
              </p>
            </button>
          {/each}
        </div>
      </div>
    {:else}
      <div
        in:fly={{ y: 4, duration: 140 }}
        class="surface-card rounded-xl overflow-hidden divide-y divide-[var(--border-hairline)]"
      >
        <div class="flex flex-wrap items-start justify-between gap-4 p-5">
          <div class="max-w-md">
            <div class="text-sm font-medium text-[var(--text-primary)]">Export compliance ZIP</div>
            <p class="mt-1 text-xs font-medium text-[var(--warning-text)]">
              This ZIP is NOT encrypted. Anyone who opens it reads your name, address,
              broker list, audit trail and evidence screenshots. Use it only for a lawyer,
              regulator or dispute — otherwise download the encrypted backup below.
            </p>
          </div>
          <button
            type="button"
            onclick={handleExportZip}
            class="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 active:scale-[0.97]"
          >
            <Download class="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export ZIP</span>
          </button>
        </div>

        <!-- Encrypted backup (.glvault) -->
        <div class="flex flex-col gap-3 p-5" data-testid="export-glvault-card">
          <div class="max-w-md">
            <div class="text-sm font-medium text-[var(--text-primary)]">
              Encrypted backup (.glvault)
            </div>
            <p class="mt-1 text-xs text-[var(--text-secondary)]">
              The same archive, sealed with AES-256-GCM under a passphrase you choose
              (PBKDF2-SHA256, 600,000 iterations). Nothing in it is readable without that
              passphrase — including by this app.
            </p>
          </div>
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="password"
              autocomplete="new-password"
              placeholder={`Backup passphrase (min ${MIN_GLVAULT_PASSPHRASE} characters)`}
              aria-label="Encrypted backup passphrase"
              data-testid="glvault-passphrase"
              bind:value={glvaultPassphrase}
              class="min-h-[40px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:max-w-xs"
            />
            <button
              type="button"
              onclick={handleExportGlvault}
              disabled={glvaultBusy}
              data-testid="export-glvault"
              class="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 active:scale-[0.97] disabled:opacity-60"
            >
              <Lock class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export .glvault</span>
            </button>
          </div>
          {#if glvaultError}
            <p class="text-xs text-[var(--error-text)]" role="alert" data-testid="glvault-error">
              {glvaultError}
            </p>
          {/if}
          {#if glvaultStatus}
            <p class="text-xs text-[var(--success-text)]" data-testid="glvault-success">
              {glvaultStatus}
            </p>
          {/if}
        </div>

        <!-- Restore from backup (ZIP or .glvault) -->
        <div class="flex flex-col gap-3 p-5" data-testid="restore-zip-card">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="max-w-md">
              <div class="text-sm font-medium text-[var(--text-primary)]">Restore from backup</div>
              <p class="mt-1 text-xs text-[var(--warning-text)]">
                Replaces the entire vault with the archive contents after password confirmation.
                Entry bounds, evidence SHA-256 and the audit hash chain are verified before
                anything is written.
              </p>
            </div>
            <label
              class="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 active:scale-[0.97]"
            >
              <RefreshCw class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Choose backup…</span>
              <input
                type="file"
                accept=".zip,.glvault,application/zip,application/octet-stream"
                data-testid="restore-zip-input"
                class="sr-only"
                onchange={handleRestoreFile}
              />
            </label>
          </div>

          {#if restoreError}
            <p class="text-xs text-[var(--error-text)]" role="alert" data-testid="restore-error">
              {restoreError}
            </p>
          {/if}
          {#if restoreDone}
            <p class="text-xs text-[var(--success-text)]" data-testid="restore-success">
              Restore complete — the vault now matches the backup archive.
            </p>
          {/if}

          {#if restoreSealed}
            <div class="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
              <p class="text-xs text-[var(--text-secondary)]">
                This file is encrypted. Enter the passphrase it was exported with.
              </p>
              <div class="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  autocomplete="off"
                  placeholder="Backup passphrase"
                  aria-label="Backup passphrase"
                  data-testid="restore-glvault-passphrase"
                  bind:value={restorePassphrase}
                  class="min-h-[40px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:max-w-xs"
                />
                <button
                  type="button"
                  onclick={handleUnlockGlvault}
                  disabled={restoreBusy || !restorePassphrase}
                  data-testid="restore-glvault-unlock"
                  class="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 active:scale-[0.97] disabled:opacity-60"
                >
                  <KeyRound class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Unlock archive</span>
                </button>
              </div>
            </div>
          {/if}

          {#if restorePreview}
            <div class="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
              <p class="text-xs font-medium text-[var(--text-primary)]" data-testid="restore-preview">
                {restorePreview.brokers} broker records · {restorePreview.evidence} evidence files ·
                {restorePreview.audit} audit entries · {restorePreview.customs} custom brokers
              </p>
              <p class="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Matches account {session.account.email}. Restoring overwrites your current vault.
              </p>
              <div class="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  autocomplete="current-password"
                  placeholder="Account password"
                  aria-label="Account password to confirm restore"
                  bind:value={restorePassword}
                  data-testid="restore-password"
                  class="min-h-[40px] flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  autocomplete="off"
                  placeholder="Type RESTORE to confirm"
                  aria-label="Type RESTORE to confirm"
                  bind:value={restoreConfirm}
                  data-testid="restore-confirm"
                  class="min-h-[40px] flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  disabled={restoreBusy || restoreConfirm.trim() !== 'RESTORE'}
                  onclick={() => void handleRestoreSubmit()}
                  data-testid="restore-submit"
                  class="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                >
                  <RefreshCw class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{restoreBusy ? 'Restoring…' : 'Restore & Overwrite'}</span>
                </button>
              </div>
            </div>
          {/if}
        </div>

        <div class="flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <div class="text-sm font-medium text-[var(--danger-text)]">
              Delete local account &amp; wipe vault
            </div>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
              Password-verified removal of all local encrypted records and evidence.
            </p>
          </div>
          <button
            type="button"
            onclick={onOpenWipeModal}
            class="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 whitespace-nowrap shrink-0 active:scale-[0.97]"
          >
            <Trash2 class="w-3.5 h-3.5 text-[var(--danger-icon)]" aria-hidden="true" />
            <span>Wipe All Local Data</span>
          </button>
        </div>
      </div>
    {/if}
  </div>
</div>
