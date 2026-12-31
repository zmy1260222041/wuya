import test, { afterEach } from 'node:test'; import assert from 'node:assert/strict';
import { call, clean, gap, go, judge, liveRig, now, rig, run, until } from './fake-dom.mjs';
const { PACE } = await import('../src/ai/tutor.js'), { WAIT } = await import('../src/ai/watch.js'), { OFFER } = await import('../src/ai/session.js'), { ProviderError } = await import('../src/ai/errors.js'), { screenBox } = await import('../src/camera.js'), { landing } = await import('../src/ai/actions.js');
const ANSWER = /误差|反向/, FALSE = /没看出缺漏/, TURN = '用你自己的话写到图上吧。', pace = { ...PACE }, waits = { ...WAIT }, NET = new ProviderError('network', 'x', '连不上');
afterEach(() => { clean(); Object.assign(PACE, pace); Object.assign(WAIT, waits); });
// 钟是假的：go(毫秒) 拨着走，“约 25 秒”照真的时间验，不用真等。时间只验说明里写的范围，不照抄实现里的常量

/** 对话开着，已经问到第 rung 步。o.gap 是这一问的内容，o.live 用实时语音，o.hear 用听写，其余给 rig */
const asked = async (rung = 1, { gap: x, hear, live, voice = true, auto = false, ...o } = {}) => {
  const R = rig(o); R.h.auto = auto; if (live) liveRig(R, live === true ? {} : live); R.reply = { calls: [gap(R, x)] }; await R.open({ hear: hear || !!live, voice }); for (let i = 1; i < rung; i++) R.ai.act.hint(R.K.open); R.reply = {};
  R.g = R.K.open; assert.equal(R.g?.rung, rung); await go(1); R.was = R.scr.q; assert(R.was, '问题写在屏幕上'); return R;
};
const NEW = { on: ['过拟合'], answer: '新题上表现变差', keys: ['新题'] };      // 另一处的一问
/** 他没要答案之前：屏幕、朗读、语音助手那里都没出现过答案，图上也没画展示的箭头 */
const safe = (R, re = ANSWER) => { assert(!re.test(R.told()), '答案提前出现：' + R.told().match(new RegExp('.*(' + re.source + ').*'))?.[0]); assert.equal(R.marks('demo').length, 0, '还没展示就画了箭头'); };
const offering = R => R.scr.a.endsWith(OFFER), offered = (R, ms = 90e3) => until(() => offering(R), ms, '征询那句'), reads = R => R.kinds('read').length;
/** 他写几笔、停下，等模型读完这一次 */
const answer = async (R, reply, n = 3, at) => { R.reply = reply; const k = reads(R); await R.write(n, at); await until(() => reads(R) > k, 30e3, '停笔后读一次'); await go(R.ms + 2500); };

/* ---------- 静默 → 征询 → 放下 → 自动接上 ---------- */
test('说给模型听的动静是真的：换过问法以后，停顿的时长不离谱', async () => { const R = await asked(1, { auto: true }); await answer(R, judge('partial', { say: '你写到了例子。', next: '例子有什么用？' })); await answer(R, judge('working')); await answer(R, judge('working')); const L = R.kinds('read').map(o => o.task.match(/他的动静：(.*)/)[1]); assert.match(L[0], /秒后开始有动静，新写了 3 笔/); for (const t of L) for (const n of t.match(/\d+(?= 秒)/g)) assert(+n * 1000 <= now(), t); });
test('一笔没动、没说话：读完约 25 秒后在问题下面追加那一句，问题不动；图上推不出来的约 12 秒', async () => {
  for (const pc of ['normal', 'quiet']) for (const auto of [true, false]) for (const [x, lo, hi] of [[{}, 25e3, 45e3], [{ derivable: false }, 12e3, 25e3]]) { const R = await asked(1, { gap: x, auto }); R.h.pace = pc; const t = await offered(R); assert(t >= lo && t <= hi, `${t}`); assert.equal(R.screen(), `问:${R.was} 跟:${OFFER}`); assert.equal(R.g.rung, 1); assert(R.spoken.includes(OFFER), '听得见的话也念出来'); assert.equal(R.kinds('read').length, 0, '什么都没写，不用读'); safe(R); clean(); }
});
test('从念完开始算：念的时候不走表，征询也是念完才开始等', async () => { const R = await asked(1, { mouthMs: 20e3 }), t = await offered(R); assert(t >= 45e3 && t <= 65e3, `${t}`); const d = await until(() => R.g.state === 'parked', 120e3); assert(d >= 58e3 && d <= 85e3, `${d}`); safe(R); });
test('导师在说、他在画、在说话、在打字、开着对话框、页面在后台：都不走表', async () => {
  const HOLD = { 导师在说: (R, on) => R.mouth.to(on), 他在画: (R, on) => { R.pen = on; }, 他在说话: (R, on) => (on ? R.ears.onPartial('') : R.ears.onFinal('')), 他在打字: (R, on) => { R.h.typing = () => on; }, 开着对话框: (R, on) => { R.away = on; }, 页面在后台: (R, on) => { document.hidden = on; }, 语音助手在说: (R, on) => R.live.h.onState(on ? 'speaking' : 'listening') };
  for (const [name, f] of Object.entries(HOLD)) { const R = await asked(1, name === '语音助手在说' ? { live: true } : { hear: true }), n = R.out.length; for (let i = 0; i < 15; i++) { f(R, true); await go(20e3); } assert.equal(R.out.filter(o => o.ch !== 'look' && o.ch !== 'ctx').length, R.out.slice(0, n).filter(o => o.ch !== 'look' && o.ch !== 'ctx').length, name + '：五分钟里一声不出'); f(R, false); const t = await offered(R); assert(t >= 20e3, `${name}：回来 ${t} 就问`); safe(R); clean(); }
});
test('电脑睡了一觉再醒来：不算他沉默，不会一睁眼就问', async () => { const R = await asked(); R.ai.watch.last -= 3600e3; await go(3000); assert(!offering(R)); assert.equal(R.g.state, 'open'); assert(await offered(R) > 20e3); });
test('平移、缩放算在找线索，多等一会儿；停下来以后照样会问', async () => { const R = await asked(); for (let i = 0; i < 55; i++) { R.ai.looked(); await go(1000); } assert.equal(R.scr.a, ''); const t = await offered(R); assert(t > 5000, `${t}`); safe(R); });
test('征询之后约 40 秒没反应：先放下，留一句话，图上留个问号', async () => {
  const R = await asked(); await offered(R); const t = await until(() => R.g.state === 'parked', 120e3); assert(t >= 38e3 && t <= 55e3, `${t}`); assert.equal(R.screen(), '跟:先放下了。想到了就接着写，我看得见。'); assert.deepEqual(R.marks('spot').map(m => m.told), [false]); await go(300e3); assert.equal(R.K.open, null); safe(R);
});
/** 问了，他一直没理，已经先放下了 */
const lulled = async o => { const R = await asked(1, o); await until(() => R.g.state === 'parked', 200e3); await go(1000); return R; };
test('先放下以后三分钟内又写到那一处旁边：自动接上这一问，不出声；写完照样读', async () => {
  const R = await lulled(), n = R.spoken.length; await R.write(2, { x: 5000, y: 5000 }); await go(6000); assert.equal(R.K.open, null, '写在别处不算'); assert.equal(reads(R), 0); await R.write(2); await until(() => R.K.open, 5000); assert.equal(R.K.open, R.g); assert.equal(R.screen(), '问:' + R.was); assert.equal(R.spoken.length, n);
  R.reply = judge('partial', { say: '你说到了要先看例子。', next: '看完例子以后，它拿什么跟答案比？' }); await until(() => R.g.rung === 2, 10e3); assert.match(R.scr.q, /拿什么跟答案比/); safe(R);
});
test('过了三分钟、或者是他自己说的放下，再写到旁边也不自动接上', async () => { let R = await lulled(); await go(185e3); await R.write(3); await go(30e3); assert.equal(R.K.open, null); assert.equal(reads(R), 0); clean(); R = await asked(); await run(R.ai.ask('放下')); await R.write(3); await go(30e3); assert.equal(R.K.open, null); assert.equal(reads(R), 0); });
test('刚先放下他就要提示：那一问重新写出来，不会只剩一句征询', async () => { for (const [rung, x] of [[1, {}], [2, {}], [1, { derivable: false }]]) { const R = await asked(rung, { gap: x }); await until(() => R.g.state === 'parked', 200e3); await go(3000); await run(R.ai.ask('给点提示')); assert.equal(R.K.open, R.g); assert(R.scr.q, `第 ${rung} 步：问题没写出来，只有“${R.scr.a}”`); safe(R); clean(); } });
test('刚先放下他就说“展示”：还是刚才那一问', async () => { const R = await lulled(); safe(R); const n = R.calls.length; await run(R.ai.ask('展示')); assert.match(R.scr.q, /用标注数据算出误差/); assert.equal(R.calls.length, n); });
test('同一问最多征询两次', async () => { const R = await asked(); let n = 0; R.reply = judge('working'); for (let i = 0; i < 1200; i++) { await go(500); if (offering(R)) { n++; await R.write(1); await go(600); R.scr.a = ''; } } assert.equal(n, 2); assert.equal(R.g.state, 'parked'); safe(R); });
test('同一问最多征询两次：他一直在写、又换不出更窄的问法，也不一遍遍问', async () => { const R = await asked(1, { auto: true }); R.reply = judge('off', { say: '你写到了例子。' }); for (let i = 0; i < 10 && R.K.open; i++) { await R.write(3); await go(12e3); } assert(reads(R) >= 5); const n = R.out.filter(o => o.ch === 'a' && o.text.endsWith(OFFER)).length; assert(n >= 1 && n <= 2, `问了 ${n} 次`); safe(R); });
test('同一问最多征询两次：先放下又自动接上的，不重新数', async () => { const R = await asked(1, { auto: true }); let back = 0; R.reply = judge('working'); for (let i = 0; i < 6; i++) { await until(() => R.g.state === 'parked', 400e3); await go(1000); await R.write(1); await go(3000); back += R.K.open === R.g; } const n = R.out.filter(o => o.ch === 'a' && o.text.endsWith(OFFER)).length; assert(back >= 2, '自动接上过'); assert(n <= 2, `问了 ${n} 次`); safe(R); });

/* ---------- 动笔、说话：他在想 ---------- */
test('征询之后他动笔、开口：那句征询收起来，问题还在', async () => {
  const START = { 动笔: R => R.write(1), 听写: R => R.ears.onPartial('我觉得'), 语音助手: R => R.live.h.onUser('我觉得', { done: false }) }, bad = [];
  for (const [name, f] of Object.entries(START)) { const R = await asked(1, name === '语音助手' ? { live: true } : { hear: true }); await offered(R); await f(R); await go(1000); assert.equal(R.scr.q, R.was, name); if (offering(R)) bad.push(name); safe(R); clean(); } assert.deepEqual(bad, [], '征询还挂在屏幕上');
});
test('没听清的杂音（空的定稿）不算开口：征询还作数，到时间就先放下', async () => { const R = await asked(1, { hear: true }); await offered(R); await go(3000); R.ears.onPartial(''); await go(800); R.ears.onFinal(''); await go(50e3); assert.equal(R.g.state, 'parked'); assert.equal(R.out.filter(o => o.text.endsWith(OFFER)).length, 1); });
test('写完停约 3.5 秒读一次；边写边停不读；征询之后只写了一两个字的 1.5 秒就读', async () => {
  for (const auto of [true, false]) { const R = await asked(1, { auto }); R.reply = judge('working'); await R.write(5, { every: 2500 }); assert.equal(reads(R), 0, '停两秒多是在想下一个字'); let t = await until(() => reads(R), 10e3); assert(t >= 3000 && t <= 5000, `${t}`); const o = R.calls.at(-1); assert.match(o.task, /新写了 5 笔/); assert(!/你刚问过他/.test(o.task)); assert.deepEqual(o.tools.map(x => x.name), ['judge']); await go(20e3); assert.equal(reads(R), 1, '没再写就不再读');
  await offered(R); await R.write(2); t = await until(() => reads(R) > 1, 10e3); assert(t >= 1200 && t <= 3000, `${t}`); assert.match(R.calls.at(-1).task, /你刚问过他“需要我直接展示吗/); safe(R); clean(); }
});
test('他一动笔，图上临时圈出来的就让开；问题留着', async () => { const R = await asked(); assert.equal(R.marks('point').length, 1); await R.write(1); assert.equal(R.marks('point').length, 0); assert.equal(R.scr.q, R.was); });
test('结果回来时他手上正画着、嘴里正说着：不出声，等他停下', async () => {
  for (const [name, on, off] of [['画着', R => { R.pen = true; }, R => { R.pen = false; }], ['说着', R => R.ears.onPartial(''), R => R.ears.onFinal('')]]) {
    const R = await asked(1, { hear: true }); R.ms = 2000; R.reply = judge('off', { say: '照你说的，多看几遍就会了。', next: '答错的那次，和答对的那次，哪里不一样？' }); await R.write(3); await until(() => reads(R), 10e3); const n = R.out.length; on(R); await go(12e3); assert.equal(R.out.length, n, name); assert.equal(R.screen(), '问:' + R.was, name); off(R); await go(3000); assert.match(R.scr.q, /哪里不一样/, name); safe(R); clean();
  }
});

