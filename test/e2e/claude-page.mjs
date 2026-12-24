// claude.ai 里的那一版：没有 key，用查看者自己的 Claude，所以能少调用就少调用。没有后台看图，只有四种时候才调用：打开对话、他开口、他打字、有一问开着时他写了又停下来。
// 等待用假时钟往前拨，不真等。每条打一行 ok 或“不通过”，最后一行是总数。
import { jobs, open, shot } from './lib.mjs'; import assert from 'node:assert';
const GAP = { name: 'gap', args: { kind: 'apart', nodes: ['N1', 'N2'], labels: ['阳光是各色光混合', '瑞利散射'], doubt: '无', sure: .9, derivable: true, answer: '散射程度随波长变化，混合光才会被分开', keys: ['随波长'], ok: 'x', ask: '要是阳光只有一种颜色，散射之后天空会是什么样？', hint: '拿一束红色激光来试，会怎样？' } }, judge = verdict => ({ name: 'judge', args: { verdict } });
const OFFER = '需要我直接展示吗，还是先放下这个知识点？', at = c => '@' + JSON.stringify(c) + '\n无';
/** 平台那头是假的：window.__say 是下一次怎么回，{ code } 是出错。记下每次调用的时刻和内容 */
const init = cfg => new Function(`if (!localStorage.getItem('wuya.cfg')) localStorage.setItem('wuya.cfg', ${JSON.stringify(JSON.stringify({ liveSeen: true, pen: true, ...cfg }))});
  const S = window.S = { calls: [], tts: [], say: ${JSON.stringify(at(GAP))} };
  const sample = Object.assign(async (turns, o) => { S.calls.push({ t: performance.now(), images: o.images?.length || 0, keys: Object.keys(o), text: turns.at(-1).content }); const t = S.say; if (t.code) throw Object.assign(new Error(t.code), t); for (let i = 0; i < t.length; i += 25) { await new Promise(r => setTimeout(r, 5)); o.onText?.({ text: t.slice(0, i + 25), delta: t.slice(i, i + 25) }); } return { text: t, truncated: false }; }, { limits: async () => ({ images: { maxCount: 5 } }), json: async () => ({}) });
  window.claude = { use: async n => ({ sample, tts: { add: async x => { S.tts.push(x); }, stop: async () => { }, onState() { } }, downloads: { save: async x => { S.saved = x.filename; } } })[n] || null };
  window.SpeechRecognition = window.webkitSpeechRecognition = class { res = []; start() { S.ear = this; } put(t) { const r = [{ transcript: t }]; r.isFinal = true; this.res.push(r); this.onresult?.({ results: this.res }); } stop() { this.abort(); } abort() { if (S.ear === this) S.ear = null; setTimeout(() => this.onend?.()); } };`);
