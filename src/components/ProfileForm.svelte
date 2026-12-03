<script lang="ts">
  import { fly } from 'svelte/transition';
  import { Lock } from 'lucide-svelte';

  let {
    firstName,
    lastName,
    email,
    aliases,
    aliasInput = $bindable(),
    aliasInputValid,
    onAddAlias,
    onRemoveAlias,
    city = $bindable(),
    stateCode = $bindable(),
    phone = $bindable(),
    streetAddress = $bindable(),
    zipCode = $bindable(),
    birthYear = $bindable(),
    altEmailsText = $bindable(),
    altPhonesText = $bindable(),
    busy,
    onSubmit,
  }: {
    firstName: string;
    lastName: string;
    email: string;
    aliases: string[];
    aliasInput: string;
    aliasInputValid: boolean;
    onAddAlias: () => void;
    onRemoveAlias: (index: number) => void;
    city: string;
    stateCode: string;
    phone: string;
    streetAddress: string;
    zipCode: string;
    birthYear: string;
    altEmailsText: string;
    altPhonesText: string;
    busy: boolean;
    onSubmit: (e: SubmitEvent) => void;
  } = $props();
</script>

<form in:fly={{ y: 4, duration: 140 }} onsubmit={onSubmit} class="space-y-6">
    <div class="surface-card rounded-xl overflow-hidden divide-y divide-[var(--border-hairline)]">
      <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm">
        <span class="text-[var(--text-secondary)]">First name</span>
        <span class="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
          <span>{firstName || '—'}</span>
          <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
        </span>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm">
        <span class="text-[var(--text-secondary)]">Last name</span>
        <span class="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
          <span>{lastName || '—'}</span>
          <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
        </span>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm">
        <span class="text-[var(--text-secondary)]">Email</span>
        <span class="inline-flex items-center gap-2 font-mono-tabular text-[var(--text-primary)]">
          <span>{email}</span>
          <Lock class="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
        </span>
      </div>
    </div>

    <div class="surface-card rounded-xl p-5">
      <h2 class="text-sm font-medium text-[var(--text-primary)]">Previous names</h2>
      <p class="mt-0.5 text-xs text-[var(--text-muted)]">
        Maiden names, former names, and known typos widen broker searches. Stored only in your
        encrypted vault — never sent to the server.
      </p>

      {#if aliases.length > 0}
        <ul class="mt-3 flex flex-wrap gap-2">
          {#each aliases as alias, i (alias)}
            <li
              class="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
            >
              <span>{alias}</span>
              <button
                type="button"
                onclick={() => onRemoveAlias(i)}
                aria-label={`Remove previous name ${alias}`}
                class="text-[var(--text-muted)] hover:text-[var(--danger-text)]"
              >
                ×
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      <div class="mt-3 flex gap-2">
        <input
          id="prof-alias"
          type="text"
          aria-label="Add an alias"
          bind:value={aliasInput}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onAddAlias();
            }
          }}
          maxlength={80}
          placeholder="e.g. Jane Doe Smith"
          class="w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
        />
        <button
          type="button"
          onclick={onAddAlias}
          disabled={!aliasInputValid}
          class="min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          Add
        </button>
      </div>
      <p class="mt-1.5 text-xs text-[var(--text-muted)]">
        {aliases.length}/20 · up to 80 characters each
      </p>
    </div>

    <div class="surface-card rounded-xl p-5">
      <h2 class="text-sm font-medium text-[var(--text-primary)]">Location</h2>
      <p class="mt-0.5 text-xs text-[var(--text-muted)]">
        Used locally to match people-search listings in your area.
      </p>

      <div class="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label
            for="prof-city"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            City
          </label>
          <input
            id="prof-city"
            type="text"
            bind:value={city}
            placeholder="Seattle"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div>
          <label
            for="prof-state"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            State
          </label>
          <input
            id="prof-state"
            type="text"
            bind:value={stateCode}
            placeholder="WA"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div class="sm:col-span-2">
          <label
            for="prof-street"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Street address
          </label>
          <input
            id="prof-street"
            type="text"
            bind:value={streetAddress}
            placeholder="123 Analytical Engine Way"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div>
          <label for="prof-zip" class="block text-xs font-medium text-[var(--text-secondary)]">
            ZIP code
          </label>
          <input
            id="prof-zip"
            type="text"
            inputmode="numeric"
            bind:value={zipCode}
            placeholder="98101"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div>
          <label
            for="prof-birth-year"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Birth year
          </label>
          <input
            id="prof-birth-year"
            type="number"
            min="1900"
            max="2020"
            inputmode="numeric"
            bind:value={birthYear}
            placeholder="1985"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div>
          <label
            for="prof-phone"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Phone
          </label>
          <input
            id="prof-phone"
            type="tel"
            bind:value={phone}
            placeholder="+1 206 555 0142"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
      </div>

      <div class="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label
            for="prof-alt-emails"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Other emails
          </label>
          <input
            id="prof-alt-emails"
            type="text"
            bind:value={altEmailsText}
            placeholder="old@example.com, work@example.com"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div>
          <label
            for="prof-alt-phones"
            class="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Other phone numbers
          </label>
          <input
            id="prof-alt-phones"
            type="text"
            bind:value={altPhonesText}
            placeholder="+1 206 555 0199"
            class="mt-1.5 w-full min-h-[40px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
      </div>
      <p class="mt-3 text-xs text-[var(--text-muted)]">
        Street, ZIP, birth year and the other contacts are used only to recognise your own
        listings. They never leave the encrypted vault except into a broker form that asks for
        them.
      </p>
    </div>

    <div class="flex items-center justify-between gap-4">
      <span class="text-xs text-[var(--text-muted)]">
        Encrypted locally with AES-256-GCM on save
      </span>
      <button
        type="submit"
        disabled={busy}
        class="min-h-[40px] rounded-md bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--accent-primary-ink)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40 active:scale-[0.97]"
      >
        {busy ? 'Encrypting...' : 'Save Profile'}
      </button>
    </div>
  </form>
