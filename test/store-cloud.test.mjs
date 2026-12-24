import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CloudStore } from '../src/store-cloud.js';
import { inkBox } from '../src/ink.js';

/* ---------- 虚拟时间：直接跳到下一个定时器 ---------- */
const HOUR = 3600e3, DAY = 24 * HOUR, real = { setTimeout, clearTimeout, now: Date.now, random: Math.random };
let now = 0, timers = new Map(), tid = 0;
const breathe = () => new Promise(r => setImmediate(r));
/** 推进到 p 有结果为止 */
async function run(p, max = 20 * 60e3) {
  let r; Promise.resolve(p).then(v => r = { v }, e => r = { e }); const end = now + max;
  for (;;) {
    await breathe(); if (r) break;
    let next = null; for (const [id, t] of timers) if (!next || t.at < next.at) next = { id, ...t };
    if (!next || next.at > end) throw new Error('虚拟时间内没有完成');
    timers.delete(next.id); now = Math.max(now, next.at); next.f();
  }
  if (r.e) throw r.e; return r.v;
}
const random = r => () => { let t = r += 0x6d2b79f5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
const pass = ms => run(new Promise(r => setTimeout(r, ms)), ms + 100);
const vtest = (name, f) => test(name, async () => {
  now = Date.UTC(2026, 11, 23); timers = new Map(); Date.now = () => Math.floor(now);
  globalThis.setTimeout = (f, ms = 0) => { timers.set(++tid, { f, at: now + Math.max(0, ms) }); return tid; }; globalThis.clearTimeout = id => timers.delete(id);
  try { await f(); } finally { Date.now = real.now; Math.random = real.random; globalThis.setTimeout = real.setTimeout; globalThis.clearTimeout = real.clearTimeout; }
});

/* ---------- db 能力的内存替身：按能力文档的约定实现 ---------- */
const err = (code, message = code) => ({ code, message });
const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
const deep = (a, b) => { for (const k in b) if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) deep(a[k] ??= {}, b[k]); else a[k] = b[k]; return a; };
class Server {
  docs = new Map(); log = []; busy = new Map(); latency = () => 80; cap = 100 * 2 ** 20;
  size() { let n = 0; for (const s of this.docs.values()) n += s.length; return n; }
  /** uid 的一个页面。hook(op,path) 返回 {reject, land} 可注入故障；stale 让读先给缓存 */
  client(uid) {
    const S = this, C = { dead: false, stale: 0, hook: () => null };
    const parse = (p, even) => { const a = p.split('/'); if (a.some(s => !/^[\w\-.~:@+]{1,200}$/.test(s) || s === '.' || s === '..') || a.length > 16 || (a.length % 2 === 0) !== even) throw new TypeError('bad path ' + p); return p; };
    const mine = p => !p.startsWith('data/users/') || p.startsWith(`data/users/${uid}/`);
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const snap = (path, raw, fromCache) => freeze({ id: path.split('/').pop(), exists: raw !== undefined, data: () => raw === undefined ? undefined : freeze(JSON.parse(raw)), metadata: { fromCache, hasPendingWrites: false } });
    const op = async (kind, path, land) => {
      if (C.dead) return new Promise(() => {});
      const key = uid + path; assert.ok(!S.busy.get(key) || C.lax, '同一文档的写入重叠：' + path); S.busy.set(key, 1);
      const f = C.hook(kind, path); S.log.push({ kind, path, at: Date.now(), ok: !f?.reject });
      const ms = S.latency(kind); await wait(ms / 2);         // 去程
      if (f?.land) setTimeout(land, f.land);              // 报了错，但其实晚些时候还是写进去了
      let bad = f?.reject && err(f.reject); if (!bad && !mine(path)) bad = err('invalid_argument');
      if (!bad) try { land(); } catch (e) { bad = e; }
      await wait(ms / 2); S.busy.delete(key); if (bad) throw bad;   // 回程
      if (C.dead) return new Promise(() => {});
    };
    const read = async (path, f) => {
      if (C.dead) return new Promise(() => {});
      const h = C.hook('get', path); S.log.push({ kind: 'get', path, at: Date.now(), ok: !h?.reject });
      const ms = S.latency('get'); await wait(ms / 2); const v = h?.reject || f(C.stale > 0 && C.stale-- > 0);
      await wait(ms / 2); if (h?.reject) throw err(h.reject); return v;
    };
    const watch = (path, f, next, error) => { let on = true; (async () => { next(f(true)); try { await wait(S.latency('get') * 3); const h = C.hook('watch', path); if (h?.silent) return; if (h?.reject) return on && error(err(h.reject)); on && next(f(false)); } catch (e) { error(e); } })(); return () => { on = false; }; };
    const doc = path => {
      parse(path, true); const see = c => snap(path, c || !mine(path) ? undefined : S.docs.get(path), c);
      const put = raw => { S.docs.set(path, raw); };
      const check = raw => {
        if (raw.length === 0 || Buffer.byteLength(raw) > 256 * 1024) throw err('invalid_argument', 'too large');
        if (S.size() - (S.docs.get(path)?.length || 0) + raw.length > S.cap && raw.length > (S.docs.get(path)?.length || 0)) throw err('quota_exceeded');
      };
      return Object.freeze({
        id: path.split('/').pop(), path, get: () => read(path, see), onSnapshot: (n, e) => watch(path, see, n, e),
        set: async d => { const raw = JSON.stringify(structuredClone(d)); check(raw); return op('set', path, () => put(raw)); },
        update: async d => { d = structuredClone(d); return op('update', path, () => { if (!S.docs.has(path)) throw err('invalid_argument', 'missing'); put(JSON.stringify(deep(JSON.parse(S.docs.get(path)), d))); }); },
        delete: () => op('delete', path, () => S.docs.delete(path)),
        collection: p => col(path + '/' + p),
      });
    };
    const col = path => {
      parse(path, false);
      const query = (F, O, N) => {
        const see = c => {
          let L = c || !mine(path + '/x') ? [] : [...S.docs].filter(([p]) => p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/')).map(([p, raw]) => [p, raw, JSON.parse(raw)]);
          for (const [f, v] of F) L = L.filter(d => d[2][f] > v);
          L.sort((a, b) => (a[2][O] < b[2][O] ? -1 : 1));
          const docs = L.slice(0, Math.min(N, S.short || Infinity)).map(d => snap(d[0], d[1], c)); return freeze({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: c, hasPendingWrites: false } });
        };
        return { where: (f, o, v) => { assert.equal(o, '>'); return query([...F, [f, v]], O, N); }, orderBy: f => query(F, f, N), limit: n => { assert.ok(n >= 1 && n <= 1000); return query(F, O, n); }, get: () => read(path, see), onSnapshot: (n, e) => watch(path, see, n, e) };
      };
      return Object.freeze({ path, doc: id => doc(path + '/' + id), ...query([], 'k', 1000) });
    };
    C.claude = { use: async n => (n === 'db' ? Object.freeze({ doc, collection: col }) : n === 'user' ? { id: async () => uid } : null) };
    return C;
  }
  chunks(b) { return [...this.docs].filter(([p]) => p.includes(`/boards/${b}/chunks/`)).map(([, r]) => JSON.parse(r)); }
}
async function open(S, uid = 'u_1') { const C = S.client(uid), s = await run(CloudStore.open(C.claude)); s.C = C; s.errs = []; s.saves = 0; s.onError = e => s.errs.push(e); s.onSaved = () => s.saves++; return s; }

