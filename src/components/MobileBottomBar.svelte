<script lang="ts">
  import { Command, LayoutGrid, Radar, ShieldCheck, User } from 'lucide-svelte';
  import type { ActiveRoute } from '../lib/routes';

  let {
    activeRoute,
    onNavigate,
    onOpenLauncher,
  }: {
    activeRoute: ActiveRoute;
    onNavigate: (route: ActiveRoute) => void;
    onOpenLauncher: () => void;
  } = $props();
</script>

<nav
  aria-label="Mobile bottom navigation"
  class="fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl md:hidden"
>
  <button
    type="button"
    onclick={() => onNavigate('dashboard')}
    aria-current={activeRoute === 'dashboard' || activeRoute === 'detail' ? 'page' : undefined}
    class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors {activeRoute ===
      'dashboard' || activeRoute === 'detail'
      ? 'text-[var(--accent-soft-text)]'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <LayoutGrid class="h-4 w-4" aria-hidden="true" />
    <span>Brokers</span>
  </button>

  <button
    type="button"
    onclick={() => onNavigate('exposure')}
    aria-current={activeRoute === 'exposure' ? 'page' : undefined}
    class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors {activeRoute ===
    'exposure'
      ? 'text-[var(--accent-soft-text)]'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <Radar class="h-4 w-4" aria-hidden="true" />
    <span>Exposure</span>
  </button>

  <button
    type="button"
    onclick={() => onNavigate('ledger')}
    aria-current={activeRoute === 'ledger' ? 'page' : undefined}
    class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors {activeRoute ===
    'ledger'
      ? 'text-[var(--accent-soft-text)]'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <ShieldCheck class="h-4 w-4" aria-hidden="true" />
    <span>Ledger</span>
  </button>

  <button
    type="button"
    onclick={() => onNavigate('profile')}
    aria-current={activeRoute === 'profile' ? 'page' : undefined}
    class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors {activeRoute ===
    'profile'
      ? 'text-[var(--accent-soft-text)]'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <User class="h-4 w-4" aria-hidden="true" />
    <span>Vault</span>
  </button>

  <button
    type="button"
    onclick={onOpenLauncher}
    class="flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
  >
    <Command class="h-4 w-4" aria-hidden="true" />
    <span>Quick</span>
  </button>
</nav>
