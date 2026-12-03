<script lang="ts">
  import { onMount } from 'svelte';
  import {
    addCustomBroker,
    changeLocalPassword,
    deleteCustomBroker,
    mutateBrokerState,
    restoreVaultFromZip,
    rotateRecoveryKey,
    saveExposureInVault,
    saveProfileInVault,
    syncVaultNow,
    updateCustomBroker,
    verifyLedgerChain,
    wipeLocalAccountAndVault,
    zeroSession,
    type UnlockedSession,
  } from './lib/account-vault';
  import { bootstrapServerSession, getRecheckAlertsOnServer, signoutOnServer } from './lib/api-client';
  import { AUTOLOCK_CHANGED_EVENT, AUTOLOCK_NEVER_MIN, loadAutoLockMinutes } from './lib/auto-lock';
  import { BROKER_SPECS } from './lib/brokers';
  import { listEffectiveSpecs } from './lib/custom-brokers';
  import { triggerBlobDownload } from './lib/evidence-helper';
  import { normalizeExposureState } from './lib/exposure';
  import { runPreFlight } from './lib/preflight';
  import { resolveScanTarget } from './lib/state-machine';
  import type { ActiveRoute, LegalTab } from './lib/routes';
  import { exportVaultZipBundle } from './lib/zip';
  import type {
    BrokerCategory,
    BrokerSpec,
    EvidenceOrigin,
    LedgerVerificationResult,
    UserProfile,
  } from './types/ghostledger';
  import AppFooter from './components/AppFooter.svelte';
  import AuthViews from './components/AuthViews.svelte';
  import BrokerDetailView from './components/BrokerDetailView.svelte';
  import CommandLauncher from './components/CommandLauncher.svelte';
  import DashboardView, { type CategoryFilter } from './components/DashboardView.svelte';
  import DeleteAccountModal from './components/DeleteAccountModal.svelte';
  import ExposureView from './components/ExposureView.svelte';
  import LedgerView from './components/LedgerView.svelte';
  import LegalModal from './components/LegalModal.svelte';
  import MobileBottomBar from './components/MobileBottomBar.svelte';
  import PauseModal from './components/PauseModal.svelte';
  import ProfileOnboardingView from './components/ProfileOnboardingView.svelte';
  import ProfileView from './components/ProfileView.svelte';
  import SkeletonLoader from './components/SkeletonLoader.svelte';
  import TopBar from './components/TopBar.svelte';

  type ThemeMode = 'dark' | 'light';
  const THEME_STORAGE_KEY = 'ghostledger.theme.v1';

  function readInitialTheme(): ThemeMode {
    if (typeof window === 'undefined') return 'dark';
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // Ignore restricted storage contexts
    }
    return 'dark';
  }

  let theme = $state<ThemeMode>(readInitialTheme());
  let session = $state<UnlockedSession | null>(null);
  let hydratingSession = $state(true);
  let activeServerEmail = $state<string | undefined>(undefined);
  let initialResetToken = $state<string | null>(
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('reset_token')
      : null
  );

  let activeRoute = $state<ActiveRoute>('dashboard');
  let dashboardCategory = $state<CategoryFilter>('all');
  let selectedBrokerId = $state('whitepages');
  let activeBanner = $state<string | null>(null);
  let launcherOpen = $state(false);
  let wipeModalOpen = $state(false);
  let legalModalOpen = $state(false);
  let legalTab = $state<LegalTab>('privacy');
  let pauseState = $state<{ brokerId: string; mode: 'scan' | 'opt_out' } | null>(null);
  // Guided sweep: ordered queue of broker ids; the PauseModal advances through it on
  // Continue or Abort, and "End sweep" clears it.
  let sweepQueue = $state<string[]>([]);
  let sweepIndex = $state(0);
  let ledgerStatus = $state<LedgerVerificationResult>({
    valid: true,
    count: 0,
    broken_at_seq: null,
    reason: null,
  });

  $effect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures
    }
  });

  onMount(() => {
    let cancelled = false;
    void bootstrapServerSession()
      .then((res) => {
        if (cancelled) return;
        if (res.authenticated && res.user) {
          activeServerEmail = res.user.email;
        }
      })
      .catch(() => {
        // Offline or initial bootstrap retry safe
      })
      .finally(() => {
        if (!cancelled) hydratingSession = false;
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!session) return;
    let cancelled = false;
    void verifyLedgerChain(session.vault.audit_log).then((res) => {
      if (!cancelled) ledgerStatus = res;
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!session) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        launcherOpen = !launcherOpen;
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const hasProfile = $derived(
    Boolean(
      session?.vault.profile?.first_name?.trim() && session?.vault.profile?.last_name?.trim()
    )
  );
  // Catalog specs plus this vault's own custom brokers. Every lookup below goes
  // through this index, so a custom broker behaves exactly like a catalog one.
  const effectiveSpecs = $derived(
    session ? listEffectiveSpecs(session.vault) : BROKER_SPECS
  );
  const specIndex = $derived.by(() => {
    const index: Record<string, BrokerSpec> = {};
    for (const spec of effectiveSpecs) index[spec.id] = spec;
    return index;
  });
  function getSpec(id: string): BrokerSpec | undefined {
    return specIndex[id];
  }
  const selectedSpec = $derived(getSpec(selectedBrokerId));
  const selectedRecord = $derived(session ? session.vault.records[selectedBrokerId] : undefined);
  const pauseSpec = $derived(pauseState ? getSpec(pauseState.brokerId) : undefined);
  const pauseRecord = $derived(
    pauseState && session ? session.vault.records[pauseState.brokerId] : undefined
  );

  function openLegal(tab: LegalTab) {
    legalTab = tab;
    legalModalOpen = true;
  }

  function handleToggleTheme(next?: ThemeMode) {
    theme = next ?? (theme === 'dark' ? 'light' : 'dark');
  }

  let demoIdentifiers = $state<string[] | null>(null);

  async function handleLoadDemo() {
    // Compile-time gate: without the flag, Rollup drops the seed chunk from the build.
    if (import.meta.env?.VITE_DEMO_MODE !== '1') return;
    const { buildDemoSession, DEMO_IDENTIFIERS } = await import('./lib/demo');
    session = await buildDemoSession();
    activeServerEmail = session.email;
    demoIdentifiers = [...DEMO_IDENTIFIERS];
    activeRoute = 'dashboard';
    activeBanner = null;
  }

  /** Demo vaults are seeded, not server-backed: refuse writes instead of failing a fetch. */
  function isDemoWriteBlocked(): boolean {
    if (!demoIdentifiers) return false;
    activeBanner = 'Demo data is read-only. Load the live app to change anything.';
    return true;
  }

  async function handleReverifyLedger() {
    if (!session) return;
    ledgerStatus = await verifyLedgerChain(session.vault.audit_log);
  }

  async function handleLockVault() {
    if (!demoIdentifiers) await signoutOnServer();
    if (session) zeroSession(session);
    session = null;
    activeServerEmail = undefined;
    demoIdentifiers = null;
    activeBanner = null;
    pauseState = null;
    // A locked vault cannot resume a sweep; stale queue must not hijack the next flow.
    sweepQueue = [];
    sweepIndex = 0;
    launcherOpen = false;
    activeRoute = 'dashboard';
  }

  // --- Idle vault auto-lock ---------------------------------------------------------
  // Any interaction re-arms the timer; expiry locks exactly like the manual lock (server
  // signout + zeroed key material). armAutoLock reads the preference fresh from storage on
  // every call, so a change made in ProfileView applies at the next activity tick — and the
  // settings event below applies it immediately.
  let autoLockTimer: number | null = null;

  function armAutoLock(): void {
    if (autoLockTimer !== null) window.clearTimeout(autoLockTimer);
    const minutes = loadAutoLockMinutes();
    if (minutes === AUTOLOCK_NEVER_MIN) return;
    autoLockTimer = window.setTimeout(() => {
      void handleLockVault();
    }, minutes * 60_000);
  }

  $effect(() => {
    if (!session) {
      if (autoLockTimer !== null) {
        window.clearTimeout(autoLockTimer);
        autoLockTimer = null;
      }
      return;
    }

    armAutoLock();
    // visibilitychange is declared on DocumentEventMap but bubbles to window like the rest.
    const activity: Array<keyof WindowEventMap | keyof DocumentEventMap> = [
      'pointerdown',
      'keydown',
      'wheel',
      'touchstart',
      'visibilitychange',
    ];
    const onActivity = () => armAutoLock();
    for (const type of activity) window.addEventListener(type, onActivity, { passive: true });
    const onSettingChanged = () => armAutoLock();
    window.addEventListener(AUTOLOCK_CHANGED_EVENT, onSettingChanged);

    return () => {
      for (const type of activity) window.removeEventListener(type, onActivity);
      window.removeEventListener(AUTOLOCK_CHANGED_EVENT, onSettingChanged);
      if (autoLockTimer !== null) {
        window.clearTimeout(autoLockTimer);
        autoLockTimer = null;
      }
    };
  });

  function handleOpenBroker(brokerId: string) {
    selectedBrokerId = brokerId;
    activeRoute = 'detail';
  }

  /** Wave B entry point: validate + persist in the vault, then show what was added. */
  async function handleAddCustomBroker(input: {
    name: string;
    opt_out_url: string;
    jurisdiction: 'ccpa' | 'gdpr' | 'pdpa';
    recheck_days: number;
  }): Promise<void> {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    const updated = await addCustomBroker(session, input);
    session = updated;
    const added = updated.vault.custom_brokers?.at(-1);
    if (added) handleOpenBroker(added.id);
  }

  async function handleUpdateCustomBroker(input: {
    name: string;
    opt_out_url: string;
    jurisdiction: 'ccpa' | 'gdpr' | 'pdpa';
    recheck_days: number;
  }): Promise<void> {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    session = await updateCustomBroker(session, { id: selectedSpec.id, ...input });
  }

  async function handleDeleteCustomBroker(confirmationText: string): Promise<void> {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    session = await deleteCustomBroker(session, { id: selectedSpec.id, confirmationText });
    activeRoute = 'dashboard';
  }

  // --- Recheck digest preference (Stage 2.6 Wave B) --------------------------------
  let recheckAlertsEnabled = $state(false);
  let recheckPrefsLoaded = $state(false);

  // One read per unlocked session. A failed GET keeps the opt-in default (off)
  // and never re-fires, so a persistently failing endpoint cannot loop.
  $effect(() => {
    if (!session) {
      recheckPrefsLoaded = false;
      return;
    }
    if (recheckPrefsLoaded) return;
    if (demoIdentifiers) {
      // Demo vault is not server-backed; skip the cookie-gated preference read.
      recheckPrefsLoaded = true;
      return;
    }
    recheckPrefsLoaded = true;
    void getRecheckAlertsOnServer()
      .then((r) => {
        recheckAlertsEnabled = r.recheckAlertsEnabled;
      })
      .catch(() => {});
  });

  async function handleSetRecheckAlerts(enabled: boolean): Promise<void> {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    // Pushes the flag plus the bare nextRecheckAt integer in one vault sync —
    // enabling while already overdue schedules immediately.
    await syncVaultNow(session, { recheckAlertsEnabled: enabled });
    recheckAlertsEnabled = enabled;
  }

  // --- Backup ZIP restore (Stage 2.7 Wave A) ---------------------------------------
  async function handleRestoreBackup(
    bytes: Uint8Array,
    password: string,
    confirmationText: string
  ): Promise<void> {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    // Throws (bad password / invalid archive) without touching the session;
    // on success the whole session reference is swapped to the restored vault.
    session = await restoreVaultFromZip(session, bytes, { password, confirmationText });
  }

  function handleLaunchFlow(brokerId: string, mode: 'scan' | 'opt_out') {
    if (!session) return;
    // Manual launch: abandon any in-flight sweep so its advance logic cannot fire
    // against this unrelated flow.
    sweepQueue = [];
    sweepIndex = 0;
    const spec = getSpec(brokerId);
    const rec = session.vault.records[brokerId];
    if (!spec || !rec) return;

    const preflight = runPreFlight({
      vaultUnlocked: true,
      profile: session.vault.profile,
      spec,
      record: rec,
      mode,
    });

    if (!preflight.ok) {
      activeBanner =
        preflight.message ?? 'Pre-flight check blocked execution — verify your profile fields.';
      return;
    }

    activeBanner = null;
    pauseState = { brokerId, mode };
  }

  function handleStartSweep(brokerIds: string[]) {
    if (brokerIds.length === 0) return;
    sweepQueue = brokerIds;
    sweepIndex = 0;
    activeBanner = null;
    pauseState = { brokerId: brokerIds[0], mode: 'scan' };
  }

  /**
   * Sweep advance: after Continue or Abort, move to the next queued broker (re-running
   * the normal pre-flight gate) or end the sweep. Returns true when another modal opens.
   */
  function advanceSweep(): boolean {
    const next = sweepIndex + 1;
    if (next >= sweepQueue.length) {
      endSweep();
      return false;
    }
    sweepIndex = next;
    const nextId = sweepQueue[next];
    // Queue was built preflight-ready, but re-run the gate: profile/record state may
    // have changed while earlier steps ran.
    if (session) {
      const spec = getSpec(nextId);
      const rec = session.vault.records[nextId];
      const preflight = spec && rec
        ? runPreFlight({
            vaultUnlocked: true,
            profile: session.vault.profile,
            spec,
            record: rec,
            mode: 'scan',
          })
        : null;
      if (preflight && preflight.ok) {
        pauseState = { brokerId: nextId, mode: 'scan' };
        return true;
      }
      activeBanner =
        preflight?.message ??
        `Sweep stopped at ${spec?.name ?? nextId} — pre-flight check blocked execution.`;
    }
    endSweep();
    return false;
  }

  function endSweep() {
    sweepQueue = [];
    sweepIndex = 0;
    pauseState = null;
  }

  async function handleCompleteScan(
    found: boolean,
    profileUrl: string,
    evidence: { fileName: string; mimeType: string; dataUrl: string; origin: EvidenceOrigin }
  ) {
    if (isDemoWriteBlocked()) return;
    if (!session || !pauseState) return;
    const rec = session.vault.records[pauseState.brokerId];
    const spec = getSpec(pauseState.brokerId);
    if (!rec || !spec) return;

    const isConfirmedRecheck = rec.state === 'confirmed_removed';
    // One source of truth for where a scan lands: every path is matrix-valid, and
    // null (no state change) still records evidence plus the recheck clock.
    const targetState = resolveScanTarget(rec.state, found);

    const updated = await mutateBrokerState(session, {
      brokerId: pauseState.brokerId,
      targetState,
      profileUrl,
      // The scan itself is the probe; a later `confirmed_removed` must respect it.
      probe: { record_present: found },
      evidence: {
        kind: found ? 'scan_found' : isConfirmedRecheck ? 'recheck' : 'scan_not_found',
        origin: evidence.origin,
        file_name: evidence.fileName,
        mime_type: evidence.mimeType,
        data_url: evidence.dataUrl,
        note: `Scan on ${spec.name}`,
      },
      auditAction: targetState === null ? 'recheck' : 'state_transition',
      auditSummary: found
        ? isConfirmedRecheck
          ? `Reappearance detected during scheduled recheck on ${spec.name}`
          : `Exposure located on ${spec.name}`
        : `Clean scan confirmed on ${spec.name}`,
    });
    session = updated;
    // During a sweep, advance (which sets pauseState for the next broker or ends it);
    // otherwise just close the modal.
    if (sweepQueue.length > 0) advanceSweep();
    else pauseState = null;
  }

  async function handleCompleteOptOut(
    nextState: 'submitted' | 'awaiting_email',
    profileUrl: string,
    evidence: { fileName: string; mimeType: string; dataUrl: string; origin: EvidenceOrigin }
  ) {
    if (isDemoWriteBlocked()) return;
    if (!session || !pauseState) return;
    const spec = getSpec(pauseState.brokerId);
    if (!spec) return;

    const updated = await mutateBrokerState(session, {
      brokerId: pauseState.brokerId,
      targetState: nextState,
      profileUrl,
      evidence: {
        kind: 'after_submit',
        origin: evidence.origin,
        file_name: evidence.fileName,
        mime_type: evidence.mimeType,
        data_url: evidence.dataUrl,
        note: `Opt-out submission recorded for ${spec.name}`,
      },
      auditSummary:
        nextState === 'awaiting_email'
          ? `Submitted opt-out for ${spec.name}; awaiting email verification`
          : `Submitted opt-out for ${spec.name}`,
    });
    session = updated;
    if (sweepQueue.length > 0) advanceSweep();
    else pauseState = null;
  }

  async function handleAbortGate(reason: string) {
    if (isDemoWriteBlocked()) return;
    if (!session || !pauseState) {
      pauseState = null;
      sweepQueue = [];
      sweepIndex = 0;
      return;
    }
    const spec = getSpec(pauseState.brokerId);
    const updated = await mutateBrokerState(session, {
      brokerId: pauseState.brokerId,
      targetState: null,
      auditAction: 'scan_aborted',
      auditSummary: `${spec?.name ?? pauseState.brokerId}: ${reason}`,
    });
    session = updated;
    activeBanner = reason;
    // Abort also advances the sweep (spec: Continue or Abort moves to the next broker).
    if (sweepQueue.length > 0) advanceSweep();
    else pauseState = null;
  }

  async function handleAttachAfterSubmitProof(evidence: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
    origin: EvidenceOrigin;
  }) {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    const spec = getSpec(selectedBrokerId);
    const updated = await mutateBrokerState(session, {
      brokerId: selectedBrokerId,
      targetState: null,
      evidence: {
        kind: 'after_submit',
        origin: evidence.origin,
        file_name: evidence.fileName,
        mime_type: evidence.mimeType,
        data_url: evidence.dataUrl,
        note: `Post-submission confirmation proof for ${spec?.name ?? selectedBrokerId}`,
      },
      auditAction: 'recheck',
      auditSummary: `Attached post-submission SHA-256 verification proof for ${spec?.name ?? selectedBrokerId}`,
    });
    session = updated;
  }

  async function handleAttachBrokerReply(payload: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
    note: string;
  }) {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    const spec = getSpec(selectedBrokerId);
    const updated = await mutateBrokerState(session, {
      brokerId: selectedBrokerId,
      targetState: null,
      evidence: {
        kind: 'broker_reply',
        // The reply was pasted by the user; it is never an independent probe.
        origin: 'self_attested_receipt',
        file_name: payload.fileName,
        mime_type: payload.mimeType,
        data_url: payload.dataUrl,
        note: payload.note,
      },
      auditAction: 'broker_reply_attached',
      auditSummary: `Attached broker reply for ${spec?.name ?? selectedBrokerId}`,
    });
    session = updated;
  }

  async function handleConfirmRemoved() {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    const spec = getSpec(selectedBrokerId);
    const updated = await mutateBrokerState(session, {
      brokerId: selectedBrokerId,
      targetState: 'confirmed_removed',
      auditSummary: `Confirmed removal for ${spec?.name ?? selectedBrokerId} (SHA-256 proof verified)`,
    });
    session = updated;
  }

  async function handleSimulateOverdue() {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    const spec = getSpec(selectedBrokerId);
    const pastDue = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const updated = await mutateBrokerState(session, {
      brokerId: selectedBrokerId,
      targetState: null,
      auditAction: 'recheck',
      recheckDueOverride: pastDue,
      auditSummary: `Marked ${spec?.name ?? selectedBrokerId} recheck due for verification escalation`,
    });
    session = updated;
  }

  function handleExportZip() {
    if (!session) return;
    const zipBytes = exportVaultZipBundle(session.vault, session.account);
    triggerBlobDownload(zipBytes, 'ghostledger-export.zip', 'application/zip');
  }

  async function handleSaveProfile(profile: UserProfile) {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    session = await saveProfileInVault(session, profile);
  }

  async function handleCompleteOnboarding(profile: UserProfile) {
    if (isDemoWriteBlocked()) return;
    if (!session) return;
    session = await saveProfileInVault(session, profile);
    activeRoute = 'dashboard';
  }
</script>

{#if hydratingSession}
  <SkeletonLoader variant="auth" />
{:else if !session}
  <AuthViews
    {activeServerEmail}
    {initialResetToken}
    {theme}
    onToggleTheme={() => handleToggleTheme()}
    onAuthenticated={(unlocked) => {
      session = unlocked;
      activeServerEmail = unlocked.email;
      initialResetToken = null;
      activeRoute = 'dashboard';
    }}
    onSignOutServer={async () => {
      await signoutOnServer();
      activeServerEmail = undefined;
    }}
    onOpenLegal={openLegal}
    onLoadDemo={handleLoadDemo}
  />
{:else if !hasProfile}
  <ProfileOnboardingView
    {session}
    {theme}
    onToggleTheme={() => handleToggleTheme()}
    onCompleteProfile={handleCompleteOnboarding}
    onLockVault={() => void handleLockVault()}
    onOpenLegal={openLegal}
  />
{:else}
  <div class="min-h-screen flex flex-col">
    <TopBar
      {activeRoute}
      {theme}
      onToggleTheme={() => handleToggleTheme()}
      onOpenLauncher={() => {
        launcherOpen = true;
      }}
      onNavigate={(route) => {
        activeRoute = route;
      }}
      onLockVault={() => void handleLockVault()}
    />

    <main class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 pb-24 sm:px-6 md:pb-8">
      {#if demoIdentifiers}
        <div
          role="status"
          class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-accent)] bg-[var(--bg-tint)] px-4 py-3 text-xs text-[var(--text-secondary)]"
        >
          <div class="space-y-1">
            <div class="font-semibold text-[var(--text-primary)]">Demo data · not live</div>
            <div class="text-[var(--text-muted)]">{demoIdentifiers.join(' · ')}</div>
          </div>
          <button
            type="button"
            onclick={() => void handleLoadDemo()}
            class="inline-flex min-h-[32px] items-center rounded-md border border-[var(--border-strong)] px-3 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            Reset demo
          </button>
        </div>
      {/if}
      {#if activeRoute === 'dashboard'}
        <DashboardView
          records={session.vault.records}
          specs={effectiveSpecs}
          profile={session.vault.profile}
          {hasProfile}
          breachFindings={normalizeExposureState(session.vault.exposure).findings}
          {ledgerStatus}
          preflightBanner={activeBanner}
          selectedCategory={dashboardCategory}
          onCategoryChange={(cat) => {
            dashboardCategory = cat;
          }}
          onDismissBanner={() => {
            activeBanner = null;
          }}
          onOpenBroker={handleOpenBroker}
          onLaunchFlow={handleLaunchFlow}
          onStartSweep={handleStartSweep}
          onGoToProfile={() => {
            activeRoute = 'profile';
          }}
          onGoToLedger={() => {
            activeRoute = 'ledger';
          }}
          onAddCustomBroker={handleAddCustomBroker}
        />
      {:else if activeRoute === 'exposure'}
        <ExposureView
          accountEmail={session.email}
          exposure={normalizeExposureState(session.vault.exposure)}
          records={session.vault.records}
          specs={effectiveSpecs}
          onSaveExposure={async (nextExposure, action, summary) => {
            if (isDemoWriteBlocked()) return;
            if (!session) return;
            session = await saveExposureInVault(session, nextExposure, action, summary);
          }}
          onOpenCatalogCategory={(category: BrokerCategory) => {
            dashboardCategory = category;
            activeRoute = 'dashboard';
          }}
        />
      {:else if activeRoute === 'detail' && selectedSpec && selectedRecord}
        <BrokerDetailView
          spec={selectedSpec}
          record={selectedRecord}
          profile={session.vault.profile}
          auditLog={session.vault.audit_log}
          {ledgerStatus}
          onBack={() => {
            activeRoute = 'dashboard';
          }}
          onLaunchFlow={(mode) => handleLaunchFlow(selectedSpec.id, mode)}
          onConfirmRemoved={handleConfirmRemoved}
          onAttachBrokerReply={handleAttachBrokerReply}
          onAttachAfterSubmitProof={handleAttachAfterSubmitProof}
          onSimulateOverdueForPreview={handleSimulateOverdue}
          onUpdateCustomBroker={handleUpdateCustomBroker}
          onDeleteCustomBroker={handleDeleteCustomBroker}
        />
      {:else if activeRoute === 'ledger'}
        <LedgerView
          entries={session.vault.audit_log}
          records={session.vault.records}
          specs={effectiveSpecs}
          verification={ledgerStatus}
          onReverify={handleReverifyLedger}
        />
      {:else if activeRoute === 'profile'}
        <ProfileView
          {session}
          {theme}
          onToggleTheme={handleToggleTheme}
          onSaveProfile={handleSaveProfile}
          onChangePassword={async (curr, next) => {
            if (!session) return;
            session = await changeLocalPassword(session, curr, next);
          }}
          onRotateRecoveryKey={async (curr) => {
            if (!session) throw new Error('Vault locked.');
            const res = await rotateRecoveryKey(session, curr);
            session = res.session;
            return res.recoveryKey;
          }}
          onOpenWipeModal={() => {
            wipeModalOpen = true;
          }}
          recheckAlertsEnabled={recheckAlertsEnabled}
          onSetRecheckAlerts={handleSetRecheckAlerts}
          onRestoreBackup={handleRestoreBackup}
        />
      {/if}
    </main>

    <AppFooter maxWidthClass="max-w-6xl" onOpenLegal={openLegal} />

    <MobileBottomBar
      {activeRoute}
      onNavigate={(route) => {
        activeRoute = route;
      }}
      onOpenLauncher={() => {
        launcherOpen = true;
      }}
    />

    {#if pauseSpec && pauseRecord && pauseState}
      <PauseModal
        open={true}
        mode={pauseState.mode}
        spec={pauseSpec}
        record={pauseRecord}
        profile={session.vault.profile}
        sweepProgress={sweepQueue.length > 0
          ? {
              position: sweepIndex + 1,
              total: sweepQueue.length,
              nextName:
                sweepIndex + 1 < sweepQueue.length
                  ? (getSpec(sweepQueue[sweepIndex + 1])?.name ?? null)
                  : null,
            }
          : null}
        onAbort={(reason) => void handleAbortGate(reason)}
        onCompleteScan={(found, url, ev) => void handleCompleteScan(found, url, ev)}
        onCompleteOptOut={(nextState, url, ev) => void handleCompleteOptOut(nextState, url, ev)}
        onEndSweep={endSweep}
      />
    {/if}

    <DeleteAccountModal
      open={wipeModalOpen}
      onCancel={() => {
        wipeModalOpen = false;
      }}
      onConfirmWipe={async (pw, confirmText) => {
        if (!session) return;
        await wipeLocalAccountAndVault(session, pw, confirmText);
        wipeModalOpen = false;
        session = null;
        activeServerEmail = undefined;
        activeRoute = 'dashboard';
      }}
    />

    <CommandLauncher
      open={launcherOpen}
      onClose={() => {
        launcherOpen = false;
      }}
      records={session.vault.records}
      specs={effectiveSpecs}
      {theme}
      onNavigate={(route) => {
        activeRoute = route;
      }}
      onOpenBroker={handleOpenBroker}
      onLaunchFlow={handleLaunchFlow}
      onToggleTheme={() => handleToggleTheme()}
      onExportZip={handleExportZip}
      onReverifyLedger={() => void handleReverifyLedger()}
      onLockVault={() => void handleLockVault()}
    />
  </div>
{/if}

<LegalModal
  open={legalModalOpen}
  activeTab={legalTab}
  onChangeTab={(tab) => {
    legalTab = tab;
  }}
  onClose={() => {
    legalModalOpen = false;
  }}
/>
