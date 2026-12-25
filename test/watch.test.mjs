import test from 'node:test'; import assert from 'node:assert/strict'; import { WAIT, Watch, bare, intent, sure } from '../src/ai/watch.js';
/** 一只能拨的钟。go(秒)：每半秒走一格，返回 [第一次该做的事, 那时过了几秒]；hold(秒)：停着表过去；each：每一格先做什么。write(几笔, 隔几秒)：返回这几笔的编号 */
const rig = (o = {}, step = () => 500) => {
  let t = 1e6, n = 0; const w = new Watch(() => t), tick = (ms, held) => { t += ms; w.tick(held); }; w.begin('G1', o);
  const go = (s, each) => { for (let x = 0; x < s * 1000 - 1;) { each?.(x / 1000); const d = step(); tick(d); x += d; const a = w.due(); if (a) return [a, x / 1000]; } return ['', s]; };
  return { w, go, hold: s => { for (let i = 0; i < s * 2; i++) tick(500, true); }, jump: s => tick(s * 1000), write: (k, gap = 0.4) => Array.from({ length: k }, () => { tick(gap * 1000); w.ink('s' + ++n); return 's' + n; }) };
};
const S = ms => ms / 1000, read = n => S(WAIT.see + n * WAIT.glyph), is = ([a, s], want, sec, tol = 1) => { assert.equal(a, want); assert(Math.abs(s - sec) <= tol, `${want}：过了 ${s} 秒，应该是 ${sec} 秒左右`); }, still = (r, s, each) => assert.deepEqual(r.go(s, each), ['', s], s + ' 秒内不该出声');

/* ---------- 问出来以后，什么时候做什么 ---------- */
test('起始值和说明一致', () => { assert.deepEqual([WAIT.offer, WAIT.hard, WAIT.read, WAIT.reply, WAIT.drop, WAIT.told, WAIT.late].map(S), [25, 12, 3.5, 1.5, 40, 45, 180]); assert.equal(WAIT.offers, 2); });
test('一笔没动：读完题再过 25 秒征询一次；还没反应，40 秒后先放下', () => { for (const len of [0, 12, 40]) { const { w, go } = rig({ len }); is(go(200), 'offer', read(len) + 25); w.offer(); is(go(200), 'drop', 40); } });
test('题越长多等一会儿；图上推不出来的，12 秒就问', () => { const at = o => rig(o).go(200)[1]; assert(at({ len: 40 }) - at({ len: 10 }) >= 5); for (const len of [0, 30]) is(rig({ len, hard: true }).go(200), 'offer', read(len) + 12); });
test('边写边停不打扰；停够 3.5 秒读一次，只读一次；写过东西的人不会一停就被问要不要展示', () => {
  const r = rig(), { w, go, write } = r; still(r, 20); const ids = write(6); still(r, 3); ids.push(...write(4)); is(go(9), 'read', 3.5, 0.5); assert.equal(w.took(), false); still(r, 27); is(go(60), 'offer', 40 - 3.5 - 27); assert.deepEqual([...w.ids], ids);
});
test('没写完时留着的那句：他再停住 25 秒才说，代替征询；说过了再等一阵才征询', () => {
  const r = rig(), { w, go, write } = r; write(5); go(9); w.took(); w.nudge = '接着往下写'; is(go(60), 'nudge', 25 - 3.5, 4); w.nudge = ''; w.start = w.c; still(r, 24); assert.equal(go(60)[0], 'offer');
  for (const act of ['ink', 'edit', 'speak']) { const { w, go, write } = rig(); write(5); go(9); w.took(); w.nudge = '接着往下写'; w[act]('x'); assert.equal(w.nudge, '', '又动了，那句就过时了'); assert.notEqual(go(30)[0], 'nudge'); }
});
test('平移、缩放在找线索：画面还在动就不出声，停下来重新等；但也不会没完没了', () => {
  const look = r => () => r.w.look(), a = rig(); still(a, 30, look(a)); is(a.go(60), 'offer', 25); const b = rig(); still(b, 300, look(b)); is(b.go(60), 'offer', 2);
  const c = rig(); is(c.go(300, s => { if (!(s % 6)) c.w.look(); }), 'offer', read(0) + S(WAIT.cap), 4); const d = rig(); d.go(60); d.w.offer(); still(d, 39); still(d, 30, look(d)); is(d.go(60), 'drop', 40);
});
test('导师在说、他正画着、开着对话框：钟不走，松开以后接着数', () => {
  const a = rig(); still(a, 20); a.hold(300); assert.equal(a.w.due(), ''); is(a.go(60), 'offer', read(0) + 5); a.w.offer(); still(a, 30); a.hold(300); is(a.go(60), 'drop', 10);
  const b = rig(); b.write(5); still(b, 2); b.hold(60); assert.equal(b.w.due(), '', '写完马上又画着，不算停笔'); is(b.go(9), 'read', 1.5, 0.5); const c = rig({ told: true }); still(c, 40); c.hold(300); is(c.go(60), 'end', read(0) + 5);
});
test('设备睡了一觉不算沉默：醒来不会马上征询，也不会马上放下', () => { const a = rig(); still(a, 10); a.jump(3600); assert.equal(a.w.due(), ''); still(a, 14); is(a.go(60), 'offer', 2, 2); a.w.offer(); still(a, 10); a.jump(3600); assert.equal(a.w.due(), ''); still(a, 27); is(a.go(60), 'drop', 2, 2); });
test('离开一阵又回来：从头等；离开前写的照样读', () => {
  const a = rig(); still(a, 26); a.hold(600); a.w.fresh(); is(a.go(60), 'offer', 25); a.w.offer(); still(a, 39); a.w.fresh(); is(a.go(60), 'drop', 40); const b = rig({ told: true }); still(b, 46); b.w.fresh(); is(b.go(60), 'end', 45);
  const c = rig(); c.write(5); still(c, 1); c.hold(600); c.w.fresh(); assert.equal(c.go(9)[0], 'read'); const d = rig(); d.w.end(); d.w.fresh(); still(d, 60);
});
test('计时器忽快忽慢，等的时间一样', () => { for (const step of [100, 300, 1000, 1400]) is(rig({}, () => step).go(60), 'offer', 27, 1.5); let i = 0; is(rig({}, () => [100, 1400, 500, 900][i++ % 4]).go(60), 'offer', 27, 1.5); });

