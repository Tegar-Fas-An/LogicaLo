/* ============================================================
   LOGIKA/LAB v2.1 — Mesin simulasi gerbang logika (server-side).

   Port TypeScript 1:1 (bug-for-bug compatible) dari engine.py
   (mesin Python mini-services/logic-lab, port asli dari JS v1.3.2):
     - gerbang dievaluasi dari nilai pin masukannya (kombinasional),
     - perubahan sinyal merambat melalui kabel dengan DELAY per gerbang,
     - event tertunda dijaga nomor urut per (node, pin): perubahan lebih
       baru memusnahkan event lama (penjaga `seq` ala scheduleInput JS),
     - server TIDAK tidur: ia menghitung garis waktu (timeline) event
       secara instan hingga horizon 1500 ms lalu mengirimkannya ke
       browser untuk diputar sebagai animasi.
   Browser tidak menghitung logika apa pun — hanya merender.
   ============================================================ */

import { PRESETS } from './presets';

export const HORIZON_MS = 1500;
export const MAX_EVENTS = 800;
export const MIN_DELAY_MS = 16;

export const NAMES: Record<string, string> = {
  SWITCH: 'SAKLAR', PULSE: 'PULSE',
  AND: 'AND', OR: 'OR', NOT: 'NOT', XOR: 'XOR',
  XNOR: 'XNOR', NAND: 'NAND', NOR: 'NOR',
  LAMP: 'LAMPU',
};

/** jumlah pin masukan per tipe komponen */
export const TYPES: Record<string, number> = {
  SWITCH: 0, PULSE: 0, AND: 2, OR: 2, NOT: 1,
  XOR: 2, XNOR: 2, NAND: 2, NOR: 2, LAMP: 1,
};

const LOGIC: Record<string, (v: number[]) => number> = {
  AND: (v) => (v[0] && v[1] ? 1 : 0),
  OR: (v) => (v[0] || v[1] ? 1 : 0),
  NOT: (v) => (v[0] ? 0 : 1),
  XOR: (v) => (v[0] ^ v[1] ? 1 : 0),
  XNOR: (v) => (v[0] ^ v[1] ? 0 : 1),
  NAND: (v) => (v[0] && v[1] ? 0 : 1),
  NOR: (v) => (v[0] || v[1] ? 0 : 1),
};

const INVERT_MAP: Record<string, string> = {
  AND: 'NAND', NAND: 'AND', OR: 'NOR', NOR: 'OR',
  XOR: 'XNOR', XNOR: 'XOR',
};

export const EQ: Record<string, string> = {
  AND: 'Q = A · B', OR: 'Q = A + B', NOT: 'Q = ¬A',
  XOR: 'Q = A ⊕ B', XNOR: 'Q = ¬(A ⊕ B)',
  NAND: 'Q = ¬(A · B)', NOR: 'Q = ¬(A + B)',
};

/* ---- pembangkit pulsa (osilator) ---- */
export const PULSE_MIN_HZ = 0.5;
export const PULSE_MAX_HZ = 20.0;
export const PULSE_DEFAULT_HZ = 2.0;
export const PULSE_DEFAULT_DUTY = 50.0;

/** Jaga frekuensi pulsa pada rentang yang aman (Hz). */
export function clampFreq(f: unknown): number {
  const n = typeof f === 'number' ? f : Number(f);
  const v = Number.isFinite(n) ? n : PULSE_DEFAULT_HZ;
  return Math.min(PULSE_MAX_HZ, Math.max(PULSE_MIN_HZ, v));
}

/** Jaga duty cycle pada 0–100 (% waktu keluaran bernilai 1).
 *  0 = selalu rendah, 100 = selalu tinggi (keadaan tunak, tanpa denyut). */
export function clampDuty(d: unknown): number {
  const n = typeof d === 'number' ? d : Number(d);
  const v = Number.isFinite(n) ? n : PULSE_DEFAULT_DUTY;
  return Math.min(100.0, Math.max(0.0, v));
}

/** Kesalahan permintaan dari klien (-> HTTP 400). */
export class ApiError extends Error {}

/* ---- tipe data ---- */
export interface LabNode {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  on: boolean;
  out: number;
  inVals: number[];
  delay: number;
  inWires: Array<LabWire | null>;
  outWires: LabWire[];
  freq?: number;
  duty?: number;
}

export interface LabWire {
  id: string;
  from: string;
  to: string;
  toPin: number;
  value: number;
}

export type SimEvent =
  | { t: number; kind: 'pin'; node: string; pin: number; value: number }
  | { t: number; kind: 'out'; node: string; value: number }
  | { t: number; kind: 'wire'; wire: string; value: number }
  | { t: number; kind: 'switch'; node: string; value: number };

interface HeapItem {
  due: number;
  seq: number;
  nid: string;
  pin: number;
  val: number;
}

/** pembanding tupel Python (due, seq, nid, pin, val) */
function cmp(a: HeapItem, b: HeapItem): number {
  return (
    a.due - b.due ||
    a.seq - b.seq ||
    (a.nid < b.nid ? -1 : a.nid > b.nid ? 1 : 0) ||
    a.pin - b.pin ||
    a.val - b.val
  );
}

/** binary heap minimum (padanan heapq) */
class MinHeap {
  private a: HeapItem[] = [];
  get isEmpty(): boolean { return this.a.length === 0; }
  peek(): HeapItem | undefined { return this.a[0]; }
  push(it: HeapItem): void {
    const a = this.a;
    a.push(it);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (cmp(a[i], a[p]) < 0) { const t = a[i]; a[i] = a[p]; a[p] = t; i = p; } else break;
    }
  }
  pop(): HeapItem | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop() as HeapItem;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && cmp(a[l], a[m]) < 0) m = l;
        if (r < a.length && cmp(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        const t = a[i]; a[i] = a[m]; a[m] = t;
        i = m;
      }
    }
    return top;
  }
  clear(): void { this.a.length = 0; }
}

