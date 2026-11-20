import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { screenshotsDir } from '@/lib/vault-instance';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ filename: string }> },
) {
  const { filename } = await params;

  // Enforce strict UUID filename format to prevent path traversal
  if (!/^[a-f0-9-]+-[a-z_]+\.png$/i.test(filename)) {
    return new NextResponse('Invalid evidence filename format', { status: 400 });
  }

  const filePath = path.join(screenshotsDir, filename);

  if (!fs.existsSync(filePath)) {
    return new NextResponse('Evidence file not found', { status: 404 });
  }

  const fileBuffer = fs.readFileSync(filePath);
  return new NextResponse(fileBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
