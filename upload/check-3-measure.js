(async () => {
  const W = document.querySelector('iframe').contentWindow;
  const D = W.document;
  const pu = D.querySelector('#canvas .node-pulse');
  const sw = D.querySelector('#canvas .node-switch');
  const wv = D.querySelector('#canvas .wire .w-vis');
  const lamp = D.querySelector('#canvas .node-lamp');
  const log = [];
  let lastOn = /\bon\b/.test(pu.getAttribute('class'));
  const mo = new MutationObserver(muts => {
    for (const m of muts) {
      const cls = m.target.getAttribute('class') || '';
      const on = /\bon\b/.test(cls);
      if (m.target === pu) {
        if (on !== lastOn) { lastOn = on; log.push({ t: +performance.now().toFixed(1), k: 'pu', v: on ? 1 : 0 }); }
      } else if (m.target === wv) {
        log.push({ t: +performance.now().toFixed(1), k: 'w', v: on ? 1 : 0 });
      } else if (m.target === lamp) {
        log.push({ t: +performance.now().toFixed(1), k: 'lamp', v: on ? 1 : 0 });
      }
    }
  });
  mo.observe(pu, { attributes: true, attributeFilter: ['class'] });
  if (wv) mo.observe(wv, { attributes: true, attributeFilter: ['class'] });
  mo.observe(lamp, { attributes: true, attributeFilter: ['class'] });

  /* RTT /api/command */
  const rtts = [];
  const of = W.fetch;
  W.fetch = async (...a) => {
    const t0 = performance.now();
    const r = await of(...a);
    if (String(a[0]).includes('/api/command')) rtts.push(+(performance.now() - t0).toFixed(1));
    return r;
  };

  const rs = sw.getBoundingClientRect(), cx = rs.x + rs.width / 2, cy = rs.y + rs.height / 2;
  const ev = (t, X, Y, B) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 9, isPrimary: true, button: 0, buttons: B, clientX: X, clientY: Y });
  const press = () => { sw.dispatchEvent(ev('pointerdown', cx, cy, 1)); W.dispatchEvent(ev('pointerup', cx, cy, 0)); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pressT = [];
  await sleep(1200); pressT.push(+performance.now().toFixed(1)); press();
  await sleep(1000); pressT.push(+performance.now().toFixed(1)); press();
  await sleep(1000); pressT.push(+performance.now().toFixed(1)); press();
  await sleep(1500);
  mo.disconnect();
  W.fetch = of;
  const puE = log.filter(e => e.k === 'pu'), wE = log.filter(e => e.k === 'w'), lE = log.filter(e => e.k === 'lamp');
  const iv = a => { const r = []; for (let i = 1; i < a.length; i++) r.push(+(a[i].t - a[i - 1].t).toFixed(1)); return r; };
  return JSON.stringify({
    pulseToggles: puE.length, pulseIv: iv(puE),
    wireToggles: wE.length, wireIv: iv(wE),
    lampToggles: lE.length, lampIv: iv(lE),
    pressT, rtts,
    switchFinal: sw.getAttribute('class'),
    pulseAltOk: puE.every((e, i) => i === 0 || e.v !== puE[i - 1].v),
    wireAltOk: wE.every((e, i) => i === 0 || e.v !== wE[i - 1].v),
    statSrv: D.getElementById('statSrv')?.textContent,
  });
})()
