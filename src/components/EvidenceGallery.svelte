<script lang="ts">
  import { fly } from 'svelte/transition';
  import type { EvidenceItem, EvidenceKind } from '../types/ghostledger';
  import { EVIDENCE_ORIGIN_LABELS } from '../lib/evidence-helper';
  import { pairBeforeAfter } from '../lib/evidence-pair';
  import { formatRelative } from '../lib/format-date';
  import { sanitizeEvidenceDataUrl } from '../lib/sanitize';

  let {
    evidence,
    specName,
    now,
    onPreview,
  }: {
    evidence: EvidenceItem[];
    specName: string;
    now: number;
    onPreview: (image: { src: string; alt: string }) => void;
  } = $props();

  const evidenceSplit = $derived(pairBeforeAfter(evidence));

  /** A pasted reply is stored as base64 text, not an image. */
  function decodeTextEvidence(dataUrl: string): string {
    try {
      const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
      return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    } catch {
      return '';
    }
  }

  /** Display copy for evidence kinds; stored values stay untouched. */
  function prettyEvidenceKind(kind: EvidenceKind): string {
    switch (kind) {
      case 'after_submit':
        return 'Removal proof';
      case 'scan_found':
        return 'Found on site';
      case 'scan_not_found':
        return 'Not found';
      case 'abort_note':
        return 'Step skipped';
      case 'broker_reply':
        return 'Broker reply';
      default:
        return 'Recheck';
    }
  }
</script>

<section class="surface-card rounded-lg p-5">
  <h2 class="text-base font-semibold text-[var(--text-primary)]">
    Evidence gallery ({evidence.length})
  </h2>
  <p class="mt-1 text-xs text-[var(--text-secondary)]">
    Before/after snapshots and verification receipts hashed with SHA-256 inside your local vault.
  </p>

  {#if evidence.length === 0}
    <p class="mt-4 text-sm text-[var(--text-muted)]">
      No evidence attached for {specName} yet. Run a scan or assisted opt-out to record timestamped
      proof.
    </p>
  {:else}
    <div class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {#each evidenceSplit.pairs as pair, idx (pair.after.id)}
        <article
          in:fly={{ y: 8, duration: 160, delay: idx * 30 }}
          class="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 sm:col-span-2"
        >
          <div class="text-xs font-medium text-[var(--text-primary)]">
            Before → After · opt-out submission
          </div>
          <div class="mt-2.5 grid grid-cols-2 gap-3">
            {#each [
              { label: 'Before', item: pair.before },
              { label: 'After', item: pair.after },
            ] as side (side.label)}
              <div class="min-w-0">
                <div class="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {side.label}
                </div>
                {#if side.item && sanitizeEvidenceDataUrl(side.item.data_url)}
                  <button
                    type="button"
                    onclick={() =>
                      onPreview({
                        src: sanitizeEvidenceDataUrl(side.item.data_url) as string,
                        alt: `${specName} ${side.label.toLowerCase()} evidence`,
                      })}
                    class="mt-1.5 block w-full cursor-zoom-in"
                  >
                    <img
                      src={sanitizeEvidenceDataUrl(side.item.data_url)}
                      alt="{specName} {side.label.toLowerCase()} evidence"
                      referrerpolicy="no-referrer"
                      class="h-32 w-full rounded object-cover bg-black/20"
                    />
                  </button>
                {:else if side.item}
                  <div class="mt-1.5 flex h-32 items-center justify-center rounded bg-[var(--bg-subtle)] text-[11px] text-[var(--text-muted)]">
                    no preview
                  </div>
                {:else}
                  <div class="mt-1.5 flex h-32 items-center justify-center rounded border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-muted)]">
                    no earlier scan recorded
                  </div>
                {/if}
                <div class="mt-1.5 truncate text-[10px] text-[var(--text-muted)]">
                  {side.item ? EVIDENCE_ORIGIN_LABELS[side.item.origin] : ''}
                </div>
                {#if side.item}
                  <details class="mt-1.5 text-[10px] text-[var(--text-muted)]">
                    <summary class="cursor-pointer select-none hover:text-[var(--text-secondary)]">
                      Technical details
                    </summary>
                    <div class="mt-0.5 break-all font-mono-tabular">sha256: {side.item.sha256}</div>
                  </details>
                {/if}
                <div class="truncate text-[10px] text-[var(--text-muted)]">
                  {side.item ? formatRelative(now, side.item.taken_at) : ''}
                </div>
              </div>
            {/each}
          </div>
        </article>
      {/each}
      {#each evidenceSplit.singles.slice().reverse() as item, idx (item.id)}
        {@const safeSrc = sanitizeEvidenceDataUrl(item.data_url)}
        <article
          in:fly={{ y: 8, duration: 160, delay: (evidenceSplit.pairs.length + idx) * 30 }}
          class="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3"
        >
          {#if safeSrc && item.mime_type.startsWith('text/')}
            <pre
              class="max-h-36 overflow-auto whitespace-pre-wrap rounded bg-black/20 p-2 text-[11px] text-[var(--text-secondary)]">{decodeTextEvidence(item.data_url)}</pre>
          {:else if safeSrc}
            <button
              type="button"
              onclick={() => onPreview({ src: safeSrc, alt: `${specName} ${item.kind} evidence` })}
              class="block w-full cursor-zoom-in"
            >
              <img
                src={safeSrc}
                alt="{specName} {item.kind} evidence"
                referrerpolicy="no-referrer"
                class="h-36 w-full rounded object-cover bg-black/20"
              />
            </button>
          {/if}
          <div class="mt-2.5 text-xs font-medium text-[var(--text-primary)]">
            {prettyEvidenceKind(item.kind)} · {formatRelative(now, item.taken_at)}
          </div>
          <div class="mt-1 text-[11px] text-[var(--text-muted)]">
            {EVIDENCE_ORIGIN_LABELS[item.origin]}
          </div>
          <details class="mt-1 text-[11px] text-[var(--text-muted)]">
            <summary class="cursor-pointer select-none hover:text-[var(--text-secondary)]">
              Technical details
            </summary>
            <div class="mt-0.5 break-all font-mono-tabular">sha256: {item.sha256}</div>
          </details>
        </article>
      {/each}
    </div>
  {/if}
</section>
