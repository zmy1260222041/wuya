// 更新到一半：有的文件慢、有的临时取不到。不管怎样都要能打开，而且不能新旧混着用。
import assert from 'node:assert'; import http from 'node:http'; import { chromium, serve, jobs } from './lib.mjs';
const real = await serve(false), b = await chromium.launch(), bad = [];
const rig = async (name, f) => {
  const S = { v: 1, delay: {}, down: new Set(), log: [] };
  const srv = http.createServer(async (q, r) => {
    const u = q.url.split('?')[0]; S.log.push(u); if (S.delay[u]) await new Promise(ok => setTimeout(ok, S.delay[u])); if (S.down.has(u)) { r.writeHead(503); return r.end(); }
    const x = await fetch(new URL(q.url, real.url)); let t = Buffer.from(await x.arrayBuffer()); if (/^\/src\/.*\.js$/.test(u)) t = t + `\n;(globalThis.__v ??= {})['${u}'] = ${S.v};` + (S.v > 1 && u === '/src/tools.js' ? '\nexport const added = 1;' : '');
    if (S.v > 1 && u === '/src/main.js') t = `import { added } from './tools.js';\n` + t; r.writeHead(x.status, { 'content-type': x.headers.get('content-type') }); r.end(t);
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${srv.address().port}/`, ctx = await b.newContext({ viewport: { width: 1180, height: 820 } }), p = await ctx.newPage();
  const up = () => p.waitForFunction(() => { const t = document.getElementById('boardName')?.textContent; return t && t !== '无涯'; }, null, { timeout: 25000 }), vers = () => p.evaluate(() => [...new Set(Object.values(globalThis.__v))].join());
  await p.goto(url); await up(); await p.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(ok => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true })); });
  await p.waitForFunction(async () => { const k = await caches.keys(); let n = 0; for (const c of k) n += (await (await caches.open(k[0])).keys()).length; return n > 25; }); S.v = 2;
  try { await f({ S, p, up, vers, open: async () => { const t = Date.now(); await p.goto(url); await up(); return Date.now() - t; } }); console.log('ok', name); } catch (e) { bad.push(name); console.log('不通过', name, e.message.split('\n').slice(0, 4).join('\n')); } await ctx.close(); srv.close();
};
await jobs([
  () => rig('网速正常：马上用上新版', async ({ open, vers }) => { await open(); assert.equal(await vers(), '2'); }),
  () => rig('首页慢：3 秒后整个用旧版，不混；下一次用新版', async ({ S, open, vers }) => { S.delay['/'] = 6000; const ms = await open(); assert.equal(await vers(), '1'); assert(ms < 6000, `等了 ${ms}ms`); S.delay = {}; await open(); assert.equal(await vers(), '2'); }),
  () => rig('个别文件慢 5 秒：等它，不拿旧的顶', async ({ S, open, vers }) => { S.delay['/src/tools.js'] = 5000; await open(); assert.equal(await vers(), '2'); }),
  () => rig('首页是新的，有个文件临时取不到、旧的又对不上：自己重来一次就好', async ({ S, p, open, vers }) => { S.down.add('/src/tools.js'); p.on('pageerror', () => S.down.clear()); await open(); assert.equal(await vers(), '2'); assert.equal(await p.evaluate(() => sessionStorage.wuyaAgain ?? null), null); }),
  () => rig('一直取不到：说明白，不是白屏，也不反复刷新', async ({ S, p, open }) => { S.down.add('/src/tools.js'); await open(); assert.match(await p.innerText('#boardName'), /没有打开/); const n = S.log.filter(u => u === '/').length; await p.waitForTimeout(1500); assert.equal(S.log.filter(u => u === '/').length, n); }),
], 3);
await b.close(); real.close(); process.exit(bad.length ? 1 : 0);
