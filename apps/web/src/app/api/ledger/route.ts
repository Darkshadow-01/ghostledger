import { NextResponse } from 'next/server';
import { getVault } from '@/lib/vault-instance';

// Ledger integrity reflects live vault state — build per request, never cache.
export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const vault = getVault();
  if (vault.isLocked()) {
    return NextResponse.json(
      { error: 'Vault is locked.' },
      { status: 423, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const result = vault.verifyLedgerChain();
  // Counts + hashes only: audit details never leave the vault.
  return NextResponse.json(
    {
      ok: result.ok,
      entries: result.entries.length,
      firstBrokenId: result.firstBrokenId ?? null,
      tipHash: result.tipHash,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
