<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Eye, EyeOff } from 'lucide-svelte';

  let {
    email = $bindable(),
    password = $bindable(),
    showPassword = $bindable(),
    valid,
    busy,
    error,
    demoBusy,
    onLoadDemo,
    onSubmit,
    onSwitchMode,
    activeServerEmail,
    onSignOutServer,
  }: {
    email: string;
    password: string;
    showPassword: boolean;
    valid: boolean;
    busy: boolean;
    error: string | null;
    demoBusy: boolean;
    onLoadDemo?: () => Promise<void>;
    onSubmit: (e: SubmitEvent) => void;
    onSwitchMode: (mode: 'recover' | 'reset-request' | 'signup') => void;
    activeServerEmail?: string;
    onSignOutServer: () => Promise<void>;
  } = $props();

  const DEMO_MODE = import.meta.env?.VITE_DEMO_MODE === '1';
</script>

        <form in:fly={{ y: 6, duration: 160 }} onsubmit={onSubmit} novalidate>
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
                bind:value={email}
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
                  type={showPassword ? 'text' : 'password'}
                  autocomplete="current-password"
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
            disabled={!valid || busy}
            class="mt-6 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
          >
            {busy ? 'Verifying & decrypting...' : 'Sign in'}
          </button>

          {#if DEMO_MODE && onLoadDemo}
            <button
              type="button"
              onclick={() => void onLoadDemo()}
              disabled={demoBusy}
              class="mt-3 w-full min-h-[44px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 transition-colors active:scale-[0.985]"
            >
              {demoBusy ? 'Seeding demo vault...' : 'Load Demo (Sherry Verma)'}
            </button>
          {/if}

          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4 text-xs">
            <button
              type="button"
              onclick={() => onSwitchMode('recover')}
              class="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
            >
              Use recovery key
            </button>
            <button
              type="button"
              onclick={() => onSwitchMode('reset-request')}
              class="font-medium text-[var(--accent-soft-text)] hover:opacity-85 underline underline-offset-4"
            >
              Get 15-min reset link
            </button>
          </div>
        </form>
