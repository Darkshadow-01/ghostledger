<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    ArrowRight,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    ClipboardCheck,
    Clock,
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
  import { computeRiskScore } from '../lib/risk-score';
  import { buildSweepQueue } from '../lib/sweep-queue';
  import DashboardSummaryBand from './DashboardSummaryBand.svelte';
  import BrokerCatalogTable from './BrokerCatalogTable.svelte';
  import CustomBrokerForm from './CustomBrokerForm.svelte';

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

  $effect(() => {
    categoryFilter = selectedCategory;
    page = 1;
    batchSummary = null;
  });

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

    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onclick={() => onStartSweep(sweepQueue.slice(0, 5).map((s) => s.id))}
        disabled={sweepQueue.length === 0}
        class="inline-flex min-h-[38px] items-center rounded-md bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97]"
      >
        Start with Top 5 High-Risk Brokers
      </button>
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
  <DashboardSummaryBand {risk} {stats} />

  <div class="space-y-3">
    <details class="text-[11px] leading-relaxed text-[var(--text-muted)]">
      <summary class="cursor-pointer select-none hover:text-[var(--text-secondary)]">
        What counts as a data broker?
      </summary>
      <p class="mt-1.5">
        <span class="font-medium text-[var(--text-secondary)]">{FAMILY_LABELS.data_broker}:</span>
        People Search, Reverse Phone, Public Records — third-party removal targets.
        <span class="ml-2 font-medium text-[var(--text-secondary)]">{FAMILY_LABELS.guide}:</span>
        Identity &amp; Social, Social Platforms, Search Engines — self-service deletion links, not
        removal targets.
      </p>
    </details>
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
          <span>Check Readiness ({filteredSpecs.length})</span>
        </button>

        <button
          type="button"
          onclick={() => {
            customOpen = !customOpen;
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
      <CustomBrokerForm onSubmit={onAddCustomBroker} onClose={() => (customOpen = false)} />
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
          Readiness check across {batchSummary.total} filtered brokers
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

  <BrokerCatalogTable
    groups={groupedPageSpecs}
    {records}
    {now}
    {onOpenBroker}
    {onLaunchFlow}
  />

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
