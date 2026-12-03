<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Download, KeyRound, Lock, RefreshCw, Trash2 } from 'lucide-svelte';
  import type { UnlockedSession } from '../lib/account-vault';
  import { MIN_GLVAULT_PASSPHRASE } from '../lib/glvault';

  let {
    session,
    glvaultPassphrase = $bindable(),
    glvaultBusy,
    glvaultError,
    glvaultStatus,
    onExportZip,
    onExportGlvault,
    restoreError,
    restoreDone,
    restoreSealed,
    restoreBusy,
    onRestoreFile,
    restorePassphrase = $bindable(),
    onUnlockGlvault,
    restorePreview,
    restorePassword = $bindable(),
    restoreConfirm = $bindable(),
    onRestoreSubmit,
    onOpenWipeModal,
  }: {
    session: UnlockedSession;
    glvaultPassphrase: string;
    glvaultBusy: boolean;
    glvaultError: string | null;
    glvaultStatus: string | null;
    onExportZip: () => void;
    onExportGlvault: () => void;
    restoreError: string | null;
    restoreDone: boolean;
    restoreSealed: Uint8Array | null;
    restoreBusy: boolean;
    onRestoreFile: (e: Event) => void;
    restorePassphrase: string;
    onUnlockGlvault: () => void;
    restorePreview: { brokers: number; evidence: number; audit: number; customs: number } | null;
    restorePassword: string;
    restoreConfirm: string;
    onRestoreSubmit: () => void;
    onOpenWipeModal: () => void;
  } = $props();
</script>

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
        onclick={onExportZip}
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
          onclick={onExportGlvault}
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
            onchange={onRestoreFile}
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
              onclick={onUnlockGlvault}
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
              onclick={() => void onRestoreSubmit()}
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
