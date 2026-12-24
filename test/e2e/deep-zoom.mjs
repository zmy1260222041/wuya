import { open, shot } from './lib.mjs';
const { page: p, errs, close } = await open({ dpr: 2 }); await p.click('#toast button'); await p.waitForTimeout(300);
await p.evaluate(() => window.pen(Array.from({ length: 60 }, (_, i) => [300 + i * 9, 400 + 90 * Math.sin(i / 9)])));
const out = await p.evaluate(async () => {
  const m = await import('/src/main.js'), R = await import('/src/render.js'), W = 1000, H = 700, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d', { willReadFrequently: true }), cam = m.cam; const o = m.board.objs[0], res = [];
  const C = await import('/src/camera.js'); const q = cam.clone(); q.w = W; q.h = H; const paint = () => { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); R.paint(c, o, q, 1, false); return c.getImageData(0, 0, W, H).data; };
  let next = 2; for (let step = 0; step < 60 && q.z < 9e11; step++) {
    const D = paint(), at = (x, y) => D[(y * W + x) * 4]; let b = null; // 离画面中心最近的边界像素
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if ((at(x, y) < 128) !== (at(x + 1, y) < 128) || (at(x, y) < 128) !== (at(x, y + 1) < 128)) { const d = (x - W / 2) ** 2 + (y - H / 2) ** 2; if (!b || d < b.d) b = { x, y, d }; }
    if (!b) { res.push('lost edge at ' + q.z); break; }
    if (Math.log10(q.z) >= next) { // 边界应是一条光滑曲线：逐行/逐列取交点，看二阶差分
      const vert = (() => { let n = 0; for (let x = 1; x < W; x++) for (const y of [100, 350, 600]) n += (at(x, y) < 128) !== (at(x - 1, y) < 128); return n; })(), byRow = vert >= 2, P = [];
      for (let u = 0; u < (byRow ? H : W); u++) { let f = null, n = 0; for (let v = 1; v < (byRow ? W : H); v++) { const a = byRow ? at(v - 1, u) : at(u, v - 1), z = byRow ? at(v, u) : at(u, v); if ((a < 128) !== (z < 128)) { n++; if (f === null || Math.abs(v - (byRow ? W : H) / 2) < Math.abs(f - (byRow ? W : H) / 2)) f = v - 1 + (128 - a) / (z - a || 1); } } P.push(f); }
      let mx = 0; for (let i = 8; i < P.length - 8; i++) if (P[i - 8] !== null && P[i] !== null && P[i + 8] !== null) mx = Math.max(mx, Math.abs(P[i - 8] + P[i + 8] - 2 * P[i])); res.push('z=1e' + next + ' 边缘弯折 ' + mx.toFixed(2) + 'px'); next = next === 2 ? 4 : next === 4 ? 7 : next === 7 ? 9 : 11; }
    q.zoomAt(b.x, b.y, 4); const w = q.world(b.x, b.y); Object.assign(q, w);
  }
  Object.assign(cam, { x: q.x, xl: q.xl, y: q.y, yl: q.yl, z: q.z }); m.rnd.touch(); return res;
});
console.log(out.join('\n')); await p.waitForTimeout(400); await p.screenshot({ path: shot('edge'), scale: 'css' }); console.log(await p.evaluate(async () => (await import('/src/main.js')).cam.z), errs.join('\n') || 'no errors'); await close();
