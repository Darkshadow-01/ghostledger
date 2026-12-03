<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    ArrowLeft,
    Check,
    CheckCircle2,
    Copy,
    ExternalLink,
    FileText,
    Play,
    RefreshCw,
    ShieldCheck,
    Upload,
  } from 'lucide-svelte';
  import type {
    AuditEntry,
    BrokerRecord,
    BrokerSpec,
    EvidenceKind,
    EvidenceOrigin,
    Jurisdiction,
    LedgerVerificationResult,
    UserProfile,
  } from '../types/ghostledger';
  import { CATEGORY_LABELS, collectRequiredFields, specStatusLabel } from '../lib/brokers';
  import { runPreFlight } from '../lib/preflight';
  import {
    buildEscalationMailto,
    computeDeadlineStatus,
    generateLegalNotice,
  } from '../lib/notices';
  import { buildBrokerDossierPdf } from '../lib/pdf';
  import {
    EVIDENCE_ORIGIN_LABELS,
    readFileAsDataUrl,
    renderLocalReceiptSnapshot,
    triggerBlobDownload,
  } from '../lib/evidence-helper';
  import { isRecheckDue, validateConfirmationEvidence } from '../lib/state-machine';
  import { pairBeforeAfter } from '../lib/evidence-pair';
  import { caseMarks } from '../lib/case-marks';
  import { parseBrokerReply, replySupportsRemoval, type ParsedReply } from '../lib/response-parser';
  import { sha256Hex } from '../lib/crypto';
  import { formatDateLocal, formatDue, formatRelative } from '../lib/format-date';
  import { sanitizeEvidenceDataUrl } from '../lib/sanitize';
  import { focusTrap } from '../lib/focus-trap';
  import StatusIndicator from './StatusIndicator.svelte';
  import CaseMarks from './CaseMarks.svelte';

  const STEP_LABELS = ['Scanned', 'Exposure', 'Submitted', 'Confirmed'];

  let {
    spec,
    record,
    profile,
    auditLog,
    ledgerStatus,
    onBack,
    onLaunchFlow,
    onConfirmRemoved,
    onAttachAfterSubmitProof,
    onAttachBrokerReply,
    onSimulateOverdueForPreview,
    onUpdateCustomBroker,
    onDeleteCustomBroker,
  }: {
    spec: BrokerSpec;
    record: BrokerRecord;
    profile: UserProfile | null;
    auditLog: AuditEntry[];
    ledgerStatus: LedgerVerificationResult;
    onBack: () => void;
    onLaunchFlow: (mode: 'scan' | 'opt_out') => void;
    onConfirmRemoved: () => Promise<void>;
    onAttachBrokerReply: (payload: {
      fileName: string;
      mimeType: string;
      dataUrl: string;
      note: string;
    }) => Promise<void>;
    onAttachAfterSubmitProof: (evidence: {
      fileName: string;
      mimeType: string;
      dataUrl: string;
      origin: EvidenceOrigin;
    }) => Promise<void>;
    onSimulateOverdueForPreview: () => Promise<void>;
    onUpdateCustomBroker: (patch: {
      name: string;
      opt_out_url: string;
      jurisdiction: 'ccpa' | 'gdpr' | 'pdpa';
      recheck_days: number;
    }) => Promise<void>;
    onDeleteCustomBroker: (confirmationText: string) => Promise<void>;
  } = $props();

  // Custom brokers carry their stored jurisdiction; catalog specs keep the tabs'
  // CCPA default. The pick is keyed by broker id so a vault update (which rebuilds
  // the spec object) cannot silently reset a jurisdiction the user chose here.
  let jurisdictionPick = $state<{ id: string; value: Jurisdiction } | null>(null);
  const jurisdiction = $derived<Jurisdiction>(
    jurisdictionPick?.id === spec.id ? jurisdictionPick.value : (spec.jurisdiction ?? 'ccpa')
  );
  let copiedNotice = $state(false);
  let actionError = $state<string | null>(null);
  let actionSuccess = $state<string | null>(null);
  const now = Date.now();

  // --- Custom broker management (edit / delete) --------------------------------
  const isCustom = $derived(spec.spec_status === 'custom');
  let editName = $state('');
  let editUrl = $state('');
  let editJurisdiction = $state<'ccpa' | 'gdpr' | 'pdpa'>('ccpa');
  let editRecheck = $state(90);
  let manageBusy = $state(false);
  let manageError = $state<string | null>(null);
  let manageSuccess = $state<string | null>(null);
  let deleteConfirm = $state('');

  // Prefill the edit form whenever the viewed broker changes (the component
  // instance is reused across broker navigations).
  $effect(() => {
    if (!isCustom) return;
    editName = spec.name;
    editUrl = spec.opt_out_url;
    editJurisdiction = spec.jurisdiction ?? 'ccpa';
    editRecheck = spec.recheck_days;
    deleteConfirm = '';
    manageError = null;
    manageSuccess = null;
  });

  async function handleEditSubmit(e: Event) {
    e.preventDefault();
    if (manageBusy) return;
    manageError = null;
    manageSuccess = null;
    manageBusy = true;
    try {
      await onUpdateCustomBroker({
        name: editName,
        opt_out_url: editUrl,
        jurisdiction: editJurisdiction,
        recheck_days: Number(editRecheck),
      });
      manageSuccess = 'Custom broker updated.';
    } catch (err) {
      manageError = err instanceof Error ? err.message : String(err);
    } finally {
      manageBusy = false;
    }
  }

  async function handleDeleteClick() {
    if (deleteConfirm !== spec.name) return;
    manageError = null;
    manageSuccess = null;
    manageBusy = true;
    try {
      // App navigates back to the Dashboard on success.
      await onDeleteCustomBroker(deleteConfirm);
    } catch (err) {
      manageError = err instanceof Error ? err.message : String(err);
      manageBusy = false;
    }
  }

  function activeStepIndex(state: BrokerRecord['state']): number {
    switch (state) {
      case 'not_scanned':
        return 0;
      case 'not_found':
      case 'found':
      case 'reappeared':
        return 1;
      case 'submitted':
      case 'awaiting_email':
        return 2;
      case 'confirmed_removed':
        return 3;
    }
  }

  const optOutPreflight = $derived(
    runPreFlight({
      vaultUnlocked: true,
      profile,
      spec,
      record,
      mode: 'opt_out',
    })
  );
  // Opt-out is matrix-valid only from active exposure or an in-flight submission:
  // not_scanned/not_found have nothing to remove yet, confirmed_removed needs a
  // reappearance first.
  const canLaunchOptOut = $derived(
    record.state === 'found' ||
      record.state === 'reappeared' ||
      record.state === 'submitted' ||
      record.state === 'awaiting_email'
  );
  const requiredFields = $derived(collectRequiredFields(spec));
  const validConfirmationEvidence = $derived(validateConfirmationEvidence(record, record.evidence));
  const notice = $derived(generateLegalNotice({ jurisdiction, spec, record, profile }));
  const deadline = $derived(
    computeDeadlineStatus({ jurisdiction, submittedAt: record.submitted_at })
  );
  const escalationHref = $derived(
    deadline.state === 'violation' && deadline.deadlineAt
      ? buildEscalationMailto({ spec, jurisdiction, deadlineAt: deadline.deadlineAt })
      : null
  );
  const brokerAudits = $derived(
    auditLog.filter((e) => e.broker_id === spec.id).slice().reverse()
  );
  const due = $derived(isRecheckDue(record));
  const currentStep = $derived(activeStepIndex(record.state));
  const evidenceSplit = $derived(pairBeforeAfter(record.evidence));
  /** Preview-only control: never shown in the normal product UI. */
  const debugEnabled =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('debug') === '1';
  let lightbox = $state<{ src: string; alt: string } | null>(null);

  async function handleConfirmClick() {
    actionError = null;
    actionSuccess = null;
    try {
      await onConfirmRemoved();
      actionSuccess = 'Marked confirmed_removed backed by SHA-256 verification evidence.';
    } catch (err) {
      actionError = err instanceof Error ? err.message : 'Unable to confirm removal.';
    }
  }

  let replyText = $state('');
  let replyParsed = $state<ParsedReply | null>(null);
  let replySha = $state<string | null>(null);
  let replyError = $state<string | null>(null);
  let replyAttached = $state(false);

  /** A pasted reply is stored as base64 text, not an image. */
  function decodeTextEvidence(dataUrl: string): string {
    try {
      const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
      return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    } catch {
      return '';
    }
  }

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
      await onAttachBrokerReply({
        fileName: `broker-reply-${spec.id}.txt`,
        mimeType: 'text/plain',
        dataUrl: textToDataUrl(text),
        note: `Broker reply (${replyParsed.outcome}); sha256 ${replySha}`,
      });
      replyAttached = true;
    } catch (err) {
      replyError = err instanceof Error ? err.message : 'Could not attach the reply.';
    }
  }

  async function handleUploadAfterSubmit(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    actionError = null;
    actionSuccess = null;
    try {
      const read = await readFileAsDataUrl(file);
      await onAttachAfterSubmitProof(read);
      actionSuccess = 'Attached SHA-256 after-submit verification proof to local vault.';
    } catch (err) {
      actionError = err instanceof Error ? err.message : 'Failed to attach proof.';
    }
  }

  async function handleCaptureAfterSubmitReceipt() {
    actionError = null;
    actionSuccess = null;
    try {
      const receipt = renderLocalReceiptSnapshot({
        spec,
        kind: 'after_submit',
        headline: 'Confirmation Email / Deletion Verified',
        detail: `Post-submission confirmation recorded locally for ${spec.name}`,
      });
      await onAttachAfterSubmitProof(receipt);
      actionSuccess = 'Captured local after-submit verification receipt with SHA-256 digest.';
    } catch (err) {
      actionError = err instanceof Error ? err.message : 'Failed to capture receipt.';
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

  async function handleCopyNotice() {    try {
      await navigator.clipboard.writeText(`${notice.subject}\n\n${notice.body}`);
      copiedNotice = true;
      setTimeout(() => {
        copiedNotice = false;
      }, 2000);
    } catch {
      actionError = 'Clipboard unavailable in this browser context.';
    }
  }

  function handleDownloadDossier() {
    const pdfBytes = buildBrokerDossierPdf({
      spec,
      record,
      profile,
      auditEntries: auditLog,
      ledgerStatus,
      jurisdiction,
    });
    triggerBlobDownload(pdfBytes, `ghostledger-${spec.id}-dossier.pdf`, 'application/pdf');
  }
</script>

<div class="space-y-8">
  <div>
    <button
      type="button"
      onclick={onBack}
      class="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
    >
      <ArrowLeft class="w-3.5 h-3.5" aria-hidden="true" />
      <span>Back to Dashboard</span>
    </button>

    <div class="mt-3 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          {spec.name}
        </h1>
        <p class="mt-1 text-xs text-[var(--text-muted)]">
          {CATEGORY_LABELS[spec.category]} ·
          {specStatusLabel(spec.spec_status)} ·
          {spec.opt_out_url} · Recheck every {spec.recheck_days} days
        </p>
        <p class="mt-1.5 text-xs text-[var(--text-secondary)]">{spec.notes}</p>
      </div>
      <div class="flex flex-col items-end gap-2">
        <StatusIndicator state={record.state} recheckDue={due} />
        <CaseMarks marks={caseMarks(record)} />
      </div>
    </div>

    <div class="surface-card mt-5 rounded-lg p-4">
      <div class="grid grid-cols-4 gap-3">
        {#each STEP_LABELS as label, idx (label)}
          {@const reached = idx <= currentStep && record.state !== 'not_scanned'}
          {@const isCurrent = idx === currentStep}
          <div class="space-y-2">
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                class="h-full transition-all duration-300 {record.state === 'reappeared' && idx === 1
                  ? 'bg-[var(--danger-icon)]'
                  : reached || (idx === 0 && isCurrent)
                    ? 'bg-[var(--accent-primary)]'
                    : 'bg-transparent'}"
                style="width: {reached || (idx === 0 && isCurrent) ? '100%' : '0%'}"
              ></div>
            </div>
            <div
              class="text-xs font-medium {isCurrent
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-muted)]'}"
            >
              {idx + 1}. {label}
            </div>
          </div>
        {/each}
      </div>
    </div>
  </div>

  {#if actionError}
    <div
      in:fly={{ y: -4, duration: 140 }}
      role="alert"
      class="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
    >
      {actionError}
    </div>
  {/if}

  {#if actionSuccess}
    <div
      in:fly={{ y: -4, duration: 140 }}
      role="status"
      aria-live="polite"
      class="rounded-md border border-[var(--border-strong)] bg-[var(--success-bg)] px-4 py-3 text-sm text-[var(--success-text)]"
    >
      {actionSuccess}
    </div>
  {/if}

  <section class="grid gap-6 lg:grid-cols-2">
    <div class="surface-card rounded-lg p-5">
      <h2 class="text-base font-semibold text-[var(--text-primary)]">Pre-flight readiness</h2>
      <p class="mt-1 text-xs text-[var(--text-secondary)]">
        Required fields are checked locally before any assisted workflow starts.
      </p>

      <ul class="mt-4 space-y-2 text-sm">
        {#each requiredFields as field (field)}
          {@const present = optOutPreflight.present_fields.includes(field)}
          <li
            class="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2 last:border-b-0 last:pb-0"
          >
            <span class="font-mono-tabular text-xs text-[var(--text-primary)]">{field}</span>
            <span
              class="text-xs font-medium {present
                ? 'text-[var(--success-text)]'
                : 'text-[var(--danger-text)]'}"
            >
              {present ? 'Present in vault' : 'Missing'}
            </span>
          </li>
        {/each}
      </ul>

      <div class="mt-5 flex flex-wrap gap-2.5">
        <button
          type="button"
          onclick={() => onLaunchFlow('scan')}
          class="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
        >
          <RefreshCw class="w-3.5 h-3.5" aria-hidden="true" />
          <span>{record.state === 'not_scanned' ? 'Run Assisted Scan' : 'Run Recheck Scan'}</span>
        </button>

        {#if canLaunchOptOut}
          <button
            type="button"
            onclick={() => onLaunchFlow('opt_out')}
            class="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] active:scale-[0.97]"
          >
            <Play class="w-3.5 h-3.5" aria-hidden="true" />
            <span>Launch Assisted Opt-Out</span>
          </button>
        {/if}
      </div>
    </div>

    <div class="surface-card rounded-lg p-5">
      <h2 class="text-base font-semibold text-[var(--text-primary)]">Evidence-gated confirmation</h2>
      <p class="mt-1 text-xs text-[var(--text-secondary)]">
        GhostLedger will not mark a broker as removed until a removal proof with a valid SHA-256
        digest is stored locally.
      </p>

      <div class="mt-4 space-y-2 text-xs text-[var(--text-secondary)]">
        <div class="flex justify-between">
          <span>Submitted at</span>
          <span class="font-mono-tabular text-[var(--text-primary)]">
            {record.submitted_at
              ? `${formatDateLocal(record.submitted_at)} · ${formatRelative(now, record.submitted_at)}`
              : '—'}
          </span>
        </div>
        <div class="flex justify-between">
          <span>Recheck due</span>
          <span class="font-mono-tabular text-[var(--text-primary)]">
            {record.recheck_due
              ? `${formatDateLocal(record.recheck_due)} · ${formatDue(now, record.recheck_due)}`
              : '—'}
          </span>
        </div>
        <div class="flex justify-between">
          <span>Statutory response ({deadline.deadlineDays}d {jurisdiction.toUpperCase()})</span>
          <span
            class="font-mono-tabular font-medium {deadline.state === 'violation'
              ? 'text-[var(--danger-text)]'
              : deadline.state === 'due_soon'
                ? 'text-[var(--warning-text)]'
                : 'text-[var(--text-primary)]'}"
          >
            {#if deadline.state === 'not_submitted'}
              —
            {:else if deadline.state === 'violation'}
              {Math.abs(deadline.daysRemaining)}d overdue
            {:else}
              {deadline.daysRemaining}d remaining
            {/if}
          </span>
        </div>
        <div class="flex justify-between">
          <span>Confirmation proof</span>
          <span
            class="font-medium {validConfirmationEvidence
              ? 'text-[var(--success-text)]'
              : 'text-[var(--warning-text)]'}"
          >
            {validConfirmationEvidence ? 'Verified proof on disk' : 'Required before confirm'}
          </span>
        </div>
      </div>

      {#if deadline.state === 'violation' && escalationHref && deadline.deadlineAt}
        <div class="mt-3 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3">
          <div class="text-xs font-semibold text-[var(--danger-text)]">
            Statutory Violation — Escalation Ready
          </div>
          <p class="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            The {deadline.deadlineDays}-day {jurisdiction.toUpperCase()} window lapsed on
            {new Date(deadline.deadlineAt).toISOString().slice(0, 10)}. The email link carries no
            profile details; attach the downloaded dossier for identity.
          </p>
          <a
            href={escalationHref}
            class="mt-2 inline-flex min-h-[36px] items-center rounded-md border border-[var(--danger-border)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90"
          >
            Compose escalation email
          </a>
        </div>
      {/if}

      {#if record.state === 'submitted' || record.state === 'awaiting_email'}
        <div class="mt-5 space-y-3 border-t border-[var(--border-hairline)] pt-4">
          <div class="flex flex-wrap gap-2">
            <label
              class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <Upload class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Attach confirmation screenshot</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onchange={handleUploadAfterSubmit}
                class="sr-only"
              />
            </label>
            <button
              type="button"
              onclick={handleCaptureAfterSubmitReceipt}
              class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.97]"
            >
              <ShieldCheck class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Capture confirmation receipt</span>
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onclick={handleConfirmClick}
              class="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] active:scale-[0.97]"
            >
              <CheckCircle2 class="w-3.5 h-3.5" aria-hidden="true" />
              <span>Confirm Removed</span>
            </button>

            {#if !due && debugEnabled}
              <button
                type="button"
                onclick={onSimulateOverdueForPreview}
                class="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-4"
              >
                Mark recheck overdue
              </button>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  </section>

  <section class="surface-card rounded-lg p-5">
    <h2 class="text-base font-semibold text-[var(--text-primary)]">
      Evidence gallery ({record.evidence.length})
    </h2>
    <p class="mt-1 text-xs text-[var(--text-secondary)]">
      Before/after snapshots and verification receipts hashed with SHA-256 inside your local vault.
    </p>

    {#if record.evidence.length === 0}
      <p class="mt-4 text-sm text-[var(--text-muted)]">
        No evidence attached for {spec.name} yet. Run a scan or assisted opt-out to record
        timestamped proof.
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
                        (lightbox = {
                          src: sanitizeEvidenceDataUrl(side.item.data_url) as string,
                          alt: `${spec.name} ${side.label.toLowerCase()} evidence`,
                        })}
                      class="mt-1.5 block w-full cursor-zoom-in"
                    >
                      <img
                        src={sanitizeEvidenceDataUrl(side.item.data_url)}
                        alt="{spec.name} {side.label.toLowerCase()} evidence"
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
                onclick={() => (lightbox = { src: safeSrc, alt: `${spec.name} ${item.kind} evidence` })}
                class="block w-full cursor-zoom-in"
              >
                <img
                  src={safeSrc}
                  alt="{spec.name} {item.kind} evidence"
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
          onclick={handleCopyNotice}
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
          onclick={handleDownloadDossier}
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
          onclick={() => {
            jurisdictionPick = { id: spec.id, value: tab.id };
          }}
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

  <section class="surface-card mt-5 rounded-lg p-5">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="text-base font-semibold text-[var(--text-primary)]">Broker reply</h2>
      <span
        class="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]"
        >Experimental</span
      >
    </div>
    <p class="mt-1 text-xs text-[var(--text-muted)]">
      Paste or upload the broker's reply. It is hashed locally and can be attached as
      evidence; the classifier never changes the case state on its own.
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
            This reads like a removal statement. Confirming removal still requires the
            evidence gate above; a reply alone is not an independent verification.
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

  <section class="surface-card rounded-lg p-5">
    <h2 class="text-base font-semibold text-[var(--text-primary)]">
      Broker audit timeline ({brokerAudits.length})
    </h2>
    {#if brokerAudits.length === 0}
      <p class="mt-3 text-sm text-[var(--text-muted)]">No state transitions recorded yet.</p>
    {:else}
      <ul class="mt-3 divide-y divide-[var(--border-hairline)] text-xs">
        {#each brokerAudits as entry (entry.id)}
          <li class="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="font-mono-tabular text-[var(--text-muted)]">#{entry.seq}</span>
              <span class="mx-2 text-[var(--text-primary)] font-medium">{entry.summary}</span>
            </div>
            <div class="font-mono-tabular text-[var(--text-muted)]">
              {new Date(entry.timestamp).toISOString().slice(0, 19).replace('T', ' ')} ·
              {entry.entry_hash.slice(0, 12)}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if isCustom}
    <section class="surface-card rounded-lg p-5" data-testid="custom-broker-manage">
      <h2 class="text-base font-semibold text-[var(--text-primary)]">Manage custom broker</h2>
      <p class="mt-1 text-xs text-[var(--text-muted)]">
        Stored only inside your encrypted vault — edits and deletion never leave the local ledger.
      </p>

      {#if manageSuccess}
        <p class="mt-3 text-xs text-[var(--success-text)]" role="status">{manageSuccess}</p>
      {/if}
      {#if manageError}
        <p class="mt-3 text-xs text-[var(--error-text)]" role="alert">{manageError}</p>
      {/if}

      <form onsubmit={handleEditSubmit} class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label class="block text-xs text-[var(--text-secondary)]">
          Broker name
          <input
            bind:value={editName}
            required
            maxlength="80"
            data-testid="edit-broker-name"
            class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </label>
        <label class="block text-xs text-[var(--text-secondary)] sm:col-span-2">
          Opt-out URL (https only)
          <input
            bind:value={editUrl}
            required
            type="url"
            inputmode="url"
            data-testid="edit-broker-url"
            class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </label>
        <label class="block text-xs text-[var(--text-secondary)]">
          Jurisdiction
          <select
            bind:value={editJurisdiction}
            data-testid="edit-broker-jurisdiction"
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
            bind:value={editRecheck}
            required
            type="number"
            min="1"
            max="365"
            step="1"
            data-testid="edit-broker-recheck"
            class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </label>
        <div class="sm:col-span-2 lg:col-span-4">
          <button
            type="submit"
            disabled={manageBusy}
            data-testid="save-broker-edit"
            class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] active:scale-[0.97] disabled:opacity-50"
          >
            Save changes
          </button>
        </div>
      </form>

      <div class="mt-5 border-t border-[var(--border-hairline)] pt-4">
        <h3 class="text-sm font-semibold text-[var(--text-primary)]">Delete this broker</h3>
        <p class="mt-1 text-xs text-[var(--text-muted)]">
          Removes the broker definition, its state record and attached evidence. Type
          <span class="font-mono-tabular text-[var(--text-primary)]">{spec.name}</span> to confirm.
        </p>
        <div class="mt-3 flex flex-wrap items-center gap-2.5">
          <input
            bind:value={deleteConfirm}
            placeholder={spec.name}
            data-testid="delete-confirm-input"
            aria-label="Type the broker name to confirm deletion"
            class="min-h-[38px] w-full max-w-xs rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
          <button
            type="button"
            onclick={handleDeleteClick}
            disabled={deleteConfirm !== spec.name || manageBusy}
            data-testid="delete-custom-broker"
            class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--danger-border,var(--border-strong))] px-3.5 py-2 text-xs font-medium text-[var(--danger-text)] hover:bg-[var(--bg-subtle)] active:scale-[0.97] disabled:opacity-40"
          >
            Delete broker
          </button>
        </div>
      </div>
    </section>
  {/if}

{#if lightbox}
  <div
    use:focusTrap={{ onEscape: () => (lightbox = null) }}
    class="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4"
    role="dialog"
    aria-modal="true"
    aria-label="Evidence preview"
    tabindex="-1"
  >
    <button
      type="button"
      onclick={() => (lightbox = null)}
      class="absolute right-4 top-4 inline-flex min-h-[38px] items-center rounded-md border border-white/30 bg-black/50 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/70"
    >
      Close
    </button>
    <img
      src={lightbox.src}
      alt={lightbox.alt}
      referrerpolicy="no-referrer"
      class="max-h-[90vh] max-w-full rounded object-contain"
    />
  </div>
{/if}
</div>
