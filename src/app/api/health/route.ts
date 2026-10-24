/* LOGIKA/LAB — GET /api/health : detak jantung layanan. */

import { NextResponse } from 'next/server';
import { noStore } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { ok: true, service: 'logika-lab', engine: 'typescript', version: '2.1' },
    { headers: noStore },
  );
}
