<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import { Camera, ExternalLink, ShieldAlert, Upload } from 'lucide-svelte';
  import type { BrokerRecord, BrokerSpec, EvidenceOrigin, UserProfile } from '../types/ghostledger';
  import { readFileAsDataUrl, renderLocalReceiptSnapshot } from '../lib/evidence-helper';
  import { sanitizeEvidenceDataUrl, sanitizeHttpsUrl } from '../lib/sanitize';
  import { getSupportedBrokers, runAssistedCheck } from '../lib/extension';
  import { matchCandidates, type CandidateCard, type CandidateMatch } from '../lib/matcher';
  import { buildSearchUrl } from '@/extension/search-url.js';
  import { focusTrap } from '../lib/focus-trap';

  let {
    open,
    mode,
    spec,
    record,
    profile,
    sweepProgress = null,
    onAbort,
    onCompleteScan,
    onCompleteOptOut,
    onEndSweep,
  }: {
    open: boolean;
    mode: 'scan' | 'opt_out';
    spec: BrokerSpec;
    record: BrokerRecord;
    profile: UserProfile | null;
    /** Present only during a guided sweep: 1-based position + name of the next broker. */
    sweepProgress?: { position: number; total: number; nextName: string | null } | null;
    onAbort: (reason: string) => void;
    onCompleteScan: (
      found: boolean,
      profileUrl: string,
      evidence: { fileName: string; mimeType: string; dataUrl: string; origin: EvidenceOrigin }
    ) => void;
    onCompleteOptOut: (
      nextState: 'submitted' | 'awaiting_email',
      profileUrl: string,
      evidence: { fileName: string; mimeType: string; dataUrl: string; origin: EvidenceOrigin }
    ) => void;
    onEndSweep?: () => void;
  } = $props();

  let continueBtn: HTMLButtonElement | undefined = $state();
  let profileUrl = $state('');
  let scanOutcome = $state<'found' | 'not_found'>('found');
  let optOutOutcome = $state<'submitted' | 'awaiting_email'>('submitted');
  let evidence = $state<{
    fileName: string;
    mimeType: string;
    dataUrl: string;
    origin: EvidenceOrigin;
  } | null>(null);
  let error = $state<string | null>(null);
  /** Extension's supported broker ids from its pong; null = no assisted button. */
  let assistedSupported = $state<string[] | null>(null);
  let assistedBusy = $state(false);
  let assistedStatus = $state<string | null>(null);
  /** One row per captured card; the human confirms exactly one or rejects it. */
  let candidateCards = $state<
    Array<{ card: CandidateCard; match: CandidateMatch; decision: 'pending' | 'confirmed' | 'rejected' }>
  >([]);

  $effect(() => {
    if (!open) return;
    profileUrl = record.profile_url || profile?.broker_profile_urls[spec.id] || '';
    optOutOutcome = spec.requires_email_verification ? 'awaiting_email' : 'submitted';
    scanOutcome = 'found';
    evidence = null;
    error = null;
    assistedSupported = null;
    assistedBusy = false;
    assistedStatus = null;
    candidateCards = [];
    void getSupportedBrokers().then((supported) => {
      assistedSupported = supported;
    });
    setTimeout(() => continueBtn?.focus(), 0);
  });

  $effect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onAbort('Aborted via Escape during human gate.');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  async function handleFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    error = null;
    try {
      evidence = await readFileAsDataUrl(file);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load screenshot.';
    }
  }

  function handleGenerateReceipt() {
    error = null;
    evidence = renderLocalReceiptSnapshot({
      spec,
      kind:
        mode === 'scan'
          ? scanOutcome === 'found'
            ? 'scan_found'
            : 'scan_not_found'
          : 'after_submit',
      headline:
        mode === 'scan'
          ? scanOutcome === 'found'
            ? 'Human-Verified Exposure Found'
            : 'Human-Verified Clean Scan'
          : optOutOutcome === 'awaiting_email'
            ? 'Opt-Out Submitted · Awaiting Email Confirmation'
            : 'Opt-Out Submission Verified',
      detail: profileUrl ? 'Target URL recorded in local vault' : `Portal checked: ${spec.opt_out_url}`,
    });
  }

  /**
   * Runs the broker flow in a tab through the MV3 extension. The human does
   * every pause IN THE TAB (CAPTCHA, email link, resume); this side only
   * collects the result and feeds it into the exact same evidence path the
   * manual flow uses — failure at any point degrades to that manual flow.
   */
  async function handleAssistedRun(): Promise<void> {
    if (assistedBusy) return;
    assistedBusy = true;
    error = null;
    assistedStatus = 'Running in a broker tab — complete each pause there, then Resume.';
    try {
      const result = await runAssistedCheck(spec.id, mode, profile, spec.required_fields);
      if (result.ok === false) {
        assistedStatus = null;
        error = `Assisted run failed (${result.error}) — finish this step manually below.`;
        return;
      }
      scanOutcome = result.found ? 'found' : 'not_found';
      if (result.profileUrl) profileUrl = result.profileUrl;
      if (result.pausedFor.includes('email_verify')) optOutOutcome = 'awaiting_email';

      // Captured cards are candidates, never a verdict. Nothing is `found`
      // until the human confirms one below; the matcher only suggests.
      let matchNote = '';
      if (profile && result.cards.length > 0) {
        const outcome = matchCandidates(profile, result.cards, Date.now());
        candidateCards = outcome.matches.map((match) => ({
          card: match.card,
          match,
          decision: 'pending',
        }));
        profileUrl = '';
        scanOutcome = 'not_found';
        matchNote = ' Confirm the listing that is you, or mark each one Not Me.';
      }
      const shot = result.evidence[0];
      if (shot) {
        evidence = {
          fileName: `assisted-${shot.label}-${spec.id}.png`,
          mimeType: 'image/png',
          dataUrl: shot.dataUrl,
          origin: 'extension_capture',
        };
        assistedStatus = `Assisted run complete — review the evidence, then Continue.${matchNote}`;
      } else {
        assistedStatus = `Run complete, but the tab screenshot needs a toolbar click — attach proof below.${matchNote}`;
      }
    } catch (err) {
      assistedStatus = null;
      error =
        err instanceof Error
          ? `${err.message} — finish this step manually below.`
          : 'Assisted run failed — finish this step manually below.';
    } finally {
      assistedBusy = false;
    }
  }

  function handleSubmit() {
    if (!evidence) {
      error = 'Attach a screenshot or generate a timestamped local receipt before continuing.';
      return;
    }
    if (mode === 'scan') {
      onCompleteScan(scanOutcome === 'found', profileUrl.trim(), evidence);
    } else {
      onCompleteOptOut(optOutOutcome, profileUrl.trim(), evidence);
    }
  }

  /** The human chose this card; the matcher's opinion is now just a hint. */
  function confirmCard(index: number) {
    const chosen = candidateCards[index];
    if (!chosen) return;
    candidateCards = candidateCards.map((entry, i) => ({
      ...entry,
      decision:
        i === index ? 'confirmed' : entry.decision === 'confirmed' ? 'pending' : entry.decision,
    }));
    profileUrl = chosen.card.profileUrl;
    scanOutcome = 'found';
  }

  /** Not this person. Clearing the only confirmed card returns to not_found. */
  function rejectCard(index: number) {
    candidateCards = candidateCards.map((entry, i) =>
      i === index ? { ...entry, decision: 'rejected' } : entry
    );
    if (!candidateCards.some((entry) => entry.decision === 'confirmed')) {
      profileUrl = '';
      scanOutcome = 'not_found';
    }
  }

  function verdictLabel(verdict: CandidateMatch['verdict']): string {
    if (verdict === 'high') return 'Strong match';
    if (verdict === 'ambiguous') return 'Possible match';
    return 'Probably not you';
  }

  const targetUrl = $derived(
    sanitizeHttpsUrl(
      mode === 'scan'
        ? (buildSearchUrl(
            spec.id,
            profile && {
              first_name: profile.first_name,
              last_name: profile.last_name,
              city: profile.city,
              state: profile.state,
            }
          ) ?? spec.search_url)
        : spec.opt_out_url
    ) ?? '#'
  );
  const safeEvidencePreview = $derived(
    evidence ? sanitizeEvidenceDataUrl(evidence.dataUrl) : null
  );
