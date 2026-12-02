<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import { FileText, ShieldCheck, X } from 'lucide-svelte';
  import type { LegalTab } from '../lib/routes';
  import { focusTrap } from '../lib/focus-trap';

  let {
    open,
    activeTab,
    onChangeTab,
    onClose,
  }: {
    open: boolean;
    activeTab: LegalTab;
    onChangeTab: (tab: LegalTab) => void;
    onClose: () => void;
  } = $props();

  $effect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
</script>

{#if open}
  <div
    transition:fade={{ duration: 140 }}
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    use:focusTrap
    onkeydown={(e) => e.key === 'Escape' && onClose()}
    class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 sm:p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-labelledby="legal-modal-title"
    tabindex="-1"
  >
    <div
      transition:fly={{ y: 12, duration: 180 }}
      class="surface-elevated flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-xl"
    >
      <div class="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-strong)] sm:hidden"></div>

      <div class="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4">
        <div class="flex items-center gap-2">
          {#if activeTab === 'privacy'}
            <ShieldCheck class="h-4 w-4 text-[var(--accent-blue)]" aria-hidden="true" />
          {:else}
            <FileText class="h-4 w-4 text-[var(--accent-blue)]" aria-hidden="true" />
          {/if}
          <h2
            id="legal-modal-title"
            class="text-base font-semibold tracking-[-0.015em] text-[var(--text-primary)]"
          >
            {activeTab === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
          </h2>
        </div>

        <button
          type="button"
          onclick={onClose}
          aria-label="Close legal document"
          class="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <X class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div class="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-6 py-2.5">
        <div role="tablist" aria-label="Legal documents" class="inline-flex gap-2">
          <button
            role="tab"
            type="button"
            aria-selected={activeTab === 'privacy'}
            onclick={() => onChangeTab('privacy')}
            class="rounded-md px-3 py-1.5 text-xs font-medium transition-colors {activeTab === 'privacy'
              ? 'border border-[var(--border-accent)] bg-[var(--bg-tint-strong)] text-[var(--accent-soft-text)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
          >
            Privacy Policy
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={activeTab === 'terms'}
            onclick={() => onChangeTab('terms')}
            class="rounded-md px-3 py-1.5 text-xs font-medium transition-colors {activeTab === 'terms'
              ? 'border border-[var(--border-accent)] bg-[var(--bg-tint-strong)] text-[var(--accent-soft-text)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
          >
            Terms of Service
          </button>
        </div>
      </div>

      <div class="overflow-y-auto px-6 py-5 text-sm leading-relaxed text-[var(--text-secondary)] space-y-4">
        {#if activeTab === 'privacy'}
          <p class="text-xs font-mono-tabular text-[var(--text-muted)]">
            Effective Date: November 27, 2026 · GhostLedger Privacy Policy
          </p>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              1. Zero-Knowledge Vault Encryption
            </h3>
            <p>
              GhostLedger encrypts your broker opt-out dossiers, breach exposure findings,
              SHA-256 verification receipts, and audit ledger using WebCrypto AES-256-GCM in your
              browser before persisting encrypted envelopes. Neither plaintext passwords nor
              unwrapped master keys leave your client.
            </p>
          </section>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              2. Authentication & Locked Identity Metadata
            </h3>
            <p>
              Passwords are salted and hashed with <code class="font-mono-tabular text-xs">scrypt</code>
              on the server. Your name and location never leave the browser: the server stores only
              your account email, the scrypt password hash, the recovery-key verifier hash, and your
              AES-256-GCM encrypted envelopes — no plaintext profile fields. The primary legal name
              inside your vault stays locked after onboarding to preserve statutory notice
              integrity; previous names remain editable as vault-only aliases.
            </p>
          </section>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              3. Session Cookies & Security Event Monitoring
            </h3>
            <p>
              Authenticated sessions use <code class="font-mono-tabular text-xs">HttpOnly</code>
              cookies paired with anti-CSRF validation, strict CORS allowlists, and rate limiting.
              Security events (sign-ins, failed attempts, 15-minute reset link generation, and
              blocked file probes) are logged cleanly in parameterized SQLite storage.
            </p>
          </section>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              4. Data Export & Permanent Erasure
            </h3>
            <p>
              You may export your local ZIP archive at any time or permanently wipe your account,
              sessions, and encrypted vault from Profile & Vault using password confirmation.
            </p>
          </section>
        {:else}
          <p class="text-xs font-mono-tabular text-[var(--text-muted)]">
            Effective Date: November 27, 2026 · GhostLedger Terms of Service
          </p>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              1. Authorized Assisted Opt-Out Workflow
            </h3>
            <p>
              GhostLedger assists you in preparing and tracking personal data removal requests across
              data brokers. You remain responsible for reviewing official portals, completing human
              verification checks, and confirming removal truthfully.
            </p>
          </section>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              2. Evidence-Gated Verification
            </h3>
            <p>
              Marking a broker as confirmed removed requires genuine post-submission proof hashed
              with SHA-256. Never fabricate confirmation evidence for compliance records.
            </p>
          </section>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              3. Recovery Key Custody & 15-Minute Reset Links
            </h3>
            <p>
              Single-use password reset links expire strictly 15 minutes after creation. Existing
              encrypted dossiers require your offline recovery key or prior password to decrypt.
            </p>
          </section>

          <section class="space-y-1.5">
            <h3 class="text-sm font-semibold text-[var(--text-primary)]">
              4. Statutory Notice Disclaimer
            </h3>
            <p>
              Generated CCPA/CPRA, GDPR Article 17, and PDPA templates and PDF dossiers are
              informational workflow aids and do not constitute formal legal representation.
            </p>
          </section>
        {/if}
      </div>

      <div class="flex items-center justify-end border-t border-[var(--border-hairline)] px-6 py-3.5">
        <button
          type="button"
          onclick={onClose}
          class="min-h-[40px] rounded-md bg-[var(--accent-primary)] px-4 py-1.5 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)]"
        >
          Close
        </button>
      </div>
    </div>
  </div>
{/if}
