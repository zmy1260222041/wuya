// key 和画面只到该去的地方；没有 https 时除了麦克风都能用。用真的适配器和平台层，不经过界面；外面的网络全是假的。
import assert from 'node:assert'; import http from 'node:http'; import { chromium, serve } from './lib.mjs';
const srv = await serve(false), errs = [], b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--host-resolver-rules=MAP wuya.test 127.0.0.1', '--no-proxy-server'] });
/** 一张只有模块、没有界面的页面。seen 记下每个发往外面的请求；fake 为 false 时不拦截（拦截会改变浏览器对跳转的处理） */
async function page({ origin = srv.url, fake = true } = {}) {
  const ctx = await b.newContext(), p = await ctx.newPage(), seen = []; p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  if (fake) await ctx.route(u => u.hostname !== '127.0.0.1' && u.hostname !== 'wuya.test', async r => {
    const q = r.request(), H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization' }; if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: H });
    const h = q.headers(); seen.push([new URL(q.url()).host, h.authorization || h['x-goog-api-key'] || h['x-api-key'] || '']); await r.fulfill({ status: 401, headers: H, body: '{"error":{"message":"no"}}' });
  });
  await p.goto(origin + 'package.json');
  await p.evaluate(async () => {
    window.C = await import('/src/config.js'); window.A = await import('/src/ai/audio.js'); const { webPlatform } = await import('/src/platform/web.js');
    window.asked = 0; window.cfg = C.loadCfg(); window.plat = webPlatform({ cfg, needKey: () => asked++ });
    window.why = f => Promise.resolve().then(f).then(() => null, e => e.hint || 'RAW ' + e.message); window.sleep = ms => new Promise(r => setTimeout(r, ms));
    window.ws = []; window.WebSocket = class { constructor(url, protocols) { ws.push([new URL(url).host, protocols[1]]); setTimeout(() => this.onclose?.({ code: 1006, reason: '' }), 20); } send() { } close() { } };
    window.mics = 0; const md = navigator.mediaDevices; if (md) { const g = md.getUserMedia.bind(md); md.getUserMedia = c => { mics++; return g(c); }; }
    window.voice = async () => { const m = await plat.makeLive({}); try { await m.live.connect({ system: 's', mic: m.mic }); } finally { m.live.close(); m.mic.close(); } };
  });
  return { p, seen, close: () => ctx.close() };
}
const job = async (name, f) => { try { await f(); console.log(name, 'ok'); } catch (e) { errs.push(name + ' ' + e.message); } };
await Promise.all([
  job('兼容接口', async () => {
    const { p, seen, close } = await page();
    const r = await p.evaluate(async () => {
      const out = {}, base = id => plat.KINDS.compat.presets.find(x => x.id === id).base, go = () => why(async () => (await plat.makeBrain()).test()); cfg.brain = 'compat';
      C.putKey(cfg, 'compat', 'sk-deepseek'); out.none = [plat.ready(), await go(), asked];
      cfg.bases.compat = base('deepseek'); C.putKey(cfg, 'compat', 'sk-deepseek'); out.deep = [plat.ready(), await go()];
      cfg.bases.compat = base('qwen'); out.qwen = [plat.ready(), await go(), asked]; cfg.bases.compat = ''; out.gone = [plat.ready(), await go()]; return out;
    });
    assert.deepEqual(r.none, [false, '先选平台，或者填接口地址', 1]); assert.equal(r.deep[0], true); assert.match(r.deep[1], /key 无效/); assert.equal(r.qwen[0], false); assert.match(r.qwen[1], /先填 OpenAI 兼容/); assert.equal(r.qwen[2], 2); assert.deepEqual(r.gone, [false, '先选平台，或者填接口地址']);
    assert.deepEqual(seen, [['api.deepseek.com', 'Bearer sk-deepseek']], '这家的 key 只到过这家'); await close();
  }),
  job('实时语音的地址', async () => {
    const { p, close } = await page();
    const r = await p.evaluate(async () => {
      const out = {}; cfg.keys.openai = 'sk-relaykey'; cfg.voiceMode = 'openai-rt';
      cfg.bases.openai = 'https://relay.example/v1'; out.other = [await why(voice), ws.splice(0), mics];
      cfg.bases.openai = ''; out.direct = [await why(voice), ws.splice(0)]; mics = 0;
      cfg.bases.openai = 'https://me.dev/relay/openai/v1'; out.ours = [await why(voice), ws.splice(0), mics];
      cfg.voiceMode = 'openai-duplex'; cfg.relay = 'https://me.dev'; cfg.bases.openai = 'https://relay.example/v1'; out.duplex = [await why(voice), mics]; return out;
    });
    assert.deepEqual(r.other[1], [['relay.example', 'openai-insecure-api-key.sk-relaykey']]); assert.match(r.other[0], /relay\.example.*流式/); assert.equal(r.other[2], 1); assert.equal(r.direct[1][0][0], 'api.openai.com');
    assert.match(r.ours[0], /流式/); assert.deepEqual(r.ours.slice(1), [[], 0], '接不了就不连，也不去要麦克风'); assert.match(r.duplex[0], /不能拿去连 OpenAI/); assert.equal(r.duplex[1], 0); await close();
  }),
  job('跳转', async () => {
    const got = [], cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization' }, on = f => new Promise(ok => { const s = http.createServer((q, r) => { q.resume(); if (q.method === 'OPTIONS') return r.writeHead(204, cors).end(); f(q, r); }).listen(0, '127.0.0.1', () => ok(s)); });
    const two = await on((q, r) => { got.push([q.url, q.headers['x-api-key'] || q.headers['x-goog-api-key'] || '']); r.writeHead(200, cors).end('{}'); }), one = await on((q, r) => r.writeHead(307, { ...cors, location: `http://127.0.0.1:${two.address().port}${q.url}` }).end());
    const { p, close } = await page({ fake: false }), r = await p.evaluate(async base => {
      const out = []; for (const kind of Object.keys(plat.KINDS)) out.push(await why(() => plat.makeBrainFor({ kind, key: 'SECRETKEY', base: base + '/v1', model: 'm' }).test()));
      cfg.keys.gemini = 'SECRETKEY'; cfg.bases.gemini = base; out.push(await why(voice)); return out;
    }, `http://127.0.0.1:${one.address().port}`);
    assert.deepEqual(got, [], '另一台主机什么都收不到'); for (const x of r) assert.match(x, /^连不上服务/); await close(); for (const s of [one, two]) { s.closeAllConnections(); s.close(); }
  }),
  job('没有 https', async () => {
    const { p, seen, close } = await page({ origin: srv.url.replace('127.0.0.1', 'wuya.test') });
    await p.evaluate(() => { document.onclick = async () => { plat.unlock(); window.went = await why(async () => (await plat.makeBrain()).test()); }; cfg.keys.gemini = 'AIzaX'; }); await p.mouse.click(300, 300); await p.waitForFunction(() => 'went' in window);
    const r = await p.evaluate(async () => ({ secure: isSecureContext, went, live: await why(voice), ears: await Promise.race([new Promise(ok => { const e = A.BrowserEars.supported && new A.BrowserEars(); if (e) e.start({ onError: x => ok(x.hint) }); else ok(null); }), sleep(3000).then(() => null)]) }));
    assert.equal(r.secure, false); assert.match(r.went, /key 无效/); assert.deepEqual(seen, [['generativelanguage.googleapis.com', 'AIzaX']], '提问照常发出'); assert.match(r.live, /https/); if (r.ears) assert.match(r.ears, /https/); console.log('  ', r.live, '|', r.ears); await close();
  }),
]);
console.log(errs.join('\n') || 'keys ok'); await b.close(); srv.close(); process.exit(errs.length ? 1 : 0);