/* ---------- 读了之后 ---------- */
test('还在写：不出声，那句回应先存着，他再停住 25 秒才说，代替征询；又接着写就作废', async () => {
  let R = await asked(), n = R.out.length; await answer(R, judge('working', { say: '看到你写到「标注」了，后面呢？' })); assert.equal(R.out.length, n); let t = await until(() => R.scr.a, 60e3); assert.equal(R.screen(), `问:${R.was} 跟:看到你写到「标注」了，后面呢？`); assert(t >= 20e3 && t <= 30e3, `${t}`); t = await offered(R); assert(t >= 25e3, `${t}`); safe(R); clean();
  R = await asked(); n = R.out.length; await answer(R, judge('working', { say: '看到你写到「标注」了，后面呢？' })); await answer(R, judge('working')); assert.equal(R.out.length, n); t = await until(() => R.scr.a, 90e3); assert.equal(R.scr.a, OFFER, '旧的那句不再说'); assert(t >= 25e3, `写过东西的人，停了 ${t} 就被问要不要展示`); safe(R); clean();
  R = await asked(); await answer(R, judge('working', { say: '你是想说误差对吗？' })); await until(() => R.scr.a, 90e3); assert.equal(R.scr.a, OFFER, '泄底的话不存'); safe(R);
});
test('想通了：说出想对了什么，问题收起，之后不再追问', async () => { const R = await asked(); await answer(R, judge('got', { say: '你说清了答错之后怎么改。' })); assert.equal(R.screen(), '跟:你说清了答错之后怎么改。'); assert.equal(R.g.state, 'closed'); assert.equal(R.g.by, 'self'); assert.equal(R.marks('spot').length, 0); const n = R.out.length; await go(200e3); assert.equal(R.out.length, n); safe(R); });
test('说对一半、走偏了：先回应他写的，再换更窄的问法', async () => { for (const v of ['partial', 'off']) { const R = await asked(); await answer(R, judge(v, { say: '你写到了要先看例子。', next: '看完例子以后，它拿什么跟答案比？' })); assert.equal(R.screen(), '问:你写到了要先看例子。\n看完例子以后，它拿什么跟答案比？', v); assert.equal(R.spoken.at(-1), '你写到了要先看例子。 看完例子以后，它拿什么跟答案比？'); assert.equal(R.g.state, 'open'); safe(R); clean(); } });
test('模型的回应、追问里带了答案：那一句不说，追问换成中性的', async () => { for (const v of ['partial', 'off', 'stuck', 'working']) for (const rung of [1, 2]) { const R = await asked(rung); await answer(R, judge(v, { say: '对，就是靠误差。', next: '误差往哪里走？' })); assert.match(R.scr.q, /？$/); await go(120e3); safe(R); clean(); } });
test('没有更窄的问法了就征询，再怎么读也不自动给答案', async () => {
  let R = await asked(1, { gap: { derivable: false } }); await answer(R, judge('partial', { say: '你写到了要先看例子。', next: '然后呢？' })); assert.equal(R.screen(), `问:${R.was} 跟:你写到了要先看例子。${OFFER}`); safe(R); clean();
  R = await asked(); await answer(R, judge('off', { next: '答错以后谁先知道？' })); assert.match(R.scr.q, /谁先知道/); const q = R.scr.q; await answer(R, judge('off', { next: '那答对的时候呢？' })); assert(offering(R)); assert.equal(R.scr.q, q); safe(R); clean();
  for (const v of ['partial', 'off', 'stuck']) { R = await asked(1, { auto: true }); for (let i = 0; i < 12 && R.K.open; i++) { R.reply = judge(v, { say: '你写到了例子。', next: `第 ${i} 个角度：例子有什么用？` }); await R.write(3); await go(15e3); assert(R.g.rung < 3, `${v} 第 ${i} 次`); } assert(reads(R) >= 5); safe(R); clean(); }
});
test('写了“？”“不知道”：给提示；提示也没用就征询', async () => { const R = await asked(); await answer(R, judge('stuck')); assert.equal(R.g.rung, 2); assert.equal(R.scr.q, R.g.hint); assert.notEqual(R.scr.q, R.was); await answer(R, judge('stuck')); assert(offering(R)); assert.equal(R.g.rung, 2); safe(R); });
test('写了“展示”就展示，写了“放下”就放下，问题都从屏幕上收起', async () => {
  let R = await asked(); await offered(R); safe(R); await answer(R, judge('show', { say: '拿错了多少去算误差，再反过来改权重。' })); assert.equal(R.scr.q, '拿错了多少去算误差，再反过来改权重。\n' + TURN); assert.equal(R.scr.a, ''); assert.equal(R.g.rung, 3); clean();
  R = await asked(); await answer(R, judge('skip')); assert.equal(R.g.state, 'parked'); assert.equal(R.cap(), '好，先放下。'); assert.deepEqual(R.marks('spot').map(m => m.told), [false]); safe(R); assert.equal(R.scr.q, '', '已经放下的问题还挂在屏幕上');
});
test('在画别的：一次不打扰；连着两次就悄悄先放下，不念出来', async () => { const R = await asked(), n = R.spoken.length; await answer(R, judge('other')); assert.equal(R.g.state, 'open'); assert.equal(R.scr.q, R.was); await answer(R, judge('other')); assert.equal(R.g.state, 'parked'); assert.equal(R.scr.q, ''); assert.equal(R.spoken.length, n); assert.equal(R.K.snub, 0, '不算他说不想聊'); safe(R); });
test('判过一次在画别的，之后写在这一问旁边的又算在答：重新数', async () => { const R = await asked(); for (const v of ['other', 'working', 'other']) await answer(R, judge(v)); assert.equal(R.g.state, 'open'); assert.equal(R.scr.q, R.was); });

/* ---------- 迟到的判断 ---------- */
test('等结果时他又写了新的：除了想通、展示、放下，都作废，等他停下重读', async () => {
  for (const v of ['working', 'partial', 'off', 'stuck', 'other', 'got', 'show', 'skip']) {
    const R = await asked(), n = R.out.length; R.ms = 3000; R.reply = judge(v, { say: '你写到了例子。', next: '例子有什么用？' }); await R.write(3); await until(() => reads(R), 10e3); await go(1000); await R.write(2); await go(3500);
    if (v === 'got') assert.equal(R.g.state, 'closed', v); else if (v === 'show') assert.equal(R.g.rung, 3, v); else if (v === 'skip') assert.equal(R.g.state, 'parked', v); else { assert.equal(R.out.length, n, v); assert.equal(R.g.rung, 1, v); await until(() => reads(R) === 2, 20e3, '再读一遍'); safe(R); } clean();
  }
});
test('等结果时这一问已经换了、已经展示了：迟到的判断不作数', async () => {
  for (const v of ['got', 'partial', 'off', 'stuck', 'show', 'skip', 'other']) {
    let R = await asked(); R.ai.act.run(gap(R, NEW)); R.ms = 5000; R.reply = judge(v, { say: '你写到了例子。', next: '例子有什么用？' }); await R.write(3); await until(() => reads(R), 10e3); await run(R.ai.ask('下一个')); await go(2000); const b = R.K.open, q = R.scr.q; assert.match(q, /过拟合/); await go(6000); assert.equal(R.K.open, b, v); assert.equal(b.rung, 1, v); assert.equal(R.scr.q, q, v); assert.equal(R.g.state, 'parked', v); safe(R, /误差|反向|新题/); clean();
    R = await asked(); R.ms = 5000; R.reply = judge(v, { say: '你写到了例子。', next: '例子有什么用？' }); await R.write(3); await until(() => reads(R), 10e3); await run(R.ai.ask('展示')); const n = R.out.length, p = R.scr.q; await go(8000); assert.equal(R.scr.q, p, v); assert.equal(R.g.state, 'open', v + '：讲解刚写出来就被收走'); assert.equal(R.out.slice(n).filter(o => o.ch !== 'tts').length, 0, v); assert.equal(R.spoken.filter(s => s.includes('误差')).length, 1, v); clean();
  }
});
test('读的时候断网：只报一次，连上以后不用他再写也会补读', async () => { const R = await asked(1, { auto: true }); R.reply = { error: NET }; await R.write(3); await until(() => reads(R) >= 2, 300e3, '断网时隔一阵再试'); assert.equal(R.errors.length, 1); assert.equal(R.scr.q, R.was); R.reply = judge('got', { say: '你说清了答错之后怎么改。' }); await until(() => R.g.state === 'closed', 120e3); assert.equal(R.errors.length, 1); safe(R); });
test('claude.ai 版读的时候断网：没有新写的就不自己重试；他再写，就连同之前的一起读', async () => { const R = await asked(); R.reply = { error: NET }; await R.write(3); await until(() => reads(R), 10e3); await go(35e3); const n = R.calls.length; assert.equal(n, 2, '一次看图、一次读'); assert.equal(R.errors.length, 1); R.reply = judge('got', { say: '你说清了答错之后怎么改。' }); await go(3000); await R.write(2); await until(() => R.g.state === 'closed', 120e3); assert.equal(R.calls.length, n + 1); assert.match(R.kinds('read').at(-1).task, /新写了 5 笔/); safe(R); });

/* ---------- 写给导师的口令 ---------- */
test('写给导师的口令自动从图上擦掉；能撤销；撤销回来的不再当口令，也不再读图', async () => {
  for (const [v, ok, k] of [['show', R => R.g.rung === 3, 6], ['skip', R => R.g.state === 'parked', 6], ['stuck', R => R.g.rung === 2, 1]]) {
    const R = await asked(); if (k > 1) await offered(R); R.reply = judge(v, { command: true }); const L = await R.write(k), on = () => L.filter(o => R.board.map.has(o.id)).length; await until(() => reads(R), 10e3); assert(R.calls.at(-1).messages[0].parts.some(p => /最后写的几笔/.test(p.text || '') && !/现在要做的/.test(p.text)), '单独附了那几笔'); await go(2500); assert(ok(R), v); assert.equal(on(), 0, v); for (const w of Object.values(R.words)) assert(R.board.map.has(w.id));
    const n = R.calls.length; assert.equal(R.board.undo(), true); assert.equal(on(), k, v + '：一次撤销全部回来'); await go(20e3); assert.equal(R.calls.length, n, v + '：撤销不算写了东西'); assert.equal(on(), k); if (R.K.open) { const M = await R.write(3); await until(() => R.calls.length > n, 30e3); await go(2500); assert.equal(on(), k, v + '：撤销回来的又被擦了'); assert(M.every(o => !R.board.map.has(o.id))); } clean();
  }
});
test('混着导图内容的、写得太长的、之前写的、后来写的：都不擦', async () => {
  const on = (R, L) => L.filter(o => R.board.map.has(o.id)).length; let R = await asked(), L; await offered(R); R.reply = judge('show', { command: false }); L = await R.write(6); await go(8000); assert.equal(R.g.rung, 3); assert.equal(on(R, L), 6, '模型说混着导图内容'); clean();
  R = await asked(); R.reply = judge('show', { command: true }); L = await R.write(31, { every: 200 }); await go(8000); assert.equal(R.g.rung, 3); assert.equal(on(R, L), 31, '30 笔以上不会是口令'); clean();
  R = await asked(); R.reply = judge('show', { command: true }); L = await R.write(4); await go(2500); const M = await R.write(3); await go(8000); assert.deepEqual([on(R, L), on(R, M)], [4, 0], '只擦最后一口气写的'); clean();
  R = await asked(); R.ms = 3000; R.reply = judge('show', { command: true }); L = await R.write(4); await until(() => reads(R), 10e3); await go(1000); const N = await R.write(2); await go(5000); assert.equal(R.g.rung, 3, '照办'); assert.deepEqual([on(R, L), on(R, N)], [4, 2], '紧挨着接着写的：可能是同一串字，一笔不擦'); clean();
  R = await asked(); R.ms = 3000; R.reply = judge('show', { command: true }); L = await R.write(4); await until(() => reads(R), 10e3); await go(1000); const F = await R.write(2, { x: 60, y: 60 }); await go(5000); assert.equal(R.g.rung, 3); assert.deepEqual([on(R, L), on(R, F)], [0, 2], '在别处接着画：口令照擦，新画的留着');
});
test('刚打开时，后台看图不会抢在“先看一遍”前面：接语音慢半秒也只调用一次', async () => {
  const R = rig(); R.h.auto = true; R.reply = { text: '无' }; R.ai.setEyes(true); for (let i = 0; i < 12; i++) await go(250); assert.equal(R.calls.length, 0, '语音还没接好，后台先看了一遍'); const p = R.ai.guide({ auto: true }); await go(R.ms + 500); await p; assert.equal(R.calls.length, 1);
});
test('后台看图一直不成：最多连着试三次，只报一次；他再画才又试', async () => {
  const R = rig(); R.h.auto = true; R.reply = { text: '无' }; await R.open({ look: false }); R.reply = { error: new ProviderError('server', 'x', '服务出错了') }; await R.write(4, { x: 300, y: 600 }); await go(600e3); const n = R.kinds('look').length; assert(n >= 1 && n <= 3, `十分钟看了 ${n} 次`); assert.equal(R.errors.length, 1);
  await R.write(3, { x: 300, y: 640 }); await go(120e3); assert.equal(R.kinds('look').length, n + 1);
});
test('语音助手换个说法念征询：屏幕上那句留着，不写第二遍；他反问以后，它的回答照样写出来', async () => {
  const R = await asked(1, { live: true }); await offered(R); const n = R.out.length; R.live.h.onText('要不要我现在讲给你听，或者先把它放一放？', { done: true }); assert.equal(R.out.length, n); assert(offering(R));
  R.live.h.onUser('催化剂是什么', { done: true }); R.live.h.onText('催化剂能让反应变快。', { done: true }); assert.equal(R.scr.a, '催化剂能让反应变快。');
});
test('打一段字和写一笔一样，算他在答，停下来就去看；复制来的不算，哪怕只有一笔', async () => {
  const R = await asked(1, { auto: true }), o = R.ink(480, 400); R.reply = judge('working'); await until(() => reads(R), 10e3); const n = reads(R); R.board.do({ add: [{ ...o, id: 'cp', x: 520 }] }, { how: 'copy' }); await go(9000); assert.equal(reads(R), n, '复制一笔');
  R.board.do({ add: [{ ...o, id: 'ty', k: 'text', text: '用误差来调', fs: 24, w: 200, bb: [0, 0, 120, 34], x: 520 }] }, { how: 'type' }); await until(() => reads(R) > n, 12e3, '打了字就读'); await go(9000); const m = reads(R); R.board.do({ upd: [{ id: 'ty', a: { text: '用误差来调' }, b: { text: '用误差来调权重' } }] }, { how: 'type' }); await until(() => reads(R) > m, 12e3, '接着改也读'); safe(R);
});
test('粘贴、橡皮擦开、移动、撤销、重做：都不算写了东西，不读图也不会被当口令', async () => {
  const R = await asked(1, { auto: true }), B = R.board, o = R.ink(480, 400); R.reply = judge('working'); await until(() => reads(R), 10e3); const n = R.calls.length, c = (id, x) => ({ ...o, id, x }), half = [c('h1', 520), c('h2', 560)];
  const DO = { 粘贴一片: () => B.do({ add: [c('p1', 520), c('p2', 560)] }), 撤销粘贴: () => B.undo(), 重做粘贴: () => B.redo(), 橡皮擦开: () => B.do({ del: [B.map.get('p1')], add: half }), 擦掉一笔: () => B.do({ del: [B.map.get('h1')] }), 撤销擦掉的那一笔: () => B.undo(), 移动: () => B.do({ upd: [{ id: 'h1', a: { y: 400 }, b: { y: 420 } }] }), 撤销移动: () => B.undo() };
  for (const [name, f] of Object.entries(DO)) { f(); await go(9000); assert.equal(R.calls.length, n, name); if (!R.K.open) break; } assert.equal(R.screen(), '问:' + R.was); safe(R);
});

