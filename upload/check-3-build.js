(async () => {
  const W = document.querySelector('iframe').contentWindow;
  const D = W.document;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ev = (t, X, Y, B) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 9, isPrimary: true, button: 0, buttons: B, clientX: X, clientY: Y });

  /* BERSIHKAN dua langkah */
  const btn = txt => [...D.querySelectorAll('button')].find(b => b.textContent.trim() === txt);
  btn('BERSIHKAN').click();
  await sleep(120);
  btn('YAKIN?').click();
  await sleep(700);

  /* taruh komponen via drag palet → kanvas */
  const palItem = name => [...D.querySelectorAll('.pal-item')].find(p => p.textContent.includes(name));
  async function place(name, x, y) {
    const it = palItem(name);
    if (!it) throw new Error('palet tidak ada: ' + name);
    const r = it.getBoundingClientRect();
    const sx = r.x + r.width / 2, sy = r.y + r.height / 2;
    it.dispatchEvent(ev('pointerdown', sx, sy, 1));
    await sleep(70);
    W.dispatchEvent(ev('pointermove', (sx + x) / 2, (sy + y) / 2, 1));
    await sleep(70);
    W.dispatchEvent(ev('pointermove', x, y, 1));
    await sleep(70);
    W.dispatchEvent(ev('pointerup', x, y, 0));
    await sleep(600);
  }
  await place('PULSE', 620, 210);
  await place('LAMPU', 850, 215);
  await place('SAKLAR', 380, 430);

  /* kabel PULSE.out → LAMPU.in (drag pin ke pin) */
  async function wire(fromSel, toSel) {
    const f = D.querySelector(fromSel + ' .pin.out');
    const t = D.querySelector(toSel + ' .pin.in');
    if (!f || !t) throw new Error('pin tidak ketemu: ' + fromSel + '->' + toSel);
    const fr = f.getBoundingClientRect(), tr = t.getBoundingClientRect();
    const fx = fr.x + fr.width / 2, fy = fr.y + fr.height / 2;
    const tx = tr.x + tr.width / 2, ty = tr.y + tr.height / 2;
    f.dispatchEvent(ev('pointerdown', fx, fy, 1));
    await sleep(70);
    W.dispatchEvent(ev('pointermove', (fx + tx) / 2, (fy + ty) / 2, 1));
    await sleep(70);
    W.dispatchEvent(ev('pointermove', tx, ty, 1));
    await sleep(70);
    W.dispatchEvent(ev('pointerup', tx, ty, 0));
    await sleep(600);
  }
  await wire('.node-pulse', '.node-lamp');

  return JSON.stringify({
    nodes: D.querySelectorAll('.node').length,
    wires: D.querySelectorAll('.wire').length,
    stat: D.getElementById('statCounts')?.textContent,
    pulseOn: D.querySelector('.node-pulse')?.className,
    lampEmptyGone: !D.querySelector('.node-lamp .pin.in.empty'),
  });
})()