test('征询以后又动笔：征询作废；只写了一两个字的 1.5 秒就读，并说明是答复；写长了照常等', () => {
  for (const [k, s] of [[1, 1.5], [15, 1.5], [30, 1.5], [31, 3.5], [60, 3.5]]) { const { w, go, write } = rig(); go(60); w.offer(); go(5); write(k, 0.2); assert.equal(w.offered, 0); is(go(60), 'read', s, 0.5); assert.equal(w.took(), true, '是答复'); assert.equal(w.took(), false, '只算一次'); }
  const r = rig(); r.go(60); r.w.offer(); still(r, 30); r.write(1); r.go(9); r.w.took(); still(r, 25); is(r.go(60), 'offer', 40 - 1.5 - 25);
});
test('征询以后开口、擦改：也是作废，不会到点就放下；没有新写的，不读图', () => { for (const act of ['speak', 'edit']) { const r = rig(); r.go(60); r.w.offer(); still(r, 30); r.w[act](); assert.equal(r.w.offered, 0); still(r, 24); is(r.go(60), 'offer', act === 'speak' ? 16 : 1); } });
test('答复写到一半就读了，他接着写完：还算答复，不用再多等，也还要说明是答复', () => {      // “展”停了一下，“示”落笔时上一次还没读完
  const r = rig(); r.go(60); r.w.offer(); r.write(8); is(r.go(9), 'read', 1.5, 0.5); r.w.took(); r.write(5); r.w.redo(); const [a, s] = r.go(30); assert.equal(a, 'read'); assert(s <= 4, `写完“展示”又等了 ${s} 秒才去读`); assert.equal(r.w.took(), true);
  const q = rig(); q.go(60); q.w.offer(); q.write(8); q.go(9); q.w.took(); q.w.missed(); assert.equal(q.go(9)[0], 'read'); assert.equal(q.w.took(), true, '断网没读成，再读时也还是答复');
});
test('同一问最多征询两次，再没动静就直接放下；换了提示不重新数，换了问题才重新数', () => {
  const { w, go } = rig(); for (let i = 0; i < 2; i++) { assert.equal(go(90)[0], 'offer'); w.offer(); w.speak(); } w.begin('G1', { len: 10 }); assert.equal(go(90)[0], 'drop'); w.begin('G2'); assert.equal(go(90)[0], 'offer');
});
test('他说“让我再想想”：征询收起，等两倍的时间；写了照样读', () => { const r = rig(); r.go(60); r.w.offer(); still(r, 5); r.w.wait(); assert.equal(r.w.offered, 0); still(r, 48); is(r.go(60), 'offer', 2); r.w.wait(); r.write(5); is(r.go(9), 'read', 3.5, 0.5); assert.equal(r.w.took(), false, '不是在答复征询'); });
test('展示以后：读完再留 45 秒，悄悄收尾，不再征询；写了照样读，再从停笔重新留', () => {
  for (const o of [{ len: 0 }, { len: 60 }, { len: 60, hard: true }]) is(rig({ ...o, told: true }).go(300), 'end', read(o.len) + 45); const r = rig({ told: true }); still(r, 40); r.write(5); is(r.go(9), 'read', 3.5, 0.5); r.w.took(); is(r.go(300), 'end', 45 - 3.5);
});
test('展示以后写到一半、留了一句没说的话：讲解也要留够 45 秒', () => { const r = rig({ len: 40, told: true }); still(r, 13); r.write(5); r.go(9); r.w.took(); r.w.nudge = '接着写'; let s = 3.5; for (;;) { const [a, x] = r.go(300); s += x; if (a === 'nudge') { r.w.nudge = ''; continue; } assert.equal(a, 'end'); break; } assert(s >= 44, `停笔 ${s} 秒讲解就收走了`); });

