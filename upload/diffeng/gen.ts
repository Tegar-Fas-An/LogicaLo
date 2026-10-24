/** Generator sekuens perintah deterministik untuk differential test. */
import { writeFileSync } from 'fs';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261024);

const NODE_TYPES = ['SWITCH', 'PULSE', 'AND', 'OR', 'NOT', 'XOR', 'XNOR', 'NAND', 'NOR', 'LAMP'];
const PRESET_KEYS = ['ha', 'sr', 'mux', 'osc'] as const;
const PRESET_NODE_COUNT: Record<string, number> = { ha: 6, sr: 6, mux: 8, osc: 4 };
const PRESET_WIRE_COUNT: Record<string, number> = { ha: 6, sr: 6, mux: 8, osc: 4 };

// akun counter id persis seperti engine (new_id pakai satu counter utk n/w)
let ctr = 1;
const nodeIds: string[] = [];
const wireIds: string[] = [];
const randoms: number[] = [];

const lines: string[] = [];
const push = (o: unknown) => lines.push(JSON.stringify(o));

const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

function opAdd(): void {
  const type = pick(NODE_TYPES);
  nodeIds.push(`n${ctr++}`);
  randoms.push(rnd()); // 1 random utk delay
  const args: Record<string, unknown> = { type, x: Math.floor(rnd() * 500), y: Math.floor(rnd() * 400) };
  if (type === 'PULSE' && rnd() < 0.5) args.freq = 0.5 + Math.floor(rnd() * 40) / 10;
  if (type === 'PULSE' && rnd() < 0.3) args.duty = Math.floor(rnd() * 101);
  push({ op: 'run', cmd: 'add_node', args, vlag: 0 });
}
function opConnect(): void {
  if (nodeIds.length < 2) return;
  const from = pick(nodeIds), to = pick(nodeIds);
  const pin = Math.floor(rnd() * 3);
  wireIds.push(`w${ctr++}`);
  push({ op: 'run', cmd: 'connect', args: { from, to, pin }, vlag: rnd() < 0.3 ? Math.floor(rnd() * 800) : 0 });
}
function opToggle(): void {
  if (!nodeIds.length) return;
  push({ op: 'run', cmd: 'toggle', args: { node: pick(nodeIds) }, vlag: 0 });
}
function opTick(): void { push({ op: 'tick' }); }
function opSetFreq(): void {
  if (!nodeIds.length) return;
  const args: Record<string, unknown> = { node: pick(nodeIds), freq: 0.5 + Math.floor(rnd() * 40) / 10 };
  if (rnd() < 0.4) args.duty = Math.floor(rnd() * 101);
  push({ op: 'run', cmd: 'set_freq', args, vlag: 0 });
}
function opSetDuty(): void {
  if (!nodeIds.length) return;
  push({ op: 'run', cmd: 'set_duty', args: { node: pick(nodeIds), duty: Math.floor(rnd() * 101) }, vlag: 0 });
}
function opDelete(): void {
  if (!nodeIds.length) return;
  const id = pick(nodeIds);
  nodeIds.splice(nodeIds.indexOf(id), 1);
  push({ op: 'run', cmd: 'delete_node', args: { node: id }, vlag: 0 });
}
function opDisconnect(): void {
  if (!wireIds.length) return;
  const wid = pick(wireIds);
  wireIds.splice(wireIds.indexOf(wid), 1);
  push({ op: 'run', cmd: 'disconnect', args: { wire: wid }, vlag: 0 });
}
function opInvert(): void {
  if (!nodeIds.length) return;
  push({ op: 'run', cmd: 'invert', args: { node: pick(nodeIds) }, vlag: 0 });
}
function opRewire(): void {
  if (!wireIds.length || !nodeIds.length) return;
  push({ op: 'run', cmd: 'rewire', args: { wire: pick(wireIds), to: pick(nodeIds), pin: Math.floor(rnd() * 3) }, vlag: 0 });
}
function opMove(): void {
  if (!nodeIds.length) return;
  push({ op: 'run', cmd: 'move_node', args: { node: pick(nodeIds), x: Math.floor(rnd() * 500), y: Math.floor(rnd() * 400) }, vlag: 0 });
}
function opPreset(): void {
  const key = pick(PRESET_KEYS);
  for (let i = 0; i < PRESET_NODE_COUNT[key]; i++) randoms.push(rnd());
  nodeIds.length = 0; wireIds.length = 0;
  for (let i = 0; i < PRESET_NODE_COUNT[key]; i++) nodeIds.push(`n${ctr++}`);
  for (let i = 0; i < PRESET_WIRE_COUNT[key]; i++) wireIds.push(`w${ctr++}`);
  push({ op: 'run', cmd: 'load_preset', args: { key }, vlag: 0 });
}
function opClear(): void {
  nodeIds.length = 0; wireIds.length = 0;
  push({ op: 'run', cmd: 'clear', args: {}, vlag: 0 });
}

const OPS = [opAdd, opTick, opConnect, opToggle, opSetFreq, opSetDuty, opDelete, opDisconnect, opInvert, opRewire, opMove, opPreset, opClear];

for (let i = 0; i < 12; i++) opAdd();
for (let i = 0; i < 320; i++) {
  const r = rnd();
  let f: () => void;
  if (r < 0.30) f = opAdd;
  else if (r < 0.42) f = opTick;
  else if (r < 0.56) f = opConnect;
  else if (r < 0.64) f = opToggle;
  else if (r < 0.70) f = opSetFreq;
  else if (r < 0.74) f = opSetDuty;
  else if (r < 0.80) f = opDelete;
  else if (r < 0.84) f = opDisconnect;
  else if (r < 0.88) f = opInvert;
  else if (r < 0.92) f = opRewire;
  else if (r < 0.96) f = opMove;
  else if (r < 0.985) f = opPreset;
  else f = opClear;
  f();
}

writeFileSync('/home/z/my-project/upload/diffeng/seq.jsonl', lines.join('\n') + '\n');
writeFileSync('/home/z/my-project/upload/diffeng/randoms.json', JSON.stringify(randoms));
console.log(`steps=${lines.length} randoms=${randoms.length}`);
