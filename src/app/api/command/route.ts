/* LOGIKA/LAB — POST /api/command : jalankan perintah simulasi,
   kembalikan timeline event (+vlag: eksekusi di titik yang dilihat user). */

import { NextResponse } from 'next/server';
import { processCommand } from '@/lib/lab/hub';
import { errorResponse, noStore, readJsonBody } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await readJsonBody(req);
    const res = await processCommand(body.circuit, body.cmd, body.args, body.vlag);
    return NextResponse.json(res, { headers: noStore });
  } catch (e) {
    return errorResponse(e);
  }
}
