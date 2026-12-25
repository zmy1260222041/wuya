// 添加到主屏幕以后：假装自己是 iPad 上的主屏幕 App 或浏览器标签页，看提示、窗口按钮、备份、听写、被系统抢走的笔迹
import assert from 'node:assert'; import { chromium, serve, jobs, shot } from './lib.mjs';
const srv = await serve('force'), b = await chromium.launch(), bad = [];
const page = async (name, { app, w = 1180, h = 820, screen = [w, h], cfg = {} }, f) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, screen: { width: screen[0], height: screen[1] }, hasTouch: true, acceptDownloads: true }), p = await ctx.newPage(), errs = []; p.setDefaultTimeout(5000); p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(([app, cfg]) => {
    for (const [k, v] of Object.entries({ standalone: app, platform: 'MacIntel', maxTouchPoints: 5 })) Object.defineProperty(navigator, k, { configurable: true, get: () => v });
    window.shared = []; navigator.canShare = o => !!o.files?.length; navigator.share = async o => { if (window.shareFail) throw new DOMException('x', window.shareFail); shared.push([o.files[0].name, o.files[0].type, await o.files[0].text()]); };
    if (Object.keys(cfg).length && !localStorage['wuya.cfg']) localStorage['wuya.cfg'] = JSON.stringify(cfg);
  }, [app, cfg]);
  const go = async () => { await p.goto(srv.url); await p.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯', null, { timeout: 15000 }); };
  const it = async (t, g) => { try { await g(); console.log('ok', name, t); } catch (e) { bad.push(t); console.log('不通过', name, t, '\n     ', e.message.split('\n').slice(0, 4).join('\n      ')); } };
  await go(); await f({ p, it, go, toast: () => p.evaluate(() => { const t = document.getElementById('toast'); return t.hidden ? '' : t.innerText; }), left: () => p.evaluate(() => document.getElementById('top').getBoundingClientRect().left) });
  if (errs.length) { bad.push(name); console.log('不通过', name, '页面报错', errs.join('\n')); } await ctx.close();
};
const backup = async p => { await p.click('#bBoards'); await p.click('#boards .more'); await p.click('text=备份到文件'); await p.waitForTimeout(250); };
await jobs([
  () => page('换画板', { app: true }, async ({ p, it, toast }) => { await it('示例图的提示只跟着示例图：换到新画板就收起来，过一会儿也不回来', async () => { assert.match(await toast(), /示例图/); await p.click('#bBoards'); await p.click('#bNew'); await p.waitForFunction(() => document.getElementById('toast').hidden); await p.evaluate(() => { const s = document.getElementById('bSet'); s.click(); }); await p.waitForTimeout(300); assert.equal(await toast(), ''); }); }),
  () => page('换画板（标签页）', {}, async ({ p, it, toast }) => { await it('先建了自己的画板，再点“先在这里试试”：不说示例图的事', async () => { assert.match(await toast(), /先装再画/); await p.click('#bBoards'); await p.click('#bNew'); await p.waitForFunction(() => !/示例/.test(document.getElementById('boardName').textContent)); await p.waitForTimeout(400); if (await p.locator('text=先在这里试试').count()) await p.click('text=先在这里试试'); await p.waitForTimeout(400); assert.doesNotMatch(await toast(), /示例图/); }); }),
  () => page('标签页', { app: false }, async ({ p, it, go, toast }) => {
    await it('第一次打开：先教怎么装，再看示例', async () => { assert.match(await toast(), /先装再画.*添加到主屏幕/s); await p.screenshot({ path: shot('home-tab') }); await p.click('text=先在这里试试'); assert.match(await toast(), /示例图/); });
    await it('设置里写着怎么装、画板不会带过去', async () => { await p.click('#bSet'); assert.match(await p.innerText('#dSet'), /装成 App[\s\S]*添加到主屏幕[\s\S]*备份/); await p.click('#dSet [data-close]'); });
    await it('再打开：提醒先备份，点一下就到画板列表；最多三次', async () => {
      for (let i = 0; i < 3; i++) { await go(); assert.match(await toast(), /先备份/); } await p.click('text=去备份'); await p.waitForFunction(() => document.getElementById('dBoards').open); await go(); assert.equal(await toast(), '');
    });
  }),
  () => page('主屏幕 App', { app: true }, async ({ p, it, toast, left }) => {
    await it('不再教怎么装；整屏时画板名在原位', async () => { assert.doesNotMatch(await toast(), /主屏幕/); assert(await left() < 20); await p.click('#bSet'); assert.doesNotMatch(await p.innerText('#dSet'), /装成 App/); await p.click('#dSet [data-close]'); });
    await it('备份走系统分享，文件能再导入', async () => { await backup(p); const [[n, t, s]] = await p.evaluate(() => shared); assert.match(n, /\.wuya\.json$/); assert.equal(t, 'application/json'); assert(JSON.parse(s).objs?.length || s.length > 500); });
    await it('分享时点了取消：不报错。真没存成：说再试一次，不叫他去浏览器', async () => {
      await p.click('#dBoards [data-close]'); await p.evaluate(() => { document.getElementById('toast').hidden = true; window.shareFail = 'AbortError'; }); await backup(p); assert.equal(await toast(), '');
      await p.click('#dBoards [data-close]'); await p.evaluate(() => { window.shareFail = 'NotAllowedError'; }); await backup(p); const t = await toast(); assert.match(t, /没有保存文件.*再点一次/s); assert.doesNotMatch(t, /浏览器/); await p.click('#dBoards [data-close]');
    });
    await it('笔写到一半被系统抢走：写出来的留着；刚碰到就被抢走的不留', async () => {
      const n = () => p.evaluate(async () => { const m = await import('/src/main.js'); return m.board.objs.length; }), draw = d => p.evaluate(d => { const el = document.getElementById('stage'), ev = (t, x) => el.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: 'pen', clientX: x, clientY: 700, pressure: .5, bubbles: true, cancelable: true })); ev('pointerdown', 700); for (let i = 1; i <= 8; i++) ev('pointermove', 700 + d * i / 8); ev('pointercancel', 0); }, d);
      const a = await n(); await draw(120); assert.equal(await n(), a + 1); await draw(6); assert.equal(await n(), a + 1);
    });
  }),
  () => page('小窗口', { app: true, w: 800, h: 700, screen: [1180, 820] }, async ({ p, it, left }) => {
    await it('窗口模式：给左上角的系统按钮让出位置，拉满就回到原位', async () => { assert(await left() > 70); await p.screenshot({ path: shot('home-window') }); await p.setViewportSize({ width: 1180, height: 820 }); await p.waitForTimeout(200); assert(await left() < 20); await p.setViewportSize({ width: 820, height: 1160 }); await p.waitForTimeout(200); assert(await left() < 20, '竖着的整屏'); });
  }),
  () => page('只有 Claude 的 key', { app: true, cfg: { brain: 'anthropic', keys: { anthropic: 'x' }, voiceMode: 'stream', hear: true, liveSeen: true } }, async ({ p, it }) => {
    await it('主屏幕 App 里不开系统听写，说清楚原因，对话照开', async () => { const e = await p.evaluate(async () => { const { webPlatform } = await import('/src/platform/web.js'), { loadCfg } = await import('/src/config.js'); const P = webPlatform({ cfg: loadCfg(), needKey() { } }); return [P.where, await P.makeEars({}).then(() => '开了', x => x.code + ' ' + x.hint)]; }); assert.equal(e[0], 'app'); assert.match(e[1], /^mic .*听写不可靠.*Gemini/); });
  }),
], 3);
await b.close(); srv.close(); process.exit(bad.length ? 1 : 0);
