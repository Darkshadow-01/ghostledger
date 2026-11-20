import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { exportVaultBundle } from '@ghostledger/core';
import { getVault, screenshotsDir } from '@/lib/vault-instance';

// The bundle reflects live vault state — build it per request, never cache.
export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const vault = getVault();
  if (vault.isLocked()) {
    return new NextResponse('Vault is locked — unlock before exporting.', { status: 423 });
  }
  const zip = exportVaultBundle(vault, screenshotsDir);
  return new NextResponse(new Uint8Array(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${randomUUID()}-export.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}
