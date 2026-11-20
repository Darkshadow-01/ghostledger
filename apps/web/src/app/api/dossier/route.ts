import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { buildDossierModel, renderDossierHtml } from '@ghostledger/core';
import { renderPdf } from '@ghostledger/runner';
import { getVault } from '@/lib/vault-instance';
import { loadBrokerSpec } from '@/lib/broker-loader';
import { appClockNow } from '@/lib/clock';

// The dossier reflects live vault state — build per request, never cache.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const noStore = { 'Cache-Control': 'no-store' };
  const vault = getVault();
  if (vault.isLocked()) {
    return new NextResponse('Vault is locked — unlock before downloading a dossier.', {
      status: 423,
      headers: noStore,
    });
  }
  const brokerId = request.nextUrl.searchParams.get('broker');
  const spec = brokerId ? loadBrokerSpec(brokerId) : null;
  if (!spec || !vault.getBrokerRecord(spec.id)) {
    return new NextResponse('No dossier for that broker.', { status: 404, headers: noStore });
  }
  const model = buildDossierModel(vault, spec, appClockNow());
  const pdf = await renderPdf(renderDossierHtml(model));
  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${randomUUID()}-dossier.pdf"`,
      ...noStore,
    },
  });
}
