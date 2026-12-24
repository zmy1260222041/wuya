import test from 'node:test'; import assert from 'node:assert/strict';
import { Store, importJSON, exportJSON, pack, unpack } from '../src/store.js';

/* ---------- 假的 IndexedDB：只做 store.js 用到的部分。net 决定它怎么坏 ---------- */
function fake() {
  const net = { down: false, hang: false, fail: null, opens: 0, dbs: [] }, data = { boards: new Map(), objs: new Map() }, K = (n, v) => (n === 'boards' ? v.id : v.b + '|' + v.id);
  let line = Promise.resolve(); const task = () => new Promise(r => setImmediate(r));
  class Tx {
    constructor(db) { if (db.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError'); this.ops = []; this.end = false; line = line.then(() => this.run()); }
    objectStore(n) {
      const op = f => { const r = {}; this.ops.push([r, f]); return r; }, S = D => D[n];
      return { getAll: () => op(D => [...S(D).values()].map(v => ({ ...v }))), put: v => op(D => { S(D).set(K(n, v), { ...v }); }), delete: k => op(D => { S(D).delete(Array.isArray(k) ? k.join('|') : k); }),
        index: () => ({ getAll: b => op(D => [...S(D).values()].filter(v => v.b === b).map(v => ({ ...v }))), openKeyCursor: b => { const r = op(D => { const L = [...S(D).values()].filter(v => v.b === b), at = i => (i < L.length ? { primaryKey: [L[i].b, L[i].id], continue: () => this.ops.push([r, () => at(i + 1)]) } : null); return at(0); }); return r; } }) };
    }
    async run() {
      await task(); if (net.hang) return; const D = { boards: new Map(data.boards), objs: new Map(data.objs) };
      while (this.ops.length && !this.end) { const [r, f] = this.ops.shift(); r.result = f(D); r.onsuccess?.(); await task(); }
      if (net.fail) this.error = new DOMException('x', net.fail);
      if (this.end || net.fail) { this.end = true; return this.onabort?.(); }
      this.end = true; Object.assign(data, D); this.oncomplete?.();
    }
    abort() { if (this.end) throw new DOMException('done', 'InvalidStateError'); this.end = true; }
  }
  globalThis.indexedDB = { open() { net.opens++; const r = {}, d = { closed: false, close() { d.closed = true; }, transaction: () => new Tx(d) }; setImmediate(() => { if (net.down) { r.error = new DOMException('Connection to Indexed Database server lost', 'UnknownError'); return r.onerror(); } net.dbs.push(d); r.result = d; r.onsuccess(); }); return r; } };
  return { net, data, cut: () => net.dbs.forEach(d => d.close()), ids: b => [...data.objs.values()].filter(v => v.b === b).map(v => v.id).sort() };
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
const O = (id, x = 0) => ({ id, k: 'ink', x, xl: 0, y: 0, yl: 0, s: 1, r: 0, z: 1, c: 'ink', pts: new Float32Array([0, 0, 1]), bb: [0, 0, 1, 1] }), M = (id, updated = 1) => ({ id, name: id, updated });
const stest = (name, f) => test(name, async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 }); const F = fake(), s = await Store.open(), log = []; s.onError = (e, stuck) => log.push(stuck ? 'stuck' : 'err'); s.onSaved = () => log.push('saved');
  await f({ ...F, s, log, pass: async ms => { for (let n = 0; n < ms; n += 250) { t.mock.timers.tick(Math.min(250, ms - n)); await settle(); } } });
});

