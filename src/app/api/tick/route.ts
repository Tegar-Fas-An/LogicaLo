/* LOGIKA/LAB — POST /api/tick : lanjutkan simulasi satu horizon (osilator dsb.). */

import { NextResponse } from 'next/server';
import { processTick } from '@/lib/lab/hub';
import { errorResponse, noStore, readJsonBody } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await readJsonBody(req);
    const res = await processTick(body.circuit);
    return NextResponse.json(res, { headers: noStore });
  } catch (e) {
    return errorResponse(e);
  }
}
