// 操作日志在 Cloudflare 官方的本地运行环境里跑一遍。需要另装 miniflare 4：MINIFLARE=装它的目录 node test/free-log.mjs
import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; import { createRequire } from 'node:module';
const { Miniflare } = createRequire((process.env.MINIFLARE || process.cwd()) + '/x.js')('miniflare'), src = f => readFileSync(new URL('../worker/free/' + f, import.meta.url), 'utf8'), SITE = 'https://me.github.io', KEY = '我的 日志%密码 2026';
const up = async vars => { const m = new Miniflare({ modules: ['index.js', 'rules.js', 'meter.js', 'log.html'].map(f => ({ type: f.endsWith('js') ? 'ESModule' : 'Text', path: f, contents: src(f) })), compatibilityDate: '2026-07-01', bindings: { ALLOW_ORIGIN: SITE, ZHIPU_KEY: 'none', ...vars }, durableObjects: { METER: { className: 'Meter', useSQLite: true }, LOG: { className: 'Log', useSQLite: true } } }); await m.ready;
  const post = (path, body, h) => m.dispatchFetch('https://free.test' + path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'text/plain', 'cf-connecting-ip': '1.2.3.4', ...h } }), json = async r => ({ s: r.status, j: await r.json().catch(() => null), h: r.headers });
  const send = async (o = {}, h) => json(await post('/v1/log', { id: 'person-0001', sid: 'visit-0001', k: 0, t0: Date.now() - 60e3, now: Date.now(), info: { dev: 'ipad', where: 'app' }, ev: [[0, 'open', 0, 0, 'new'], [5000, 'draw', 12, 30000, 'pen']], ...o }, { origin: SITE, ...h }));
  const read = async (q = {}, key = KEY, h) => json(await post('/log/read', { from: Date.now() - 864e5, to: Date.now() + 864e5, tz: 288e5, days: true, ...q }, { origin: 'https://free.test', authorization: 'Bearer ' + encodeURIComponent(key), ...h })); return { m, post, send, read }; };
let bad = 0; const it = async (n, f) => { try { await f(); console.log('ok', n); } catch (e) { bad++; console.log('不通过', n, '\n  ', String(e.stack).split('\n').slice(0, 7).join('\n   ')); } };
const [A, B, C, D, E] = await Promise.all([up({}), up({ LOG_KEY: KEY }), up({ LOG_KEY: 'short' }), up({ LOG_KEY: KEY, LOG_PER_DAY: 20 }), up({ LOG_KEY: KEY, LOG_PER_DAY: 0 })]);

