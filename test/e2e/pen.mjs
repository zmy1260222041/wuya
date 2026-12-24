// 手感：点、快速一甩、手掌误触、画到一半换工具、打完字回来画、放大到选中的东西里面再套选。
// 只用画布和工具环，不依赖面板，界面改版不影响这里。
import { open, shot } from './lib.mjs'; import { ring } from './hanzi.mjs'; import assert from 'node:assert';
const PX = () => { window.px = (n, x, y, p = .4, type = 'pen', id = 7) => document.getElementById('stage').dispatchEvent(new PointerEvent('pointer' + n, { pointerId: id, pointerType: type, clientX: x, clientY: y, pressure: p, button: n === 'move' ? -1 : 0, buttons: n === 'up' ? 0 : 1, bubbles: true, cancelable: true, isPrimary: true })); window.wait = ms => new Promise(r => setTimeout(r, ms)); };
const job = async (name, f, o = {}) => {
  const { page, errs, close } = await open(o); try { await page.click('#toast button'); await page.waitForTimeout(400); await page.evaluate(PX); await f(page, (f, a) => page.evaluate(new Function('a', `return import('/src/main.js').then(m => (${f})(m, a))`), a)); } catch (e) { errs.push('T ' + e.message); }
  await page.screenshot({ path: shot(name) }); console.log(name, errs.join('\n') || 'ok'); await close(); return !errs.length;
};
const at = (x, y, z) => `m => { m.cam.set({ x: ${x}, xl: 0, y: ${y}, yl: 0, z: ${z} }); m.rnd.touch(); return wait(150); }`, st = 'm => ({ n: m.board.objs.length, z: m.cam.z, sel: m.tools.sel ? [...m.tools.sel.ids].map(i => m.board.objs.findIndex(o => o.id === i)) : null })';
const ok = await Promise.all([
  job('p1', async (p, M) => { // 点：抬笔后还在，跟压感走；缩小后也不变成圆圈标记
    const dots = []; for (const size of [1.2, 2.4, 3.6]) for (const [i, hard] of [.02, .8].entries()) dots.push([400 + size * 60, 300 + i * 60, size, hard]);
    for (const [x, y, size, hard] of dots) { await M('(m, s) => m.tools.set("size", s)', size); await p.evaluate(async ([x, y, h]) => { px('down', x, y, .02); await wait(12); px('move', x + .2, y, h); await wait(12); px('move', x + .3, y, h); px('up', x + .3, y, 0); }, [x, y, hard]); }
    await p.waitForTimeout(150);
    const wide = await M('m => m.board.objs.map(o => o.bb[2] - o.bb[0])'); console.log('  点的宽度', wide.map(v => v.toFixed(2)).join(' '));
    dots.forEach(([, , size, hard], i) => { assert(wide[i] >= size * .95, `点比笔还细 ${size} ${wide[i]}`); if (hard > .5) assert(wide[i] > wide[i - 1] * 1.15, '用力点的点应该更大'); });
    const dark = () => M(`(m, L) => { const c = m.rnd.view.getContext('2d'); return L.map(([x, y]) => { const q = c.getImageData(x * 2 - 4, y * 2 - 4, 9, 9).data; let v = 255; for (let i = 0; i < q.length; i += 4) v = Math.min(v, q[i]); return v; }); }`, dots);
    for (const v of await dark()) assert(v < 110, '抬笔后点不见了 ' + v);
    for (const z of [1.02, .5, .2, .1]) { await M(`m => { m.cam.z = ${z}; m.rnd.touch(); return wait(150); }`); assert.equal(await M('m => m.rnd.beacons.length'), 0, `缩到 ${z} 时普通的点变成了圆圈标记`); }
    await M('m => { m.cam.z = .02; m.rnd.touch(); return wait(150); }'); assert(await M('m => m.rnd.beacons.length') > 0, '真正看不清时还是要有标记');
  }, { dpr: 2 }),
  job('p2', async (p, M) => { // 快速一甩：成稿的末端就在抬笔的地方
    for (const [type, step] of [['touch', 16], ['touch', 40], ['mouse', 40], ['pen', 12], ['pen', 30]]) for (const same of [true, false]) {
      const x1 = 200 + step * 10, off = await M(`async (m, [type, step, x1, same]) => { m.cfg.finger = 'draw'; px('down', 200, 400, .4, type, 3); for (let i = 1; i <= 10; i++) { await wait(8); px('move', 200 + i * step, 400, .5, type, 3); } px('up', same ? x1 : x1 + 7, 400, 0, type, 3); const o = m.board.objs.at(-1), n = o.pts.length; return m.cam.sx(o.x, o.xl) + o.pts[n - 3] - (same ? x1 : x1 + 7); }`, [type, step, x1, same]);
      assert(Math.abs(off) < .01, `${type} 每次 ${step}px，末端差 ${off.toFixed(1)}px`);
    }
  }),
  job('p3', async (p, M) => { // 手掌：刚抬笔时弹两下不撤销不缩放；真正的双指轻点仍然撤销，双指张开仍然缩放
    const line = y => p.evaluate(y => window.pen([[300, y], [350, y + 5], [420, y]]), y), hand = (gap, dx, hold) => p.evaluate(async ([gap, dx, hold]) => { await wait(gap); px('down', 600, 600, .3, 'touch', 21); await wait(30); px('down', 660, 610, .3, 'touch', 22); await wait(20); px('move', 600 - dx, 601, .3, 'touch', 21); px('move', 660 + dx, 611, .3, 'touch', 22); await wait(hold); px('up', 600 - dx, 601, 0, 'touch', 21); px('up', 660 + dx, 611, 0, 'touch', 22); await wait(60); }, [gap, dx, hold]);
    await line(200); await line(260); await hand(60, 2, 50); let s = await M(st); assert.deepEqual([s.n, s.z], [2, 1], '手掌弹一下：笔迹和缩放都不该变 ' + JSON.stringify(s));
    await line(320); await p.evaluate(async () => { await wait(700); px('down', 600, 600, .3, 'touch', 31); await wait(15); px('down', 640, 600, .3, 'touch', 32); await wait(15); px('move', 646, 600, .3, 'touch', 32); await wait(10); });
    assert.equal((await M(st)).z, 1, '手掌先落下时不该缩放'); await line(380); await p.evaluate(() => { px('up', 600, 600, 0, 'touch', 31); px('up', 646, 600, 0, 'touch', 32); }); assert.equal((await M(st)).n, 4);
    await hand(700, 1, 40); s = await M(st); assert.equal(s.n, 3, '双指轻点应当撤销'); assert.equal(s.z, 1, '双指轻点不该缩放');
    await p.evaluate(async () => { await wait(100); px('down', 500, 600, .3, 'touch', 41); px('down', 600, 600, .3, 'touch', 42); for (let i = 1; i <= 20; i++) { px('move', 500 - i * 5, 600, .3, 'touch', 41); px('move', 600 + i * 5, 600, .3, 'touch', 42); await wait(8); } await wait(120); px('up', 400, 600, 0, 'touch', 41); px('up', 700, 600, 0, 'touch', 42); });
    s = await M(st); assert(s.z > 2.5 && s.z < 3.05, '双指张开应当放大约 3 倍 ' + s.z);
  }),
  job('p4', async (p, M) => { // 画到一半，另一只手点了橡皮：这一笔照常画完，颜色和粗细也不变
    await p.evaluate(() => { px('down', 500, 500); for (let i = 1; i < 10; i++) px('move', 500 + i * 12, 500, .5); }); await p.evaluate(() => document.querySelector('[data-tool=eraser]').click());
    await p.evaluate(() => { px('move', 640, 500, .5); px('move', 700, 500, .5); px('up', 700, 500, 0); }); assert.equal(await M('m => m.board.objs.length'), 1, '整笔丢了'); assert.equal(await M('m => m.cfg.tool'), 'eraser');
    const x = await M('m => { const o = m.board.objs[0]; return m.cam.sx(o.x, o.xl) + o.pts.at(-3); }'); assert(Math.abs(x - 700) < .01, '换工具之后画的那截丢了 ' + x);
    await p.evaluate(() => { document.querySelector('[data-tool=pen][data-n="0"]').click(); px('down', 500, 560); px('move', 560, 560); document.querySelector('[data-tool=pen][data-n="2"]').click(); px('move', 620, 560); px('up', 620, 560, 0); });
    assert.deepEqual(await M('m => { const o = m.board.objs.at(-1); return [o.c, o.bb[3] - o.bb[1] < 8]; }'), ['ink', true], '画到一半换笔，不该连这一笔的颜色粗细一起换');
    await p.evaluate(() => { document.querySelector('[data-tool=eraser]').click(); px('down', 600, 480); px('move', 600, 530); document.querySelector('[data-tool=pen][data-n="0"]').click(); px('up', 600, 530, 0); }); assert.equal(await M('m => m.board.objs.length'), 3, '擦到一半换工具，擦掉的又回来了');
  }),
  job('p5', async (p, M) => { // 打完字回来画：输入框失去焦点（键盘收起），快捷键作用在图上
    const focus = () => p.evaluate(() => { let i = document.getElementById('t'); if (!i) { i = document.createElement('input'); i.id = 't'; i.style.cssText = 'position:fixed;right:0;bottom:0'; document.body.append(i); } i.value = '想法'; i.focus(); return document.activeElement === i; }), left = () => p.evaluate(() => document.activeElement === document.body);
    assert(await focus()); await p.evaluate(() => window.pen([[300, 300], [360, 310], [420, 300]])); assert(await left(), '用笔画了，焦点还在输入框'); await p.keyboard.press('Control+z'); assert.equal(await p.inputValue('#t'), '想法'); assert.equal(await M('m => m.board.objs.length'), 0, '快捷键应当撤销那一笔');
    assert(await M('m => m.cfg.pen')); assert(await focus()); await p.evaluate(() => { px('down', 500, 500, .3, 'touch', 9); px('up', 500, 500, 0, 'touch', 9); }); assert(await left(), '用过 Pencil 后手指碰画布，焦点也要放开'); assert(await focus()); await p.mouse.click(700, 500); assert(await left(), '鼠标');
  }),
  job('p6', async (p, M) => { // 放大到选中的圈里面，还能套选里面的小字；点一下不会选中看不见的东西
    const pen = P => p.evaluate(P => window.pen(P), P); await M(at(0, 0, 1)); await pen(ring(590, 410, 120, 90)); await M(at(0, 0, 60)); await pen([[560, 380], [580, 400], [585, 420]]); await pen([[600, 380], [610, 400], [625, 420]]);
    await M(at(0, 0, 1)); await M('m => m.tools.set("tool", "lasso")'); await pen([[710, 410], [710, 410]]); assert.deepEqual((await M(st)).sel, [0]);
    await pen([[590, 410], [600, 410], [650, 410]]); assert.deepEqual((await M(st)).sel, [0]); const x0 = await M('m => m.board.objs[0].x'); await M('m => m.board.undo()');   // 看得见框的时候照常拖动
    await M(at(0, 0, 60)); const x1 = await M('m => m.board.objs[0].x'); assert.notEqual(x0, x1); await pen(ring(592, 400, 80, 60)); assert.deepEqual((await M(st)).sel, [1, 2], '套不到里面的小字'); assert.equal(await M('m => m.board.objs[0].x'), x1, '看不见的圈被拖走了');
    await M('m => m.tools.clearSel()'); await M(at(0, 0, 1)); await pen([[601, 410], [601, 410]]); assert.equal((await M(st)).sel, null, '选中了看不见的东西'); assert(await M('m => m.rnd.beacons.length') > 0);
  }),
]);
process.exit(ok.every(Boolean) ? 0 : 1);
