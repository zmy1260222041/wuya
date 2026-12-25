// 两个人真的你一句我一句：真的断句、说话要时间、念也要时间。守两条：他说的字一个不丢，导师的回答念得完。
// 每条都来自审查时复现过的毛病，用随机的句子、停顿和快慢去试，不只试当时那一个例子
import test, { afterEach } from 'node:test'; import assert from 'node:assert/strict';
import { call, clean, gap, go, judge, now, rig } from './fake-dom.mjs'; import { sim } from './sim.mjs'; import { ProviderError } from '../src/ai/errors.js'; import { hush } from '../src/ai/audio.js';
let S = []; const open = async o => { const R = await sim(o); S.push(R); return R; }; afterEach(() => { for (const R of S.splice(0)) R.end(); hush(false); clean(); });
const rng = a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const LONG = ['首先监督学习要有很多带标签的数据', '然后把数据一批一批地送进神经网络里面', '网络会先给出一个猜测的结果', '再拿这个结果去和标签比一比差了多少', '差得越多就说明现在的权重越不合适', '所以要把权重往减小差距的方向调一点', '这样一遍一遍重复差距就越来越小了'], ASIDE = ['今天晚上吃什么呀', '快递到楼下了你去拿一下', '你把遥控器递过来', '外面好像下雨了'];
const ANSWER = '惯性就是保持原来的样子。你坐车急刹车时，身体会怎么样？', PARTS = ['惯性就是保持原来的样子。', '你坐车急刹车时，身体会怎么样？'], said = o => o.task.match(/用户说：“([^”]*)”/)?.[1] || '', smart = o => (ASIDE.some(a => said(o).includes(a.slice(0, 4))) ? { text: '无' } : { text: ANSWER });

test('他一口气讲半分钟，句子之间停一下：导师不抢话，字一个不丢；讲完以后回应一次', async () => {
  const r = rng(11); for (let i = 0; i < 6; i++) { const ask = i % 2, R = await open({ stt: 500 + r() * 1500 }), pause = 620 + r() * 200, L = LONG.slice(0, 5 + i % 3); if (ask) { R.reply = { calls: [gap(R)] }; R.ai.guide(); await go(14e3); R.spoken.length = 0; } R.ms = 1000 + r() * 1500; R.reply = () => (ask ? judge('working', { say: '你说到了标注数据，后面呢？' }) : { text: '你讲到了标签。为什么要有标签？' });
    const t0 = R.spoken.length, c0 = R.calls.length; await R.talk(L, pause); assert.ok(R.calls.length - c0 <= Math.ceil(L.length / 2), `第 ${i} 组：说了 ${L.length} 句，中途问了 ${R.calls.length - c0} 次：半截话不该句句拿去问，一次就是一次额度`); assert.equal(R.spoken.length, t0, `第 ${i} 组：他还没讲完就出声了：${R.spoken}`); await go(16e3); assert.equal(R.heard.join(''), L.join(''), `第 ${i} 组：有字没听到`); assert.ok(R.spoken.length > t0, `第 ${i} 组：讲完了没有回应`); assert.deepEqual(R.cuts, [], `第 ${i} 组`); clean(); }
});
test('他问完，旁边的人说起话来（一句、两句、一长句，长短快慢随机）：给他的回答照样从头念到尾，用自己额度的也一样', async () => {
  const r = rng(5); for (let i = 0; i < 12; i++) { const R = await open({ auto: i % 3 === 2, stt: 600 + r() * 1200 }); R.ms = 800 + r() * 2800; R.reply = smart; await R.talk(['我想学牛顿第一定律'], 1200 + r() * 3500); const L = i % 4 === 3 ? [ASIDE.join('')] : ASIDE.slice(i % 3, i % 3 + 1 + i % 2); await R.talk(L, 900 + r() * 900, '旁人'); await go(26e3); const at = R.spoken.indexOf(PARTS[0]); assert.ok(at >= 0, `第 ${i} 组：回答没念：${R.spoken}`); assert.ok(R.spoken.includes(PARTS[1], at), `第 ${i} 组：只念了一半：${R.spoken}`); assert.ok(!R.cuts.includes(PARTS[0]) && !R.cuts.includes(PARTS[1]), `第 ${i} 组：念到一半断了：${R.cuts}`); clean(); }
});
test('旁边一直有响声、没有话：导师不会一直憋着，最多等几秒', async () => { const R = await open(); R.ms = 900; R.reply = { text: ANSWER }; await R.talk(['我想学牛顿第一定律'], 300); const t0 = now(); const n = R.segs.length; for (let i = 0; i < 8; i++) { const s = R.say('　', '电扇', 1500); s.L = ['']; await go(2200); } assert.ok(R.segs.length > n && R.spoken.includes(PARTS[0]), '一直没念：' + R.spoken); assert.ok(R.spokeAt - t0 < 16e3); });
test('前一句没听成，他正说着下一句：不插嘴，这一句完整听到就答它；后面那段没有话，等停下来再请他重说', async () => {
  for (const lag of [700, 1500, 2300]) { const R = await open({ stt: lag }); let k = 0; R.fails = () => (k++ ? null : new ProviderError('server', 'x', '听写太慢')); R.ms = 1200; R.reply = { text: '好，说说看。' }; await R.talk(['我想学牛顿第一定律', '就是那个讲惯性的定律我一直没弄明白它'], 800); await go(12e3); assert.deepEqual(R.heard, ['就是那个讲惯性的定律我一直没弄明白它']); assert.deepEqual(R.spoken.join(''), '好，说说看。'); clean(); }
  const R = await open({ stt: 1500 }); let k = 0; R.fails = () => (k++ ? null : new ProviderError('server', 'x', '听写太慢')); await R.talk(['我想学牛顿第一定律'], 800); const s = R.say('　', '椅子响', 1600); s.L = ['']; await go(9e3); assert.match(R.spoken.join(), /没听清/); assert.ok(R.spokeAt > s.end, '响声还没停就开口了');
});
test('先咳一声，再说一整句：回答等他说完才念，这一句完整听到', async () => { const R = await open(); R.ms = 3500; R.reply = { text: ANSWER }; await R.talk(['我想学牛顿第一定律'], 1500); const c = R.say('　', '咳', 420); c.L = ['']; await go(1900); const s = R.say('还有第二定律和第三定律它们有什么关系'); await go(s.end - s.at + 14e3); assert.ok(R.heard.includes(s.text), R.heard.join('｜')); });