/** 页面崩溃：不再有回应，也不再重试；在途的写入仍可能落地 */
const crash = s => { s.C.dead = true; s.onSaved = () => {}; Object.defineProperty(s, 'pending', { value: false }); };

let seq = 0;
const stroke = (n = 30, x = 0) => { const pts = Float32Array.from({ length: n * 3 }, (_, i) => Math.fround(i % 3 === 2 ? 1.5 : Math.sin(i + seq) * 90)); return { id: 'o' + (seq++).toString(36), k: 'ink', x, xl: 1e-18, y: 0.1, yl: 0, s: 0.37, r: 0, z: 1, c: 'ink', pts, bb: inkBox(pts), _path: {} }; };
const note = (text, x = 0) => ({ id: 't' + (seq++).toString(36), k: 'text', x, xl: 0, y: 0, yl: 0, s: 1, r: 0, z: 2, c: 'ai', ai: 1, text, w: 240, fs: 18, bb: [0, 0, 100, 30] });
const pub = o => { const { _path, ...q } = o; return { ...q, ...(q.pts ? { pts: createHash('sha1').update(new Uint8Array(q.pts.buffer)).digest('hex') + q.pts.length, bb: [...q.bb] } : {}) }; };
const load = async (S, b = 'b1', uid) => { const s = await open(S, uid); return new Map((await run(s.objs(b))).map(o => [o.id, o])); };
const same = (got, want) => { assert.deepEqual([...got.keys()].sort().join(), want.map(o => o.id).sort().join()); assert.deepEqual([...got.values()].map(pub).sort((a, b) => (a.id < b.id ? -1 : 1)), want.map(pub).sort((a, b) => (a.id < b.id ? -1 : 1))); };
const bare = L => JSON.parse(JSON.stringify(L));   // 去掉 boards() 附在画板上的内部标记

/* ---------- 用例 ---------- */
vtest('db 或用户身份不可用时返回 null', async () => {
  const { claude } = new Server().client('u');
  assert.equal(await run(CloudStore.open({ use: async n => (n === 'user' ? claude.use(n) : null) })), null);
  assert.equal(await run(CloudStore.open({ use: async n => (n === 'db' ? claude.use(n) : { id: async () => null }) })), null);
  assert.equal(await run(CloudStore.open(undefined)), null);
});

vtest('别人分享来的页面只能看不能存：不用云端，改存本机；平台没说就照常用', async () => {
  const { claude } = new Server().client('u'), who = can => ({ use: async n => (n === 'db' ? claude.use(n) : { id: async () => 'u', can }) });
  assert.equal(await run(CloudStore.open(who(async () => false))), null);
  for (const f of [async () => true, async () => null, async () => { throw 1; }, undefined]) assert(await run(CloudStore.open(who(f))));
});

vtest('存取往返：墨迹、文字、画板信息逐字节一致；数据只在本人私有路径下', async () => {
  const S = new Server(), s = await open(S), L = [stroke(), stroke(400), note('“概念”→\n因果？𠮷😀'), note('')];
  const meta = { id: 'b1', name: '思维导图', cam: { x: 1e9, xl: -3e-8, y: 0, yl: 0, z: 1e-12 }, updated: 5, hint: undefined };
  await s.saveBoard(meta); s.write('b1', L, []);
  assert.equal(s.pending, true); assert.equal(s.durable, true);
  await pass(1000); assert.equal(S.docs.size, 0, '防抖期内不写');
  await pass(1500); assert.equal(s.pending, false); assert.equal(s.saves, 1);
  same(await load(S), L);
  const t = await open(S), [b] = await run(t.boards());
  assert.deepEqual(bare(b), { id: 'b1', name: '思维导图', cam: meta.cam, updated: 5 });
  b.cam.z = 2; const o = (await run(t.objs('b1')))[0]; o.x = 1; o.bb[0] = 1;    // 返回值可改（快照是冻结的）
  assert.ok([...S.docs.keys()].every(p => p.startsWith('data/users/u_1/')));
  assert.equal((await load(S, 'b1', 'u_2')).size, 0);
});