test('读的时候又接着写：那次不作数，下次多等一会儿，越等越久，但等得到；换了问题就归零', () => {
  const { w, go, write } = rig(), L = []; for (let i = 0; i < 6; i++) { write(3); const [a, s] = go(60); assert.equal(a, 'read'); L.push(s); w.took(); write(1); w.redo(); } assert(Math.abs(L[0] - 3.5) <= 0.5); assert(L[1] >= 6 && L[2] > L[1], L.join()); assert(L.every((s, i) => !i || s >= L[i - 1])); assert(L.at(-1) <= 12.5, L.join());
  w.begin('G2'); write(3); is(go(60), 'read', 3.5, 0.5);
});
test('没读成（断网）：他写的还没人看过，会再读；问题已经收起的就算了', () => { const r = rig(); r.write(5); r.go(9); r.w.took(); r.w.missed(); assert.equal(r.go(9)[0], 'read'); r.w.took(); r.w.end(); r.w.missed(); still(r, 200); });
test('擦、移动、撤销、开口：算在想，但没有新写的，不读图', () => { for (const act of ['edit', 'speak', 'look']) { const r = rig(); for (let i = 0; i < 12; i++) { still(r, 5); r.w[act](); } assert.equal(r.w.unread, 0); assert.equal(r.w.cmd(), null); still(r, 24); assert.equal(r.go(60)[0], 'offer'); } });
test('没有问题开着：什么都不做，写什么也不记', () => { const r = rig(); r.w.end(); r.write(5); for (const act of ['edit', 'speak', 'look', 'missed', 'fresh']) r.w[act](); still(r, 200); assert.equal(r.w.cmd(), null); assert.equal(r.w.ids.size, 0); });
test('换了一问：上一问写的、擦的、征询过的都不带过来', () => { const r = rig(); r.go(60); r.w.offer(); r.write(5); r.w.edit(); r.w.nudge = 'x'; r.w.wait(); r.w.begin('G2'); assert.deepEqual([r.w.ids.size, r.w.unread, r.w.offered, r.w.offers, r.w.reply, r.w.nudge, r.w.cmd()], [0, 0, 0, 0, false, '', null]); is(r.go(60), 'offer', 27); assert.doesNotMatch(r.w.describe(), /新写|擦改|开始有动静/); });
test('一口气写的一小串才可能是口令：30 笔以内，中间没停过，问出来以后写的', () => {
  for (const k of [1, 2, 15, 30]) { const { w, write } = rig(), ids = write(k); assert.deepEqual(w.cmd(), ids); w.cmd().push('别的'); assert.deepEqual(w.cmd(), ids, '拿到的是一份拷贝'); } for (const k of [31, 80]) { const { w, write } = rig(); write(k); assert.equal(w.cmd(), null, k + ' 笔'); } assert.equal(rig().w.cmd(), null);
  const a = rig(); a.write(12); const slow = a.write(3, 1.7); assert.equal(a.w.cmd().length, 15, '字和字之间慢一点还是一口气'); const cmd = [...a.write(1, 2), ...a.write(3)]; assert.deepEqual(a.w.cmd(), cmd, '停了一下再写的才是最后一口气'); assert(!a.w.cmd().includes(slow[0]));
  const b = rig(); b.write(40); const tail = [...b.write(1, 5), ...b.write(4)]; assert.deepEqual(b.w.cmd(), tail, '前面写了很多，不影响最后这一小串'); b.w.begin('G1'); assert.equal(b.w.cmd(), null, '换成提示之前写的，不是对提示说的'); b.w.edit(); assert.equal(b.w.cmd(), null);
});
test('行为摘要说得出动笔早晚、笔数、段数、停顿、擦改；不写也说得出过了多久', () => {
  const r = rig(); r.hold(6); r.write(2, 0); r.hold(12); r.write(1, 0); r.w.edit(); r.hold(2); const s = r.w.describe(); for (const x of [/问出来 20 秒/, /6 秒后开始/, /写了 3 笔/, /分 2 段/, /停过 12 秒/, /擦改过 1 次/]) assert.match(s, x); const q = rig(); q.hold(9); assert.match(q.w.describe(), /问出来 9 秒/); assert.doesNotMatch(q.w.describe(), /写|擦|动静/);
});

