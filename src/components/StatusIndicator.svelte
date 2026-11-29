<script lang="ts">
  import {
    AlertTriangle,
    CheckCircle2,
    Clock,
    EyeOff,
    Mail,
    Search,
  } from 'lucide-svelte';
  import type { RecordState } from '../types/ghostledger';
  import { formatStateLabel } from '../lib/state-machine';

  let { state, recheckDue = false }: { state: RecordState; recheckDue?: boolean } = $props();

  const colorClass = $derived(
    state === 'confirmed_removed'
      ? 'text-[var(--success-text)]'
      : state === 'reappeared' || state === 'found'
        ? 'text-[var(--danger-text)]'
        : state === 'awaiting_email'
          ? 'text-[var(--warning-text)]'
          : state === 'submitted'
            ? 'text-[var(--info-text)]'
            : state === 'not_found'
              ? 'text-[var(--text-secondary)]'
              : 'text-[var(--text-muted)]'
  );
</script>

<span class="inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap">
  {#if state === 'confirmed_removed'}
    <CheckCircle2 class="w-4 h-4 shrink-0 {colorClass}" aria-hidden="true" />
  {:else if state === 'reappeared' || state === 'found'}
    <AlertTriangle class="w-4 h-4 shrink-0 {colorClass}" aria-hidden="true" />
  {:else if state === 'awaiting_email'}
    <Mail class="w-4 h-4 shrink-0 {colorClass}" aria-hidden="true" />
  {:else if state === 'submitted'}
    <Clock class="w-4 h-4 shrink-0 {colorClass}" aria-hidden="true" />
  {:else if state === 'not_found'}
    <EyeOff class="w-4 h-4 shrink-0 {colorClass}" aria-hidden="true" />
  {:else}
    <Search class="w-4 h-4 shrink-0 {colorClass}" aria-hidden="true" />
  {/if}
  <span class={colorClass}>{formatStateLabel(state)}</span>
  {#if recheckDue}
    <span class="text-xs font-medium text-[var(--warning-text)]">· Due for recheck</span>
  {/if}
</span>
