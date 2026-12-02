<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import {
    ArrowRight,
    Download,
    Lock,
    Moon,
    Play,
    RefreshCw,
    Search,
    ShieldCheck,
    Sun,
  } from 'lucide-svelte';
  import type { BrokerRecord, BrokerSpec } from '../types/ghostledger';
  import { CATEGORY_LABELS } from '../lib/brokers';
  import { formatStateLabel } from '../lib/state-machine';
  import type { ActiveRoute } from '../lib/routes';
  import { focusTrap } from '../lib/focus-trap';

  interface CommandItem {
    id: string;
    section: 'Actions' | 'Brokers';
    label: string;
    meta: string;
    keywords: string;
    shortcut?: string;
    icon: 'nav' | 'scan' | 'optout' | 'theme' | 'lock' | 'export' | 'verify';
    run: () => void;
  }

  let {
    open,
    onClose,
    records,
    specs,
    theme,
    onNavigate,
    onOpenBroker,
    onLaunchFlow,
    onToggleTheme,
    onExportZip,
    onReverifyLedger,
    onLockVault,
  }: {
    open: boolean;
    onClose: () => void;
    records: Record<string, BrokerRecord>;
    /** Effective specs (catalog + the user's custom brokers), owned by App. */
    specs: BrokerSpec[];
    theme: 'dark' | 'light';
    onNavigate: (route: ActiveRoute) => void;
    onOpenBroker: (brokerId: string) => void;
    onLaunchFlow: (brokerId: string, mode: 'scan' | 'opt_out') => void;
    onToggleTheme: () => void;
    onExportZip: () => void;
    onReverifyLedger: () => void;
    onLockVault: () => void;
  } = $props();

  let inputEl: HTMLInputElement | undefined = $state();
  let query = $state('');
  let activeIndex = $state(0);

  const items = $derived.by<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      {
        id: 'act-dashboard',
        section: 'Actions',
        label: 'Go to Dashboard',
        meta: 'Compliance queue',
        keywords: 'dashboard home brokers catalog',
        shortcut: 'G D',
        icon: 'nav',
        run: () => onNavigate('dashboard'),
      },
      {
        id: 'act-exposure',
        section: 'Actions',
        label: 'Open Exposure Finder',
        meta: 'HIBP breach lookup & two-tier visibility',
        keywords: 'exposure breaches hibp pwned visibility optout',
        shortcut: 'G E',
        icon: 'nav',
        run: () => onNavigate('exposure'),
      },
      {
        id: 'act-ledger',
        section: 'Actions',
        label: 'Inspect Cryptographic Audit Ledger',
        meta: 'SHA-256 hash chain',
        keywords: 'ledger audit chain sha256 verify',
        shortcut: 'G L',
        icon: 'verify',
        run: () => {
          onReverifyLedger();
          onNavigate('ledger');
        },
      },
      {
        id: 'act-profile',
        section: 'Actions',
        label: 'Open Profile & Vault',
        meta: 'Local profile, password, recovery key',
        keywords: 'profile setup vault password recovery',
        shortcut: 'G P',
        icon: 'nav',
        run: () => onNavigate('profile'),
      },
      {
        id: 'act-theme',
        section: 'Actions',
        label: theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        meta: 'Dual-theme appearance',
        keywords: 'theme dark light mode appearance',
        icon: 'theme',
        run: onToggleTheme,
      },
      {
        id: 'act-export',
        section: 'Actions',
        label: 'Export Unencrypted ZIP Bundle',
        meta: 'Plaintext — for a lawyer or regulator, not for storage',
        keywords: 'export zip backup download',
        icon: 'export',
        run: onExportZip,
      },
      {
        id: 'act-lock',
        section: 'Actions',
        label: 'Lock Privacy Vault',
        meta: 'Clear decrypted key from memory',
        keywords: 'lock sign out vault',
        icon: 'lock',
        run: onLockVault,
      },
    ];

    const brokerItems: CommandItem[] = [];
    for (const spec of specs) {
      // Retired brokers are hidden from the launcher: there is nothing to run.
      if (spec.spec_status === 'retired') continue;
      const rec = records[spec.id];
      const stateLabel = rec ? formatStateLabel(rec.state) : 'Not scanned';
      const catLabel = CATEGORY_LABELS[spec.category];
      const specLabel =
        spec.spec_status === 'verified'
          ? 'Verified'
          : spec.spec_status === 'custom'
            ? 'Custom'
            : 'Pending Inspection';
      brokerItems.push({
        id: `broker-open-${spec.id}`,
        section: 'Brokers',
        label: spec.name,
        meta: `${catLabel} · ${specLabel} · ${stateLabel}`,
        keywords: `${spec.name} ${spec.id} ${spec.url_base} ${catLabel} ${specLabel} ${stateLabel}`,
        icon: 'nav',
        run: () => onOpenBroker(spec.id),
      });
      const canOptOut = rec?.state === 'found' || rec?.state === 'reappeared';
      brokerItems.push({
        id: `broker-run-${spec.id}`,
        section: 'Brokers',
        label: canOptOut ? `Opt Out — ${spec.name}` : `Scan — ${spec.name}`,
        meta: `${catLabel} · ${specLabel}`,
        keywords: `${canOptOut ? 'opt out remove' : 'scan recheck'} ${spec.name} ${spec.id} ${catLabel}`,
        icon: canOptOut ? 'optout' : 'scan',
        run: () => onLaunchFlow(spec.id, canOptOut ? 'opt_out' : 'scan'),
      });
    }

    return [...actions, ...brokerItems];
  });

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 12);
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.meta.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  });

  $effect(() => {
    if (!open) return;
    query = '';
    activeIndex = 0;
    setTimeout(() => inputEl?.focus(), 0);
  });

  $effect(() => {
    if (activeIndex >= filtered.length) {
      activeIndex = 0;
    }
  });

  function executeItem(item: CommandItem | undefined) {
    if (!item) return;
    onClose();
    item.run();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = filtered.length === 0 ? 0 : (activeIndex + 1) % filtered.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex =
        filtered.length === 0 ? 0 : (activeIndex - 1 + filtered.length) % filtered.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(filtered[activeIndex]);
    }
  }
