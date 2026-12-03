<script lang="ts">
  let {
    onSubmit,
    onClose,
  }: {
    onSubmit: (input: {
      name: string;
      opt_out_url: string;
      jurisdiction: 'ccpa' | 'gdpr' | 'pdpa';
      recheck_days: number;
    }) => Promise<void>;
    onClose: () => void;
  } = $props();

  let customName = $state('');
  let customUrl = $state('');
  let customJurisdiction = $state<'ccpa' | 'gdpr' | 'pdpa'>('ccpa');
  let customRecheck = $state(90);
  let customError = $state<string | null>(null);
  let customBusy = $state(false);

  async function handleAddCustomBroker() {
    if (customBusy) return;
    customError = null;
    customBusy = true;
    try {
      await onSubmit({
        name: customName,
        opt_out_url: customUrl,
        jurisdiction: customJurisdiction,
        recheck_days: Number(customRecheck),
      });
      customName = '';
      customUrl = '';
      customRecheck = 90;
      onClose();
    } catch (err) {
      customError = err instanceof Error ? err.message : String(err);
    } finally {
      customBusy = false;
    }
  }
</script>

<form
  class="surface-card rounded-lg p-4"
  onsubmit={(e) => {
    e.preventDefault();
    void handleAddCustomBroker();
  }}
>
  <h2 class="text-sm font-semibold text-[var(--text-primary)]">Add a custom broker</h2>
  <p class="mt-1 text-xs text-[var(--text-muted)]">
    Stored only inside your encrypted vault — never sent to the server, never shared with the
    extension. Opt-outs stay manual, with SHA-256 evidence.
  </p>
  <div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <label class="block text-xs text-[var(--text-secondary)]">
      Broker name
      <input
        bind:value={customName}
        required
        maxlength="80"
        placeholder="Acme Removal"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
    </label>
    <label class="block text-xs text-[var(--text-secondary)] sm:col-span-2">
      Opt-out URL (https only)
      <input
        bind:value={customUrl}
        required
        type="url"
        inputmode="url"
        placeholder="https://example.com/opt-out"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
    </label>
    <label class="block text-xs text-[var(--text-secondary)]">
      Jurisdiction
      <select
        bind:value={customJurisdiction}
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
        bind:value={customRecheck}
        required
        type="number"
        min="1"
        max="365"
        step="1"
        class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
      />
    </label>
  </div>
  {#if customError}
    <p class="mt-3 text-xs text-[var(--error-text)]" role="alert">{customError}</p>
  {/if}
  <div class="mt-3 flex items-center gap-2">
    <button
      type="submit"
      disabled={customBusy}
      class="inline-flex min-h-[36px] items-center rounded-md bg-[var(--accent-blue)] px-4 py-2 text-xs font-medium text-white transition-opacity disabled:opacity-50"
    >
      {customBusy ? 'Adding…' : 'Add broker'}
    </button>
    <button
      type="button"
      onclick={onClose}
      class="inline-flex min-h-[36px] items-center rounded-md border border-[var(--border)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
    >
      Cancel
    </button>
  </div>
</form>
