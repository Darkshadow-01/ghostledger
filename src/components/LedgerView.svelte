<script lang="ts">
  import { fly } from 'svelte/transition';
  import { CheckCircle2, Printer, RefreshCw, ShieldAlert } from 'lucide-svelte';
  import type {
    AuditEntry,
    BrokerRecord,
    LedgerVerificationResult,
  } from '../types/ghostledger';
  import { BROKER_SPECS } from '../lib/brokers';
  import { caseMarks } from '../lib/case-marks';
  import CaseMarks from './CaseMarks.svelte';

  let {
    entries,
    records,
    verification,
    onReverify,
  }: {
    entries: AuditEntry[];
    records: Record<string, BrokerRecord>;
    verification: LedgerVerificationResult;
    onReverify: () => Promise<void>;
  } = $props();

  let verifyingSweep = $state(false);

  async function handleVerifyClick() {
    verifyingSweep = true;
    await onReverify();
    setTimeout(() => {
      verifyingSweep = false;
    }, 650);
  }

  const specNames = new Map(BROKER_SPECS.map((spec) => [spec.id, spec.name]));
  const brokerName = (id: string | null): string =>
    id ? (specNames.get(id) ?? id) : 'Vault';

  /** Oldest first: a case file reads like a story, not a feed. */
  const chronology = $derived(entries.slice());

  const cases = $derived(
    Object.values(records)
      .filter(
        (record) =>
          record.submitted_at !== null ||
          record.evidence.length > 0 ||
          record.state !== 'not_scanned'
      )
      .sort((a, b) => (b.submitted_at ?? b.updated_at) - (a.submitted_at ?? a.updated_at))
  );

  const actionLabel = (action: string): string => action.replace(/_/g, ' ');
  const stamp = (ms: number): string =>
    new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
</script>

<div class="case-file space-y-6">
  <div class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 class="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
        Case File
      </h1>
      <p class="mt-1 text-sm text-[var(--text-secondary)]">
        A chronological record of what you claimed, what you evidenced, and what was independently
        verified. Printable and portable.
      </p>
    </div>

    <div class="no-print flex flex-wrap items-center gap-2">
      <button
        type="button"
        onclick={() => window.print()}
        class="surface-card inline-flex min-h-[40px] items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
      >
        <Printer class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Print case file</span>
      </button>
      <button
        type="button"
        onclick={() => void handleVerifyClick()}
        class="surface-card inline-flex min-h-[40px] items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
      >
        <RefreshCw
          class="w-3.5 h-3.5 transition-transform {verifyingSweep ? 'animate-spin' : ''}"
          aria-hidden="true"
        />
        <span>{verifyingSweep ? 'Verifying chain...' : 'Re-verify chain'}</span>
      </button>
    </div>
  </div>

  <section class="surface-tint rounded-lg p-5">
    <div class="flex items-center gap-2.5">
      {#if verification.valid}
        <CheckCircle2 class="w-5 h-5 text-[var(--success-text)]" aria-hidden="true" />
      {:else}
        <ShieldAlert class="w-5 h-5 text-[var(--danger-icon)]" aria-hidden="true" />
      {/if}
      <div>
        <div
          class="text-sm font-medium {verification.valid
            ? 'text-[var(--success-text)]'
            : 'text-[var(--danger-text)]'}"
        >
          {verification.valid
            ? `Intact: ${verification.count} entries linked by SHA-256`
            : `Tamper detected at #${verification.broken_at_seq}: ${verification.reason}`}
        </div>
        <div class="text-xs text-[var(--text-muted)]">
          Each entry commits the previous hash, so editing history is visible.
        </div>
      </div>
    </div>
  </section>

  <section class="space-y-3">
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">Cases</h2>
    {#if cases.length === 0}
      <p class="surface-card rounded-lg p-5 text-sm text-[var(--text-secondary)]">
        No cases yet. Start from Exposure or Cases to open one.
      </p>
    {:else}
      <div class="grid gap-3 sm:grid-cols-2">
        {#each cases as record (record.broker_id)}
          <article class="surface-card rounded-lg p-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h3 class="text-sm font-medium text-[var(--text-primary)]">
                  {brokerName(record.broker_id)}
                </h3>
                <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                  {record.state.replace(/_/g, ' ')}
                  {record.submitted_at ? `· submitted ${stamp(record.submitted_at)}` : ''}
                </p>
              </div>
              <CaseMarks marks={caseMarks(record)} />
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>

  <section class="space-y-3">
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">Chronology</h2>
    {#if chronology.length === 0}
      <p class="surface-card rounded-lg p-5 text-sm text-[var(--text-secondary)]">
        The file begins with your first recorded action.
      </p>
    {:else}
      <ol class="surface-card divide-y divide-[var(--border-hairline)] rounded-lg">
        {#each chronology as entry, idx (entry.id)}
          <li
            in:fly={{ y: 4, duration: 140, delay: Math.min(idx, 12) * 15 }}
            class="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-xs"
          >
            <span class="font-mono-tabular text-[var(--text-muted)]">
              {stamp(entry.timestamp)}
            </span>
            <span class="font-medium text-[var(--text-primary)]">
              {actionLabel(entry.action)}
            </span>
            <span class="text-[var(--text-muted)]">· {brokerName(entry.broker_id)}</span>
            <span class="w-full text-[var(--text-secondary)] sm:w-auto sm:flex-1">
              {entry.summary}
            </span>
            <span class="font-mono-tabular text-[var(--text-muted)]">
              #{entry.seq} · {entry.entry_hash.slice(0, 10)}…
            </span>
          </li>
        {/each}
      </ol>
    {/if}
  </section>
</div>

<style>
  @media print {
    .no-print {
      display: none;
    }
  }
</style>