vtest('增量：移动只写状态不重写笔迹；写满的块不再改写；每个文档都在上限内', async () => {
  const S = new Server(), s = await open(S), L = Array.from({ length: 300 }, () => stroke(200));
  s.write('b1', L, []); await run(s.flush());
  const total = S.size(), n = S.docs.size; assert.ok(n > 3 && n < 12, `块数 ${n}`);
  S.log.length = 0; const moved = L.map(o => ({ ...o, x: 7, r: 1 })), before = S.size();
  s.write('b1', moved, []); await run(s.flush());
  assert.ok(S.size() - before < total * 0.1, `移动增量 ${S.size() - before} / ${total}`);
  assert.ok(S.log.filter(e => e.kind === 'set').length <= 2);
  for (const r of S.docs.values()) assert.ok(Buffer.byteLength(r) < 230 * 1024);
  same(await load(S), moved);
});

vtest('单个物体超过文档上限时分片保存', async () => {
  const S = new Server(), s = await open(S), L = [stroke(60_000), stroke(5), note('知😀'.repeat(40_001))];
  s.write('b1', L, []); await run(s.flush());
  assert.deepEqual(s.errs, []); assert.equal(s.pending, false);
  same(await load(S), L);
  s.write('b1', [{ ...L[0], y: 9 }], [L[2].id]); await run(s.flush());
  same(await load(S), [{ ...L[0], y: 9 }, L[1]]);
});

vtest('删除、撤销、橡皮切分：重开后与画面一致，中间产物不留痕迹', async () => {
  const S = new Server(), s = await open(S), [a, b, c] = [stroke(), stroke(), stroke()];
  s.write('b1', [a, b, c], []); await run(s.flush());
  s.write('b1', [], [a.id]); await run(s.flush()); same(await load(S), [b, c]);
  s.write('b1', [a], []); await run(s.flush()); same(await load(S), [a, b, c]);
  const [f1, f2, f3] = [stroke(8), stroke(9), stroke(10)];
  s.write('b1', [f1], [b.id]); s.write('b1', [f2, f3], [f1.id]); await run(s.flush());
  same(await load(S), [a, c, f2, f3]);
  assert.ok(!JSON.stringify([...S.docs.values()]).includes(`"${f1.id}`), '橡皮中间产物不该上传');
  const x = stroke(), n = s.saves, size = S.docs.size; s.write('b1', [x], []); s.write('b1', [], [x.id]); assert.equal(s.pending, false); await pass(2000);
  assert.equal(s.saves, n + 1, '改动互相抵消也要通知已保存'); assert.equal(S.docs.size, size);
  const t = await open(S); await run(t.objs('b1'));            // 另一会话删除、撤销
  t.write('b1', [], [c.id]); await run(t.flush()); same(await load(S), [a, f2, f3]);
  t.write('b1', [c], []); await run(t.flush()); same(await load(S), [a, c, f2, f3]);
});

vtest('两台设备同时编辑：互不覆盖；删除不会抹掉对方没见过的修改', async () => {
  for (const order of ['A 先', 'B 先']) {
    const S = new Server(), A = await open(S), base = [stroke(), stroke(), stroke()];
    A.write('b1', base, []); await run(A.flush());
    const B = await open(S), seen = new Map((await run(B.objs('b1'))).map(o => [o.id, o]));
    const [p, q] = [stroke(), stroke()], m = { ...seen.get(base[1].id), x: 50 };   // B 移动 2（只写状态，笔迹仍引用 A 的块）；A 不知情，删了 1、2
    const a = async () => { A.write('b1', [p], [base[0].id, base[1].id]); await run(A.flush()); }, b = async () => { B.write('b1', [q, m], []); await run(B.flush()); };
    if (order === 'A 先') { await a(); await b(); } else { await b(); await pass(5000); await a(); }
    same(await load(S), [p, q, m, base[2]]);
    A.write('b1', [{ ...base[2], x: 1 }], []); await run(A.flush());
    B.write('b1', [{ ...base[2], x: 2 }], []); await run(B.flush());
    assert.equal((await load(S)).get(base[2].id).x, 2, '同一物体以后写的为准');
  }
});

vtest('保存到一半断掉：绝不会旧的删了、新的没存上', async () => {
  for (let stop = 1; stop < 8; stop++) {
    const S = new Server(), s = await open(S), [a, b] = [stroke(300), stroke()], cut = Array.from({ length: 60 }, () => stroke(400));
    s.write('b1', [a, b], []); await run(s.flush());
    let n = 0; s.C.hook = k => { if (k === 'set' && ++n === stop) s.C.dead = true; return null; };
    s.write('b1', cut, [a.id]); await pass(30_000);
    const got = await load(S); assert.ok(got.has(b.id));
    if (!got.has(a.id)) assert.ok(cut.every(o => got.has(o.id)), `第 ${stop} 次写入后中断`);
    if (stop === 7) same(got, [b, ...cut]);
  }
});

vtest('设备时钟偏慢：后改的仍然胜出，写的块也不会被误当成旧块整理', async () => {
  const S = new Server(), L = await shards(S, 10), id = [...L.keys()][0]; await pass(3 * DAY);
  const A = await open(S); await run(A.objs('b1')); const o = stroke(); A.write('b1', [o, { ...L.get(id), x: 1 }], []); await run(A.flush()); crash(A);
  const right = now; now -= 6 * DAY;
  const B = await open(S), seen = new Map((await run(B.objs('b1'))).map(o => [o.id, o]));
  const m = { ...seen.get(id), x: 2 }; B.write('b1', [m], []); await run(B.flush()); crash(B); const keys = S.chunks('b1').slice(-2).map(c => c.k);
  now = right + HOUR; same(await load(S), [...L.values(), o].map(q => (q.id === id ? m : q)));
  await pass(60_000); const left = S.chunks('b1').map(c => c.k); assert.ok(left.length < 5 && keys.every(k => left.includes(k)));
});

vtest('画板信息：两台设备改不同字段互不覆盖；没变化不写', async () => {
  const S = new Server(), A = await open(S), m = { id: 'b1', name: '甲', cam: { z: 1 }, updated: 1 };
  await A.saveBoard(m); await run(A.flush());
  const B = await open(S), [mb] = await run(B.boards());
  await A.saveBoard({ ...m, name: '乙' }); await run(A.flush());
  await B.saveBoard({ ...mb, cam: { z: 9 } }); await run(B.flush());
  assert.deepEqual(bare(await run((await open(S)).boards())), [{ id: 'b1', name: '乙', cam: { z: 9 }, updated: 1 }]);
  S.log.length = 0; await B.saveBoard({ ...mb, cam: { z: 9 } }); await run(B.flush());
  assert.equal(S.log.length, 0); assert.equal(B.pending, false);
});

