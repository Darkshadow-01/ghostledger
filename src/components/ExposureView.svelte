<script lang="ts">
  import { fly } from 'svelte/transition';
  import {
    AlertTriangle,
    ArrowRight,
    CheckCircle2,
    ExternalLink,
    EyeOff,
    Lock,
    Search,
    ShieldAlert,
    Trash2,
  } from 'lucide-svelte';
  import type {
    BrokerCategory,
    BrokerRecord,
    ExposureVisibility,
    VaultExposureState,
  } from '../types/ghostledger';
  import { BROKER_SPECS, CATEGORY_LABELS } from '../lib/brokers';
  import { computeRiskScore, RISK_BANDS, RISK_FORMULA, RISK_HONESTY_NOTE } from '../lib/risk-score';
  import {
    HIBP_OPT_OUT_URL,
    applyPermanentSuppression,
    buildHibpAccountUrl,
    checkEmailSuppression,
    mergeBreachFindings,
    parseHibpFallbackInput,
    queryBreachesForVault,
  } from '../lib/exposure';

  const CATEGORY_ORDER: BrokerCategory[] = [
    'search_engine',
    'social_platform',
    'people_search',
    'reverse_phone',
    'public_records',
    'identity_social',
  ];

  let {
    accountEmail,
    exposure,
    records,
    onSaveExposure,
    onOpenCatalogCategory,
  }: {
    accountEmail: string;
    exposure: VaultExposureState;
    records: Record<string, BrokerRecord>;
    onSaveExposure: (
      next: VaultExposureState,
      action: 'exposure_updated' | 'exposure_suppressed',
      summary: string
    ) => Promise<void>;
    onOpenCatalogCategory: (category: BrokerCategory) => void;
  } = $props();

  let lookupEmail = $state('');
  let emailInitialized = $state(false);
  let checking = $state(false);
  let saving = $state(false);
  let lookupError = $state<string | null>(null);
  let statusNotice = $state<string | null>(null);
  let suppressedBannerSince = $state<number | null>(null);
  let unconfiguredFallbackUrl = $state<string | null>(null);
  let pasteInput = $state('');
  let pasteError = $state<string | null>(null);

  let selectedTier = $state<ExposureVisibility>('private');
  let confirmPermanentDelete = $state(false);

  $effect(() => {
    if (!emailInitialized && accountEmail) {
      lookupEmail = accountEmail;
      emailInitialized = true;
    }
  });

  $effect(() => {
    selectedTier = exposure.visibility;
  });

  const categoryCounts = $derived.by(() => {
    const counts: Record<BrokerCategory, number> = {
      people_search: 0,
      reverse_phone: 0,
      public_records: 0,
      identity_social: 0,
      social_platform: 0,
      search_engine: 0,
    };
    for (const spec of BROKER_SPECS) {
      counts[spec.category] += 1;
    }
    return counts;
  });

  function formatDateUtc(ts: number): string {
    return new Date(ts).toISOString().slice(0, 10);
  }

  async function handleCheckBreaches(e: SubmitEvent) {
    e.preventDefault();
    if (checking) return;
    const targetEmail = lookupEmail.trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes('@')) {
      lookupError = 'Enter a valid email address to check.';
      return;
    }

    lookupError = null;
    statusNotice = null;
    pasteError = null;
    suppressedBannerSince = null;
    checking = true;

    try {
      const result = await queryBreachesForVault({
        email: targetEmail,
        exposure,
      });

      if (result.kind === 'suppressed') {
        suppressedBannerSince = result.suppressed_since;
        unconfiguredFallbackUrl = null;
        statusNotice = `Suppression active since ${formatDateUtc(result.suppressed_since)} — breach records are never stored for this address.`;
        return;
      }

      if (result.kind === 'unconfigured') {
        unconfiguredFallbackUrl = result.freeUrl;
        statusNotice =
          'No HIBP_API_KEY configured on the server. Open the free HIBP lookup link below and paste your breach results back into your encrypted vault.';
        return;
      }

      unconfiguredFallbackUrl = null;
      const merged = mergeBreachFindings(exposure.findings, result.findings);
      const nextState: VaultExposureState = {
        ...exposure,
        findings: merged,
        visibility: 'private',
        last_checked_at: Date.now(),
      };
      await onSaveExposure(
        nextState,
        'exposure_updated',
        `Completed stateless HIBP breach check (${result.findings.length} finding${result.findings.length === 1 ? '' : 's'} returned)`
      );
      statusNotice =
        result.findings.length === 0
          ? 'No breaches returned by Have I Been Pwned (404 clean).'
          : `Saved ${result.findings.length} breach finding${result.findings.length === 1 ? '' : 's'} into your encrypted vault.`;
    } catch (err) {
      lookupError = err instanceof Error ? err.message : 'Unable to check breach exposure.';
    } finally {
      checking = false;
    }
  }

  async function handleImportPaste(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    pasteError = null;
    statusNotice = null;

    const targetEmail = lookupEmail.trim().toLowerCase() || accountEmail;
    const suppressionCheck = await checkEmailSuppression(exposure, targetEmail);
    if (suppressionCheck.suppressed) {
      suppressedBannerSince = suppressionCheck.suppressed_since;
      pasteError =
        'Permanent suppression is active for this address; breach records cannot be stored.';
      return;
    }

    const parsed = parseHibpFallbackInput(pasteInput);
    if (parsed.length === 0) {
      pasteError =
        'Paste HIBP JSON or at least one breach name/line (for example: "Adobe · 2013-10-04 · Email addresses, Passwords").';
      return;
    }

    saving = true;
    try {
      const merged = mergeBreachFindings(exposure.findings, parsed);
      const nextState: VaultExposureState = {
        ...exposure,
        findings: merged,
        visibility: 'private',
        last_checked_at: Date.now(),
      };
      await onSaveExposure(
        nextState,
        'exposure_updated',
        `Imported ${parsed.length} HIBP breach finding${parsed.length === 1 ? '' : 's'} into encrypted vault`
      );
      pasteInput = '';
      statusNotice = `Imported ${parsed.length} breach record${parsed.length === 1 ? '' : 's'} into your encrypted vault.`;
    } catch (err) {
      pasteError = err instanceof Error ? err.message : 'Unable to save parsed breach records.';
    } finally {
      saving = false;
    }
  }

  async function handleSelectVisibility(next: ExposureVisibility) {
    selectedTier = next;
    confirmPermanentDelete = next === 'suppressed';
    if (next === 'private' && exposure.visibility !== 'private') {
      saving = true;
      try {
        await onSaveExposure(
          {
            ...exposure,
            visibility: 'private',
          },
          'exposure_updated',
          'Set breach visibility mode to private vault retention'
        );
        statusNotice = 'Private vault visibility active.';
      } finally {
        saving = false;
      }
    }
  }

  async function handleConfirmPermanentSuppression() {
    const targetEmail = (lookupEmail.trim() || accountEmail).toLowerCase();
    if (!targetEmail || !targetEmail.includes('@')) {
      lookupError = 'Enter the email address to permanently suppress.';
      return;
    }
    saving = true;
    lookupError = null;
    try {
      const nextState = await applyPermanentSuppression(exposure, targetEmail);
      await onSaveExposure(
        nextState,
        'exposure_suppressed',
        'Deleted stored breach records and retained one-way SHA-256 suppression marker'
      );
      confirmPermanentDelete = false;
      suppressedBannerSince = nextState.suppression?.suppressed_since ?? Date.now();
      statusNotice =
        'Stored breach records deleted. Only a one-way SHA-256 address hash remains to block future breach imports.';
    } catch (err) {
      lookupError = err instanceof Error ? err.message : 'Unable to apply suppression.';
    } finally {
      saving = false;
    }
  }

  const effectiveFallbackUrl = $derived(
    unconfiguredFallbackUrl ??
      buildHibpAccountUrl((lookupEmail.trim() || accountEmail).toLowerCase())
  );

  // Same computeRiskScore() as DashboardView — the two surfaces cannot diverge.
  const risk = $derived(computeRiskScore({ records, findings: exposure.findings }));
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 class="text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
        Exposure Finder
      </h1>
      <p class="mt-1 text-sm text-[var(--text-secondary)]">
        Stateless Have I Been Pwned breach check · Two-tier visibility &amp; {BROKER_SPECS.length}-site
        removal catalog
      </p>
    </div>

    <div class="surface-card inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs text-[var(--text-secondary)]">
      <Lock class="w-3.5 h-3.5 text-[var(--success-text)]" aria-hidden="true" />
      <span class="font-mono-tabular">
        {exposure.visibility === 'suppressed' && exposure.suppression
          ? `Suppressed since ${formatDateUtc(exposure.suppression.suppressed_since)}`
          : `${exposure.findings.length} private vault finding${exposure.findings.length === 1 ? '' : 's'}`}
      </span>
    </div>
  </div>

  <!-- Unified Exposure Risk Score — same computeRiskScore() as DashboardView -->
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

  <!-- Category Cross-Links back into the ~100-site Catalog -->
  <section aria-label="Jump to catalog categories" class="surface-card rounded-lg p-4 space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-xs font-semibold text-[var(--text-primary)]">
        Where your information lives ({BROKER_SPECS.length} tracked sites)
      </h2>
      <span class="text-xs text-[var(--text-muted)]">
        Select a category to filter the removal catalog
      </span>
    </div>

    <div class="flex flex-wrap gap-2">
      {#each CATEGORY_ORDER as cat (cat)}
        <button
          type="button"
          onclick={() => onOpenCatalogCategory(cat)}
          class="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-accent)] hover:bg-[var(--bg-tint)] transition-colors whitespace-nowrap shrink-0 active:scale-[0.97]"
        >
          <span>{CATEGORY_LABELS[cat]}</span>
          <span class="font-mono-tabular text-[var(--text-muted)]">({categoryCounts[cat]})</span>
          <ArrowRight class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
        </button>
      {/each}
    </div>
  </section>

  <!-- Stateless Breach Lookup -->
  <section aria-label="Breach exposure lookup" class="surface-card rounded-lg p-5 space-y-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
          Breach Exposure Check
        </h2>
        <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
          Queries run statelessly through the server proxy without logging or persisting your email
          address on the server.
        </p>
      </div>
    </div>

    <form onsubmit={handleCheckBreaches} class="flex flex-col gap-3 sm:flex-row sm:items-end" novalidate>
      <div class="flex-1">
        <label for="exposure-email" class="block text-xs font-medium text-[var(--text-secondary)]">
          Email address to inspect
        </label>
        <div class="relative mt-1.5">
          <Search
            class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            id="exposure-email"
            type="email"
            bind:value={lookupEmail}
            placeholder="you@example.com"
            class="w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] pl-9 pr-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={checking}
        class="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 whitespace-nowrap shrink-0 active:scale-[0.97]"
      >
        <span>{checking ? 'Checking HIBP...' : 'Check Breach Exposure'}</span>
      </button>
    </form>

    {#if checking}
      <div class="space-y-2 pt-2" role="status" aria-label="Checking breach records">
        <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
        <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
      </div>
    {/if}

    {#if suppressedBannerSince !== null || (exposure.visibility === 'suppressed' && exposure.suppression)}
      {@const sinceTs = suppressedBannerSince ?? exposure.suppression?.suppressed_since ?? Date.now()}
      <div
        in:fly={{ y: 4, duration: 150 }}
        role="status"
        class="rounded-md border border-[var(--border-accent)] bg-[var(--bg-tint)] px-4 py-3 text-xs space-y-1"
      >
        <div class="flex items-center gap-2 font-medium text-[var(--text-primary)]">
          <EyeOff class="w-4 h-4 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
          <span class="font-mono-tabular">
            suppressed_since: {formatDateUtc(sinceTs)}
          </span>
        </div>
        <p class="text-[var(--text-secondary)]">
          Permanent deletion &amp; suppression is active for the hashed address ({exposure.suppression?.email_sha256.slice(
            0,
            12
          )}…). Future checks return the suppression timestamp and never record breach details.
        </p>
      </div>
    {/if}

    {#if lookupError}
      <div
        role="alert"
        class="flex items-start gap-2 rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger-text)]"
      >
        <ShieldAlert class="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{lookupError}</span>
      </div>
    {/if}

    {#if statusNotice}
      <div
        role="status"
        class="flex items-start gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]"
      >
        <CheckCircle2 class="w-4 h-4 text-[var(--success-text)] shrink-0 mt-0.5" aria-hidden="true" />
        <span>{statusNotice}</span>
      </div>
    {/if}

    <!-- Free Website Fallback & Paste-Back Box (always accessible when API key is absent or for manual import) -->
    {#if unconfiguredFallbackUrl !== null || exposure.findings.length === 0}
      <div class="surface-tint rounded-lg p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-xs font-semibold text-[var(--text-primary)]">
              Free Have I Been Pwned Web Lookup &amp; Paste-Back
            </h3>
            <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
              When no paid <code class="font-mono-tabular">HIBP_API_KEY</code> is configured, inspect
              your email on the free HIBP site and paste the breach names or HIBP JSON below.
            </p>
          </div>
          <a
            href={effectiveFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
          >
            <span>Open free HIBP lookup</span>
            <ExternalLink class="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>

        <form onsubmit={handleImportPaste} class="space-y-2.5">
          <label for="hibp-paste-back" class="block text-xs font-medium text-[var(--text-secondary)]">
            Paste breach names/lines or HIBP JSON export
          </label>
          <textarea
            id="hibp-paste-back"
            rows="4"
            bind:value={pasteInput}
            placeholder={'Adobe · 2013-10-04 · Email addresses, Passwords\nCanva (2019-05-24)\nor paste raw HIBP JSON array [...]'}
            class="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-tabular text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          ></textarea>

          {#if pasteError}
            <p role="alert" class="text-xs text-[var(--danger-text)]">{pasteError}</p>
          {/if}

          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-[11px] text-[var(--text-muted)]">
              Parsed records are encrypted client-side with AES-256-GCM before syncing.
            </span>
            <button
              type="submit"
              disabled={saving}
              class="inline-flex min-h-[38px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {saving ? 'Encrypting & saving...' : 'Import to encrypted vault'}
            </button>
          </div>
        </form>
      </div>
    {/if}
  </section>

  <!-- Vault Breach Findings List -->
  <section aria-label="Encrypted breach findings" class="surface-card rounded-lg overflow-hidden">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3.5">
      <div>
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">
          Stored Vault Findings ({exposure.findings.length})
        </h2>
        <p class="text-xs text-[var(--text-muted)]">
          Visible only while your vault is unlocked · AES-256-GCM encrypted at rest
        </p>
      </div>
    </div>

    {#if exposure.visibility === 'suppressed' && exposure.suppression}
      <div class="px-5 py-8 text-center text-xs text-[var(--text-secondary)]">
        Breach records were permanently deleted under Option 2. Suppression hash retained since{' '}
        <span class="font-mono-tabular text-[var(--text-primary)]">
          {formatDateUtc(exposure.suppression.suppressed_since)}
        </span>
        .
      </div>
    {:else if exposure.findings.length === 0}
      <div class="px-5 py-8 text-center text-sm text-[var(--text-muted)]">
        No breach findings stored yet. Run a check above or paste results from Have I Been Pwned.
      </div>
    {:else}
      <div class="divide-y divide-[var(--border-hairline)]">
        {#each exposure.findings as finding (finding.id)}
          <article class="px-5 py-4 space-y-1.5">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h3 class="text-sm font-semibold text-[var(--text-primary)]">
                {finding.title}
              </h3>
              <div class="flex items-center gap-2 text-xs text-[var(--text-muted)] font-mono-tabular">
                <span>{finding.breach_date || 'Date unknown'}</span>
                {#if finding.domain}
                  <span aria-hidden="true">·</span>
                  <span>{finding.domain}</span>
                {/if}
                <span aria-hidden="true">·</span>
                <span>{finding.source === 'hibp_api' ? 'HIBP API' : 'Imported'}</span>
              </div>
            </div>

            {#if finding.data_classes.length > 0}
              <p class="text-xs text-[var(--text-secondary)]">
                Compromised data: {finding.data_classes.join(' · ')}
              </p>
            {/if}

            {#if finding.description}
              <p class="text-xs leading-relaxed text-[var(--text-muted)]">
                {finding.description}
              </p>
            {/if}
          </article>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Two-Tier HIBP Visibility Model -->
  <section aria-label="HIBP two-tier visibility posture" class="surface-card rounded-lg p-5 space-y-4">
    <div>
      <h2 class="text-base font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
        Breach Visibility &amp; Opt-Out Posture
      </h2>
      <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
        HIBP's public search opt-out has no automated API and requires email verification directly on
        Have I Been Pwned. Choose how GhostLedger retains or purges your private vault copy:
      </p>
    </div>

    <div class="space-y-3" role="radiogroup" aria-label="Breach visibility options">
      <label
        class="flex items-start gap-3 rounded-lg border p-4 cursor-pointer transition-colors {selectedTier ===
        'private'
          ? 'border-[var(--border-accent)] bg-[var(--bg-tint)]'
          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'}"
      >
        <input
          type="radio"
          name="exposure-visibility-tier"
          value="private"
          checked={selectedTier === 'private'}
          onchange={() => void handleSelectVisibility('private')}
          class="mt-1 h-4 w-4 accent-[var(--accent-primary)]"
        />
        <div class="flex-1 space-y-2">
          <div class="text-sm font-medium text-[var(--text-primary)]">
            Hide from public search — records kept, you can still see yours privately
          </div>
          <p class="text-xs leading-relaxed text-[var(--text-secondary)]">
            Your breach findings stay encrypted inside your personal vault and are visible only when
            signed in. Complete HIBP's email-verified opt-out form to suppress public search results.
          </p>
          <a
            href={HIBP_OPT_OUT_URL}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <span>Open HIBP Email-Verified Opt-Out</span>
            <ExternalLink class="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
      </label>

      <label
        class="flex items-start gap-3 rounded-lg border p-4 cursor-pointer transition-colors {selectedTier ===
        'suppressed'
          ? 'border-[var(--danger-border)] bg-[var(--danger-bg)]'
          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'}"
      >
        <input
          type="radio"
          name="exposure-visibility-tier"
          value="suppressed"
          checked={selectedTier === 'suppressed'}
          onchange={() => void handleSelectVisibility('suppressed')}
          class="mt-1 h-4 w-4 accent-[var(--danger-icon)]"
        />
        <div class="flex-1 space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-medium text-[var(--text-primary)]">
              Hide + delete your breach records — address kept only to block future breaches
            </span>
            <span class="font-mono-tabular text-[11px] font-semibold text-[var(--danger-text)]">
              Permanent
            </span>
          </div>
          <p class="text-xs leading-relaxed text-[var(--text-secondary)]">
            Deletes all stored breach findings from your vault and retains only a one-way
            <code class="font-mono-tabular">sha256(email)</code> suppression marker. Subsequent
            checks for this address return <code class="font-mono-tabular">suppressed_since</code>{' '}
            and never record breach details.
          </p>

          {#if confirmPermanentDelete}
            <div class="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={saving}
                onclick={() => void handleConfirmPermanentSuppression()}
                class="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[var(--danger-icon)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                <Trash2 class="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {saving
                    ? 'Deleting records...'
                    : 'Permanently delete breach records & save hash'}
                </span>
              </button>
              <button
                type="button"
                onclick={() => {
                  confirmPermanentDelete = false;
                  selectedTier = exposure.visibility;
                }}
                class="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4"
              >
                Cancel
              </button>
            </div>
          {/if}
        </div>
      </label>
    </div>

    <div class="flex items-start gap-2 text-[11px] text-[var(--text-muted)]">
      <AlertTriangle class="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
      <span>
        Also remember to submit HIBP's email-verified web opt-out if you want your address excluded
        from Have I Been Pwned's public search index.
      </span>
    </div>
  </section>
</div>
