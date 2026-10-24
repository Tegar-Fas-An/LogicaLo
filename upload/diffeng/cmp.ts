/** Pembanding output py.out vs ts.out — deep compare toleransi numerik. */
import { readFileSync } from 'fs';

const A = readFileSync('/home/z/my-project/upload/diffeng/py.out', 'utf8').split('\n').filter(Boolean);
const B = readFileSync('/home/z/my-project/upload/diffeng/ts.out', 'utf8').split('\n').filter(Boolean);
const seq = readFileSync('/home/z/my-project/upload/diffeng/seq.jsonl', 'utf8').split('\n').filter(Boolean);

if (A.length !== B.length) {
  console.log(`JUMLAH BARIS BEDA: py=${A.length} ts=${B.length}`);
  process.exit(1);
}

let mismatches = 0;
const TOL = 1e-9;

function eq(a: unknown, b: unknown, path: string): string | null {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Object.is(a, b)) return null;
    if (Math.abs(a - b) <= TOL * Math.max(1, Math.abs(a), Math.abs(b))) return null;
    return `${path}: ${a} vs ${b}`;
  }
  if (a === null || b === null || a === undefined || b === undefined) {
    return (a ?? null) === (b ?? null) ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: len ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const r = eq(a[i], b[i], `${path}[${i}]`);
      if (r) return r;
    }
    return null;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort(), kb = Object.keys(b as object).sort();
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) {
      return `${path}: keys [${ka}] vs [${kb}]`;
    }
    for (const k of ka) {
      const r = eq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (r) return r;
    }
    return null;
  }
  return a === b ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

let errPy = 0, errTs = 0;
for (let i = 0; i < A.length; i++) {
  try {
    const ra = JSON.parse(A[i]), rb = JSON.parse(B[i]);
    if ('__error__' in ra) errPy++;
    if ('__error__' in rb) errTs++;
    const r = eq(ra, rb, `#${i}`);
    if (r) {
      mismatches++;
      if (mismatches <= 8) {
        console.log(`BEDA di step ${i} (${JSON.stringify(seq[i]).slice(0, 120)}):`);
        console.log('  ' + r);
        console.log('  py: ' + A[i].slice(0, 300));
        console.log('  ts: ' + B[i].slice(0, 300));
      }
    }
  } catch (e) {
    mismatches++;
    console.log(`GAGAL PARSE step ${i}: ${e}`);
  }
}
console.log(`baris=${A.length} mismatch=${mismatches} errorPy=${errPy} errorTs=${errTs}`);
console.log(mismatches === 0 && errPy === errTs ? 'HASIL: IDENTIK ✅' : 'HASIL: ADA PERBEDAAN ❌');
