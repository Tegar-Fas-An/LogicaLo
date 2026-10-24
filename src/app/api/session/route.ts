/* LOGIKA/LAB — POST /api/session : buat sesi rangkaian ephemeral. */

import { NextResponse } from 'next/server';
import { handleSession } from '@/lib/lab/hub';
import { errorResponse, noStore, readJsonBody } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await readJsonBody(req);
    const res = await handleSession(body.circuit, body.graph);
    return NextResponse.json(res, { headers: noStore });
  } catch (e) {
    return errorResponse(e);
  }
}