vtest('画板信息很长（批注多）时拆开存；换新后旧分片清掉；换到一半别的设备也读得到', async () => {
  const S = new Server(), A = await open(S), m = { id: 'b1', name: '甲', cam: { z: 1 }, updated: 1, ai: '批注😀"\n'.repeat(60_000) }, big = () => [...S.docs.keys()].filter(p => p.includes('/big/')).length;
  let n = 2; A.C.hook = (k, p) => (k !== 'get' && /b1$/.test(p) && n-- > 0 ? { reject: 'resource_exhausted' } : null);   // 主文档写失败两次：重试不重复上传分片
  await A.saveBoard(m); await pass(20_000); assert.equal(A.pending, false); assert.deepEqual(A.errs, []); const first = big(); assert.ok(first > 1);
  assert.equal(S.log.filter(e => e.kind === 'set' && e.path.includes('/big/')).length, first);
  const B = await open(S); assert.deepEqual(bare(await run(B.boards())), [m]);
  S.log.length = 0; await A.saveBoard({ ...m, cam: { z: 2 } }); await run(A.flush()); assert.ok(!S.log.some(e => e.path.includes('/big/')), '没变的长字段不重传');
  const m2 = { ...m, cam: { z: 2 }, ai: '"'.repeat(100_000) }; await A.saveBoard(m2); const [, L] = await run(Promise.all([A.flush(), B.boards()])); assert.equal(L[0].name, '甲');
  await pass(5000); assert.ok(big() > 1 && big() < first); for (const r of S.docs.values()) assert.ok(Buffer.byteLength(r) < 230 * 1024); assert.deepEqual(bare(await run(B.boards())), [m2]);
  const T = new Map(S.docs), swap = f => { let once = 1; B.C.hook = (k, p) => { if (p.includes('/big/') && once-- > 0) { for (const q of [...S.docs.keys()]) if (q.includes('/big/')) S.docs.delete(q); f(); } return null; }; };
  const at = [...S.docs.keys()].find(p => p.endsWith('/b1')), doc = JSON.parse(S.docs.get(at));
  swap(() => S.docs.set(at, JSON.stringify({ ...doc, f: { ...doc.f, ai: '"新"' } }))); assert.equal((await run(B.boards()))[0].ai, '新', '读到一半指针换了');
  S.docs = new Map(T); swap(() => {}); const [x] = await run(B.boards()); assert.equal(x.ai, undefined); assert.equal(x.name, '甲'); S.docs = new Map(T); B.C.hook = () => null;
  await A.saveBoard({ ...m2, ai: '' }); await run(A.flush()); await pass(5000); assert.equal(big(), 0); assert.equal((await run(B.boards()))[0].ai, '');
  await A.saveBoard(m); await run(A.flush()); await run(A.remove('b1')); await pass(20_000); assert.equal(S.docs.size, 0);
});

vtest('限流：退避重试直到存上，期间继续画不丢；短暂失败不打扰用户', async () => {
  const S = new Server(), s = await open(S), L = [stroke(), stroke(), stroke()]; let n = 2;
  s.C.hook = k => (k === 'set' && n-- > 0 ? { reject: 'resource_exhausted' } : null);
  s.write('b1', [L[0]], []); await pass(1600); assert.equal(s.pending, true);
  s.write('b1', [L[1]], []); await pass(500); s.write('b1', [L[2]], []);
  await pass(20_000); assert.equal(s.pending, false); assert.deepEqual(s.errs, []);
  same(await load(S), L);
  const gaps = S.log.filter(e => e.kind === 'set').map(e => e.at); assert.ok(gaps[1] - gaps[0] >= 1000);
  s.C.hook = k => (k === 'set' ? { reject: 'resource_exhausted' } : null);       // 一直限流：只报一次
  const x = stroke(); s.write('b1', [x], []); await pass(5 * 60e3);
  assert.equal(s.errs.length, 1); assert.equal(s.errs[0].code, 'quota'); assert.match(s.errs[0].hint, /还没存上/); assert.equal(s.pending, true);
  assert.ok(S.log.slice(-1)[0].at - S.log.slice(-2)[0].at > 30_000, '退避拉长');
  s.C.hook = () => null; await pass(90_000); assert.equal(s.pending, false); same(await load(S), [...L, x]);
});

vtest('报错但其实晚到的写入，盖不掉之后的新内容', async () => {
  const S = new Server(), s = await open(S), L = [stroke(), stroke(), stroke()];
  s.write('b1', [L[0]], []); await run(s.flush());
  let n = 1; s.C.hook = k => (k === 'set' && n-- > 0 ? { reject: 'unavailable', land: 30_000 } : null);
  s.write('b1', [L[1]], []); await run(s.flush()); assert.equal(s.pending, true);
  s.write('b1', [L[2]], []); await pass(10_000); assert.equal(s.pending, false);
  same(await load(S), L); await pass(60_000); same(await load(S), L);
});

vtest('写入没有回音也会超时重试', async () => {
  const S = new Server(), s = await open(S), o = stroke(); S.latency = () => 1e9;
  s.write('b1', [o], []); await pass(3000); S.latency = () => 80; s.C.lax = true;
  await pass(170_000); assert.equal(s.pending, false); same(await load(S), [o]);
});

