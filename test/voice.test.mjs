// 对着导师说话的底线。来自真的毛病：说了不回、隔 45 秒才回、话说到一半被丢掉、写了字却不念。
// 每条写的是“什么时候都不许发生的事”，情形由程序随机搭：图上有什么、模型怎么回、之前聊过什么、话和话隔多久。种子固定，出错时会打印是哪一组
import test, { afterEach } from 'node:test'; import assert from 'node:assert/strict';
import { call, clean, gap, go, judge, now, rig, until } from './fake-dom.mjs'; import { ProviderError } from '../src/ai/errors.js';
afterEach(clean);
const rng = a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const TO_ME = ['你好，能听到我说话吗', '我想学牛顿第一定律', '我不懂', '为什么', '帮我看看这张图', '我觉得就是把事情拆开', '怎么没有声音啊', '第一性原理是什么意思', '那我接下来该写什么', '它们之间是先后关系', '导师你在吗', '拆开以后再重新拼起来'], CHAT = ['今天晚上吃什么呀', '快递到楼下了', '你把遥控器递给我一下'], HUM = ['嗯', '呃', '嗯嗯', '啊'];
/** 模型可能怎么回。全是真的见过的 */
const REPLY = { 一两句话: () => ({ text: '可以先从你最熟的那一块说起。你想先讲哪一处？' }), 只回无: () => ({ text: '无' }), 什么都没有: () => ({ text: '' }), 只圈了一下: R => ({ text: '', calls: [call('point', { nodes: [R.id(Object.keys(R.words)[0])] })] }), 只记了一笔: R => ({ text: '', calls: [gap(R, { on: ['过拟合'], answer: '新题上表现变差', keys: ['新题'] })] }), 叫错工具: () => ({ text: '', calls: [call('tell')] }), 出错: () => ({ error: new ProviderError('server', 'x', '服务器出了点问题') }), 还在想: () => judge('working', { say: '嗯，你说到了拆开。' }), 还在想没话: () => judge('working'), 在画别的: () => judge('other'), 说对一半: () => judge('partial', { say: '你说到了拆开。', next: '拆完以后先动哪一块？' }), 卡住了: () => judge('stuck'), 跑题: () => judge('off'), 没要却给看: () => judge('show', { say: '先看看你写的那个例子。' }) };
const BOARD = { 空的: { words: [] }, 有图: {}, 有图有问题: { ask: true } }, NEEDS = /只圈|只记/, ASKED = /想|画别的|一半|卡住|跑题|给看/;
const start = async (kind, o = {}) => { const { ask, ...x } = BOARD[kind], R = rig({ ends: true, ...x, ...o }); R.reply = ask ? { calls: [gap(R)] } : {}; await R.open({ hear: true }); if (ask) assert.ok(R.K.open); await go(1500); R.spoken.length = 0; R.hear = (t, at = { ago: 600 }, more = false) => { R.ears.onPartial(''); R.ears.onFinal(t, more, at); }; return R; };
/** 他看得到或听得到的动静，从第 n 条起 */
const answered = (R, n) => R.out.slice(n).filter(o => /^(tts|a|q|err|aside)$/.test(o.ch) && o.text), loud = (R, n) => R.out.slice(n).filter(o => o.ch === 'tts');
const fits = (kind, how) => !(kind === '空的' && NEEDS.test(how)) && (kind === '有图有问题' || !ASKED.test(how));

