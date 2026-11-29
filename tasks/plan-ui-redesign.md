# GhostLedger UI Redesign Plan — Obsidian & Alabaster/Cobalt, Local Fonts, 52px Navbar & 2-Column Architecture

## 1. Dual-Theme Color Palette (WCAG AA Verified)

GhostLedger pairs **Midnight Obsidian (`#09090B`)** with luminous **Cobalt-Indigo** accents in Dark Mode, and **Warm Alabaster (`#F7F8FC`)** with crisp **Cobalt-Indigo** accents and softly tinted summary surfaces in Light Mode. Every text/surface pair passes WCAG 2.1 AA (`>= 4.5:1`).

| Token | Dark: Obsidian + Cobalt (`.dark`) | Light: Alabaster + Cobalt (`:root`) | AA Contrast Role |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#09090B` | `#F7F8FC` | Root viewport canvas |
| `--bg-surface` | `#111218` | `#FFFFFF` | Cards, tables, grouped settings |
| `--bg-surface-translucent` | `rgba(17, 18, 24, 0.84)` | `rgba(255, 255, 255, 0.86)` | 52px backdrop-blurred header |
| `--bg-elevated` | `#181A23` | `#FFFFFF` | Modals, command launcher, controls |
| `--bg-subtle` | `#1F2230` | `#EEF1FA` | Hover states, subtle key caps |
| `--bg-tint` | `#141624` | `#F2F4FC` | Softly tinted summary & telemetry panels |
| `--bg-tint-strong` | `rgba(91, 108, 249, 0.18)` | `#E4E9FB` | Active tab / sidebar pill fill |
| `--border-hairline` | `rgba(255, 255, 255, 0.08)` | `rgba(30, 41, 59, 0.09)` | 1px card & row dividers |
| `--border-accent` | `rgba(129, 140, 248, 0.26)` | `rgba(67, 56, 202, 0.22)` | Tinted summary & active pill borders |
| `--text-primary` | `#F8FAFC` (`19.2:1`) | `#111322` (`17.4:1`) | Headings & primary values |
| `--text-secondary` | `#A1A8BD` (`7.5:1`) | `#475069` (`7.1:1`) | Secondary prose & inactive nav |
| `--text-muted` | `#8088A0` (`5.2:1`) | `#5B647D` (`5.4:1`) | Captions, metadata, placeholders |
| `--accent-primary` | `#4F46E5` (`6.0:1` w/ `#FFF`) | `#4338CA` (`7.4:1` w/ `#FFF`) | Primary CTAs, active underline |
| `--accent-soft-text` | `#A5B4FC` (`8.4:1` on tint) | `#3730A3` (`7.9:1` on tint) | Active nav tabs & sidebar labels |
| `--success-text` | `#34D399` | `#047857` | Verified chain & confirmed removals |
| `--warning-text` | `#FBBF24` | `#B45309` | Overdue recheck & one-time notices |
| `--danger-text` | `#F87171` | `#DC2626` | Errors, exposures, wipe zone |

---

## 2. Local WOFF2 Font Integration (`next/font/local` + Zero Egress)

All fonts bundle locally as `.woff2` files—never fetched from Google Fonts or external CDNs.

