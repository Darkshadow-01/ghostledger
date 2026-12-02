<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Lock, Moon, ShieldCheck, Sun } from 'lucide-svelte';
  import type { UnlockedSession } from '../lib/account-vault';
  import type { LegalTab } from '../lib/routes';
  import type { UserProfile } from '../types/ghostledger';
  import AppFooter from './AppFooter.svelte';

  let {
    session,
    theme,
    onToggleTheme,
    onCompleteProfile,
    onLockVault,
    onOpenLegal,
  }: {
    session: UnlockedSession;
    theme: 'dark' | 'light';
    onToggleTheme: () => void;
    onCompleteProfile: (profile: UserProfile) => Promise<void>;
    onLockVault: () => void;
    onOpenLegal: (tab: LegalTab) => void;
  } = $props();

  const existing = $derived(session.vault.profile);
  let firstName = $state('');
  let lastName = $state('');
  let city = $state('');
  let stateCode = $state('');
  let phone = $state('');
  let streetAddress = $state('');
  let zipCode = $state('');
  let birthYear = $state('');
  let aliasesText = $state('');
  let altEmailsText = $state('');
  let altPhonesText = $state('');
  let hydrated = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    if (existing && !hydrated) {
      firstName = existing.first_name ?? '';
      lastName = existing.last_name ?? '';
      city = existing.city ?? '';
      stateCode = existing.state ?? '';
      phone = existing.phone ?? '';
      streetAddress = existing.street_address ?? '';
      zipCode = existing.zip_code ?? '';
      birthYear = existing.birth_year ?? '';
      aliasesText = (existing.aliases ?? []).join(', ');
      altEmailsText = (existing.alt_emails ?? []).join(', ');
      altPhonesText = (existing.alt_phones ?? []).join(', ');
      hydrated = true;
    }
  });

  const canSubmit = $derived(firstName.trim().length > 0 && lastName.trim().length > 0);

  /** Comma-separated input → deduped, length-capped vault-only alias list. */
  function parseAliases(raw: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of raw.split(',')) {
      const value = part.trim();
      if (!value || value.length > 80) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(value);
      if (out.length >= 20) break;
    }
    return out;
  }

  /** Comma-separated contacts → bounded, deduped list (matcher-only). */
  function parseContacts(raw: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of raw.split(',')) {
      const value = part.trim();
      if (!value || value.length > 200) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(value);
      if (out.length >= 5) break;
    }
    return out;
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!canSubmit || busy) return;
    error = null;
    busy = true;
    try {
      await onCompleteProfile({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email: session.email,
        phone: phone.trim(),
        city: city.trim(),
        state: stateCode.trim(),
        street_address: streetAddress.trim(),
        zip_code: zipCode.trim(),
        birth_year: birthYear.trim(),
        aliases: parseAliases(aliasesText),
        alt_emails: parseContacts(altEmailsText),
        alt_phones: parseContacts(altPhonesText),
        broker_profile_urls: {},
        updated_at: Date.now(),
      });
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to save local profile.';
    } finally {
      busy = false;
    }
  }
</script>