/* ---------- 一听就懂的短句，当场就办 ---------- */
const DID = { 展示: R => R.g.rung === 3 && R.scr.q.startsWith('用标注数据算出误差'), 讲讲吧: R => R.g.rung === 3, 先放下: R => R.g.state === 'parked', 跳过: R => R.g.state === 'parked', 给点提示: R => R.g.rung === 2 && R.scr.q === R.g.hint, 让我再想想: R => R.g.rung === 1 && R.scr.q === R.was && !R.scr.a, 下一个: R => R.g.state === 'parked' && R.K.open?.labels[0] === '过拟合' };
const WAY = { 打字: [{}, (R, s) => { R.ai.ask(s); }], 听写: [{ hear: true }, (R, s) => { R.ears.onPartial(s); R.ears.onFinal(s); }], 实时会话里打字: [{ live: true }, (R, s) => { R.ai.ask(s); }] };
test('打字、听写说出命令短句：不问模型，几秒内就办好', async () => { for (const [w, [o, say]] of Object.entries(WAY)) for (const [s, ok] of Object.entries(DID)) { const R = await asked(1, o); R.ai.act.run(gap(R, NEW)); const n = R.calls.length; say(R, s); await go(3000); assert(ok(R), `${w}“${s}”：${R.g.state} ${R.g.rung} ${R.screen()}`); assert.equal(R.calls.length, n, `${w}“${s}”`); if (R.g.rung < 3) safe(R, /误差|反向|新题/); clean(); } });
test('先放下、下一个：原来那句问题不能还挂在屏幕上', async () => { for (const s of ['放下', '下一个']) { const R = await asked(); R.reply = { text: '无' }; await run(R.ai.ask(s)); await go(5000); assert.equal(R.g.state, 'parked'); assert.equal(R.scr.q, '', s); assert.equal(R.K.open, null); clean(); } });
test('“不用”“要”只在征询之后算数；没征询过就交给模型', async () => {
  for (const [w, [o, say]] of Object.entries(WAY).slice(0, 2)) for (const [s, ok] of [['不用', R => R.g.state === 'parked'], ['不用了', R => R.g.state === 'parked'], ['要', R => R.g.rung === 3], ['需要', R => R.g.rung === 3]]) {
    let R = await asked(1, o), n = R.calls.length; R.reply = { text: '无' }; say(R, s); await go(5000); assert.equal(R.kinds('reply').length, 1, `${w}“${s}”`); assert.equal(R.g.state, 'open'); assert.equal(R.g.rung, 1); safe(R); clean();
    R = await asked(1, o); await offered(R); safe(R); n = R.calls.length; say(R, s); await go(3500); assert(ok(R), `${w} 征询后“${s}”`); assert.equal(R.calls.length, n); clean();
  }
});
test('征询之后他要的是提示：给提示，不给答案', async () => { for (const [w, [o, say]] of Object.entries(WAY)) for (const s of ['给点提示', '提示']) { const R = await asked(1, o); await offered(R); say(R, s); await go(4000); assert.equal(R.g.rung, 2, `${w}“${s}”走到了第 ${R.g.rung} 步`); safe(R); clean(); } });
test('征询之后他说了想法，那次征询就作废：过一会儿说“不知道”是要提示，不是要答案', async () => { const bad = []; for (const [w, [o, say]] of Object.entries(WAY)) { const R = await asked(1, o); await offered(R); R.reply = judge('working'); say(R, '我觉得是先看例子'); await go(20e3); say(R, '不知道'); await go(5000); if (R.g.rung !== 2) bad.push(`${w}：走到了第 ${R.g.rung} 步`); clean(); } assert.deepEqual(bad, []); });
test('实时会话里他开口说了想法，那次征询也作废：过一会儿说“不知道”不会把答案说出来', async () => { const bad = [], talk = async (R, s) => { R.live.h.onUser(s, { done: true }); if (!R.live.caps.tools) await run(R.live.h.onDelegate(s)); }; for (const tools of [true, false]) { const R = await asked(1, { live: { caps: { tools } } }); await offered(R); R.reply = judge('working'); await talk(R, '我觉得是先看例子'); await go(20e3); assert.equal(R.K.open, R.g); await talk(R, '不知道'); await go(5000); if (R.g.rung > 2) bad.push(`语音助手${tools ? '有' : '没有'}工具：答案出来了`); clean(); } assert.deepEqual(bad, []); });
test('征询完就关了，过几分钟再开：上次那句征询不算数，刚开就说“不知道”是要提示', async () => { const R = await asked(1, { live: true }); await offered(R); R.off(); await go(5 * 60e3); let up; liveRig(R, { connect: () => new Promise(f => { up = f; }) }); const p = R.start({ hear: true }); await until(() => up); const q = R.ai.ask('不知道'); up(); await run(p); await run(q); await go(5000); assert.equal(R.g.rung, 2); safe(R); });
test('整句不是口令的，不当口令', async () => { for (const s of ['展示的是图片吗', '放下手机就看得见', '答案和标注比较']) { const R = await asked(); R.reply = { text: '无' }; await run(R.ai.ask(s)); assert.equal(R.kinds('reply').length, 1, s); assert.equal(R.g.rung, 1); assert.equal(R.g.state, 'open'); assert.equal(R.scr.q, R.was); safe(R); clean(); } });
test('语音助手自己会办的，本地不办第二遍；它没反应，过一会儿本地补上', async () => {
  let R = await asked(1, { live: true }), L = R.live; safe(R); L.h.onUser('展示', { done: true }); await go(800); assert.match(await run(L.tool('tell', { q: R.g.id })), /用标注数据算出误差/); const n = R.asked.length; await go(8000); assert.equal(R.asked.length, n); assert(!L.said.some(s => /误差/.test(s)), '它自己说，不用再叫它说一遍'); clean();
  R = await asked(1, { live: true }); L = R.live; L.h.onUser('先放下', { done: true }); await run(L.tool('park', { q: R.g.id })); await go(8000); assert.equal(R.K.snub, 1); assert.equal(R.g.state, 'parked'); clean();
  for (const [s, ok] of [['展示', R => R.g.rung === 3], ['先放下', R => R.g.state === 'parked']]) { R = await asked(1, { live: true }); R.live.h.onUser(s, { done: true }); await until(() => ok(R), 5000); assert.equal(R.calls.length, 1); clean(); }
});
test('没有工具的语音助手：命令短句在本地办，把该说的话交回给它', async () => { for (const [s, ok] of [['展示', R => R.g.rung === 3], ['先放下', R => R.g.state === 'parked'], ['给点提示', R => R.g.rung === 2]]) { const R = await asked(1, { live: { caps: { tools: false } } }), n = R.calls.length; const r = await run(R.live.h.onDelegate(s)); assert(ok(R), s); assert(r); assert.equal(R.calls.length, n); if (s !== '展示') { assert(!ANSWER.test(r)); safe(R); } else assert.match(r, ANSWER); clean(); } });

/* ---------- 展示 ---------- */
test('展示：讲解顶替问题那一行，图上从一处指到另一处；读完再留 45 秒以上，之后留个小点能再看', async () => {
  const R = await asked(), n = R.spoken.length; safe(R); await run(R.ai.ask('展示')); await go(1); assert.equal(R.screen(), `问:用标注数据算出误差再反向调整权重\n${TURN}`); assert.equal(R.spoken.length, n + 1); assert.equal(R.marks('point').length, 0); const [d] = R.marks('demo'); assert(d.parts.length >= 4, '圈、箭头、圈'); assert.equal(R.g.state, 'open', '等他自己写');
  const t = await until(() => !R.scr.q, 200e3); assert(t >= 50e3, `${t} 就收走了`); assert(!R.out.some(o => o.text.endsWith(OFFER) || /先放下/.test(o.text)), '讲完了不再征询'); assert.equal(R.marks('demo').length, 0); assert.deepEqual(R.marks('spot').map(m => m.told), [true]); assert.equal(R.g.by, 'told'); assert.equal(R.K.lull, 0, '不算没理会');
  R.ai.act.recall(R.g); assert.equal(R.scr.a, R.g.answer); assert.equal(R.marks('demo').length, 1); assert.equal(R.K.open, null);
});
test('展示之后照着自己写：写到一半不打断、不重放；写成了就收起', async () => { const R = await asked(); await run(R.ai.ask('展示')); await go(10); const q = R.scr.q, n = R.out.length; for (const v of ['working', 'partial', 'off']) { await answer(R, judge(v, { say: '写到一半了', next: '然后呢？' })); assert.equal(R.scr.q, q, v); assert.equal(R.out.length, n, v); } await answer(R, judge('got', { say: '你用自己的话写清楚了。' })); assert.equal(R.screen(), '跟:你用自己的话写清楚了。'); assert.equal(R.g.state, 'closed'); });
test('展示这一处时，讲解里不带出别处还没问的答案', async () => { const R = await asked(); R.ai.act.run(gap(R, NEW)); await answer(R, judge('show', { say: '算出误差再调权重，不然换成新题就不行了。' })); assert.equal(R.g.rung, 3); assert.match(R.scr.q, /误差/); assert(!/新题/.test(R.told()), R.scr.q); });

/* ---------- 不想聊、没理会 ---------- */
const WORDS = [['甲甲甲', 200, 200], ['乙乙乙', 600, 200], ['丙丙丙', 1000, 200], ['丁丁丁', 200, 600], ['戊戊戊', 600, 600], ['己己己', 1000, 600]];
/** 记着六处可问的，由程序自己挑时候问。act(R, g, 第几问) 是他的反应；返回每一问冒出来的时刻，等上三个小时 */
const many = async act => {
  Object.assign(PACE, { first: 1000, settle: 1000, normal: { ...PACE.normal, gap: 60e3 } }); const R = rig({ words: WORDS }); for (const [w] of WORDS) R.ai.act.run(gap(R, { on: [w], answer: w + '的暗号', keys: ['暗号'] })); await R.open({ look: false }); const at = []; let end = now();
  while (now() - end < 40 * 60e3) { await go(1000); const g = R.K.open; if (g && g !== R.last) { R.last = g; at.push(now()); await act(R, g, at.length); end = now(); } } safe(R, /暗号/); R.at = at; return R;
};
test('只是没回应：放慢，连着三次才不再主动问', async () => { const R = await many(() => { }); assert.equal(R.at.length, 3); assert(R.at[2] - R.at[1] > R.at[1] - R.at[0], '越来越慢'); assert.match(R.out.filter(o => o.ch === 'a').at(-1).text, /先不主动问/); R.reply = { text: '无' }; await run(R.ai.guide()); assert(R.K.open, '他要，就照样问'); });
test('明确说放下，连着两次就不再主动问；中间答过一次就重新数', async () => { let R = await many(R => run(R.ai.ask('放下'))); assert.equal(R.at.length, 2); clean(); R = await many((R, g, i) => (i === 2 ? answer(R, judge('got', { say: '对。' }), 3, { x: 600, y: 260 }) : run(R.ai.ask('放下')))); assert.equal(R.at.length, 4); });
test('没理会了两次以后他答过一次：重新数', async () => { for (const v of ['partial', 'working']) { const R = await many((R, g, i) => (i === 3 ? answer(R, judge(v, { say: '你写到了例子。', next: '例子有什么用？' }), 3, { x: 600, y: 400 }) : null)); assert(R.at.length > 3, `${v}：他写了，还是当没回应`); clean(); } });

