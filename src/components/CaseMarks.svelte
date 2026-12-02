<script lang="ts">
  import type { CaseMarks } from '../lib/case-marks';

  let { marks }: { marks: CaseMarks } = $props();

  const chips = $derived([
    {
      key: 'claimed' as const,
      label: 'Claimed',
      on: marks.claimed,
      title: 'You recorded that an opt-out was submitted.',
    },
    {
      key: 'evidenced' as const,
      label: 'Evidenced',
      on: marks.evidenced,
      title: 'A confirmation artifact you supplied is attached.',
    },
    {
      key: 'verified' as const,
      label: 'Verified',
      on: marks.verified,
      title: 'An automated probe observed the broker after submission.',
    },
  ]);
</script>

<div class="inline-flex flex-wrap items-center gap-1" aria-label="Claim strength">
  {#each chips as chip (chip.key)}
    <span
      class="rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide {chip.on
        ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
        : 'text-[var(--text-muted)] opacity-60'}"
      title={chip.title}
      aria-label="{chip.label}: {chip.on ? 'yes' : 'no'}"
    >
      {chip.label}
    </span>
  {/each}
</div>
