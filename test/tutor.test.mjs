import test from 'node:test'; import assert from 'node:assert/strict';
import { PACE, Tutor } from '../src/ai/tutor.js';
const G = (o = {}) => ({ kind: 'leap', answer: '波长越短散射越强，蓝光被散射得远比红光多', keys: ['波长越短', '散射越强', '短波'], ok: '说到波长影响散射强弱', derivable: true, sure: 0.9, ask: '从瑞利散射到天空是蓝的，中间一步一步发生了什么？', hint: '红光和蓝光穿过同一团空气，遭遇会一样吗？', ...o });
const refs = (k = 'N1,N2') => ({ key: k, nodes: [{ objs: ['a' + k] }, { objs: ['b' + k] }] }), L = ['瑞利散射', '天空是蓝的'];
const mk = () => { let t = 1e6; const T = new Tutor(() => t); return { T, adv: ms => { t += ms; } }; };

test('漏洞只私下记着：问题和提示里带答案关键词就换成中性问法', () => {
  const { T } = mk();
  const { gap } = T.add(G({ ask: '是不是因为短波散射更厉害？', hint: '波长越短会怎样？' }), refs(), L);
  assert.equal(gap.state, 'held'); for (const s of [gap.ask, gap.hint]) { assert(!T.leaks(s, gap), s); assert.match(s, /瑞利散射|天空是蓝的/); } assert.notEqual(gap.ask, gap.hint);
});
test('带指责口气的问题也会被换掉', () => { const { T } = mk(); const { gap } = T.add(G({ ask: '你这里漏了一步，知道是什么吗？' }), refs(), L); assert(!/漏/.test(gap.ask)); });
test('正常的问题原样保留', () => { const { T } = mk(), { gap } = T.add(G(), refs(), L); assert.equal(gap.ask, G().ask); assert.equal(gap.hint, G().hint); });
test('整段照抄答案也算泄露；用户自己说过的词不算', () => {
  const { T } = mk(), { gap } = T.add(G({ keys: [] }), refs(), L); assert(T.leaks('其实蓝光被散射得远比红光多啊', gap)); assert(!T.leaks('蓝光怎么了？', gap));
  const { gap: g2 } = T.add(G(), refs('N3,N4'), L); assert(T.leaks('短波会更强', g2)); assert(!T.leaks('你说的短波，再往下呢？', g2, '我觉得是短波的问题'));
});
test('阶梯：引 → 指 → 征询，连续两次没想到就问他要不要展示，不替他决定', () => {
  const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); assert.equal(T.text(g), g.ask); T.judge(g, 'off'); assert.equal(g.rung, 2); assert.equal(T.text(g), g.hint); assert.equal(T.judge(g, 'off', '换一个例子呢？'), 'offer'); assert.equal(g.rung, 2); T.tell(g); assert.equal(T.text(g), g.answer);
  assert.equal(T.judge(g, 'got'), 'got'); assert.equal(g.state, 'closed'); assert.equal(g.by, 'told');
});
test('推不出来的事实只问一次，不反复盘问', () => { const { T } = mk(), { gap: g } = T.add(G({ derivable: false }), refs(), L); T.start(g); assert.equal(T.step(g), 'offer'); assert.equal(T.judge(g, 'partial', '再想想红光？'), 'offer'); assert.equal(g.rung, 1); });
test('换角度的追问同样要过泄底检查', () => { const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); T.judge(g, 'off', '那短波呢？'); assert(!T.leaks(T.text(g), g)); T.load(null); });
test('自己想通记为 self', () => { const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); T.judge(g, 'got'); assert.equal(g.by, 'self'); assert.equal(T.open, null); });
test('主动开口的闸：停笔够久、一次一个、判断要站得住；间隔从上一问了结起算', () => {
  const { T, adv } = mk(), ctx = { pace: 'normal', idle: 9000, nodes: 5, busy: false, visible: () => true };
  T.add(G(), refs(), L); assert.equal(T.gate(ctx), null, '刚开始画不打扰'); adv(PACE.first + 1);
  assert.equal(T.gate({ ...ctx, idle: 3000 }), null); assert.equal(T.gate({ ...ctx, busy: true }), null); assert.equal(T.gate({ ...ctx, pace: 'quiet' }), null); assert.equal(T.gate({ ...ctx, nodes: 2 }), null); assert.equal(T.gate({ ...ctx, visible: () => false }), null);
  const g = T.gate(ctx); assert(g); T.start(g); T.add(G({ kind: 'wrong' }), refs('N5,N6'), L); adv(1e7); assert.equal(T.gate(ctx), null, '有一个还没结束'); T.judge(g, 'got');
  for (const end of [g => T.judge(g, 'got'), g => { T.tell(g); T.park(g, true); }, g => T.judge(g, 'got')]) { assert.equal(T.gate(ctx), null, '一了结不马上接着问'); adv(PACE.normal.gap - 10); assert.equal(T.gate(ctx), null, '间隔不够'); adv(20); const n = T.gate(ctx); assert(n); T.start(n); T.add(G({ kind: 'apart' }), refs('k' + T.n), L); adv(1e7); end(n); }
});
test('图改过的地方要重新确认才问', () => {
  const { T, adv } = mk(), ctx = { pace: 'more', idle: 9000, nodes: 5, visible: () => true }; const { gap: g } = T.add(G(), refs(), L); adv(1e6); T.touch(new Set([g.nodes[0].objs[0]])); assert.equal(T.gate(ctx), null); assert.equal(T.pick({ asked: true }), null); T.confirm(new Set([g.id])); assert.equal(T.gate(ctx), g);
});
test('没把握的不主动问，用户要求时可以问', () => { const { T, adv } = mk(); T.add(G({ sure: 0.55 }), refs(), L); adv(1e6); assert.equal(T.gate({ pace: 'more', idle: 9e3, nodes: 5, visible: () => true }), null); assert(T.pick({ asked: true })); });
/* ---------- 放下和没回应是两回事 ---------- */
/** 已经问过一阵、手上还有好几条能问的。ask()：主动问下一个；when()：隔几倍的时间才又能主动问，一直不能就是 0 */
const talk = () => { const { T, adv } = mk(), ctx = { pace: 'more', idle: 9000, nodes: 5, visible: () => true }; ['leap', 'wrong', 'parts', 'apart', 'missing', 'leap', 'wrong', 'parts'].forEach((kind, i) => T.add(G({ kind }), refs('t' + i), L)); adv(1e7);
  return { T, adv, ask: () => { adv(1e7); const g = T.gate(ctx); assert(g, '该能主动问'); return T.start(g); }, when: () => { for (let i = 1; i <= 9; i++) { adv(PACE.more.gap); if (T.gate(ctx)) return i; } return 0; } }; };