stest('连接断了：自己重连接着存，不惊动用户，画板列表照常', async ({ s, log, pass, cut, ids, net }) => {
  await s.saveBoard(M('b')); s.write('b', [O('1')], []); await pass(200); cut(); s.write('b', [O('2')], []); assert(s.pending); await pass(200);
  assert.deepEqual(ids('b'), ['1', '2']); assert.equal(net.opens, 2); assert(!log.includes('err')); assert(!s.pending); cut(); assert.deepEqual((await s.boards()).map(b => b.id), ['b']); cut(); assert.equal((await s.objs('b')).length, 2);
});
stest('接不上：一直留着、一直重试；接上后存好并报 onSaved；拖久了只提醒一次备份', async ({ s, log, pass, cut, ids, net }) => {
  await s.saveBoard(M('b')); await pass(10); log.length = 0; net.down = true; cut(); s.write('b', [O('1')], []); await pass(200); assert.deepEqual(log, ['err']); assert(s.pending);
  s.write('b', [O('2')], []); s.write('b', [], ['1']); await pass(30_000); assert(s.pending); assert.equal(log.filter(x => x === 'stuck').length, 1, '劝备份只说一次'); assert(log.length < 15, '重试越来越稀 ' + log.length); assert.deepEqual(ids('b'), []);
  net.down = false; log.length = 0; await pass(16_000); assert.deepEqual(ids('b'), ['2']); assert.deepEqual(log, ['saved']); assert(!s.pending);
});
stest('故障不久、期间一直在画：接上后一两秒内就存好', async ({ s, pass, cut, ids, net }) => {
  net.down = true; cut(); for (let i = 0; i < 12; i++) { s.write('b', [O('p' + i)], []); await pass(150); } net.down = false; await pass(1500); assert.equal(ids('b').length, 12);
});
stest('先失败的一批重试时不会盖掉后来的改动', async ({ s, pass, ids, net, data }) => {
  net.fail = 'UnknownError'; s.write('b', [O('1', 1), O('2')], []); await pass(130); net.fail = null; s.write('b', [O('1', 9)], ['2']); await pass(3000); assert.deepEqual(ids('b'), ['1']); assert.equal(data.objs.get('b|1').x, 9);
});
stest('还没存上的笔迹，重新打开画板时也看得到', async ({ s, pass, net }) => {
  s.write('b', [O('1'), O('2')], []); await pass(200); net.fail = 'QuotaExceededError'; s.write('b', [O('3')], ['1']); await pass(200); assert.deepEqual((await s.objs('b').catch(() => [])).length, 0, '读也失败时要抛错'); net.fail = null;
  const p = s.objs('b'); await settle(); assert.deepEqual((await p).map(o => o.id).sort(), ['2', '3']);
});
stest('空间满了：不反复重连', async ({ s, pass, net }) => { const n = net.opens; net.fail = 'QuotaExceededError'; s.write('b', [O('1')], []); await pass(5000); assert.equal(net.opens, n); assert(s.pending); });
stest('画板信息存不上也重试，不抛错', async ({ s, log, pass, cut, net, data }) => {
  net.down = true; cut(); await s.saveBoard(M('b')); assert.deepEqual(log, ['err']); net.down = false; await pass(1100); assert(data.boards.has('b')); assert.equal(log.at(-1), 'saved');
});
stest('库读不到：给出上次的列表好去备份；从来没读到过就说清楚，不能当成没有画板', async ({ s, pass, cut, net }) => {
  await s.saveBoard(M('a', 1)); await s.saveBoard(M('b', 2)); net.down = true; cut(); assert.deepEqual((await s.boards()).map(b => b.id), ['b', 'a']); await assert.rejects(s.objs('a'), /暂时读不到/);
  net.down = false; const p = Store.open(); await settle(); const t = await p; net.down = true; cut(); await assert.rejects(t.boards(), /暂时读不到/);
});
stest('删除画板：队里还没存上的一起丢掉，不会再写回去', async ({ s, pass, cut, ids, net, data }) => {
  await s.saveBoard(M('b')); s.write('b', [O('1'), O('2')], []); await pass(200); s.write('b', [O('3')], []); s.write('c', [O('9')], []); const p = s.remove('b'); await settle(); await p; await pass(3000);
  assert.deepEqual(ids('b'), []); assert.deepEqual(ids('c'), ['9']); assert(!data.boards.has('b')); assert.deepEqual(await s.boards(), []);
});
stest('库没有回音：一分钟后当作失败重试，不会永远卡住', async ({ s, log, pass, ids, net }) => {
  net.hang = true; s.write('b', [O('1')], []); await pass(30_000); assert.deepEqual(log, []); net.hang = false; await pass(35_000); assert.deepEqual(ids('b'), ['1']); assert.equal(log.at(-1), 'saved');
});
test('没有 IndexedDB 时退回内存，并如实报告', async () => {
  globalThis.indexedDB = { open() { throw new DOMException('no', 'SecurityError'); } }; const s = await Store.open(); assert.equal(s.durable, false); let n = 0; s.onSaved = () => n++;
  await s.saveBoard(M('b')); s.write('b', [O('1'), O('2')], []); s.write('b', [], ['1']); await s.flush(); assert.deepEqual((await s.objs('b')).map(o => o.id), ['2']); assert.equal((await s.boards()).length, 1); assert(n > 0); await s.remove('b'); assert.equal((await s.boards()).length, 0); assert.equal((await s.objs('b')).length, 0);
});