```tsx
import localFont from 'next/font/local';

const interSans = localFont({
  src: [
    { path: './fonts/Inter-Variable.woff2', weight: '400 700', style: 'normal' },
    { path: './fonts/Geist-Variable.woff2', weight: '400 700', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
  preload: true,
});

const geistMono = localFont({
  src: [{ path: './fonts/GeistMono-Variable.woff2', weight: '400 600', style: 'normal' }],
  variable: '--font-mono',
  display: 'swap',
  preload: true,
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${interSans.variable} ${geistMono.variable} dark`}>
      <body className="font-sans antialiased bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {children}
      </body>
    </html>
  );
}
```

In the Vite SPA runtime (`src/index.css`), self-hosted `@font-face` rules pointing to `/fonts/*.woff2` enforce the identical `'self'`-only zero-egress policy.

---

## 3. 52px Top-Bar Navbar JSX (`src/components/TopBar.tsx`)

Follows the strict 3-zone contract—a single clean `GhostLedger` wordmark on the left (zero broker/vault descriptor text), full-height cobalt-underlined tabs in the center, and compact utility controls on the right.

```tsx
<header className="sticky top-0 z-30 h-[52px] border-b border-[var(--border-hairline)] bg-[var(--bg-surface-translucent)] backdrop-blur-xl backdrop-saturate-150">
  <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
    {/* Zone 1: Clean Single Wordmark */}
    <button
      type="button"
      onClick={() => onNavigate('dashboard')}
      className="text-left text-sm font-semibold tracking-[-0.025em] text-[var(--text-primary)] whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
    >
      GhostLedger
    </button>

    {/* Zone 2: Full-Height Navigation Tabs */}
    <nav aria-label="Primary navigation" className="flex h-full items-center gap-6 overflow-x-auto">
      {navItems.map((item) => {
        const isCurrent =
          activeRoute === item.id || (activeRoute === 'detail' && item.id === 'dashboard');
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            aria-current={isCurrent ? 'page' : undefined}
            className={`relative flex h-full items-center text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              isCurrent
                ? 'text-[var(--accent-soft-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span>{item.label}</span>
            {isCurrent && (
              <motion.span
                layoutId="topbar-active-underline"
                transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--accent-primary)]"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </nav>

    {/* Zone 3: Utility Controls */}
    <div className="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onClick={onOpenLauncher}
        aria-label="Open command launcher"
        className="hidden sm:inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <Search className="w-3.5 h-3.5" aria-hidden="true" />
        <kbd className="kbd-cap">⌘K</kbd>
      </button>

      <button
        type="button"
        onClick={onToggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
      </button>

      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={onLockVault}
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
      >
        <Lock className="w-3 h-3" aria-hidden="true" />
        <span>Lock Vault</span>
      </motion.button>
    </div>
  </div>
</header>
```

---

## 4. Apple-Style 2-Column Layouts for `/setup` & `/profile`

### A. `/setup` (`AuthViews.tsx`) + Post-Signup Onboarding (`ProfileOnboardingView.tsx`)
Uses a matching `52px` top bar and a balanced `max-w-5xl` `12`-column split (`lg:col-span-5` tinted cryptographic context rail + `lg:col-span-7` interactive card):
- **Segmented Auth Switcher (Always Visible)**: Renders `Sign in` and `Create account` side-by-side (`layoutId="setup-mode-pill"`), keeping `Forgot password? Use recovery key` and `Reset vault` tucked cleanly under `Sign in`.
- **One-Time Recovery Key**: Renders `[data-testid="one-time-recovery-key"]` inside the 7-column panel before gating forward.
- **Dedicated Post-Signup Identity Step (`ProfileOnboardingView.tsx`)**: Triggered right after account creation & recovery key backup whenever `first_name` or `last_name` is missing. Collects `First name`, `Last name`, `Email` (locked from account), and optional `City` / `State` before unlocking the Dashboard.

### B. `/profile` (`ProfileView.tsx`)
Spans the full `max-w-6xl` canvas as a macOS System Settings master-detail layout (`lg:grid-cols-[240px_minmax(0,1fr)]`), eliminating all right-side empty space:
- **Left Sticky Rail (`240px`)**: `surface-tint` identity summary card (initials, name, email, `Identity: Locked`, `Location`) + 4-pane navigation (`Data Profile`, `Password & Recovery`, `Appearance`, `Data & Reset`) using `layoutId="settings-sidebar-active"`.
- **Right Detail Pane (`Data Profile`)**: Renders `First name`, `Last name`, and `Email` as readable, non-editable locked rows (never masked), followed by editable `City` and `State` inputs and `Save Location`. Both `Optional disambiguation details` (`Phone`, `Street`, `ZIP`, `Birth Year`) and `Optional known listing URLs` are removed cleanly.

---

## 5. Motion Spec (`motion/react`)

All motion runs inside `<MotionConfig reducedMotion="user">` with CSS `@media (prefers-reduced-motion: reduce)` fallback:

| Component / Interaction | Token / Animation | Physics / Timing |
| :--- | :--- | :--- |
| **TopBar Active Tab** | `layoutId="topbar-active-underline"` | `spring` (`stiffness: 520, damping: 38`) |
| **Setup Mode Switch** | `layoutId="setup-mode-pill"` | `spring` (`stiffness: 480, damping: 35`) |
| **Dashboard Category & Status Tabs** | `layoutId="dashboard-category-pill"` / `"dashboard-filter-pill"` | `spring` (`stiffness: 500, damping: 36`) |
| **Profile Settings Sidebar** | `layoutId="settings-sidebar-active"` | `spring` (`stiffness: 480, damping: 36`) |
| **Recovery Key Reveal Segments** | Staggered segment entrance | `spring` (`stiffness: 420, damping: 28`), `delay: 0.06 + idx * 0.055` |
| **Route & Pane Transitions** | `AnimatePresence mode="wait"` | `140ms–160ms`, `cubic-bezier(0.16, 1, 0.3, 1)` |
| **Tactile Press Feedback** | `whileTap` on action buttons | `scale: 0.97` (`0.985` full-width buttons) |

---

## 6. Required E2E Selector Updates Map

| Flow / View | Legacy Selector / Flow | Updated Selector / Path |
| :--- | :--- | :--- |
| **Navbar Wordmark Zone** | Contained `· 67 Brokers · Local Vault` span | Removed; only `button` (`GhostLedger`) in left zone |
| **Global Theme Toggle** | Only in `/profile` footer button | Globally in `TopBar` (`button[aria-label="Switch to light mode"]` / `"Switch to dark mode"`) and `/profile` -> `Appearance` pane (`aria-pressed`) |
| **`/setup` Auth Tabs** | Conditional `{hasAccount && ...}` (`Unlock` / `New Vault` / `Recover`) | Always visible 2-tab switcher: `getByRole('button', { name: 'Sign in' })` and `getByRole('button', { name: 'Create account' })` |
| **`/setup` Recovery & Wipe** | `Unlock Local Privacy Vault` heading | Heading is `Sign in`; `Forgot password? Use recovery key`, `Reset vault`, and `input[aria-label="Type DELETE to erase locked local vault"]` appear when `hasAccount` is true |
| **Post-Signup Onboarding Gate** | Directly entered empty Dashboard after recovery key | Routes to `ProfileOnboardingView` (`#onboard-fn`, `#onboard-ln`, readonly `#onboard-email`, `#onboard-city`, `#onboard-state`, submit `Save & Continue to Dashboard`) |
| **`/profile` Data Profile Pane** | Editable `#prof-fn`, `#prof-ln`, `#prof-email`, collapsible optional details, `#url-*` inputs | `First name`, `Last name`, and `Email` are locked text rows; only `#prof-city`, `#prof-state`, and `Save Location` are editable; optional disambiguation and `#url-*` inputs removed |
| **`/profile` Settings Navigation** | All sections stacked vertically on one page | Click `nav[aria-label="Vault settings sections"]` -> `Password & Recovery` (for `#acct-current-pw`, `#rotate-pw`), `Appearance`, or `Data & Reset` (for `Export ZIP`, `Wipe All Local Data`) |
| **URL-Based Broker Pre-Flight** | Blocked when `profile_url` missing in `Profile & Vault` | Pre-flight no longer blocks on `profile_url`; optional listing URL input remains inside guided `PauseModal` |