test('底线：对导师说的每一句，不管图上有什么、模型怎么回，三秒内一定出声（浏览器自带的听写断句慢，给四秒）；出错的至少写出来', async () => {
  for (const ends of [true, false]) for (const kind in BOARD) for (const how in REPLY) { if (!fits(kind, how)) continue; for (const t of TO_ME) { const R = await start(kind, { ends }), n = R.out.length, id = `${kind}／模型${how}／“${t}”`; R.reply = REPLY[how](R); R.hear(t); await go(ends ? 3000 : 4000); const L = how === '出错' ? answered(R, n) : loud(R, n); assert.ok(L.length, id + '：没有回应'); assert.equal(R.turns.length <= 1, true, id); clean(); } }
});
test('底线：之前聊过什么都不许拖慢下一句：旁人聊了 0–6 句、模型空手回来过、刚说过一句，冲着导师说的都在三秒内有回应', async () => {
  const r = rng(7), of = L => L[Math.floor(r() * L.length)];
  for (let i = 0; i < 80; i++) { const kind = of(Object.keys(BOARD)), R = await start(kind), past = []; for (let k = Math.floor(r() * 6); k > 0; k--) { const how = of(Object.keys(REPLY).filter(h => fits(kind, h) && h !== '出错')), t = of([...CHAT, ...CHAT, ...TO_ME, ...HUM]), gapMs = of([1500, 4000, 7000, 20e3]); past.push([t, how, gapMs]); R.reply = REPLY[how](R); R.hear(t); await go(gapMs); }
    await go(2500); const n = R.out.length, t = of(TO_ME.filter(x => /你|我|为什么/.test(x) && !/觉得|写什么/.test(x))); R.reply = { text: '好，我们来看。你先说说看？' }; R.hear(t); await go(3000); assert.ok(answered(R, n).length, `第 ${i} 组｜${kind}｜之前 ${JSON.stringify(past)}｜这句“${t}”三秒没回应`); clean(); }
});
test('底线：说出来的话一句都不丢：挤在一起说、模型还在想、导师正念着，每句都进过一次给模型的请求', async () => {
  const r = rng(11), of = L => L[Math.floor(r() * L.length)];
  for (let i = 0; i < 60; i++) { const kind = of(Object.keys(BOARD)), R = await start(kind, { mouthMs: of([0, 900, 3000]) }), said = []; R.ms = of([5, 800, 2500]); R.reply = { text: '嗯，接着说。然后呢？' };
    for (let k = 0; k < 2 + Math.floor(r() * 3); k++) { const t = `我说的第${'一二三四五'[k]}件事是${of(['拆开', '重拼', '花钱', '做法'])}`; said.push(t); R.hear(t, { ago: of([600, 2000, 5000]) }, false); await go(of([50, 700, 2000, 5000])); } await go(25e3);
    const sent = R.calls.map(c => c.task).join('\n'); for (const t of said) assert.ok(sent.includes(t), `第 ${i} 组｜${kind}｜“${t}”没有送到模型：${JSON.stringify(said)}`); assert.equal(R.turns.filter(x => x[0] === 'none').length, 0); clean(); }
});
test('底线：写在屏幕上的回答一定也念：答案回来时他正出着声，就等他停下再念；他说了新的一句，旧的不再念', async () => {
  const R = await start('有图'); R.ms = 1000; R.reply = { text: '先看你写的例子。' }; R.hear('我想学牛顿第一定律'); await go(1200); R.ears.onPartial(''); await go(3000); assert.equal(R.spoken.length, 0, '他还在说，不抢话'); R.ears.onFinal('', false, { ago: 600 }); await go(600); assert.deepEqual(R.spoken, ['先看你写的例子。']); clean();
  const Q = await start('有图'); Q.ms = 1000; Q.reply = { text: '先看你写的例子。' }; Q.hear('我想学牛顿第一定律'); await go(1200); Q.ears.onPartial(''); await go(500); Q.reply = { text: '好，换一个。' }; Q.ears.onFinal('算了，换一个讲', false, { ago: 600 }); await go(6000); assert.ok(!Q.spoken.includes('先看你写的例子。'), '旧的不念了'); assert.ok(Q.spoken.length); clean();
  const N = await start('有图'); N.ms = 500; N.reply = { text: '先看你写的例子。' }; N.hear('我想学牛顿第一定律'); await go(700); N.ears.onPartial(''); await go(17000); assert.deepEqual(N.spoken, ['先看你写的例子。'], '旁边一直有响声，最多等几秒，也要念'); clean();
  const K = await start('有图'); K.ms = 1000; K.reply = { text: '先看你写的例子。' }; K.hear('我想学牛顿第一定律'); await go(1200); K.ears.onPartial(''); await go(500); K.reply = { text: '无' }; K.ears.onFinal('晚上吃什么呀', false, { ago: 600 }); await go(6000); assert.ok(K.spoken.includes('先看你写的例子。'), '回答还没念，旁人插了一句：照样要念，' + K.spoken);
});
test('不该出声的时候照样安静：“嗯”“呃”、空的听写；旁人聊天最多应三次；关掉以后', async () => {
  for (const kind in BOARD) { const R = await start(kind), n = R.out.length, c = R.calls.length; R.reply = { text: '不该问到这里' }; for (const t of [...HUM, '', '']) { R.hear(t); await go(4000); } assert.equal(R.calls.length, c, '不为“嗯”去问模型'); assert.deepEqual(loud(R, n), []); clean(); }
  for (const kind of ['有图', '有图有问题']) { const R = await start(kind); R.reply = { text: '无' }; let n = R.out.length; for (let i = 0; i < 20; i++) { R.hear(['今天晚上吃什么呀', '快递到楼下了'][i % 2] + i); await go(7000); } assert.equal(loud(R, n).length, 3, '旁人聊天：最多出三次声，' + loud(R, n).map(o => o.text)); assert.ok(R.asides >= 1, '之后屏幕上要有交代'); R.off(); n = R.out.length; const c = R.calls.length; await go(60e3); assert.deepEqual([R.out.length, R.calls.length], [n, c], '关掉就是关掉'); clean(); }
});
test('再怎么连着说，一分钟也不超过 8 次请求：中转每分钟只给 12 次', async () => {
  for (const kind of ['有图', '有图有问题']) for (const every of [1200, 2500, 6000]) { const R = await start(kind); R.reply = kind === '有图' ? { text: '接着说。' } : judge('working', { say: '接着说。' }); for (let i = 0; i < 150e3 / every; i++) { R.hear('我接着说第' + i + '点'); await go(every); } const at = R.kinds('reply').map(c => c.at), most = Math.max(...at.map(a => at.filter(b => b >= a && b < a + 60e3).length)); assert.ok(most <= 8, `${kind} 每 ${every} 毫秒一句：一分钟 ${most} 次`); assert.ok(at.length >= 12, `也不能因此不答：${at.length}`); clean(); }
});
test('一句没听成：耳朵还开着，请他再说一遍；连着三句都不成才说听不了；额度没了马上说', async () => {
  const E = () => new ProviderError('mic', 'x', '没听成'); let R = await start('有图'); for (let i = 0; i < 2; i++) { const n = R.out.length; R.ears.onPartial(''); R.ears.onMiss(E()); await go(1500); assert.match(loud(R, n)[0]?.text || '', /没听清/); assert.ok(R.ai.earsOn); } R.reply = { text: '好。' }; R.hear('我想学牛顿第一定律'); await go(3000); assert.ok(R.ai.earsOn); for (let i = 0; i < 2; i++) { R.ears.onMiss(E()); await go(1500); } assert.ok(R.ai.earsOn, '中间听成过，重新数'); R.ears.onMiss(E()); await go(100); assert.ok(!R.ai.earsOn); assert.deepEqual(R.errors.map(e => e.code), ['mic']); clean();
  for (const e of [new ProviderError('quota', 'x', '用完了'), Object.assign(E(), { offline: true })]) { R = await start('有图'); R.ears.onMiss(e); await go(100); assert.ok(!R.ai.earsOn, e.code); assert.equal(R.errors.length, 1); clean(); }
});
test('等多久再答，从他说完那一刻算：听写花掉的时间不重复等', async () => { for (const [ago, max] of [[0, 1000], [600, 400], [1200, 100], [6000, 100]]) { const R = await start('有图'); R.reply = { text: '好。' }; const n = R.kinds('reply').length, t0 = now(); R.hear('我想学牛顿第一定律', { ago }); await until(() => R.kinds('reply').length > n, 5000); assert.ok(now() - t0 <= max + 20, `说完 ${ago} 毫秒才变成字，又等了 ${now() - t0}`); assert.ok(ago + now() - t0 >= 880, '说完总要留一口气的工夫，免得抢话'); clean(); } });
test('打开空画板就说一句：马上知道在听、有没有声音。浏览器自带的听写不说，耳朵没开也不说', async () => { for (const [ends, hear, n] of [[true, true, 1], [false, true, 0], [true, false, 0]]) { const R = rig({ words: [], ends }); R.reply = {}; await R.start({ hear, look: false }); R.ai.hello(); await go(500); assert.equal(R.spoken.length, n); if (n) assert.match(R.spoken[0], /我在听/); clean(); } });
test('念不出声：屏幕上说，日志记下；用自己额度的，模型每次回“无”都出声', async () => { const R = await start('空的'); R.ai.h.auto = true; R.reply = { text: '无' }; for (let i = 0; i < 6; i++) { const n = R.out.length; R.hear('安义啊问题' + i); await go(4000); assert.ok(loud(R, n).length, '第 ' + i + ' 次'); } });
