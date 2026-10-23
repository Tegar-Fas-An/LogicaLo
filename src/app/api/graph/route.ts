/* LOGIKA/LAB — GET /api/graph?circuit=<id> : ambil graph tersimpan versi
   lama dari DB (read-only) untuk impor satu kali ke localStorage perangkat
   baru. Server tidak lagi menulis simpanan apa pun. */

import { NextResponse } from 'next/server';
import { getCircuitGraph } from '@/lib/lab/hub';
import { noStore } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const cid = new URL(req.url).searchParams.get('circuit') || '';
  const row = cid ? await getCircuitGraph(cid) : null;
  if (!row) {
    return NextResponse.json({ ok: false, error: 'Tidak ditemukan' }, { status: 404, headers: noStore });
  }
  return NextResponse.json({ ok: true, name: row.name, graph: row.graph }, { headers: noStore });
}