let good = 0, bad = 0;
const page = async (name, cfg, f) => {
  const t = await open({ stub: false, init: init(cfg), clock: true }), p = t.page, M = (f, a) => p.evaluate(new Function('a', `return import('/src/main.js').then(m => (${f})(m, a))`), a);
  const it = async (what, f) => { try { await f(); good++; console.log('ok', name, what); } catch (e) { bad++; console.log('不通过', name, what + '\n     ', e.message.split('\n').slice(0, 8).join('\n      ') + ((e.stack || '').split('\n').find(l => /claude-page\.mjs/.test(l)) || '').replace(/.*claude-page\.mjs/, '  @claude-page.mjs')); } };
  let k = 0; const h = { p, M, run: ms => p.clock.runFor(ms), calls: () => p.evaluate(() => S.calls.length), says: s => p.evaluate(s => { S.say = s; }, typeof s === 'string' || s.code ? s : at(s)), isOn: async () => await p.getAttribute('#orb', 'aria-pressed') === 'true', until: async (f, what) => { for (let i = 0; i < 80; i++) { if (await f()) return; await p.waitForTimeout(50); } throw new Error('没等到：' + what); },
    say: () => p.evaluate(() => { const t = s => { const e = document.querySelector('#line ' + s); return e.hidden || e.classList.contains('off') ? '' : e.textContent.replace(/AI 生成$/, ''); }; return { q: t('.q'), u: t('.u'), a: t('.a'), tip: t('.tip') }; }),
    /** 在问的那一处旁边写几笔，每次换个地方；far 是写在离得很远的空处 */
    write: async (n = 6, far) => { const [x, y] = far ? [60, 700] : await M(`async m => { const { screenBox } = await import('/src/camera.js'), b = screenBox(m.board.objs.find(o => o.k === 'text' && /瑞利/.test(o.text)), m.cam); return [b[0], b[3] + 10]; }`), d = k++ % 5 * 6; for (let i = 0; i < n; i++) await p.evaluate(P => window.pen(P), [[x + i * 14 + d, y + d], [x + i * 14 + d + 8, y + d + 9], [x + i * 14 + d + 3, y + d + 12]]); } };
  try { await p.waitForFunction(() => document.getElementById('boardName').textContent.includes('示例')); await M('m => { m.ai.tutor.load(null); }'); await f(h, it); if (t.errs.length) { bad++; console.log('不通过', name, '页面报错\n     ', t.errs.join('\n      ')); } }
  catch (e) { bad++; console.log('不通过', name, '中途断了：' + e.message + (e.stack || '').split('\n').filter(l => /claude-page/.test(l))[0]); }
  await p.screenshot({ path: shot('claude-page-' + name) }).catch(() => { }); t.errs.length = 0; await t.close();
};
await jobs([
  () => page('省着用', { hear: false }, async ({ p, run, calls, says, isOn, until, say, write }, it) => {
    await it('没打开：写了停下再久也不调用', async () => { await write(); await run(60000); assert.equal(await calls(), 0, '没点就调用了'); });
    await it('打开：看一遍图，问题写在那一行，念一次', async () => { await p.click('#orb'); await until(async () => (await say()).q, '问题'); await run(3000); assert(await isOn()); assert.equal((await say()).q, GAP.args.ask); const s = await p.evaluate(() => ({ n: S.calls.length, images: S.calls[0].images, tts: S.tts })); assert.equal(s.n, 1); assert(s.images >= 1, '没有带图'); assert.deepEqual(s.tts, [GAP.args.ask]); });
    await it('一笔没动：到时候征询，这一句是本地的，不调用', async () => { await run(45000); assert.equal((await say()).a, OFFER); assert.equal(await calls(), 1); });
    await it('写完停下来：读一次；还在想就不出声', async () => { await says(judge('working')); await write(); await run(300); assert.equal(await calls(), 1, '还没停就去读了'); await run(9700); await until(async () => await calls() === 2, '读一次'); await run(3000); const s = await say(); assert.equal(s.q, GAP.args.ask); assert.equal(await calls(), 2); });
    await it('同一问：读到上限就不再读，每两次至少隔 8 秒', async () => { for (let i = 0; i < 12; i++) { await write(); await run(7000); await p.waitForTimeout(60); } const T = await p.evaluate(() => S.calls.slice(1).map(c => c.t)), gap = Math.min(...T.slice(1).map((t, i) => t - T[i])); assert(gap >= 8000, `只隔了 ${Math.round(gap)} 毫秒`); assert(T.length >= 3, '写了这么多次，只读了 ' + T.length + ' 次'); assert(T.length <= 6, '同一问读了 ' + T.length + ' 次'); });
    await it('问题收起以后，停笔不会自己调用', async () => { await p.keyboard.press('Enter'); await p.keyboard.type('先放下'); await p.keyboard.press('Enter'); await run(12000); const n = await calls(); for (let i = 0; i < 4; i++) { await write(6, true); await run(30000); } assert.equal(await calls(), n, '没有问题开着，停笔就调用了'); assert(await isOn()); });
    await it('关掉以后不调用', async () => { await p.click('#orb'); const n = await calls(); await write(); await run(60000); assert.equal(await calls(), n); assert(!await isOn()); });
  }),
  () => page('没征询过', { hear: false }, async ({ p, run, calls, says, until, say, write }, it) => {
    await it('没征询过的一问，最多读 4 次', async () => { await p.click('#orb'); await until(async () => (await say()).q, '问题'); await run(3000); await says(judge('working')); for (let i = 0; i < 10; i++) { await write(); await run(14000); await p.waitForTimeout(60); assert.equal((await say()).a, '', '他一直在写，却冒出了征询'); } assert.equal(await calls() - 1, 4); });
    await it('读满以后他停住了，还是会征询；写“展示”还读得到', async () => { await run(60000); assert.equal((await say()).a, OFFER); const n = await calls(); await says(judge('show')); await write(3); await run(12000); await until(async () => await calls() === n + 1, '读他的答复'); await run(3000); assert.match((await say()).q, /散射程度随波长变化[^]*用你自己的话写到图上吧/); });
  }),
  () => page('额度', { hear: false }, async ({ p, run, calls, says, isOn, until, say, write }, it) => {
    await it('额度到了：说一声，之后停笔不再调用', async () => { await p.click('#orb'); await until(async () => (await say()).q, '问题'); await run(3000); await says({ code: 'rate_limited' }); await write(); await run(5000); await until(async () => /额度/.test((await say()).a), '说明'); assert.equal(await calls(), 2); assert(await isOn()); for (let i = 0; i < 6; i++) { await write(); await run(30000); } assert.equal(await calls(), 2, '额度到了还在调用'); });
    await it('他自己再说一句，还是会去问', async () => { await says('换个颜色的光，弹开的多少就不一样。'); await p.keyboard.press('Enter'); await p.keyboard.type('红光呢'); await p.keyboard.press('Enter'); await until(async () => await calls() === 3, '去问'); });
  }),
  () => page('听和存', {}, async ({ p, run, calls, says, isOn, until, say }, it) => {
    await it('听他说：一开口就去问，说完写在那一行', async () => { await says('无'); await p.click('#orb'); await until(async () => await p.evaluate(() => !!S.ear), '听写'); await run(3000); assert(await isOn()); const n = await calls(); await run(40000); assert.equal(await calls(), n, '没人说话却在调用'); await says('红光弹开得少，大多直着走。'); await p.evaluate(() => S.ear.put('红光会怎么样')); await run(2500); await until(async () => /直着走/.test((await say()).a), '回答'); assert.equal(await calls(), n + 1); await p.click('#orb'); });
    await it('设置里没有这一版用不上的选项', async () => { await p.click('#bSet'); const T = await p.innerText('#setBody'); assert(!/API key|语音方式|什么时候问我/.test(T), T.slice(0, 200)); assert.match(T, /听我说话/); await p.click('#dSet [data-close]'); });
    await it('备份走平台的下载', async () => { await p.click('#bBoards'); await p.click('#boards li:nth-child(2) >> .more'); await p.click('text=备份到文件'); await until(() => p.evaluate(() => S.saved), '下载'); assert.match(await p.evaluate(() => S.saved), /^示例.*\.wuya\.json$/); });
  }),
]);
console.log(`通过 ${good}，没过 ${bad}`); process.exitCode = bad ? 1 : 0;
