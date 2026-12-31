// 日志不许漏出“答得对不对、说了什么”。main.js 里记日志的那几行原样拿来跑，接上真的断句、真的编排；同一段对话只换一样东西（判成对还是没对、说的是哪种话），记下来的必须一样
import test, { afterEach } from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { clean, gap, go, judge, now, rig } from './fake-dom.mjs'; import { sim } from './sim.mjs'; import { hush } from '../src/ai/audio.js'; import { Log } from '../src/log.js';
const SRC = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), pull = (re, what) => re.exec(SRC)?.[1] ?? assert.fail('main.js 里找不到' + what), HOOKS = pull(/\n(  heard: \(x, ms = 0.*?)\n\}, \{/s, '听到、回应、出声那几句'), ASK = pull(/(if \(g && g !== posed\) log\.add\('ask', 1\); posed = g;)/, '提问那句'), CAP = pull(/(if \(who === 'user' && done && text && !again.*?log\.add\('say'\); \})/, '说话那句');
let S = []; afterEach(() => { for (const R of S.splice(0)) R.end(); hush(false); clean(); });
const open = async ({ stt = 700, ...o } = {}) => {
  const log = new Log({ url: 'https://x.test', id: () => 'a'.repeat(24), info: () => ({}) }), H = new Function('log', 'cfg', `let sounded = '', posed = null, uttered = { t: '', at: -1e9 }; return { h: { ${HOOKS}\n }, ask(g) { ${ASK} }, caption(who, text, done, again) { ${CAP} } };`)(log, { brain: 'free' });
  const R = await sim({ stt, ...o }), ui = R.ai.ui, a = ui.ask, c = ui.caption; S.push(R); Object.assign(R.h, H.h); ui.ask = (g, ...x) => { H.ask(g); a(g, ...x); }; ui.caption = (...x) => { H.caption(...x); c(...x); }; R.log = log; log.watch(R.brain, () => (R.ai.job?.far ? 'look' : R.ai.job?.type)); return R;
};
/** 从第 n 条起，一条一条是什么；call 离他说的那句隔多久也写上：那段等待能看出问题还开着没有 */
const rows = (R, n) => { const L = R.log.q.slice(n); let said = 0; return L.map(e => { if (e[1] === 'say') said = e[0]; return e[1] + ':' + e[4] + (e[1] === 'call' ? '+' + (e[0] - said) : ''); }).join(' '); };

test('同一段对话，只有判得对不对不一样：这一句和下一句记下来的一模一样，听写快慢都试', async () => {
  for (const stt of [300, 700, 2200]) { const seen = {}; for (const [v, o] of Object.entries({ got: { say: '对，是用误差来调。' }, partial: { say: '你说到了误差，然后呢？', next: '误差是从哪里算出来的？' }, working: { say: '说到误差了，接着讲。' }, stuck: {} })) { const R = await open({ stt }); R.ms = 1800; R.reply = { calls: [gap(R)] }; R.ai.guide(); await go(14e3); const n = R.log.q.length; R.reply = judge(v, o); await R.talk(['用误差来反向调整权重'], 0); await go(20e3); R.reply = { text: '好，你接着说。' }; await R.talk(['那标签是谁来写的呢'], 0); await go(12e3); seen[v] = rows(R, n); S.splice(0).forEach(x => x.end()); clean(); } assert.equal(new Set(Object.values(seen)).size, 1, `听写 ${stt} 毫秒：\n` + Object.entries(seen).map(x => x.join('：')).join('\n')); assert.match(seen.got, /^heard:net say: call:reply\+0 turn:said/); }
});
test('他说“展示”“提示”“放下”，和说“想想”“嗯嗯”记的一样：看不出他是不是放弃了', async () => {
  const seen = {}; for (const w of ['展示', '提示', '放下', '想想', '嗯嗯']) { const R = await open({ stt: 2200 }); R.reply = { calls: [gap(R)] }; R.ai.guide(); await go(14e3); const n = R.log.q.length; R.reply = judge('partial', { say: '你说到了误差，然后呢？' }); await R.talk([w], 0); await go(8e3); seen[w] = rows(R, n); S.splice(0).forEach(x => x.end()); clean(); } assert.equal(new Set(Object.values(seen)).size, 1, JSON.stringify(seen));
  const L = {}; for (const v of ['got', 'partial']) { const R = await open({ stt: 2200 }); R.reply = { calls: [gap(R), gap(R, { on: ['过拟合'], answer: '新题上表现变差', keys: ['新题'], sure: .9 })] }; R.ai.guide(); await go(14e3); R.reply = judge(v, { say: '你说到了误差。' }); await R.talk(['用误差来反向调整权重'], 0); await go(16e3); const n = R.log.q.length; await R.talk(['换一个'], 0); await go(5e3); L[v] = rows(R, n); S.splice(0).forEach(x => x.end()); clean(); } assert.equal(L.got, L.partial, '说“换一个”，看得出前一句对没对');
});
test('一字不差地又说一遍，和说了句新的，记的一样；说完以后有一声响，不多记一句', async () => {
  const seen = []; for (const w of ['我想学牛顿第一定律', '那第二定律讲的是什么']) { const R = await open(); R.ms = 900; R.reply = { text: '好。' }; await R.talk(['我想学牛顿第一定律'], 3500); const n = R.log.q.length; await R.talk([w], 0); await go(8e3); seen.push(rows(R, n)); S.splice(0).forEach(x => x.end()); clean(); } assert.equal(seen[0], seen[1]);
  const R = await open(); R.reply = { text: '好。' }; await R.talk(['我想学牛顿第一定律'], 300); const s = R.say('　', '椅子', 600); s.L = ['']; await go(9e3); assert.equal(R.log.q.filter(e => e[1] === 'say').length, 1);
});
test('开着对话走开四十分钟再回来：算新的一次来访，照样写明开着哪几样、有没有出声', () => {
  const vis = pull(/(document\.addEventListener\('visibilitychange'.*?\}\);) addEventListener/, '切走切回那句'), start = pull(/\n  (on = true; .*?) tuning = cfg\.hear;/, '打开那句'), def = pull(/\n(const opened = .*)/, 'opened'); let hidden = false, on2 = () => { }, T = 0; const seen = []; const log = { now: () => T, add: (k, n = 0, x = '') => seen.push(k + ':' + x), hide() { }, show: () => true, t0: 0 }, doc = { get hidden() { return hidden; }, addEventListener: (_, f) => { on2 = f; } };
  const A = new Function('log', 'cfg', 'document', 'leave', 'wake', `let on = false, sounded = '', liveAt = 0; const typing = { done() { }, safe() { } }; ${def}\n${vis}\nreturn { open() { ${start} }, h: { ${HOOKS}\n } };`)(log, { hear: true, voiceOn: true, brain: 'free' }, doc, () => { }, () => { }), ok = () => A.h.voiced({ ok: true, wait: 9, ms: 9 });
  A.open(); ok(); ok(); assert.deepEqual(seen, ['live:', 'mode:both', 'voice:ok']); hidden = true; on2(); hidden = false; seen.length = 0; on2(); ok(); ok(); assert.deepEqual(seen, ['live:', 'mode:both', 'voice:ok']);
});
