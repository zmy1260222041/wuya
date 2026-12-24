// 界面不互相压住、窄屏按钮都点得到、对话框不误关。每个 job 对应一条修过的问题；检查不中断，一次把坏的都列出来，有坏的就以非零退出。
import { open, shot } from './lib.mjs';
const cfg = (o = {}) => new Function(`if (!localStorage.getItem('wuya.cfg')) localStorage.setItem('wuya.cfg', '${JSON.stringify({ keys: { gemini: 'k' }, brain: 'gemini', voiceMode: 'stream', liveSeen: true, ...o })}')`);
const LONG = '过拟合是模型把训练数据里的细节和偶然的噪声也一起记住了，所以在见过的题上表现很好，换成没见过的新题就明显变差。常见的办法有三种：增加更多样的数据、把模型变简单一些、训练到一半就提前停下来。你可以想想，这几种办法各自改变了图上的哪一个环节呢？请写在旁边。';
/** 页面里的量具：$b 可见才有框；$t 选择器命中的每个元素有多大比例点得到；$cut 几个框里压在一起的对子 */
const TOOLS = async () => {
  window.$m = await import('/src/main.js'); const { screenBox } = await import('/src/camera.js'), { makeText } = await import('/src/text.js');
  window.$vis = e => !!e && !e.closest('[hidden]') && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
  window.$b = s => { const e = document.querySelector(s); if (!$vis(e)) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
  window.$t = s => [...document.querySelectorAll(s)].filter($vis).map(e => { const r = e.getBoundingClientRect(); let n = 0, N = 0; for (let x = r.left + 2; x < r.right; x += 4) for (let y = r.top + 2; y < r.bottom; y += 4) { N++; n += e.contains(document.elementFromPoint(x, y)); } return [e.textContent.trim() || e.id || e.className, n / N]; });
  window.$tool = () => [...document.querySelectorAll('#wheel .slot span')].filter(e => { const r = e.getBoundingClientRect(); return !e.parentNode.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }).length;
  window.$cut = o => { const K = Object.entries(o).filter(x => x[1]); return K.flatMap(([a, p], i) => K.slice(i + 1).filter(([, q]) => Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 2 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 2).map(([b]) => a + '压' + b)).join('、'); };
  window.$words = L => $m.board.do({ add: L.map(([x, y, s]) => makeText($m.cam.world(x, y), 1, s, { c: 'ink', fs: 26 })) });
};
const until = async (p, f, a, what, ms = 6000) => { const h = await p.waitForFunction(f, a, { timeout: ms, polling: 60 }).catch(() => { throw new Error('等不到：' + what); }); return h.jsonValue(); };
const mid = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], box = (p, s) => p.evaluate(s => $b(s), s), tap = async (p, s) => p.touchscreen.tap(...mid(await until(p, s => $b(s), s, s + ' 没出现')));
const brain = (p, r) => p.evaluate(r => { window.__brain = async () => { await new Promise(k => setTimeout(k, 60)); return { text: '', calls: [], ...r }; }; }, r), pen = (p, P) => p.evaluate(P => window.pen(P), P);
const blank = async (p, L) => { await tap(p, '#toast button'); await until(p, () => $m.board.objs.length === 0 && $vis(document.getElementById('empty')), null, '新画板'); if (L) await p.evaluate(L => $words(L), L); };
const say = async (p, r, t) => { await brain(p, r); await p.keyboard.press('Enter'); await p.fill('#ask', t); await p.press('#ask', 'Enter'); };
const only = process.argv.slice(2);
const job = async (name, w, h, c, f) => {
  if (only.length && !only.some(o => name.startsWith(o))) return; const t = await open({ init: cfg(c), w, h }), bad = [], ck = (ok, m) => { if (!ok) bad.push(m); };
  try { await t.page.evaluate(TOOLS); await f(t.page, ck); } catch (e) { bad.push(e.message.split('\n')[0] + (e.stack || '').split('\n').filter(l => /fix-ui/.test(l))[0]); }
  if (bad.length) await t.page.screenshot({ path: shot('fix-' + name) }).catch(() => { }); bad.push(...t.errs); if (bad.length) process.exitCode = 1; console.log(name, bad.length ? '坏 ' + bad.join('\n   ') : 'ok'); await t.close();
};
const J = [
  // 缩放菜单不被提示条、那一行字盖住，也不碰对话按钮
  ...[[1180, 820, 0], [820, 1180, 1], [400, 820, 1]].map(([w, h, say]) => ['menu-' + w, w, h, { hear: false }, async (p, ck) => {
    if (say) { await blank(p, [[w / 2 - 60, 300, '监督学习']]); await brain(p, {}); await tap(p, '#orb'); await until(p, () => $b('#line .tip'), null, '那一行字'); } await tap(p, '#rulerC'); await until(p, () => $b('#zoomMenu'), null, '缩放菜单');
    for (const [n, k] of await p.evaluate(() => $t('#zoomMenu button'))) ck(k > .9, `“${n}”只有 ${Math.round(k * 100)}% 点得到`); ck(!await p.evaluate(() => $cut({ 菜单: $b('#zoomMenu'), 对话按钮: $b('#orb') })), '菜单压着对话按钮'); }]),
  // 点对话框自己的边、从输入框拖到外面都不关；点外面才关
  ['dialog', 1180, 820, {}, async (p, ck) => {
    for (const [s, b, at] of [['#dSet', '#bSet', d => [d[0] + 12, d[1] + 300]], ['#dBoards', '#bBoards', d => [mid(d)[0], d[3] - 10]]]) { await tap(p, b); await until(p, s => $b(s), s, s); const d = await box(p, s); await p.touchscreen.tap(...at(d)); await p.waitForTimeout(120); ck(await box(p, s), s + ' 点边上的空白就关了'); if (!await box(p, s)) continue; await p.touchscreen.tap(d[0] - 60, mid(d)[1]); ck(await until(p, s => !$b(s), s, s + ' 点外面关掉').catch(() => false), s + ' 点外面关不掉'); }
    await tap(p, '#bSet'); const d = await until(p, () => $b('#dSet'), null, '设置'), k = mid(await box(p, '#setBody input[type=password]')); await p.mouse.move(...k); await p.mouse.down(); await p.mouse.move(d[0] + 40, k[1], { steps: 3 }); await p.mouse.move(d[0] - 60, k[1], { steps: 3 }); await p.mouse.up(); await p.waitForTimeout(120); ck(await box(p, '#dSet'), '从输入框拖到外面松手就关了'); }],
  // 画面挪空就给回去的路：挪了不到半屏停住、在空处点“100%”，都要出现
  ['lost', 820, 1180, {}, async (p, ck) => {
    await blank(p, [[300, 330, '监督学习'], [500, 330, '神经网络']]); const fresh = () => p.evaluate(() => new Promise(ok => $m.rnd.whenFresh(() => setTimeout(ok, 300)))), see = m => until(p, () => $b('#lost'), null, '', 2500).then(() => 1, () => ck(0, m + '，没有出现“点这里回去”'));
    await fresh(); await p.mouse.move(500, 700); await p.mouse.wheel(0, 560); await until(p, () => $m.board.objs.every(o => $m.cam.sy(o.y, o.yl) < -20), null, '挪空'); await see('挪了不到半屏'); await p.evaluate(() => { $m.cam.x += 5000; $m.cam.z = 1.2; $m.rnd.touch(); }); await fresh(); await see('放大着停在空处'); await tap(p, '#rulerC'); await p.click('[data-z=one]'); await until(p, () => $m.cam.z === 1, null, '回到 100%'); await p.waitForTimeout(60); await see('在空处点“100%”'); }],
  // 窄屏：回去的按钮不压工具环，也不被提示条压；长回答看得全；存不上的提示不压设置图标
  ...[[320, 1180], [400, 820]].map(([w, h]) => ['phone-' + w, w, h, { hear: false }, async (p, ck) => {
    await brain(p, {}); await tap(p, '#orb'); await until(p, () => $b('#line .tip'), null, '那一行字'); await p.evaluate(() => { $m.cam.x += $m.cam.w * 5 / $m.cam.z; $m.rnd.lastMove = 0; $m.rnd.touch(); }); await until(p, () => $b('#lost'), null, '回去的按钮'); ck(!await p.evaluate(() => $tool()), '回去的按钮压住了工具环'); ck((await p.evaluate(() => $t('#lost')))[0][1] > .9, '回去的按钮点不到');
    await say(p, { text: LONG }, '过拟合是什么意思'); await until(p, () => /写在旁边。(AI 生成)?$/.test($b('#line .a') && document.querySelector('#line .a').textContent), null, '长回答'); const [a, b, c] = await p.evaluate(() => { const e = $b('#line .a'); return [e[1], e[3], innerHeight]; }); ck(a >= 0 && b <= c, `长回答出屏：${a} 到 ${b}，屏高 ${c}`);
    await p.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('disk', 'UnknownError'); }; $m.board.do({ add: [] }); $words([[200, 500, '甲']]); }); const [t, g] = await until(p, () => { const s = document.getElementById('saved'), r = document.createRange(); if (!/保存失败/.test(s.textContent)) return null; r.selectNodeContents(s); return [r.getBoundingClientRect().right, document.querySelector('#bSet svg').getBoundingClientRect().left]; }, null, '保存失败', 9000); if (w < 400) ck(t <= g, `“保存失败”压住设置图标 ${Math.round(t - g)}px`); }]),
  // 画板菜单每项够大，再点“…”是收起而不是删除；设置滚到底关闭还在，往回 Tab 的焦点不躲在标题栏后面
  ['card', 400, 820, {}, async (p, ck) => {
    await tap(p, '#bBoards'); await tap(p, '#boards .more'); await until(p, () => $b('#boards .menu:not([hidden])'), null, '菜单'); ck(await p.evaluate(() => [...document.querySelectorAll('#boards .menu:not([hidden]) button')].every(b => b.getBoundingClientRect().height >= 44)), '菜单项不到 44 高'); ck((await p.evaluate(() => $t('#boards .more')))[0][1] > .95, '“…”被菜单里的“删除”盖住'); await p.evaluate(() => document.getElementById('dBoards').close());
    await tap(p, '#bSet'); await until(p, () => $b('#dSet'), null, '设置'); await p.evaluate(() => { document.getElementById('dSet').scrollTop = 1e4; }); ck((await p.evaluate(() => $t('#dSet .x')))[0][1] > .95, '滚到底，关闭按钮不见了');
    await p.focus('#dSet summary:last-of-type'); for (let i = 0; i < 24; i++) { await p.keyboard.press('Shift+Tab'); const r = await p.evaluate(() => { const a = document.activeElement, r = a.getBoundingClientRect(); return a.closest('#setBody') && !a.contains(document.elementFromPoint(r.x + r.width / 2, r.top + 3)) && a.textContent.slice(0, 8); }); if (r) { ck(0, `焦点“${r}”躲在标题栏后面`); break; } } }],
];
// 四核上一次开六个页面；全开会互相拖慢
await Promise.all(Array.from({ length: 6 }, async () => { while (J.length) await job(...J.shift()); }));
