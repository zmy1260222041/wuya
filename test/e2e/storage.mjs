// 存储：数据库连接断了能自己接上，接不上时不丢东西、还能备份；坏的备份文件不会把人锁在外面。
import { open, shot } from './lib.mjs'; import assert from 'node:assert';
const HOOK = () => { const O = IDBFactory.prototype.open; window.__dbs = []; IDBFactory.prototype.open = function (...a) { if (window.__down) throw new DOMException('Connection to Indexed Database server lost', 'UnknownError'); const r = O.apply(this, a); r.addEventListener('success', () => __dbs.push(r.result)); return r; }; };
const job = async (name, f) => { const t = await open({ init: HOOK }), { page, errs, close } = t; try { await page.click('#toast button'); await page.waitForTimeout(500); await f(page, errs); } catch (e) { errs.push('T ' + e.message); } await Promise.race([page.screenshot({ path: shot(name) }), new Promise(r => setTimeout(r, 3000))]).catch(() => { }); console.log(name, errs.join('\n') || 'ok'); await close(); return !errs.length; };
const draw = async (p, L) => { for (const y of L) { await p.evaluate(y => window.pen([[300, y], [350, y + 5], [420, y]]), y); await p.waitForTimeout(150); } }, count = p => p.evaluate(async () => (await import('/src/main.js')).board.objs.length);
const PROVEN = 1500;          // 打开后撑过一小会儿，才会被记成下次启动要打开的画板
const booted = p => p.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯', null, { timeout: 8000 }), reload = async p => { await p.reload({ timeout: 8000 }); await booted(p); await p.waitForTimeout(300); };
const cut = p => p.evaluate(() => { for (const d of __dbs) d.close(); }), list = async p => { await p.click('#bBoards'); await p.waitForTimeout(400); return p.evaluate(() => document.getElementById('dBoards').open); };
const F = L => btoa(String.fromCharCode(...new Uint8Array(new Float32Array(L).buffer))), ink = (L, o = {}) => ({ id: 'i', k: 'ink', x: 0, y: 0, s: 1, z: 1, c: 'ink', pts: F(L), ...o }), good = ink([0, 0, 2, 40, 20, 2, 90, 0, 2]);
const load = async (p, objs) => { await p.setInputFiles('#fImport', { name: 'x.wuya.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'wuya', v: 1, name: '导入的', objs })) }); await p.waitForFunction(() => document.getElementById('boardName').textContent === '导入的', null, { timeout: 5000 }); };
const alive = p => Promise.race([p.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0, true)))), new Promise(r => setTimeout(r, 4000, false))]);
const ok = await Promise.all([
  job('s1', async p => { // 连接断开一次：后面画的都还在，列表照常打开
    await draw(p, [200]); await p.waitForTimeout(400); await cut(p); await draw(p, [260, 320, 380]); await p.waitForTimeout(600); await cut(p); assert(await list(p), '列表打不开'); await p.click('#dBoards [data-close]');
    await cut(p); await draw(p, [440]); await p.waitForTimeout(600); await reload(p); assert.equal(await count(p), 5, '重新打开后少了笔画'); assert.equal(await p.innerText('#saved'), '');
  }),
  job('s2', async p => { // 一时接不上：不丢、说清楚、还能打开列表去备份；接上后自己存好
    await draw(p, [200]); await p.waitForTimeout(400); await p.evaluate(() => { window.__down = true; }); await cut(p); await draw(p, [260, 320]); await p.waitForTimeout(500); assert.match(await p.innerText('#saved'), /保存失败/);
    assert(await list(p), '存不上的时候更要能打开列表去备份'); assert(await p.locator('#boards li').count() >= 2); await p.click('#dBoards [data-close]');
    await p.evaluate(() => { window.__down = false; }); await p.waitForTimeout(3500); await reload(p); assert.equal(await count(p), 3, '接上之后没有补存');
  }),
  job('s3', async p => { // 坏数值：跳过坏的，好的照样导入；页面不卡，重开也不卡
    await load(p, [good, ink([0, 0, 2, 1e12, 0, 2]), ink([0, 0, -2, 40, 0, -2]), ink([0, 0, 2, 9, 9, 2], { s: 1e300 }), ink([0, 0, 2, 9, 9, 2], { x: 1e300 })]); assert(await alive(p), '导入后卡死'); assert.equal(await count(p), 1); await p.waitForTimeout(PROVEN); await reload(p); assert(await alive(p), '重开后卡死'); assert.equal(await p.innerText('#boardName'), '导入的');
  }),
  job('s6', async p => { // 坏文件里带着极深的视角：放大几万亿倍看一条很粗的笔迹，也不能卡
    await p.setInputFiles('#fImport', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'wuya', name: '导入的', cam: { x: -7e5, xl: 0, y: 2e5, yl: 0, z: 9e11 }, objs: [ink([-9e5, 0, 0, 5e5, 6e5, 9e5, -7e5, -3e5, 0, 0, 9e5, 7e5, 2e5, -8e5, 9e5])] })) });
    await p.waitForFunction(() => document.getElementById('boardName').textContent === '导入的', null, { timeout: 5000 }); await p.waitForTimeout(PROVEN); await reload(p); assert(await alive(p), '重开后卡死');
    const ms = await p.evaluate(async () => { const m = await import('/src/main.js'); let w = 0; for (let i = 0; i < 40; i++) { m.cam.set({ x: -9e5 + 4.5e4 * i, xl: 0, y: 3e4 * i, yl: 0, z: 9e11 }); const t = performance.now(); m.rnd.dirty = true; m.rnd.frame(); w = Math.max(w, performance.now() - t); } return w; }); assert(ms < 500, `一帧画了 ${ms | 0}ms`);
  }),
  job('s4', async p => { // 一行三万字
    await load(p, [good, { id: 't', k: 'text', x: 0, y: 50, s: 1, z: 2, text: '学'.repeat(30000), w: 1e9, fs: 18 }, { id: 'u', k: 'text', x: 0, y: 90, s: 1, z: 3, text: 'a'.repeat(30000), w: 240, fs: 1e9 }]); assert(await alive(p), '导入后卡死'); await p.waitForTimeout(PROVEN); await reload(p); assert(await alive(p), '重开后卡死'); assert.equal(await count(p), 3);
  }),
  job('s5', async (p, errs) => { // 旧版本已经把坏数据存进库里的画板，现在也要打得开
    await p.waitForTimeout(PROVEN); await p.evaluate(async () => { const id = JSON.parse(localStorage.getItem('wuya.cfg')).board, t = __dbs[0].transaction('objs', 'readwrite'), O = t.objectStore('objs'), b = { b: id, k: 'ink', x: 0, xl: 0, y: 0, yl: 0, s: 1, r: 0, z: 1, c: 'ink' };
      O.put({ ...b, id: 'far', pts: new Float32Array([0, 0, 2, 1e12, 0, 2]), bb: [-2, -2, 1e12, 2] }); O.put({ ...b, id: 'neg', pts: new Float32Array([0, 0, -2, 40, 0, -2]), bb: [-2, -2, 42, 2] }); O.put({ ...b, id: 'long', k: 'text', text: '学'.repeat(30000), w: 1e9, fs: 18, bb: [0, 0, 400, 30] }); await new Promise(r => { t.oncomplete = r; }); });
    await reload(p); assert(await alive(p), '打开后卡死'); await p.evaluate(async () => { const m = await import('/src/main.js'); m.cam.set({ x: 20, xl: 0, y: 0, yl: 0, z: 100 }); m.rnd.touch(); await new Promise(r => setTimeout(r, 300)); }); assert(await list(p), '到不了别的画板');
  }),
]);
process.exit(ok.every(Boolean) ? 0 : 1);
