<script lang="ts">
  import { Command, LayoutGrid, Radar, ShieldCheck, User } from 'lucide-svelte';
  import { NAV_ITEMS, type ActiveRoute } from '../lib/routes';

  let {
    activeRoute,
    onNavigate,
    onOpenLauncher,
  }: {
    activeRoute: ActiveRoute;
    onNavigate: (route: ActiveRoute) => void;
    onOpenLauncher: () => void;
  } = $props();

  const ICONS = {
    exposure: Radar,
    dashboard: LayoutGrid,
    ledger: ShieldCheck,
    profile: User,
  };
</script>

<nav
  aria-label="Mobile bottom navigation"
  class="fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl md:hidden"
>
  {#each NAV_ITEMS as item (item.id)}
    {@const Icon = ICONS[item.id]}
    {@const isCurrent =
      activeRoute === item.id || (activeRoute === 'detail' && item.id === 'dashboard')}
    <button
      type="button"
      onclick={() => onNavigate(item.id)}
      aria-current={isCurrent ? 'page' : undefined}
      class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors {isCurrent
        ? 'text-[var(--accent-soft-text)]'
        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
    >
      <Icon class="h-4 w-4" aria-hidden="true" />
      <span>{item.label}</span>
    </button>
  {/each}

  <button
    type="button"
    onclick={onOpenLauncher}
    class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
  >
    <Command class="h-4 w-4" aria-hidden="true" />
    <span>Quick</span>
  </button>
</nav>
