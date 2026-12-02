<script lang="ts">
  import { Lock, Moon, Search, Sun } from 'lucide-svelte';
  import type { ActiveRoute } from '../lib/routes';

  let {
    activeRoute,
    theme,
    onToggleTheme,
    onOpenLauncher,
    onNavigate,
    onLockVault,
  }: {
    activeRoute: ActiveRoute;
    theme: 'dark' | 'light';
    onToggleTheme: () => void;
    onOpenLauncher: () => void;
    onNavigate: (route: ActiveRoute) => void;
    onLockVault: () => void;
  } = $props();

  // The four user journeys, in the order a case moves through them.
  const navItems: Array<{ id: ActiveRoute; label: string }> = [
    { id: 'exposure', label: 'Exposure' },
    { id: 'dashboard', label: 'Cases' },
    { id: 'ledger', label: 'Proof' },
    { id: 'profile', label: 'Vault' },
  ];
</script>

<header
  class="sticky top-0 z-30 h-[52px] border-b border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl backdrop-saturate-150"
>
  <div class="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
    <button
      type="button"
      onclick={() => onNavigate('dashboard')}
      class="inline-flex min-h-[24px] items-center text-left text-sm font-semibold tracking-[-0.025em] text-[var(--text-primary)] whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
    >
      GhostLedger
    </button>

    <nav aria-label="Primary navigation" class="hidden md:flex h-full items-center gap-6">
      {#each navItems as item (item.id)}
        {@const isCurrent =
          activeRoute === item.id || (activeRoute === 'detail' && item.id === 'dashboard')}
        <button
          type="button"
          onclick={() => onNavigate(item.id)}
          aria-current={isCurrent ? 'page' : undefined}
          class="relative flex h-full items-center text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors {isCurrent
            ? 'text-[var(--accent-soft-text)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
        >
          <span>{item.label}</span>
          {#if isCurrent}
            <span
              class="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--accent-primary)]"
              aria-hidden="true"
            ></span>
          {/if}
        </button>
      {/each}
    </nav>

    <div class="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onclick={onOpenLauncher}
        aria-label="Open command launcher"
        class="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
      >
        <Search class="w-3.5 h-3.5" aria-hidden="true" />
        <kbd class="kbd-cap hidden sm:inline-flex">⌘K</kbd>
      </button>

      <button
        type="button"
        onclick={onToggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        class="inline-flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
      >
        {#if theme === 'dark'}
          <Sun class="w-3.5 h-3.5" aria-hidden="true" />
        {:else}
          <Moon class="w-3.5 h-3.5" aria-hidden="true" />
        {/if}
      </button>

      <button
        type="button"
        onclick={onLockVault}
        class="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 active:scale-[0.97]"
      >
        <Lock class="w-3 h-3" aria-hidden="true" />
        <span>Lock Vault</span>
      </button>
    </div>
  </div>
</header>
