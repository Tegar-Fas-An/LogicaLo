/** Pembanding output diff-py vs diff-ts: laporkan perbedaan pertama per tag. */
const py = await Bun.file('/home/z/my-project/upload/diff-py.out').json();
const ts = await Bun.file('/home/z/my-project/upload/diff-ts.out').json();

function deepDiff(a: unknown, b: unknown, path: string, errs: string[], depth = 0): void {
  if (depth > 30) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      errs.push(`${path}: panjang beda ${a.length} vs ${b.length}`);
      return;
    }
    a.forEach((x, i) => deepDiff(x, b[i], `${path}[${i}]`, errs, depth + 1));
    return;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    for (const k of ka) if (!kb.includes(k)) errs.push(`${path}.${k}: hanya di PY`);
    for (const k of kb) if (!ka.includes(k)) errs.push(`${path}.${k}: hanya di TS`);
    for (const k of ka) {
      if (kb.includes(k)) {
        deepDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, errs, depth + 1);
      }
    }
    return;
  }
  if (a !== b) errs.push(`${path}: PY=${JSON.stringify(a)} TS=${JSON.stringify(b)}`);
}

if (py.length !== ts.length) {
  console.log(`JUMLAH TAG BEDA: py=${py.length} ts=${ts.length}`);
}
let bad = 0;
for (let i = 0; i < Math.min(py.length, ts.length); i++) {
  const errs: string[] = [];
  deepDiff(py[i], ts[i], py[i].tag ?? `#${i}`, errs);
  if (errs.length) {
    bad++;
    console.log(`--- ${py[i].tag} ---`);
    for (const e of errs.slice(0, 6)) console.log('  ' + e);
    if (errs.length > 6) console.log(`  …+${errs.length - 6} lagi`);
  }
}
console.log(bad === 0 ? `SAMA PERSIS (${py.length} tag dibandingkan)` : `${bad} tag berbeda`);
