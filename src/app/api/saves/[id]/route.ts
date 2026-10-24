/* LOGIKA/LAB — DELETE /api/saves/:id : hapus rangkaian tersimpan. */

import { NextResponse } from 'next/server';
import { deleteSave } from '@/lib/lab/hub';
import { errorResponse, noStore } from '@/lib/lab/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await ctx.params;
    await deleteSave(id);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) {
    return errorResponse(e);
  }
}
