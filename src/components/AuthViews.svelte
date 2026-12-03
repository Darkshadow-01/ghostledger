<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import {
    Check,
    Clock,
    Copy,
    Download,
    Eye,
    EyeOff,
    KeyRound,
    Moon,
    ShieldCheck,
    Sun,
  } from 'lucide-svelte';
  import {
    completeTimedPasswordReset,
    createLocalAccount,
    recoverAccountOffline,
    signInLocalAccount,
    type UnlockedSession,
  } from '../lib/account-vault';
  import { hasMinPasswordLength, isValidEmail } from '../lib/auth-validation';
  import {
    pickRecoverySegment,
    recoverySegmentMatches,
    type RecoveryCheck,
  } from '../lib/recovery-check';
  import {
    requestResetLinkOnServer,
    validateResetTokenOnServer,
    completeMfaChallengeOnServer,
  } from '../lib/api-client';
  import type { ServerUserPayload } from '../types/ghostledger';
  import { BROKER_SPECS } from '../lib/brokers';
  import { triggerBlobDownload } from '../lib/evidence-helper';
  import type { LegalTab } from '../lib/routes';
  import AppFooter from './AppFooter.svelte';

  type AuthMode = 'signin' | 'signup' | 'recover' | 'reset-request' | 'reset-confirm' | 'mfa-challenge';

  let {
    activeServerEmail = undefined,
    initialResetToken = null,
    theme,
    onToggleTheme,
    onAuthenticated,
    onSignOutServer,
    onOpenLegal,
    onLoadDemo,
  }: {
    activeServerEmail?: string;
    initialResetToken?: string | null;
    theme: 'dark' | 'light';
    onToggleTheme: () => void;
    onAuthenticated: (session: UnlockedSession) => void;
    onSignOutServer: () => Promise<void>;
    onOpenLegal: (tab: LegalTab) => void;
    /** Present only in opt-in demo builds. */
    onLoadDemo?: () => Promise<void>;
  } = $props();

  const DEMO_MODE = import.meta.env?.VITE_DEMO_MODE === '1';
  let demoBusy = $state(false);

  async function handleLoadDemo() {
    if (!onLoadDemo || demoBusy) return;
    demoBusy = true;
    try {
      await onLoadDemo();
    } finally {
      demoBusy = false;
    }
  }

  function formatCountdown(seconds: number): string {
    const safe = Math.max(0, seconds);
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  let mode = $state<AuthMode>('signin');

  // Sign Up state
  let signupEmail = $state('');
  let signupPassword = $state('');
  let showSignupPw = $state(false);
  let consentChecked = $state(false);
  let pendingRecovery = $state<{
    session: UnlockedSession;
    recoveryKey: string;
  } | null>(null);
  let recoveryConfirmed = $state(false);
  let copiedKey = $state(false);
  /** One random non-GL segment the person must retype before the vault opens. */
  let recoveryCheck = $state<RecoveryCheck>({ index: 0, segment: '' });
  let recoveryCheckInput = $state('');

  // Sign In state
  let signinEmail = $state('');
  let signinPassword = $state('');
  let showSigninPw = $state(false);

  // Second-factor challenge state: the pending signInLocalAccount promise is resolved from
  // this form, so a wrong code simply stays here and retries instead of aborting sign-in.
  let mfaChallengeToken = $state('');
  let mfaCode = $state('');
  let mfaRecoveryCode = $state('');
  let mfaUseRecovery = $state(false);
  let mfaResolver: ((result: {
    authenticated: true;
    csrfToken: string;
    user: ServerUserPayload;
  }) => void) | null = null;
  let mfaRejecter: ((err: Error) => void) | null = null;

  // Offline Recovery state
  let recoverEmail = $state('');
  let recoverKey = $state('');
  let recoverNewPassword = $state('');
  let showRecoverPw = $state(false);

  // 15-Minute Timed Reset Link state
  let resetReqEmail = $state('');

  let resetToken = $state('');
  let validatingToken = $state(false);
  let validatedReset = $state<{
    maskedEmail: string;
    expiresAt: number;
  } | null>(null);
  let resetRecoveryInput = $state('');
  let resetNewPw = $state('');
  let showResetNewPw = $state(false);
  let nowTick = $state(Date.now());

  let busy = $state(false);
  let error = $state<string | null>(null);
  let noticeMsg = $state<string | null>(null);

  $effect(() => {
    if (initialResetToken && !resetToken) {
      resetToken = initialResetToken;
      validatingToken = true;
      mode = 'reset-confirm';
    }
  });

  $effect(() => {
    if (activeServerEmail) {
      if (!signinEmail) signinEmail = activeServerEmail;
      if (!recoverEmail) recoverEmail = activeServerEmail;
      if (!resetReqEmail) resetReqEmail = activeServerEmail;
    }
  });

  $effect(() => {
    const activeExpiry = validatedReset?.expiresAt;
    if (!activeExpiry) return;
    const timer = window.setInterval(() => {
      nowTick = Date.now();
    }, 1000);
    return () => window.clearInterval(timer);
  });

  $effect(() => {
    if (mode !== 'reset-confirm' || !resetToken) return;
    let cancelled = false;
    validatingToken = true;
    error = null;
    void validateResetTokenOnServer(resetToken)
      .then((res) => {
        if (cancelled) return;
        validatedReset = {
          maskedEmail: res.maskedEmail,
          expiresAt: res.expiresAt,
        };
      })
      .catch((err) => {
        if (cancelled) return;
        validatedReset = null;
        error =
          err instanceof Error
            ? err.message
            : 'This password reset link is invalid or expired after 15 minutes.';
      })
      .finally(() => {
        if (!cancelled) validatingToken = false;
      });
    return () => {
      cancelled = true;
    };
  });

  const signupValid = $derived(
    isValidEmail(signupEmail) && hasMinPasswordLength(signupPassword) && consentChecked
  );
  const signinValid = $derived(isValidEmail(signinEmail) && signinPassword.length > 0);
  const recoverValid = $derived(
    isValidEmail(recoverEmail) &&
      recoverKey.trim().length >= 10 &&
      hasMinPasswordLength(recoverNewPassword)
  );

  const validatedRemainingSec = $derived(
    validatedReset ? Math.max(0, Math.ceil((validatedReset.expiresAt - nowTick) / 1000)) : 0
  );
  const resetConfirmValid = $derived(
    Boolean(validatedReset) &&
      validatedRemainingSec > 0 &&
      hasMinPasswordLength(resetNewPw) &&
      resetRecoveryInput.trim().length >= 10
  );
  const passwordStrengthRatio = $derived(Math.min(signupPassword.length / 16, 1));
  const keyParts = $derived(pendingRecovery ? pendingRecovery.recoveryKey.split('-') : []);
  const recoveryCheckValid = $derived(
    recoverySegmentMatches(recoveryCheck.segment, recoveryCheckInput)
  );

  async function handleSignUp(e: SubmitEvent) {
    e.preventDefault();
    if (!signupValid || busy) return;
    error = null;
    noticeMsg = null;
    busy = true;
    try {
      const result = await createLocalAccount({
        email: signupEmail,
        password: signupPassword,
      });
      pendingRecovery = result;
      recoveryCheck = pickRecoverySegment(result.recoveryKey);
      recoveryCheckInput = '';
      recoveryConfirmed = false;
      copiedKey = false;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to create account.';
    } finally {
      busy = false;
    }
  }

  async function handleSignIn(e: SubmitEvent) {
    e.preventDefault();
    if (!signinValid || busy) return;
    error = null;
    noticeMsg = null;
    busy = true;
    try {
      const session = await signInLocalAccount({
        email: signinEmail,
        password: signinPassword,
        promptMfa: (challengeToken) =>
          new Promise((resolve, reject) => {
            mfaChallengeToken = challengeToken;
            mfaCode = '';
            mfaRecoveryCode = '';
            mfaUseRecovery = false;
            error = null;
            busy = false; // the challenge form owns interaction from here
            mfaResolver = resolve;
            mfaRejecter = reject;
            mode = 'mfa-challenge';
          }),
      });
      onAuthenticated(session);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Invalid email or password.';
    } finally {
      busy = false;
    }
  }

  const mfaAnswerReady = $derived(
    mfaUseRecovery ? mfaRecoveryCode.trim().length > 0 : /^\d{6}$/.test(mfaCode.trim())
  );

  async function handleMfaChallenge(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !mfaResolver) return;
    error = null;
    busy = true;
    try {
      const result = await completeMfaChallengeOnServer(
        mfaUseRecovery
          ? { challengeToken: mfaChallengeToken, recoveryCode: mfaRecoveryCode.trim() }
          : { challengeToken: mfaChallengeToken, code: mfaCode.trim() }
      );
      const resolve = mfaResolver;
      mfaResolver = null;
      mfaRejecter = null;
      mode = 'signin';
      resolve(result);
    } catch (err) {
      // Keep the pending resolver: the challenge is still single-use and unexpired,
      // so the user retries here rather than restarting sign-in.
      error = err instanceof Error ? err.message : 'That code was not accepted.';
    } finally {
      busy = false;
    }
  }

  function cancelMfaChallenge() {
    const reject = mfaRejecter;
    mfaResolver = null;
    mfaRejecter = null;
    error = null;
    mode = 'signin';
    reject?.(new Error('Sign-in cancelled.'));
  }

  async function handleRecover(e: SubmitEvent) {
    e.preventDefault();
    if (!recoverValid || busy) return;
    error = null;
    noticeMsg = null;
    busy = true;
    try {
      const session = await recoverAccountOffline({
        email: recoverEmail,
        recoveryKey: recoverKey,
        newPassword: recoverNewPassword,
      });
      onAuthenticated(session);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to recover account.';
    } finally {
      busy = false;
    }
  }

  async function handleRequestResetLink(e: SubmitEvent) {
    e.preventDefault();
    if (!isValidEmail(resetReqEmail) || busy) return;
    error = null;
    noticeMsg = null;
    busy = true;
    try {
      await requestResetLinkOnServer(resetReqEmail);
      // Same notice for every address: the server never reveals whether it exists.
      noticeMsg =
        'If that email address is registered, a single-use link is on its way. It expires in 15 minutes.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to send reset link.';
    } finally {
      busy = false;
    }
  }

  async function handleConfirmResetLink(e: SubmitEvent) {
    e.preventDefault();
    if (!resetConfirmValid || !validatedReset || busy) return;
    error = null;
    busy = true;
    try {
      const result = await completeTimedPasswordReset({
        token: resetToken,
        newPassword: resetNewPw,
        recoveryKey: resetRecoveryInput,
      });

      if (window.location.search.includes('reset_token')) {
        window.history.replaceState({}, '', window.location.pathname);
      }

      onAuthenticated(result.session);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to complete password reset.';
    } finally {
      busy = false;
    }
  }

  function handleDownloadRecoveryKey(key: string) {
    const content = [
      'GhostLedger Offline Recovery Key',
      'Keep this file in a secure password manager or offline medium.',
      'This key unwraps your AES-256-GCM encrypted vault if you forget your password.',
      '',
      `Recovery Key: ${key}`,
      `Created: ${new Date().toISOString()}`,
    ].join('\n');
    triggerBlobDownload(
      new TextEncoder().encode(content),
      'ghostledger-recovery-key.txt',
      'text/plain;charset=utf-8'
    );
  }

  async function handleCopyRecoveryKey(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      copiedKey = true;
      setTimeout(() => {
        copiedKey = false;
      }, 2200);
    } catch {
      error = 'Clipboard write failed — please download or transcribe the recovery key manually.';
    }
  }

  function switchMode(next: AuthMode) {
    if (mfaResolver && next !== 'mfa-challenge') {
      // Abandoning the challenge must not leave signInLocalAccount hanging on a
      // promise nobody will ever resolve.
      const reject = mfaRejecter;
      mfaResolver = null;
      mfaRejecter = null;
      reject?.(new Error('Sign-in cancelled.'));
    }
    error = null;
    noticeMsg = null;
    mode = next;
  }
