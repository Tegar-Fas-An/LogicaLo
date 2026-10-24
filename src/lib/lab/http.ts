/* LOGIKA/LAB — utilitas HTTP route handler (padanan _send/_json_body index.py). */

import { NextResponse } from 'next/server';
import { ApiError } from './engine';

export const noStore = { 'Cache-Control': 'no-store' } as const;

/** Body JSON objek; kosong -> {}; rusak/bukan objek -> ApiError 400. */
export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  let obj: unknown;
  try {
    const txt = await req.text();
    obj = txt ? JSON.parse(txt) : {};
  } catch {
    throw new ApiError('Body JSON tidak valid');
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    throw new ApiError('Body JSON harus berupa objek');
  }
  return obj as Record<string, unknown>;
}

/** ApiError -> 400; lainnya -> 500 (pesan identik dengan server Python). */
export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ApiError) {
    return NextResponse.json({ ok: false, error: e.message }, { status: 400, headers: noStore });
  }
  console.error('[logic-lab]', e);
  return NextResponse.json(
    { ok: false, error: 'Kesalahan server internal' },
    { status: 500, headers: noStore },
  );
}
