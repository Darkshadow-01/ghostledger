<script lang="ts">
  import { BadgeCheck, Clock } from 'lucide-svelte';
  import type { BrokerCategory, BrokerRecord, BrokerSpec } from '../types/ghostledger';
  import { specStatusLabel } from '../lib/brokers';
  import { isRecheckDue } from '../lib/state-machine';
  import { caseMarks } from '../lib/case-marks';
  import StatusIndicator from './StatusIndicator.svelte';
  import CaseMarks from './CaseMarks.svelte';

  let {
    groups,
    records,
    now,
    onOpenBroker,
    onLaunchFlow,
  }: {
    groups: Array<{ category: BrokerCategory; label: string; specs: BrokerSpec[] }>;
    records: Record<string, BrokerRecord>;
    now: number;
    onOpenBroker: (brokerId: string) => void;
    onLaunchFlow: (brokerId: string, mode: 'scan' | 'opt_out') => void;
  } = $props();

  function flowLabel(spec: BrokerSpec): string {
    switch (spec.flow_type) {
      case 'captcha_gate':
        return 'CAPTCHA gate';
      case 'email_verify':
        return 'Email verify';
      case 'profile_url':
        return 'Listing URL';
      case 'web_form':
        return 'Web form';
    }
  }
</script>

<div class="hidden md:block space-y-5">
  {#if groups.length === 0}
    <div class="surface-card rounded-lg px-4 py-10 text-center text-sm text-[var(--text-muted)]">
      No brokers match the active filters.
    </div>
  {:else}
    {#each groups as group (group.category)}
      <section class="surface-card overflow-hidden rounded-lg">
        <div class="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/40 px-4 py-2.5">
          <h2 class="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
            {group.label}
          </h2>
          <span class="font-mono-tabular text-xs text-[var(--text-muted)]">
            {group.specs.length} shown on page
          </span>
        </div>

        <table class="w-full border-collapse text-left">
          <thead>
            <tr class="border-b border-[var(--border-hairline)] text-xs font-medium text-[var(--text-muted)]">
              <th scope="col" class="px-4 py-2.5">Broker</th>
              <th scope="col" class="px-4 py-2.5">Status</th>
              <th scope="col" class="px-4 py-2.5">Spec &amp; Workflow</th>
              <th scope="col" class="px-4 py-2.5 text-right">Evidence</th>
              <th scope="col" class="px-4 py-2.5 text-right">Next action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[var(--border-hairline)] text-sm">
            {#each group.specs as spec (spec.id)}
              {@const rec = records[spec.id]}
              {@const due = isRecheckDue(rec, now)}
              {@const canOptOut = rec.state === 'found' || rec.state === 'reappeared'}
              {@const isVerified = spec.spec_status === 'verified'}
              <tr class="hover:bg-[var(--bg-subtle)]/55 transition-colors">
                <td class="px-4 py-3">
                  <button
                    type="button"
                    onclick={() => onOpenBroker(spec.id)}
                    class="inline-flex min-h-[24px] items-center text-left font-medium text-[var(--text-primary)] hover:underline underline-offset-4"
                  >
                    {spec.name}
                  </button>
                  <div class="mt-0.5 text-xs text-[var(--text-muted)]">
                    {spec.url_base.replace('https://', '')} · Recheck every {spec.recheck_days}d
                  </div>
                </td>
                <td class="px-4 py-3">
                  <StatusIndicator state={rec.state} recheckDue={due} />
                </td>
                <td class="px-4 py-3 text-xs">
                  <span
                    class="inline-flex items-center gap-1.5 font-medium {isVerified
                      ? 'text-[var(--success-text)]'
                      : 'text-[var(--text-muted)]'}"
                  >
                    {#if isVerified}
                      <BadgeCheck class="w-3.5 h-3.5" aria-hidden="true" />
                    {:else}
                      <Clock class="w-3.5 h-3.5" aria-hidden="true" />
                    {/if}
                    <span>{specStatusLabel(spec.spec_status)}</span>
                  </span>
                  <span class="mx-1.5 text-[var(--text-muted)]">·</span>
                  <span class="text-[var(--text-secondary)]">{flowLabel(spec)}</span>
                </td>
                <td class="px-4 py-3 text-right">
                  <CaseMarks marks={caseMarks(rec)} />
                  <div class="mt-1 font-mono-tabular text-xs text-[var(--text-secondary)]">
                    {rec.evidence.length} file{rec.evidence.length === 1 ? '' : 's'}
                  </div>
                </td>
                <td class="px-4 py-3 text-right">
                  <div class="inline-flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onclick={() => onLaunchFlow(spec.id, canOptOut ? 'opt_out' : 'scan')}
                      class="rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors active:scale-[0.96] {canOptOut
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)]'
                        : 'border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'}"
                    >
                      {canOptOut ? 'Opt Out' : rec.state === 'not_scanned' ? 'Scan' : 'Recheck'}
                    </button>
                    <button
                      type="button"
                      onclick={() => onOpenBroker(spec.id)}
                      class="rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                    >
                      Details
                    </button>
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    {/each}
  {/if}
</div>

<!-- Mobile Touch-Friendly Cards -->
<div class="space-y-4 md:hidden">
  {#if groups.length === 0}
    <div class="surface-card rounded-lg px-4 py-10 text-center text-sm text-[var(--text-muted)]">
      No brokers match the active filters.
    </div>
  {:else}
    {#each groups as group (group.category)}
      <section class="space-y-2.5">
        <h2 class="text-xs font-semibold text-[var(--text-muted)]">{group.label}</h2>
        {#each group.specs as spec (spec.id)}
          {@const rec = records[spec.id]}
          {@const due = isRecheckDue(rec, now)}
          {@const canOptOut = rec.state === 'found' || rec.state === 'reappeared'}
          <article class="surface-card rounded-xl p-4 min-h-[56px]">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h3 class="text-base font-medium text-[var(--text-primary)]">
                  {spec.name}
                </h3>
                <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                  {specStatusLabel(spec.spec_status)} · {flowLabel(spec)} ·
                  {rec.evidence.length} proof
                </p>
                <div class="mt-1.5">
                  <CaseMarks marks={caseMarks(rec)} />
                </div>
              </div>
              <button
                type="button"
                onclick={() => onOpenBroker(spec.id)}
                class="min-h-[36px] px-2 text-xs font-medium text-[var(--text-secondary)] underline underline-offset-4"
              >
                Details
              </button>
            </div>
            <div class="mt-3">
              <StatusIndicator state={rec.state} recheckDue={due} />
            </div>
            <div class="mt-4 flex gap-2">
              <button
                type="button"
                onclick={() => onLaunchFlow(spec.id, canOptOut ? 'opt_out' : 'scan')}
                class="min-h-[44px] flex-1 rounded-md bg-[var(--accent-primary)] px-3 py-2 text-xs font-medium text-[var(--accent-primary-ink)] active:scale-[0.97]"
              >
                {canOptOut ? 'Opt Out' : rec.state === 'not_scanned' ? 'Scan' : 'Recheck'}
              </button>
            </div>
          </article>
        {/each}
      </section>
    {/each}
  {/if}
</div>
