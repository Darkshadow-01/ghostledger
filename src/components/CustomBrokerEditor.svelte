<script lang="ts">
  import type { BrokerSpec } from '../types/ghostledger';

  let {
    spec,
    onUpdate,
    onDelete,
  }: {
    spec: BrokerSpec;
    onUpdate: (patch: {
      name: string;
      opt_out_url: string;
      jurisdiction: 'ccpa' | 'gdpr' | 'pdpa';
      recheck_days: number;
    }) => Promise<void>;
    onDelete: (confirmationText: string) => Promise<void>;
  } = $props();

  let editName = $state('');
  let editUrl = $state('');
  let editJurisdiction = $state<'ccpa' | 'gdpr' | 'pdpa'>('ccpa');
  let editRecheck = $state(90);
  let manageBusy = $state(false);
  let manageError = $state<string | null>(null);
  let manageSuccess = $state<string | null>(null);
  let deleteConfirm = $state('');

  // Prefill whenever the viewed broker changes (the component instance is reused).
  $effect(() => {
    editName = spec.name;
    editUrl = spec.opt_out_url;
    editJurisdiction = spec.jurisdiction ?? 'ccpa';
    editRecheck = spec.recheck_days;
    deleteConfirm = '';
    manageError = null;
    manageSuccess = null;
  });

  async function handleEditSubmit(e: Event) {
    e.preventDefault();
    if (manageBusy) return;
    manageError = null;
    manageSuccess = null;
    manageBusy = true;
    try {
      await onUpdate({
        name: editName,
        opt_out_url: editUrl,
        jurisdiction: editJurisdiction,
        recheck_days: Number(editRecheck),
      });
      manageSuccess = 'Custom broker updated.';
    } catch (err) {
      manageError = err instanceof Error ? err.message : String(err);
    } finally {
      manageBusy = false;
    }
  }

  async function handleDeleteClick() {
    if (deleteConfirm !== spec.name) return;
    manageError = null;
    manageSuccess = null;
    manageBusy = true;
    try {
      // App navigates back to the Dashboard on success.
      await onDelete(deleteConfirm);
    } catch (err) {
      manageError = err instanceof Error ? err.message : String(err);
      manageBusy = false;
    }
  }
</script>

<section class="surface-card rounded-lg p-5" data-testid="custom-broker-manage">
  <h2 class="text-base font-semibold text-[var(--text-primary)]">Manage custom broker</h2>
  <p class="mt-1 text-xs text-[var(--text-muted)]">
    Stored only inside your encrypted vault — edits and deletion never leave the local ledger.
  </p>

  {#if manageSuccess}
    <p class="mt-3 text-xs text-[var(--success-text)]" role="status">{manageSuccess}</p>
  {/if}
  {#if manageError}
    <p class="mt-3 text-xs text-[var(--error-text)]" role="alert">{manageError}</p>
  {/if}

  <form onsubmit={handleEditSubmit} class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <label class="block text-xs text-[var(--text-secondary)]">
      Broker name
      <input
        bind:value={editName}
        required
        maxlength="80"
        data-testid="edit-broker-name"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
    </label>
    <label class="block text-xs text-[var(--text-secondary)] sm:col-span-2">
      Opt-out URL (https only)
      <input
        bind:value={editUrl}
        required
        type="url"
        inputmode="url"
        data-testid="edit-broker-url"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
    </label>
    <label class="block text-xs text-[var(--text-secondary)]">
      Jurisdiction
      <select
        bind:value={editJurisdiction}
        data-testid="edit-broker-jurisdiction"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      >
        <option value="ccpa">CCPA (California)</option>
        <option value="gdpr">GDPR (EU / UK)</option>
        <option value="pdpa">PDPA (Singapore)</option>
      </select>
    </label>
    <label class="block text-xs text-[var(--text-secondary)]">
      Recheck every (days)
      <input
        bind:value={editRecheck}
        required
        type="number"
        min="1"
        max="365"
        step="1"
        data-testid="edit-broker-recheck"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
    </label>
    <div class="sm:col-span-2 lg:col-span-4">
      <button
        type="submit"
        disabled={manageBusy}
        data-testid="save-broker-edit"
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] active:scale-[0.97] disabled:opacity-50"
      >
        Save changes
      </button>
    </div>
  </form>

  <div class="mt-5 border-t border-[var(--border-hairline)] pt-4">
    <h3 class="text-sm font-semibold text-[var(--text-primary)]">Delete this broker</h3>
    <p class="mt-1 text-xs text-[var(--text-muted)]">
      Removes the broker definition, its state record and attached evidence. Type
      <span class="font-mono-tabular text-[var(--text-primary)]">{spec.name}</span> to confirm.
    </p>
    <div class="mt-3 flex flex-wrap items-center gap-2.5">
      <input
        bind:value={deleteConfirm}
        placeholder={spec.name}
        data-testid="delete-confirm-input"
        aria-label="Type the broker name to confirm deletion"
        class="min-h-[38px] w-full max-w-xs rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
      <button
        type="button"
        onclick={handleDeleteClick}
        disabled={deleteConfirm !== spec.name || manageBusy}
        data-testid="delete-custom-broker"
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--danger-border,var(--border-strong))] px-3.5 py-2 text-xs font-medium text-[var(--danger-text)] hover:bg-[var(--bg-subtle)] active:scale-[0.97] disabled:opacity-40"
      >
        Delete broker
      </button>
    </div>
  </div>
</section>
