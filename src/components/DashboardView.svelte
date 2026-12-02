<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    ArrowRight,
    BadgeCheck,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    ClipboardCheck,
    Clock,
    Command,
    Plus,
    Search,
    ShieldAlert,
  } from 'lucide-svelte';
  import type {
    BrokerCategory,
    BrokerRecord,
    BrokerSpec,
    BreachFinding,
    LedgerVerificationResult,
    UserProfile,
  } from '../types/ghostledger';
  import { CATEGORY_LABELS, FAMILY_LABELS, familyOf } from '../lib/brokers';
  import { runBatchPreFlight, type BatchPreflightSummary } from '../lib/preflight';
  import { isRecheckDue } from '../lib/state-machine';
  import { caseMarks } from '../lib/case-marks';
  import { computeRiskScore, RISK_BANDS, RISK_FORMULA, RISK_HONESTY_NOTE } from '../lib/risk-score';
  import { buildSweepQueue } from '../lib/sweep-queue';
  import StatusIndicator from './StatusIndicator.svelte';
  import CaseMarks from './CaseMarks.svelte';

  export type DashboardFilter = 'all' | 'due' | 'action' | 'inflight' | 'confirmed';
  export type CategoryFilter = 'all' | BrokerCategory;

  const PAGE_SIZE = 15;
  const CATEGORY_ORDER: BrokerCategory[] = [
    'people_search',
    'reverse_phone',
    'public_records',
    'identity_social',
    'social_platform',
    'search_engine',
  ];

  let {
    records,
    specs,
    profile,
    hasProfile,
    breachFindings,
    ledgerStatus,
    preflightBanner,
    selectedCategory = 'all',
    onCategoryChange,
    onDismissBanner,
    onOpenBroker,
    onLaunchFlow,
    onStartSweep,
    onGoToProfile,
    onGoToLedger,
    onOpenLauncher,
    onAddCustomBroker,
  }: {
    records: Record<string, BrokerRecord>;
    specs: BrokerSpec[];
    profile: UserProfile | null;
    hasProfile: boolean;
    breachFindings: BreachFinding[];
    ledgerStatus: LedgerVerificationResult;
    preflightBanner: string | null;
    selectedCategory?: CategoryFilter;
    onCategoryChange?: (category: CategoryFilter) => void;
    onDismissBanner: () => void;
    onOpenBroker: (brokerId: string) => void;
    onLaunchFlow: (brokerId: string, mode: 'scan' | 'opt_out') => void;
    onStartSweep: (brokerIds: string[]) => void;
    onGoToProfile: () => void;
    onGoToLedger: () => void;
    onOpenLauncher: () => void;
    onAddCustomBroker: (input: {
      name: string;
      opt_out_url: string;
      jurisdiction: 'ccpa' | 'gdpr' | 'pdpa';
      recheck_days: number;
    }) => Promise<void>;
  } = $props();

  let categoryFilter = $state<CategoryFilter>('all');
  let statusFilter = $state<DashboardFilter>('all');
  let query = $state('');
  let page = $state(1);
  let batchSummary = $state<BatchPreflightSummary | null>(null);
  // Pending-inspection specs are noise by default; every count below derives from the
  // same visible base list so the numbers can never disagree.
  let showPending = $state(false);
  // Add-a-broker form: hidden until asked for, validated by the vault layer.
  let customOpen = $state(false);
  let customName = $state('');
  let customUrl = $state('');
  let customJurisdiction = $state<'ccpa' | 'gdpr' | 'pdpa'>('ccpa');
  let customRecheck = $state(90);
  let customError = $state<string | null>(null);
  let customBusy = $state(false);

  async function handleAddCustomBroker() {
    if (customBusy) return;
    customError = null;
    customBusy = true;
    try {
      await onAddCustomBroker({
        name: customName,
        opt_out_url: customUrl,
        jurisdiction: customJurisdiction,
        recheck_days: Number(customRecheck),
      });
      customName = '';
      customUrl = '';
      customRecheck = 90;
      customOpen = false;
    } catch (err) {
      customError = err instanceof Error ? err.message : String(err);
    } finally {
      customBusy = false;
    }
  }

  $effect(() => {
    categoryFilter = selectedCategory;
    page = 1;
    batchSummary = null;
  });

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

  const now = $derived.by(() => {
    void records;
    return Date.now();
  });

  // Single visible base list: verified + the user's own brokers by default, with
  // pending-inspection and retired noise hidden. `unverifiedTotal` counts
  // pending ∪ retired — a 'custom' spec is never "unverified", so it must not
  // inflate the toggle.
  const unverifiedTotal = $derived(
    specs.filter(
      (s) => s.spec_status === 'pending_inspection' || s.spec_status === 'retired'
    ).length
  );
  const visibleSpecs = $derived(
    showPending
      ? specs
      : specs.filter(
          (s) => s.spec_status === 'verified' || s.spec_status === 'custom'
        )
  );

  const risk = $derived(computeRiskScore({ records, findings: breachFindings, now }));

  const stats = $derived.by(() => {
    const all = visibleSpecs.map((spec) => records[spec.id]).filter(Boolean);
    const due = all.filter((r) => isRecheckDue(r, now)).length;
    const action = all.filter(
      (r) => r.state === 'not_scanned' || r.state === 'found' || r.state === 'reappeared'
    ).length;
    const inflight = all.filter(
      (r) => r.state === 'submitted' || r.state === 'awaiting_email'
    ).length;
    const confirmed = all.filter((r) => r.state === 'confirmed_removed').length;
    const notFound = all.filter((r) => r.state === 'not_found').length;
    const verifiedCount = visibleSpecs.filter((s) => s.spec_status === 'verified').length;
    const customCount = visibleSpecs.filter((s) => s.spec_status === 'custom').length;
    return {
      total: visibleSpecs.length,
      due,
      action,
      inflight,
      confirmed,
      notFound,
      verifiedCount,
      customCount,
      // What the toggle would reveal: these specs exist whether or not they are shown.
      unverifiedCount: unverifiedTotal,
    };
  });

  const categoryCounts = $derived.by(() => {
    const counts: Record<CategoryFilter, number> = {
      all: visibleSpecs.length,
      people_search: 0,
      reverse_phone: 0,
      public_records: 0,
      identity_social: 0,
      social_platform: 0,
      search_engine: 0,
    };
    for (const spec of visibleSpecs) {
      counts[spec.category] += 1;
    }
    return counts;
  });

  const familyCounts = $derived.by(() => {
    let data_broker = 0;
    let guide = 0;
    for (const spec of visibleSpecs) {
      if (familyOf(spec.category) === 'data_broker') data_broker += 1;
      else guide += 1;
    }
    return { data_broker, guide };
  });

  const filteredSpecs = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return visibleSpecs.filter((spec) => {
      const rec = records[spec.id];
      if (!rec) return false;
      if (categoryFilter !== 'all' && spec.category !== categoryFilter) {
        return false;
      }
      if (
        q &&
        !spec.name.toLowerCase().includes(q) &&
        !spec.id.includes(q) &&
        !spec.url_base.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter === 'due') return isRecheckDue(rec, now);
      if (statusFilter === 'action') {
        return rec.state === 'not_scanned' || rec.state === 'found' || rec.state === 'reappeared';
      }
      if (statusFilter === 'inflight') {
        return rec.state === 'submitted' || rec.state === 'awaiting_email';
      }
      if (statusFilter === 'confirmed') return rec.state === 'confirmed_removed';
      return true;
    });
  });

  const totalPages = $derived(Math.max(1, Math.ceil(filteredSpecs.length / PAGE_SIZE)));
  const safePage = $derived(Math.min(page, totalPages));
  const pageStart = $derived((safePage - 1) * PAGE_SIZE);
  const paginatedSpecs = $derived(filteredSpecs.slice(pageStart, pageStart + PAGE_SIZE));

  // D4-priority queue over the specs currently in view; blocked brokers are filtered
  // inside buildSweepQueue, so N here equals the preflight-ready count.
  const sweepQueue = $derived(
    buildSweepQueue({ specs: filteredSpecs, records, profile, mode: 'scan' })
  );

  const groupedPageSpecs = $derived.by(() => {
    const groups: Array<{ category: BrokerCategory; label: string; specs: BrokerSpec[] }> = [];
    for (const cat of CATEGORY_ORDER) {
      const matching = paginatedSpecs.filter((s) => s.category === cat);
      if (matching.length > 0) {
        groups.push({ category: cat, label: CATEGORY_LABELS[cat], specs: matching });
      }
    }
    return groups;
  });

  const categoryTabs = $derived<Array<{ id: CategoryFilter; label: string; count: number }>>([
    { id: 'all', label: 'All categories', count: categoryCounts.all },
    { id: 'people_search', label: 'People Search', count: categoryCounts.people_search },
    { id: 'reverse_phone', label: 'Reverse Phone', count: categoryCounts.reverse_phone },
    { id: 'public_records', label: 'Public Records', count: categoryCounts.public_records },
    { id: 'identity_social', label: 'Identity & Social', count: categoryCounts.identity_social },
    { id: 'social_platform', label: 'Social Platforms', count: categoryCounts.social_platform },
    { id: 'search_engine', label: 'Search Engines', count: categoryCounts.search_engine },
  ]);

  const statusTabs = $derived<Array<{ id: DashboardFilter; label: string; count: number }>>([
    { id: 'all', label: 'All statuses', count: stats.total },
    { id: 'due', label: 'Due for recheck', count: stats.due },
    { id: 'action', label: 'Action needed', count: stats.action },
    { id: 'inflight', label: 'In flight', count: stats.inflight },
    { id: 'confirmed', label: 'Confirmed', count: stats.confirmed },
  ]);

  function setCategory(id: CategoryFilter) {
    categoryFilter = id;
    onCategoryChange?.(id);
    page = 1;
    batchSummary = null;
  }

  function setStatus(id: DashboardFilter) {
    statusFilter = id;
    page = 1;
    batchSummary = null;
  }

  function handleQueryInput() {
    page = 1;
    batchSummary = null;
  }

  function handleRunBatchPreflight() {
    batchSummary = runBatchPreFlight({
      specs: filteredSpecs,
      records,
      profile,
      mode: 'scan',
    });
  }

  function pct(n: number): string {
    return `${(n / Math.max(stats.total, 1)) * 100}%`;
  }
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 class="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
        Broker Compliance Dashboard
      </h1>
      <p class="mt-1 text-sm text-[var(--text-secondary)]">
        {#if showPending}
          {familyCounts.data_broker} data brokers (third-party removal targets) · {familyCounts.guide}
          search &amp; social guides (self-service deletion links) · identity stored only in your
          encrypted vault (zero server-side PII)
        {:else}
          {familyCounts.data_broker} data brokers · {familyCounts.guide} search &amp; social guides ·
          identity stored only in your encrypted vault (zero server-side PII)
        {/if}
      </p>
    </div>

    <button
      type="button"
      onclick={onGoToLedger}
      aria-live="polite"
      class="surface-card inline-flex min-h-[38px] items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-subtle)] transition-colors active:scale-[0.97]"
    >
      {#if ledgerStatus.valid}
        <CheckCircle2 class="w-3.5 h-3.5 text-[var(--success-text)]" aria-hidden="true" />
      {:else}
        <ShieldAlert class="w-3.5 h-3.5 text-[var(--danger-icon)]" aria-hidden="true" />
      {/if}
      <span class="tabular-nums {ledgerStatus.valid ? 'text-[var(--success-text)]' : 'text-[var(--danger-text)]'}">
        {ledgerStatus.valid
          ? `Ledger verified (${ledgerStatus.count})`
          : `Ledger integrity issue (${ledgerStatus.count})`}
      </span>
    </button>
  </div>

  {#if !hasProfile}
    <div
      in:fly={{ y: 6, duration: 160 }}
      role="region"
      aria-label="Profile setup reminder"
      class="surface-tint flex flex-wrap items-center justify-between gap-4 rounded-lg px-5 py-4"
    >
      <div>
        <p class="text-sm font-medium text-[var(--text-primary)]">
          Save your local data profile to unlock broker scans and batch pre-flight checks
        </p>
        <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
          Your name, city/state, and opt-out email stay encrypted in this browser only.
        </p>
      </div>
      <button
        type="button"
        onclick={onGoToProfile}
        class="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] whitespace-nowrap shrink-0 active:scale-[0.97]"
      >
        <span>Configure profile</span>
        <ArrowRight class="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  {/if}

  {#if preflightBanner}
    <div
      in:fly={{ y: -4, duration: 140 }}
      role="alert"
      class="flex items-start justify-between gap-4 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger-text)]"
    >
      <span>{preflightBanner}</span>
      <button
        type="button"
        onclick={onDismissBanner}
        class="text-xs font-medium underline underline-offset-4 shrink-0"
      >
        Dismiss
      </button>
    </div>
  {/if}

  <section aria-label="Exposure telemetry" class="space-y-3">
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {#each [
        { label: 'Tracked brokers', value: stats.total, tone: 'text-[var(--text-primary)]' },
        { label: 'Action needed', value: stats.action, tone: 'text-[var(--text-primary)]' },
        { label: 'Due for recheck', value: stats.due, tone: 'text-[var(--warning-text)]' },
        {
          label: 'Confirmed removed',
          value: stats.confirmed,
          tone: 'text-[var(--success-text)]',
        },
      ] as kpi, idx (kpi.label)}
        <div
          in:fly={{ y: 6, duration: 160, delay: idx * 25 }}
          class="rounded-lg p-4 {idx === 0 ? 'surface-tint' : 'surface-card'}"
        >
          <div class="text-xs text-[var(--text-muted)]">{kpi.label}</div>
          <div class="mt-1.5 font-mono-tabular text-2xl font-semibold {kpi.tone}">
            {kpi.value}
          </div>
        </div>
      {/each}
    </div>

    <div class="surface-tint rounded-lg px-4 py-3">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
        <span>Exposure distribution across {stats.total} brokers</span>
        <span class="font-mono-tabular">
          {stats.confirmed} confirmed · {stats.inflight} in flight · {stats.notFound} clean · {stats.action}
          pending
        </span>
      </div>
      <div
        class="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]"
        aria-label="Proportional broker exposure breakdown"
      >
        <div
          class="h-full bg-[var(--success-text)] transition-all duration-300"
          style="width: {pct(stats.confirmed)}"
        ></div>
        <div
          class="h-full bg-[var(--info-text)] transition-all duration-300"
          style="width: {pct(stats.inflight)}"
        ></div>
        <div
          class="h-full bg-[var(--text-secondary)]/45 transition-all duration-300"
          style="width: {pct(stats.notFound)}"
        ></div>
        <div
          class="h-full bg-[var(--warning-text)]/70 transition-all duration-300"
          style="width: {pct(stats.action)}"
        ></div>
      </div>
    </div>
  </section>

  <!-- Unified Exposure Risk Score — same computeRiskScore() as ExposureView -->
  <section aria-label="Exposure risk score" class="surface-card rounded-lg p-4">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <div class="flex items-baseline gap-2.5">
          <span class="font-mono-tabular text-3xl font-semibold text-[var(--text-primary)]">
            {risk.score}
          </span>
          <span
            class="rounded-full border border-[var(--border-strong)] bg-[var(--bg-tint)] px-2.5 py-0.5 text-xs font-medium {risk.band === 'Clear' || risk.band === 'Low'
              ? 'text-[var(--success-text)]'
              : risk.band === 'Elevated'
                ? 'text-[var(--warning-text)]'
                : 'text-[var(--danger-text)]'}"
          >
            {risk.band}
          </span>
        </div>
        <div class="mt-1 text-xs text-[var(--text-muted)]">Unified Exposure Risk Score</div>
        <p class="mt-2 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
          {RISK_FORMULA} · A={risk.activeListings} O={risk.overdueRechecks} B={risk.breachFindings}
        </p>
        <p class="mt-1 font-mono-tabular text-[11px] text-[var(--text-muted)]">
          bands: {RISK_BANDS.map((b) => `${b.min === 0 && b.max === 0 ? '0' : `${b.min}-${b.max}`} ${b.label}`).join(' · ')}
        </p>
      </div>
      <p class="max-w-md text-[11px] leading-relaxed text-[var(--text-muted)]">
        {RISK_HONESTY_NOTE}
      </p>
    </div>
  </section>

  <div class="space-y-3">
    <p class="text-[11px] leading-relaxed text-[var(--text-muted)]">
      <span class="font-medium text-[var(--text-secondary)]">{FAMILY_LABELS.data_broker}:</span>
      People Search, Reverse Phone, Public Records — third-party removal targets.
      <span class="ml-2 font-medium text-[var(--text-secondary)]">{FAMILY_LABELS.guide}:</span>
      Identity &amp; Social, Social Platforms, Search Engines — self-service deletion links, not
      removal targets.
    </p>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div
        role="tablist"
        aria-label="Filter brokers by category"
        class="surface-card flex flex-wrap items-center gap-1 rounded-lg p-1"
      >
        {#each categoryTabs as tab (tab.id)}
          {@const active = categoryFilter === tab.id}
          <button
            role="tab"
            type="button"
            aria-selected={active}
            onclick={() => setCategory(tab.id)}
            class="min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums {active
              ? 'border border-[var(--border-accent)] bg-[var(--bg-tint-strong)] text-[var(--accent-soft-text)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
          >
            {tab.label} ({tab.count})
          </button>
        {/each}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onclick={() => {
            showPending = !showPending;
            page = 1;
            batchSummary = null;
          }}
          aria-pressed={showPending}
          class="surface-card inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium {showPending
            ? 'text-[var(--accent-soft-text)]'
            : 'text-[var(--text-secondary)]'} hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 active:scale-[0.97]"
        >
          <Clock class="w-3.5 h-3.5 text-[var(--warning-text)]" aria-hidden="true" />
          <span>
            {showPending ? 'Hide' : 'Show'} unverified &amp; retired ({stats.unverifiedCount})
          </span>
        </button>

        <button
          type="button"
          onclick={handleRunBatchPreflight}
          class="surface-card inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 active:scale-[0.97]"
        >
          <ClipboardCheck class="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
          <span>Batch Pre-Flight ({filteredSpecs.length})</span>
        </button>

        <button
          type="button"
          onclick={onOpenLauncher}
          aria-label="Open quick command launcher"
          class="surface-card hidden sm:inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 active:scale-[0.97]"
        >
          <Command class="w-3.5 h-3.5" aria-hidden="true" />
          <kbd class="font-mono-tabular text-[11px]">⌘K</kbd>
        </button>

        <button
          type="button"
          onclick={() => {
            customOpen = !customOpen;
            customError = null;
          }}
          aria-expanded={customOpen}
          class="surface-card inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 active:scale-[0.97]"
        >
          <Plus class="w-3.5 h-3.5 text-[var(--accent-blue)]" aria-hidden="true" />
          <span>Add custom broker</span>
        </button>
      </div>
    </div>

    {#if customOpen}
      <form
        class="surface-card rounded-lg p-4"
        onsubmit={(e) => {
          e.preventDefault();
          void handleAddCustomBroker();
        }}
      >
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">Add a custom broker</h2>
        <p class="mt-1 text-xs text-[var(--text-muted)]">
          Stored only inside your encrypted vault — never sent to the server, never shared with the
          extension. Opt-outs stay manual, with SHA-256 evidence.
        </p>
        <div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label class="block text-xs text-[var(--text-secondary)]">
            Broker name
            <input
              bind:value={customName}
              required
              maxlength="80"
              placeholder="Acme Removal"
              class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
          </label>
          <label class="block text-xs text-[var(--text-secondary)] sm:col-span-2">
            Opt-out URL (https only)
            <input
              bind:value={customUrl}
              required
              type="url"
              inputmode="url"
              placeholder="https://example.com/opt-out"
              class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
          </label>
          <label class="block text-xs text-[var(--text-secondary)]">
            Jurisdiction
            <select
              bind:value={customJurisdiction}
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
              bind:value={customRecheck}
              required
              type="number"
              min="1"
              max="365"
              step="1"
              class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
          </label>
        </div>
        {#if customError}
          <p class="mt-3 text-xs text-[var(--error-text)]" role="alert">{customError}</p>
        {/if}
        <div class="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={customBusy}
            class="inline-flex min-h-[36px] items-center rounded-md bg-[var(--accent-blue)] px-4 py-2 text-xs font-medium text-white transition-opacity disabled:opacity-50"
          >
            {customBusy ? 'Adding…' : 'Add broker'}
          </button>
          <button
            type="button"
            onclick={() => {
              customOpen = false;
              customError = null;
            }}
            class="inline-flex min-h-[36px] items-center rounded-md border border-[var(--border)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Cancel
          </button>
        </div>
      </form>
    {/if}

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div
        role="tablist"
        aria-label="Filter brokers by status"
        class="surface-card flex flex-wrap items-center gap-1 rounded-lg p-1"
      >
        {#each statusTabs as tab (tab.id)}
          {@const active = statusFilter === tab.id}
          <button
            role="tab"
            type="button"
            aria-selected={active}
            onclick={() => setStatus(tab.id)}
            class="min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums {active
              ? 'border border-[var(--border-accent)] bg-[var(--bg-tint-strong)] text-[var(--accent-soft-text)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
          >
            {tab.label} ({tab.count})
          </button>
        {/each}
      </div>

      <div class="relative w-full sm:w-64">
        <Search
          class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <input
          type="search"
          aria-label="Search brokers by name or domain"
          bind:value={query}
          oninput={handleQueryInput}
          placeholder="Search name or domain..."
          class="w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] pl-8 pr-3 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
        />
      </div>
    </div>
  </div>

  {#if batchSummary}
    <section
      in:fly={{ y: -6, duration: 160 }}
      aria-label="Batch pre-flight summary"
      class="surface-tint rounded-lg p-4 space-y-2.5"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="text-sm font-medium text-[var(--text-primary)]">
          Batch Pre-Flight Result across {batchSummary.total} filtered brokers
        </div>
        <button
          type="button"
          onclick={() => {
            batchSummary = null;
          }}
          class="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-4"
        >
          Dismiss
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-4 text-xs">
        <span class="font-mono-tabular text-[var(--success-text)]">
          {batchSummary.readyCount} ready to run
        </span>
        <span
          class="font-mono-tabular {batchSummary.blockedCount > 0
            ? 'text-[var(--warning-text)]'
            : 'text-[var(--text-muted)]'}"
        >
          {batchSummary.blockedCount} missing required profile fields
        </span>
        <button
          type="button"
          onclick={() => onStartSweep(sweepQueue.map((s) => s.id))}
          disabled={sweepQueue.length === 0}
          class="inline-flex min-h-[36px] items-center rounded-md bg-[var(--accent-primary)] px-3 py-1.5 font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97]"
        >
          Start guided sweep ({sweepQueue.length})
        </button>
      </div>

      {#if batchSummary.missingFields.length > 0}
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5 text-xs">
          <span class="text-[var(--text-secondary)]">
            Missing fields:
            <span class="font-mono-tabular text-[var(--text-primary)]">
              {batchSummary.missingFields.join(', ')}
            </span>
          </span>
          <button
            type="button"
            onclick={onGoToProfile}
            class="font-medium text-[var(--accent-blue)] hover:underline underline-offset-4"
          >
            Complete fields in Profile &amp; Vault
          </button>
        </div>
      {/if}
    </section>
  {/if}

  <div class="hidden md:block space-y-5">
    {#if groupedPageSpecs.length === 0}
      <div class="surface-card rounded-lg px-4 py-10 text-center text-sm text-[var(--text-muted)]">
        No brokers match the active filters.
      </div>
    {:else}
      {#each groupedPageSpecs as group (group.category)}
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
                      <span
                        >{spec.spec_status === 'retired'
                          ? 'Retired'
                          : isVerified
                            ? 'Verified'
                            : 'Pending Inspection'}</span
                      >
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
    {#if groupedPageSpecs.length === 0}
      <div class="surface-card rounded-lg px-4 py-10 text-center text-sm text-[var(--text-muted)]">
        No brokers match the active filters.
      </div>
    {:else}
      {#each groupedPageSpecs as group (group.category)}
        <section class="space-y-2.5">
          <h2 class="text-xs font-semibold text-[var(--text-muted)]">{group.label}</h2>
          {#each group.specs as spec (spec.id)}
            {@const rec = records[spec.id]}
            {@const due = isRecheckDue(rec, now)}
            {@const canOptOut = rec.state === 'found' || rec.state === 'reappeared'}
            {@const isVerified = spec.spec_status === 'verified'}
            <article class="surface-card rounded-xl p-4 min-h-[56px]">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <h3 class="text-base font-medium text-[var(--text-primary)]">
                    {spec.name}
                  </h3>
                  <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                    {spec.spec_status === 'retired'
                      ? 'Retired'
                      : isVerified
                        ? 'Verified'
                        : 'Pending Inspection'} · {flowLabel(spec)} ·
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

  {#if filteredSpecs.length > 0}
    <div class="surface-card flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-xs">
      <div class="font-mono-tabular text-[var(--text-secondary)]">
        Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filteredSpecs.length)} of
        {filteredSpecs.length} brokers · Page {safePage} of {totalPages}
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          disabled={safePage <= 1}
          onclick={() => {
            page = Math.max(1, page - 1);
          }}
          class="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft class="w-3.5 h-3.5" aria-hidden="true" />
          <span>Previous</span>
        </button>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onclick={() => {
            page = Math.min(totalPages, page + 1);
          }}
          class="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>Next</span>
          <ChevronRight class="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  {/if}
</div>