</script>

{#if open}
  <div
    transition:fade={{ duration: 140 }}
    use:focusTrap
    class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 sm:p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pause-modal-title"
    tabindex="-1"
  >
    <div
      transition:fly={{ y: 12, duration: 180 }}
      class="surface-elevated max-h-[90vh] overflow-y-auto w-full max-w-xl rounded-t-2xl sm:rounded-xl p-6"
    >
      <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden"></div>

      <div class="flex items-center justify-between gap-4">
        <div class="flex items-center gap-2 text-xs font-medium text-[var(--warning-text)]">
          <ShieldAlert class="w-4 h-4" aria-hidden="true" />
          <span>{spec.requires_captcha ? 'CAPTCHA & Human Gate' : 'Human Confirmation Gate'}</span>
        </div>
        <span class="text-xs text-[var(--text-muted)]">
          {spec.name} · {mode === 'scan' ? 'Assisted Scan' : 'Assisted Opt-Out'}
        </span>
      </div>

      {#if sweepProgress}
        <div
          class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-tint)] px-3 py-2 text-xs"
        >
          <span class="font-mono-tabular text-[var(--text-secondary)]">
            Broker {sweepProgress.position} of {sweepProgress.total}{sweepProgress.nextName
              ? ` · next: ${sweepProgress.nextName}`
              : ' · last in sweep'}
          </span>
          {#if onEndSweep}
            <button
              type="button"
              onclick={() => onEndSweep?.()}
              class="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
            >
              End sweep
            </button>
          {/if}
        </div>
      {/if}

      <h2
        id="pause-modal-title"
        class="mt-2 text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]"
      >
        Action Needed in Broker Window
      </h2>

      <p aria-live="polite" class="mt-1.5 text-sm text-[var(--text-secondary)]">
        GhostLedger never bypasses CAPTCHAs or auto-submits forms.
        {spec.spec_status === 'pending_inspection'
          ? ` This broker is Pending Inspection — open ${spec.name}'s official portal below, locate its opt-out or privacy request link, complete the step, and attach proof.`
          : spec.spec_status === 'retired'
            ? ` This broker is Retired — its opt-out endpoint is no longer operational, so this run is manual-only; open the official ${spec.name} page below, complete any available challenge or submission, attach proof, and confirm.`
            : ` Open the official ${spec.name} page below, complete any challenge or submission, attach proof, and confirm.`}
      </p>

      <div class="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="text-xs text-[var(--text-muted)]">
              {mode === 'scan' ? 'Prefilled live search' : 'Official endpoint'}
            </div>
            <div class="truncate font-mono-tabular text-xs text-[var(--text-primary)]">
              {targetUrl}
            </div>
          </div>
          <a
            href={targetUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
          >
            <span>{mode === 'scan' ? 'Open live search' : 'Open broker page'}</span>
            <ExternalLink class="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {#if assistedSupported?.includes(spec.id)}
        <div
          class="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="text-xs text-[var(--text-muted)]">
                Assisted Search (Extension)
              </div>
              <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
                {assistedStatus ??
                  (mode === 'scan'
                    ? 'Opens a prefilled search in a broker tab. You clear every challenge and confirm the match; GhostLedger never scrapes or submits.'
                    : 'Runs the guided opt-out in a broker tab. You solve every challenge there; GhostLedger never does.')}
              </p>
            </div>
            <button
              type="button"
              onclick={handleAssistedRun}
              disabled={assistedBusy}
              class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {assistedBusy ? 'Running in tab…' : 'Run Assisted Check in Tab'}
            </button>
          </div>
        </div>
      {/if}

      {#if mode === 'scan' && candidateCards.length > 0}
        <section
          class="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5"
          aria-label="Captured search results"
        >
          <div class="text-xs font-medium text-[var(--text-secondary)]">
            Captured results — confirm the one that is you
          </div>
          <p class="mt-0.5 text-xs text-[var(--text-muted)]">
            Nothing is recorded until you confirm. GhostLedger never picks a listing for you.
          </p>
          <ul class="mt-2.5 space-y-2.5">
            {#each candidateCards as entry, i (entry.card.profileUrl + i)}
              {@const href = sanitizeHttpsUrl(entry.card.profileUrl)}
              <li
                class="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5"
                data-testid="candidate-card"
                data-decision={entry.decision}
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span
                    class="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]"
                  >
                    {verdictLabel(entry.match.verdict)}
                  </span>
                  {#if entry.decision !== 'pending'}
                    <span class="text-[11px] font-medium text-[var(--text-secondary)]">
                      {entry.decision === 'confirmed' ? 'Confirmed' : 'Not me'}
                    </span>
                  {/if}
                </div>
                <p class="mt-1 text-sm text-[var(--text-primary)] line-clamp-4">
                  {entry.card.text}
                </p>
                {#if href}
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="mt-1 inline-block max-w-full truncate text-xs text-[var(--accent-primary)] underline underline-offset-2"
                  >
                    Open listing
                  </a>
                {/if}
                <div class="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onclick={() => confirmCard(i)}
                    aria-pressed={entry.decision === 'confirmed'}
                    class="min-h-[36px] rounded-md bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--accent-primary-ink)]"
                  >
                    Confirm Match
                  </button>
                  <button
                    type="button"
                    onclick={() => rejectCard(i)}
                    aria-pressed={entry.decision === 'rejected'}
                    class="min-h-[36px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    Not Me
                  </button>
                </div>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      <div class="mt-4 space-y-4">
        <div>
          <label
            for="pause-listing-url"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Observed listing URL (optional for scan, saved encrypted locally)
          </label>
          <input
            id="pause-listing-url"
            type="url"
            bind:value={profileUrl}
            placeholder="{spec.url_base}/..."
            class="mt-1 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </div>

        {#if mode === 'scan'}
          <fieldset>
            <legend class="text-xs font-medium text-[var(--text-secondary)]">
              Observed scan result
            </legend>
            <div class="mt-1.5 flex flex-wrap gap-4">
              <label class="flex items-center gap-2 text-sm text-[var(--text-primary)] cursor-pointer">
                <input
                  type="radio"
                  name="scan-outcome"
                  checked={scanOutcome === 'found'}
                  onchange={() => {
                    scanOutcome = 'found';
                  }}
                  class="accent-[var(--accent-primary)]"
                />
                <span>Exposure found</span>
              </label>
              <label class="flex items-center gap-2 text-sm text-[var(--text-primary)] cursor-pointer">
                <input
                  type="radio"
                  name="scan-outcome"
                  checked={scanOutcome === 'not_found'}
                  onchange={() => {
                    scanOutcome = 'not_found';
                  }}
                  class="accent-[var(--accent-primary)]"
                />
                <span>No matching listing found</span>
              </label>
            </div>
          </fieldset>
        {:else}
          <fieldset>
            <legend class="text-xs font-medium text-[var(--text-secondary)]">
              Next honest state after your submission
            </legend>
            <div class="mt-1.5 flex flex-wrap gap-4">
              <label class="flex items-center gap-2 text-sm text-[var(--text-primary)] cursor-pointer">
                <input
                  type="radio"
                  name="optout-outcome"
                  checked={optOutOutcome === 'awaiting_email'}
                  onchange={() => {
                    optOutOutcome = 'awaiting_email';
                  }}
                  class="accent-[var(--accent-primary)]"
                />
                <span>Awaiting email verification</span>
              </label>
              <label class="flex items-center gap-2 text-sm text-[var(--text-primary)] cursor-pointer">
                <input
                  type="radio"
                  name="optout-outcome"
                  checked={optOutOutcome === 'submitted'}
                  onchange={() => {
                    optOutOutcome = 'submitted';
                  }}
                  class="accent-[var(--accent-primary)]"
                />
                <span>Submitted (no email step)</span>
              </label>
            </div>
          </fieldset>
        {/if}

        <div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-medium text-[var(--text-secondary)]">
              Local screenshot / receipt proof (never uploaded)
            </span>
            <div class="flex flex-wrap items-center gap-2">
              <label
                class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Upload class="w-3.5 h-3.5" aria-hidden="true" />
                <span>Upload screenshot</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onchange={handleFileUpload}
                  class="sr-only"
                />
              </label>
              <button
                type="button"
                onclick={handleGenerateReceipt}
                class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <Camera class="w-3.5 h-3.5" aria-hidden="true" />
                <span>Capture receipt</span>
              </button>
            </div>
          </div>

          {#if evidence}
            <div
              in:fly={{ y: 4, duration: 140 }}
              class="mt-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5"
            >
              <div class="text-xs text-[var(--text-muted)] mb-1.5 truncate">
                Ready to hash &amp; store locally: {evidence.fileName}
              </div>
              {#if safeEvidencePreview}
                <img
                  src={safeEvidencePreview}
                  alt="Evidence preview for {spec.name}"
                  referrerpolicy="no-referrer"
                  class="max-h-36 w-full rounded object-contain bg-black/20"
                />
              {/if}
            </div>
          {/if}
        </div>
      </div>

      {#if error}
        <p role="alert" class="mt-3 text-sm text-[var(--danger-text)]">{error}</p>
      {/if}

      <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border-hairline)] pt-4">
        <button
          type="button"
          onclick={() => onAbort('Aborted at human confirmation gate — broker state unchanged.')}
          class="min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
        >
          Abort
        </button>
        <button
          bind:this={continueBtn}
          type="button"
          onclick={handleSubmit}
          class="min-h-[42px] rounded-md bg-[var(--accent-primary)] px-4 py-2 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] active:scale-[0.97]"
        >
          Continue (I completed this step)
        </button>
      </div>
    </div>
  </div>
{/if}
