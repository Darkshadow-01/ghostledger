<script lang="ts">
  import { fly } from 'svelte/transition';
  import { CheckCircle2, Link2, RefreshCw, ShieldAlert } from 'lucide-svelte';
  import type { AuditEntry, LedgerVerificationResult } from '../types/ghostledger';

  let {
    entries,
    verification,
    onReverify,
  }: {
    entries: AuditEntry[];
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

  const recentNodes = $derived(entries.slice(-6));
  const reversedEntries = $derived(entries.slice().reverse());
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 class="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
        Cryptographic Audit Ledger
      </h1>
      <p class="mt-1 text-sm text-[var(--text-secondary)]">
        Append-only SHA-256 hash chain over every vault mutation · Zero PII stored in audit
        summaries
      </p>
    </div>

    <button
      type="button"
      onclick={() => void handleVerifyClick()}
      class="surface-card inline-flex min-h-[40px] items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
    >
      <RefreshCw
        class="w-3.5 h-3.5 transition-transform {verifyingSweep ? 'animate-spin' : ''}"
        aria-hidden="true"
      />
      <span>{verifyingSweep ? 'Verifying chain...' : 'Re-verify SHA-256 chain'}</span>
    </button>
  </div>

  <section class="surface-tint rounded-lg p-5 space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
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
              ? `Hash chain verified across ${verification.count} entries`
              : `Chain verification failed at #${verification.broken_at_seq}: ${verification.reason}`}
          </div>
          <div class="text-xs text-[var(--text-muted)]">
            Each entry commits prev_hash | seq | timestamp | action | broker | transition | summary
          </div>
        </div>
      </div>
    </div>

    <div class="border-t border-[var(--border-hairline)] pt-4">
      <div class="text-xs text-[var(--text-muted)] mb-2.5">
        Latest linked blocks ({recentNodes.length} of {entries.length})
      </div>
      <div class="flex items-center gap-2 overflow-x-auto pb-1">
        <div
          class="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[11px] font-mono-tabular text-[var(--text-muted)] shrink-0"
        >
          GENESIS · 00000000
        </div>
        {#each recentNodes as node, idx (node.id)}
          {@const broken = !verification.valid && verification.broken_at_seq === node.seq}
          <div class="flex items-center gap-2 shrink-0">
            <Link2 class="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            <div
              in:fly={{ y: 4, duration: 160, delay: idx * 25 }}
              class="rounded-md border px-3 py-2 text-xs shrink-0 transition-transform {verifyingSweep
                ? 'scale-[1.02]'
                : ''} {broken
                ? 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]'}"
            >
              <div class="flex items-center justify-between gap-3">
                <span class="font-mono-tabular font-semibold">#{node.seq}</span>
                <span class="text-[11px] text-[var(--text-muted)]">{node.action}</span>
              </div>
              <div class="mt-0.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                {node.entry_hash.slice(0, 12)}…
              </div>
            </div>
          </div>
        {/each}
      </div>
    </div>
  </section>

  <div class="surface-card overflow-x-auto rounded-lg">
    <table class="w-full border-collapse text-left">
      <thead>
        <tr class="border-b border-[var(--border-hairline)] text-xs font-medium text-[var(--text-muted)]">
          <th scope="col" class="px-4 py-3">Seq</th>
          <th scope="col" class="px-4 py-3">Timestamp (UTC)</th>
          <th scope="col" class="px-4 py-3">Action</th>
          <th scope="col" class="px-4 py-3">Summary</th>
          <th scope="col" class="px-4 py-3">Entry Hash</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-[var(--border-hairline)] text-xs">
        {#each reversedEntries as entry (entry.id)}
          <tr class="hover:bg-[var(--bg-subtle)]/40">
            <td class="px-4 py-3 font-mono-tabular text-[var(--text-muted)]">#{entry.seq}</td>
            <td class="px-4 py-3 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
              {new Date(entry.timestamp).toISOString().slice(0, 19).replace('T', ' ')}
            </td>
            <td class="px-4 py-3 font-mono-tabular text-[var(--text-primary)] whitespace-nowrap">
              {entry.action}
              {entry.broker_id ? ` · ${entry.broker_id}` : ''}
            </td>
            <td class="px-4 py-3 text-[var(--text-secondary)]">{entry.summary}</td>
            <td class="px-4 py-3 font-mono-tabular text-[var(--text-muted)] whitespace-nowrap">
              {entry.entry_hash.slice(0, 16)}…
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</div>