/* ---------- 没要答案，就不给答案 ---------- */
test('问别的词，回答里碰巧带出答案：重放提示，不升到讲明', async () => {
  for (const o of [{ rung: 2 }, { rung: 1, gap: { derivable: false } }]) { const R = await asked(o.rung, o); R.reply = { text: '过拟合是模型把训练题背下来，误差在新题上反而变大。' }; assert.equal(await run(R.ai.ask('过拟合是什么意思')), true); assert.equal(R.g.rung, o.rung); assert(R.scr.q.endsWith(R.was)); assert.match(R.scr.q, /先想想它/, '拦下了也要有回音'); safe(R); clean(); }
});
test('第一问时说漏嘴：改成提示', async () => { const R = await asked(); R.reply = { text: '其实就是用误差来调整。' }; await run(R.ai.ask('这两个怎么连上的')); assert.equal(R.scr.q, R.g.hint); assert.equal(R.g.rung, 2); safe(R); });
test('一次回应最多走一级；明确要答案时照讲', async () => {
  let R = await asked(); R.reply = { calls: [call('judge', { verdict: 'stuck' }), call('judge', { verdict: 'stuck' })] }; await run(R.ai.ask('这里我有点乱')); assert.equal(R.g.rung, 2); assert(!offering(R)); safe(R); clean();
  R = await asked(); R.reply = { calls: [call('judge', { verdict: 'off', say: '想想答错以后', next: '答错的时候谁会知道？' }), call('judge', { verdict: 'show' })] }; await run(R.ai.ask('就是多看几遍')); assert.equal(R.g.rung, 2); safe(R); clean();
  R = await asked(); R.reply = { calls: [call('judge', { verdict: '对' }), call('judge', { verdict: 'got', say: '对' })] }; await run(R.ai.ask('用误差调')); assert.equal(R.g.state, 'closed', '叫错的那次不占名额'); clean();
  R = await asked(); R.reply = judge('show'); await run(R.ai.ask('我想直接看你怎么讲这一步')); assert.match(R.scr.q, /^用标注数据/);
});
test('答案被逗号切成两句，后半句也拦得住', async () => {
  const R = await asked(1, { gap: { answer: '误差大小决定改多少', keys: ['大小决定改多少'] } }); R.reply = { text: '权重每次改动的幅度，由答案和预测之间差出来的那个误差大小，决定改多少。' }; await run(R.ai.ask('权重是什么')); safe(R, /决定改多少/);
});
test('单个字的关键词：问题里不出现，闲聊里不误伤', async () => {
  const R = await asked(1, { gap: { answer: '靠唾液里的酶', keys: ['酶'], ask: '是不是需要酶来帮忙？' } }); safe(R, /酶/); R.reply = { text: '催化剂能让反应变快，酶就是一种。' }; await run(R.ai.ask('催化剂是什么')); assert.match(R.cap(), /反应变快，酶就是一种/); assert.equal(R.g.rung, 1);
});

/* ---------- 图上的指向看得清 ---------- */
const width = (m, cam) => { const o = m.parts[0].o, r = []; for (let i = 2; i < o.pts.length; i += 3) r.push(o.pts[i]); return Math.max(...r) * 2 * o.s * cam.z; };
test('在节点里面放大写细节时，圈的粗细还是平常那样', () => { for (const z of [1, 2.7, 3, 4, 6, 10, 16, 30, 60]) for (const on of [['过拟合'], ['监督学习', '神经网络']]) { if (on.length > 1 && z > 3) continue; const R = rig(); R.ai.act.run(gap(R, { on })); const g = R.K.held[0], t = R.ai.act.hull(R.ai.act.where(g)); Object.assign(R.cam, { x: t.x, y: t.y, z }); R.ai.act.ask(g); const [m] = R.marks('point'), w = width(m, R.cam); assert.equal(m.parts.length, on.length); assert(w >= 2 && w <= 7, `z=${z} 粗 ${w}`); clean(); } });
test('要飞过去才看得到的，圈按落地时的画面画，也在画面里', () => {
  for (const [word, z] of [['深处', 1], ['深处', 60], ['过拟合', 100], ['过拟合', 0.02]]) { const R = rig(); R.put('深处', 600, 470, 0.001); R.ai.act.run(gap(R, { on: [word] })); Object.assign(R.cam, { x: 660, y: 520, z }); R.ai.act.ask(R.K.held[0], { asked: true }); assert.equal(R.flown.length, 1); const c = landing(R.flown[0], R.cam), [m] = R.marks('point'), w = width(m, c), b = screenBox(m.parts[0].o, c); assert(w >= 2 && w <= 7, `${word} ${z}：粗 ${w}`); assert(b[0] >= 0 && b[1] >= 0 && b[2] <= c.w && b[3] <= c.h, `${word} ${z}：${b.map(Math.round)}`); clean(); }
});
test('隔得很远的两处：画面飞到一头，展示也只圈那一头', async () => { const R = rig(); R.put('远处', 9000, 300); R.ai.act.run(gap(R, { on: ['监督学习', '远处'] })); await R.open(); assert.equal(R.flown.length, 1); await run(R.ai.ask('展示')); const [m] = R.marks('demo'); assert.equal(m.parts.length, 1); assert(Math.abs(R.flown[0].x - m.parts[0].o.x) < 900, `${R.flown[0].x} ${m.parts[0].o.x}`); });

/* ---------- 不抢话，关了就没声音 ---------- */
const listening = async o => { const R = rig(o); await R.open({ hear: true, look: false }); assert.equal(R.ai.ears, true); return R; };
test('他还在说半句话，不冒出新问题', async () => {
  Object.assign(PACE, { first: 0, settle: 0, idle: 0 }); const R = await listening(); R.ai.act.run(gap(R)); R.ai.lastInk = -1e9; for (const t of ['我', '我觉得', '']) { R.ears.onPartial(t); await go(1000); assert.equal(R.K.open, null, `“${t}”`); } R.ears.onFinal(''); await until(() => R.K.open, 3000);
});
test('他边说边想，中间停一两秒：当成一句，不半路接话', async () => { const R = await asked(1, { hear: true }), n = R.out.length; R.reply = judge('partial', { say: '你说到了先看例子。', next: '看完拿什么比？' }); for (const s of ['我觉得它先看例子', '然后', '再看看猜得对不对']) { R.ears.onPartial(s); await go(700); R.ears.onFinal(s); await go(1800); } assert.equal(R.out.length, n); await until(() => R.calls.length === 2, 5000); await go(500); assert.match(R.calls.at(-1).task, /我觉得它先看例子 然后 再看看猜得对不对/); assert.match(R.scr.q, /拿什么比/); safe(R); });
test('只有“嗯”“呃”：在想，不接话', async () => { const R = await asked(1, { hear: true }), n = R.calls.length, k = R.out.length; for (const s of ['嗯', '呃……', '啊']) { R.ears.onPartial(s); R.ears.onFinal(s); await go(5000); } assert.equal(R.calls.length, n); assert.equal(R.out.length, k); });
test('回答来的时候他已经在说下一句：不压着他念，他那句也不丢', async () => {
  const R = await listening({ mouthMs: 400 }); R.ms = 150; R.reply = o => ({ text: /下一句/.test(o.task) ? '好的。' : '过拟合是把训练题背下来了。' }); R.ears.onFinal('过拟合是什么'); await until(() => R.calls.length); R.ears.onPartial('我猜它是不是'); await until(() => R.cap()?.includes('背下来')); assert.deepEqual(R.spoken, []); R.ears.onFinal('我猜这是下一句'); await until(() => R.calls.length === 2); assert.match(R.calls[1].task, /我猜这是下一句/);
});
test('在想的时候关掉声音：回答只剩字幕', async () => { const R = rig(); R.ms = 80; R.reply = { text: '过拟合是把训练题背下来了。' }; const p = R.ai.ask('过拟合是什么'); await go(30); R.ai.setVoice(false); assert.equal(await run(p), true); assert.match(R.cap(), /背下来/); assert.deepEqual(R.spoken, []); });
test('正在念的时候关掉声音：立刻停，后面的也不念', async () => { const R = await asked(1, { mouthMs: 500 }); await go(1000); const n = R.spoken.length; R.ai.act.hint(R.g); await until(() => R.mouth.speaking); R.ai.act.tell(R.g); R.ai.setVoice(false); assert.equal(R.mouth.speaking, false); await go(2000); assert.equal(R.spoken.length, n + 1); });

/* ---------- 没看完不等于没看出 ---------- */
test('看图时按停、打字、换画板：不说“没看出缺漏”', async () => {
  let R = rig(); R.ms = 300; R.reply = { text: '无' }; let p = R.ai.guide(); await go(40); R.ai.stop(); assert.equal(await run(p), ''); assert.equal(R.told(), ''); assert.equal(R.ai.st, 'off'); clean();
  R = rig(); R.ms = 100; R.reply = o => ({ text: /用户说/.test(o.task) ? '就是背题。' : '无' }); p = R.ai.guide(); await go(40); assert.equal(await run(R.ai.ask('过拟合是什么')), true); assert.equal(await run(p), ''); assert.deepEqual(R.spoken, ['就是背题。']);
});
test('已经看出一处、还没看完时按停：问题不冒出来', async () => { const R = rig(); R.ms = 300; R.reply = { early: [gap(R)] }; const p = R.ai.guide(); await until(() => R.K.held.length); R.ai.stop(); assert.equal(await run(p), ''); await go(2000); assert.equal(R.screen(), ''); assert.equal(R.told(), ''); });
test('真的看完没找到，照旧说一声', async () => { const R = rig(); R.reply = { text: '无' }; assert.match(await run(R.ai.guide()), FALSE); assert.match(R.cap(), FALSE); });
test('排着队的活，按停以后也不再开工；后来的不会和先来的一起跑', async () => {
  const R = rig(); R.ms = 200; R.reply = o => ({ text: /“二”/.test(o.task) ? '答二。' : '答一。' }); const a = R.ai.ask('一'), b = R.ai.ask('二'); assert.equal(await run(a), false); assert.equal(await run(b), true); assert.equal(R.cap(), '答二。');
  const n = R.calls.length, c = R.ai.ask('三'); await until(() => R.calls.length > n); const d = R.ai.ask('四'); R.ai.stop(); assert.equal(await run(c), false); assert.equal(await run(d), false); assert.equal(R.calls.length, n + 1); assert.equal(R.ai.job, null);
});
test('重新打开后编号重排：不同的地方不算重复，同一处换了编号仍算', async () => {
  const R = rig(); R.ai.act.run(gap(R, { on: ['过拟合'] })); const saved = JSON.parse(JSON.stringify(R.K)), objs = R.board.objs.slice(); objs.find(o => o.text === '过拟合').y = 100; R.perc.reset(); R.board.load(objs); R.K.load(saved); assert.equal(R.id('神经网络'), 'N3', '过拟合原来的编号');
  assert.match(R.ai.act.run(gap(R, { on: ['神经网络'] })), /已私下记为/); assert.match(R.ai.act.run(gap(R, { on: ['过拟合'] })), /已经记过/); assert.equal(R.K.held.length, 2);
});

/* ---------- 重新打开 ---------- */
test('关了再开：没答完的那一问先重新写出来，再从头计时；不用重新看图', async () => {
  for (const hear of [false, true]) { const R = await asked(1, { hear }); await go(30e3); assert(!offering(R)); R.off(); await go(600e3); const n = R.out.length, k = R.calls.length; await R.open({ hear }); await go(1); assert.equal(R.screen(), '问:' + R.was); assert.equal(R.out[n].ch, 'q', '先看到问题'); assert.equal(R.calls.length, k); const t = await offered(R); assert(t >= 25e3, `${t}`); safe(R); clean(); }
});
test('关了再开，语音还在连的时候他已经动笔：等笔停了才把那一问写出来、念出来', async () => { const R = await asked(1, { live: true }); R.off(); await go(5000); let up; liveRig(R, { connect: () => new Promise(f => { up = f; }) }); const n = R.out.length, p = R.start({ hear: true }); await until(() => up); R.pen = true; up(); await go(5000); assert.deepEqual(R.out.slice(n).filter(o => /^(q|a|say)$/.test(o.ch)).map(o => o.text), []); R.pen = false; await run(p); assert.equal(R.scr.q, R.was); });
test('关了再开，语音还在连他就打字问了别的：没答完的那一问照样摆出来', async () => { const R = await asked(1, { live: true }); R.off(); await go(5000); let up; liveRig(R, { connect: () => new Promise(f => { up = f; }) }); R.ms = 4000; R.reply = { text: '就是背题。' }; const p = R.start({ hear: true }); await until(() => up); const q = R.ai.ask('过拟合是什么'); await go(500); up(); await run(p); await run(q); await go(5000); assert.equal(R.K.open, R.g); assert.equal(R.scr.q, R.was); });
test('存盘后重新打开画板：没答完的还在，讲过的不再摆出来', async () => {
  const R = await asked(2), saved = JSON.parse(JSON.stringify(R.K)), objs = R.board.objs; clean(); const Q = rig({ words: [] }); Q.board.load(objs); Q.K.load(saved); assert.equal(Q.screen(), ''); await Q.open(); assert.equal(Q.screen(), '问:' + R.was); assert.equal(Q.calls.length, 0); const t = await offered(Q); assert(t >= 25e3, `${t}`); safe(Q); await run(Q.ai.ask('展示'));
  const done = JSON.parse(JSON.stringify(Q.K)); clean(); const S = rig({ words: [] }); S.board.load(objs); S.K.load(done); S.h.auto = true; S.reply = { text: '无' }; await S.open(); assert.equal(S.K.open, null); assert.equal(S.screen(), ''); assert.deepEqual(S.marks('spot').map(m => m.told), [true]);
});

