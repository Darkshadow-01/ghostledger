import path from 'node:path';
import os from 'node:os';
import { Vault } from '@ghostledger/core';

export const vaultDir = process.env.GHOSTLEDGER_VAULT_PATH ?? path.join(os.homedir(), '.ghostledger');
export const screenshotsDir = path.join(vaultDir, 'screenshots');

/**
 * The singleton lives on globalThis, not module scope: Next bundles server
 * code per route, so a module-level variable would give every route (and
 * every dev re-instantiation) its own vault handle — an unlock in one route
 * would be invisible to the others. globalThis is shared within the process,
 * so lock state is consistent everywhere and survives module replacement.
 */
interface VaultGlobal {
  __ghostledgerVault?: Vault;
}
const gv = globalThis as VaultGlobal;

export function getVault(): Vault {
  if (!gv.__ghostledgerVault) {
    gv.__ghostledgerVault = new Vault({
      vaultDir,
      autoLockMinutes: 15,
    });
  }
  return gv.__ghostledgerVault;
}

/**
 * Drops the singleton handle (e.g. after a wipe or between test runs).
 * The next getVault() builds a fresh instance — lock state and file
 * handles are never carried over.
 */
export function resetVaultInstance(): void {
  gv.__ghostledgerVault?.lock();
  delete gv.__ghostledgerVault;
}
