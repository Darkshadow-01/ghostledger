<script lang="ts">
  import { Check, Copy, ExternalLink, FileText } from 'lucide-svelte';
  import type { BrokerSpec, Jurisdiction } from '../types/ghostledger';
  import type { LegalNoticeOutput } from '../lib/notices';

  let {
    spec,
    notice,
    jurisdiction,
    copiedNotice,
    onCopyNotice,
    onDownloadDossier,
    onJurisdictionChange,
  }: {
    spec: BrokerSpec;
    notice: LegalNoticeOutput;
    jurisdiction: Jurisdiction;
    copiedNotice: boolean;
    onCopyNotice: () => void;
    onDownloadDossier: () => void;
    onJurisdictionChange: (value: Jurisdiction) => void;
  } = $props();
</script>

<section class="surface-card rounded-lg p-5">
  <div class="flex flex-wrap items-start justify-between gap-4">
    <div>
      <h2 class="text-base font-semibold text-[var(--text-primary)]">
        Statutory Legal Notice &amp; PDF Dossier
      </h2>
      <p class="mt-1 text-xs text-[var(--text-secondary)]">
        Generate and download a PDF dossier for overdue or reappeared records. Everything is built
        in your browser.
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <a
        href={spec.opt_out_url}
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
      >
        <ExternalLink class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Open opt-out portal</span>
      </a>

      <a
        href={spec.search_url}
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
      >
        <ExternalLink class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Open live search</span>
      </a>

      <button
        type="button"
        onclick={onCopyNotice}
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
      >
        {#if copiedNotice}
          <Check class="w-3.5 h-3.5 text-[var(--success-text)]" aria-hidden="true" />
        {:else}
          <Copy class="w-3.5 h-3.5" aria-hidden="true" />
        {/if}
        <span>{copiedNotice ? 'Copied notice' : 'Copy notice'}</span>
      </button>

      <button
        type="button"
        onclick={onDownloadDossier}
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] active:scale-[0.97]"
      >
        <FileText class="w-3.5 h-3.5" aria-hidden="true" />
        <span>Download PDF Dossier</span>
      </button>
    </div>
  </div>

  <div
    role="tablist"
    aria-label="Legal jurisdiction"
    class="mt-4 inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1"
  >
    {#each [
      { id: 'ccpa' as const, label: 'CCPA / CPRA (US)' },
      { id: 'gdpr' as const, label: 'GDPR Art. 17 (EU/UK)' },
      { id: 'pdpa' as const, label: 'PDPA (Singapore)' },
    ] as tab (tab.id)}
      {@const active = jurisdiction === tab.id}
      <button
        role="tab"
        type="button"
        aria-selected={active}
        onclick={() => onJurisdictionChange(tab.id)}
        class="min-h-[34px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 {active
          ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
      >
        {tab.label}
      </button>
    {/each}
  </div>

  <div data-testid="statutory-notice" class="mt-4">
    <div class="text-xs text-[var(--text-muted)]">
      {notice.citation} · Statutory deadline: {notice.statutory_deadline_days} days
    </div>
    <pre
      class="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 font-mono-tabular text-xs leading-relaxed text-[var(--text-primary)]"
    >{notice.subject}

{notice.body}</pre>
  </div>
</section>
