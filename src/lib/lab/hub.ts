/* ============================================================
   LOGIKA/LAB — Hub sesi rangkaian.

   - Registry Circuit di memori (LRU 80) — dipindah ke globalThis
     agar selamat dari hot-reload modul di dev server.
   - TIDAK ADA persistensi server: rangkaian disimpan per-perangkat
     di localStorage browser (key logiclab_graph_v1). Server hanya
     mesin simulasi ephemeral per sesi.
   - Semua mutasi engine sinkron (tanpa await di tengah) → atomik
     per request di Node.
   ============================================================ */

import { randomUUID } from 'crypto';
import { ApiError, Circuit, HORIZON_MS, componentsMeta } from './engine';
import { presetList } from './presets';

const MAX_INMEMORY = 80;

interface HubState {
  circuits: Map<string, Circuit>;
}

const g = globalThis as unknown as { __logicaLabHub?: HubState };
const S: HubState = g.__logicaLabHub ?? (g.__logicaLabHub = {
  circuits: new Map(),
});

export const META = componentsMeta();
export const PRESET_LIST = presetList();

/* ---------------- registry sesi (LRU memori, ephemeral) ---------------- */

function touch(cid: string): void {
  const c = S.circuits.get(cid);
  if (c) {
    S.circuits.delete(cid);
    S.circuits.set(cid, c);
  }
  while (S.circuits.size > MAX_INMEMORY) {
    const old = S.circuits.keys().next().value as string | undefined;
    if (old === undefined) break;
    S.circuits.delete(old);
  }
}

function createCircuit(): Circuit {
  const cid = randomUUID().replace(/-/g, '').slice(0, 12);
  const c = new Circuit(cid);
  S.circuits.set(cid, c);
  touch(cid);
  return c;
}

/* ---------------- pemroses permintaan ---------------- */

export async function processCommand(
  cidRaw: unknown,
  cmdRaw: unknown,
  argsRaw: unknown,
  vlag: unknown,
): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  let c = cid ? S.circuits.get(cid) : null;
  if (!c) c = createCircuit();
  const args =
    argsRaw && typeof argsRaw === 'object' && !Array.isArray(argsRaw)
      ? (argsRaw as Record<string, unknown>)
      : {};
  const res = c.runCommand(String(cmdRaw || ''), args, vlag);
  res.ok = true;
  res.horizon = HORIZON_MS;
  if (!cid || c.id !== cid) res.circuitId = c.id;
  return res;
}

export async function processTick(cidRaw: unknown): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  const c = cid ? S.circuits.get(cid) : null;
  if (!c) return { ok: true, events: [], hasMore: false, horizon: HORIZON_MS };
  const [ev, more] = c.tick();
  return { ok: true, events: ev, hasMore: more, horizon: HORIZON_MS };
}

/** POST /api/session — buat sesi ephemeral dari graph klien (per-perangkat).
 *  CID dikenal di memori → pakai ulang; jika tidak → bangun dari graph yang
 *  dikirim klien (localStorage perangkat), atau kosong bila tidak ada. */
export async function handleSession(
  cidRaw: unknown,
  graphRaw: unknown,
): Promise<Record<string, unknown>> {
  const cid = String(cidRaw || '');
  let c = cid ? S.circuits.get(cid) : null;
  if (!c) {
    const g =
      graphRaw && typeof graphRaw === 'object' && !Array.isArray(graphRaw)
        ? graphRaw
        : { nodes: [], wires: [] };
    const newCid = randomUUID().replace(/-/g, '').slice(0, 12);
    c = Circuit.fromGraph(newCid, 'Rangkaian', g);
    S.circuits.set(c.id, c);
    touch(c.id);
  }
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
  return [];
}

export async function deleteSave(_cid: string): Promise<void> {
  S.circuits.delete(_cid);
}

export { ApiError };