/* 下面九条来自第二轮审查：把说话的人、旁边的人、响声、口令、出错随机搅在一起跑 700 组找出来的 */
const HIM = ['我想学牛顿第一定律'], OOPS = () => new ProviderError('server', 'x', '坏了'), isAside = o => ASIDE.some(a => said(o).includes(a.slice(0, 4))) && !said(o).includes('牛顿');
test('模型想得慢，旁边的人一句接一句聊个不停：他问的那句照样答，也照样念，不会每来一句就推倒重来', async () => {
  for (const auto of [true, false]) for (const ms of [3500, 5000]) { const R = await open({ auto, stt: 900 }); R.ms = ms; R.reply = o => (isAside(o) ? { text: '无' } : { text: ANSWER }); await R.talk(HIM, 900); const t0 = now(), from = R.out.length; let shown = 0, spoke = 0; for (let i = 0; i < 14; i++) { const s = R.say(ASIDE[i % 4], '旁人'); await go(s.end - s.at + 1300); shown ||= R.out.slice(from).find(o => o.ch === 'a' && o.text.includes('惯性'))?.at; spoke ||= R.spoken.includes(PARTS[0]) ? now() : 0; } assert.ok(shown && shown - t0 < 14e3, `${auto ? '自己的额度' : '免费'}，模型 ${ms} 毫秒：过了 ${((shown || Infinity) - t0) / 1000} 秒才写出来`); assert.ok(spoke && spoke - t0 < 24e3, `${auto ? '自己的额度' : '免费'}，模型 ${ms} 毫秒：过了 ${((spoke || Infinity) - t0) / 1000} 秒才念`); assert.ok(R.calls.length <= 14, `一句话问了 ${R.calls.length} 次`); S.splice(0).forEach(x => x.end()); clean(); }
});
test('他问完停了一下，又接着说一长句（六到十二秒）：导师等他说完才开口，这一长句一个字不丢', async () => {
  for (const [pause, n] of [[1300, 30], [1500, 40], [1200, 50]]) { const R = await open({ stt: 900 }), L = '上次物理课老师讲的那个一个东西不受力的时候就会一直保持原来的样子动下去的定律我没听懂你能不能再给我讲讲看'.slice(0, n); R.ms = 1200; R.reply = { text: ANSWER }; await R.talk(HIM, pause); const s = R.say(L); await go(s.end - s.at - 100); assert.deepEqual(R.spoken, [], `说到第 ${n} 个字之前就插嘴了`); await go(12e3); assert.ok(R.heard.includes(L), R.heard.join('｜')); assert.ok(R.spoken.includes(PARTS[0])); S.splice(0).forEach(x => x.end()); clean(); }
});
test('回答排着队等旁边的人说完，偏偏那一句听写坏了，或者问模型时出错：给他的回答照样先念', async () => {
  const R = await open({ stt: 900 }); let k = 0; R.fails = () => (k++ ? OOPS() : null); R.ms = 1000; R.reply = { text: ANSWER }; await R.talk(HIM, 1500); await R.talk([ASIDE.slice(0, 2).join('')], 0, '旁人'); await go(16e3); assert.deepEqual(R.spoken.slice(0, 2), PARTS); S.splice(0).forEach(x => x.end()); clean();
  const Q = await open({ stt: 900 }); Q.ms = 1000; Q.reply = o => (isAside(o) ? { error: OOPS() } : { text: ANSWER }); await Q.talk(HIM, 1500); await Q.talk([ASIDE.slice(0, 2).join('')], 0, '旁人'); await go(16e3); assert.deepEqual(Q.spoken.slice(0, 2), PARTS);
});
test('模型那头出错：念出来，不只是写在屏幕上；叫停过的、已经关掉的不念', async () => {
  const R = await open(); R.ms = 900; R.reply = { error: OOPS() }; await R.talk(HIM, 0); await go(5e3); assert.deepEqual(R.spoken, ['刚才没连上，再说一次好吗？']); assert.ok(R.out.some(o => o.ch === 'err')); R.reply = { text: ANSWER }; await R.talk(HIM, 0); await go(9e3); assert.equal(R.spoken[1], PARTS[0]); S.splice(0).forEach(x => x.end()); clean();
  const P = await open(); P.ms = 900; P.reply = { error: OOPS() }; await P.talk(['再问我一个'], 0); await go(5e3); assert.deepEqual(P.spoken, ['刚才没连上，再说一次好吗？'], '口令要问模型、没问成，也要出声'); S.splice(0).forEach(x => x.end()); clean();
  const Q = await open(); Q.ms = 4000; Q.reply = { error: OOPS() }; await Q.talk(HIM, 2500); Q.off(); await go(9e3); assert.deepEqual(Q.spoken, []);
});
test('回答正排着队等旁边安静，程序不许自己抢着问新问题，把回答顶掉', async () => {
  for (let ms = 1000; ms < 2400; ms += 70) { const R = await open({ stt: 900 }), K = R.ai.tutor; R.ms = 900; R.reply = {}; R.ai.act.run({ name: 'gap', args: gap(R).args }); assert.equal(K.gaps.length, 1); await go(25e3); assert.deepEqual(R.spoken, []);      // 有一问记着，还没到问的时候
    K.lastAsk = 0; K.t0 = K.now() - 58e3; R.reply = { text: ANSWER }; await R.talk(HIM, 1200); const c = R.say('　', '椅子响', ms + 1200); c.L = ['']; await go(20e3); const k = R.spoken.indexOf(PARTS[0]); assert.ok(k >= 0 && R.spoken[k + 1] === PARTS[1], `响声 ${ms + 1200} 毫秒：${R.spoken}`); S.splice(0).forEach(x => x.end()); clean(); }
});
test('叫它先别说，就真的安静：它正要问新的、正在看他写的、连着前一句一起说、换着说法说，都算；过后叫它照样应', async () => {
  for (const auto of [true, false]) for (const t of ['先别说，让我想想', '等一下', '别说话', '先别问我', '安静一下', '停一下', '等一下等一下', '导师先别说', '先不要出声']) { const R = await open({ auto }); R.ms = 3000; R.reply = { calls: [gap(R)] }; R.ai.guide(); await go(700); const s = R.say(t); await go(s.end - s.at + 9e3); assert.deepEqual(R.spoken, [], `${auto ? '自己的额度' : '免费'}：“${t}”以后还在说`); R.ms = 800; R.reply = { text: '在，你说。' }; await R.talk(['导师你在吗'], 0); await go(5e3); assert.ok(R.spoken.length, `“${t}”以后叫它，没有应`); S.splice(0).forEach(x => x.end()); clean(); }
  const R = await open({ stt: 1600 }); R.ms = 1200; R.reply = { text: ANSWER }; await R.talk(['首先要有很多带标签的数据', '先别说，让我想想'], 700); await go(9e3); assert.deepEqual(R.spoken, []);
  const Q = await open({ auto: true }); Q.ms = 800; Q.reply = { calls: [gap(Q)] }; Q.ai.guide(); await go(6e3); assert.ok(Q.ai.tutor.open); Q.spoken.length = 0; Q.reply = judge('got', { say: '对，是用误差来调。' }); Q.ms = 5000; const n = Q.calls.length; await Q.write(6); for (let i = 0; i < 40 && Q.calls.length === n; i++) await go(250); assert.ok(Q.calls.length > n, '没有去看他写的'); await go(300); const e = Q.say('先别说，让我想想'); await go(e.end - e.at + 9e3); assert.deepEqual(Q.spoken, [], '正在看他写的，叫停了还说');
});

