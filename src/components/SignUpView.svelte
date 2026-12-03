<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Eye, EyeOff } from 'lucide-svelte';

  let {
    email = $bindable(),
    password = $bindable(),
    showPassword = $bindable(),
    consentChecked = $bindable(),
    valid,
    passwordStrengthRatio,
    hasMinPasswordLength,
    busy,
    error,
    onSubmit,
    onOpenLegal,
  }: {
    email: string;
    password: string;
    showPassword: boolean;
    consentChecked: boolean;
    valid: boolean;
    passwordStrengthRatio: number;
    hasMinPasswordLength: (value: string) => boolean;
    busy: boolean;
    error: string | null;
    onSubmit: (e: SubmitEvent) => void;
    onOpenLegal: (tab: import('../lib/routes').LegalTab) => void;
  } = $props();
</script>

        <form in:fly={{ y: 6, duration: 160 }} onsubmit={onSubmit} novalidate>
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
                bind:value={email}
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
                  {password.length}/10+ chars
                </span>
              </div>
              <div class="relative mt-1.5">
                <input
                  id="signup-password"
                  type={showPassword ? 'text' : 'password'}
                  autocomplete="new-password"
                  aria-describedby="signup-password-rules"
                  bind:value={password}
                  class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 pr-16 text-sm text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onclick={() => {
                    showPassword = !showPassword;
                  }}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  class="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {#if showPassword}
                    <EyeOff class="w-3.5 h-3.5" aria-hidden="true" />
                  {:else}
                    <Eye class="w-3.5 h-3.5" aria-hidden="true" />
                  {/if}
                  <span>{showPassword ? 'Hide' : 'Show'}</span>
                </button>
              </div>

              <div class="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  class="h-full transition-all duration-150 {hasMinPasswordLength(password)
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
            disabled={!valid || busy}
            class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
          >
            {busy ? 'Creating encrypted vault...' : 'Create account'}
          </button>
        </form>
