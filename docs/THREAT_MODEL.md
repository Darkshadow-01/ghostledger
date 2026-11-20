# GhostLedger — Threat Model

> Extracted from TRD §3. Living document — update when new attack surfaces are introduced.

## Trust Boundary

```
TRUSTED:  User's machine, vault (encrypted), local filesystem
UNTRUSTED: Broker websites, any network response, env vars set by other processes
```

## Attack Surface → Mitigation Map

| Attack surface | Threat | Mitigation | Residual risk |
|---|---|---|---|
| Broker site response | Malicious JS injected into page | Playwright isolation; no eval of page content | Low |
| Screenshot files | Contain PII (images of search results) | Stored in `~/.ghostledger/screenshots/`; .gitignore; wipe function | Medium — user must protect their homedir |
| Vault file at rest | Stolen from disk | SQLCipher AES-256; Argon2id KDF; useless without passphrase | Low |
| Vault key in memory | Memory dump / cold boot | Zeroed after 15-min timeout; short window | Low-Medium |
| Error logs | PII leaks via stack traces | `[REDACTED]` wrapper; tested in eval suite | Low |
| Git history | Accidentally committed vault or fixture with PII | .gitignore; pre-commit hook (Phase 2) | Low |
| Update mechanism | Malicious package published to npm | No auto-update; pin versions; lockfile checksums | Low |
| Broker URL redirection | Broker redirects to phishing page | Playwright follows redirects; user sees headed browser | Low |
| Network interception | MITM on opt-out submission | HTTPS enforced; Playwright validates certs | Low |
| Browser profile leakage | History / cookies from prior sessions | Isolated Playwright context; `--incognito`; profile wiped post-session | Low |

## Out-of-Scope Threats (documented, not mitigated)

- Full-disk compromise (keylogger, root access): out of scope for any local tool.
- State-level adversary: not a design goal.
- Browser zero-days: Playwright Chromium is updated with pnpm; no further mitigation.