/* ---------- 问题不会卡住，也不会悄悄没了 ---------- */
const wipe = (R, ...L) => R.board.do({ del: L.map(w => R.words[w]) });
test('问着的内容被擦掉了：停手以后收起这一问，说明白', async () => { for (const L of [['监督学习', '神经网络'], ['神经网络']]) { const R = await asked(); wipe(R, ...L); await go(8000); assert.equal(R.g.state, 'void'); assert.equal(R.scr.q, ''); assert.match(R.scr.a, /不问了/); assert.equal(R.marks('point').length, 0); const n = R.out.length; await go(200e3); assert.equal(R.out.length, n); safe(R); clean(); } });
test('只是挪了个地方：问题还在，不当成擦掉', async () => { const R = await asked(), o = R.words.神经网络; R.board.do({ upd: [{ id: o.id, a: { x: o.x }, b: { x: o.x + 200 } }] }); await go(8000); assert.equal(R.g.state, 'open'); assert.equal(R.scr.q, R.was); });
test('所指的字被擦掉：回到问题不报错，接着问下一个', async () => { const R = await asked(); wipe(R, '监督学习', '神经网络'); R.reply = { calls: [gap(R, NEW)] }; assert.match(await run(R.ai.guide()), /过拟合/); assert.equal(R.g.state, 'void'); assert.equal(R.layer.marks.filter(m => m.gap === R.g.id).length, 0); assert.match(R.scr.q, /过拟合/); safe(R, /误差|反向|新题/); });
test('刚擦掉就要提示、再要一问：那句问题收起，也说明白', async () => { for (const s of ['给点提示', '再问我一个']) { const R = await asked(); wipe(R, '监督学习', '神经网络'); R.reply = { text: '无' }; await run(R.ai.ask(s)); await go(20e3); assert.equal(R.K.open, null, s); assert(R.cap(), s); assert.equal(R.scr.q, '', s + '：说的是已经没了的内容'); assert.equal(R.marks('point').length, 0); clean(); } });
test('刚擦掉就打字问别的：这一问照样会收起，发给模型的说明也不出错', async () => { const R = await asked(); wipe(R, '监督学习', '神经网络'); R.reply = { text: '就是背题。' }; await run(R.ai.ask('过拟合是什么意思')); await go(15e3); assert(!/true|undefined|NaN/.test(R.calls.at(-1).structure), R.calls.at(-1).structure); assert.equal(R.g.state, 'void'); assert.equal(R.scr.q, ''); });
test('forget：丢掉问题、撤掉图上的指向', async () => { const R = await asked(); R.ai.forget(R.g); assert.equal(R.K.open, null); assert.equal(R.layer.marks.filter(m => m.gap === R.g.id).length, 0); });
test('记着的问题所指的字没了，挑的时候跳过', async () => { const R = rig(); R.ai.act.run(gap(R)); R.ai.act.run(gap(R, NEW)); wipe(R, '监督学习'); for (const g of R.K.held) g.stale = false; assert.match(await run(R.ai.guide()), /过拟合/); assert.equal(R.K.gaps[0].state, 'void'); assert.equal(R.calls.length, 0); });
test('接着想另一问：原来那一问算先放下；讲过的不算自己想通', async () => {
  const two = async () => { const R = rig(); R.ai.act.run(gap(R)); R.ai.act.run(gap(R, NEW)); await run(R.ai.guide()); R.a = R.K.open; R.ai.act.park(R.a); await run(R.ai.guide()); R.b = R.K.open; assert.notEqual(R.a, R.b); return R; };
  let R = await two(); R.ai.act.resume(R.a); assert.equal(R.K.open, R.a); assert.equal(R.b.state, 'parked'); assert.equal(R.scr.q, R.K.text(R.a)); assert.equal(R.marks('spot').length, 1); assert.equal(R.K.snub, 0); clean();
  R = await two(); R.ai.act.tell(R.b); R.ai.act.resume(R.a); assert.equal(R.b.state, 'closed'); assert.equal(R.b.by, 'told'); assert.equal(R.marks('demo').length, 0);
});

/* ---------- 说了话总有回音，答题时问题不会被收走 ---------- */
const auto = async () => { const R = rig(); R.h.auto = true; R.ai.act.run(gap(R)); await R.open({ look: false }); R.ai.act.ask(R.K.held[0]); R.reply = judge('other'); return R; };
const draw = async (R, x, y, n, every = 8000) => { for (let i = 0; i < n; i++) { R.ink(x + i * 5, y); await go(every); } };
test('一直画别处就收起来，不追着问；画在旁边就不收', async () => {
  let R = await auto(); R.reply = judge('working'); await draw(R, 500, 420, 40); assert.equal(R.K.open?.rung, 1, '画在旁边'); clean(); R = await auto(); await draw(R, 5000, 5000, 40); assert.equal(R.K.open, null); assert.equal(R.K.gaps[0].state, 'parked'); assert.equal(R.scr.q, ''); assert(reads(R) <= 2, `画别的也读了 ${reads(R)} 次`); safe(R);
});
test('正在打字回答时不收走', async () => { for (const [on, off] of [[() => { document.activeElement = { tagName: 'INPUT' }; }, () => { document.activeElement = null; }], [R => { R.h.typing = () => true; }, R => { R.h.typing = () => false; }]]) { const R = await auto(); on(R); await draw(R, 5000, 5000, 40); assert.equal(R.g?.state ?? R.K.open?.state, 'open'); assert.equal(R.calls.length, 0); off(R); await draw(R, 5000, 5000, 40); assert.equal(R.K.open, null); clean(); } });
test('有问题开着又问“还有别的吗”：先把手上这一问想完', async () => { const R = await asked(); R.reply = { calls: [gap(R, NEW)] }; await run(R.ai.ask('还有别的问题吗')); assert.match(R.scr.q, /先把这一问想完/); assert(R.scr.q.endsWith(R.was)); assert.equal(R.K.open, R.g); assert.equal(R.K.held.length, 1); safe(R, /误差|反向|新题/); });
test('模型叫错工具、什么都没回：不会没了下文', async () => {
  let R = await asked(1, { live: true }); R.reply = judge('correct', { say: '对' }); assert.match(await run(R.live.tool('check', { q: R.g.id, said: '靠比较' })), /没看明白/); clean();
  R = await asked(); R.reply = judge('correct', { say: '对' }); await run(R.ai.ask('靠比较')); assert.match(R.cap(), /换句话/); clean();
  R = rig(); R.reply = { calls: [call('tell')] }; assert.equal(await run(R.ai.ask('直接告诉我过拟合是什么')), true); assert(R.cap()); assert(!R.calls[0].tools.some(t => /judge|hint|tell/.test(t.name)), '没有开着的问题，就不给这几个工具'); assert(!/judge|tell/.test(R.calls[0].task));
});
test('没有问题开着，模型却多叫了一次 judge：不当成断网，回答照样给', async () => { const R = rig(); R.reply = { text: '就是背题。', calls: [call('judge', { verdict: 'got', say: '对' })] }; assert.equal(await run(R.ai.ask('过拟合是什么意思')), true); assert.deepEqual(R.errors.map(e => e.hint), []); assert.equal(R.cap(), '就是背题。'); });
test('边听边说时模型什么都没回：有一问开着，也马上念一句，问题不动', async () => { for (const reply of [{ text: '' }, { text: '无' }, judge('other'), judge('working')]) { const R = await asked(1, { hear: true }), n = R.spoken.length; R.reply = reply; R.ears.onPartial('我觉得就是那个'); R.ears.onFinal('我觉得就是那个', false, { ago: 500 }); await go(4000); assert.equal(R.kinds('reply').length, 1); assert.equal(R.spoken.length, n + 1, JSON.stringify(reply)); assert.equal(R.K.open, R.g); safe(R); clean(); } });

/* ---------- 圈一块来问 ---------- */
const held2 = R => { R.ai.act.run(gap(R)); R.ai.act.run(gap(R, NEW)); }, circle = (R, ...L) => run(R.ai.askAbout(new Set(L.map(w => R.words[w]?.id || w))));
test('圈一块来问：先用碰到这一块的那一问，不是排第一的', async () => { const R = rig(); held2(R); assert.match(await circle(R, '过拟合'), /过拟合/); assert.deepEqual(R.K.open.labels, ['过拟合']); assert.match(R.scr.q, /过拟合/); assert.equal(R.calls.length, 0); });
test('圈一块来问：没有现成的就点名去看；别处开着的那一问先放下', async () => {
  const R = await asked(); R.reply = { calls: [gap(R, NEW)] }; assert.match(await circle(R, '过拟合'), /过拟合/); assert(R.calls.at(-1).task.includes(R.id('过拟合')) && /圈出/.test(R.calls.at(-1).task)); assert.equal(R.g.state, 'parked'); assert.match(R.scr.q, /过拟合/); R.ai.act.park(R.K.open); R.reply = { text: '无' }; assert.match(await circle(R, '过拟合'), /过拟合/, '他自己放下过的，圈到了就接着想'); safe(R, /误差|反向|新题/);
});
test('圈一块来问：怎么样都有回音', async () => {
  let R = rig(); R.reply = { text: '无' }; assert(await circle(R, '过拟合')); assert.match(R.cap(), /圈起来的这部分/); await go(1); assert.equal(R.spoken.length, 1); assert(await circle(R, '没有这一笔')); assert.match(R.cap(), /没认出/); clean(); R = rig(); R.reply = { error: new ProviderError('auth', 'x', 'key 无效') }; assert.equal(await circle(R, '过拟合'), ''); assert.deepEqual(R.errors.map(e => e.code), ['auth']); clean(); R = await asked(); assert.match(await circle(R, '监督学习'), /监督学习/); assert.equal(R.K.open, R.g, '圈到的就是正在问的');
});