await it('没设密码、密码太短、上限填 0：都不记，状态页说得清楚', async () => {
  for (const W of [A, C, E]) assert.deepEqual((await W.send()).j, { on: false }); assert.equal((await A.read()).j.error.code, 'log_off'); assert.equal((await C.read({}, 'short')).j.error.code, 'log_off'); assert.equal((await E.read()).j.visits.length, 0);
  const st = async W => (await (await W.m.dispatchFetch('https://free.test/')).json()).操作日志; assert.match(await st(A), /没有设密码/); assert.match(await st(C), /没有设密码/); assert.match(await st(B), /https:\/\/free\.test\/log/);
});
await it('记下来，看得到：第几位访客、什么设备、合计、每一步；编号和网络地址不给看', async () => {
  assert.deepEqual((await B.send()).j, { on: true }); await B.send({ k: 1, ev: [[70000, 'live', 1, 0, 'own'], [71000, 'call', 1, 4200, 'guide'], [76000, 'ask', 1, 0, ''], [90000, 'say', 0, 0, ''], [99000, 'err', 0, 0, 'quota'], [100000, 'live', 0, 30000, 'own']] });
  const { s, j, h } = await B.read(); assert.equal(s, 200); assert.equal(h.get('cache-control'), 'no-store'); assert.equal(h.get('access-control-allow-origin'), null); const v = j.visits[0]; assert.equal(j.visits.length, 1); assert.deepEqual([v.who, v.nth, v.info.dev, v.info.where], [1, 1, 'ipad', 'app']); assert.deepEqual(v.sum, { draw: 12, live: 30000, on: 1, ask: 1, ans: 1, err: 1, away: 0 }); assert(Math.abs(Date.now() - 60e3 - v.start) < 5000); assert.deepEqual(j.days.map(d => [d.people, d.times]), [[1, 1]]);
  const P = (await B.read({ sid: v.sid })).j.parts; assert.equal(P.length, 8); assert.deepEqual(P[1], [5000, 'draw', 12, 30000, 'pen']); assert.doesNotMatch(JSON.stringify(j) + JSON.stringify(P), /person-0001|1\.2\.3\.4/);
});
await it('说的每一句：听到、回应、出声都存得下，单子以外的字眼变成空的；浏览器只认那几家', async () => {
  await B.send({ id: 'person-0009', sid: 'visit-0009', info: { dev: 'mac', where: 'tab', br: 'safari' }, ev: [[0, 'open', 0, 0, 'back'], [1000, 'mode', 0, 0, 'both'], [9000, 'heard', 1640, 1380, 'net'], [9800, 'turn', 0, 2210, 'said'], [11000, 'voice', 1900, 180, 'ok'], [12000, 'heard', 800, 900, '他说的话'], [13000, 'sound', 0, 0, 'no'], [14000, 'turn', 0, 9, 'got']] });
  assert.deepEqual((await B.read()).j.visits.find(v => v.sid === 'visit-0009').info, { dev: 'mac', where: 'tab', br: 'safari' }); assert.deepEqual((await B.read({ sid: 'visit-0009' })).j.parts.slice(1), [[1000, 'mode', 0, 0, 'both'], [9000, 'heard', 1640, 1380, 'net'], [9800, 'turn', 0, 2210, 'said'], [11000, 'voice', 1900, 180, 'ok'], [12000, 'heard', 800, 900, ''], [13000, 'sound', 0, 0, 'no'], [14000, 'turn', 0, 9, '']]);
});
await it('单子以外的动作、字眼，一概存不进来', async () => {
  const S = '光合作用的秘密'; await B.send({ id: 'person-0002', sid: 'visit-0002', info: { dev: S, where: S, br: S, w: 9, name: S }, [S]: S, ev: [[0, 'open', 0, 0, S], [1, S, 1, 0, ''], [2, 'draw', S, S, S], [3, 'bug', 0, 0, `TypeError: ${S}`], [4, 'bug', 0, 0, 'TypeError@main.js:12'], [5, '__proto__', 1], [6, 'constructor', 1], [7, 'say', 0, 0, S, S], S, null, { a: S }, [8, 'view', 1e99, -1, {}], [9, ['draw'], 1], [10, 'tool', 0, 0, ['pen']]] });
  const all = JSON.stringify([await B.read(), await B.read({ sid: 'visit-0002' })]); assert.doesNotMatch(all, /光合/); const P = (await B.read({ sid: 'visit-0002' })).j.parts; assert.deepEqual(P, [[0, 'open', 0, 0, ''], [2, 'draw', 0, 0, ''], [3, 'bug', 0, 0, ''], [4, 'bug', 0, 0, 'TypeError@main.js:12'], [7, 'say', 0, 0, ''], [8, 'view', 1e15, 0, ''], [10, 'tool', 0, 0, '']]);
  assert.deepEqual((await B.read()).j.visits.find(v => v.sid === 'visit-0002').info, { dev: '', where: '' });
});
await it('同一批送两遍只记一次；同一个人再来算第 2 次；别人写不进他的来访', async () => {
  await B.send({ k: 1, ev: [[70000, 'draw', 99, 0, 'pen']] }); await B.send({ id: 'person-0002', k: 7, ev: [[1, 'draw', 50, 0, 'pen']] }); let v = (await B.read()).j.visits.find(v => v.sid === 'visit-0001'); assert.equal(v.sum.draw, 12);
  await B.send({ sid: 'visit-0003' }); v = (await B.read()).j.visits.find(v => v.sid === 'visit-0003'); assert.deepEqual([v.who, v.nth], [1, 2]);
});
await it('内容离谱的不收；别的网页发来的不收', async () => {
  for (const o of [{ id: 'x' }, { sid: 'a b' }, { k: -1 }, { k: 1.5 }, { k: 'a' }, { now: 1, t0: 5 }, { t0: 1 }, { id: null }, { id: undefined }, { sid: undefined }]) assert.equal((await B.send(o)).s, 400, JSON.stringify(o)); assert.equal((await B.post('/v1/log', '{', { origin: SITE })).status, 400); assert.equal((await B.post('/v1/log', 'null', { origin: SITE })).status, 400); assert.equal((await B.post('/v1/log', 'x'.repeat(20001), { origin: SITE })).status, 413);
  for (const origin of ['https://evil.example', 'null', '']) assert.equal((await B.send({}, { origin })).s, 403); const ok = await B.send({ sid: 'visit-0004' }); assert.equal(ok.h.get('access-control-allow-origin'), SITE);
});
await it('要密码才能看。没填不算试错；试错 30 次，那个网络当天对的也不给看，别的网络照常', async () => {
  assert.equal((await B.m.dispatchFetch('https://free.test/log')).status, 200); assert.equal((await B.read({}, KEY, { origin: SITE })).s, 403); assert.equal((await B.read({}, KEY, { origin: 'https://evil.example' })).s, 403); const ip = { 'cf-connecting-ip': '9.9.9.9' };
  for (let i = 0; i < 40; i++) assert.equal((await B.read({}, '', ip)).j.error.code, 'log_key'); for (let i = 0; i < 30; i++) assert.equal((await B.read({}, KEY + i, ip)).j.error.code, 'log_key'); assert.equal((await B.read({}, KEY, ip)).j.error.code, 'log_wait'); assert.equal((await B.read()).s, 200); assert.notEqual((await B.read({}, KEY, { authorization: '%E0%A4%A' })).s, 200);
  const s = []; for (let i = 0; i < 100; i++) s.push((await B.read({}, KEY + i, { 'cf-connecting-ip': `2001:db8:7:${(i >> 2).toString(16)}::1` })).j.error.code); assert.equal(s.filter(x => x === 'log_key').length, 90, '换着 64 位前缀来猜，一大片也有上限'); assert.equal((await B.read({}, KEY, { 'cf-connecting-ip': '2001:db8:8::1' })).s, 200);
});
await it('查看页：不带数据和密码，只许跑它自己的脚本，不能被嵌进别的网页', async () => { const r = await B.m.dispatchFetch('https://free.test/log'), t = await r.text(), c = r.headers.get('content-security-policy'), n = /'nonce-([\w-]+)'/.exec(c)[1]; assert(t.includes(`<script nonce="${n}">`)); assert(!t.includes('NONCE')); assert(!t.includes(KEY)); assert.match(c, /default-src 'none'.*frame-ancestors 'none'/); assert.match(r.headers.get('x-robots-tag'), /noindex/); });
await it('他关掉记录：以前的全删，别人的还在', async () => { assert.equal((await B.send({ off: 1 })).s, 204); const { j } = await B.read(); assert(!j.visits.some(v => v.who === 1)); assert(j.visits.some(v => v.sid === 'visit-0002')); assert.equal((await B.read({ sid: 'visit-0001' })).j.parts.length, 0); assert.equal((await A.send({ off: 1 })).s, 204, '没开日志时也能删'); });
await it('每人、每个网络、全站都有上限，超了不再收', async () => {
  const s = []; for (let i = 0; i < 4; i++) s.push((await D.send({ k: i })).s); assert.deepEqual(s, [200, 200, 429, 429]); let n = 2; for (let i = 0; i < 9; i++) if ((await D.send({ id: 'person-01' + i, sid: 'visit-01' + i + 'x' })).s === 200) n++; assert.equal(n, 7, '同一个网络');
  for (let i = 0; i < 30; i++) if ((await D.send({ id: 'person-02' + i, sid: 'visit-02' + i + 'x' }, { 'cf-connecting-ip': `5.5.${i}.1` })).s === 200) n++; assert.equal(n, 20, '全站'); const { j } = await D.read(); assert.equal(j.used, j.cap);
});
await it('平时刷新不要 30 天的柱子：那要把所有来访读一遍，读多了连看图都会停', async () => { const { j } = await B.read({ days: false }); assert(j.visits.length); assert(!j.days); });
await it('过了 30 天就删，没到的留着', async () => { const ns = await B.m.getDurableObjectNamespace('LOG'), o = ns.get(ns.idFromName('log')); await o.sweep(Date.now() + 29 * 864e5); assert((await B.read()).j.visits.length); await o.sweep(Date.now() + 31 * 864e5); const { j } = await B.read(); assert.deepEqual([j.visits.length, j.days.length], [0, 0]); assert.equal((await B.read({ sid: 'visit-0002' })).j.parts.length, 0); });
await Promise.all([A, B, C, D, E].map(W => W.m.dispose())); process.exit(bad ? 1 : 0);
