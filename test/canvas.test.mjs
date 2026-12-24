import test from 'node:test'; import assert from 'node:assert/strict';
import { Board, makeInk } from '../src/board.js'; import { Camera, screenBox } from '../src/camera.js'; import { Tools, hitTest } from '../src/tools.js'; import { deep } from '../src/render.js';
import { Perceiver } from '../src/ai/perceive.js'; import { directInk } from '../src/ink.js';
// 画布的替身：每个字符的宽度固定（中文 1 个字号，其余 0.5），够测断行
const wide = t => [...t].reduce((n, c) => n + (c > '\u2e00' ? 1 : 0.5), 0); let measured = 0;
globalThis.document = { createElement: () => ({ getContext: () => ({ font: '', measureText(t) { measured += t.length; return { width: wide(t) * parseFloat(this.font) }; } }) }) };
const { wrap, makeText } = await import('../src/text.js');
const mk = (opt = {}) => { const board = new Board(), cam = new Camera({ w: 1000, h: 800 }), rnd = { touch() {}, bump() {}, whenFresh() {}, clearLive() {}, dpr: 1 }, t = new Tools(board, cam, rnd, { tool: 'pen', color: 'ink', size: 3.6, eraser: 36, ...opt }); t.drawLive = t.clearLive = () => {}; return { board, cam, t }; };
const P = (x, y, type = 'pen', p = 0.4, ms = 0) => ({ x, y, type, p, t: ms }), stroke = (t, L, type, up = L.at(-1)) => { t.down(P(...L[0], type, 0.4, 0)); L.slice(1).forEach((q, i) => t.move([P(...q, type, 0.5, (i + 1) * 8)], [])); t.up(P(...up, type, 0, L.length * 8)); };
const last = ({ board, cam }) => { const o = board.objs.at(-1), n = o.pts.length; return { o, x: cam.sx(o.x, o.xl) + o.pts[n - 3], y: cam.sy(o.y, o.yl) + o.pts[n - 2], r: o.pts[n - 1] }; };
/** 圈住了一个方块。pokes：在圈里点了几下 */
const boxed = () => { const T = mk({ tool: 'lasso' }); T.pokes = 0; T.t.onPoke = () => T.pokes++; T.o = makeInk(T.cam.world(400, 400), 1, new Float32Array([0, 0, 2, 200, 0, 2, 200, 150, 2, 0, 150, 2, 0, 0, 2]), 'ink'); T.board.do({ add: [T.o] }); stroke(T.t, [[380, 380], [620, 380], [620, 570], [380, 570], [380, 382]], 'pen'); assert.deepEqual([...T.t.sel.ids], [T.o.id]); assert.equal(T.pokes, 0, '圈的时候不算点'); T.x = () => T.cam.sx(T.o.x, T.o.xl); return T; };