vtest('空间已满：报错并保留；删掉别的画板后自动存上', async () => {
  const S = new Server(), s = await open(S), big = Array.from({ length: 40 }, () => stroke(300)), o = stroke(300);
  await s.saveBoard({ id: 'b0', name: '旧', updated: 1 }); s.write('b0', big, []); await run(s.flush());
  S.cap = S.size() + 1000; s.write('b1', [o], []); await run(s.flush());
  assert.equal(s.errs[0].code, 'quota'); assert.match(s.errs[0].hint, /空间已满/); assert.equal(s.pending, true);
  same(new Map((await run(s.objs('b1'))).map(q => [q.id, q])), [o]);             // 没存上的仍能读到
  await run(s.remove('b0')); await pass(10_000);
  assert.equal(s.pending, false); same(await load(S), [o]); assert.equal(S.chunks('b0').length, 0);
});

vtest('读：缓存快照不当真，等权威结果；读不到就抛错而不是给空画板', async () => {
  const S = new Server(), s = await open(S), L = [stroke(), stroke()];
  await s.saveBoard({ id: 'b1', name: 'x', updated: 1 }); s.write('b1', L, []); await run(s.flush());
  const t = await open(S); t.C.stale = 99;
  assert.equal((await run(t.boards())).length, 1); same(new Map((await run(t.objs('b1'))).map(o => [o.id, o])), L);
  t.C.hook = k => (k === 'watch' ? { silent: true } : null);
  await assert.rejects(run(t.objs('b1')), e => e.code === 'network' && /不受影响/.test(e.hint));
  await assert.rejects(run(t.boards()), { code: 'network' });
  t.C.stale = 0; t.C.hook = k => (k === 'get' ? { reject: 'revoked' } : null); await assert.rejects(run(t.objs('b1')), { code: 'closed' });
  let n = 2; t.C.hook = k => (k === 'get' && n-- > 0 ? { reject: 'resource_exhausted' } : null); same(new Map((await run(t.objs('b1'))).map(o => [o.id, o])), L);
  await t.saveBoard({ id: 'b9', name: 'y', updated: 2 }); t.C.stale = 1;       // 缓存说不存在时也不会整篇覆盖
  const u = await open(S); u.C.stale = 1; await u.saveBoard({ id: 'b1', name: 'z', updated: 3 }); await run(u.flush());
  assert.ok(!S.log.some(e => e.kind === 'set' && e.path.endsWith('/b1') && e.at > Date.now() - 1000));
});

vtest('读的途中又存了新内容：结果里一样不少', async () => {
  const S = new Server(), s = await open(S), a = stroke(), more = Array.from({ length: 120 }, () => stroke(400));
  s.write('b1', [a], []); await run(s.flush()); S.latency = k => (k === 'get' ? 4000 : 10);
  const p = s.objs('b1'); await pass(6500); s.write('b1', more, []); await run(s.flush()); assert.ok(S.chunks('b1').length > 3);
  same(new Map((await run(p)).map(o => [o.id, o])), [a, ...more]);
});

vtest('服务端给短页也能读全', async () => {
  const S = new Server(), s = await open(S), L = []; S.short = 2;
  for (let i = 0; i < 9; i++) { const t = await open(S), o = stroke(); L.push(o); t.write('b1', [o], []); await run(t.flush()); }
  assert.equal(S.chunks('b1').length, 9); same(new Map((await run(s.objs('b1'))).map(o => [o.id, o])), L);
});

vtest('删除画板：立即从列表消失；清理中断后由下次打开接着清；不会被迟到的保存复活', async () => {
  const S = new Server(), A = await open(S), m = { id: 'b1', name: 'x', cam: { z: 1 }, updated: 1 };
  for (const b of ['b1', 'b2']) { await A.saveBoard({ ...m, id: b }); A.write(b, Array.from({ length: 200 }, () => stroke(200)), []); } await run(A.flush());
  const B = await open(S), [mb] = (await run(B.boards())).filter(x => x.id === 'b1');
  let n = 0; A.C.hook = k => { if (k === 'delete' && ++n === 2) A.C.dead = true; return null; };
  await run(A.remove('b1')); await A.saveBoard({ ...m, cam: { z: 2 } }); A.write('b1', [stroke()], []); await pass(5000);
  assert.ok(S.chunks('b1').length > 0, '清理被中断');
  const C = await open(S); assert.deepEqual((await run(C.boards())).map(b => b.id), ['b2']); await pass(20_000);
  assert.equal(S.chunks('b1').length, 0); assert.ok(![...S.docs.keys()].some(p => p.includes('/b1'))); assert.ok(S.chunks('b2').length);
  await B.saveBoard({ ...mb, cam: { z: 3 } }); await run(B.flush()); assert.deepEqual(B.errs, []); assert.equal((await run(C.boards())).length, 1, '只动视角不复活');
  const o = stroke(); B.write('b1', [o], []); await B.saveBoard({ ...mb, cam: { z: 4 } }); await run(B.flush());
  assert.equal((await run(C.boards())).length, 2, '别的设备还在画：保住新画的'); same(await load(S), [o]);
  A.C.dead = false; A.C.hook = k => (k !== 'get' ? { reject: 'revoked' } : null); await assert.rejects(run((await open(S), A).remove('b2')), { code: 'closed' });
  assert.equal((await run(C.boards())).length, 2);
});

/** 许多会话各写一小块；only：只新增 */
async function shards(S, n, only) {
  const L = new Map();
  for (let i = 0; i < n; i++) {
    const s = await open(S); await run(s.objs('b1')); const o = stroke(60), old = [...L.values()];
    L.set(o.id, o); const put = [o], del = [];
    if (!only && i % 3 === 1) { const m = { ...old[0], x: i }; L.set(m.id, m); put.push(m); }
    if (!only && i % 4 === 3) { L.delete(old.at(-1).id); del.push(old.at(-1).id); }
    s.write('b1', put, del); await run(s.flush()); crash(s);
  }
  return L;
}
vtest('整理：两天后把零碎旧块并成大块，内容不变；墓碑在下一轮回收；新块不动', async () => {
  const S = new Server(), L = await shards(S, 20);
  const s = await open(S); await run(s.objs('b1')); await pass(60_000); assert.equal(S.chunks('b1').length, 20, '48 小时内不整理');
  await pass(3 * DAY);
  const young = await open(S); await run(young.objs('b1')); const o = stroke(); L.set(o.id, o); young.write('b1', [o], []); await run(young.flush()); await pass(60_000);
  assert.equal(S.chunks('b1').length, 2); same(await load(S), [...L.values()]);
  for (const o of (await shards(S, 8, 1)).values()) L.set(o.id, o);
  await pass(3 * DAY); await load(S); await pass(60_000);
  assert.equal(S.chunks('b1').reduce((n, c) => n + Object.keys(c.d).length, 0), 0); same(await load(S), [...L.values()]);
});

