/* LOGIKA/LAB — GET /api/saves : daftar rangkaian tersimpan (terbaru dulu). */

import { NextResponse } from 'next/server';
import { listSaves } from '@/lib/lab/hub';
import { noStore } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const saves = await listSaves();
  return NextResponse.json({ ok: true, saves }, { headers: noStore });
}
