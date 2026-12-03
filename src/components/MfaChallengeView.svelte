<script lang="ts">
  import { fly } from 'svelte/transition';

  let {
    code = $bindable(),
    recoveryCode = $bindable(),
    useRecovery = $bindable(),
    answerReady,
    busy,
    error = $bindable(),
    onSubmit,
    onCancel,
  }: {
    code: string;
    recoveryCode: string;
    useRecovery: boolean;
    answerReady: boolean;
    busy: boolean;
    error: string | null;
    onSubmit: (e: SubmitEvent) => void;
    onCancel: () => void;
  } = $props();
</script>

        <form in:fly={{ y: 6, duration: 160 }} onsubmit={onSubmit} novalidate>
          <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Two-factor authentication
          </h2>
          <p class="mt-1 text-sm text-[var(--text-secondary)]">
            {useRecovery
              ? 'Enter one of the ten single-use recovery codes you saved when you enabled MFA.'
              : 'Enter the 6-digit code from your authenticator app. Codes refresh every 30 seconds.'}
          </p>

          <div class="mt-5">
            {#if useRecovery}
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
                  bind:value={recoveryCode}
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
                  bind:value={code}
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
            disabled={!answerReady || busy}
            class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
          >
            {busy ? 'Verifying code...' : 'Verify & unlock'}
          </button>

          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4 text-xs">
            <button
              type="button"
              onclick={() => {
                useRecovery = !useRecovery;
                code = '';
                recoveryCode = '';
                error = null;
              }}
              class="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
            >
              {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
            </button>
            <button
              type="button"
              onclick={onCancel}
              class="font-medium text-[var(--accent-soft-text)] hover:opacity-85 underline underline-offset-4"
            >
              Back to sign in
            </button>
          </div>
        </form>