/* ---------- 备份文件 ---------- */
const raw = (pts, o = {}) => ({ ...pack(O('x')), pts: pack({ pts: new Float32Array(pts) }).pts, ...o }), file = (objs, o = {}) => JSON.stringify({ app: 'wuya', v: 1, name: 'n', objs, ...o });
test('坏数值被挡在外面，好的照样导入，并数出跳过几个', () => {
  const far = raw([0, 0, 2, 1e12, 0, 2]), neg = raw([0, 0, -2]), nan = raw([0, NaN, 2]);
  const d = importJSON(file([raw([0, 0, 2, 5, 5, 0]), far, neg, nan, raw([0, 0, 2], { s: 1e300 }), raw([0, 0, 2], { s: 0 }), raw([0, 0, 2], { x: 1e300 }), null, 7]));
  assert.equal(d.objs.length, 1); assert.equal(d.skipped, 8);
});
test('文字：导入时长度、宽度、字号、外框都有上限', () => {
  const { objs: [t] } = importJSON(file([{ k: 'text', text: '学'.repeat(30000), w: 1e9, fs: 1e9, bb: [0, 0, 1e300, 1] }])); assert.equal(t.text.length, 5000); assert(t.w <= 4000 && t.fs <= 200); assert(t.bb.every(v => Math.abs(v) < 1e6));
  assert.equal(unpack({ k: 'text', text: '学'.repeat(30000) }).text.length, 30000, '云端读回自己的内容，不能截短');
});
test('视角里有坏数值就不用它', () => { assert.equal(importJSON(file([], { cam: { x: 'a', y: 0, z: 1 } })).cam, null); assert.equal(importJSON(file([], { cam: { x: 0, y: 0, z: -1 } })).cam, null); assert.deepEqual(importJSON(file([], { cam: { x: 1, xl: 0, y: 2, yl: 0, z: 3 } })).cam, { x: 1, xl: 0, y: 2, yl: 0, z: 3 }); });
test('自己导出的，原样读得回来：最深、最浅、最远的地方也一样', () => {
  const L = [[1, 0], [1e-12, 1e15], [1e12, -1e18]].map(([s, x], i) => ({ ...O('o' + i, x), xl: 1e-9, s, z: i, r: 1.5, pts: new Float32Array([0, 0, 1.5, 3000, -2000, 70]) })), d = importJSON(exportJSON({ name: '我', cam: null }, L)); assert.equal(d.skipped, 0);
  d.objs.forEach((o, i) => { for (const k of ['x', 'xl', 'y', 'yl', 's', 'r', 'z', 'c']) assert.equal(o[k], L[i][k]); assert.deepEqual(o.pts, L[i].pts); });
  assert.throws(() => importJSON('{}'), /不是无涯的备份文件/);
});
