// 对话按钮只有开和关：开着才听、看、说；关掉以后什么都不发、不出声，也不会自己再打开。屏幕上只有那一行字。
// 等待用假时钟往前拨，不真等。每条打一行 ok 或“不通过”，最后一行是总数。
import { jobs, open, shot } from './lib.mjs'; import assert from 'node:assert';
const cfg = (o = {}) => new Function(`if (!localStorage.getItem('wuya.cfg')) localStorage.setItem('wuya.cfg', '${JSON.stringify({ keys: { gemini: 'k' }, brain: 'gemini', voiceMode: 'stream', liveSeen: true, pen: true, ...o })}')`);
const ASK = '从「监督学习」到「神经网络」，中间一步步发生了什么？', GAP = nodes => ({ id: 'g' + Math.random(), name: 'gap', args: { kind: 'leap', nodes, labels: ['监督学习', '神经网络'], doubt: 'x', sure: .9, derivable: true, answer: '用标注数据算出误差再反向调整权重', keys: ['反向调整', '误差'], ok: 'x', ask: ASK, hint: '拿一张标好答案的图片给它，它答错了之后会怎样？' } });
let good = 0, bad = 0;
/** 一页应用，图上两个字一条线（draw 为 false 时留着示例图） */
const page = async (name, c, f, { draw = true, ...o } = {}) => {
  const t = await open({ init: cfg(c), clock: true, ...o }), p = t.page, M = (f, a) => p.evaluate(new Function('a', `return import('/src/main.js').then(m => (${f})(m, a))`), a);
  const h = { p, M, run: ms => p.clock.runFor(ms), calls: () => p.evaluate(() => (window.__calls || []).length), spoken: () => p.evaluate(() => (window.__spoken || []).length), isOn: async () => await p.getAttribute('#orb', 'aria-pressed') === 'true', vis: s => p.isVisible(s), st: () => p.getAttribute('#orb', 'data-st'), orb: () => p.click('#orb'),
    /** “脑”怎么回：fail 是出错的代号，ms 是多久才回 */
    brain: (r, ms = 60) => p.evaluate(([r, ms]) => { window.__brain = async () => { await new Promise(k => setTimeout(k, ms)); if (r.fail) { const { ProviderError } = await import('/src/ai/errors.js'); throw new ProviderError(r.fail, '', r.hint); } return { text: '', calls: [], ...r }; }; }, [r, ms]),
    ears: (code, hint) => M(`(m, [code, hint]) => { m.ai.h.makeEars = async () => { const { ProviderError } = await import('/src/ai/errors.js'); throw new ProviderError(code, '', hint); }; }`, [code, hint]),
    /** 那一行字上看得见的：问题、他说的、跟在后面的一句、小字；open 是打字的地方开着没有 */
    say: () => p.evaluate(() => { const t = s => { const e = document.querySelector('#line ' + s); return e.hidden || e.classList.contains('off') ? '' : e.textContent.replace(/AI 生成$/, ''); }; return { q: t('.q'), u: t('.u'), a: t('.a'), tip: t('.tip'), open: !document.querySelector('#line form').hidden, value: document.getElementById('ask').value }; }),
    blank: async why => { const s = await h.say(); assert.equal(s.q + s.u + s.a + s.tip, '', `${why}：${s.q + s.u + s.a + s.tip}`); assert(!s.open, why + '：打字的地方还开着'); }, dot: (y = 440) => p.evaluate(y => window.pen([[500, y], [540, y + 10], [580, y]]), y), until: async (f, what) => { for (let i = 0; i < 80; i++) { if (await f()) return; await p.waitForTimeout(50); } throw new Error('没等到：' + what); } };
  const it = async (what, f) => { try { await f(); good++; console.log('ok', name, what); } catch (e) { bad++; console.log('不通过', name, what + '\n     ', e.message.split('\n').slice(0, 8).join('\n      ') + ((e.stack || '').split('\n').find(l => /live-switch/.test(l)) || '').replace(/.*live-switch\.mjs/, '  @live-switch.mjs')); } };
  try {
    if (draw) { await p.click('#toast button'); await h.until(() => p.isHidden('#toast'), '新画板'); h.N = await M(`async m => { const { makeText } = await import('/src/text.js'), { makeInk } = await import('/src/board.js'); const T = (x, y, s) => makeText(m.cam.world(x, y), 1, s, { c: 'ink', fs: 26 }); m.board.do({ add: [T(330, 300, '监督学习'), T(660, 300, '神经网络')] }); m.board.do({ add: [makeInk(m.cam.world(450, 318), 1, Float32Array.from([0, 0, 2, 100, 2, 2, 195, 0, 2]), 'ink')] }); return [...m.perc.analyse().nodes.keys()].slice(0, 2); }`); }
    await f(h, it); if (t.errs.length) { bad++; console.log('不通过', name, '页面报错\n     ', t.errs.join('\n      ')); }
  } catch (e) { bad++; console.log('不通过', name, '中途断了：' + e.message + (e.stack || '').split('\n').filter(l => /live-switch/.test(l))[0]); }
  await p.screenshot({ path: shot(name) }).catch(() => { }); t.errs.length = 0; await t.close();
};
await jobs([
  () => page('l1', {}, async ({ p, N, run, brain, calls, spoken, isOn, say, blank, orb, dot, until }, it) => {
    await brain({ calls: [GAP(N)] });
    await it('没开就不看：写了停下再久也不发、不出字', async () => { assert(!await isOn()); await dot(); await run(60000); assert.equal(await calls(), 0); await blank('没开就有字'); });
    await it('一打开看一遍，问题写在那一行，念一次', async () => { await orb(); await until(async () => (await say()).q, '问出来'); await run(4000); assert(await isOn()); assert.equal(await calls(), 1); const s = await say(); assert.equal(s.q, ASK); assert.equal(await spoken(), 1); assert(!s.open); });
    let n, k; await it('关掉：再写再停都不发、不说、不自己打开，字全收起', async () => { await orb(); assert(!await isOn()); await blank('关了还有字'); n = await calls(), k = await spoken(); await dot(470); await run(60000); assert.equal(await calls(), n, '关了还在发'); assert.equal(await spoken(), k, '关了还在说'); assert(!await isOn(), '自己又打开了'); await blank('过一会儿又冒出字'); });
    await it('进设置改几样、关掉设置：还是关着', async () => { await p.click('#bSet'); await p.click('text=勤一点'); await p.click('text=停笔时问'); await p.click('#dSet [data-close]'); await run(20000); assert(!await isOn(), '进过设置又打开了'); assert.equal(await calls(), n); await blank('进过设置冒出字'); });
    await it('再打开：没答完的那一问先摆出来，不用再看一遍图', async () => { await orb(); await until(async () => (await say()).q, '那一问'); await run(2000); assert.equal((await say()).q, ASK); assert.equal(await calls(), n); assert.equal(await spoken(), k + 1); });
    await it('一句话说到一半就关掉：这句不发出去', async () => { await p.evaluate(() => window.__ears.onPartial('因为要照着误差')); await run(500); assert.match((await say()).u, /照着误差/); await orb(); await run(30000); assert.equal(await calls(), n); assert.equal(await spoken(), k + 1); await blank('关了还有字'); });
  }),
  () => page('l2', {}, async ({ p, N, run, brain, calls, spoken, isOn, say, blank, orb, st, until }, it) => {
    await brain({ calls: [GAP(N)] }, 3000);
    await it('正在看的时候关掉：晚到的结果不出声、不出字', async () => { await orb(); await until(async () => await st() === 'thinking', '在想'); await orb(); await run(20000); assert.equal(await calls(), 1); assert.equal(await spoken(), 0); await blank('晚到的结果冒出来了'); assert.equal(await st(), 'off'); assert(!await isOn()); });
    await it('再打开照样能问', async () => { await brain({ calls: [GAP(N)] }); await orb(); await until(async () => (await say()).q, '问出来'); await run(4000); assert.equal((await say()).q, ASK); assert.equal(await spoken(), 1); });
  }),
  () => page('l3', { hear: false }, async ({ p, run, brain, isOn, vis, say, blank, orb, until }, it) => { // 设置里关了“听我说话”
    await brain({ text: '过拟合是把训练题背下来了。' });
    await it('没看出什么就不出声：只留一句怎么打字，没有常驻的打字框', async () => { await orb(); await run(5000); const s = await say(); assert.equal(s.q + s.a, ''); assert.match(s.tip, /按回车打字/); assert(!s.open && !await vis('#ask')); });
    await it('回车就能打字，回答写在同一行，读完淡掉', async () => { await p.keyboard.press('Enter'); assert.equal(await p.evaluate(() => document.activeElement.id), 'ask'); assert(await isOn(), '回车把对话关了'); await p.keyboard.type('过拟合是什么意思'); await p.keyboard.press('Enter'); await until(async () => /背下来/.test((await say()).a), '回答'); await run(1000); const s = await say(); assert.equal(s.a, '过拟合是把训练题背下来了。'); assert(!s.open); await run(20000); assert.equal((await say()).a, ''); });
    await it('关掉：说明和打字的地方都收起，按回车也不打开', async () => { await orb(); await blank('关了还有字'); await p.keyboard.press('Enter'); await run(3000); assert(!await isOn(), '回车把对话打开了'); await blank('关着还能打字'); });
  }),
  () => page('l4', {}, async ({ p, run, brain, ears, calls, isOn, vis, say, blank, orb, until }, it) => {
    await brain({ calls: [] });
    await it('麦克风不行：对话照开，照样看图，原因和怎么办写在那一行', async () => { await ears('mic', '没有麦克风权限'); await orb(); await until(async () => (await say()).a, '原因'); await run(1500); assert(await isOn()); assert.match((await say()).a, /没有麦克风权限。写在图上就行，我看得见/); assert(!await vis('#toast'), '同一件事说了两处'); assert.equal(await calls(), 1); await run(15000); assert(await isOn()); assert.match((await say()).tip, /打字/, '听不见时要留着怎么打字'); await orb(); });
    await it('key 无效：整个关掉，提示条说原因、带去设置', async () => { await ears('auth', 'API key 无效或没有权限'); await orb(); await until(() => vis('#toast'), '提示条'); await run(500); assert(!await isOn(), '没连上就不该亮着'); assert.match(await p.innerText('#toast'), /key 无效[^]*去设置/); await blank('关了还有字'); await p.click('#toast button'); assert(await vis('#dSet')); await p.click('#dSet [data-close]'); await run(3000); assert(!await isOn(), '看了一眼设置就自己打开了'); });
    await it('连不上语音服务：整个关掉，也要看得到原因', async () => { await ears('network', '连不上服务：检查网络'); await orb(); await run(1500); assert(!await isOn(), '没连上就不该亮着'); const s = await say(), seen = (await vis('#toast') ? await p.innerText('#toast') : '') + s.a + s.tip; assert.match(seen, /连不上服务/, '按下去闪一下就灭了，哪儿都没写为什么'); });
  }),
  () => page('l9', {}, async ({ p, run, brain, calls, spoken, isOn, say, blank, until }, it) => { // 听得见的时候
    await brain({ calls: [] });
    await it('听得见、没看出什么：一个字都不留，也不教他打字', async () => { await p.tap('#orb'); await until(calls, '看图'); await run(6000); assert(await isOn()); assert.equal(await spoken(), 0); await blank('听得见了，还一直挂着怎么打字'); });
    await it('说一句，回答写在那一行、念一次；读完淡掉', async () => { await brain({ text: '过拟合是把训练题背下来了。' }); await p.evaluate(() => window.__ears.onFinal('过拟合是什么意思')); await until(spoken, '回答'); await run(20000); assert.equal(await spoken(), 1); const s = await say(); assert.equal(s.u + s.a, '', '读完了还有字'); });
  }),
  () => page('l5', { keys: {} }, async ({ p, run, calls, isOn, vis, blank, orb }, it) => {
    await it('没打开时，示例图里先记好的那一问不露面', async () => { await run(5000); await blank('没开就有字'); });
    await it('没接模型：直接带去设置，按钮保持关；关掉设置也不亮', async () => { await orb(); assert(await vis('#dSet')); assert(!await isOn()); await p.click('#dSet [data-close]'); await run(3000); assert(!await isOn()); await blank('没接模型却有字'); });
    await it('关着时按回车不会出来打字的地方', async () => { await p.keyboard.press('Enter'); await run(500); assert(!await vis('#dSet'), '回车又把设置打开了：按钮还留着焦点'); await blank('关着还能打字'); });
  }, { draw: false }),
  () => page('l6', { hear: false }, async ({ p, run, brain, isOn, vis, say, blank, orb, until }, it) => {
    const type = async t => { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('Enter'); await p.keyboard.type(t); await p.keyboard.press('Enter'); }, NO = '额度用完或请求太频繁，稍后再试';
    await it('没发出去：字还给他，原因写在那一行，对话还开着', async () => { await brain({ fail: 'quota', hint: NO }); await orb(); await run(3000); await type('我觉得是误差'); await until(async () => (await say()).value, '还字'); const s = await say(); assert.equal(s.value, '我觉得是误差'); assert(s.open, '字还回来了却看不见'); assert.equal(s.a, NO); assert(await isOn()); });
    await it('发的时候 key 失效：对话关掉，写好的字不丢，再打开时还在', async () => { await brain({ fail: 'auth', hint: 'API key 无效或没有权限' }); await p.fill('#ask', '再按误差往回调'); await p.press('#ask', 'Enter'); await until(() => vis('#toast'), '提示条'); assert.match(await p.innerText('#toast'), /key 无效[^]*去设置/); assert(!await isOn()); await until(async () => (await say()).value, '留着字'); assert.equal((await say()).value, '再按误差往回调'); await brain({ calls: [] }); await orb(); await run(2000); const s = await say(); assert(s.open); assert.equal(s.value, '再按误差往回调'); });
    await it('换画板：对话自动关掉，也不会在新画板上打开', async () => { await p.click('#bBoards'); await p.click('#bNew'); await until(async () => await p.isVisible('#empty'), '新画板'); await run(10000); assert(!await isOn(), '换了画板还开着'); await blank('上一张的字带过来了'); });
  }),
  () => page('l7', {}, async ({ p, M, run, until }, it) => {
    await it('删掉眼前这张画板：关了列表还能撤销，内容都在', async () => { const name = await p.innerText('#boardName'), li = '#boards li:nth-child(2)'; await p.click('#bBoards'); await p.click(li + ' >> .more'); await p.click(li + ' >> text=删除'); await p.click('#dBoards [data-close]'); await until(async () => await p.innerText('#boardName') !== name, '换到别的画板'); assert.match(await p.innerText('#toast'), /已删除/); await p.click('#toast >> text=撤销'); await until(async () => await p.innerText('#boardName') === name, '回到原来那张'); assert.equal(await M('m => m.board.objs.length'), 3); });
    await it('对话框开着时，提示不会被它盖住', async () => { await p.click('#bBoards'); await p.setInputFiles('#fImport', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') }); await until(() => p.isVisible('#toast'), '提示'); await run(500); assert(await p.evaluate(() => { const r = document.getElementById('toast').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 3, r.y + r.height / 2)?.closest('#toast'); }), '提示被盖住'); });
  }),
  () => page('l8', { pen: false }, async ({ p, run, say, until }, it) => { // “画我自己的”一直留着，直到他点了
    const text = () => p.innerText('#toast');
    await it('第一次用笔的说明写在那一行，不顶掉“画我自己的”', async () => { assert.match(await text(), /画我自己的/); await p.evaluate(() => window.pen([[600, 700], [640, 705], [700, 700]])); await until(async () => /Pencil/.test((await say()).tip), '说明'); assert.match(await text(), /画我自己的/); });
    await it('别的提示顶上来，说完了它还回来', async () => { await p.setInputFiles('#fImport', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') }); await until(async () => !/画我自己的/.test(await text()), '别的提示'); await run(12000); assert(await p.isVisible('#toast')); assert.match(await text(), /画我自己的/); });
  }, { draw: false }),
], 5);
console.log(`通过 ${good}，没过 ${bad}`); process.exitCode = bad ? 1 : 0;
