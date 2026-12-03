<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    Database,
    KeyRound,
    Lock,
    Moon,
    ShieldCheck,
    Sun,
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
  import SecuritySessionsPane from './SecuritySessionsPane.svelte';
  import BackupRestorePane from './BackupRestorePane.svelte';
  import ProfileForm from './ProfileForm.svelte';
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
      <ProfileForm
        {firstName}
        {lastName}
        {email}
        {aliases}
        bind:aliasInput
        {aliasInputValid}
        onAddAlias={addAlias}
        onRemoveAlias={removeAlias}
        bind:city
        bind:stateCode
        bind:phone
        bind:streetAddress
        bind:zipCode
        bind:birthYear
        bind:altEmailsText
        bind:altPhonesText
        {busy}
        onSubmit={handleSaveLocation}
      />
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
      <SecuritySessionsPane
        {error}
        {statusMessage}
        {securityFeed}
        {loadingSecurity}
        onRefreshSecurity={loadSecurityFeed}
        {mfaEnabled}
        {mfaPhase}
        bind:mfaRecoveryCodes
        {mfaQr}
        {mfaUri}
        {mfaSecret}
        bind:mfaCode
        bind:mfaDisablePassword
        {mfaBusy}
        onMfaSetup={handleMfaSetup}
        onMfaEnable={handleMfaEnable}
        onMfaDisable={handleMfaDisable}
        onCopyRecoveryCodes={handleCopyRecoveryCodes}
        onDownloadRecoveryCodes={handleDownloadRecoveryCodes}
        {sessions}
        {sessionsBusy}
        onRevokeSession={handleRevokeSession}
        onSignOutOtherDevices={handleSignOutOtherDevices}
        {autoLockMin}
        onAutoLockChange={handleAutoLockChange}
        {recheckAlertsEnabled}
        {recheckBusy}
        {recheckError}
        onRecheckToggle={handleRecheckToggle}
      />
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
      <BackupRestorePane
        {session}
        bind:glvaultPassphrase
        {glvaultBusy}
        {glvaultError}
        {glvaultStatus}
        onExportZip={handleExportZip}
        onExportGlvault={handleExportGlvault}
        {restoreError}
        {restoreDone}
        {restoreSealed}
        {restoreBusy}
        onRestoreFile={handleRestoreFile}
        bind:restorePassphrase
        onUnlockGlvault={handleUnlockGlvault}
        {restorePreview}
        bind:restorePassword
        bind:restoreConfirm
        onRestoreSubmit={handleRestoreSubmit}
        {onOpenWipeModal}
      />
    {/if}
  </div>
</div>