test('抬笔时末端补到真正的位置：各种速度、方向、输入方式，抹手抖和抽稀之后也一样', () => {
  for (const type of ['pen', 'touch', 'mouse']) for (const step of [1, 4, 12, 40]) for (const bend of [0, 0.4]) for (const off of [0, 5]) {
    const T = mk(), L = Array.from({ length: 11 }, (_, i) => [300 + i * step * Math.cos(i * bend), 300 + i * step * Math.sin(i * bend)]), up = [L.at(-1)[0] + off, L.at(-1)[1]]; stroke(T.t, L, type, up);
    const e = last(T); assert(Math.hypot(e.x - up[0], e.y - up[1]) < 1e-3, `${type} ${step} ${bend} ${off}`);
  }
});
test('补上的末端不改粗细：抬笔事件的压力是 0，不能把笔尖画细', () => { const T = mk(); stroke(T.t, Array.from({ length: 11 }, (_, i) => [300 + i * 20, 300])); const p = last(T).o.pts; assert(p.at(-1) >= p.at(-4) * 0.98); });
test('点：至少和笔一样粗，按得越重越大；只存一个点', () => {
  const dot = (p, size) => { const T = mk({ size }); T.t.down(P(100, 100, 'pen', 0.01)); T.t.move([P(100.2, 100, 'pen', p, 8), P(100.3, 100, 'pen', p, 16)], []); T.t.up(P(100.3, 100, 'pen', 0, 24)); const { o } = last(T); assert.equal(o.pts.length, 3); return o.pts[2]; };
  for (const size of [1.2, 2.4, 3.6, 11]) { assert(dot(0.02, size) >= size / 2 - 1e-6); assert(dot(0.9, size) > dot(0.02, size) * 1.2); assert(dot(1, size) < size); }
  const T = mk(); stroke(T.t, [[100, 100], [101.5, 100]]); assert(last(T).o.pts.every((v, i) => i % 3 < 2 || v >= 1.8 - 1e-6), '蹭动一两个像素的点也一样');
});
test('点一下（记号、那一行字）：手指抖几个像素仍算点；真的画了一道就不算', () => {
  for (const [L, up, tap] of [[[[100, 100]], [100, 100], true], [[[100, 100], [106, 100]], [106, 100], true], [[[100, 100]], [160, 100], false], [[[100, 100], [130, 100]], [130, 100], false]]) { const T = mk(); let n = 0; T.t.onTap = () => (n++, true); stroke(T.t, L, 'touch', up); assert.equal(n, tap ? 1 : 0, JSON.stringify(L)); assert.equal(T.board.objs.length, tap ? 0 : 1); }
});
test('点一下没点中什么：照样落墨，一个点都不丢；用什么点的、点在哪，说得清', () => {
  for (const type of ['pen', 'touch', 'mouse']) for (const hit of [false, true]) { const T = mk(), got = []; let drawn = 0; T.t.onTap = (...a) => (got.push(a), hit); T.t.onStroke = o => { if (o) drawn++; }; stroke(T.t, [[100, 100], [102, 101]], type); assert.deepEqual(got, [[100, 100, type]]); assert.equal(T.board.objs.length, hit ? 0 : 1); assert.equal(drawn, hit ? 0 : 1); }
  const E = mk({ tool: 'eraser' }); E.t.onTap = () => assert.fail('橡皮点一下不算点'); stroke(E.t, [[100, 100]], 'pen'); const C = mk(); C.t.onTap = () => assert.fail('被打断的不算点'); C.t.down(P(100, 100)); C.t.cancel(); assert.equal(C.board.objs.length, 0);
});
test('套选工具点一下：先看点没点中记号，没有才选中那里的内容', () => { for (const hit of [true, false]) { const T = boxed(), got = []; T.t.clearSel(); T.t.onTap = (...a) => (got.push(a), hit); stroke(T.t, [[401, 401]], 'touch'); assert.deepEqual(got, [[401, 401, 'touch']]); assert.equal(!!T.t.sel, !hit); assert.equal(T.pokes, 0); } });
test('圈住以后在圈里点一下：指给导师看；图没动，圈还在，再点再算', () => { for (const type of ['pen', 'touch', 'mouse']) { const T = boxed(), rev = T.board.rev; T.t.onTap = () => assert.fail('圈里点的不是记号'); stroke(T.t, [[500, 470]], type); assert.equal(T.pokes, 1, type); assert.equal(T.board.rev, rev); assert.deepEqual(T.t.selObjs(), [T.o]); assert.equal(T.t.cur, null); stroke(T.t, [[450, 420]], type); assert.equal(T.pokes, 2); } });
test('圈里点一下时手抖几个像素：还是点，不能把内容挪走', () => { for (const [type, d] of [['touch', 1], ['pen', 2], ['touch', 4]]) { const T = boxed(), rev = T.board.rev; stroke(T.t, [[500, 470], [500 + d, 470]], type); assert.equal(T.pokes, 1, `${type} 抖了 ${d} 像素`); assert.equal(T.board.rev, rev, '内容没动'); } });
test('拖出去又拖回原处：是拖动，不是点', () => { const T = boxed(), x = T.x(); stroke(T.t, [[500, 470], [560, 470], [620, 470], [560, 470], [500, 470]], 'pen'); assert.equal(T.pokes, 0); assert(Math.abs(T.x() - x) < 1e-6); });
test('拖动、旋转、被第二根手指打断、点在圈外：都不算指给导师看', () => {
  const a = boxed(), x = a.x(); stroke(a.t, [[500, 470], [540, 470], [580, 470]], 'pen'); assert.equal(a.pokes, 0); assert(Math.abs(a.x() - x - 80) < 1e-6); assert.equal(a.t.sel.ids.size, 1);
  const r = boxed(), h = r.t.selGeo().handle; stroke(r.t, [h, [h[0] + 60, h[1] + 20]], 'touch'); assert.equal(r.pokes, 0); assert(r.o.r !== 0);
  const c = boxed(); c.t.down(P(500, 470, 'touch')); c.t.cancel(); assert.equal(c.pokes, 0); assert.equal(c.t.sel.ids.size, 1); const d = boxed(); stroke(d.t, [[100, 100]], 'touch'); assert.equal(d.pokes, 0); assert.equal(d.t.sel, null); stroke(d.t, [[500, 470]], 'touch'); assert.equal(d.pokes, 0, '圈已经没了');
});
test('画到一半换工具：这一笔照常画完；套选、拖动仍然取消', () => {
  const T = mk(); T.t.down(P(100, 100)); T.t.move([P(150, 100, 'pen', 0.5, 8)], []); Object.assign(T.t.opt, { color: 'blue', size: 20 }); T.t.set('tool', 'eraser'); T.t.move([P(200, 100, 'pen', 0.5, 16)], []); T.t.up(P(200, 100, 'pen', 0, 24));
  const e = last(T); assert.equal(T.board.objs.length, 1); assert(Math.abs(e.x - 200) < 1e-3); assert.equal(e.o.c, 'ink'); assert(e.r < 3.6);
  T.t.down(P(150, 80)); T.t.move([P(150, 120, 'pen', 0.5, 8)], []); T.t.set('tool', 'pen'); T.t.up(P(150, 120)); assert.equal(T.board.objs.length, 2, '擦开的两截都在'); assert(T.board.undo()); assert.equal(T.board.objs.length, 1);
  T.t.set('tool', 'lasso'); T.t.down(P(0, 0)); T.t.set('tool', 'pen'); assert.equal(T.t.cur, null);
});
test('选框盖满整个屏幕时不再当成拖动；看得见一条边就照常拖', () => {
  const T = mk({ tool: 'lasso' }), o = makeInk(T.cam.world(400, 400), 1, new Float32Array([0, 0, 2, 200, 0, 2, 200, 150, 2, 0, 150, 2]), 'ink'); T.board.do({ add: [o] }); T.t.select([o]); assert.equal(T.t.selHit(500, 470), 'move'); assert.equal(T.t.selHit(100, 100), null);
  T.cam.zoomAt(500, 475, 3); assert.equal(T.t.selHit(500, 470), 'move'); T.cam.zoomAt(500, 475, 20); assert.equal(T.t.selHit(500, 470), null); T.t.sel.r = 0.5; assert.equal(T.t.selHit(500, 470), null, '转过角度也一样');
  T.t.sel.r = 0; T.cam.pan(5700, 0); assert.equal(T.t.selHit(900, 470), 'move', '左边露出了框的边');
});
test('只剩标记的、没画出来的都点不中；普通的小点点得中', () => {
  const T = mk(), at = (x, y, s, pts) => { const o = makeInk(T.cam.world(x, y), s, new Float32Array(pts), 'ink'); T.board.do({ add: [o] }); return o; }, box = o => screenBox(o, T.cam);
  const far = at(300, 300, 1 / 60, [0, 0, 2, 20, 10, 2]), dot = at(500, 300, 1, [0, 0, 0.6]); assert(deep(far, box(far), T.cam)); assert(!deep(dot, box(dot), T.cam)); assert.equal(hitTest(T.board, T.cam, 305, 300), null); assert.equal(hitTest(T.board, T.cam, 505, 300), dot);
  const t = makeText(T.cam.world(600, 300), 1, '一行文字'); T.board.do({ add: [t] }); assert.equal(hitTest(T.board, T.cam, 610, 310), t); T.cam.zoomAt(610, 310, 1 / 50); assert(deep(t, box(t), T.cam)); assert.equal(hitTest(T.board, T.cam, 610, 310), null); T.cam.zoomAt(610, 310, 50 * 200); assert.equal(hitTest(T.board, T.cam, 610, 310), null, '大得只剩一片，已经不画了');
});
test('范围大得离谱的内容：分析很快就完，不会卡死', () => {
  for (const X of [1e6, 1e12, 1e30]) { const board = new Board(), o = { ...makeInk({ x: 0, xl: 0, y: 0, yl: 0 }, 1, new Float32Array([0, 0, 2, 40, 20, 2]), 'ink'), bb: [0, 0, X, X] }; board.load([o]); const t0 = performance.now(), A = new Perceiver(board, new Camera({ w: 1000, h: 800 })).analyse(); assert(A.frames.length <= 64 * 64 && A.nodes.size === 1); assert(performance.now() - t0 < 1000); }
});
test('连线端点旁的一个点不是箭头', () => {
  const board = new Board(), I = (x, y, pts) => makeInk({ x, xl: 0, y, yl: 0 }, 1, new Float32Array(pts), 'ink'), word = (x, y) => [0, 1, 2].map(i => I(x + i * 14, y, [0, 0, 1.5, 10, 12, 1.5, 4, 22, 1.5])); board.load([...word(0, 0), ...word(300, 0), I(60, 10, [0, 0, 1.5, 110, 0, 1.5, 230, 0, 1.5]), I(289, 10, [0, 0, 2.5])]);
  const A = new Perceiver(board, new Camera({ w: 1000, h: 800 })).analyse(); assert.equal(A.edges.length, 1); assert.equal(A.edges[0].dir, 0);
});
test('墨迹半径是负数也不抛错', () => { globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} arc(x, y, r) { if (r < 0) throw new RangeError('IndexSizeError'); } }; directInk({ pts: new Float32Array([0, 0, -2, 40, 0, -2]) }, { tx: 300, ty: 400, a: 100, b: 0, k: 100 }, 1000, 800); });
test('放大几万亿倍看粗笔迹：每帧都很快，不会越分越细分到卡死', () => {
  globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} arc() {} }; const pts = []; for (let i = 0; i < 60; i++) pts.push(60 * Math.cos(i / 9), 50 * Math.sin(i / 9), 24 * (0.8 + 0.4 * Math.sin(i / 7)));
  for (const k of [1e4, 1e8, 1e12, 1e16]) for (let j = 0; j < 24; j++) { const a = j / 24 * 6.283, lx = 60 + 24 * Math.cos(a), ly = 24 * Math.sin(a), t0 = performance.now(); directInk({ pts: new Float32Array(pts) }, { tx: 500 - lx * k, ty: 400 - ly * k, a: k, b: 0, k }, 1000, 800); assert(performance.now() - t0 < 150, `k=${k}`); }
});
test('断行：避头标点、括号不留在行尾、英文按词；几万字的一行也很快', () => {
  assert.deepEqual(wrap('一二三四五。六七', 10, 50), ['一二三四五。', '六七']); assert.deepEqual(wrap('一二三四（五六', 10, 50), ['一二三四', '（五六']); assert.deepEqual(wrap('ab cd ef', 10, 30), ['ab cd', 'ef']); assert.deepEqual(wrap('a'.repeat(25), 10, 50).map(l => l.length), [10, 10, 5]); assert.deepEqual(wrap('一\n\n二', 10, 50), ['一', '', '二']);
  for (const [s, w] of [['学'.repeat(30000), 1e9], ['学'.repeat(30000), 240], ['a'.repeat(30000), 240], ['，'.repeat(30000), 240]]) { measured = 0; const L = wrap(s, 18, w); assert.equal(L.join(''), s); assert(measured < s.length * 40, `量了 ${measured} 个字`); }
});
