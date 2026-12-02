<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import { AlertTriangle } from 'lucide-svelte';
  import { focusTrap } from '../lib/focus-trap';

  let {
    open,
    onCancel,
    onConfirmWipe,
  }: {
    open: boolean;
    onCancel: () => void;
    onConfirmWipe: (password: string, confirmationText: string) => Promise<void>;
  } = $props();

  let cancelBtn: HTMLButtonElement | undefined = $state();
  let password = $state('');
  let confirmText = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    if (!open) return;
    password = '';
    confirmText = '';
    error = null;
    setTimeout(() => cancelBtn?.focus(), 0);
  });

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = null;
    busy = true;
    try {
      await onConfirmWipe(password, confirmText);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Wipe failed.';
    } finally {
      busy = false;
    }
  }
</script>

{#if open}
  <div
    transition:fade={{ duration: 140 }}
    use:focusTrap
    class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 sm:p-4 backdrop-blur-xs"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="wipe-modal-title"
    aria-describedby="wipe-modal-desc"
  >
    <div
      transition:fly={{ y: 12, duration: 180 }}
      class="surface-elevated w-full max-w-md rounded-t-2xl sm:rounded-xl border border-[var(--danger-border)] p-6"
    >
      <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden"></div>

      <div class="flex items-center gap-2.5 text-[var(--danger-text)]">
        <AlertTriangle class="w-5 h-5 text-[var(--danger-icon)] shrink-0" aria-hidden="true" />
        <span class="text-xs font-semibold tracking-wide">Irreversible action</span>
      </div>

      <h2 id="wipe-modal-title" class="mt-2 text-lg font-semibold text-[var(--text-primary)]">
        Wipe All Local Data
      </h2>
      <p id="wipe-modal-desc" class="mt-1.5 text-sm text-[var(--text-secondary)]">
        This permanently deletes your encrypted local account, PII profile, broker records,
        screenshot evidence, and audit ledger from this browser.
      </p>

      <form onsubmit={handleSubmit} class="mt-4 space-y-3.5">
        <div>
          <label for="wipe-password" class="block text-xs font-medium text-[var(--text-secondary)]">
            Verify current password
          </label>
          <input
            id="wipe-password"
            type="password"
            bind:value={password}
            class="mt-1 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </div>

        <div>
          <label
            for="wipe-confirm-input"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Type <code class="font-mono-tabular font-semibold">DELETE</code> to confirm
          </label>
          <input
            id="wipe-confirm-input"
            type="text"
            bind:value={confirmText}
            placeholder="DELETE"
            class="mt-1 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-sm text-[var(--text-primary)]"
          />
        </div>

        {#if error}
          <p role="alert" class="text-sm text-[var(--danger-text)]">{error}</p>
        {/if}

        <p class="text-xs text-[var(--text-muted)]">
          Password is verified before any data is deleted. Escape does not close this dialog.
        </p>

        <div class="flex items-center justify-end gap-3 pt-2">
          <button
            bind:this={cancelBtn}
            type="button"
            onclick={onCancel}
            class="min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !password || confirmText.trim() !== 'DELETE'}
            class="min-h-[42px] rounded-md bg-[var(--danger-icon)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97]"
          >
            {busy ? 'Wiping...' : 'Wipe All Local Data'}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}