<div class="min-h-screen flex flex-col">
  <header
    class="sticky top-0 z-30 h-[52px] border-b border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl backdrop-saturate-150"
  >
    <div class="mx-auto flex h-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
      <span class="text-sm font-semibold tracking-[-0.025em] text-[var(--text-primary)] whitespace-nowrap">
        GhostLedger
      </span>

      <div class="flex items-center gap-2 shrink-0">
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
          class="inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap active:scale-[0.97]"
        >
          <Lock class="w-3 h-3" aria-hidden="true" />
          <span>Lock Vault</span>
        </button>
      </div>
    </div>
  </header>

  <main class="mx-auto flex w-full max-w-5xl flex-1 items-center px-4 py-8 sm:px-6">
    <div class="grid w-full grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
      <aside class="space-y-5 lg:col-span-5">
        <div>
          <div class="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <ShieldCheck class="w-3.5 h-3.5 text-[var(--success-text)]" aria-hidden="true" />
            <span>Complete your profile</span>
          </div>

          <h1 class="mt-2 text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            Set your removal identity once.
          </h1>

          <p class="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            Your name and account email are locked to your vault after this step so opt-out notices
            and audit records stay consistent. You can update your City and State anytime in Profile
            &amp; Vault.
          </p>
        </div>

        <dl class="surface-tint rounded-xl divide-y divide-[var(--border-hairline)] text-xs">
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Identity lock</dt>
            <dd class="font-mono-tabular text-[var(--text-primary)]">Name &amp; email immutable</dd>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Location</dt>
            <dd class="font-mono-tabular text-[var(--text-primary)]">City &amp; State editable</dd>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <dt class="text-[var(--text-secondary)]">Storage</dt>
            <dd class="font-mono-tabular text-[var(--success-text)]">Local AES-256-GCM only</dd>
          </div>
        </dl>
      </aside>

      <section
        in:fly={{ y: 8, duration: 180 }}
        class="surface-elevated rounded-xl p-6 sm:p-8 lg:col-span-7"
      >
        <h2 class="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
          Identity details
        </h2>
        <p class="mt-1 text-sm text-[var(--text-secondary)]">
          First name, last name, and email cannot be changed once saved.
        </p>

        <form onsubmit={handleSubmit} class="mt-6 space-y-4" novalidate>
          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="onboard-fn"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                First name
              </label>
              <input
                id="onboard-fn"
                type="text"
                required
                bind:value={firstName}
                placeholder="Jane"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="onboard-ln"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Last name
              </label>
              <input
                id="onboard-ln"
                type="text"
                required
                bind:value={lastName}
                placeholder="Doe"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between">
              <label
                for="onboard-email"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Account email
              </label>
              <span class="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <Lock class="w-3 h-3" aria-hidden="true" />
                <span>Locked</span>
              </span>
            </div>
            <input
              id="onboard-email"
              type="email"
              value={session.email}
              readonly
              class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-tabular text-sm text-[var(--text-secondary)] cursor-not-allowed"
            />
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="onboard-city"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                City (optional)
              </label>
              <input
                id="onboard-city"
                type="text"
                bind:value={city}
                placeholder="Seattle"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="onboard-state"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                State (optional)
              </label>
              <input
                id="onboard-state"
                type="text"
                bind:value={stateCode}
                placeholder="WA"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="onboard-phone"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Phone (optional)
              </label>
              <input
                id="onboard-phone"
                type="tel"
                bind:value={phone}
                placeholder="+1 206 555 0142"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="onboard-birth-year"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Birth year (optional)
              </label>
              <input
                id="onboard-birth-year"
                type="number"
                min="1900"
                max="2020"
                inputmode="numeric"
                bind:value={birthYear}
                placeholder="1985"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div class="sm:col-span-2">
              <label
                for="onboard-street"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Street address (optional)
              </label>
              <input
                id="onboard-street"
                type="text"
                bind:value={streetAddress}
                placeholder="123 Analytical Engine Way"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="onboard-zip"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                ZIP code (optional)
              </label>
              <input
                id="onboard-zip"
                type="text"
                inputmode="numeric"
                bind:value={zipCode}
                placeholder="98101"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label
                for="onboard-alt-emails"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Other emails (optional)
              </label>
              <input
                id="onboard-alt-emails"
                type="text"
                bind:value={altEmailsText}
                placeholder="old@example.com, work@example.com"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <div class="sm:col-span-2">
              <label
                for="onboard-alt-phones"
                class="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Other phone numbers (optional)
              </label>
              <input
                id="onboard-alt-phones"
                type="text"
                bind:value={altPhonesText}
                placeholder="+1 206 555 0199, +1 206 555 0177"
                class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <p class="mt-1.5 text-xs text-[var(--text-muted)]">
                Used only to recognise your listings. Stored only in your encrypted vault, never
                filled into a broker form.
              </p>
            </div>
          </div>

          <div>
            <label
              for="onboard-aliases"
              class="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Previous names (optional)
            </label>
            <input
              id="onboard-aliases"
              type="text"
              bind:value={aliasesText}
              placeholder="Maiden name, former name, known typos"
              class="mt-1.5 w-full min-h-[42px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <p class="mt-1.5 text-xs text-[var(--text-muted)]">
              Comma-separated · stored only in your encrypted vault, never sent to the server.
            </p>
          </div>

          {#if error}
            <div
              role="alert"
              class="rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-sm text-[var(--danger-text)]"
            >
              {error}
            </div>
          {/if}

          <button
            type="submit"
            disabled={!canSubmit || busy}
            class="mt-2 w-full min-h-[44px] rounded-md bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.985]"
          >
            {busy ? 'Encrypting profile...' : 'Save & Continue to Dashboard'}
          </button>
        </form>
      </section>
    </div>
  </main>

  <AppFooter maxWidthClass="max-w-5xl" {onOpenLegal} />
</div>
