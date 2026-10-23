/* LOGIKA/LAB — GET /api/components : metadata komponen (persamaan,
   invert, tabel kebenaran — dihitung server). */

import { NextResponse } from 'next/server';
import { META } from '@/lib/lab/hub';
import { noStore } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ ok: true, meta: META }, { headers: noStore });
}
