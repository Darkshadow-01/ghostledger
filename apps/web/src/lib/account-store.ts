import { LocalAccountStore } from '@ghostledger/core';
import { vaultDir } from './vault-instance';

/**
 * globalThis singleton for the same reason as the vault handle: Next bundles
 * each server-action module separately, so a module-scope store would fork
 * per route and an account written by one route would be invisible to the
 * next. The store is stateless (it re-reads account.json per call), so a
 * stale handle is harmless — only the fork would be.
 */
interface AccountGlobal {
  __ghostledgerAccount?: LocalAccountStore;
}
const ga = globalThis as AccountGlobal;

export function getAccountStore(): LocalAccountStore {
  if (!ga.__ghostledgerAccount) {
    ga.__ghostledgerAccount = new LocalAccountStore({ vaultDir });
  }
  return ga.__ghostledgerAccount;
}