/* ---------- 一听就懂的短句。说错代价最大的是把答案说出去，收不回来 ---------- */
const L = s => s.split(' '), BOTH = [false, true], check = (list, f) => { const bad = []; for (const s of list) for (const o of BOTH) { const k = intent(s, o); if (!f(k, o, s)) bad.push(`${s}${o ? '（征询后）' : ''}→${k}`); } assert.deepEqual(bad, []); };
const SHOW = [...L('展示 展示。 展示！ 展示吧 展示一下 直接展示 直接展示吧 请展示 要展示 我要展示 需要展示 展示给我看 你展示吧 还是展示吧 要不你展示吧 那就展示吧 好，展示 好，展示给我看看 嗯，展示吧 需要，展示 麻烦展示一下 展示出来 直接告诉我 直接告诉我吧 那就直接告诉我吧 你告诉我吧 告诉我答案 直接说 直接说吧 说吧 跟我说吧 直接说答案 讲吧 讲讲 你讲吧 给我讲讲 直接讲 讲解一下 麻烦讲解一下 解释一下 帮我解释一下 看答案 想看答案 我要看答案 给我看答案 直接看答案 我要答案 答案是什么？ 公布答案 揭晓答案 没学过 我没学过 我没学过这个 还没学过 show Show!'), '展 示', ' 展示 ', '「展示」', '嗯……展示'];
const SKIP = L('放下 放下吧 放下。 先放下 先放下吧 先放下这个 这个先放下 把它放下 好，先放下 嗯，放下吧 要不先放下 暂时放下 先放一放 先搁着 跳过 跳过吧 跳过这个 先跳过 略过 算了 算了吧 还是算了 那算了吧 不想了 不想答了 不管了 先不管它 回头再看 pass Pass。 skip');
const cases = {
  show: SHOW, skip: SKIP, hint: [...L('提示 提示一下 给点提示 给我一点提示 来个提示吧 我要提示 再给点提示 给点线索 不知道 我不知道 不知道啊 我不会 不懂 想不出来 想不到 想不明白 没思路 没头绪 卡住了 我卡住了'), '嗯……想不通'],
  wait: L('等等 等一下 等一等 稍等 稍等一下 先等一下 等我一下 等我想想 让我想想 让我想一下 让我想一想 让我再想想 让我自己想 让我先想想 我再想想 我再想一下 我先想想 我自己想 我自己想想 我自己来 我再试试 让我试试 再想想 再想一会儿 嗯，让我想想 别急 先别急 不急 别说 先别说 别讲 先别讲 不用讲，让我想想 别展示 先别展示 你别展示 还是别展示了 别告诉我 先别告诉我 别剧透 别放下 先别放下'),
  next: L('下一个 下一个问题 换一个 换个问题 换一个问题 再来一个 再问一个 再问我一个 问我一个 问我一个问题 问我别的'),
};
for (const [k, list] of Object.entries(cases)) test('短句：' + k, () => check(list, (x, o, s) => x === (k === 'hint' && o && !/提示|线索|hint/i.test(s) ? 'show' : k)))      // 征询之后说“不知道”就是要展示；明说要提示的还是给提示;
test('刚征询过：要 / 需要就展示，不用 / 不要就放下；没征询过，这些话不算指令', () => { for (const s of L('要 要啊 需要 需要吧 我要 嗯，要 yes')) assert.deepEqual(BOTH.map(o => intent(s, o)), [null, 'show'], s); for (const s of L('不用 不用了 不需要 不需要了 不要 不要了 不必了 没必要 no')) assert.deepEqual(BOTH.map(o => intent(s, o)), [null, 'skip'], s); });
test('答“不用展示”：刚征询过就是放下（“反之则放下”），没征询过只是让它别出声', () => { for (const s of L('不展示 不用展示 不要展示 不需要展示 不用直接展示 不用讲 不用告诉我')) assert.deepEqual([intent(s, false) === 'show', intent(s, true)], [false, 'skip'], s); });
test('只说了半句“说”“讲”：没征询过就不当成指令，说出去收不回来', () => { for (const s of ['说', '讲']) assert.deepEqual(BOTH.map(o => intent(s, o)), [null, 'show'], s); });
test('“好”“行”“嗯”说不清答的是哪一半，也可能是跟旁人说的：不替他决定', () => check([...L('好 好的 好啊 行 行吧 可以 嗯 嗯嗯 对 是的 都行 随便 前者 后者 第一个 OK 呃…… 啊 哦'), '', '  ', '。。。', null, undefined], k => k === null));
test('在答题、在自言自语、在跟旁人说：一律不当成指令', () => check(L([
  '展示误差 展示一下线性回归的例子 展示这个概念 展示什么 展示了什么 展示结果 数据展示 这个怎么展示出来 怎么展示 为什么展示 展示不了 展示还是放下 需要我直接展示吗',
  '因为误差会往回传 好像是权重变了 好像是 好像懂了 它会告诉我差多少 告诉网络误差 告诉他 告诉我误差怎么传 讲的是神经网络怎么学 讲讲误差 讲完了 讲过了 说错了 说完了 说不清 说什么 你说什么 你说得对 说明权重要改 说明一下 就是说 也就是说 比如说 解释不了 解释变量 直接传回去 直接影响',
  '答案和标注比较 答案是误差 答案对吗 我的答案是 我知道答案了 有答案了 答案写好了 不会过拟合 不会变 会 不是 不对 要更新权重 要误差 需要标注 需要更多数据 可以反向传播 不要过拟合 不用标注 不需要标注 没学过拟合 我学过 学过了',
  '不知道为什么它会这样 不知道对不对 我写好了 写好了 写完了 我画好了 我说完了 我讲完了 我好了 好了 好，马上来 马上来 马上 好，我写 我知道了 我懂了 想到了 我想到了 想起来了 快好了 还没写完 我还没说完 看这里 你看 你看我写的 帮我看看 什么意思 再说一遍 没听清 为什么',
  '算了不吃了 放下手机 放下手机就看得见 放下这支笔 把手机放下 算出来了 算误差 算法 过拟合 过程 过一遍 跳过连接 不管输入多大 以后就会收敛 回头看误差 放大 下一个节点 下一步 换一个权重 换个角度 展示手机给他看 告诉妈妈 给他讲讲 跟他说',
].join(' ')), k => k === null));
test('前面带了“不、别、怎么、为什么、等会儿”，无论如何都不展示', () => check(L('不要 不用 不 别 先别 先不 先不要 不需要 不必 不想 暂时不用 还没 没有 不能 请不要 麻烦别 你别 你先别 还是别 还是不 那就别 千万别 等会儿再 等我想好再 以后再 回头再 怎么 为什么 如何 能不能 谁').flatMap(p => L('展示 直接展示 展示给我看 直接告诉我 告诉我答案 直接说 说答案 讲 讲讲 讲解 解释一下 看答案 公布答案 揭晓 答案').flatMap(s => ['', '了', '吧', '。'].map(e => p + s + e))), k => k !== 'show'));
test('后面还有话，说的就是内容，不展示', () => check(L('展示 直接展示 告诉我 直接说 讲 讲讲 讲解 解释 解释一下 看答案 答案').flatMap(s => L('误差 的是误差 的 了什么 什么 怎么传 哪个 不了 不出来 过了 完了 给他 给网络 对不对 的话 一半 之前先等等').map(e => s + e)), k => k !== 'show'));
test('是他自己要讲、要展示，不是要你讲', () => check(L('我来 让我 让我来 我给你 我跟你 听我 你听我 我先 我自己 我 我再 我可以').flatMap(p => L('说 讲 讲讲 说说 说一下 解释 解释一下 展示一下').map(s => p + s)), k => k !== 'show'));
test('“我想说……”“还是说……”“讲好了”：他要开口、正在说、说完了，绝不能把答案说出去', () => { check(L('我想说 我要说 想说 我想讲讲 我想讲一下 我想说一下 我想解释一下 我要解释一下 还是说 说好了 讲好了 不会吧 你说呢 你说呢？ 那你说呢 你讲呢 你觉得呢'), k => k !== 'show'); for (const s of L('你说呢 你觉得呢')) assert.equal(intent(s, true), null, s); assert.deepEqual(L('可以说 可以解释').filter(s => intent(s) === 'show'), []); });
test('“要不……”“要不要展示……”还在犹豫，不是要', () => check(L('要不 要不要 要不要展示 要不要直接展示 要不要讲讲 要不要看答案'), k => k !== 'show'));
test('“不会”答的是“会不会跟着变”：没征询过就不当成求助，交给脑看', () => { assert.equal(intent('不会'), null); assert.equal(intent('不会。'), null); assert.equal(intent('我不会'), 'hint'); });
test('“算一下”“过一下”是在推，不是算了', () => check(L('算一下 算了一下 过一下'), k => k !== 'skip'));
test('要自己再想想的常见说法都认得', () => check(L('我想想 我想一想 好，我想想 嗯，我想想 等下 等会儿 等一会儿'), k => k === 'wait'));
test('照着征询那句话回答，都认得', () => { const f = (s, k) => k.includes(intent(s, true)) ? [] : [`${s}→${intent(s, true)}`]; assert.deepEqual([...L('行，展示吧 对，展示 好啊，展示吧 是的，展示').flatMap(s => f(s, ['show'])), ...L('先放下这个知识点 放下这个知识点 这个知识点先放下').flatMap(s => f(s, ['skip'])), ...L('不需要展示 不需要直接展示').flatMap(s => f(s, ['skip', 'wait'])), ...L('下一题 换一题').flatMap(s => f(s, ['next']))], []); });
test('长句子不在本地猜；去掉语气词以后什么都不剩的，只是在想', () => { check(['嗯那个我觉得还是麻烦你直接展示一下吧谢谢', '先放下这个然后我们再来看看别的那个问题'], k => k === null); for (const s of ['嗯', '呃……', '嗯，啊。', '', null]) assert.equal(bare(s), '', String(s)); assert.equal(bare('嗯，那就展示一下吧。'), '展示'); });
test('听写把口令写成同音字：只在刚征询过、整句就这两个字时才认', () => { for (const s of L('战士 战施。 占时 展是吧 直接战士')) assert.deepEqual([intent(s, true), intent(s)], ['show', null], s); for (const s of L('放夏 先放吓吧 访下')) assert.equal(intent(s, true), s === '访下' ? null : 'skip', s); for (const s of L('战士们 暂时 占时间 放下来看 反射 展示层 时间')) assert(!['show'].includes(intent(s, true)) || /展示/.test(s), s); });
test('跟旁边的人也会这么说的短话（“你说吧”“回头再说”）：刚征询过才当口令，平时交给模型看是跟谁说的', () => { for (const t of L('你说 你说吧 那你说')) assert.equal(intent(t), null, t); for (const t of L('以后再说 回头再说 下次再说 晚点再说 待会儿再说')) { assert.equal(intent(t), null, t); assert.equal(intent(t, true), 'skip', t); } });
test('肯定是跟导师说的，和听着像、其实是跟别人说的', () => {
  for (const t of L('喂喂喂 呜呜呜呜。 为为为 喂 你好 哈喽哈喽 有人吗 有人在吗 你在吗 你好，能听到我说话吗 你听得到吗 喂喂喂能听到吗 喂喂喂，听得见吗 能听见吗 听到没有 怎么没有声音啊 你为什么不理我 听不到你说话 导师，我不懂 导师你在吗 导师 我不懂 为什么？ hello')) assert.ok(sure(t), t);
  for (const t of L('你好你好，请进，坐吧 我晚点回去 为什么不去 喂，妈，我晚点回去 你听外面下雨了 我导师今天又骂我了 导师说明天下午开组会 导师我们组下午去 这个电视没有声音 我不懂他为什么生气 不懂这菜怎么做的 为什么不接电话呢你 你没听到我手机响吗 妈，你听得到我说话吗 老师听见我说话就生气 没人听见我的声音 妈我想学游泳')) assert.ok(!sure(t), t);
});