</script>

<div class="min-h-screen flex flex-col">
  <header
    class="sticky top-0 z-30 h-[52px] border-b border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl backdrop-saturate-150"
  >
    <div class="mx-auto flex h-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
      <div class="flex items-center gap-2.5">
        <span class="text-sm font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          GhostLedger
        </span>
      </div>

      <button
        type="button"
        onclick={onToggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        class="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
      >
        {#if theme === 'dark'}
          <Sun class="w-3.5 h-3.5" aria-hidden="true" />
        {:else}
          <Moon class="w-3.5 h-3.5" aria-hidden="true" />
        {/if}
        <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
      </button>
    </div>
  </header>

  <main class="mx-auto flex w-full max-w-5xl flex-1 items-center px-4 py-8 sm:px-6">
    <div class="grid w-full grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
      <aside class="space-y-5 lg:col-span-5">
        <div>
          <div class="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <ShieldCheck class="w-3.5 h-3.5 text-[var(--success-text)]" aria-hidden="true" />
            <span>
              {pendingRecovery
                ? 'Step 2 of 2 · Offline Recovery Backup'
                : mode === 'reset-confirm' || mode === 'reset-request'
                  ? '15-Minute Single-Use Password Reset'
                  : 'Exposure · Cases · Proof'}
            </span>
          </div>

          <h1 class="mt-2 text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            {pendingRecovery
              ? 'Keep a way back into your vault.'
              : 'Find out who is selling your data — and prove it is gone.'}
          </h1>

          <p class="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            {pendingRecovery
              ? 'Your recovery key is the only copy. Store it somewhere safe before continuing to your profile.'
              : 'GhostLedger shows the brokers that list you, walks you through each opt-out, and keeps a dated receipt you can hand to a regulator. Your profile never leaves this device unencrypted.'}
          </p>
        </div>

        <details class="surface-tint rounded-xl px-4 py-3 text-xs">
          <summary class="cursor-pointer list-none font-medium text-[var(--text-secondary)]">
            How this works
          </summary>
          <p class="mt-2 leading-relaxed text-[var(--text-muted)]">
            Your password unlocks a vault key that only your browser holds. The server stores
            encrypted envelopes it cannot read, and every change is chained with SHA-256 so
            tampering is visible.
          </p>
          <dl class="mt-3 divide-y divide-[var(--border-hairline)]">
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Password auth</dt>
            <dd class="font-mono-tabular text-[var(--text-primary)]">
              scrypt + HttpOnly cookie
            </dd>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Vault encryption</dt>
            <dd class="font-mono-tabular text-[var(--text-primary)]">AES-256-GCM</dd>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Reset link expiry</dt>
            <dd class="font-mono-tabular text-[var(--text-primary)]">
              15 min · Single-use
            </dd>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Tracked brokers</dt>
            <dd class="font-mono-tabular text-[var(--success-text)]">
              {BROKER_SPECS.length} brokers · SHA-256 chain
            </dd>
          </div>
          </dl>
        </details>
      </aside>

      <section class="surface-elevated overflow-hidden rounded-xl p-6 sm:p-8 lg:col-span-7">
        {#if pendingRecovery}
          <div in:fly={{ y: 8, duration: 180 }}>
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 text-[var(--warning-text)]">
                <KeyRound class="w-4 h-4" aria-hidden="true" />
                <span class="text-xs font-medium">One-Time Recovery Key</span>
              </div>
              <span class="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                AES-256 Key Wrap
              </span>
            </div>

            <h2 class="mt-3 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Save your recovery key now
            </h2>
            <p class="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
              This is the only copy you will ever see. You will need it to decrypt existing vault
              dossiers during a password reset.
            </p>

            <div
              data-testid="one-time-recovery-key"
              class="mt-5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-4 sm:p-5"
            >
              <div class="mb-3 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>Offline recovery key</span>
                <span class="font-mono-tabular">256-bit wrapped master key</span>
              </div>

              <div class="flex flex-wrap items-center gap-2 select-all">
                {#each keyParts as part, idx (`${part}-${idx}`)}
                  <span
                    in:fly={{ y: 6, duration: 180, delay: 40 + idx * 40 }}
                    class="rounded-md border px-2.5 py-1.5 font-mono-tabular text-sm sm:text-base font-semibold tracking-wider {idx ===
                    0
                      ? 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                      : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]'}"
                  >
                    {part}
                  </span>
                {/each}
              </div>
            </div>

            <div class="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onclick={() => pendingRecovery && handleCopyRecoveryKey(pendingRecovery.recoveryKey)}
                class="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors active:scale-[0.97]"
              >
                {#if copiedKey}
                  <span in:fade={{ duration: 120 }} class="inline-flex items-center gap-1.5 text-[var(--success-text)]">
                    <Check class="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copied to clipboard</span>
                  </span>
                {:else}
                  <span in:fade={{ duration: 120 }} class="inline-flex items-center gap-1.5">
                    <Copy class="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy key</span>
                  </span>
                {/if}
              </button>

              <button
                type="button"
                onclick={() => pendingRecovery && handleDownloadRecoveryKey(pendingRecovery.recoveryKey)}
                class="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors active:scale-[0.97]"
              >
                <Download class="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download .txt</span>
              </button>
            </div>

            {#if error}
              <p role="alert" class="mt-4 text-sm text-[var(--danger-text)]">
                {error}
              </p>
            {/if}

            <label class="mt-5 flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                bind:checked={recoveryConfirmed}
                class="mt-1 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)]"
              />
              <span class="text-sm text-[var(--text-secondary)]">
                I have stored this recovery key somewhere safe and understand it will not be shown
                again.
              </span>
            </label>

            <div class="mt-4">
              <label
                for="recovery-backcheck"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Confirm you saved it: type segment {recoveryCheck.index} of your recovery key
              </label>
              <input
                id="recovery-backcheck"
                type="text"
                autocomplete="off"
                spellcheck="false"
                bind:value={recoveryCheckInput}
                placeholder="XXXX"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm tracking-wider text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              {#if recoveryCheckInput.length > 0 && !recoveryCheckValid}
                <p class="mt-1.5 text-xs text-[var(--danger-text)]">
                  That does not match segment {recoveryCheck.index} of the key shown above.
                </p>
              {/if}
            </div>

            <button
              type="button"
              disabled={!recoveryConfirmed || !recoveryCheckValid}
              onclick={() => pendingRecovery && onAuthenticated(pendingRecovery.session)}
              class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
            >
              Continue to GhostLedger
            </button>
          </div>
        {:else}
          <div class="mb-6 grid grid-cols-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1">
            {#each [{ id: 'signin' as const, label: 'Sign in' }, { id: 'signup' as const, label: 'Create account' }] as tab (tab.id)}
              {@const active =
                mode === tab.id ||
                (mode === 'mfa-challenge' && tab.id === 'signin') ||
                ((mode === 'recover' ||
                  mode === 'reset-request' ||
                  mode === 'reset-confirm') &&
                  tab.id === 'signin')}
              <button
                type="button"
                onclick={() => switchMode(tab.id)}
                class="relative min-h-[38px] rounded-md py-1.5 text-xs font-medium transition-colors {active
                  ? 'border border-[var(--border-accent)] bg-[var(--bg-tint-strong)] text-[var(--accent-soft-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
              >
                {tab.label}
              </button>
            {/each}
          </div>

          {#if mode === 'signup'}
            <form in:fly={{ y: 6, duration: 160 }} onsubmit={handleSignUp} novalidate>
              <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Create account
              </h2>
              <p class="mt-1 text-sm text-[var(--text-secondary)]">
                Start with the email brokers already know. Your profile is encrypted before it is
                saved.
              </p>

              <div class="mt-5 space-y-4">
                <div>
                  <label
                    for="signup-email"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Email address
                  </label>
                  <input
                    id="signup-email"
                    type="email"
                    autocomplete="email"
                    bind:value={signupEmail}
                    placeholder="you@example.com"
                    class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </div>

                <div>
                  <div class="flex items-center justify-between">
                    <label
                      for="signup-password"
                      class="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Password
                    </label>
                    <span class="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {signupPassword.length}/10+ chars
                    </span>
                  </div>
                  <div class="relative mt-1.5">
                    <input
                      id="signup-password"
                      type={showSignupPw ? 'text' : 'password'}
                      autocomplete="new-password"
                      aria-describedby="signup-password-rules"
                      bind:value={signupPassword}
                      class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 pr-16 text-sm text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onclick={() => {
                        showSignupPw = !showSignupPw;
                      }}
                      aria-label={showSignupPw ? 'Hide password' : 'Show password'}
                      class="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {#if showSignupPw}
                        <EyeOff class="w-3.5 h-3.5" aria-hidden="true" />
                      {:else}
                        <Eye class="w-3.5 h-3.5" aria-hidden="true" />
                      {/if}
                      <span>{showSignupPw ? 'Hide' : 'Show'}</span>
                    </button>
                  </div>

                  <div class="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      class="h-full transition-all duration-150 {hasMinPasswordLength(signupPassword)
                        ? 'bg-[var(--success-text)]'
                        : 'bg-[var(--warning-text)]'}"
                      style="width: {passwordStrengthRatio * 100}%"
                    ></div>
                  </div>

                  <p id="signup-password-rules" class="mt-1.5 text-xs text-[var(--text-muted)]">
                    Minimum 10 characters. The details of how it protects your vault are under
                    “How this works”.
                  </p>
                </div>

                <label class="flex items-start gap-2.5 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    bind:checked={consentChecked}
                    class="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)]"
                  />
                  <span class="text-xs leading-relaxed text-[var(--text-secondary)]">
                    I agree to the
                    <button
                      type="button"
                      onclick={() => onOpenLegal('privacy')}
                      class="font-medium text-[var(--accent-soft-text)] underline underline-offset-2"
                    >
                      Privacy Policy
                    </button>
                    and
                    <button
                      type="button"
                      onclick={() => onOpenLegal('terms')}
                      class="font-medium text-[var(--accent-soft-text)] underline underline-offset-2"
                    >
                      Terms of Service
                    </button>
                    , and understand my recovery key is required to decrypt existing dossiers if I
                    forget my password.
                  </span>
                </label>
              </div>

              {#if error}
                <div
                  role="alert"
                  class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
                >
                  {error}
                </div>
              {/if}

              <button
                type="submit"
                disabled={!signupValid || busy}
                class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
              >
                {busy ? 'Creating encrypted vault...' : 'Create account'}
              </button>
            </form>
          {:else if mode === 'signin'}
            <form in:fly={{ y: 6, duration: 160 }} onsubmit={handleSignIn} novalidate>
              <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Sign in
              </h2>
              <p class="mt-1 text-sm text-[var(--text-secondary)]">
                Sign in to see your exposure, your open cases and the proof you have collected.
              </p>

              {#if activeServerEmail}
                <div
                  class="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-accent)] bg-[var(--bg-tint)] px-3 py-2 text-xs text-[var(--text-secondary)]"
                >
                  <span>
                    Active cookie session for
                    <strong class="font-mono-tabular text-[var(--text-primary)]">
                      {activeServerEmail}
                    </strong>
                    . Enter your password to decrypt.
                  </span>
                  <button
                    type="button"
                    onclick={() => void onSignOutServer()}
                    class="font-medium text-[var(--accent-soft-text)] underline underline-offset-4"
                  >
                    Sign out
                  </button>
                </div>
              {/if}

              <div class="mt-5 space-y-4">
                <div>
                  <label
                    for="signin-email"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Email address
                  </label>
                  <input
                    id="signin-email"
                    type="email"
                    autocomplete="email"
                    bind:value={signinEmail}
                    placeholder="you@example.com"
                    class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label
                    for="signin-password"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Password
                  </label>
                  <div class="relative mt-1.5">
                    <input
                      id="signin-password"
                      type={showSigninPw ? 'text' : 'password'}
                      autocomplete="current-password"
                      bind:value={signinPassword}
                      class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 pr-16 text-sm text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onclick={() => {
                        showSigninPw = !showSigninPw;
                      }}
                      aria-label={showSigninPw ? 'Hide password' : 'Show password'}
                      class="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {#if showSigninPw}
                        <EyeOff class="w-3.5 h-3.5" aria-hidden="true" />
                      {:else}
                        <Eye class="w-3.5 h-3.5" aria-hidden="true" />
                      {/if}
                      <span>{showSigninPw ? 'Hide' : 'Show'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {#if error}
                <div
                  role="alert"
                  class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
                >
                  {error}
                </div>
              {/if}

              <button
                type="submit"
                disabled={!signinValid || busy}
                class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
              >
                {busy ? 'Verifying & decrypting...' : 'Sign in'}
              </button>

              {#if DEMO_MODE && onLoadDemo}
                <button
                  type="button"
                  onclick={() => void handleLoadDemo()}
                  disabled={demoBusy}
                  class="mt-3 w-full min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 transition-colors active:scale-[0.985]"
                >
                  {demoBusy ? 'Seeding demo vault...' : 'Load Demo (Sherry Verma)'}
                </button>
              {/if}

              <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4 text-xs">
                <button
                  type="button"
                  onclick={() => switchMode('recover')}
                  class="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
                >
                  Use recovery key
                </button>
                <button
                  type="button"
                  onclick={() => switchMode('reset-request')}
                  class="font-medium text-[var(--accent-soft-text)] hover:opacity-85 underline underline-offset-4"
                >
                  Get 15-min reset link
                </button>
              </div>
            </form>
          {:else if mode === 'mfa-challenge'}
            <form in:fly={{ y: 6, duration: 160 }} onsubmit={handleMfaChallenge} novalidate>
              <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Two-factor authentication
              </h2>
              <p class="mt-1 text-sm text-[var(--text-secondary)]">
                {mfaUseRecovery
                  ? 'Enter one of the ten single-use recovery codes you saved when you enabled MFA.'
                  : 'Enter the 6-digit code from your authenticator app. Codes refresh every 30 seconds.'}
              </p>

              <div class="mt-5">
                {#if mfaUseRecovery}
                  <div>
                    <label
                      for="mfa-recovery-code"
                      class="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Recovery code
                    </label>
                    <input
                      id="mfa-recovery-code"
                      type="text"
                      autocomplete="one-time-code"
                      bind:value={mfaRecoveryCode}
                      placeholder="XXXXX-XXXXX"
                      class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm uppercase text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                {:else}
                  <div>
                    <label
                      for="mfa-code"
                      class="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Authentication code
                    </label>
                    <input
                      id="mfa-code"
                      type="text"
                      inputmode="numeric"
                      autocomplete="one-time-code"
                      maxlength="6"
                      bind:value={mfaCode}
                      placeholder="123456"
                      class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm tracking-[0.3em] text-[var(--text-primary)] placeholder:tracking-normal placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                {/if}
              </div>

              {#if error}
                <div
                  role="alert"
                  class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
                >
                  {error}
                </div>
              {/if}

              <button
                type="submit"
                disabled={!mfaAnswerReady || busy}
                class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
              >
                {busy ? 'Verifying code...' : 'Verify & unlock'}
              </button>

              <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4 text-xs">
                <button
                  type="button"
                  onclick={() => {
                    mfaUseRecovery = !mfaUseRecovery;
                    mfaCode = '';
                    mfaRecoveryCode = '';
                    error = null;
                  }}
                  class="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
                >
                  {mfaUseRecovery ? 'Use authenticator code' : 'Use a recovery code'}
                </button>
                <button
                  type="button"
                  onclick={cancelMfaChallenge}
                  class="font-medium text-[var(--accent-soft-text)] hover:opacity-85 underline underline-offset-4"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          {:else if mode === 'recover'}
            <form in:fly={{ y: 6, duration: 160 }} onsubmit={handleRecover} novalidate>
              <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                Recover with offline key
              </h2>
              <p class="mt-1 text-sm text-[var(--text-secondary)]">
                Enter your one-time recovery key to unwrap your vault and rotate your password.
              </p>

              <div class="mt-5 space-y-4">
                <div>
                  <label
                    for="recover-email"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Account email
                  </label>
                  <input
                    id="recover-email"
                    type="email"
                    bind:value={recoverEmail}
                    placeholder="you@example.com"
                    class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label
                    for="recover-key"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Recovery key
                  </label>
                  <input
                    id="recover-key"
                    type="text"
                    bind:value={recoverKey}
                    placeholder="GL-XXXX-XXXX-XXXX-XXXX-XXXX"
                    class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label
                    for="recover-new-password"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    New password
                  </label>
                  <div class="relative mt-1.5">
                    <input
                      id="recover-new-password"
                      type={showRecoverPw ? 'text' : 'password'}
                      bind:value={recoverNewPassword}
                      class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 pr-16 text-sm text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onclick={() => {
                        showRecoverPw = !showRecoverPw;
                      }}
                      aria-label={showRecoverPw ? 'Hide password' : 'Show password'}
                      class="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <span>{showRecoverPw ? 'Hide' : 'Show'}</span>
                    </button>
                  </div>
                  <p class="mt-1.5 text-xs text-[var(--text-muted)]">Minimum 10 characters.</p>
                </div>
              </div>

              {#if error}
                <div
                  role="alert"
                  class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
                >
                  {error}
                </div>
              {/if}

              <button
                type="submit"
                disabled={!recoverValid || busy}
                class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
              >
                {busy ? 'Recovering vault...' : 'Reset password'}
              </button>

              <div class="mt-5 border-t border-[var(--border-hairline)] pt-4 text-center">
                <button
                  type="button"
                  onclick={() => switchMode('signin')}
                  class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
                >
                  Back to Sign in
                </button>
              </div>
            </form>
          {:else if mode === 'reset-request'}
            <form in:fly={{ y: 6, duration: 160 }} onsubmit={handleRequestResetLink} novalidate>
              <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                15-Minute Password Reset Link
              </h2>
              <p class="mt-1 text-sm text-[var(--text-secondary)]">
                Emails a single-use reset link to your account address. It expires strictly after
                15 minutes.
              </p>

              <div class="mt-5 space-y-4">
                <div>
                  <label
                    for="reset-req-email"
                    class="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Account email
                  </label>
                  <input
                    id="reset-req-email"
                    type="email"
                    bind:value={resetReqEmail}
                    placeholder="you@example.com"
                    class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {#if noticeMsg}
                <div
                  role="status"
                  class="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-secondary)]"
                >
                  {noticeMsg}
                </div>
              {/if}

              {#if error}
                <div
                  role="alert"
                  class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
                >
                  {error}
                </div>
              {/if}

              <button
                type="submit"
                disabled={!isValidEmail(resetReqEmail) || busy}
                class="mt-5 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
              >
                {busy ? 'Sending reset link...' : 'Send 15-minute reset link'}
              </button>

              <div class="mt-5 border-t border-[var(--border-hairline)] pt-4 text-center">
                <button
                  type="button"
                  onclick={() => switchMode('signin')}
                  class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
                >
                  Back to Sign in
                </button>
              </div>
            </form>
          {:else}
            <form in:fly={{ y: 6, duration: 160 }} onsubmit={handleConfirmResetLink} novalidate>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                  Complete Password Reset
                </h2>
                {#if validatedReset}
                  <span
                    class="inline-flex items-center gap-1 font-mono-tabular text-xs font-semibold {validatedRemainingSec > 0
                      ? 'text-[var(--warning-text)]'
                      : 'text-[var(--danger-text)]'}"
                  >
                    <Clock class="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {validatedRemainingSec > 0
                        ? `${formatCountdown(validatedRemainingSec)} left`
                        : 'Expired'}
                    </span>
                  </span>
                {/if}
              </div>

              {#if validatingToken}
                <div class="mt-5 space-y-3" role="status" aria-label="Validating reset token">
                  <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
                  <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
                  <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
                </div>
              {:else if validatedReset}
                <p class="mt-1 text-sm text-[var(--text-secondary)]">
                  Resetting password for
                  <span class="font-mono-tabular text-[var(--text-primary)]">
                    {validatedReset.maskedEmail}
                  </span>
                  . Token invalidates immediately once used.
                </p>

                <div class="mt-5 space-y-4">
                  <div>
                    <label
                      for="reset-rec-key"
                      class="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Offline recovery key
                    </label>
                    <p class="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      Required to unlock your existing encrypted vault — a reset link on its own
                      cannot replace it.
                    </p>
                    <input
                      id="reset-rec-key"
                      type="text"
                      bind:value={resetRecoveryInput}
                      placeholder="GL-XXXX-XXXX-XXXX-XXXX-XXXX"
                      class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm text-[var(--text-primary)]"
                    />
                  </div>

                  <div>
                    <label
                      for="reset-new-pw"
                      class="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      New password (min 10 chars)
                    </label>
                    <div class="relative mt-1.5">
                      <input
                        id="reset-new-pw"
                        type={showResetNewPw ? 'text' : 'password'}
                        autocomplete="new-password"
                        bind:value={resetNewPw}
                        class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 pr-16 text-sm text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onclick={() => {
                          showResetNewPw = !showResetNewPw;
                        }}
                        aria-label={showResetNewPw ? 'Hide password' : 'Show password'}
                        class="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <span>{showResetNewPw ? 'Hide' : 'Show'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {#if error}
                  <div
                    role="alert"
                    class="mt-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
                  >
                    {error}
                  </div>
                {/if}

                <button
                  type="submit"
                  disabled={!resetConfirmValid || busy}
                  class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
                >
                  {busy ? 'Updating credentials...' : 'Confirm password reset'}
                </button>
              {:else}
                <div class="mt-4 space-y-4">
                  <div
                    role="alert"
                    class="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2.5 text-sm text-[var(--danger-text)]"
                  >
                    {error || 'This password reset link is invalid or has expired.'}
                  </div>
                  <button
                    type="button"
                    onclick={() => switchMode('reset-request')}
                    class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Request a new 15-minute reset link
                  </button>
                </div>
              {/if}

              <div class="mt-5 border-t border-[var(--border-hairline)] pt-4 text-center">
                <button
                  type="button"
                  onclick={() => {
                    if (window.location.search.includes('reset_token')) {
                      window.history.replaceState({}, '', window.location.pathname);
                    }
                    switchMode('signin');
                  }}
                  class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
                >
                  Back to Sign in
                </button>
              </div>
            </form>
          {/if}
        {/if}
      </section>
    </div>
  </main>

  <AppFooter maxWidthClass="max-w-5xl" {onOpenLegal} />
</div>