/* ---------- 下面不用真的断句 ---------- */
const start = async ({ ask, ...o } = {}) => { const R = rig({ ends: true, ...o }); R.reply = ask ? { calls: [gap(R)] } : {}; await R.open({ hear: true }); await go(1500); R.spoken.length = R.out.length = 0; R.hear = t => { R.ears.onPartial(''); R.ears.onFinal(t, false, { ago: 600 }); }; return R; }, NEW = R => gap(R, { on: ['过拟合'], answer: '新题上表现变差', keys: ['新题'], sure: .9 });
test('说得太密：告诉他是在攒着，不说成“没听出是不是跟我说”；每次超了都说，攒着的话一句不丢', async () => {
  const R = await start(); R.ms = 500; R.reply = { text: '好，接着说。' }; for (let r = 0; r < 2; r++) { for (let i = 0; i < 8; i++) { R.hear('我接着说第' + r + i + '点'); await go(4000); } const n = R.rushes; R.hear('导师，这一句你听到了吗' + r); await go(1000); assert.equal(R.rushes, n + 1, `第 ${r + 1} 次超了没有说`); assert.equal(R.asides, 0); await go(60e3); assert.ok(R.calls.some(c => c.task.includes('这一句你听到了吗' + r)), '攒着的丢了'); }
  const P = await start({ ask: true }); P.ms = 500; P.reply = judge('working', { say: '嗯，接着说。' }); for (let i = 0; i < 8; i++) { P.hear('我接着说第' + i + '点'); await go(4000); } P.hear('还有就是权重会变'); await go(1000); const n0 = P.spoken.length; P.hear('直接展示吧'); await go(5e3); assert.ok(P.out.some(o => o.ch === 'q' && o.text.includes('算出误差再反向')) && P.spoken.length > n0, '正攒着的时候要看答案，不用问模型，马上给'); clean();
  const Q = await start(); Q.ms = 3000; Q.reply = { text: '好，接着说。' }; for (let i = 0; i < 7; i++) { Q.hear('我接着说第' + i + '点'); await go(4000); } Q.reply = { text: '好，我看看。', calls: [gap(Q)] }; Q.hear('帮我看看这张图'); await go(1000); Q.hear('还有我不懂误差是什么意思'); await go(80e3); assert.ok(Q.calls.some(c => c.task.includes('不懂误差是什么')), '新问题一冒出来，攒着的话就丢了');
});
test('旁人聊天之后正常答过一句，再有旁人聊天：屏幕上照样有交代，不会只有第一回说', async () => { const R = await start(); R.ms = 800; const say = async (x, ms) => { R.hear(x); await go(ms); }; R.reply = { text: '无' }; for (let i = 0; i < 5; i++) await say('快递到楼下了' + i, 6000); assert.ok(R.asides >= 1); R.reply = { text: '在，你说。' }; await say('导师你在吗', 15e3); const n = R.asides; R.reply = { text: '无' }; for (let i = 0; i < 4; i++) await say('外面好像下雨了' + i, i < 2 ? 12e3 : 25e3); assert.ok(R.asides > n, '第四句以后，既没出声也没写字'); });
test('说了“好，我看看”，就一定接得下去：记的那处不能用、记过了，或者根本没有', async () => {
  const bad = R => { const g = gap(R); g.args.nodes = ['N88', 'N99']; return g; }; for (const [what, g] of [['不拿准', R => gap(R, { on: ['过拟合'], answer: '新题上表现变差', keys: ['新题'], sure: .4 })], ['节点不对', bad], ['能用', NEW]]) { const R = await start(); R.reply = { text: '好，我看看。', calls: [g(R)] }; R.hear('帮我看看这张图有没有问题'); await go(6000); assert.ok(R.spoken.length >= 2, `${what}：${R.spoken}`); assert.doesNotMatch(R.spoken.join(), /你说的是图上哪一处/); clean(); }
  const R = await start(); R.reply = { calls: [gap(R), NEW(R)] }; R.ai.guide(); await go(3000); R.reply = judge('got', { say: '对，是用误差来调。' }); R.hear('用误差来反向调整权重'); await go(5000); const n = R.spoken.length; R.reply = { text: '好，我看看。', calls: [NEW(R)] }; R.hear('你再帮我看看图上还有没有问题'); await go(9000); assert.ok(R.spoken.length >= n + 2, '记过的那一处也要问出来：' + R.spoken.slice(n));
});
test('叫它先别说：已经在排队的回答、还在想的回答，都不再出声；要换一问，就只问新的', async () => {
  const R = await start(); R.ms = 1000; R.reply = { text: ANSWER }; R.hear('我想学牛顿第一定律'); await go(1200); R.ears.onPartial(''); await go(700); R.ears.onFinal('先别说，让我想想', false, { ago: 600 }); await go(9000); assert.deepEqual(R.spoken, []);
  const Q = await start(); Q.ms = 3000; Q.reply = { text: ANSWER }; Q.hear('我想学牛顿第一定律'); await go(1500); Q.hear('让我想想'); await go(9000); assert.deepEqual(Q.spoken, []);
});
test('答案已经展示过，他说“不懂”“给我点提示”：不许不理；空画板上说“试试”也有回应，“等一下”照旧安静', async () => {
  for (const t of ['不懂', '不知道', '想不明白', '给我点提示']) { const R = await start({ ask: true }); R.hear('直接展示吧'); await go(4000); const n = R.spoken.length; R.reply = { text: '我换个说法。' }; R.hear(t); await go(4000); assert.ok(R.spoken.length > n, t); clean(); }
  for (const [t, want] of [['试试', 1], ['试一试', 1], ['我试试', 1], ['等一下', 0], ['别急', 0]]) { const R = await start({ words: [] }); R.reply = { text: '我在，听得到。' }; R.hear(t); await go(4000); assert.equal(Math.min(1, R.spoken.length), want, t); clean(); }
});
test('三句没听成关了耳朵，重新打开以后从头数：再漏一句只是请他再说', async () => { const E = () => new ProviderError('server', 'x', '听写太慢'), R = await start(); for (let i = 0; i < 3; i++) { R.ears.onPartial(''); R.ears.onMiss(E()); await go(2000); } assert.equal(R.ai.earsOn, false); await R.ai.openEars(); await go(1000); R.ears.onPartial(''); R.ears.onMiss(E()); await go(2000); assert.equal(R.ai.earsOn, true); });
test('今天的免费语音用完了：第一句就说明白，不请他再说一次', async () => { const R = await start(); R.ears.onPartial(''); R.ears.onMiss(Object.assign(new ProviderError('mic', 'x', '今天的免费语音用完了，明天恢复'), { spent: true })); await go(2000); assert.equal(R.ai.earsOn, false); assert.doesNotMatch(R.spoken.join(), /再说一次/); assert.ok(R.out.some(o => o.ch === 'err')); });
test('日志写的“多久才回应”是真的：口令也从真出声算起；“我想想”这种不出声的不记；自己关掉的不算没答成', async () => {
  const R = await start(); R.ms = 9000; R.reply = { calls: [gap(R)] }; const n = R.turns.length, t0 = now(); R.hear('再问我一个'); await go(14e3); const [how, ms] = R.turns[n], at = R.out.find(o => /^(q|a|tts)$/.test(o.ch)).at; assert.equal(how, 'said'); assert.ok(Math.abs(ms - (at - t0 + 600)) < 300, `记 ${ms}，真的 ${at - t0 + 600}`); clean();
  const Q = await start(); let k = Q.turns.length; Q.hear('我想想'); await go(5000); assert.equal(Q.turns.length, k, '记了就看得出他说的是哪一种话'); Q.ms = 5000; Q.reply = { text: '好。' }; Q.hear('我想学牛顿第一定律'); await go(2000); Q.off(); await go(8000); assert.ok(!Q.turns.slice(k).some(t => t[0] === 'fail'), JSON.stringify(Q.turns.slice(k))); clean();
  const P = await start(); k = P.turns.length; P.reply = { error: new ProviderError('server', 'x', '坏了') }; P.hear('我想学牛顿第一定律'); await go(5000); assert.equal(P.turns.at(-1)[0], 'fail');
});