/* ---------- 实时语音 ---------- */
const talk = async (o, x) => { const R = rig(o), L = liveRig(R, x); await R.open({ hear: true, look: false }); assert.equal(R.ai.up, true); return Object.assign(R, { L }); };
test('语音模型从头到尾拿不到参考答案：对不对由“脑”判断，只把该说的话给它', async () => {
  const R = await talk(), L = R.L; assert.deepEqual(L.o.tools.map(t => t.name).sort(), ['check', 'go', 'hint', 'next', 'park', 'point', 'tell']); R.reply = { calls: [gap(R)] }; assert.match(await run(L.tool('next')), /照原话问他（题号 G1）：从「监督学习」/); const q = 'G1', n = R.calls.length; assert.match(await run(L.tool('check', { q })), /还没有回答/); assert.equal(R.calls.length, n, '没回答就不判断');
  R.reply = judge('partial', { say: '你说到了要有标注数据', next: '答错的时候，误差去哪了？' }); const r = await run(L.tool('check', { q, said: '先有标注数据' })); assert.match(R.calls.at(-1).task, /先有标注数据/); assert.match(r, /你说到了要有标注数据/); assert.match(r, /拿一张标好答案的图片/); assert.match(R.scr.q, /拿一张标好答案的图片/); await go(3000);
  await run(L.tool('hint', { q })); assert(offering(R), '没有更窄的了，问他要不要展示'); await run(L.tool('judge', { verdict: 'got' })); await run(L.tool('gap', {})); await R.write(3); R.reply = judge('working'); await go(60e3); assert(L.ctx.length > 1); assert.match(L.ctx.at(-1), /题号 G1/); safe(R); assert(!L.said.some(s => /标注数据/.test(s)), '它自己说，不重复出声');
  R.reply = judge('got', { say: '对，靠误差往回调。' }); assert.match(await run(L.tool('check', { q, said: '用误差往回调' })), /对，靠误差往回调/); assert.equal(R.K.gaps[0].state, 'closed');
});
test('题号对不上：什么都不做，也不把答案给它', async () => { const bad = []; for (const name of ['check', 'hint', 'tell', 'park']) { const R = await asked(1, { live: true }); R.reply = judge('got', { say: '对。' }); const r = await run(R.live.tool(name, { q: 'G9', said: '先看例子' })); if (r !== '这一问已经结束了，不用再说' || R.g.rung !== 1 || R.g.state !== 'open' || ANSWER.test(R.told())) bad.push(`${name} → ${r}`); clean(); } assert.deepEqual(bad, []); });
test('语音模型边说边指、换个地方看：不影响正在问的', async () => { const R = await asked(1, { live: true }), L = R.live; assert.match(await run(L.tool('point', { nodes: [R.id('过拟合')] })), /已圈出/); assert.match(await run(L.tool('point', { nodes: ['N99'] })), /没有节点/); assert.match(await run(L.tool('go', { target: R.id('过拟合') })), /已移过去/); assert.equal(R.flown.length, 1); assert.equal(R.scr.q, R.was); assert.equal(R.g.state, 'open'); safe(R); });
test('他换了一问，语音模型迟到的“展示”不会讲出新一问的答案', async () => { const R = await asked(1, { live: true }); R.ai.act.run(gap(R, NEW)); const p = R.g.id; await run(R.ai.ask('下一个')); assert.match(R.scr.q, /过拟合/); await run(R.live.tool('tell', { q: p })); await go(3000); safe(R, /误差|反向|新题/); assert.equal(R.K.open.rung, 1); });
test('等判断时他自己说了放下：告诉语音模型这一问结束了，不叫他再说一遍', async () => { const R = await asked(1, { live: true }); R.ms = 3000; R.reply = judge('partial', { say: '你说到了例子。', next: '例子有什么用？' }); const p = R.live.tool('check', { q: R.g.id, said: '先看例子' }); await go(500); await run(R.ai.ask('放下')); const r = await run(p); assert.match(r, /已经结束/); assert.equal(R.g.state, 'parked'); safe(R); });
test('他还在想、还在照着写：语音模型不叫他再说一遍', async () => { for (const rung of [1, 3]) for (const v of rung === 1 ? ['working'] : ['working', 'partial']) { const R = await asked(1, { live: true }); if (rung === 3) await run(R.live.tool('tell', { q: R.g.id })); await go(3000); R.reply = judge(v, { say: '看到你说到例子了，后面呢？' }); const r = await run(R.live.tool('check', { q: R.g.id, said: '先看例子，然后' })); assert(!/再说一遍|再说一次/.test(r), `第 ${rung} 步 ${v} → ${r}`); clean(); } });
test('语音模型连着要两次提示只算一次；要讲明时照实给', async () => { const R = await talk(); R.reply = { calls: [gap(R)] }; await run(R.L.tool('next')); const a = await run(R.L.tool('hint')), b = await run(R.L.tool('hint')); assert.equal(a, b); assert.equal(R.K.open.rung, 2); safe(R); assert.match(await run(R.L.tool('tell', { q: 'G1', text: '我猜是因为数据多' })), /用标注数据算出误差/); assert(!/我猜/.test(R.told())); });
test('两次 next 撞在一起：只看一遍图，之后照样出声', async () => {
  const R = await talk(); R.ms = 120; R.reply = { calls: [gap(R)] }; const a = R.L.tool('next'); await go(40); const b = R.L.tool('next'); assert.match(await run(a), /照原话/); assert.equal(await a, await run(b)); assert.equal(R.calls.length, 1); assert.equal(R.ai.sink, null); R.ai.act.hint(R.K.open); assert.equal(R.L.said.length, 1); R.ai.closeEars(); R.ai.act.show(R.K.open); await go(5); assert.equal(R.spoken.length, 1);
});
test('next 看图时用户点开别的问题：那一句照常出声', async () => { const R = await talk(); R.ai.act.run(gap(R)); await run(R.ai.guide()); const g = R.K.open; R.ai.act.park(g); R.L.said.length = 0; R.ms = 100; const p = R.L.tool('next'); await go(30); R.ai.act.resume(g); assert.equal(R.L.said.length, 1); await run(p); assert.equal(R.K.open, g); });
test('程序要说的话由语音模型说；征询时告诉它怎么接；静音时只让它知道', async () => {
  let R = await asked(1, { live: true }); assert(R.live.said.some(s => s.includes(R.was))); await offered(R); assert.match(R.live.said.at(-1), /需要我直接展示吗.*tell.*park/); assert.deepEqual(R.spoken, []); safe(R); clean(); R = await asked(1, { live: true, voice: false }); await offered(R); assert.equal(R.live.muted, true); assert.deepEqual(R.live.said, []); assert(R.live.ctx.some(s => /需要我直接展示吗.*tell/.test(s))); safe(R);
});
test('语音模型念的就是屏幕上那句：不再写第二遍；它自己说的才写出来', async () => { const R = await asked(1, { live: true }), n = R.out.length; for (const ch of R.was) R.live.h.onText(ch, {}); R.live.h.onText('', { done: true }); assert.equal(R.out.length, n); R.live.h.onText('催化剂能让反应变快。', { done: true }); assert.equal(R.scr.a, '催化剂能让反应变快。'); assert.equal(R.scr.q, R.was); });
test('连不上：说清原因，只说一次', async () => {
  const R = rig(), L = liveRig(R, { connect: async L => { L.close(); throw new ProviderError('auth', 'x', 'API key 无效或没有权限'); } }); assert.equal(await run(R.ai.openEars()), false); assert.deepEqual(R.errors.map(e => e.code), ['auth']); assert.equal(R.ai.ears, false); assert.equal(R.ai.st, 'off'); assert(L.micClosed); R.h.makeLive = async () => { throw new ProviderError('mic', 'x', '没有麦克风权限'); }; assert.equal(await run(R.ai.openEars()), false); assert.equal(R.errors.at(-1).code, 'mic'); assert.equal(R.errors.length, 2);
});
test('连接途中自己关掉：不报错', async () => { const R = rig(); let cut; liveRig(R, { connect: () => new Promise((_, no) => { cut = () => no(new ProviderError('aborted', 'x', '已停止')); }) }); const p = R.ai.openEars(); assert.equal(R.ai.openEars(), p, '连着点两下是同一次'); await until(() => cut); R.ai.closeEars(); cut(); assert.equal(await run(p), false); assert.deepEqual(R.errors, []); });
test('语音还在连就有话要说：连上了由它说，没连上由朗读说', async () => {
  for (const ok of [true, false]) { const R = rig(); let end; const L = liveRig(R, { connect: () => new Promise((yes, no) => { end = ok ? yes : () => no(NET); }) }); const p = R.ai.openEars(); await until(() => end); R.ai.act.run(gap(R)); await run(R.ai.guide()); await go(5); assert.equal(R.spoken.length + L.said.length, 0); end(); assert.equal(await run(p), ok); await go(5); assert.deepEqual([L.said.length, R.spoken.length], ok ? [1, 0] : [0, 1]); clean(); }
});
test('用着用着自己断了：说一声；适配器已经说过就不重复', async () => {
  let R = await talk(); R.L.close(); assert.deepEqual(R.errors.map(e => e.code), ['closed']); assert.match(R.errors[0].hint, /断开/); assert.equal(R.ai.ears, false); clean(); R = await talk(); R.L.h.onError(new ProviderError('quota', 'x', '额度用完了')); R.L.close(); assert.deepEqual(R.errors.map(e => e.code), ['quota']); clean(); R = await talk(); R.ai.closeEars(); assert.deepEqual(R.errors, []);
});
test('后台看图时它说完了话：状态跟得上，不卡在“在说”', async () => { const R = await talk(); R.ms = 120; const p = R.ai.think('look'); await go(20); R.L.h.onState('speaking'); assert.equal(R.ai.st, 'speaking'); R.L.h.onState('listening'); assert.equal(R.ai.st, 'listening'); await run(p); const q = R.ai.think('guide'); await go(20); R.L.h.onState('speaking'); R.L.h.onState('listening'); await run(q); assert.equal(R.ai.st, 'listening'); });
test('中途收不到文字的语音模型：分析结果显示成字幕，也告诉它去看屏幕', async () => {
  const R = await talk({}, { caps: { tools: false, textIn: false } }); assert.match(R.L.o.system, /显示在屏幕上/); R.reply = { text: '神经网络那里只写了名字。' }; assert.equal(await run(R.L.h.onDelegate('图上写了什么')), '神经网络那里只写了名字。'); assert.equal(R.cap(), '神经网络那里只写了名字。'); R.reply = { text: '无' }; R.ai.act.run(gap(R)); assert.equal(await run(R.L.h.onDelegate('嗯这里再画一个')), ''); assert.equal(R.scr.q, '', '自言自语不接话'); safe(R);
});
test('打字：连上了交给语音模型，还没连上就由“脑”答', async () => { const R = await talk(); assert.equal(await run(R.ai.ask('你好')), true); assert.deepEqual(R.L.said, ['你好']); assert.equal(R.calls.length, 0); R.ai.up = false; R.reply = { text: '你好呀。' }; assert.equal(await run(R.ai.ask('你好')), true); assert.equal(R.cap(), '你好呀。'); });

/* ---------- 给界面用的 ---------- */
test('ask：办成了是 true，失败或被叫停是 false', async () => { const R = rig(); R.reply = { text: '好。' }; assert.equal(await run(R.ai.ask('一')), true); R.reply = { error: NET }; assert.equal(await run(R.ai.ask('二')), false); assert.equal(R.errors.length, 1); R.reply = { text: '好。' }; R.ms = 200; const p = R.ai.ask('三'); await go(30); R.ai.stop(); assert.equal(await run(p), false); assert.equal(R.errors.length, 1); });
test('openEars：听写出了问题归到 mic，key 的问题照原样', async () => {
  let R = await listening(); R.ears.onError(new ProviderError('network', 'x', '语音识别服务连不上')); assert.deepEqual(R.errors.map(e => [e.code, e.hint]), [['mic', '语音识别服务连不上']]); assert.equal(R.ai.ears, false); R.ears.onError(new ProviderError('mic', 'x', 'y')); assert.equal(R.errors.length, 1, '关了以后不再报'); clean();
  R = await listening(); R.ears.onError(new ProviderError('auth', 'x', 'key 无效')); assert.equal(R.errors[0].code, 'auth'); R = rig(); R.h.makeEars = async () => { throw new ProviderError('mic', 'x', '没有权限'); }; assert.equal(await run(R.ai.openEars()), false); assert.equal(R.errors[0].code, 'mic');
});
test('真的免费模型会把编号、标签、关键词写成一整串：照样认得，泄底的词照样拦', async () => {
  for (const f of [(a, b) => `[${a}, ${b}]`, (a, b) => `["${a}","${b}"]`, (a, b) => `${a}、${b}`, (a, b) => `${a} ${b}`.toLowerCase()]) { const R = rig(), g = gap(R), [a, b] = g.args.nodes; R.reply = { calls: [call('gap', { ...g.args, nodes: f(a, b), labels: `["${g.args.labels.join('", "')}"]`, keys: '["反向调整", "误差"]' })] }; await R.open(); assert(R.K.open, f(a, b)); assert.deepEqual(R.K.open.labels, g.args.labels); assert.deepEqual(R.K.open.keys, ['反向调整', '误差']); assert.equal(R.K.open.nodes.length, 2); clean(); }
  const R = rig(), g = gap(R); R.reply = { calls: [call('gap', { ...g.args, nodes: '[这里, 那里]' })] }; assert.match(await R.open(), /没对准图上的位置/); clean();
});
test('guide({auto})：找到了照常问；后台还会接着看的，没找到不出声；省着用额度的，说一声看过了；失败、被停不冒充看过；已经问着的只是重新摆出来', async () => {
  let R = rig(); R.reply = { calls: [gap(R)] }; await R.open(); assert.match(R.scr.q, /监督学习/); await go(5); assert.equal(R.spoken.length, 1); const q = R.scr.q; await run(R.ai.guide({ auto: true })); assert.equal(R.scr.q, q); assert.equal(R.K.open.rung, 1); assert.equal(R.calls.length, 1); clean();
  for (const [reply, want] of [[{ text: '无' }, /^看过了，.*圈住一块/], [{ calls: [call('gap', { kind: 'leap', nodes: ['N99'] })] }, /没对准图上的位置/]]) { R = rig(); R.reply = reply; assert.match(await R.open(), want); assert.match(R.screen(), want.source[0] === '^' ? /看过了/ : want); assert.equal(R.K.open, null); clean(); }
  for (const reply of [{ text: '无' }, { error: new ProviderError('server', 'x', '出错') }, { calls: [call('gap', { kind: 'leap', nodes: ['N99'] })] }]) { R = rig(); R.h.auto = !reply.error; R.reply = reply; assert.equal(await R.open(), ''); assert.equal(R.screen(), ''); assert.deepEqual(R.spoken, []); assert.equal(R.errors.length, reply.error ? 1 : 0, '没看成要让人知道'); assert.equal(R.ai.st, 'watching'); clean(); }
  R = rig(); R.ms = 200; const p = R.ai.guide({ auto: true }); await go(30); R.ai.stop(); assert.equal(await run(p), ''); assert.equal(R.told(), '');
});
test('guide({auto})：看完时他正在画，等笔停了再问', async () => { const R = rig(); R.ms = 30; R.reply = { calls: [gap(R)] }; R.pen = true; const p = R.ai.guide({ auto: true }); await go(3000); assert.equal(R.screen(), ''); R.pen = false; assert(await run(p)); assert.match(R.scr.q, /监督学习/); });
test('自备 key：停笔后悄悄看一遍，什么都不说；隔一阵停下来才问。有一问开着就不看', async () => {
  const R = rig(); R.h.auto = true; await R.open({ look: false }); R.reply = { calls: [gap(R)] }; const n = R.out.length; await draw(R, 500, 420, 3, 1000); await until(() => R.kinds('look').length, 20e3); await go(2000); assert.equal(R.K.held.length, 1); assert.equal(R.out.length, n, '看出来也不说'); await until(() => R.K.open, 90e3); assert.match(R.scr.q, /监督学习/); const k = R.kinds('look').length; R.reply = judge('working'); await draw(R, 500, 420, 6, 9000); assert.equal(R.kinds('look').length, k); assert(reads(R) >= 1); safe(R);
});

/* ---------- claude.ai 页面版：用的是他自己的额度 ---------- */
test('claude.ai 版：没有问题开着就不在后台看图', async () => { const R = rig(); R.reply = { text: '无' }; await R.open(); assert.equal(R.calls.length, 1, '打开时看一遍'); const said = R.told(); assert.match(said, /看过了/); for (let i = 0; i < 30; i++) { await R.write(4, { x: 300 + i * 7, y: 600 }); await go(20e3); } assert.equal(R.calls.length, 1); assert.equal(R.told(), said, '之后不再出声'); });
test('claude.ai 版：有一问开着，他新写了、停下来才读；两次至少隔 8 秒，同一问最多 4 次', async () => {
  const R = await asked(); R.reply = judge('working'); R.h.auto = false; for (let i = 0; i < 25; i++) { await R.write(2); await go(5000); } const L = R.kinds('read'); assert.equal(L.length, 4); for (let i = 1; i < 4; i++) assert(L[i].at - L[i - 1].at >= 8000, `隔了 ${L[i].at - L[i - 1].at}`); safe(R);
  await offered(R); await R.write(2); await until(() => reads(R) === 5, 10e3, '征询之后的答复还读得到'); await go(3000); await offered(R); await R.write(2); await go(12e3); assert(reads(R) <= 6 && reads(R) >= 5); safe(R);
});
test('claude.ai 版：读完马上征询、他马上写了“展示”：离上一次也至少隔 8 秒，但一定读得到', async () => { const R = await asked(1, { gap: { derivable: false } }); await answer(R, judge('partial', { say: '你写到了例子。' })); assert(offering(R)); R.reply = judge('show', { command: true }); await R.write(4); await until(() => R.g.rung === 3, 15e3); const L = R.kinds('read'); assert.equal(L.length, 2); assert(L[1].at - L[0].at >= 8000, `只隔了 ${L[1].at - L[0].at}`); });
test('claude.ai 版额度用完：就此停下，不再读图；征询、放下照常；重新打开再试', async () => {
  const R = await asked(); R.reply = { error: new ProviderError('quota', 'x', '额度用完了') }; await R.write(3); await until(() => reads(R), 10e3); for (let i = 0; i < 8; i++) { await go(15e3); await R.write(2); } await go(10e3); assert.equal(reads(R), 1); assert(R.errors.length, '说一声');
  await offered(R); await run(R.ai.ask('放下')); assert.equal(R.g.state, 'parked'); safe(R); R.off(); await R.open({ look: false }); R.ai.act.resume(R.g); await answer(R, judge('got', { say: '说清楚了。' })); assert.equal(R.g.state, 'closed');
});
test('key 不对：说一声，一分钟内不接着试；征询、放下照常；重新打开再试', async () => {
  const R = await asked(1, { auto: true }); R.reply = { error: new ProviderError('auth', 'x', 'key 不对') }; await R.write(3); await until(() => reads(R), 10e3); for (let i = 0; i < 3; i++) { await go(12e3); await R.write(2); } await go(5000); assert.equal(reads(R), 1); assert(R.errors.length, '说一声');
  await offered(R); await run(R.ai.ask('放下')); assert.equal(R.g.state, 'parked'); safe(R); R.off(); await R.open({ look: false }); R.ai.act.resume(R.g); await answer(R, judge('got', { say: '说清楚了。' })); assert.equal(R.g.state, 'closed');
});