test('他明确说放下：一次照常，连续两次就不再主动问；用户再要求时恢复', () => {
  const { T, ask, when } = talk(); T.park(ask()); assert.equal(when(), 1); T.park(ask()); assert.equal(when(), 0); T.start(T.pick({ asked: true }), true); T.judge(T.open, 'got'); assert.equal(when(), 1); assert.equal(T.gaps.filter(g => g.state === 'parked').length, 2);
});
test('没回应只是放慢：一次隔两倍、两次隔三倍，连续三次才不主动问', () => { const { T, ask, when } = talk(); for (const n of [2, 3, 0]) { T.park(ask(), true); assert.equal(when(), n); } assert(T.pick({ asked: true }), '他要，还是能问'); });
test('他一有回应就清零：答了、要提示、要展示、自己要求问，都算', () => {
  for (const f of [(T, g) => T.judge(g, 'off'), (T, g) => T.judge(g, 'partial', '那红光呢？'), (T, g) => T.judge(g, 'got'), (T, g) => T.step(g), (T, g) => T.tell(g), T => T.start(T.pick({ asked: true }), true)]) for (const silent of [true, false]) {
    const { T, ask, when } = talk(); T.park(ask(), silent); if (silent) T.park(ask(), silent); f(T, ask()); const g = T.open, n = silent && g?.rung < 3 ? 2 : 1; if (g) T.park(g, silent); assert.equal(when(), n, `${f}，之前${silent ? '没回应' : '说过放下'}`);
  }
});
test('说“放下”也是回应：没回应的次数从头数，不会凑够三次就再也不问', () => { const { T, ask, when } = talk(); T.park(ask(), true); T.park(ask(), true); T.park(ask()); T.park(ask(), true); assert.equal(when(), 2, '没回应并没有连着三次'); });
test('讲过才收起的、换成别的问的：不算放下，也不算没回应', () => { for (const silent of [true, false]) { const { T, ask, when } = talk(); for (let i = 0; i < 3; i++) { const g = ask(); T.tell(g); T.park(g, silent); assert.equal(g.state, 'closed'); assert.equal(g.by, 'told'); assert(g.done); } T.start(T.pick({ asked: true })); T.start(T.pick({ asked: true })); T.judge(T.open, 'got'); assert.equal(when(), 1); } });
test('重要的先问：关系不成立 > 跳步 > 连线没说清', () => { const { T } = mk(); T.add(G({ kind: 'vague' }), refs('1'), L); T.add(G({ kind: 'wrong' }), refs('2'), L); T.add(G(), refs('3'), L); assert.equal(T.pick({ asked: true }).kind, 'wrong'); });
test('同一处不重复记，误判撤掉后还能再记', () => { const { T } = mk(), { gap: g } = T.add(G(), refs(), L); assert(T.add(G(), refs(), L).err); assert.equal(g.seen, 2); T.drop(g); assert.equal(g.state, 'void'); assert(T.add(G(), refs(), L).gap); });
test('保存再打开，编号接着往下排', () => { const { T } = mk(); T.add(G(), refs(), L); const U = new Tutor(); U.load(JSON.parse(JSON.stringify(T))); assert.equal(U.held.length, 1); assert.equal(U.add(G(), refs('z'), L).gap.id, 'G2'); });
test('重新打开：没答完的那一问还在，停在原来那一步；讲过的算讲过，不再占着', () => {
  const back = T => { const U = new Tutor(); U.load(JSON.parse(JSON.stringify(T))); return U; }, { T } = mk(), a = T.add(G(), refs('1'), L).gap, b = T.add(G(), refs('2'), L).gap; T.start(a); T.judge(a, 'off'); let U = back(T); assert.equal(U.open.id, a.id); assert.equal(U.open.rung, 2); assert.equal(U.text(U.open), a.hint); assert.equal(U.judge(U.open, 'off'), 'offer', '没想到的次数接着数');
  T.start(b, true); T.tell(b); U = back(T); assert.equal(U.open, null); assert.equal(U.get('G2').state, 'closed'); assert.equal(U.get('G2').by, 'told'); assert.equal(U.get('G1').state, 'parked'); assert.equal(U.text(U.resume(U.get('G1'))), a.hint, '接着想，还是从那一步起'); assert.equal(U.snub + U.lull, 0);
});
test('没有旧数据、数据是空的，都能打开', () => { for (const d of [null, undefined, {}, { gaps: null }, { gaps: [] }]) { const U = new Tutor(); U.load(d); assert.equal(U.open, null); assert.equal(U.add(G(), refs(), L).gap.id, 'G1'); } });
test('旧版存下的那一问，按现在的规矩已经算泄底：重新显示之前要换成中性问法', () => {      // 以前关键词连成一串存着，查不出来；打开对话时开着的那一问会原样再显示一次
  const old = o => ({ id: 'G1', kind: 'leap', state: 'open', nodes: refs().nodes, labels: L, answer: '用误差调整权重', keys: ['反向调整、误差', '酶'], ok: '', derivable: true, sure: .9, at: 0, seen: 1, stale: false, tries: 0, miss: 0, rung: 1, ask: '误差算出来以后去哪了？', hint: '酶在这里做了什么？', ...o });
  for (const rung of [1, 2]) { const U = new Tutor(); U.load({ gaps: [old({ rung })] }); assert.equal(U.open.rung, rung); assert.doesNotMatch(U.text(U.open), /误差|酶/, '第 ' + rung + ' 级'); assert.match(U.text(U.open), /瑞利散射|天空是蓝的/); }
});
test('答得有进展就接着问；换不出新角度才征询', () => {
  const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); T.judge(g, 'partial', '你说到了散射，那红光呢？'); assert.equal(g.rung, 2); T.judge(g, 'partial', '蓝光走的路和红光有什么两样？'); assert.equal(g.rung, 2); assert.match(T.text(g), /走的路/); assert.equal(T.judge(g, 'partial'), 'offer'); assert.equal(g.rung, 2);
});
test('再怎么有进展也不会没完没了', () => { const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); const r = []; for (let i = 0; i < PACE.tries; i++) r.push(T.judge(g, 'partial', '第' + i + '个新角度的问题？')); assert.equal(r.at(-1), 'offer'); assert(r.slice(0, -1).every(x => x === 'step')); });
test('某类问题连续三次一问就通，就不再主动提，但用户要求时照样问', () => {
  const { T, adv } = mk(), ctx = { pace: 'more', idle: 9000, nodes: 5, visible: () => true }; for (const k of ['1', '2', '3']) { const { gap } = T.add(G(), refs(k), L); T.start(gap); T.judge(gap, 'got'); } T.add(G(), refs('4'), L); adv(1e7); assert.equal(T.gate(ctx), null); assert(T.pick({ asked: true })); T.add(G({ kind: 'wrong' }), refs('5'), L); adv(1e6); assert.equal(T.gate(ctx).kind, 'wrong');
});
test('关键词连成一串送来也拆得开；英文词组不拆', () => {
  const { T } = mk(); let i = 0; const K = keys => T.add(G({ keys }), refs('k' + i++), L).gap.keys; assert.deepEqual(K('反向调整、误差'), ['反向调整', '误差']); assert.deepEqual(K(['反向调整，误差; 权重', '梯度 下降/学习率']), ['反向调整', '误差', '权重', '梯度', '下降', '学习率']); assert.deepEqual(K(['law of large numbers', 'm/s', '1,000']), ['law of large numbers', 'm/s', '1,000']);
  const { T: U } = mk(); U.load({ gaps: [{ id: 'G1', kind: 'leap', state: 'held', nodes: [], labels: L, answer: '用误差调整权重', keys: ['反向调整、误差'], rung: 0 }] }); assert(U.leaks('误差是怎么用上的', U.gaps[0]), '以前存下的也拆');
});
test('单个字的关键词只管导师自己要说的话，不管闲聊；字母不算', () => {
  const { T } = mk(), { gap: g } = T.add(G({ answer: '靠唾液里的酶', keys: ['酶', 'A'], ask: '是不是需要酶来帮忙？' }), refs(), ['淀粉', '麦芽糖']); assert(!/酶/.test(g.ask)); assert(!T.leaks('酶是一种催化剂', g)); assert(T.leaks('酶是一种催化剂', g, '', true)); assert(!T.leaks('A 是什么', g, '', true)); assert(!T.leaks('你说的酶', g, '是酶吗', true)); assert(T.leaks('靠唾液里的酶', g), '短答案整句照抄');
});
test('问这一处时不带出别处还没解开的答案；节点上写着的字、已经弄清的不算', () => {
  const { T } = mk(), a = T.add(G(), refs('1'), L).gap, ask = '红光多的时候，短波去哪了？'; const b = T.add(G({ kind: 'parts', answer: '眼睛对蓝光更敏感些', keys: ['敏感'], ask }), refs('2'), ['人眼']).gap; assert.notEqual(b.ask, ask);
  const c = T.add(G({ kind: 'parts', answer: '眼睛对蓝光更敏感些', keys: ['敏感'], ask }), refs('3'), ['短波']).gap; assert.equal(c.ask, ask); T.start(a); T.judge(a, 'got'); assert(!T.leaksAny('短波', ''), '弄清了的可以说');
  const { T: U } = mk(), d = U.add(G({ answer: '眼睛对蓝光更敏感些', keys: ['敏感'], ask }), refs('2'), L).gap; assert.equal(d.ask, ask); U.add(G(), refs('1'), ['甲', '乙']); U.start(d); assert.notEqual(d.ask, ask, '先记下的，问之前再查一遍');
});
test('新的一问泄了底，不等于他没想到：换中性问法', () => { const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); T.judge(g, 'partial', '短波怎么了？'); assert.equal(g.rung, 2); assert.equal(g.hint, G().hint); T.judge(g, 'partial', '那短波呢？'); assert.equal(g.rung, 2); assert(!T.leaks(g.hint, g)); assert.equal(T.judge(g, 'partial', '那短波呢？'), 'offer'); });
test('换一个问：原来那个算先放下，不算被冷落；讲过的算讲过', () => {
  const { T } = mk(), a = T.add(G(), refs('1'), L).gap, b = T.add(G(), refs('2'), L).gap; T.start(a); T.start(b, true); assert.equal(a.state, 'parked'); assert.equal(T.snub, 0); T.tell(b); T.start(a, true); assert.equal(b.state, 'closed'); assert.equal(b.by, 'told'); assert(b.done); assert(!T.faded('leap'));
});

