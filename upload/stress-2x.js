(async () => {
  const pu = document.querySelector('#canvas .node-pulse');
  const sw = document.querySelector('#canvas .node-switch');
  const log = [];
  let lastOn = /\bon\b/.test(pu.getAttribute('class'));
  const mo = new MutationObserver(muts => {
    for (const m of muts) {
      const cls = m.target.getAttribute('class') || '';
      const on = /\bon\b/.test(cls);
      if (on !== lastOn) { lastOn = on; log.push(+performance.now().toFixed(1)); }
    }
  });
  mo.observe(pu, { attributes: true, attributeFilter: ['class'] });
  const rs = sw.getBoundingClientRect(), cx = rs.x + rs.width / 2, cy = rs.y + rs.height / 2;
  const ev = (t, X, Y, B) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 11, isPrimary: true, button: 0, buttons: B, clientX: X, clientY: Y });
  const press = () => { sw.dispatchEvent(ev('pointerdown', cx, cy, 1)); window.dispatchEvent(ev('pointerup', cx, cy, 0)); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pressT = [];
  await sleep(800);
  for (let i = 0; i < 6; i++) { pressT.push(+performance.now().toFixed(1)); press(); await sleep(120); }
  await sleep(1600);
  /* tahap 2: tekan lagi setelah pindah tempo 0.5x */
  const btn = [...document.querySelectorAll('.seg button')].find(b => b.textContent.trim() === '0.5\u00d7');
  if (btn) btn.click();
  await sleep(700);
  for (let i = 0; i < 3; i++) { pressT.push(+performance.now().toFixed(1)); press(); await sleep(300); }
  await sleep(1500);
  mo.disconnect();
  const iv = [];
  for (let i = 1; i < log.length; i++) iv.push(+(log[i] - log[i - 1]).toFixed(1));
  return JSON.stringify({ toggles: log.length, intervals: iv, pressCount: pressT.length, rtt: window.__rtt.slice(-9) });
})()
