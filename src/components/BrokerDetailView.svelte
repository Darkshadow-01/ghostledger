<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    ArrowLeft,
    CheckCircle2,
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
    readFileAsDataUrl,
    renderLocalReceiptSnapshot,
    triggerBlobDownload,
  } from '../lib/evidence-helper';
  import { isRecheckDue, validateConfirmationEvidence } from '../lib/state-machine';
  import { caseMarks } from '../lib/case-marks';
  import { formatDateLocal, formatDue, formatRelative } from '../lib/format-date';
  import { focusTrap } from '../lib/focus-trap';
  import StatusIndicator from './StatusIndicator.svelte';
  import CaseMarks from './CaseMarks.svelte';
  import EvidenceGallery from './EvidenceGallery.svelte';
  import LegalNoticePanel from './LegalNoticePanel.svelte';
  import ReplyAnalyser from './ReplyAnalyser.svelte';
  import CustomBrokerEditor from './CustomBrokerEditor.svelte';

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

  <EvidenceGallery
    evidence={record.evidence}
    specName={spec.name}
    {now}
    onPreview={(image) => (lightbox = image)}
  />

  <LegalNoticePanel
    {spec}
    {notice}
    {jurisdiction}
    {copiedNotice}
    onCopyNotice={handleCopyNotice}
    onDownloadDossier={handleDownloadDossier}
    onJurisdictionChange={(value) => (jurisdictionPick = { id: spec.id, value })}
  />

  <ReplyAnalyser specId={spec.id} onAttachReply={onAttachBrokerReply} />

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
    <CustomBrokerEditor spec={spec} onUpdate={onUpdateCustomBroker} onDelete={onDeleteCustomBroker} />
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
