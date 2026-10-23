/* ============================================================
   LOGIKA/LAB v2.1 — Hub sesi rangkaian (padanan index.py Python).

   - Registry Circuit di memori (LRU 80) — dipindah ke globalThis agar
     selamat dari hot-reload modul di dev server.
   - Persistensi autosave via Prisma (SQLite) — BEST-EFFORT: kegagalan
     DB (mis. sistem berkas read-only pada hosting serverless) tidak
     boleh merusak pengalaman; simulasi tetap hidup di memori.
   - Semua mutasi engine sinkron (tanpa await di tengah) → atomik per
     request di Node; `inflight` mendedup pemuatan DB bersamaan.
   ============================================================ */

import { randomUUID } from 'crypto';
import { db } from '@/lib/db';
import { ApiError, Circuit, HORIZON_MS, componentsMeta } from './engine';
import { presetList } from './presets';

const MAX_INMEMORY = 80;

interface HubState {
  circuits: Map<string, Circuit>;
  inflight: Map<string, Promise<Circuit | null>>;
}

const g = globalThis as unknown as { __logicaLabHub?: HubState };
const S: HubState = g.__logicaLabHub ?? (g.__logicaLabHub = {
  circuits: new Map(),
  inflight: new Map(),
});

export const META = componentsMeta();
export const PRESET_LIST = presetList();

/* ---------------- persistensi (Prisma, best-effort) ---------------- */

async function storeSave(cid: string, name: string, graphObj: unknown): Promise<void> {
  const payload = JSON.stringify(graphObj);
  const nm = name || 'Rangkaian';
  await db.labCircuit.upsert({
    where: { id: cid },
    create: { id: cid, name: nm, graph: payload },
    update: { name: nm, graph: payload },
  });
}

async function storeLoad(cid: string): Promise<{ name: string; graph: unknown } | null> {
  const row = await db.labCircuit.findUnique({ where: { id: cid } });
  if (!row) return null;
  try {
    return { name: row.name, graph: JSON.parse(row.graph) };
  } catch {
    return null;
  }
}

async function storeList(limit = 60): Promise<Array<{ id: string; name: string; updated: string; bytes: number }>> {
  const rows = await db.labCircuit.findMany({
    orderBy: { updated: 'desc' },
    take: Math.trunc(limit) || 60,
  });
  return rows.map((r) => ({ id: r.id, name: r.name, updated: r.updated.toISOString(), bytes: r.graph.length }));
}

async function storeDelete(cid: string): Promise<void> {
  await db.labCircuit.deleteMany({ where: { id: cid } });
}

/** id rangkaian yang paling akhir diperbarui (null bila kosong/gagal). */
async function storeLatestId(): Promise<string | null> {
  try {
    const row = await db.labCircuit.findFirst({ orderBy: { updated: 'desc' }, select: { id: true } });
    return row ? row.id : null;
  } catch (e) {
    console.error('[logic-lab] storeLatestId gagal:', e);
    return null;
  }
}

/* ---------------- registry sesi (LRU memori) ---------------- */

function touch(cid: string): void {
  const c = S.circuits.get(cid);
  if (c) {
    S.circuits.delete(cid);
    S.circuits.set(cid, c);
  }
  while (S.circuits.size > MAX_INMEMORY) {
    const old = S.circuits.keys().next().value as string | undefined;
    if (old === undefined) break;
    const oc = S.circuits.get(old);
    S.circuits.delete(old);
    if (oc && oc.dirty) {
      // eviksi: simpan dulu (fire-and-forget, best-effort)
      storeSave(oc.id, oc.name, oc.graph()).catch((e) =>
        console.error('[logic-lab] simpan saat eviksi gagal:', e),
      );
    }
  }
}

async function loadCircuit(cid: string): Promise<Circuit | null> {
  const mem = S.circuits.get(cid);
  if (mem) {
    touch(cid);
    return mem;
  }
  const existing = S.inflight.get(cid);
  if (existing) return existing;
  const p = (async () => {
    try {
      const row = await storeLoad(cid); // galat DB -> lempar (HTTP 500, paritas Python)
      if (!row) return null;
      const c = Circuit.fromGraph(cid, row.name, row.graph);
      S.circuits.set(cid, c);
      touch(cid);
      return c;
    } finally {
      S.inflight.delete(cid);
    }
  })();
  S.inflight.set(cid, p);
  return p;
}

function createCircuit(): Circuit {
  const cid = randomUUID().replace(/-/g, '').slice(0, 12);
  const c = new Circuit(cid);
  S.circuits.set(cid, c);
  touch(cid);
  storeSave(cid, c.name, c.graph()).catch((e) =>
    console.error('[logic-lab] simpan awal gagal:', e),
  );
  return c;
}

/* ---------------- pemroses permintaan (padanan index.py) ---------------- */

export async function processCommand(
  cidRaw: unknown,
  cmdRaw: unknown,
  argsRaw: unknown,
  vlag: unknown,
): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  let c = cid ? await loadCircuit(cid) : null;
  if (!c) c = createCircuit();
  const args =
    argsRaw && typeof argsRaw === 'object' && !Array.isArray(argsRaw)
      ? (argsRaw as Record<string, unknown>)
      : {};
  const res = c.runCommand(String(cmdRaw || ''), args, vlag);
  if (c.dirty) {
    try {
      const snapshot = c.graph();
      await storeSave(c.id, c.name, snapshot);
      c.dirty = false;
      res.saved = true;
    } catch (e) {
      // autosave gagal (mis. FS read-only di serverless) — simulasi tetap
      // hidup di memori; dirty dibiarkan agar percobaan ulang di perintah
      // berikutnya.
      console.error('[logic-lab] autosave gagal:', e);
    }
  }
  res.ok = true;
  res.horizon = HORIZON_MS;
  if (!cid || c.id !== cid) res.circuitId = c.id;
  return res;
}

export async function processTick(cidRaw: unknown): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  const c = cid ? await loadCircuit(cid) : null;
  if (!c) return { ok: true, events: [], hasMore: false, horizon: HORIZON_MS };
  const [ev, more] = c.tick();
  return { ok: true, events: ev, hasMore: more, horizon: HORIZON_MS };
}

/** POST /api/session — buat/pulihkan sesi (+ metadata komponen).
 *  Perilaku baru vs Python: `circuit` kosong pada perangkat baru akan
 *  memulihkan rangkaian yang TERAKHIR dipakai (bukan selalu kosong baru)
 *  sehingga pengguna lanjut kerja dari perangkat mana pun. */
export async function handleSession(cidRaw: unknown): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  let c = cid ? await loadCircuit(cid) : null;
  if (!c && !cid) {
    const latest = await storeLatestId();
    if (latest) c = await loadCircuit(latest);
  }
  if (!c) c = createCircuit();
  return {
    ok: true,
    circuitId: c.id,
    name: c.name,
    graph: c.graph(),
    meta: META,
    presets: PRESET_LIST,
  };
}

export async function listSaves(): Promise<Array<Record<string, unknown>>> {
  try {
    return await storeList();
  } catch (e) {
    console.error('[logic-lab] list saves gagal:', e);
    return [];
  }
}

export async function deleteSave(cid: string): Promise<void> {
  try {
    await storeDelete(cid);
    S.circuits.delete(cid);
  } catch (e) {
    console.error('[logic-lab] hapus save gagal:', e);
  }
}

export { ApiError };