</script>

{#if open}
  <div
    transition:fade={{ duration: 140 }}
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    onkeydown={handleKeyDown}
    use:focusTrap
    class="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[10vh] backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-label="Command launcher"
    tabindex="-1"
  >
    <div
      transition:fly={{ y: -6, duration: 160 }}
      class="surface-elevated w-full max-w-xl overflow-hidden rounded-xl"
    >
      <div class="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
        <Search class="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
        <input
          bind:this={inputEl}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="cmdk-listbox"
          aria-label="Search brokers or run commands"
          bind:value={query}
          oninput={() => {
            activeIndex = 0;
          }}
          placeholder="Search brokers, run scans, switch theme, or lock vault..."
          class="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
        <kbd class="kbd-cap shrink-0">Esc</kbd>
      </div>

      <div id="cmdk-listbox" role="listbox" class="max-h-[340px] overflow-y-auto p-2">
        {#if filtered.length === 0}
          <div class="px-4 py-8 text-center text-sm text-[var(--text-muted)]">
            No matching broker or command found.
          </div>
        {:else}
          {#each filtered as item, idx (item.id)}
            {@const active = idx === activeIndex}
            <button
              role="option"
              type="button"
              aria-selected={active}
              onmouseenter={() => {
                activeIndex = idx;
              }}
              onclick={() => executeItem(item)}
              class="relative flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors {active
                ? 'bg-[var(--bg-subtle)]'
                : ''}"
            >
              <span class="flex min-w-0 items-center gap-3">
                {#if item.icon === 'scan'}
                  <RefreshCw class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                {:else if item.icon === 'optout'}
                  <Play class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                {:else if item.icon === 'theme'}
                  {#if theme === 'dark'}
                    <Sun class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                  {:else}
                    <Moon class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                  {/if}
                {:else if item.icon === 'lock'}
                  <Lock class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                {:else if item.icon === 'export'}
                  <Download class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                {:else if item.icon === 'verify'}
                  <ShieldCheck class="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                {:else}
                  <ArrowRight class="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                {/if}
                <span class="min-w-0">
                  <span class="block truncate text-sm font-medium text-[var(--text-primary)]">
                    {item.label}
                  </span>
                  <span class="block truncate text-xs text-[var(--text-muted)]">{item.meta}</span>
                </span>
              </span>

              <span class="flex items-center gap-2 shrink-0">
                <span class="text-[11px] text-[var(--text-muted)]">{item.section}</span>
                {#if item.shortcut}
                  <kbd class="kbd-cap">{item.shortcut}</kbd>
                {/if}
              </span>
            </button>
          {/each}
        {/if}
      </div>

      <div
        class="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-[11px] text-[var(--text-muted)]"
      >
        <span>Navigate with ↑ ↓ · Run with ↵</span>
        <span>100% local · Zero network egress</span>
      </div>
    </div>
  </div>
{/if}