vtest('整理：墓碑管着的物体还在别的大块里时，墓碑不能丢', async () => {
  const S = new Server(), s = await open(S), L = Array.from({ length: 45 }, () => stroke(250)); s.write('b1', L, []); await run(s.flush()); crash(s);
  const T = await open(S); await run(T.objs('b1')); T.write('b1', [], [L[3].id]); await run(T.flush()); crash(T); L.splice(3, 1);
  L.push(...(await shards(S, 9, 1)).values()); await pass(3 * DAY); const E = await open(S), n = S.chunks('b1').length; await run(E.objs('b1')); await pass(60_000);
  assert.ok(S.chunks('b1').length < n - 5); same(await load(S), L);
});

vtest('整理在任何一步中断、或两台设备同时整理：不丢东西，删掉的也不诈尸', async () => {
  for (const two of [false, true]) for (let stop = 1; stop < 32; stop += two ? 4 : 1) {
    const S = new Server(), L = await shards(S, 12);
    for (const [p, raw] of [...S.docs]) { const d = JSON.parse(raw); d.k = 'z' + d.k; if (!Object.keys(d.d).length) S.docs.set(p.replace(/[^/]+$/, d.k), JSON.stringify(d)); } // 更早一轮整理被中断留下的重复块
    await pass(3 * DAY); const before = S.chunks('b1').length;
    const a = await open(S), b = two && await open(S); let n = 0;
    a.C.hook = k => { if (k !== 'get' && ++n === stop) crash(a); return null; };
    await run(Promise.all([a.objs('b1'), b && b.objs('b1')]));
    for (let i = 0; i < 4; i++) { await pass(two ? 3000 : 15_000); same(await load(S), [...L.values()]); }
    await pass(60_000); same(await load(S), [...L.values()]); assert.ok(S.chunks('b1').length <= before + 2);
  }
});

vtest('整理途中旧块又被改写：那块保留', async () => {
  const S = new Server(), L = await shards(S, 10); await pass(3 * DAY);
  const s = await open(S), late = stroke(); await run(s.objs('b1'));
  const path = [...S.docs.keys()].filter(p => p.includes('/chunks/')).sort()[4], d = JSON.parse(S.docs.get(path));   // 时钟错乱的设备
  d.n++; d.g.push({ id: late.id, g: 'z', i: 0, n: 1, p: Buffer.from(late.pts.buffer).toString('base64') }); const { id, pts, bb, _path, ...st } = late; d.s.push({ id, v: 'z', g: 'z', o: st });
  S.docs.set(path, JSON.stringify(d)); await pass(60_000);
  assert.ok(S.docs.has(path)); same(await load(S), [...L.values(), late]);
});

vtest('页面开着好几天：过期的尾块不再改写', async () => {
  const S = new Server(), A = await open(S), [a, b, c] = [stroke(), stroke(), stroke()];
  A.write('b1', [a, b], []); await run(A.flush()); const [first] = [...S.docs];
  await pass(DAY); A.write('b1', [c], []); await run(A.flush());
  assert.equal(S.docs.get(first[0]), first[1]); same(await load(S), [a, b, c]);
});

vtest('别处删除的笔迹被整理掉之后，没见过删除的设备再移动它：连同笔迹救回来', async () => {
  for (const late of [false, true]) {
    const S = new Server(), L = await shards(S, 10), id = [...L.keys()][4];
    if (late) await pass(3 * DAY);
    const V = await open(S), seen = new Map((await run(V.objs('b1'))).map(o => [o.id, o])); V.C.hook = k => (k === 'set' ? { reject: 'unavailable' } : null); // V 自己不整理
    const D = await open(S); D.C.hook = V.C.hook; await run(D.objs('b1')); await pass(60_000); D.C.hook = () => null; D.write('b1', [], [id]); await run(D.flush()); crash(D);
    if (!late) await pass(3 * DAY);
    const n = S.chunks('b1').length, E = await open(S); await run(E.objs('b1')); await pass(60_000); assert.ok(S.chunks('b1').length < n, '已整理');
    assert.ok(!(await load(S)).has(id));
    V.C.hook = () => null; const m = { ...seen.get(id), x: 77 }; V.write('b1', [m], []); await run(V.flush());
    same(await load(S), [...L.values()].map(o => (o.id === id ? m : o)));
  }
});

/* ---------- 复查时发现的问题 ---------- */
const M = (o = {}) => ({ id: 'b1', name: '甲', cam: { z: 1 }, updated: 1, ...o }), list = async S => bare(await run((await open(S)).boards()));

vtest('打开列表之后仍拿旧信息存：不盖掉别人改的字段；从列表里改回以前的名字也算数', async () => {
  const S = new Server(), O = await open(S); await O.saveBoard(M()); await run(O.flush());
  const A = await open(S), [ma] = await run(A.boards()), B = await open(S), [mb] = await run(B.boards());
  await B.saveBoard({ ...mb, name: '乙', ai: 'B 的批注' }); await run(B.flush());
  await run(A.boards()); await A.saveBoard({ ...ma, cam: { z: 5 } }); await run(A.flush());      // A 手里还是打开时的那份
  assert.deepEqual(await list(S), [M({ name: '乙', ai: 'B 的批注', cam: { z: 5 } })]);
  const [m] = await run(A.boards()); m.name = '甲'; await A.saveBoard(m); await run(A.flush()); assert.equal((await list(S))[0].name, '甲');
});