/* ---- utilitas koersi angka (padanan float()/int() Python) ---- */
function fnum(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

export function nodeOut(n: LabNode): Record<string, unknown> {
  const d: Record<string, unknown> = {
    id: n.id, type: n.type, label: n.label,
    x: n.x, y: n.y, on: n.on, out: n.out,
    inVals: [...n.inVals], delay: r1(n.delay),
  };
  if (n.type === 'PULSE') {
    d.freq = r2(n.freq ?? PULSE_DEFAULT_HZ);
    d.duty = r1(clampDuty(n.duty ?? PULSE_DEFAULT_DUTY));
  }
  return d;
}

export function wireOut(w: LabWire): Record<string, unknown> {
  return { id: w.id, from: w.from, to: w.to, toPin: w.toPin, value: w.value };
}

/** Satu rangkaian: topologi + antrean event simulasi. */
export class Circuit {
  id: string;
  name: string;
  nodes = new Map<string, LabNode>();
  wires = new Map<string, LabWire>();
  private ctr = 1;
  clock = 0;                 // kursor waktu simulasi absolut (ms)
  t0 = 0;                    // awal batch yang sedang diproses
  heap = new MinHeap();      // (due, seq, node_id, pin, value)
  seq = new Map<string, number>();   // "nid#pin" -> seq terbaru
  pending = new Map<string, number>(); // "nid#pin" -> due tertunda terakhir
  dirty = false;             // perlu disimpan ke DB
  /* Arsip event yang SUDAH diterapkan (jendela [clock-2500, clock]). Dipakai
     _replayOverlap: perintah yang mengubah topologi dieksekusi di exec =
     clock−vlag (masa lalu virtual), padahal mesin sudah menyimulasikan
     sampai clock — event di jendela [exec, clock] sudah di-pop sehingga
     TIDAK PERNAH merambat lewat topologi baru (kabel baru pasang PULSE →
     lampu kehilangan tepi sinyal ~vlag ms → "mati sejenak"/kedip aneh;
     hapus gerbang → nilai terasa tertahan). Arsip memungkinkan jendela itu
     di-REPLAY melalui topologi baru. */
  hist: Array<{ due: number; nid: string; pin: number; val: number }> = [];

  constructor(cid: string, name = 'Rangkaian') {
    this.id = cid;
    this.name = name;
  }

  /* ------------------------------------------------- utilitas */
  private newId(prefix: string): string {
    for (;;) {
      const nid = `${prefix}${this.ctr++}`;
      if (!this.nodes.has(nid) && !this.wires.has(nid)) return nid;
    }
  }

  private _node(nid: unknown): LabNode {
    const n = this.nodes.get(String(nid ?? ''));
    if (!n) throw new ApiError('Komponen tidak ditemukan');
    return n;
  }

  schedule(node: LabNode, pin: number, value: number, t: number): void {
    const key = `${node.id}#${pin}`;
    const pend = this.pending.get(key);
    let s: number;
    if (pend !== undefined && t <= pend + 1e-9) {
      // KOREKSI: event baru mendarat lebih awal/sama dari yang tertunda
      // → yang lama usang (politik latest-wins, mis. reset pin saat
      // disconnect/rewire). Ini satu-satunya kasus seq dinaikkan.
      s = (this.seq.get(key) ?? 0) + 1;
      this.seq.set(key, s);
    } else {
      // TRANSISI BERURUTAN (mis. denyut PULSE yang periodenya lebih
      // pendek dari delay): due lebih belakang → BIARKAN sah. Dulu seq
      // selalu dinaikkan sehingga denyut lebih rapat dari delay gerbang
      // TERSAPU SEMUA (lampu tak pernah berkedip) — bug yang diperbaiki.
      s = this.seq.get(key) ?? 0;
    }
    this.pending.set(key, t);
    this.heap.push({ due: t, seq: s, nid: node.id, pin, val: value });
  }

  private _delayOf(node: LabNode): number {
    return Math.max(MIN_DELAY_MS, node.delay);
  }

  /* ------------------------------------------------- osilator PULSE */
  /** Periode satu siklus penuh (ms) — 1000/freq. */
  private _pulsePeriodMs(node: LabNode): number {
    return 1000.0 / Math.max(PULSE_MIN_HZ, node.freq ?? PULSE_DEFAULT_HZ);
  }

  /** Durasi keluaran TINGGI (ms) = porsi duty dari periode. */
  private _pulseHighMs(node: LabNode): number {
    return (this._pulsePeriodMs(node) * clampDuty(node.duty ?? PULSE_DEFAULT_DUTY)) / 100.0;
  }

  /** Durasi keluaran RENDAH (ms) = sisa periode. */
  private _pulseLowMs(node: LabNode): number {
    return this._pulsePeriodMs(node) - this._pulseHighMs(node);
  }

  /** Durasi fase keluaran SAAT INI (ms): tinggi = duty% periode,
   *  rendah = sisanya (fase asimetris untuk duty ≠ 50%). */
  private _pulsePhaseMs(node: LabNode): number {
    return node.out === 1 ? this._pulseHighMs(node) : this._pulseLowMs(node);
  }

  /** Keadaan tunak duty 0/100 → keluaran 0/1 (tanpa denyut);
   *  null berarti osilasi normal. */
  private _pulseSteadyTarget(node: LabNode): number | null {
    const d = clampDuty(node.duty ?? PULSE_DEFAULT_DUTY);
    if (d <= 0.0) return 0;
    if (d >= 100.0) return 1;
    return null;
  }

  /** Duty 0/100: paksa keluaran ke keadaan tunak + usangkan SEMUA event
   *  osilator (seq dinaikkan). Kembalikan true bila keluaran berubah.
   *  Bila `ev` diberikan, perubahan dicatat + disebarkan ke kabel/pin
   *  tujuan (pola yang sama dengan perintah toggle saklar). */
  private _pulseEnforceSteady(node: LabNode, ev?: SimEvent[]): boolean {
    const tgt = this._pulseSteadyTarget(node);
    if (tgt === null) return false;
    const key = `${node.id}#-1`;
    this.seq.set(key, (this.seq.get(key) ?? 0) + 1);
    this.pending.delete(key);
    if (node.out !== tgt) {
      node.out = tgt;
      if (ev) {
        ev.push({ t: 0.0, kind: 'out', node: node.id, value: tgt });
        for (const w of node.outWires) {
          if (w.value !== tgt) {
            w.value = tgt;
            ev.push({ t: 0.0, kind: 'wire', wire: w.id, value: tgt });
            const tgtn = this.nodes.get(w.to);
            if (tgtn) this.schedule(tgtn, w.toPin, tgt, this.t0 + this._delayOf(tgtn));
          }
        }
      }
      return true;
    }
    return false;
  }

  /** Jadwalkan toggle keluaran berikutnya (val = lawan keluaran kini,
   *  due = durasi fase kini — tinggi/rendah sesuai duty). Event osilator
   *  memakai pin -1 (bukan pin masukan). Osilator hanya boleh punya TEPAT
   *  SATU event tertunda: setiap penjadwalan menaikkan seq sehingga SEMUA
   *  event osilator lama otomatis usang (setelah set_freq kedipan tidak
   *  dobel / tetap sesuai frekuensi baru). */
  private _schedulePulse(node: LabNode, t: number): void {
    const key = `${node.id}#-1`;
    const s = (this.seq.get(key) ?? 0) + 1;
    this.seq.set(key, s);
    this.pending.set(key, t);
    this.heap.push({ due: t, seq: s, nid: node.id, pin: -1, val: node.out === 1 ? 0 : 1 });
  }

  /** Terapkan toggle keluaran PULSE + sebarkan ke kabel, lalu jadwalkan
   *  toggle berikutnya (osilator tak pernah berhenti). Selang menuju
   *  toggle berikutnya = durasi fase BARU sesuai duty cycle. */
  private _firePulse(node: LabNode, t: number, tr: number, val: number, events: SimEvent[]): void {
    if (node.out !== val) {
      node.out = val;
      this.hist.push({ due: t, nid: node.id, pin: -1, val }); // arsip perubahan out
      events.push({ t: tr, kind: 'out', node: node.id, value: val });
      for (const w of node.outWires) {
        if (w.value !== val) {
          w.value = val;
          events.push({ t: tr, kind: 'wire', wire: w.id, value: val });
          const tgt = this.nodes.get(w.to);
          if (tgt) this.schedule(tgt, w.toPin, val, t + this._delayOf(tgt));
        }
      }
    }
    this._schedulePulse(node, t + (val === 1 ? this._pulseHighMs(node) : this._pulseLowMs(node)));
  }

  /* ------------------------------------------------- propagasi */
  /** Proses semua event sampai `until`; kembalikan [events, hasMore]. */
  advance(until: number): [SimEvent[], boolean] {
    const events: SimEvent[] = [];
    while (!this.heap.isEmpty && (this.heap.peek() as HeapItem).due <= until && events.length < MAX_EVENTS) {
      const it = this.heap.pop() as HeapItem;
      const { due: t, seq: s, nid, pin, val } = it;
      const node = this.nodes.get(nid);
      if (!node) continue;
      if ((this.seq.get(`${nid}#${pin}`) ?? 0) !== s) continue; // event usang
      if (pin === -1) {
        // event osilator PEMBANGKIT PULSA (bukan pin masukan)
        const tr = r1(Math.max(0.0, t - this.t0));
        if (node.type === 'PULSE') this._firePulse(node, t, tr, val, events);
        continue;
      }
      if (node.inVals[pin] === val) continue;
      node.inVals[pin] = val;
      this.hist.push({ due: t, nid, pin, val });   // arsip utk replay topologi
      const tr = r1(Math.max(0.0, t - this.t0));
      events.push({ t: tr, kind: 'pin', node: nid, pin, value: val });
      /* LAMP ikut dihitung: out lampu = pin masukannya. Dulu LAMP di-skip
         (continue) sehingga out lampu di mesin TIDAK PERNAH berubah oleh
         event pin — keadaan mesin basi, event 'out' lampu tak pernah ada,
         dan koreksi visual klien (resync/rekonsiliasi) kehilangan landasan. */
      const nv = node.type === 'LAMP' ? (node.inVals[0] ? 1 : 0) : LOGIC[node.type](node.inVals);
      if (nv !== node.out) {
        node.out = nv;
        this.hist.push({ due: t, nid, pin: -1, val: nv }); // arsip perubahan out
        events.push({ t: tr, kind: 'out', node: nid, value: nv });
        for (const w of node.outWires) {
          if (w.value !== nv) {
            w.value = nv;
            events.push({ t: tr, kind: 'wire', wire: w.id, value: nv });
            const tgt = this.nodes.get(w.to);
            if (tgt) this.schedule(tgt, w.toPin, nv, t + this._delayOf(tgt));
          }
        }
      }
    }
    const hasMore = !this.heap.isEmpty;
    this.clock = Math.max(this.clock, until);
    // pangkas arsip: cukup 2 jendela horizon + margin untuk replay
    if (this.hist.length > 600) {
      const cutoff = this.clock - 2 * HORIZON_MS - 250;
      this.hist = this.hist.filter((h) => h.due >= cutoff);
    }
    return [events, hasMore];
  }

  /** Sebarkan keluaran node saat ini ke semua kabelnya (t = 0). */
  private _sendOutput(node: LabNode, ev: SimEvent[]): void {
    for (const w of node.outWires) {
      if (w.value !== node.out) {
        w.value = node.out;
        ev.push({ t: 0.0, kind: 'wire', wire: w.id, value: node.out });
        const tgt = this.nodes.get(w.to);
        if (tgt) this.schedule(tgt, w.toPin, node.out, this.t0 + this._delayOf(tgt));
      }
    }
  }

  /* ------------------------------------------------- kabel */
  /** Lepas kabel; jadwalkan reset pin tujuan ke 0 (persis disconnect JS). */
  private _removeWire(w: LabWire, ev: SimEvent[]): void {
    this.wires.delete(w.id);
    const src = this.nodes.get(w.from);
    const dst = this.nodes.get(w.to);
    if (src) {
      const i = src.outWires.indexOf(w);
      if (i >= 0) src.outWires.splice(i, 1);
    }
    if (dst && dst.inWires[w.toPin] === w) {
      dst.inWires[w.toPin] = null;
      this.schedule(dst, w.toPin, 0, this.t0 + this._delayOf(dst));
    }
  }

  /** Lepas kabel tanpa reset pin tujuan (dipakai saat menghapus node). */
  private _removeWireLocal(w: LabWire): void {
    this.wires.delete(w.id);
    const src = this.nodes.get(w.from);
    if (src) {
      const i = src.outWires.indexOf(w);
      if (i >= 0) src.outWires.splice(i, 1);
    }
  }

  /* ------------------------------------------------- pembuatan node */
  addNode(type: string, x: number, y: number, label?: unknown, freq?: unknown, duty?: unknown): LabNode {
    if (!(type in TYPES)) throw new ApiError(`Tipe komponen tidak dikenal: ${type}`);
    const nIn = TYPES[type];
    const zeros = new Array<number>(nIn).fill(0);
    const node: LabNode = {
      id: this.newId('n'),
      type,
      label: (typeof label === 'string' && label) ? label : NAMES[type],
      x: Math.round(fnum(x)),
      y: Math.round(fnum(y)),
      on: false,
      out: type in LOGIC ? LOGIC[type](zeros) : 0,
      inVals: zeros,
      delay: 60 + Math.random() * 50,
      inWires: new Array<LabWire | null>(nIn).fill(null),
      outWires: [],
    };
    if (type === 'PULSE') {
      node.freq = clampFreq(freq === undefined ? PULSE_DEFAULT_HZ : freq);
      node.duty = clampDuty(duty === undefined ? PULSE_DEFAULT_DUTY : duty);
      this.nodes.set(node.id, node);
      const tgt = this._pulseSteadyTarget(node);
      if (tgt !== null) {
        node.out = tgt; // duty 0/100: mulai pada keadaan tunak
      } else {
        this._schedulePulse(node, this.t0 + this._pulsePhaseMs(node));
      }
      return node;
    }
    this.nodes.set(node.id, node);
    return node;
  }

  buildPreset(key: string): Record<string, unknown> {
    const p = PRESETS[key];
    if (!p) throw new ApiError('Preset tidak dikenal');
    this.nodes.clear();
    this.wires.clear();
    this.heap.clear();
    this.seq.clear();
    this.hist = [];              // topologi reset — arsip event basi
    const ids: string[] = [];
    for (const item of p.nodes) {
      ids.push(this.addNode(item.type, item.x, item.y, item.label).id);
    }
    for (const [a, b, pin] of p.wires) {
      const src = this.nodes.get(ids[a]);
      const dst = this.nodes.get(ids[b]);
      if (!src || !dst) continue;
      if (!(pin >= 0 && pin < dst.inVals.length)) continue;
      if (dst.inWires[pin]) this._removeWire(dst.inWires[pin] as LabWire, []);
      const w: LabWire = {
        id: this.newId('w'), from: src.id, to: dst.id,
        toPin: pin, value: src.out,
      };
      this.wires.set(w.id, w);
      src.outWires.push(w);
      dst.inWires[pin] = w;
      this.schedule(dst, pin, src.out, this.t0 + this._delayOf(dst));
    }
    this.dirty = true;
    return this.graph();
  }

  /* ------------------------------------------------- perintah */
  private _applyCommand(cmd: string, args: Record<string, unknown>): Record<string, unknown> {
    if (cmd === 'add_node') {
      const nd = this.addNode(
        String(args.type ?? ''),
        fnum(args.x, 0), fnum(args.y, 0),
        args.label, args.freq, args.duty,
      );
      this.dirty = true;
      return { node: nodeOut(nd), events: [] };
    }

    if (cmd === 'move_node') {
      const n = this._node(args.node);
      n.x = Math.round(fnum(args.x, n.x));
      n.y = Math.round(fnum(args.y, n.y));
      this.dirty = true;
      return { events: [] };
    }

    if (cmd === 'toggle') {
      const node = this._node(args.node);
      if (node.type !== 'SWITCH') throw new ApiError('Hanya saklar yang bisa dialihkan');
      node.on = !node.on;
      node.out = node.on ? 1 : 0;
      const ev: SimEvent[] = [{ t: 0.0, kind: 'switch', node: node.id, value: node.out }];
      this._sendOutput(node, ev);
      this.dirty = true;
      return { events: ev };
    }

    if (cmd === 'set_freq') {
      const node = this._node(args.node);
      if (node.type !== 'PULSE') throw new ApiError('Hanya PEMBANGKIT PULSA yang punya frekuensi');
      node.freq = clampFreq(args.freq);
      if (args.duty != null) node.duty = clampDuty(args.duty);
      const ev: SimEvent[] = [];
      if (this._pulseSteadyTarget(node) !== null) {
        // duty 0/100 → keadaan tunak; keluaran dipaksa + disebarkan
        this._pulseEnforceSteady(node, ev);
      } else {
        // event osilator lama otomatis usang (seq naik) — jadwalkan
        // ulang dari sekarang dengan durasi fase yang baru
        this._schedulePulse(node, this.t0 + this._pulsePhaseMs(node));
      }
      this.dirty = true;
      return { node: nodeOut(node), events: ev };
    }

    if (cmd === 'set_duty') {
      const node = this._node(args.node);
      if (node.type !== 'PULSE') throw new ApiError('Hanya PEMBANGKIT PULSA yang punya duty cycle');
      node.duty = clampDuty(args.duty);
      const ev: SimEvent[] = [];
      if (this._pulseSteadyTarget(node) !== null) {
        this._pulseEnforceSteady(node, ev);
      } else {
        this._schedulePulse(node, this.t0 + this._pulsePhaseMs(node));
      }
      this.dirty = true;
      return { node: nodeOut(node), events: ev };
    }

    if (cmd === 'connect') {
      const src = this._node(args.from);
      const dst = this._node(args.to);
      const pin = Math.trunc(fnum(args.pin, 0));
      if (src.id === dst.id) throw new ApiError('Tidak bisa menyambung komponen ke dirinya sendiri');
      if (!(pin >= 0 && pin < dst.inVals.length)) throw new ApiError('Pin masukan tidak valid');
      const ev: SimEvent[] = [];
      if (dst.inWires[pin]) this._removeWire(dst.inWires[pin] as LabWire, ev);
      let wid = String(args.id ?? '').trim();
      if (!wid || this.wires.has(wid)) wid = this.newId('w');
      const w: LabWire = { id: wid, from: src.id, to: dst.id, toPin: pin, value: src.out };
      this.wires.set(w.id, w);
      src.outWires.push(w);
      dst.inWires[pin] = w;
      this.schedule(dst, pin, src.out, this.t0 + this._delayOf(dst));
      this.dirty = true;
      return { wire: wireOut(w), events: ev };
    }

    if (cmd === 'disconnect') {
      const w = this.wires.get(String(args.wire ?? ''));
      if (!w) throw new ApiError('Kabel tidak ditemukan');
      const ev: SimEvent[] = [];
      this._removeWire(w, ev);
      this.dirty = true;
      return { events: ev };
    }

    if (cmd === 'rewire') {
      const w = this.wires.get(String(args.wire ?? ''));
      if (!w) throw new ApiError('Kabel tidak ditemukan');
      const nt = this._node(args.to);
      const pin = Math.trunc(fnum(args.pin, 0));
      if (!(pin >= 0 && pin < nt.inVals.length)) throw new ApiError('Pin masukan tidak valid');
      if (nt.id === w.from) throw new ApiError('Tidak bisa menyambung komponen ke dirinya sendiri');
      const ev: SimEvent[] = [];
      const oldDst = this.nodes.get(w.to);
      if (oldDst && oldDst.inWires[w.toPin] === w) {
        oldDst.inWires[w.toPin] = null;
        this.schedule(oldDst, w.toPin, 0, this.t0 + this._delayOf(oldDst));
      }
      if (nt.inWires[pin] && nt.inWires[pin] !== w) {
        this._removeWire(nt.inWires[pin] as LabWire, ev);
      }
      w.to = nt.id;
      w.toPin = pin;
      nt.inWires[pin] = w;
      this.schedule(nt, pin, w.value, this.t0 + this._delayOf(nt));
      this.dirty = true;
      return { events: ev };
    }

    if (cmd === 'delete_node') {
      const node = this._node(args.node);
      const ev: SimEvent[] = [];
      for (const w of [...node.outWires]) this._removeWire(w, ev);
      for (const inw of node.inWires) {
        if (inw) this._removeWireLocal(inw);
      }
      node.outWires = [];
      node.inWires = new Array<LabWire | null>(node.inWires.length).fill(null);
      this.nodes.delete(node.id);
      this.dirty = true;
      return { events: ev };
    }

    if (cmd === 'invert') {
      const node = this._node(args.node);
      if (node.type === 'SWITCH') {
        return this._applyCommand('toggle', { node: node.id });
      }
      const nt = INVERT_MAP[node.type];
      if (!nt) throw new ApiError('Komponen ini tidak bisa di-invert');
      const old = node.type;
      node.type = nt;
      if (node.label === NAMES[old]) node.label = NAMES[nt];
      const prev = node.out;
      node.out = LOGIC[nt](node.inVals);
      const ev: SimEvent[] = [];
      if (node.out !== prev) {
        ev.push({ t: 0.0, kind: 'out', node: node.id, value: node.out });
        this._sendOutput(node, ev);
      }
      this.dirty = true;
      return { type: nt, label: node.label, out: node.out, events: ev };
    }

    if (cmd === 'clear') {
      this.nodes.clear();
      this.wires.clear();
      this.heap.clear();
      this.seq.clear();
      this.hist = [];            // topologi reset — arsip event basi
      this.dirty = true;
      return { events: [] };
    }

    if (cmd === 'load_preset') {
      const g = this.buildPreset(String(args.key ?? ''));
      return { graph: g, events: [] };
    }

    if (cmd === 'set_graph') {
      // Ganti seluruh graph (dipakai UNDO/REDO klien). Parsing memakai
      // fromGraph agar validasi identik dengan pemulihan DB; heap & seq
      // ikut diambil dari c2 karena fromGraph menanam event osilator
      // PULSE (jangan dibuang — kalau tidak, pulsa mati setelah undo).
      const g = (args.graph as Record<string, unknown>) || {};
      const c2 = Circuit.fromGraph(this.id, this.name, g);
      this.nodes = c2.nodes;
      this.wires = c2.wires;
      this.ctr = c2.ctr;
      this.heap = c2.heap;
      this.seq = c2.seq;
      this.pending = c2.pending;
      this.hist = [];            // topologi diganti total — arsip event lama basi
      this.clock = 0;
      this.t0 = 0;
      this.dirty = true;
      // Sebarkan keluaran TERKINI ke kabel & pin tujuan: snapshot klien bisa
      // memuat nilai kabel/lampu TERTAHAN dari sisa propagasi perintah
      // terakhir (mis. saklar dibalik tepat saat sesi hilang) — tanpa ini
      // visual turunan menggantung sampai perubahan masukan berikutnya.
      // Pada snapshot konsisten: nol event sama sekali (no-op murni).
      const ev: SimEvent[] = [];
      for (const n of this.nodes.values()) this._sendOutput(n, ev);
      // SISI TUJUAN (pengaman lapis kedua): pin yang nilainya masih beda
      // dari kabelnya WAJIB disusulkan (fromGraph sudah menurunkan inVals
      // dari kabel, jadi normalnya no-op — ini melindungi jalur penukaran
      // node/kabel langsung di masa depan). Tanpa ini pin basi = gerbang
      // menghitung dari nilai hantu selamanya.
      for (const n of this.nodes.values()) {
        n.inWires.forEach((w, pin) => {
          if (w && n.inVals[pin] !== w.value) {
            this.schedule(n, pin, w.value, this.t0 + this._delayOf(n));
          }
        });
      }
      // SINKRON VISUAL KLIEN: klien membangun ulang kanvas dari snapshot-nya
      // sendiri (buildNode memakai out/inVals snapshot), sedangkan mesin kini
      // memegang keadaan yang SUDAH direkonsiliasi (pin dari kabel, gerbang
      // dihitung ulang). Kondisi yang berbeda dari snapshot wajib dikirim
      // sebagai event t=0 agar tampilan klien menyatu dengan keadaan mesin —
      // tanpa ini pin out gerbang bisa tetap gelap padahal kabel/lampunya
      // menyala (atau sebaliknya) sampai sinyal berikutnya berubah.
      const snapG = (g as { nodes?: unknown; wires?: unknown }) || {};
      const sNodes = new Map<string, { out: number; inVals: number[] }>();
      for (const ndRaw of (Array.isArray(snapG.nodes) ? snapG.nodes : []) as unknown[]) {
        const nd = (ndRaw || {}) as Record<string, unknown>;
        const id = String(nd.id ?? '');
        if (!id || sNodes.has(id)) continue;
        const ivRaw = nd.inVals;
        const iv = Array.isArray(ivRaw)
          ? ivRaw.slice(0, 8).map((v) => Math.trunc(Number(v)) || 0)
          : [];
        sNodes.set(id, { out: Math.trunc(Number(nd.out ?? 0) || 0), inVals: iv });
      }
      const sWires = new Map<string, number>();
      for (const wdRaw of (Array.isArray(snapG.wires) ? snapG.wires : []) as unknown[]) {
        const wd = (wdRaw || {}) as Record<string, unknown>;
        const id = String(wd.id ?? '');
        if (id && !sWires.has(id)) sWires.set(id, Math.trunc(Number(wd.value ?? 0) || 0));
      }
      for (const n of this.nodes.values()) {
        const sn = sNodes.get(n.id);
        if (!sn) continue;
        n.inVals.forEach((v, pin) => {
          if (sn.inVals[pin] !== undefined && sn.inVals[pin] !== v) {
            ev.push({ t: 0.0, kind: 'pin', node: n.id, pin, value: v });
          }
        });
        if (sn.out !== n.out) ev.push({ t: 0.0, kind: 'out', node: n.id, value: n.out });
      }
      for (const w of this.wires.values()) {
        const sv = sWires.get(w.id);
        if (sv === undefined || sv === w.value) continue;
        /* hindari duplikat: sweep sumber di atas mungkin sudah mengirim
           event kabel yang sama (idempoten di klien, tapi buang saja) */
        const dup = ev.some(e => e.kind === 'wire' && (e as { wire: string }).wire === w.id && e.value === w.value);
        if (!dup) ev.push({ t: 0.0, kind: 'wire', wire: w.id, value: w.value });
      }
      return { events: ev };
    }

    throw new ApiError(`Perintah tidak dikenal: ${cmd}`);
  }

  /* ------------------------------------------------- replay jendela hilang */
  /** Putar ulang event yang sudah diterapkan di jendela (exec, clock] namun
   *  tercipta SEBELUM topologi berubah — lewat TOPOLOGI BARU. Semua event
   *  bersifat penetapan nilai absolut → yang sudah terlanjur tercapai jadi
   *  no-op alami; yang sempat terlewat karena topologi lama kini merambat.
   *  Event kabel turunan dikembalikan langsung di jawaban perintah (t relatif
   *  exec) agar visual kabel klien ikut benar. */
  private _replayOverlap(exec: number, ev: SimEvent[]): void {
    if (!(this.clock > exec + 1e-9)) return;
    const dead: Array<{ due: number; nid: string; pin: number; val: number }> = [];
    const keep: Array<{ due: number; nid: string; pin: number; val: number }> = [];
    for (const h of this.hist) {
      if (h.due > exec + 1e-9 && h.due <= this.clock + 1e-9) dead.push(h);
      else keep.push(h);
    }
    this.hist = keep;
    for (const h of dead) {
      const n = this.nodes.get(h.nid);
      if (!n) continue;                      // node sudah dihapus
      if (h.pin === -1) {
        // perubahan OUT (gerbang/lampu/osilator): sebarkan ulang lewat
        // kabel topologi BARU; pin tujuan menjadwal dirinya dgn delay
        for (const w of n.outWires) {
          const tgt = this.nodes.get(w.to);
          if (!tgt) continue;
          ev.push({ t: r1(Math.max(0.0, h.due - this.t0)), kind: 'wire', wire: w.id, value: h.val });
          this.schedule(tgt, w.toPin, h.val, h.due + this._delayOf(tgt));
        }
      } else {
        // pin masukan: terapkan lagi (re-evaluasi gerbang + propagasi otomatis)
        this.schedule(n, h.pin, h.val, h.due);
      }
    }
  }

  /** Jalankan perintah + majukan simulasi satu horizon.
   *
   *  `vlag` = ketertinggalan jam VISUAL klien terhadap jam server (ms
   *  virtual, dipatok 0..HORIZON): klien masih memutar sisa jendela tick
   *  kini sebagai timer terjadwal. Perintah dieksekusi pada
   *  `clock - vlag` — titik yang SEDANG dilihat pengguna — lalu simulasi
   *  dimajukan satu horizon dari sana. Event yang sudah ditembakkan
   *  tidak mungkin tertembak ulang (sudah di-pop dari heap), jadi
   *  osilator tetap pada grid virtualnya — tanpa geser fase, tanpa
   *  dobel tembakan. */
  runCommand(cmd: string, args: Record<string, unknown>, vlag: unknown = 0): Record<string, unknown> {
    const v = typeof vlag === 'number' ? vlag : Number(vlag);
    const vl = Number.isFinite(v) ? v : 0;
    this.t0 = this.clock - Math.max(0, Math.min(HORIZON_MS, vl));
    const res = this._applyCommand(cmd, args);
    // Topologi berubah → jendela [exec, clock] yang sudah disimulasikan
    // dengan topologi LAMA wajib di-replay dengan yang BARU (lihat
    // _replayOverlap) — tanpa ini sinyal yang hilang di jendela itu membuat
    // lampu/gerbang "tertahan" atau kedip tidak sesuai frekuensi.
    if (cmd === 'connect' || cmd === 'rewire' || cmd === 'disconnect' || cmd === 'delete_node' || cmd === 'invert') {
      const replayEv = (res.events as SimEvent[]) || [];
      this._replayOverlap(this.t0, replayEv);
      res.events = replayEv;
    }
    const [ev2, more] = this.advance(this.t0 + HORIZON_MS);
    res.events = ((res.events as SimEvent[]) || []).concat(ev2);
    res.hasMore = more;
    return res;
  }

  /** Lanjutkan simulasi satu horizon berikutnya (osilator dsb.). */
  tick(): [SimEvent[], boolean] {
    this.t0 = this.clock;
    return this.advance(this.t0 + HORIZON_MS);
  }

  /* ------------------------------------------------- serialisasi */
  graph(): Record<string, unknown> {
    return {
      nodes: [...this.nodes.values()].map(nodeOut),
      wires: [...this.wires.values()].map(wireOut),
    };
  }

  /* ------------------------------------------------- pemulihan */
  static fromGraph(cid: string, name: unknown, g: unknown): Circuit {
    const c = new Circuit(cid, (typeof name === 'string' && name) || 'Rangkaian');
    const src = (g || {}) as { nodes?: unknown[]; wires?: unknown[] };
    let mx = 0;
    for (const ndRaw of src.nodes || []) {
      const nd = (ndRaw || {}) as Record<string, unknown>;
      const t = String(nd.type ?? '');
      if (!(t in TYPES)) continue;
      const nIn = TYPES[t];
      // padanan: vals = [int(v) for v in list(nd.inVals)[:n_in]] — gagal → nol semua
      let vals: number[] = [];
      if (Array.isArray(nd.inVals)) {
        const conv = (nd.inVals as unknown[]).slice(0, nIn).map((v) => Math.trunc(Number(v)));
        vals = conv.some((x) => !Number.isFinite(x)) ? [] : conv;
      }
      while (vals.length < nIn) vals.push(0);
      const nid = String(nd.id ?? '');
      if (!nid || c.nodes.has(nid)) continue;
      const node: LabNode = {
        id: nid, type: t,
        label: (typeof nd.label === 'string' && nd.label) ? nd.label : NAMES[t],
        x: Math.trunc(Number(nd.x ?? 0) || 0),
        y: Math.trunc(Number(nd.y ?? 0) || 0),
        on: !!nd.on,
        out: Math.trunc(Number(nd.out ?? 0) || 0),
        inVals: vals,
        delay: Number(nd.delay ?? 85) || 85,
        inWires: new Array<LabWire | null>(nIn).fill(null),
        outWires: [],
      };
      if (t === 'PULSE') {
        node.freq = clampFreq(nd.freq);
        node.duty = clampDuty(nd.duty);
        const tgt = c._pulseSteadyTarget(node);
        if (tgt !== null) {
          // paksa SEBELUM kabel dibangun agar nilai awal kabel
          // konsisten dengan keadaan tunak keluaran
          node.out = tgt;
        }
      } else if (t === 'SWITCH') {
        // turunkan dari `on` — snapshot tengah-propagasi bisa membawa out basi
        node.out = node.on ? 1 : 0;
      }
      // CATATAN: out LAMP & gerbang TIDAK dihitung di sini — dihitung SETELAH
      // kabel dibangun (lihat rekonciliasi di bawah), karena pin masukan yang
      // benar baru diketahui dari kabel, bukan dari snapshot.
      c.nodes.set(nid, node);
      const m = /^n(\d+)$/.exec(nid);
      if (m) mx = Math.max(mx, parseInt(m[1], 10));
    }
    for (const wdRaw of src.wires || []) {
      const wd = (wdRaw || {}) as Record<string, unknown>;
      const srcN = c.nodes.get(String(wd.from ?? ''));
      const dst = c.nodes.get(String(wd.to ?? ''));
      if (!srcN || !dst) continue;
      const pn = Number(wd.toPin ?? 0);
      if (!Number.isFinite(pn)) continue;
      const pin = Math.trunc(pn);
      if (!(pin >= 0 && pin < dst.inVals.length) || dst.inWires[pin]) continue;
      const wid = String(wd.id ?? '');
      if (!wid || c.wires.has(wid)) continue;
      const w: LabWire = {
        id: wid, from: srcN.id, to: dst.id, toPin: pin,
        /* Nilai kabel SUMBER AKAR (SWITCH/PULSE) diturunkan dari out-nya —
         out saklar deterministik dari `on`, dan snapshot klien bisa membawa
         nilai kabel basi (saklar dibalik saat sesi lost → event kabel tak
         pernah sampai). Dulu wd.value dipercaya mentah-mentah → kabel 0
         menancap di pin padahal saklar ON → "input 1, output gerbang 0". */
        value: (srcN.type === 'SWITCH' || srcN.type === 'PULSE')
          ? srcN.out
          : Math.trunc(Number(wd.value ?? srcN.out) || 0),
      };
      c.wires.set(wid, w);
      srcN.outWires.push(w);
      dst.inWires[pin] = w;
      const m = /^w(\d+)$/.exec(wid);
      if (m) mx = Math.max(mx, parseInt(m[1], 10));
    }
    c.ctr = mx + 1;

    /* ---- REKONSILIASI (sembuhkan snapshot tengah-propagasi) ----
       Snapshot dari browser (autosave 1,2 dtk / pagehide / undo-redo) bisa
       diambil DI TENGAH animasi: event kabel (t=0) sudah diterapkan klien
       tetapi event pin tujuan (t=delay 60-110 ms) belum. Hasilnya kabel
       membawa nilai BARU sementara inVals pin masih NILAI LAMA. Dulu
       inVals dipercaya apa adanya → setelah pemulihan, pin itu TIDAK PERNAH
       menerima event apa pun (sumbernya tidak berubah) → gerbang menghitung
       dari pin hantu selamanya (OR input 1 → output 0, NOT tertahan, dsb.).
       KABEL adalah sumber kebenaran nilai pin: sinyal pada pin = nilai
       kabelnya. Derive inVals dari kabel, lalu hitung ulang out LAMP/gerbang. */
    for (const n of c.nodes.values()) {
      n.inWires.forEach((w, pin) => {
        /* KABEL = sumber kebenaran pin ber-kabel; pin TANPA kabel WAJIB 0 —
         jangan pernah percaya inVals snapshot (nilai hantu): dulu pin lepas
         dipertahankan → OR/LAMPU menggantung di 1 tanpa kabel selamanya. */
        n.inVals[pin] = w ? w.value : 0;
      });
    }
    for (const n of c.nodes.values()) {
      if (n.type === 'LAMP') n.out = n.inVals[0] ? 1 : 0;
      else if (LOGIC[n.type]) n.out = LOGIC[n.type](n.inVals);
    }

    // tanam event osilator untuk semua PEMBANGKIT PULSA agar pulsa
    // langsung berdenyut setelah pemulihan DB / undo / set_graph
    // (node duty 0/100 tunak — tanpa event osilator)
    for (const n of c.nodes.values()) {
      if (n.type === 'PULSE' && c._pulseSteadyTarget(n) === null) {
        c._schedulePulse(n, c.t0 + c._pulsePhaseMs(n));
      }
    }
    return c;
  }
}

/** Metadata komponen untuk inspektur: persamaan, invert, tabel kebenaran. */
export function componentsMeta(): Record<string, unknown> {
  const truth: Record<string, number[][]> = {};
  for (const [t, nIn] of Object.entries(TYPES)) {
    if (t === 'SWITCH' || t === 'LAMP' || t === 'PULSE') continue;
    const rows: number[][] = [];
    for (let i = 0; i < 1 << nIn; i++) {
      const bits: number[] = [];
      for (let k = 0; k < nIn; k++) bits.push((i >> (nIn - 1 - k)) & 1);
      rows.push([...bits, LOGIC[t](bits)]);
    }
    truth[t] = rows;
  }
  const types: Record<string, { name: string; inputs: number }> = {};
  for (const [t, n] of Object.entries(TYPES)) types[t] = { name: NAMES[t], inputs: n };
  return { types, eq: EQ, invert: INVERT_MAP, truth };
}
