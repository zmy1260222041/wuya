// 断网后还能不能打开、之前画的在不在。关掉服务器来模拟断网。
import assert from 'node:assert'; import { chromium, serve } from './lib.mjs';
const srv = await serve(false), b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true }), p = await ctx.newPage(); let ok = true;
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.setDefaultTimeout(8000);
const booted = () => p.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯', null, { timeout: 15000 });
try {
  await p.goto(srv.url); await booted();
  const n = await p.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); const r = await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(ok => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); setTimeout(ok, 4000); }); return (await (await caches.open((await caches.keys()).find(k => k.includes('shell')))).keys()).length; });
  console.log('缓存文件数', n); assert(n > 25);
  await p.click('text=画我自己的').catch(() => {}); await p.waitForTimeout(300);
  await p.evaluate(async () => { const m = await import('/src/main.js'), B = await import('/src/board.js'); m.board.do({ add: [B.makeInk(m.cam.world(300, 300), 1, [0, 0, 2, 60, 40, 2, 120, 0, 2], 'ink')] }); window.__n = m.board.size ?? [...m.board.objs?.values?.() || []].length; });
  const name = await p.innerText('#boardName'); await p.waitForTimeout(1500); srv.close(); await ctx.setOffline(true);
  await p.reload(); await booted(); assert.equal(await p.innerText('#boardName'), name);
  const kept = await p.evaluate(async () => { const m = await import('/src/main.js'); let n = 0; const o = m.board.items || m.board.objs || m.board.all; for (const _ of (typeof o === 'function' ? m.board.all() : o.values())) n++; return n; }); console.log('断网重开后笔画', kept); assert.equal(kept, 1);
  const q = await ctx.newPage(); await q.goto(srv.url + 'privacy.html').catch(() => {}); assert.equal(await q.locator('#orb').count(), 0, '打不开隐私说明时，不能拿画板顶上');
} catch (e) { ok = false; errs.push(e.message); }
console.log(errs.join('\n') || 'offline ok'); await b.close(); process.exit(ok && !errs.length ? 0 : 1);