vtest('改名报失败但其实写进去了，又改回来：以最后的为准', async () => {
  const S = new Server(), s = await open(S); await s.saveBoard(M()); await run(s.flush());
  s.C.hook = k => (k === 'update' ? { reject: 'unavailable', land: 10 } : null); await s.saveBoard(M({ name: '乙' })); await run(s.flush());
  s.C.hook = () => null; await s.saveBoard(M()); await run(s.flush()); assert.equal((await list(S))[0].name, '甲');
});

vtest('旧版删到一半留下的标记：不列出来，剩下的内容接着清干净', async () => {
  const S = new Server(), s = await open(S), root = 'data/users/u_1/wuya/boards/'; for (const id of ['b1', 'b2']) { await s.saveBoard(M({ id })); s.write(id, [stroke(), stroke()], []); } await run(s.flush());
  S.docs.set(root + 'b1', JSON.stringify({ id: 'b1', gone: 1 })); assert.deepEqual((await list(S)).map(b => b.id), ['b2']); await pass(5000);
  assert.deepEqual([...S.docs.keys()].filter(p => /boards\/~?(b1|1)(\/|$)/.test(p)), []); assert.equal((await load(S, 'b2')).size, 2);
});

vtest('删除的清理中断了，别的设备还在画：整块留下，不会被接着清掉；没再画就照删', async () => {
  for (const draw of [true, false]) {
    const S = new Server(), A = await open(S), L = [stroke(), stroke()]; await A.saveBoard(M()); A.write('b1', L, []); await run(A.flush());
    const B = await open(S), [mb] = await run(B.boards()); await run(B.objs('b1')); const o = stroke();
    B.write('b1', [o], []); await B.saveBoard({ ...mb, updated: 2 }); await run(B.flush());       // 删除之前画的不算
    A.C.hook = (k, p) => { if (k === 'delete' && p.includes('/chunks/')) A.C.dead = true; return null; }; await run(A.remove('b1')); await pass(3000);  // 第一块删掉后就断了
    const x = stroke(); if (draw) B.write('b1', [x], []); await B.saveBoard({ ...mb, updated: 9 }); await run(B.flush()); assert.equal(B.pending, false);
    const got = await list(S); await pass(20_000); assert.deepEqual(got, draw ? [M({ updated: 9 })] : []); assert.deepEqual(await list(S), got);
    if (draw) same(await load(S), [...L, o, x]); else assert.equal(S.docs.size, 0);
  }
});

vtest('删除报失败但其实晚到，期间继续画：不丢', async () => {
  const S = new Server(), s = await open(S), a = stroke(), o = stroke(); await s.saveBoard(M()); s.write('b1', [a], []); await run(s.flush());
  s.C.hook = (k, p) => (k !== 'get' && p.endsWith('/b1') ? { reject: 'unavailable', land: 1000 } : null); await assert.rejects(run(s.remove('b1')), { code: 'network' });
  s.C.hook = () => null; await pass(5000); s.write('b1', [o], []); await s.saveBoard(M({ updated: 2 })); await run(s.flush());
  assert.equal((await list(S)).length, 1); await pass(20_000); same(await load(S), [a, o]);
});

vtest('清理进行到一半时别的设备画了、移了旧笔迹：停手并放回已删的', async () => {
  for (let d = 0; d < 600; d += 100) {
    const S = new Server(), A = await open(S), L = Array.from({ length: 200 }, () => stroke(200)); await A.saveBoard(M()); A.write('b1', L, []); await run(A.flush());
    const B = await open(S), [mb] = await run(B.boards()), seen = new Map((await run(B.objs('b1'))).map(o => [o.id, o])), x = stroke(), m = { ...seen.get(L[3].id), x: 9 };
    A.C.lax = B.C.lax = true; await run(A.remove('b1')); await pass(d);
    B.write('b1', [x, m], []); await B.saveBoard({ ...mb, updated: 2 }); await run(B.flush()); await pass(30_000);
    assert.deepEqual(await list(S), [M({ updated: 2 })], `${d} 毫秒`); same(await load(S), [...L.map((o, i) => (i === 3 ? m : o)), x]);
  }
});

vtest('画板在别处删干净后，这边移动旧笔迹：整块按这边的样子补回来，不留空壳', async () => {
  for (const metaFirst of [true, false]) {
    const S = new Server(), A = await open(S), a = stroke(), t0 = note('旧字'); await A.saveBoard(M()); A.write('b1', [a, t0], []); await run(A.flush());
    const B = await open(S), [mb] = await run(B.boards()), seen = new Map((await run(B.objs('b1'))).map(o => [o.id, o]));
    await run(A.remove('b1')); await pass(20_000); assert.equal(S.docs.size, 0);
    const m = { ...seen.get(a.id), x: 5 }; B.write('b1', [m], []); if (!metaFirst) await run(B.flush()); await B.saveBoard({ ...mb, updated: 2 }); await run(B.flush());
    const t = await open(S), got = await run(t.objs('b1')); assert.deepEqual(t.errs, []); same(new Map(got.map(o => [o.id, o])), [m, t0]); assert.equal((await list(S))[0].name, '甲');
  }
});

vtest('长字段存到一半反复失败：接着存，不会每次重试都留下孤儿、吃光空间', async () => {
  const S = new Server(), s = await open(S), ai = 'x'.repeat(300_000), big = () => [...S.docs.keys()].filter(p => p.includes('/big/')).length; await s.saveBoard(M()); await run(s.flush());
  s.C.hook = (k, p) => (k === 'set' && p.endsWith('-1') ? { reject: 'unavailable' } : null);
  for (let i = 2; i < 8; i++) { await s.saveBoard(M({ ai, updated: i })); await run(s.flush()); } assert.equal(big(), 1);
  await s.saveBoard(M({ ai: ai + 'y', updated: 8 })); await run(s.flush()); await pass(3000); assert.equal(big(), 1, '换了内容，没用上的旧分片清掉');
  s.C.hook = k => (k === 'update' ? { reject: 'unavailable' } : null); await run(s.flush()); await s.saveBoard(M({ ai, updated: 9 })); await run(s.flush());
  s.C.hook = () => null; await run(s.flush()); await pass(5000); assert.equal(big(), 2); assert.deepEqual(await list(S), [M({ ai, updated: 9 })]);
});

