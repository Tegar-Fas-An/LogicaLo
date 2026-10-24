/* ============================================================
   LOGIKA/LAB v2.1 — Hub sesi rangkaian (padanan index.py Python).

   - Registry Circuit di memori (LRU 80) — dipindah ke globalThis agar
     selamat dari hot-reload modul di dev server.
   - Simpanan rangkaian kini berada di BROWSER (localStorage per
     perangkat, dikelola public/lab.html). Server stateless: Prisma
     tidak lagi ditulis dan klien tidak pernah memulihkan rangkaian dari
     server (buka pertama = kanvas kosong); DB hanya sisa bacaan API daftar
     simpanan — aman
     untuk hosting serverless dengan berkas read-only.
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

/* ------- bacaan warisan (Prisma, read-only) — penulisan tak ada lagi ------- */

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

/* ---------------- registry sesi (LRU memori) ---------------- */

function touch(cid: string): void {
  const c = S.circuits.get(cid);
  if (c) {
    S.circuits.delete(cid);
    S.circuits.set(cid, c);
  }
  while (S.circuits.size > MAX_INMEMORY) {
    // eviksi: buang saja — sumber kebenaran ada di browser masing-masing
    const old = S.circuits.keys().next().value as string | undefined;
    if (old === undefined) break;
    S.circuits.delete(old);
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
  const found = cid ? await loadCircuit(cid) : null;
  if (cid && !found) {
    // Sesi tidak dikenal (proses server didaur ulang / cold start serverless /
    // restart dev): JANGAN jalankan perintah di rangkaian kosong — itu membuat
    // UI beku ("logika hancur"). Kirim tanda `lost` → klien membangun ulang
    // sesi dari snapshot browser-nya sendiri lalu mengulang perintahnya.
    return { ok: true, lost: true, events: [], hasMore: false, horizon: HORIZON_MS };
  }
  const c = found ?? createCircuit();
  const args =
    argsRaw && typeof argsRaw === 'object' && !Array.isArray(argsRaw)
      ? (argsRaw as Record<string, unknown>)
      : {};
  const res = c.runCommand(String(cmdRaw || ''), args, vlag);
  if (c.dirty) {
    // Tidak menulis DB apa pun: klien menyimpan graph ke localStorage-nya
    // sendiri begitu melihat tanda `saved` (autosave per perangkat).
    c.dirty = false;
    res.saved = true;
  }
  res.ok = true;
  res.horizon = HORIZON_MS;
  // t0 = waktu virtual AWAL batch ini (klien memakainya menjangkar event
  // pada grid pemutaran — tanpa ini batch perintah di-re-anchor ke waktu
  // respons sehingga event bisa telat ±vlag (lampu "mati sejenak") atau
  // dobel-diputar (kedip lebih cepat dari frekuensi PULSE)).
  res.t0 = c.t0;
  if (!cid || c.id !== cid) res.circuitId = c.id;
  return res;
}

export async function processTick(cidRaw: unknown): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  const c = cid ? await loadCircuit(cid) : null;
  if (cid && !c) {
    // Sesi hilang: tandai `lost` (klien akan resync; ok:true agar rantai
    // tick klien tidak mati karena lemparan jaringan palsu).
    return { ok: true, lost: true, events: [], hasMore: false, horizon: HORIZON_MS };
  }
  if (!c) return { ok: true, events: [], hasMore: false, horizon: HORIZON_MS };
  const [ev, more] = c.tick();
  return { ok: true, events: ev, hasMore: more, horizon: HORIZON_MS, t0: c.t0 };
}

/** POST /api/session — buat/pulihkan sesi (+ metadata komponen).
 *  `circuit` kosong selalu memulai rangkaian BARU (server stateless);
 *  pemulihan pekerjaan menjadi tugas browser (localStorage per perangkat). */
export async function handleSession(cidRaw: unknown): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  let c = cid ? await loadCircuit(cid) : null;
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
