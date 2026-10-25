/* LOGIKA/LAB — definisi rangkaian contoh (port dari presets.py / PRESETS versi JS). */

export interface PresetNode {
  type: string;
  x: number;
  y: number;
  label?: string;
}

export interface Preset {
  name: string;
  nodes: PresetNode[];
  wires: Array<[number, number, number]>;
}

export const PRESETS: Record<string, Preset> = {
  ha: {
    name: 'Half Adder',
    nodes: [
      { type: 'SWITCH', x: 0, y: 30, label: 'A' },
      { type: 'SWITCH', x: 0, y: 170, label: 'B' },
      { type: 'XOR', x: 250, y: 40 },
      { type: 'AND', x: 250, y: 180 },
      { type: 'LAMP', x: 470, y: 45, label: 'JUMLAH' },
      { type: 'LAMP', x: 470, y: 185, label: 'CARRY' },
    ],
    wires: [
      [0, 2, 0], [1, 2, 1], [0, 3, 0], [1, 3, 1], [2, 4, 0], [3, 5, 0],
    ],
  },
  sr: {
    name: 'SR Latch',
    nodes: [
      { type: 'SWITCH', x: 0, y: 20, label: 'S' },
      { type: 'SWITCH', x: 0, y: 240, label: 'R' },
      { type: 'NOR', x: 260, y: 190 },
      { type: 'NOR', x: 260, y: 40 },
      { type: 'LAMP', x: 480, y: 195, label: 'Q' },
      { type: 'LAMP', x: 480, y: 45, label: "Q'" },
    ],
    wires: [
      [1, 2, 0], [3, 2, 1], [0, 3, 0], [2, 3, 1], [2, 4, 0], [3, 5, 0],
    ],
  },
  mux: {
    name: 'MUX 2→1',
    nodes: [
      { type: 'SWITCH', x: 0, y: 20, label: 'A' },
      { type: 'SWITCH', x: 0, y: 150, label: 'B' },
      { type: 'SWITCH', x: 0, y: 330, label: 'S' },
      { type: 'NOT', x: 200, y: 340 },
      { type: 'AND', x: 370, y: 20 },
      { type: 'AND', x: 370, y: 160 },
      { type: 'OR', x: 530, y: 90 },
      { type: 'LAMP', x: 660, y: 95, label: 'KELUARAN' },
    ],
    wires: [
      [0, 4, 0], [2, 4, 1], [1, 5, 0], [2, 3, 0], [3, 5, 1],
      [4, 6, 0], [5, 6, 1], [6, 7, 0],
    ],
  },
  osc: {
    name: 'Osilator Denyut',
    nodes: [
      { type: 'NOT', x: 0, y: 60 },
      { type: 'NOT', x: 190, y: 60 },
      { type: 'NOT', x: 380, y: 60 },
      { type: 'LAMP', x: 540, y: 65, label: 'KELUARAN' },
    ],
    wires: [
      [0, 1, 0], [1, 2, 0], [2, 0, 0], [2, 3, 0],
    ],
  },
  fa: {
    name: 'Full Adder',
    nodes: [
      { type: 'SWITCH', x: 0, y: 30, label: 'A' },
      { type: 'SWITCH', x: 0, y: 170, label: 'B' },
      { type: 'SWITCH', x: 0, y: 310, label: 'CIN' },
      { type: 'XOR', x: 250, y: 35 },
      { type: 'XOR', x: 460, y: 105 },
      { type: 'AND', x: 250, y: 245 },
      { type: 'AND', x: 460, y: 245 },
      { type: 'OR', x: 640, y: 245 },
      { type: 'LAMP', x: 680, y: 105, label: 'JUMLAH' },
      { type: 'LAMP', x: 680, y: 255, label: 'CARRY' },
    ],
    wires: [
      [0, 3, 0], [1, 3, 1], [3, 4, 0], [2, 4, 1],
      [0, 5, 0], [1, 5, 1], [3, 6, 0], [2, 6, 1],
      [5, 7, 0], [6, 7, 1], [4, 8, 0], [7, 9, 0],
    ],
  },
  dlat: {
    name: 'D Latch',
    nodes: [
      { type: 'SWITCH', x: 0, y: 30, label: 'D' },
      { type: 'SWITCH', x: 0, y: 240, label: 'EN' },
      { type: 'NOT', x: 200, y: 40 },
      { type: 'AND', x: 380, y: 40 },
      { type: 'AND', x: 380, y: 190 },
      { type: 'NOR', x: 560, y: 190 },
      { type: 'NOR', x: 560, y: 40 },
      { type: 'LAMP', x: 760, y: 45, label: "Q'" },
      { type: 'LAMP', x: 760, y: 195, label: 'Q' },
    ],
    wires: [
      [0, 2, 0],
      [0, 3, 0], [1, 3, 1], [2, 4, 0], [1, 4, 1],
      [4, 5, 0], [6, 5, 1], [3, 6, 0], [5, 6, 1],
      [6, 7, 0], [5, 8, 0],
    ],
  },
  hsub: {
    name: 'Half Subtractor',
    nodes: [
      { type: 'SWITCH', x: 0, y: 30, label: 'A' },
      { type: 'SWITCH', x: 0, y: 170, label: 'B' },
      { type: 'XOR', x: 250, y: 40 },
      { type: 'NOT', x: 250, y: 260 },
      { type: 'AND', x: 440, y: 150 },
      { type: 'LAMP', x: 680, y: 45, label: 'SELISIH' },
      { type: 'LAMP', x: 680, y: 155, label: 'BORROW' },
    ],
    wires: [
      [0, 2, 0], [1, 2, 1], [0, 3, 0],
      [3, 4, 0], [1, 4, 1], [2, 5, 0], [4, 6, 0],
    ],
  },
};

/** Daftar preset ringkas untuk klien: key -> {name}. */
export function presetList(): Record<string, { name: string }> {
  const out: Record<string, { name: string }> = {};
  for (const [k, p] of Object.entries(PRESETS)) out[k] = { name: p.name };
  return out;
}
