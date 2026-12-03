<script lang="ts">
  import {
    RISK_BANDS,
    RISK_FORMULA,
    RISK_HONESTY_NOTE,
    type RiskScoreBreakdown,
  } from '../lib/risk-score';

  let {
    risk,
    stats,
  }: {
    risk: RiskScoreBreakdown;
    stats: {
      total: number;
      action: number;
      due: number;
      confirmed: number;
      inflight: number;
      notFound: number;
    };
  } = $props();

  function pct(n: number): string {
    return `${(n / Math.max(stats.total, 1)) * 100}%`;
  }
</script>

<!-- One band: score, the four KPIs, and the breakdown. Same computeRiskScore() as ExposureView. -->
<section aria-label="Exposure risk score" class="surface-card rounded-lg p-4">
  <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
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
      <div class="mt-1 text-xs text-[var(--text-muted)]">Exposure Risk Score</div>
    </div>

    <div class="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
      {#each [
        { label: 'Tracked', value: stats.total, tone: 'text-[var(--text-primary)]' },
        { label: 'Action needed', value: stats.action, tone: 'text-[var(--text-primary)]' },
        { label: 'Due for recheck', value: stats.due, tone: 'text-[var(--warning-text)]' },
        { label: 'Confirmed removed', value: stats.confirmed, tone: 'text-[var(--success-text)]' },
      ] as kpi (kpi.label)}
        <div>
          <div class="text-[11px] text-[var(--text-muted)]">{kpi.label}</div>
          <div class="font-mono-tabular text-xl font-semibold {kpi.tone}">{kpi.value}</div>
        </div>
      {/each}
    </div>
  </div>

  <div class="mt-3">
    <div class="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
      <span>Distribution across {stats.total} tracked brokers</span>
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

  <details class="mt-2.5 text-[11px] text-[var(--text-muted)]">
    <summary class="cursor-pointer select-none hover:text-[var(--text-secondary)]">
      Technical details
    </summary>
    <p class="mt-1.5 font-mono-tabular text-[var(--text-secondary)]">
      {RISK_FORMULA} · A={risk.activeListings} O={risk.overdueRechecks} B={risk.breachFindings}
    </p>
    <p class="mt-1 font-mono-tabular">
      bands: {RISK_BANDS.map((b) => `${b.min === 0 && b.max === 0 ? '0' : `${b.min}-${b.max}`} ${b.label}`).join(' · ')}
    </p>
    <p class="mt-1 max-w-prose leading-relaxed">{RISK_HONESTY_NOTE}</p>
  </details>
</section>
