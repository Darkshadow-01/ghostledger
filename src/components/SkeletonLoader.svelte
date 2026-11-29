<script lang="ts">
  let { variant }: { variant: 'auth' | 'dashboard' | 'ledger' | 'security' } = $props();
</script>

{#if variant === 'auth'}
  <div role="status" aria-label="Loading security workspace" class="min-h-screen flex flex-col">
    <header class="sticky top-0 z-30 h-[52px] border-b border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl">
      <div class="mx-auto flex h-full max-w-5xl items-center justify-between px-4 sm:px-6">
        <div class="skeleton-shimmer h-4 w-32 rounded-md"></div>
        <div class="skeleton-shimmer h-7 w-16 rounded-md"></div>
      </div>
    </header>

    <main class="mx-auto flex w-full max-w-5xl flex-1 items-center px-4 py-8 sm:px-6">
      <div class="grid w-full grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
        <div class="space-y-5 lg:col-span-5">
          <div class="skeleton-shimmer h-3.5 w-44 rounded-md"></div>
          <div class="skeleton-shimmer h-9 w-full rounded-md"></div>
          <div class="skeleton-shimmer h-16 w-full rounded-md"></div>
          <div class="surface-tint rounded-xl p-4 space-y-3">
            <div class="skeleton-shimmer h-4 w-full rounded-md"></div>
            <div class="skeleton-shimmer h-4 w-full rounded-md"></div>
            <div class="skeleton-shimmer h-4 w-full rounded-md"></div>
            <div class="skeleton-shimmer h-4 w-full rounded-md"></div>
          </div>
        </div>

        <div class="surface-elevated rounded-xl p-6 sm:p-8 lg:col-span-7 space-y-5">
          <div class="skeleton-shimmer h-9 w-full rounded-md"></div>
          <div class="skeleton-shimmer h-6 w-40 rounded-md"></div>
          <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
          <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
          <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
        </div>
      </div>
    </main>
  </div>
{:else if variant === 'security'}
  <div role="status" aria-label="Loading security activity" class="space-y-3">
    {#each [0, 1, 2, 3] as row (row)}
      <div class="surface-card rounded-lg px-4 py-3 flex items-center justify-between gap-4">
        <div class="space-y-1.5 flex-1">
          <div class="skeleton-shimmer h-3.5 w-48 rounded-md"></div>
          <div class="skeleton-shimmer h-3 w-72 max-w-full rounded-md"></div>
        </div>
        <div class="skeleton-shimmer h-4 w-24 rounded-md"></div>
      </div>
    {/each}
  </div>
{:else if variant === 'dashboard'}
  <div role="status" aria-label="Loading dashboard" class="space-y-6">
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {#each [0, 1, 2, 3] as i (i)}
        <div class="surface-card rounded-lg p-4 space-y-2.5">
          <div class="skeleton-shimmer h-3.5 w-24 rounded-md"></div>
          <div class="skeleton-shimmer h-7 w-14 rounded-md"></div>
        </div>
      {/each}
    </div>
    <div class="surface-card rounded-lg p-4 space-y-3">
      {#each [0, 1, 2, 3, 4] as row (row)}
        <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
      {/each}
    </div>
  </div>
{:else}
  <div role="status" aria-label="Loading ledger" class="space-y-4">
    <div class="surface-tint rounded-lg p-5 space-y-3">
      <div class="skeleton-shimmer h-5 w-64 rounded-md"></div>
      <div class="skeleton-shimmer h-10 w-full rounded-md"></div>
    </div>
    <div class="surface-card rounded-lg p-4 space-y-3">
      {#each [0, 1, 2, 3] as row (row)}
        <div class="skeleton-shimmer h-8 w-full rounded-md"></div>
      {/each}
    </div>
  </div>
{/if}
