<script lang="ts">
  import { parseBrokerReply, replySupportsRemoval, type ParsedReply } from '../lib/response-parser';
  import { sha256Hex } from '../lib/crypto';

  let {
    specId,
    onAttachReply,
  }: {
    specId: string;
    onAttachReply: (payload: {
      fileName: string;
      mimeType: string;
      dataUrl: string;
      note: string;
    }) => Promise<void>;
  } = $props();

  let replyText = $state('');
  let replyParsed = $state<ParsedReply | null>(null);
  let replySha = $state<string | null>(null);
  let replyError = $state<string | null>(null);
  let replyAttached = $state(false);

  function textToDataUrl(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `data:text/plain;base64,${btoa(binary)}`;
  }

  async function handleAnalyseReply() {
    replyError = null;
    replyAttached = false;
    const text = replyText.trim();
    if (!text) {
      replyParsed = null;
      replySha = null;
      return;
    }
    replyParsed = parseBrokerReply(text);
    replySha = await sha256Hex(new TextEncoder().encode(text));
  }

  async function handleReplyFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    replyError = null;
    replyAttached = false;
    try {
      replyText = await file.text();
      await handleAnalyseReply();
    } catch (err) {
      replyError = err instanceof Error ? err.message : 'Could not read the reply file.';
    } finally {
      input.value = '';
    }
  }

  async function handleAttachReply() {
    const text = replyText.trim();
    if (!text || !replyParsed || !replySha) return;
    replyError = null;
    try {
      await onAttachReply({
        fileName: `broker-reply-${specId}.txt`,
        mimeType: 'text/plain',
        dataUrl: textToDataUrl(text),
        note: `Broker reply (${replyParsed.outcome}); sha256 ${replySha}`,
      });
      replyAttached = true;
    } catch (err) {
      replyError = err instanceof Error ? err.message : 'Could not attach the reply.';
    }
  }
</script>

<section class="surface-card mt-5 rounded-lg p-5">
  <div class="flex flex-wrap items-center gap-2">
    <h2 class="text-base font-semibold text-[var(--text-primary)]">Broker reply</h2>
    <span
      class="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]"
      >Experimental</span
    >
  </div>
  <p class="mt-1 text-xs text-[var(--text-muted)]">
    Paste or upload the broker's reply. It is hashed locally and can be attached as evidence; the
    classifier never changes the case state on its own.
  </p>

  <textarea
    bind:value={replyText}
    oninput={() => {
      replyParsed = null;
      replySha = null;
      replyAttached = false;
    }}
    rows="4"
    placeholder="Paste the broker's reply email here…"
    class="mt-3 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono-tabular text-xs text-[var(--text-primary)]"
  ></textarea>

  <div class="mt-3 flex flex-wrap items-center gap-2">
    <button
      type="button"
      onclick={handleAnalyseReply}
      disabled={!replyText.trim()}
      class="rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50"
    >
      Analyse reply
    </button>
    <label class="cursor-pointer text-xs text-[var(--text-secondary)] underline underline-offset-4">
      Upload .txt / .eml
      <input type="file" accept=".txt,.eml,text/plain" class="sr-only" onchange={handleReplyFile} />
    </label>
    {#if replyAttached}
      <span class="text-xs font-medium text-[var(--success-text)]">Reply attached.</span>
    {/if}
  </div>

  {#if replyError}
    <p class="mt-2 text-xs text-[var(--danger-text)]">{replyError}</p>
  {/if}

  {#if replyParsed}
    <div class="mt-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs">
      <div class="font-medium text-[var(--text-primary)]">
        Classified as: <code class="font-mono-tabular">{replyParsed.outcome}</code>
      </div>
      {#if replyParsed.signals.length > 0}
        <div class="mt-1 text-[var(--text-muted)]">Signals: {replyParsed.signals.join(', ')}</div>
      {/if}
      <details class="mt-1 text-[11px] text-[var(--text-muted)]">
        <summary class="cursor-pointer select-none hover:text-[var(--text-secondary)]">
          Technical details
        </summary>
        <div class="mt-0.5 break-all font-mono-tabular">sha256: {replySha}</div>
      </details>
      {#if replySupportsRemoval(replyParsed.outcome)}
        <p class="mt-2 text-[var(--text-secondary)]">
          This reads like a removal statement. Confirming removal still requires the evidence gate
          above; a reply alone is not an independent verification.
        </p>
      {:else if replyParsed.outcome === 'unknown'}
        <p class="mt-2 text-[var(--text-secondary)]">
          Not recognised. Nothing is advanced; review the reply yourself.
        </p>
      {/if}
      <button
        type="button"
        onclick={handleAttachReply}
        disabled={replyAttached}
        class="mt-3 rounded-md bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--accent-primary-ink)] disabled:opacity-50"
      >
        Attach reply as evidence
      </button>
    </div>
  {/if}
</section>