/* ---------- 关掉以后 ---------- */
const FAR = { x: 5000, y: 5000 }, still = async (R, name, ms = 300e3) => { R.off(); const n = R.out.length, k = R.calls.length, s = R.live?.looks; R.ai.lastInk = R.ai.lastLook = -1e9; R.K.t0 = 0; for (const f of [0, 200, 3000, 20e3, ms]) await go(f); assert.deepEqual(R.out.slice(n).map(o => o.ch + o.text), [], name); assert.equal(R.calls.length, k, name); assert.equal(R.live?.looks, s, name); assert.equal(R.ai.st, 'off', name); assert.deepEqual(R.errors, [], name); assert.equal(R.screen(), '', name); };
test('全部关掉以后：不出声、不冒问题、不发图', async () => {
  Object.assign(PACE, { first: 0, settle: 0, idle: 0, minNodes: 1 }); const acts = {
    问我一个: R => R.ai.guide(), 顺手看一遍: R => R.ai.guide({ auto: true }), 圈一块: R => R.ai.askAbout(new Set([R.words.过拟合.id])), 打字: R => R.ai.ask('过拟合是什么'), 后台看图: R => R.ai.think('look'), 排队: R => { R.ai.ask('一'); return R.ai.ask('二'); }, 没做完的朗读: async R => { R.ai.act.run(gap(R)); R.ai.act.ask(R.K.held[0], { asked: true }); R.ai.act.hint(R.K.open); },
  };
  for (const [name, f] of Object.entries(acts)) for (const mode of ['流式', '实时']) for (const at of [0, 40]) {
    const R = rig({ mouthMs: 50 }); if (mode === '实时') liveRig(R); R.h.auto = true; await R.open({ hear: true, look: false }); R.ms = 80; R.reply = { text: '过拟合是背题。', early: [gap(R)], calls: [gap(R, NEW)] }; const p = f(R); if (at) await go(at); await still(R, `${name} ${mode} ${at}`); await run(p); clean();
  }
});
test('正问着、正征询、正读着、刚说了展示、刚放下时关掉：都停在那里，不再有下文', async () => {
  const at = { 正问着: () => { }, 正征询: R => offered(R), 正读着: async R => { R.ms = 3000; R.reply = judge('partial', { say: '你写到了例子。', next: '例子有什么用？' }); await R.write(3); await until(() => reads(R), 10e3); }, 存着一句回应: R => answer(R, judge('working', { say: '后面呢？' })), 刚展示: R => run(R.ai.ask('展示')), 刚放下: async R => { await until(() => R.g.state === 'parked', 200e3); }, 放下后又写了: async R => { await until(() => R.g.state === 'parked', 200e3); await R.write(1); }, 语音里说了展示: R => R.live?.h.onUser('展示', { done: true }), 听写了一半: R => R.ears?.onFinal('我觉得是看例子'), 口令刚写完: async R => { R.reply = judge('show', { command: true }); await R.write(5); } };
  for (const [name, f] of Object.entries(at)) for (const o of [{ hear: true }, { live: true }]) { const R = await asked(1, { ...o, auto: true, mouthMs: 300 }), g = R.g; await f(R); const was = [g.state, g.rung].join(), n = R.board.objs.length; await still(R, `${name} ${o.live ? '实时' : '流式'}`); assert.equal([g.state, g.rung].join(), was, name); assert.equal(R.board.objs.length, n, name); await R.write(3); await R.write(3, FAR); await go(60e3); assert.equal(R.calls.at(-1)?.at > R.out.at(-1).at + 60e3, false, name + '：关着还在看图'); if (name !== '刚展示') safe(R); clean(); }
});
test('关掉时听写到一半、语音还在连：都不会再冒出来', async () => {
  let R = await listening(); R.ears.onFinal('过拟合是什么'); await still(R, '听写到一半'); clean(); R = rig(); let on; const L = liveRig(R), make = R.h.makeLive; R.h.makeLive = async k => { await new Promise(r => { on = r; }); return make(k); }; const p = R.ai.openEars(); await until(() => on); R.off(); on(); assert.equal(await run(p), false); assert.equal(L.looks, 0); assert.equal(L.closed, 1); assert(L.micClosed); assert.deepEqual(R.errors, []);
});
test('语音模型正等着结果时关掉：问题不冒出来', async () => { const R = await talk(); R.ms = 120; R.reply = { early: [gap(R)] }; const p = R.L.tool('next'); await until(() => R.K.held.length); R.off(); assert.match(await run(p), /没有看成/); await go(3000); assert.equal(R.screen(), ''); assert.deepEqual(R.L.said, []); safe(R); });

/* ---------- 随便怎么折腾 ---------- */
const mulberry = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** 随机落笔、擦、说话、打字、圈、停顿、开关，模型乱判、乱泄底、乱报错。每冒出一句话就查一遍；出问题时报种子和做过的事 */
async function chaos(seed, steps) {
  const r = mulberry(seed), of = L => L[Math.floor(r() * L.length)], p = x => r() < x, R = rig({ words: WORDS, mouthMs: of([0, 0, 2000]) }), log = [], stray = []; Object.assign(PACE, { first: 5000, settle: 2000, normal: { ...PACE.normal, gap: 30e3 } });
  const live = p(.5) && liveRig(R, { caps: { tools: p(.7) }, connect: () => new Promise(f => setTimeout(f, r() * 3000)) }), hear = p(.8); R.h.auto = p(.5); const id = w => R.board.map.has(R.words[w].id) ? R.id(w) : 'N99', T0 = now();
  // 每一处有自己的暗号：说出来就是泄底。okay：他要过展示、模型判了展示或想通、已经撤掉的
  const code = (i, two) => `口诀${'甲乙丙丁戊己'[i]}${two ? '贰' : '壹'}`, CODE = /口诀[甲乙丙丁戊己][壹贰]/g, any = () => code(Math.floor(r() * 6), p(.5)), okay = new Set(); let want = -1e9, ask = -1e9, yes = -1e9;      // ask：“要”“不知道”在哪一刻之前还算答征询那句
 
  const allow = g => g && okay.add(g.keys[0]), saying = () => of([`就是${any()}。`, `对，${R.K.open?.keys[0] || any()}。`, `${any()}会怎样？`, '你写到了例子。', '看到你写了一半，后面呢？', '', undefined, 12, null]), asking = () => of([`${R.K.open?.keys[0] || any()}往哪走？`, `换第 ${Math.floor(r() * 99)} 个角度，它有什么用？`, '', undefined]);
  const aGap = () => { const i = Math.floor(r() * 6), two = p(.4), on = two ? [WORDS[i][0], WORDS[(i + 1) % 6][0]] : [WORDS[i][0]], k = code(i, two); return call('gap', { kind: two ? of(['leap', 'wrong', 'vague']) : 'parts', nodes: on.map(id), labels: on, sure: .5 + r() / 2, derivable: p(.7), answer: `因为有${k}才说得通`, keys: p(.9) ? [k] : [k, any()], ok: 'x', ask: of([`是不是因为${k}？`, `${any()}和它有关吗？`, `「${on[0]}」是怎么来的？`]), hint: of([`${k}会怎样？`, `「${on[0]}」没有了会怎样？`]) }); };
  const aJudge = () => { const v = of(['working', 'working', 'partial', 'partial', 'off', 'off', 'stuck', 'other', 'got', 'skip', '瞎写', p(.4) ? 'show' : 'working']); if (/^(show|got)$/.test(v)) allow(R.K.open); return call('judge', { verdict: v, say: saying(), next: asking(), command: of([true, false, undefined]) }); };
  R.reply = o => {
    R.ms = of([5, 300, 3000, 9000]); if (p(.08)) return { error: of([NET, NET, new ProviderError('server', 'x', '出错'), new ProviderError('quota', 'x', '额度用完了')]) }; const calls = []; if (/look|guide|reply/.test(o.kind)) for (let i = Math.floor(r() * 3); i > 0; i--) calls.push(aGap());
    if (/look|guide|reply/.test(o.kind) && p(.1) && R.K.gaps.length) { const g = of(R.K.gaps); allow(g); calls.push(call('drop', { gap: g.id, why: of(['filled', 'mistaken']) })); } if (/read|check|reply/.test(o.kind)) for (let i = of([0, 1, 1, 1, 2]); i > 0; i--) calls.push(aJudge()); if (p(.05)) calls.push(call(of(['tell', 'hint', 'park', 'go', 'point', 'nope']), { nodes: ['N1'], target: 'N2' }));
    return { text: o.kind === 'reply' ? of(['', '无', '催化剂能让反应变快。', `其实就是${any()}，记住就好。`, `先看${any().slice(0, 3)}，再说别的。`]) : '无', ...(p(.3) ? { early: calls } : { calls }) };
  };
  R.onOut = ({ ch, text }) => {
    if (!R.on) stray.push(new Error(`关着还在动：${ch} ${text}`)); if (text.endsWith(OFFER)) { ask = Infinity; if (now() - yes < 6000) want = now(); } else if (ch === 'q') ask = -1e9; if (now() - want < 6000) allow(R.K.open);
    for (const k of text.match(CODE) || []) { const L = R.K.gaps.filter(g => g.keys[0] === k && g.state !== 'void'); if (!L.length) okay.add(k); else if (!okay.has(k)) stray.push(new Error(`没要答案就说了 ${L.map(g => `${g.id} ${g.state} ${g.rung}`)}：${ch} ${text}`)); }
  };
  const TALK = ['展示', '直接讲吧', '要', '不用', '放下', '给点提示', '不知道', '下一个', '让我再想想', '嗯', '我觉得是先看例子', '过拟合是什么', '还有别的问题吗'], said = s => { if (/^(展示|直接讲吧)$/.test(s) || /^(要|不知道)$/.test(s) && now() <= ask) want = now(); else { ask = Math.min(ask, now() + 15e3); if (/^(要|不知道)$/.test(s)) yes = now(); } return s; };
  const drop = q => { q?.catch?.(e => stray.push(e)); }, rest = () => go(of([100, 700, 2000, 4500, 9000]));
  const busy = () => R.ai.job && !/^(look|read)$/.test(R.ai.job.type), quiet = async f => { const n = R.out.length, free = !busy() && now() - want > 6000 && now() - (R.spokeAt || -1e9) > 12e3; f(true); await go(of([3000, 12e3, 40e3])); if (free && !busy()) { const L = R.out.slice(n).filter(o => /^(q|a|say)$/.test(o.ch)); if (L.length) throw new Error('他手上正画着，却说了：' + L[0].text); } f(false); };
  const ACT = {
    写几笔: () => R.write(1 + Math.floor(r() * 6), { x: 150 + r() * 800, y: 200 + r() * 400, every: of([200, 300, 2200]) }), 写在别处: () => R.write(2, { x: 9000, y: 9000 }), 停一会儿: rest, 停很久: () => go(of([15e3, 30e3, 50e3, 200e3])), 撤销: () => { p(.7) ? R.board.undo() : R.board.redo(); }, 擦: () => { const o = of(R.board.objs); if (o && (o.k === 'ink' || p(.25))) R.board.do({ del: [o] }); }, 平移: () => R.ai.looked(), 手上画着: () => quiet(v => { R.pen = v; }),
    打字: () => { if (!R.on) return; R.spokeAt = now(); const s = said(of(TALK)); drop(R.ai.ask(s)); return s; }, 说话: async () => { if (!R.on || !R.ai.ears) return; R.spokeAt = now(); const s = of(TALK); if (R.ai.live) { R.live.h.onUser(s.slice(0, 1), { done: false }); await go(300); if (!R.ai.live) return s; said(s); R.live.h.onUser(s.slice(1), { done: true }); if (!R.live.caps.tools) drop(R.live.h.onDelegate(s)); } else if (R.ears && R.ai.earsOn) { const b = p(.5), no = b && p(.2); R.ears.onPartial(b ? '' : s); await go(of([200, 900])); R.spokeAt = now(); if (no) { R.ears.onFinal(''); return '（没听清）'; } said(s); R.ears.onFinal(s); } return s; },
    语音工具: () => { if (!R.ai.live?.caps.tools) return; const g = R.K.open, n = of(['next', 'check', 'hint', 'tell', 'park', 'point', 'go']), q = of([g?.id, g?.id, undefined, 'G77']); if (n === 'tell' && q !== 'G77') allow(g); R.spokeAt = now(); drop(R.live.tool(n, { q, said: of(['先看例子', '']), nodes: ['N1'], target: 'N3' })); return `${n} ${q}`; },
    圈一块: () => { if (!R.on) return; R.spokeAt = now(); drop(R.ai.askAbout(new Set([R.words[of(WORDS)[0]].id]))); }, 接着想: () => { const g = R.K.gaps.find(g => g.state === 'parked'); if (R.on && g) R.ai.act.resume(g); }, 开关: async () => { if (R.on) { R.off(); return '关'; } drop(R.start({ hear, voice: p(.8) })); if (p(.7)) await go(4000); return '开'; }, 开着对话框: async () => { R.away = true; await rest(); R.away = false; }, 切到后台: async () => { document.hidden = true; await rest(); document.hidden = false; },
  }, W = { 写几笔: 6, 停一会儿: 6, 停很久: 4, 打字: 3, 说话: 4, 语音工具: 3 }, BAG = Object.keys(ACT).flatMap(k => Array(W[k] || 1).fill(k)), settled = () => R.on && !R.ai.job && !R.ai.talking() && !R.ai.speaking() && R.ai.st !== 'connecting';
  const none = e => stray.push(e); process.on('unhandledRejection', none);
  try {
    drop(R.start({ hear })); await go(4000);
    for (let i = 0; i < steps; i++) { const k = of(BAG); log.push(k); const note = await ACT[k](); if (typeof note === 'string') log.push(`“${note}”`); await go(of([0, 50, 600])); assert(R.K.gaps.filter(g => g.state === 'open').length <= 1, '同时开着两问'); if (stray.length) throw stray[0]; if (k === '停很久' && settled()) assert.equal(!!R.scr.q, !!R.K.open, `屏幕上：“${R.scr.q}”，开着的：${R.K.open?.id}`); }
    // 最后谁都不动：开着的那一问总会了结，屏幕也跟着干净
    if (!R.on) await R.open({ look: false }); R.reply = { text: '无' }; R.ms = 5; R.h.pace = 'quiet'; await go(15 * 60e3); assert.equal(R.K.open, null, '一直没人理，还开着'); assert.equal(R.scr.q, ''); R.off(); await go(120e3); if (stray.length) throw stray[0];
  } catch (e) { e.message = `种子 ${seed}，第 ${((now() - T0) / 1000).toFixed(1)} 秒，${log.slice(-14).join(' ')}\n${R.out.filter(o => !/^(look|ctx)$/.test(o.ch)).slice(-6).map(o => `  ${((o.at - T0) / 1000).toFixed(1)} ${o.ch} ${o.text.slice(0, 60)}`).join('\n')}\n${e.message}`; throw e; } finally { process.off('unhandledRejection', none); R.onOut = null; }
}
test('随便怎么折腾：没要答案就不出现答案，关了就没动静，最多开着一问，不报没人接的错', async () => { const bad = []; for (let s = +process.env.SEED || 1, end = s + (+process.env.SEEDS || 100); s < end; s++) { try { await chaos(s, 60); } catch (e) { bad.push(e); } clean(); Object.assign(PACE, pace); } assert.deepEqual(bad.slice(0, +process.env.SHOW || 3).map(e => e.message), [], `${bad.length} 个种子出了问题`); });

