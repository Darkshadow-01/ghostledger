import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { getVault, screenshotsDir } from '@/lib/vault-instance';

// Evidence reflects live vault state — resolve per request, never cache.
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ filename: string }> },
) {
  const { filename } = await params;
  const noStore = { 'Cache-Control': 'no-store' };

  // Same lock gate as export/dossier/ledger: a screenshot is PII too, and
  // it stays on disk after an auto-lock (HARDENING-AUDIT.md P1-4).
  const vault = getVault();
  if (vault.isLocked()) {
    return new NextResponse('Vault is locked — unlock before viewing evidence.', {
      status: 423,
      headers: noStore,
    });
  }

  // Enforce strict UUID filename format to prevent path traversal
  if (!/^[a-f0-9-]+-[a-z_]+\.png$/i.test(filename)) {
    return new NextResponse('Invalid evidence filename format', { status: 400, headers: noStore });
  }

  const filePath = path.join(screenshotsDir, filename);

  if (!fs.existsSync(filePath)) {
    return new NextResponse('Evidence file not found', { status: 404, headers: noStore });
  }

  const fileBuffer = fs.readFileSync(filePath);
  return new NextResponse(fileBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      ...noStore,
    },
  });
}