/* ---------- 绝不自动泄底 ---------- */
/** 可重放的随机数 */
const dice = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
test('他没点头，怎么答、怎么放下、怎么重开，都走不到答案，屏幕上的字也不带答案', () => {
  const plain = s => s.replace(/[\s，。？、“”「」]/g, ''), KEYS = { G1: ['波长越短', '散射越强', '短波'], G2: ['敏感'], G3: ['酶'] }, ANS = ['波长越短散射越强，蓝光被散射得远比红光多', '眼睛对蓝光更敏感些', '靠唾液里的酶'];
  const NEXT = ['', undefined, '那红光呢？', '换一杯水会怎样？', '早上和中午有什么不同？', '短波会怎样？', '是不是波长，越短散射，越强？', '眼睛更敏感吗？', '酶呢？', ...ANS, '你漏了一步', '长'.repeat(63) + '短波'], HEARD = ['', '', '我觉得是短波的事', '是不是有酶'];
  for (let seed = 1; seed <= 400; seed++) {
    const R = dice(seed), any = A => A[Math.floor(R() * A.length)]; let { T } = mk(), heard = '', log = [];
    T.add(G({ ask: any(NEXT), hint: any(NEXT), derivable: R() > .3 }), refs('1'), L); T.add(G({ kind: any(['parts', 'missing', 'wrong']), answer: ANS[1], keys: ['敏感'], ask: any(NEXT), hint: any(NEXT) }), refs('2'), ['人眼', '蓝']); T.add(G({ kind: 'apart', answer: ANS[2], keys: ['酶'], ask: any(NEXT), hint: any(NEXT) }), refs('3'), ['淀粉', '麦芽糖']);
    for (let i = 0; i < 40; i++) {
      const g = any(T.gaps), o = T.open, op = any(['judge', 'judge', 'judge', 'judge', 'step', 'start', 'park', 'again', 'mark']); log.push(op); if (op === 'mark') { T.touch(new Set([any(T.gaps).nodes[0].objs[0]])); T.confirm(new Set(['G1', 'G2'])); }
      if (op === 'start' && g.state !== 'closed') T.start(g, R() > .5); if (op === 'again') { const U = new Tutor(); U.load(JSON.parse(JSON.stringify(T))); T = U; } if (!o) continue;
      if (op === 'judge') { const h = any(HEARD), v = any(['off', 'off', 'partial', 'partial', 'partial', 'stuck', R() < .1 ? 'got' : 'off']); heard += h; const r = T.judge(o, v, any(NEXT), h); assert(r === 'offer' || r === 'step' || v === 'got' && r === 'got', r); } if (op === 'step') assert.match(T.step(o), /^(step|offer)$/); if (op === 'park') T.park(o, R() > .5);
      for (const x of T.gaps) {
        const where = `第 ${seed} 组 ${log.join()} ${x.id}：${T.text(x)}`; assert(x.rung < 3, where); assert.notEqual(x.by, 'told', where); if (x !== T.open) continue; const t = plain(T.text(x)); assert(t, where); assert.doesNotMatch(t, /漏了/, where);
        for (const y of T.gaps) if (y.state !== 'closed') { for (const k of KEYS[y.id]) assert(!t.includes(k) || heard.includes(k), where); const a = plain(y.answer); for (let j = 0; j + 8 <= a.length; j++) assert(!t.includes(a.slice(j, j + 8)), where); }
      }
    }
  }
});
test('只有他点头（tell）才到第三级；之后没答好也不升不降，答好了算讲过', () => { const { T } = mk(), { gap: g } = T.add(G(), refs(), L); T.start(g); T.tell(g, '接着你写的：' + '蓝'.repeat(200)); assert.equal(g.rung, 3); assert(T.text(g).startsWith('接着你写的')); assert([...T.text(g)].length <= 120); for (const v of ['off', 'partial', 'off']) assert.equal(T.judge(g, v, '再想想红光？'), 'told'); assert.equal(T.step(g), 'told'); assert.equal(g.state, 'open'); assert.equal(T.judge(g, 'got'), 'got'); assert.equal(g.by, 'told'); });
