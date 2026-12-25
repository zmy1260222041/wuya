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
  const K = await start('有图'); K.ms = 1000; K.reply = { text: '先看你写的例子。' }; K.hear('我想学牛顿第一定律'); await go(1200); K.ears.onPartial(''); await go(500); K.reply = { text: '旁人' }; K.ears.onFinal('晚上吃什么呀', false, { ago: 600 }); await go(6000); assert.ok(K.spoken.includes('先看你写的例子。'), '回答还没念，旁人插了一句：照样要念，' + K.spoken);
});
test('不该出声的时候照样安静：“嗯”“呃”、空的听写；关掉以后', async () => {
  for (const kind in BOARD) { const R = await start(kind), n = R.out.length, c = R.calls.length; R.reply = { text: '不该问到这里' }; for (const t of [...HUM, '', '']) { R.hear(t); await go(4000); } assert.equal(R.calls.length, c, '不为“嗯”去问模型'); assert.deepEqual(loud(R, n), []); clean(); }
  for (const kind of ['有图', '有图有问题']) { const R = await start(kind); R.reply = { text: '在，你说。' }; R.hear('导师你在吗'); R.off(); const n = R.out.length, c = R.calls.length; await go(60e3); assert.deepEqual([R.out.length, R.calls.length], [n, c], '关掉就是关掉'); clean(); }
});
/** 肯定是在跟旁边的人说话 / 招呼导师的各种说法 */
const PRIVATE = ['今天晚上吃什么呀', '快递到楼下了你去拿一下', '喂，妈，我晚点回去', '你好你好，请进，坐吧', '他们俩昨天又吵架了', '你看外面下雨了，衣服收了没', '我这个月工资还没发', '导师说明天下午开组会', '我不懂他为什么生气', '妈，你听得到我说话吗'], HELLO = ['喂喂喂', '喂', '你好', '您好！', '哈喽哈喽', '喂，在吗', '有人吗', 'hello', '你好，能听到我说话吗', '你听得到吗', '怎么没有声音啊', '导师'];
test('跟旁边的人说的话：明明听清了，不许说没听清；不出声、不写字，也不留着再发给模型。没有问题、有问题开着、自己的 key，都一样', async () => {
  for (const kind in BOARD) for (const auto of [false, true]) for (const t of PRIVATE) { const R = await start(kind); R.h.auto = auto; const n = R.out.length, q = R.scr.q, turns = R.turns.length; for (const text of ['旁', '旁。他在跟家里人说话。', '旁人', '（旁人）', '这句像在跟旁边的人说。我只能陪你看这张图。']) { R.reply = { text }; R.hear(t); await go(9000); } assert.deepEqual(answered(R, n).map(o => o.text), [], `${kind}“${t}”`); assert.equal(R.scr.u, '', '他的私事不挂在屏幕上'); assert.equal(R.scr.q, q, '正问着的那一句还在'); assert.ok(R.turns.slice(turns).every(x => x[0] === 'aside')); R.reply = { text: '在，你说。' }; const c = R.calls.length; await go(31e3); R.hear('导师，我想学牛顿第一定律'); await go(3000); const sent = R.calls.slice(c).map(x => JSON.stringify(x.messages)).join(); assert.ok(sent && !sent.includes(t), `“${t}”又发了一遍`); assert.ok(loud(R, n).length); clean(); }
});
test('打招呼、试麦克风：模型看走了眼，说成是旁人、只回“无”、什么都没回，也一定应一声，说的是听得到', async () => {
  for (const kind in BOARD) for (const t of HELLO) for (const text of ['旁人', '无', '無', '']) { const R = await start(kind), n = R.out.length; R.reply = { text }; R.hear(t); await go(4000); const L = loud(R, n).map(o => o.text).join(''); assert.match(L, /听得到/, `${kind}“${t}”模型回“${text}”：${L}`); assert.doesNotMatch(L, /无|無|旁人/); clean(); }
});
test('旁人刚说完，他紧接着喊“喂喂喂”“听得到吗”“我不懂”：两句连在一起送去，模型说是旁人，他那一声也要应，而且马上应', async () => {
  for (const kind of ['空的', '有图有问题']) for (const gapMs of [200, 2200]) for (const t of ['喂喂喂', '你好', '听得到吗', '我不懂']) { const R = await start(kind), n = R.out.length; R.ms = 2500; R.reply = { text: '旁人' }; R.hear('今天晚上吃什么呀'); await go(gapMs); R.hear(t); await go(6500); const L = loud(R, n).map(o => o.text).join(''); assert.ok(L, `${kind}／隔 ${gapMs}／“${t}”`); if (t !== '我不懂') assert.match(L, /听得到/); clean(); }
  const P = await start('有图'), n = P.out.length; P.ms = 900; P.reply = { text: '旁人' }; P.hear('喂'); await go(200); P.hear('妈，我晚点回去'); await go(9000); assert.deepEqual(answered(P, n), [], '那声“喂”招呼的是妈妈'); clean();
  const Q = await start('有图'); Q.reply = { text: '旁人' }; for (let i = 0; i < 5; i++) { Q.hear('快递到楼下了' + i); await go(31e3); } Q.hear('再买点水果'); await go(1000); Q.hear('去厨房拿个碗'); await go(2500); const m = Q.out.length; Q.reply = { text: '我在，听得到。' }; Q.hear('喂喂喂'); await go(3000); assert.ok(loud(Q, m).length, '旁人聊久了，他一喊还是马上应');
});
test('模型慢，旁人一连说了两句：两句都不留在对话里；他自己后说的那句，字不从屏幕上抹掉', async () => {
  const R = await start('有图'); R.ms = 9000; R.reply = { text: '旁人' }; R.hear('今天晚上吃什么呀'); await go(6500); R.hear('我妈住院的钱还没交'); await go(30e3); const c = R.calls.length; R.ms = 500; R.reply = { text: '在，你说。' }; R.hear('导师，你好'); await go(4000); assert.doesNotMatch(JSON.stringify(R.calls.slice(c).map(x => x.messages)), /住院|今天晚上吃什么/); assert.ok(R.calls.length > c); clean();
  const Q = await start('有图'); Q.ms = 9000; Q.reply = o => ({ text: /牛顿/.test(o.task) ? '好，说说看。' : '旁人' }); Q.hear('今天晚上吃什么呀'); await go(6500); Q.hear('我想学牛顿第一定律'); await go(5000); assert.match(Q.scr.u, /牛顿/); await go(14e3); assert.ok(Q.spoken.includes('好，说说看。'));
});
test('正问着“要展示还是先放下”，旁人插一句：那句问话摆回去，他接着说“要”“不用”照样算数', async () => {
  for (const [t, ok] of [['要', R => R.K.gaps[0].rung >= 3], ['不用', R => R.K.gaps[0].state === 'parked']]) { const R = await start('有图有问题'); await until(() => /直接展示/.test(R.scr.a), 60e3); await go(2500); R.reply = { text: '旁人' }; R.hear('快递到楼下了你去拿一下'); await go(4000); assert.match(R.scr.a, /直接展示/); const c = R.calls.length; R.hear(t); await go(4000); assert.ok(ok(R), t); assert.equal(R.calls.length, c, '不用再问模型'); clean(); }
});
test('模型先写判断再说话：“答：”不念、不显示；写了“旁”，后面的话和工具一概不要，正问着的那一问不会因为“我晚点回去”就放下', async () => {
  for (const kind in BOARD) for (const [text, want] of [['答：我在，听得到。你想到哪了？', '我在，听得到。你想到哪了？'], ['答:先看你写的例子。', '先看你写的例子。'], ['【答】先看你写的例子。', '先看你写的例子。'], ['答：\n先看你写的例子。', '先看你写的例子。'], ['答案写在图上哪一处？', '答案写在图上哪一处？']]) { const R = await start(kind), n = R.out.length; R.reply = { text }; R.hear('我不懂这个问题'); await go(6000); assert.equal(loud(R, n).map(o => o.text).join(''), want, kind + text); assert.equal(R.scr.a.replace(/\s/g, ''), want); clean(); }
  for (const v of ['skip', 'show', 'off', 'got']) for (const text of ['旁', '旁。', '旁 跟家里人说的']) { const R = await start('有图有问题'), n = R.out.length, g = R.K.open, rung = g.rung; R.reply = { text, calls: [call('judge', { verdict: v, say: '好，先放着。', next: '那下一步呢？' })] }; R.hear('我晚点回去'); await go(6000); assert.deepEqual(answered(R, n).map(o => o.text), [], v + text); assert.equal(R.K.open, g); assert.equal(g.rung, rung); clean(); }
  const Q = await start('有图有问题'); Q.reply = { text: '答：', calls: [call('judge', { verdict: 'partial', say: '你说到了拆开。', next: '拆完以后先动哪一块？' })] }; const m = Q.out.length; Q.hear('就是把事情拆开'); await go(6000); assert.match(loud(Q, m).map(o => o.text).join(''), /你说到了拆开/); assert.doesNotMatch(answered(Q, m).map(o => o.text).join(''), /答/);
});
test('“喂喂喂”听写成“呜呜呜呜。”：当“喂喂喂”送去问；“为什么”照旧', async () => { for (const [t, want] of [['呜呜呜呜。', '喂喂喂'], ['为为为', '喂喂喂'], ['为什么', '为什么']]) { const R = await start('有图有问题'); R.reply = { text: '答：我在，听得到。' }; R.hear(t); await go(4000); assert.match(R.calls.at(-1).task, new RegExp(`用户说：“${want}”`)); clean(); } });
test('旁人那句还压着，他接着说的一句没听写成：旁人的不接，但要请他再说一次，不能两句都没下文', async () => { for (const kind of ['空的', '有图有问题']) { const R = await start(kind), n = R.out.length; R.ms = 900; R.reply = { text: '旁' }; R.hear('今天晚上吃什么呀', { ago: 600 }, true); await go(900); R.ears.onMiss(new ProviderError('server', 'x', '听写太慢')); await go(5000); assert.match(loud(R, n).map(o => o.text).join(''), /没听清/, kind); clean(); } });
test('打字问的都算跟它说：不叫模型去分辨是不是旁人；模型真写了“旁人”，也不显示、不念', async () => { for (const kind in BOARD) { const R = await start(kind), n = R.out.length; R.reply = { text: '旁人' }; R.ai.ask('今天晚上吃什么呀'); await go(4000); assert.doesNotMatch(R.calls.at(-1).task, /旁人|麦克风/); const L = answered(R, n).map(o => o.text).join(''); assert.ok(L); assert.doesNotMatch(L, /旁人/); clean(); } });
test('旁人聊得再久，也不出声；次数压得住，他一叫马上应', async () => {
  for (const kind of ['有图', '有图有问题']) { const R = await start(kind); R.reply = { text: '旁人' }; const n = R.out.length, c = R.calls.length; for (let i = 0; i < 60; i++) { R.hear(PRIVATE[i % 10]); await go(6000); } assert.deepEqual(answered(R, n), []); assert.ok(R.calls.length - c <= 40, `六分钟问了 ${R.calls.length - c} 次`); for (const t of HELLO) { const m = R.out.length; R.reply = { text: '我在，听得到。' }; R.hear(t); await go(4000); assert.ok(loud(R, m).length, t); await go(9000); } clean(); }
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
