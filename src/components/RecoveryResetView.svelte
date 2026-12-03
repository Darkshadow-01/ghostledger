<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Clock, Eye, EyeOff } from 'lucide-svelte';
  import { isValidEmail } from '../lib/auth-validation';

  let {
    mode,
    recoverEmail = $bindable(),
    recoverKey = $bindable(),
    recoverNewPassword = $bindable(),
    showRecoverPw = $bindable(),
    recoverValid,
    resetReqEmail = $bindable(),
    noticeMsg,
    validatedReset,
    validatedRemainingSec,
    validatingToken,
    resetNewPw = $bindable(),
    resetRecoveryInput = $bindable(),
    showResetNewPw = $bindable(),
    resetConfirmValid,
    busy,
    error,
    onRecover,
    onRequestReset,
    onConfirmReset,
    onSwitchMode,
  }: {
    mode: 'recover' | 'reset-request' | 'reset-confirm';
    recoverEmail: string;
    recoverKey: string;
    recoverNewPassword: string;
    showRecoverPw: boolean;
    recoverValid: boolean;
    resetReqEmail: string;
    noticeMsg: string | null;
    validatedReset: { maskedEmail: string } | null;
    validatedRemainingSec: number;
    validatingToken: boolean;
    resetNewPw: string;
    resetRecoveryInput: string;
    showResetNewPw: boolean;
    resetConfirmValid: boolean;
    busy: boolean;
    error: string | null;
    onRecover: (e: SubmitEvent) => void;
    onRequestReset: (e: SubmitEvent) => void;
    onConfirmReset: (e: SubmitEvent) => void;
    onSwitchMode: (mode: 'signin' | 'reset-request') => void;
  } = $props();

  function formatCountdown(seconds: number): string {
    const safe = Math.max(0, seconds);
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
</script>

{#if mode === 'recover'}
        <form in:fly={{ y: 6, duration: 160 }} onsubmit={onRecover} novalidate>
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
              onclick={() => onSwitchMode('signin')}
              class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
            >
              Back to Sign in
            </button>
          </div>
        </form>
{:else if mode === 'reset-request'}
        <form in:fly={{ y: 6, duration: 160 }} onsubmit={onRequestReset} novalidate>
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
              onclick={() => onSwitchMode('signin')}
              class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
            >
              Back to Sign in
            </button>
          </div>
        </form>
{:else}
        <form in:fly={{ y: 6, duration: 160 }} onsubmit={onConfirmReset} novalidate>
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
                onclick={() => onSwitchMode('reset-request')}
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
                onSwitchMode('signin');
              }}
              class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
            >
              Back to Sign in
            </button>
          </div>
        </form>
{/if}