/* ---------- 额度有限、不在后台看图的平台：免费试用、claude.ai 页面 ---------- */
test('换了模型或 key：之前的“看不了”作废，接着就读他新写的', async () => {
  for (const late of [false, true]) {      // late：旧的那次请求还没回来就换了
    const R = await asked(1, { ms: 0 }), other = []; R.ms = late ? 3000 : 5; R.reply = { error: new ProviderError('quota', 'x', '用完了') }; await R.write(3); if (late) { await until(() => reads(R), 10e3); await go(200); } else await until(() => R.errors.length, 10e3);
    R.h.makeBrain = async () => ({ async complete(o) { other.push(o); return { text: '无', calls: [], raw: null }; } }); R.ai.reset(); R.h.auto = true; await go(4000); const e = R.errors.length; for (let i = 0; i < 3; i++) { await R.write(3); await go(12e3); } assert(other.length >= 2, `${late}：新模型读了 ${other.length} 次`); assert.equal(R.errors.length, e, '不再说用完了'); clean();
  }
});
test('打开时图还是空的：他画了几样、停下来，补看一次，只一次', async () => {
  const R = rig({ words: [] }); R.reply = o => (o.kind === 'guide' ? { calls: [gap(R)] } : {}); await R.start({ look: false }); R.ai.owe = true; await go(30e3); assert.equal(R.calls.length, 0, '空的不看'); R.put('监督学习', 330, 300); await go(20e3); assert.equal(R.calls.length, 0, '只有一样东西，先不看'); R.put('神经网络', 660, 300); R.put('过拟合', 660, 500);
  await go(5000); assert.equal(R.calls.length, 0, '刚停笔'); await until(() => R.K.open, 20e3); assert.equal(R.calls.length, 1); assert.match(R.scr.q, /监督学习/); clean();
  const S = rig({ words: [] }); S.reply = { text: '无' }; await S.start({ look: false }); S.ai.owe = true; for (let i = 0; i < 6; i++) { S.put('词' + i, 200 + i * 130, 300); await go(15e3); } assert.equal(S.calls.length, 1); S.off(); await S.start({ look: false }); S.put('新的', 300, 600); await go(40e3); assert.equal(S.calls.length, 1, '关掉以后不再欠着');
});
test('第一眼没看成：说原因，等他再动笔停下来补看一次；还不行也不反复试', async () => {
  let R = rig(); R.reply = { error: new ProviderError('server', 'x', '太忙') }; await R.open(); assert.equal(R.errors.length, 1); await go(60e3); assert.equal(R.calls.length, 1, '他没动笔就不自己试'); R.reply = { calls: [gap(R)] }; await R.write(2, { y: 620 }); await until(() => R.K.open, 20e3); assert.equal(R.calls.length, 2); clean();
  R = rig(); R.reply = { error: new ProviderError('server', 'x', '太忙') }; await R.open(); for (let i = 0; i < 8; i++) { await R.write(2, { y: 620 }); await go(20e3); } assert.equal(R.calls.length, 2); assert.equal(R.errors.length, 2); clean();
  R = rig(); R.reply = { error: new ProviderError('quota', 'x', '用完了') }; await R.open(); for (let i = 0; i < 4; i++) { await R.write(2, { y: 620 }); await go(20e3); } assert.equal(R.calls.length, 1, '用完了的不补看');
});
test('旁边一直有人聊天：不出声、不写字；看图越隔越久。他说口令、冲着导师说的话照样马上办', async () => {
  const R = rig(); R.reply = { text: '旁人' }; await R.open({ hear: true }); const n = R.calls.length, m = R.out.length, hear = t => { R.ears.onPartial(t); R.ears.onFinal(t); };
  for (let i = 0; i < 100; i++) { hear('今天晚上吃什么呀' + i); await go(6000); } const c = R.calls.length - n; assert(c >= 8 && c <= 45, `十分钟看了 ${c} 次`); assert.deepEqual(R.out.slice(m).filter(o => /^(a|tts|q|aside)$/.test(o.ch) && o.text), []);
  await go(60e3); R.reply = { calls: [gap(R)] }; const k = R.calls.length; hear('问我一个'); await until(() => R.K.open, 4000); assert.equal(R.calls.length, k + 1); R.ai.act.skip(R.K.open); await go(8000);
  R.reply = { text: '就是背题。' }; await go(50e3); hear('过拟合是什么'); await until(() => /背题/.test(R.scr.a), 5000); const t0 = now(); hear('那欠拟合呢'); await until(() => R.calls.at(-1).at > t0, 5000);
  R.reply = { text: '旁人' }; for (let i = 0; i < 10; i++) { hear('快递到楼下了' + i); await go(6000); } R.reply = { text: '我在，听得到。' }; for (const t of ['你好，能听到我说话吗', '导师，我不懂', '怎么没有声音啊', '我想学牛顿第一定律']) { const at = now(); hear(t); await until(() => R.calls.at(-1).at > at, 4000, t); await go(3000); }
});
test('自己的 key：旁边有人聊天也照旧每句都接', async () => { const R = rig(); R.h.auto = true; R.reply = { text: '旁人' }; await R.open({ hear: true }); const n = R.kinds('reply').length; for (let i = 0; i < 10; i++) { R.ears.onPartial('今天吃什么'); R.ears.onFinal('今天吃什么' + i); await go(6000); } assert.equal(R.kinds('reply').length - n, 10); });
test('有的地方这次没看：不说整张图都看过了', async () => { const R = rig(); R.reply = { text: '无' }; const brain = R.brain; R.h.makeBrain = async () => ({ ...brain, shots: 1 }); for (let i = 0; i < 6; i++) R.put('深处' + i, 590 + i, 410 + i, 1 / 4096); await R.open(); const m = R.calls[0].messages[0].parts.at(-1).text; assert.match(m, /视图这次没有附图/); assert.match(R.scr.a, /先看了眼前这一块/); });
test('旁人一直在聊：他照提示说「问我一个」，马上就问；圈住一块照样念出来，写了照样读', async () => {
  const hear = (R, t) => { R.ears.onPartial(t); R.ears.onFinal(t); };
  for (const n of [1, 2, 3, 4]) { const R = rig(); R.reply = { text: '旁人' }; await R.open({ hear: true }); for (let i = 0; i < n; i++) { hear(R, '今天晚上吃什么呀' + i); await go(6000); } R.reply = { calls: [gap(R)] }; hear(R, '问我一个'); const t = await until(() => R.K.open, 4000, `说过 ${n} 句闲话`); assert(t < 3000); clean(); }
  const R = rig(); R.reply = { text: '旁人' }; await R.open({ hear: true }); for (let i = 0; i < 4; i++) { hear(R, '今天晚上吃什么呀' + i); await go(6000); } await go(1500); const s = R.spoken.length; R.ai.act.run(gap(R)); R.ai.act.ask(R.K.held.at(-1), { asked: true }); await go(500); assert(R.spoken.length > s, '问题要念出来'); R.reply = judge('partial', { say: '你写到了例子。' }); await R.write(3); await until(() => reads(R) >= 1, 12e3, '写了答案就读');
});
test('有一问开着，旁边一直有人聊天：次数压得住；他真的答了，二十秒内有回音', async () => {
  const R = await asked(1, { hear: true }), hear = t => { R.ears.onPartial(t); R.ears.onFinal(t); }, n = R.calls.length; R.reply = { text: '旁人' }; for (let i = 0; i < 100; i++) { hear('今天晚上吃什么呀' + i); await go(6000); } const c = R.calls.length - n; assert(c <= 55, `十分钟看了 ${c} 次`); assert.equal(R.K.open, R.g);
  R.reply = judge('got', { say: '说对了。' }); hear('用标注数据算出误差再反向调整参数'); assert(await until(() => R.g.state !== 'open', 25e3) <= 21e3);
});
test('放下以后旁人聊一句：不会蹦出下一题；他自己要，才接着问', async () => {
  const R = await asked(1, { hear: true }); R.ai.act.run(gap(R, NEW)); await go(100); R.ears.onFinal('放下'); await until(() => !R.K.open, 5000); await go(3000); const q = R.out.length; R.reply = { text: '旁人' }; R.ears.onFinal('今天晚上吃什么呀'); await go(20e3); assert.equal(R.K.open, null, '蹦出了下一题'); assert(!R.out.slice(q).some(o => o.ch === 'q' && o.text)); R.ears.onFinal('问我一个'); await until(() => R.K.open, 20e3);
});
test('图是空的时候打开、他自己先要看过一次：答完接着画，不再自动补看', async () => {
  const R = rig({ words: [] }); R.reply = o => (o.kind === 'guide' ? { calls: [gap(R)] } : {}); await R.start({ look: false }); R.ai.owe = true; for (const [w, x, y] of [['监督学习', 330, 300], ['神经网络', 660, 300], ['过拟合', 660, 500]]) R.put(w, x, y); await go(2000); await run(R.ai.ask('问我一个')); await until(() => R.K.open, 5000); assert.equal(R.calls.length, 1); R.ai.act.skip(R.K.open); await go(1000); R.put('新画的', 330, 500); await go(60e3); assert.equal(R.calls.length, 1);
});
test('有一问开着、旁人聊过：他说完答案又说「等一下」「我想想」，或边说边写，答案照样送到', async () => {
  for (const more of ['等一下', '我想想', '']) for (const w of [1500, 5000, 9000]) { const R = await asked(1, { hear: true, ms: 3000 }), hear = t => { R.ears.onPartial(t); R.ears.onFinal(t); }; R.reply = { text: '旁人' }; hear('今天晚上吃什么呀'); await go(4000 + w); const n = R.calls.length; hear('用标注数据算出误差再反向调整参数'); await go(3000); if (more) hear(more); else await R.write(3); await until(() => R.calls.slice(n).some(c => /反向调整参数/.test(c.task + JSON.stringify(c))), 25e3, `${more || '写字'} ${w}`); clean(); }
  const R = await asked(1, { hear: true }), hear = t => { R.ears.onPartial(t); R.ears.onFinal(t); }; R.reply = { text: '旁人' }; for (let i = 0; i < 4; i++) { hear('今天晚上吃什么呀' + i); await go(6000); } hear('放下'); await until(() => !R.K.open, 5000); await go(9000); R.reply = { calls: [gap(R, NEW)] }; hear('问我一个'); await until(() => R.K.open, 20e3); await go(1000); R.reply = judge('got', { say: '说对了。' }); hear('新题上表现变差'); assert(await until(() => !R.K.open, 25e3) <= 12e3, '新的一问从头算，不接着慢');
});
