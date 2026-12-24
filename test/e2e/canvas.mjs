import { open, shot } from './lib.mjs'; import { write, line, ring } from './hanzi.mjs'; import assert from 'node:assert';
const { page, ctx, errs, close } = await open({ dpr: 1 });
const ev = (f, a) => page.evaluate(f, a), M = `(await import('/src/main.js'))`;
const st = () => ev(async () => { const m = await import('/src/main.js'); return { n: m.board.objs.length, z: m.cam.z, sel: m.tools.sel?.ids.size || 0, undo: m.board.undoS.length }; });
const draw = async L => { for (const P of L) await ev(P => window.pen(P), P); };
await page.click('#toast button'); await page.waitForTimeout(400); assert.equal((await st()).n, 0);
await draw(write('监督学习', 200, 200, 44)); await draw(write('神经网络', 560, 210, 44, 5)); await draw([line([400, 235], [545, 238]), [[532, 228], [546, 238], [533, 250]]]);
await draw(write('过拟合', 300, 420, 40, 9)); await draw([ring(360, 445, 90, 45)]); await draw(write('梯度', 760, 420, 40, 3)); await draw([line([700, 270], [780, 410])]);
await page.waitForTimeout(300); console.log('drawn', await st()); await page.screenshot({ path: shot('s2') });
console.log(await ev(async () => { const m = await import('/src/main.js'), P = m.perc.analyse(); return [...P.nodes.values()].map(n => [n.id, n.objs.length, n.box.map(Math.round).join()]).concat(P.edges.map(e => e.from + '-' + e.to)); }));
// 橡皮局部擦
const n0 = (await st()).n; await page.click('[data-tool=eraser]'); await ev(P => window.pen(P), line([470, 180], [470, 300], 10, 0)); console.log('erase', n0, await st()); await page.screenshot({ path: shot('s3') });
await ev(() => document.getElementById('bUndo').click()); assert.equal((await st()).n, n0, 'one undo restores erase');
// 套选 + 移动 + 旋转
await page.click('[data-tool=lasso]'); await ev(P => window.pen(P), [...ring(360, 445, 150, 80)]); const s1 = await st(); console.log('lasso', s1); assert(s1.sel > 10);
await page.screenshot({ path: shot('s4') });
await ev(P => window.pen(P), line([360, 445], [420, 600], 12, 0)); await page.waitForTimeout(200);
const h = await ev(async () => (await import('/src/main.js')).tools.selGeo().handle); const g = await ev(async () => { const s = (await import('/src/main.js')).tools.selGeo(); return [s.x, s.y]; }); console.log('moved to', g);
const R = Math.hypot(h[0] - g[0], h[1] - g[1]); await ev(P => window.pen(P), Array.from({ length: 15 }, (_, i) => { const t = -Math.PI / 2 + i / 14 * .6; return [g[0] + R * Math.cos(t), g[1] + R * Math.sin(t)]; })); await page.waitForTimeout(200);
await page.screenshot({ path: shot('s5') }); const u = await st(); for (let i = 0; i < 2; i++) await ev(() => document.getElementById('bUndo').click()); console.log('after undo', await st(), 'before', u);
// 双指缩放（CDP 真实触摸）
const cdp = await ctx.newCDPSession(page), T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i })) });
const pinch = async (cx, cy, d0, d1) => { await T('touchStart', [[cx - d0, cy]]); await T('touchStart', [[cx - d0, cy], [cx + d0, cy]]); for (let i = 1; i <= 8; i++) { const d = d0 + (d1 - d0) * i / 8; await T('touchMove', [[cx - d, cy], [cx + d, cy]]); await page.waitForTimeout(12); } await T('touchEnd', []); await page.waitForTimeout(60); };
const z0 = (await st()).z; await pinch(360, 445, 60, 260); await page.waitForTimeout(500); console.log('pinch', z0, '->', (await st()).z, 'n', (await st()).n); await page.screenshot({ path: shot('s6') });
// 双指点按 = 撤销
const a = await st(); await T('touchStart', [[500, 500], [560, 500]]); await T('touchEnd', []); await page.waitForTimeout(100); console.log('two finger tap undo', a.n, (await st()).n);
console.log(errs.join('\n') || 'no errors'); await close();
