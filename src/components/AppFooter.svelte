<script lang="ts">
  import type { LegalTab } from '../lib/routes';

  let {
    maxWidthClass = 'max-w-6xl',
    onOpenLegal,
  }: {
    maxWidthClass?: string;
    onOpenLegal: (tab: LegalTab) => void;
  } = $props();
</script>

<footer
  class="mx-auto w-full {maxWidthClass} border-t border-[var(--border-hairline)] px-4 py-4 text-xs text-[var(--text-muted)] sm:px-6 flex flex-wrap items-center justify-between gap-3"
>
  <span>GhostLedger · AES-256-GCM Encrypted Vault · HttpOnly Session Security</span>
  <div class="flex flex-wrap items-center gap-4">
    <button
      type="button"
      onclick={() => onOpenLegal('privacy')}
      class="min-h-[36px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 transition-colors"
    >
      Privacy Policy
    </button>
    <button
      type="button"
      onclick={() => onOpenLegal('terms')}
      class="min-h-[36px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 transition-colors"
    >
      Terms of Service
    </button>
  </div>
</footer>
