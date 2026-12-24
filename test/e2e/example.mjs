// 第一次打开看到的示例：图画对了、提示说得对、先记好的那一问问得出来。以前那张示例（old-example.json）没动过的换成现在这张，动过的一笔都不能丢。
import fs from 'node:fs'; import assert from 'node:assert'; import { open, jobs, shot } from './lib.mjs';
const OLD = () => JSON.parse(fs.readFileSync(new URL('old-example.json', import.meta.url), 'utf8')), WAS = '示例：天空为什么是蓝的', NOW = '示例：什么是第一性原理', bad = [];
const init = () => { if (!localStorage.getItem('wuya.cfg')) localStorage.setItem('wuya.cfg', JSON.stringify({ keys: { gemini: 'k' }, brain: 'gemini', voiceMode: 'stream', liveSeen: true, pen: true, hear: false, voiceOn: false })); };
/** claude.ai 的云端：重新打开后还在 */
const cloud = () => {
  const D = new Map(JSON.parse(sessionStorage.D || '[]')), cp = v => JSON.parse(JSON.stringify(v)), go = async f => { await 0; const r = f(); sessionStorage.D = JSON.stringify([...D]); return r; }, mix = (a, b) => { for (const k in b) if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) mix(a[k] ??= {}, b[k]); else a[k] = b[k]; return a; };
  const snap = k => { const v = D.get(k); return { exists: !!v, data: () => v && cp(v), metadata: { fromCache: false } }; };
  const doc = k => ({ get: () => go(() => snap(k)), set: d => (d = cp(d), go(() => { D.set(k, d); })), update: d => (d = cp(d), go(() => { if (!D.has(k)) throw { code: 'invalid_argument' }; D.set(k, mix(cp(D.get(k)), d)); })), delete: () => go(() => { D.delete(k); }), collection: n => col(k + '/' + n) });
  const col = path => { const q = (F, O, N) => ({ where: (f, _, v) => q([...F, [f, v]], O, N), orderBy: f => q(F, f, N), limit: n => q(F, O, n), get: () => go(() => { let L = [...D.keys()].filter(k => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/')); for (const [f, v] of F) L = L.filter(k => D.get(k)[f] > v); L.sort((a, b) => (D.get(a)[O] < D.get(b)[O] ? -1 : 1)); return { docs: L.slice(0, N).map(snap), metadata: { fromCache: false } }; }) }); return { doc: id => doc(path + '/' + id), ...q([], null, 1e3) }; };
  window.claude = { use: async n => (n === 'db' ? { collection: col } : n === 'user' ? { id: async () => 'u' } : null) };
};
const page = async (name, f, inClaude) => {
  const t = await open({ init: new Function(`(${init})(); ${inClaude ? `(${cloud})();` : ''}`), stub: inClaude ? false : 'force' }), p = t.page, M = (f, a) => p.evaluate(new Function('a', `return import('/src/main.js').then(m => (${f})(m, a))`), a);
  const until = async (f, what) => { for (let i = 0; i < 120; i++) { if (await f()) return; await p.waitForTimeout(50); } throw new Error('没等到：' + what); }, now = () => M('m => ({ name: document.getElementById("boardName").textContent, n: m.board.objs.length, texts: m.board.objs.filter(o => o.k === "text").map(o => o.text), gaps: m.ai.tutor.gaps })');
  const back = async () => { await p.waitForTimeout(inClaude ? 3200 : 1600); await p.reload(); await until(() => p.evaluate(() => document.getElementById('boardName').textContent !== '无涯'), '重新打开'); await p.waitForTimeout(500); };      // 1 秒后才记成下次要打开的；云端攒 1.5 秒才存
  /** 把以前那张放进来，像上个版本留下的那样 */
  const old = async (edit = d => d) => { const d = OLD(); edit(d); await p.setInputFiles('#fImport', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(d)) }); await until(async () => (await now()).name === d.name, '旧的那张'); };
  try { await f({ p, M, now, back, old, until, toast: () => p.evaluate(() => { const e = document.getElementById('toast'); return e.hidden ? '' : e.innerText; }) }); if (t.errs.length) throw new Error(t.errs.join('\n')); console.log('ok', name); } catch (e) { bad.push(name); console.log('不通过', name, '\n     ', e.message.split('\n').slice(0, 6).join('\n      ')); await p.screenshot({ path: shot('example') }).catch(() => { }); } t.errs.length = 0; await t.close();
};
const same = (a, b) => assert.deepEqual([a.name, a.n], b);
await jobs([
  () => page('第一次打开：图、连线、提示、先记好的那一问', async ({ p, M, now, until, toast }) => {
    const s = await now(); same(s, [NOW, 33]); assert.match(await toast(), /“造电池”下的圈，里面还有两层/); const { DEMO, P } = await M(`async m => { const { DEMO } = await import('/src/demo.js'), P = m.perc.analyse(); return { DEMO, P: { text: m.perc.describe(), n: Object.fromEntries([...P.nodes.values()].flatMap(n => n.objs.filter(o => o.text).map(o => [o.text, n.id]))) } }; }`);
    const E = (a, b) => assert(P.text.includes(`${P.n[a]}→${P.n[b]}`), `${a} → ${b} 没认出来`), C = '第一性原理'; E('一直问为什么', '不能再拆的事实'); E('不能再拆的事实', C); E('不照着别人做', C); E('例子：造电池', C); E(C, '新的做法'); E(C, '代价：很费脑子'); E('电池组卖 600 美元', '差的钱花在哪？'); assert(P.text.includes(`位于 ${P.n['例子：造电池']} 处的更深一层`), '第二层不在“造电池”里'); assert(P.text.includes(`位于 ${P.n['差的钱花在哪？']} 处的更深一层`), '第三层');
    assert.equal(s.gaps.length, 1); const [g] = s.gaps; for (const k of ['ask', 'hint']) assert.equal(g[k], DEMO.gap[k], '写好的问法被当成泄底换掉了'); assert.equal(g.state, 'held'); await p.click('#orb'); await until(async () => await p.evaluate(() => document.querySelector('#line .q').textContent.replace(/AI 生成$/, '')) === DEMO.gap.ask, '第一问'); assert.equal(await p.evaluate(() => (window.__calls || []).length), 0, '不用看图就有得问');
  }),
  ...[false, true].map(c => () => page((c ? 'claude.ai 里' : '网页') + '：以前那张没动过，换成现在这张，再打开还是现在这张', async ({ p, now, back, old, toast }) => {
    await old(); same(await now(), [WAS, 32]); await back(); const s = await now(); same(s, [NOW, 33]); assert(!s.texts.some(t => /天空|瑞利/.test(t))); assert.equal(s.gaps.length, 1); assert.match(await toast(), /造电池|先装再画/); await back(); same(await now(), [NOW, 33]); await p.click('#bBoards'); await p.waitForTimeout(400); assert(!/天空/.test(await p.innerText('#boards')), '列表里还有旧的');
  }, c)),
  () => page('挪过最深处的一笔：不换', async ({ now, back, old }) => { await old(d => { const o = d.objs.reduce((a, b) => (b.s < a.s ? b : a)); o.x += o.s * 3; }); await back(); same(await now(), [WAS, 32]); }),
  () => page('添过一笔、擦过一笔：不换', async ({ p, now, back, old }) => { await old(); await p.evaluate(() => window.pen([[500, 600], [560, 608], [640, 600]])); await back(); same(await now(), [WAS, 33]); await old(d => { d.objs.pop(); }); await back(); same(await now(), [WAS, 31]); }),
  () => page('只擦短了一条线的一头：不换', async ({ now, back, old }) => {      // 擦短以后点数可能一个不少
    await old(d => { const o = d.objs.find(o => o.k === 'ink' && o.s === 1), f = new Float32Array(new Uint8Array(Buffer.from(o.pts, 'base64')).buffer); f[0] += 12; f[1] += 3; o.pts = Buffer.from(f.buffer).toString('base64'); }); await back(); same(await now(), [WAS, 32]);
  }),
  () => page('旧版的窗口后关，把旧名字和旧问题写了回来：改回来，新画的一笔也还在', async ({ p, now, back, old }) => {
    await old(); await back(); same(await now(), [NOW, 33]); await p.evaluate(() => window.pen([[500, 600], [560, 608], [640, 600]])); await p.waitForTimeout(400); const put = `new Promise((ok, no) => { const r = indexedDB.open('wuya'); r.onsuccess = () => { const t = r.result.transaction('boards', 'readwrite'), O = t.objectStore('boards'), g = O.getAll(); g.onsuccess = () => { const b = g.result.find(b => b.name === '${NOW}'); O.put({ ...b, name: '${WAS}', ai: JSON.stringify({ tutor: { gaps: [{ id: 'G1', kind: 'leap', nodes: [{ objs: ['zz1'] }, { objs: ['zz2'] }], labels: ['瑞利散射', '天空是蓝的'], answer: '散射', keys: [], sure: 1, state: 'held', rung: 0 }] } }) }); }; t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = no; }; })`;
    await p.goto(new URL('privacy.html', p.url()).href); await p.evaluate(put); await p.goto(new URL('./', p.url()).href); await p.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯'); await p.waitForTimeout(500); const s = await now(); same(s, [NOW, 34]); assert.equal(s.gaps.length, 1); assert.equal(s.gaps[0].labels[0], '不能再拆的事实');
  }),
  () => page('改过名字：不换', async ({ now, back, old }) => { await old(d => { d.name = '我的天空'; }); await back(); same(await now(), ['我的天空', 32]); }),
  () => page('导师问过：不换，记录还在', async ({ M, p, now, back, old }) => { await old(); await M(`m => { const [a, b] = m.board.objs; m.ai.tutor.load({ gaps: [{ id: 'G1', kind: 'leap', nodes: [{ objs: [a.id] }, { objs: [b.id] }], labels: ['甲', '乙'], answer: '散射', keys: [], ok: '', derivable: true, sure: 1, at: 1, state: 'parked', rung: 1, tries: 0, miss: 0, ask: '？', hint: '？？' }] }); }`); await p.evaluate(() => dispatchEvent(new Event('pagehide'))); await back(); const s = await now(); same(s, [WAS, 32]); assert.equal(s.gaps[0]?.state, 'parked'); }),
], 3);
console.log(bad.length ? `${bad.length} 处不通过` : 'example ok'); process.exit(bad.length ? 1 : 0);