vtest('空间已满时，从没存上过的画板也删得掉', async () => {
  const S = new Server(), s = await open(S); await s.saveBoard(M({ id: 'b0' })); await run(s.flush()); S.cap = S.size();
  await s.saveBoard(M()); s.write('b1', [stroke()], []); await run(s.flush()); assert.equal(s.pending, true);
  await run(s.remove('b1')); assert.equal(s.pending, false); await pass(10_000); assert.deepEqual((await list(S)).map(b => b.id), ['b0']);
});

vtest('笔迹存得上、画板信息一直存不上：也要报，且只报一次', async () => {
  const S = new Server(), s = await open(S); s.C.hook = (k, p) => (k !== 'get' && p.endsWith('/b1') ? { reject: 'unavailable' } : null);
  for (let i = 0; i < 20; i++) { s.write('b1', [stroke()], []); await s.saveBoard(M({ updated: i })); await pass(5000); }
  assert.deepEqual(s.errs.map(e => e.code), ['network']);
});

vtest('完全没有回音：读一分半钟内报错，删除五分钟出头报错', async () => {
  const S = new Server(), s = await open(S); await s.saveBoard(M()); await run(s.flush()); s.C.dead = true; let t = now;
  await assert.rejects(run(s.boards()), { code: 'network' }); assert.ok(now - t < 95_000, `${now - t}`); t = now;
  await assert.rejects(run(s.remove('b1')), { code: 'network' }); assert.ok(now - t < 305_000, `${now - t}`);
});

/* 随机多设备：随机故障、崩溃、跨天、并发整理。已确认保存且没人删过的物体必须都在，内容一致 */
vtest('模糊测试：确认存上的内容永不丢失', async () => {
  let acked = 0, compactions = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = random(seed); Math.random = random(seed + 1e6); const pick = L => L[Math.floor(rnd() * L.length)];
    const S = new Server(), T = new Map();        // id → {by: 改过它的会话, del, gone: 确认删掉它的会话, ok: 确认过的最新状态}
    S.latency = () => 20 + rnd() * 400; if (rnd() < 0.3) S.short = 3;
    const spawn = async () => {
      const s = await open(S); s.C.lax = true; s.dirty = [];
      s.C.hook = k => (rnd() < 0.12 ? { reject: pick(['unavailable', 'resource_exhausted']), land: k !== 'get' && rnd() < 0.4 ? rnd() * 20_000 : 0 } : null);
      s.onSaved = () => { for (const f of s.dirty) f(); s.dirty = []; };
      for (;;) { try { s.view = new Map((await run(s.objs('b1'))).map(o => [o.id, o])); return s; } catch { /* 再试 */ } }
    };
    const live = [await spawn(), await spawn()];
    for (let i = 0; i < 70; i++) {
      const j = Math.floor(rnd() * live.length), s = live[j], k = rnd();
      if (k < 0.75) {
        const put = [], del = [];
        for (let m = 0; m < 1 + rnd() * 3; m++) {
          const ids = [...s.view.keys()], q = rnd();
          if (q < 0.5 || !ids.length) { const o = rnd() < 0.8 ? stroke(5 + Math.floor(rnd() * 200)) : note('字'.repeat(1 + rnd() * 50)); s.view.set(o.id, o); T.set(o.id, { by: new Set([s]), del: false, gone: new Set(), ok: null }); put.push(o); }
          else if (q < 0.8) { const o = { ...s.view.get(pick(ids)), x: rnd() * 1e6 }; s.view.set(o.id, o); T.get(o.id).by.add(s); put.push(o); }
          else { const id = pick(ids); s.view.delete(id); T.get(id).del = true; del.push(id); }
        }
        const D = new Set(del), P = put.filter(o => !D.has(o.id)); s.write('b1', P, del);
        for (const o of P) s.dirty.push(() => { T.get(o.id).ok = o; }); for (const id of del) s.dirty.push(() => { T.get(id).gone.add(s); });
        if (!s.pending) assert.ok(P.length === 0, '写入后应为未保存');
      } else if (k < 0.8) { crash(s); live[j] = await spawn(); }                       // 崩溃，在途写入可能仍会落地
      else if (k < 0.85) { await run(s.flush()); if (!s.pending) { crash(s); live[j] = await spawn(); } }
      else if (k < 0.9) await pass(rnd() * 5 * DAY);
      else if (k < 0.93 && live.length < 4) live.push(await spawn());
      await pass(rnd() * 4000);
    }
    for (const s of live) for (let i = 0; i < 40 && s.pending; i++) await pass(10_000);
    await pass(3 * DAY); for (let i = 0; i < 2; i++) { const n = S.chunks('b1').length; const z = await open(S); await run(z.objs('b1')); await pass(120_000); if (S.chunks('b1').length < n) compactions++; }
    const got = await load(S);
    for (const [id, t] of T) {
      if (!t.del && t.ok) {
        acked++; assert.ok(got.has(id), `seed ${seed}: 丢了 ${id}`);
        const g = pub(got.get(id)), w = pub(t.ok); if (t.by.size > 1) { delete g.x; delete w.x; } // 多个会话改过同一物体：只要求物体和内容还在
        else if ([...t.by][0].C.dead) { delete g.x; delete w.x; }  // 崩溃会话的最后一次移动可能已落地但未确认
        assert.deepEqual(g, w, `seed ${seed}`);
      }
      if (t.by.size === 1 && t.gone.has([...t.by][0])) assert.ok(!got.has(id), `seed ${seed}: 删掉的 ${id} 又出现`);
    }
  }
  assert.ok(acked > 1000, `样本 ${acked}`); assert.ok(compactions > 20, `整理 ${compactions}`);
});
