/* LOGIKA/LAB — GET /api/presets : daftar rangkaian contoh. */

import { NextResponse } from 'next/server';
import { PRESET_LIST } from '@/lib/lab/hub';
import { noStore } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ ok: true, presets: PRESET_LIST }, { headers: noStore });
}
