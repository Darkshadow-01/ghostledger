<script lang="ts">
  import { fly } from 'svelte/transition';
  import { CheckCircle2, Download, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-svelte';
  import type { SecurityEventsResponse } from '../types/ghostledger';
  import type { ActiveSessionInfo } from '../lib/api-client';
  import { AUTOLOCK_OPTIONS_MIN } from '../lib/auto-lock';
  import SkeletonLoader from './SkeletonLoader.svelte';

  let {
    error,
    statusMessage,
    securityFeed,
    loadingSecurity,
    onRefreshSecurity,
    mfaEnabled,
    mfaPhase,
    mfaRecoveryCodes = $bindable(),
    mfaQr,
    mfaUri,
    mfaSecret,
    mfaCode = $bindable(),
    mfaDisablePassword = $bindable(),
    mfaBusy,
    onMfaSetup,
    onMfaEnable,
    onMfaDisable,
    onCopyRecoveryCodes,
    onDownloadRecoveryCodes,
    sessions,
    sessionsBusy,
    onRevokeSession,
    onSignOutOtherDevices,
    autoLockMin,
    onAutoLockChange,
    recheckAlertsEnabled,
    recheckBusy,
    recheckError,
    onRecheckToggle,
  }: {
    error: string | null;
    statusMessage: string | null;
    securityFeed: SecurityEventsResponse | null;
    loadingSecurity: boolean;
    onRefreshSecurity: () => void;
    mfaEnabled: boolean | null;
    mfaPhase: 'idle' | 'setup';
    mfaRecoveryCodes: string[] | null;
    mfaQr: { dim: number; d: string } | null;
    mfaUri: string;
    mfaSecret: string;
    mfaCode: string;
    mfaDisablePassword: string;
    mfaBusy: boolean;
    onMfaSetup: () => void;
    onMfaEnable: (e: SubmitEvent) => void;
    onMfaDisable: (e: SubmitEvent) => void;
    onCopyRecoveryCodes: () => void;
    onDownloadRecoveryCodes: () => void;
    sessions: ActiveSessionInfo[] | null;
    sessionsBusy: boolean;
    onRevokeSession: (id: string) => void;
    onSignOutOtherDevices: () => void;
    autoLockMin: number;
    onAutoLockChange: (e: Event) => void;
    recheckAlertsEnabled: boolean;
    recheckBusy: boolean;
    recheckError: string | null;
    onRecheckToggle: () => void;
  } = $props();
</script>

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
          onclick={() => void onRefreshSecurity()}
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
              onclick={() => void onCopyRecoveryCodes()}
              class="inline-flex min-h-[34px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              Copy codes
            </button>
            <button
              type="button"
              onclick={onDownloadRecoveryCodes}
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
        <form onsubmit={onMfaEnable} class="mt-4 space-y-4">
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
        <form onsubmit={onMfaDisable} class="mt-4 flex flex-wrap items-end gap-3">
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
            onclick={() => void onMfaSetup()}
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
          onclick={() => void onSignOutOtherDevices()}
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
                  onclick={() => void onRevokeSession(active.id)}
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
          onchange={onAutoLockChange}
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
          onclick={() => void onRecheckToggle()}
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
