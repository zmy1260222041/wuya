// 疯猴子：随机乱点、连击、反复切换、敲怪字符、画画、对着麦克风说话，模型和朗读也随机出毛病。裁判每 0.1 秒查一遍底线。
// 撞破底线就把那一串动作自动缩短，直到再少一步都撞不出来，然后写出复现步骤。思路来自 Bombadil：只写“什么时候都不许发生的事”，路子让机器去找。
//   node test/e2e/monkey.mjs                随机跑几轮，每次换种子
//   SEED=123 STEPS=200 node …               重跑某一轮
//   REPLAY='[…]' node …                     照着写出来的步骤重放；再加 SHRINK=120 就接着缩短
// 底线写在 REFEREE 里，动作写在 ACT 里。修好一个撞出来的毛病，就把缩短后的步骤加进 KNOWN，以后每次都先跑它
import { chromium, serve, jobs, shot } from './lib.mjs';
import { KNOWN } from './monkey-known.mjs'; import { WORLD } from './world.mjs';

const SEED = +process.env.SEED || Date.now() % 1e6 | 0, STEPS = +process.env.STEPS || 120, ROUNDS = +process.env.ROUNDS || 6, WIDE = +process.env.WIDE || 3, BUDGET = (+process.env.BUDGET || 50) * 1000, t00 = Date.now();
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/* ---------- 假的外面：中转、麦克风、朗读。怎么出毛病由动作决定，所以能一起缩短 ---------- */
const GAP = { kind: 'leap', nodes: ['N1', 'N2'], labels: ['一直问为什么', '不能再拆的事实'], doubt: 'x', sure: .9, derivable: true, answer: '反向调整', keys: ['反向调整'], ok: 'x', ask: '从「一直问为什么」到「不能再拆的事实」，中间怎么走？', hint: '要是只问一次，会停在哪？' };
const JUDGE = v => ({ verdict: v, say: '你说到「事实」了。', next: '那下一步先动哪一块？', command: false });
const sse = o => `data: ${JSON.stringify({ choices: [{ delta: { content: o.text || '', ...(o.call && { tool_calls: [{ index: 0, id: 'c' + Math.random(), type: 'function', function: { name: o.call, arguments: JSON.stringify(o.args) } }] }) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;
const MODEL = {
  话: () => sse({ text: '可以先从你最熟的那一块说起。你想先讲哪一处？' }), 无: () => sse({ text: '无' }), 全当旁人: q => sse({ text: /我觉得/.test(q) ? '答：好，接着说。' : '旁' }), 空: () => sse({ text: '' }), 记一笔: () => sse({ call: 'gap', args: GAP }), 指一下: () => sse({ call: 'point', args: { nodes: ['N1'] } }),
  还在想: () => sse({ call: 'judge', args: JUDGE('working') }), 说对一半: () => sse({ call: 'judge', args: JUDGE('partial') }), 想通了: () => sse({ call: 'judge', args: JUDGE('got') }), 在画别的: () => sse({ call: 'judge', args: JUDGE('other') }), 乱码: () => 'data: {"choices":[{"delta":{"content":"半', 太忙: () => 503, 太快: () => 429,
};
const VOICE = ['好的', '卡住', '报错', '没有声音可选'], PRIVATE = ['今天晚上吃什么呀', '快递到楼下了你去拿一下'], WORDS = [...PRIVATE, '我觉得就是把事情拆开', '你好能听到我说话吗', '我想学牛顿第一定律', '帮我看看这张图', '我不懂这个问题', '为什么', '下一个问题', '展示', '先放下'];
const ODD = ['😀👩‍👩‍👧‍👦', '‮反过来的字', '<img src=x onerror=alert(1)>', 'a'.repeat(600), '   ', '\u200b\u200b', '\\n\\t"\'`${1}', '𠮷野家 ﷽ ก็็็็', '0', '-1e999', '我'.repeat(80)];

/** 裁判：每 0.1 秒查一遍 */
const REFEREE = () => {
  window.__broke = []; navigator.sendBeacon = () => true;
  const broke = (rule, detail = '') => { if (!window.__broke.some(b => b[0] === rule)) window.__broke.push([rule, String(detail).slice(0, 300)]); };
  const seen = e => !!e && !e.hidden && e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0, $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)];
  // 屏幕上现在有哪几句话不是他自己说的。旧的一句淡掉不算回应，冒出新的一句才算
  const said = () => [...['#line .q', '#line .a', '#line .tip', '#toast span'].map($)].filter(e => seen(e) && !e.classList.contains('off') && !e.closest('[hidden]')).map(e => e.innerText.trim()).filter(Boolean);
  addEventListener('error', e => { if (e.message) broke('页面不许报错', e.message + ' ' + (e.filename || '').split('/').pop() + ':' + e.lineno); }); addEventListener('unhandledrejection', e => broke('页面不许报错', '没人接的失败：' + (e.reason?.stack || e.reason)));
  const old = console.error; console.error = (...a) => { broke('页面不许报错', a.map(x => x?.stack || x).join(' ')); old(...a); };
  let heard = null, offAt = 0, stuck = 0, mod = null, ears = null, last = '', hush = 0, hold = 0, dead = 0; import('/src/ai/audio.js').then(m => { ears = m; }); window.__sent = 0; const G = window.__gone = { 开对话: 0, 开口: 0, 听到: 0, 回应: 0, 出声: 0, 开设置: 0, 开画板: 0, 开菜单: 0 }, was = {}; const rise = (k, v) => { if (v && !was[k]) G[k]++; was[k] = v; }; window.__heard = t => { G.听到++; heard = heard ? { ...heard, t, last: performance.now() } : { t, was: said(), n: window.__spoke.length, quiet: 0, calls, last: performance.now() }; }; window.__quiet = () => !mod?.ai?.mouth?.speaking; window.__calm = () => !heard && !hush && !stuck && !owe; let calls = 0, owe = null;
  import('/src/main.js').then(m => { mod = m; const U = m.ai.ui; for (const k of ['caption', 'add', 'error']) { const f = U[k]?.bind(U); if (f) U[k] = (...a) => { if (heard && (k === 'add' ? a[0] : k === 'caption' && a[0] === 'ai' && a[2])) owe ||= { n: heard.n, quiet: 0, t: a.find(x => x?.length > 2) }; if (k !== 'caption' ? a[0] : a[0] === 'ai' && a[1]) calls++; return f(...a); }; } }).catch(() => { });
  setInterval(() => {
    if (!mod || $('#boardName')?.textContent === '无涯') { if (performance.now() > 15e3) broke('页面不许白屏', '15 秒还没打开'); return; }
    const now = performance.now(), on = $('#orb')?.getAttribute('aria-pressed') === 'true', D = all('dialog[open]'), st = mod?.ai?.st;
    rise('开口', window.__saying?.()); rise('开对话', on); rise('开设置', $('#dSet').open); rise('开画板', $('#dBoards').open); rise('开菜单', all('.menu').some(seen)); G.出声 = window.__spoke.length;
    // 1 白屏
    const c = $('#view'); if (!c || !c.width || !c.height || !seen(c) || !$('#boardName')?.textContent.trim() || !all('#wheel button, #wheel [role]').length) { if (++dead > 5) broke('页面不许白屏', $('#boardName')?.textContent); } else dead = 0;
    // 2 不许叠两份
    if (D.length > 1) broke('弹窗不许叠两份', D.map(d => d.id)); const ids = all('[id]').map(e => e.id), twice = ids.find((x, i) => ids.indexOf(x) !== i); if (twice) broke('同一个东西不许出现两份', '#' + twice);
    const M = all('.menu').filter(seen); if (M.length > 1) broke('菜单不许同时开两个', M.length); const H = all('dialog[open] h2, dialog[open] h3').filter(seen).map(e => e.innerText), hh = H.find((x, i) => H.indexOf(x) !== i); if (hh) broke('同一个东西不许出现两份', '设置里的“' + hh + '”');
    const W = [...['.q', '.a', '.u', '.tip'].map(s => $('#line ' + s)), $('#toast span')].filter(e => seen(e) && !e.classList.contains('off') && !e.closest('[hidden]')).map(e => e.innerText.trim()).filter(t => t.length > 5), ww = W.find((x, i) => W.indexOf(x) !== i); if (ww) broke('同一句话不许同时显示两遍', ww);
    // 3 露出程序的内脏
    const bad = /\bundefined\b|\bNaN\b|\[object |\bnull\b/.exec([$('#line'), $('#toast'), $('#setBody'), $('#status'), $('#ruler')].filter(Boolean).map(e => e.innerText).join(' ')); if (bad) broke('不许把程序内部的字露给用户', bad[0]);
    // 4 版面：不许横着撑出去；没有弹窗时画布正中点得到
    if (document.documentElement.scrollWidth > innerWidth + 1 || document.scrollingElement.scrollTop) broke('版面不许撑破或滚走', document.documentElement.scrollWidth + '>' + innerWidth);
    if (!D.length) { const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2); if (e && !e.closest('#stage, #line, #toast, #wheel, #ai, #ruler, #zoomMenu, #selbar, #typing, #lost, #empty, #top')) broke('不许有看不见的东西挡住画布', e.outerHTML.slice(0, 120)); }
    // 5 关掉就是关掉：一秒以后不许再收音、出声、发东西
    if (on) offAt = 0; else { offAt ||= now; if (now - offAt > 1000) { if (window.__live.size) broke('关掉对话后不许还在收音'); const x = window.__spoke.findLast(s => s[1] !== '能听到我说话吗？'); if (x?.[0] > offAt + 1000) broke('关掉对话后不许再出声', x[1]); if (window.__sent > offAt + 1000) broke('关掉对话后不许再发东西'); } heard = null; }
    // 6 说了话就要有回应：看得见或听得见，都算
    // 只数他没在说话的时间；接着又说了一句，之前欠着的不清零
    if (heard && on) { const S = said(); if (S.some(t => !heard.was.includes(t)) || window.__spoke.length > heard.n || calls > heard.calls && S.length) { heard = null; G.回应++; } else if (!D.length && !document.hidden && now - heard.last > 300) { heard.quiet += 100; if (heard.quiet > 8000) { broke('他说了话，导师必须有回应', '“' + heard.t + '”之后安静了 8 秒，屏幕上没有新的字，也没有出声'); heard = null; } } }
    // 答了就要念出来：系统朗读没毛病时，只写不念就是他说的“根本没听到声音”
    if (!on || window.__voice !== '好的' || heard?.quiet === 0 && window.__saying?.()) owe = null; if (owe) { if (window.__spoke.length > owe.n) owe = null; else if (!D.length && !document.hidden && !window.__saying?.() && (owe.quiet += 100) > 6000) { broke('写在屏幕上的回答必须念出来', owe.t); owe = null; } }
    // 7 不许一直转圈
    if (st === 'thinking' || st === 'connecting') { stuck ||= now; if (now - stuck > 25e3) broke('不许一直停在“在想”', st); } else stuck = 0;
    // 8 朗读坏了也不许把耳朵一直堵着
    const mute = on && !D.length && !window.__sounding() && ears?.hushed(); if (mute) { hush ||= now; if (now - hush > 5000) broke('没有声音时不许一直堵着耳朵', '已经 5 秒'); } else hush = 0;
    // 10 正打着字就不出小工具；选中的东西得真的在；没打字时不许藏着哪一段
    const TB = mod?.tools, ty = $('#typing'); if (TB) { if (ty && !ty.hidden && !$('#selbar').hidden) broke('打字时小工具要收起来'); if (TB.sel && !TB.cur && !TB.selObjs().length) broke('选中的东西已经没了，选框还在'); if (ty?.hidden && !TB.cur && mod.rnd.hidden) broke('没在打字，却藏着一段字'); }
    // 9 念不出来也有个头：一句最多等 8 秒（换一个声音再试），连着两句念不出就歇一分钟，不许一直“正要念”
    const wait = on && !window.__sounding() && mod?.ai?.mouth?.speaking; if (wait) { hold ||= now; if (now - hold > 18e3) broke('念不出来不许一直等着', '已经 18 秒'); } else hold = 0;
  }, 100);
};

/* ---------- 动作 ---------- */
const HIT = '#stage ~ * button, #stage ~ * [role=button], #stage ~ * select, dialog[open] input:not([type=file]), header button, dialog[open] button, dialog[open] summary, #wheel [role]';
const ACT = {
  点: async (p, a) => { const e = p.locator(a.sel).nth(a.i || 0); if (await e.isVisible().catch(() => false)) await e.click({ clickCount: 1, timeout: 400, force: !!a.force, noWaitAfter: true }).catch(() => { }); },
  连点: async (p, a) => { await p.evaluate(([s, i, n]) => { const e = document.querySelectorAll(s)[i]; for (let k = 0; k < n && e?.isConnected; k++) { const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (!top || !(e === top || e.contains(top) || top.contains(e) && top.tagName === 'LABEL')) break; e.click(); } }, [a.sel, a.i || 0, a.n]); },
  选: async (p, a) => { await p.evaluate(([s, i, v]) => { const e = document.querySelectorAll(s)[i]; if (e?.options?.length && e.checkVisibility()) { e.selectedIndex = v % e.options.length; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } }, [a.sel, a.i || 0, a.v]); },
  按键: async (p, a) => { await p.keyboard.press(a.key).catch(() => { }); },
  打字: async (p, a) => { await p.keyboard.insertText(a.text).catch(() => { }); },
  圈: async (p, a) => { await p.evaluate(async ([P, t]) => { (await import('/src/main.js')).tools.set('tool', 'lasso'); window.pen(P, t); }, [a.P, a.type]); if (a.then) await p.click(a.then, { timeout: 400 }).catch(() => { }); if (a.text) await p.keyboard.insertText(a.text); },
  画: async (p, a) => { await p.evaluate(([P, t]) => window.pen(P, t), [a.P, a.type]); },
  乱点画布: async (p, a) => { await p.mouse.click(a.x, a.y, { clickCount: a.n }).catch(() => { }); },
  滚: async (p, a) => { await p.mouse.move(a.x, a.y); if (a.zoom) await p.keyboard.down('Control'); await p.mouse.wheel(a.dx, a.dy); if (a.zoom) await p.keyboard.up('Control'); },
  拖: async (p, a) => { await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(a.x2, a.y2, { steps: 3 }); await p.mouse.up(); },
  转屏: async (p, a) => { await p.setViewportSize({ width: a.w, height: a.h }); },
  说: async (p, a) => { if (a.polite) await p.waitForFunction(() => window.__quiet?.() ?? true, null, { timeout: 6000, polling: 100 }).catch(() => { }); p.next = a.text; await p.evaluate(ms => window.__talk?.(ms), a.ms); await p.waitForTimeout(a.ms + (a.rest || 0)); },
  模型改成: async (p, a) => { p.model = a.v; }, 朗读改成: async (p, a) => { await p.evaluate(v => { window.__voice = v; }, a.v); }, 断网: async (p, a) => { p.down = a.v; }, 网速: async (p, a) => { p.lag = a.ms; },
  切走再回来: async p => { await p.evaluate(async () => { const set = v => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }; set(true); await new Promise(r => setTimeout(r, 60)); set(false); }); },
  等: async (p, a) => { await p.waitForTimeout(a.ms); },
};
const say = a => ({ 点: () => `点${a.name || a.sel}`, 连点: () => `连点 ${a.n} 下${a.name || a.sel}`, 选: () => `在${a.name || a.sel}里换一项`, 按键: () => `按 ${a.key}`, 打字: () => `敲入“${[...a.text].slice(0, 12).join('')}”`, 圈: () => `套选圈一下${a.then ? '，点' + { '#sType': '打字', '#sDup': '复制', '#sDel': '删除' }[a.then] : ''}${a.text ? '，敲入“' + [...a.text].slice(0, 8).join('') + '”' : ''}`, 画: () => `画一笔（${a.type}）`, 乱点画布: () => `在画布上点 ${a.n} 下`, 滚: () => (a.zoom ? '缩放' : '平移'), 拖: () => '拖一下', 转屏: () => `屏幕变成 ${a.w}×${a.h}`, 说: () => `${a.polite ? '等它说完，' : ''}对着麦克风说“${a.text}”`, 模型改成: () => `（模型这时回：${a.v}）`, 朗读改成: () => `（系统朗读这时：${a.v}）`, 断网: () => (a.v ? '（断网）' : '（恢复网络）'), 网速: () => `（网络延迟 ${a.ms} 毫秒）`, 切走再回来: () => '切走再回来', 等: () => `等 ${a.ms} 毫秒` })[a.k]();
/** 每一轮的脾气不一样：有的老在说话，有的专门连点，有的专门画。一直平均着来，难得连着撞到同一处 */
const MOODS = { 话痨: { 说: 30, 等: 22, 点: 10, 模型: 14, 朗读: 5, 网: 4, 画: 5 }, 手快: { 点: 70, 键: 12, 字: 8, 画: 4, 屏: 3 }, 画家: { 画: 45, 键: 12, 点: 18, 滚: 12, 拖: 6, 说: 5 }, 什么都来: { 点: 34, 说: 14, 等: 7, 模型: 6, 朗读: 3, 网: 4, 画: 9, 键: 8, 字: 5, 滚: 5, 拖: 2, 屏: 3 } };
const mood = seed => Object.keys(MOODS)[seed % 4];
/** 看看现在有什么能点，按这一轮的脾气挑一个 */
async function pick(p, r, w) {
  const of = L => L[Math.floor(r() * L.length)], { width: W, height: H } = p.viewportSize(), px = () => Math.round(20 + r() * (W - 40)), py = () => Math.round(20 + r() * (H - 40)); let x = r() * Object.values(w).reduce((a, b) => a + b), k = ''; for (const [n, v] of Object.entries(w)) { k = n; if ((x -= v) < 0) break; }
  if (k === '点') { const L = await p.evaluate(sel => { const A = [...document.querySelectorAll(sel)], out = []; A.forEach((e, i) => { if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return; const s = e.id ? '#' + e.id : sel; out.push({ sel: s, i: e.id ? 0 : i, tag: e.tagName, name: `“${(e.getAttribute('aria-label') || e.title || e.innerText || e.placeholder || e.id || '').trim().slice(0, 14)}”` }); }); return out; }, HIT); if (!L.length) return { k: '按键', key: 'Escape' }; const { tag, ...e } = of(L); return tag === 'SELECT' ? { k: '选', ...e, v: Math.floor(r() * 9) } : r() < .4 ? { k: '连点', ...e, n: 2 + Math.floor(r() * 4) } : { k: '点', ...e }; }
  if (k === '说') return { k: '说', text: of(WORDS), ms: 420, polite: r() < .75, rest: of([0, 800, 900, 1500]) }; if (k === '模型') return { k: '模型改成', v: of(Object.keys(MODEL)) }; if (k === '朗读') return { k: '朗读改成', v: of(VOICE) }; if (k === '网') return r() < .5 ? { k: '断网', v: r() < .4 } : { k: '网速', ms: of([0, 0, 300, 1500]) };
  if (k === '画' && r() < .45) { const X = px(), Y = py(), A = 30 + r() * 200, B = 20 + r() * 120, then = of(['', '#sType', '#sType', '#sDup', '#sDup', '#sDel']); return { k: '圈', type: of(['pen', 'touch', 'mouse']), P: Array.from({ length: 25 }, (_, i) => [Math.round(X + A * Math.cos(i / 4)), Math.round(Y + B * Math.sin(i / 4))]), then, text: then === '#sType' && r() < .8 ? of(['打在画布上', ...ODD]) : '' }; }
  if (k === '画') { const X = px(), Y = py(); return { k: '画', type: of(['pen', 'pen', 'touch', 'mouse']), P: Array.from({ length: 2 + Math.floor(r() * 8) }, (_, i) => [Math.round(X + i * 14 * (r() - .2)), Math.round(Y + i * 10 * (r() - .5))]) }; }
  if (k === '键') return r() < .25 ? { k: '乱点画布', x: px(), y: py(), n: 1 + Math.floor(r() * 3) } : { k: '按键', key: of(['Escape', 'Escape', 'Enter', 'Tab', 'Space', 'Control+z', 'Control+Shift+z', 'Delete', 'Backspace', 'ArrowDown', 'v', 'e']) }; if (k === '字') return { k: '打字', text: of(ODD) }; if (k === '滚') return { k: '滚', x: px(), y: py(), dx: Math.round((r() - .5) * 900), dy: Math.round((r() - .5) * 900), zoom: r() < .5 }; if (k === '拖') return { k: '拖', x: px(), y: py(), x2: px(), y2: py() };
  if (k === '屏') { if (r() < .4) return { k: '切走再回来' }; const [w, h] = of([[1180, 820], [820, 1180], [390, 844], [667, 375], [1440, 900]]); return { k: '转屏', w, h }; } return { k: '等', ms: of([300, 1200, 2500, 4000]) };
}

/* ---------- 跑 ---------- */
let srv, b; const PASS = 'd4'.repeat(16);
/** 开一页干净的，把 next() 给的动作一个个做完。返回撞破了哪条、做过哪些 */
export async function run(next, { settle = 0 } = {}) {
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, permissions: ['microphone'], locale: 'zh-CN', acceptDownloads: true, serviceWorkers: 'block' }), p = await ctx.newPage(), did = []; p.setDefaultTimeout(3000); p.model = '话'; p.lag = 0; ctx.on('page', q => { if (q !== p) q.close().catch(() => { }); }); p.on('dialog', d => d.dismiss().catch(() => { })); p.on('filechooser', () => { });
  await ctx.route('**/src/free.js', r => r.fulfill({ contentType: 'text/javascript', body: "export const FREE_URL = 'https://free.test';" }));
  await ctx.route(u => !u.href.startsWith(srv.url) && !/^(blob|data):/.test(u.href), async r => {
    const q = r.request(), u = new URL(q.url()), h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'x-should-retry, x-wuya-left', 'x-should-retry': 'false', 'x-wuya-left': '150' }, J = { ...h, 'content-type': 'application/json' }, model = p.model, fin = x => r.fulfill(x).catch(() => { }); if (q.method() === 'OPTIONS') return fin({ status: 204, headers: h }); if (u.pathname === '/v1/log') return fin({ status: 200, headers: J, body: '{"on":true}' }); if (process.env.TALKY) console.log('   ->', u.pathname, model, p.next || ''); if (p.down) return r.abort().catch(() => { });
    if (/transcribe|chat/.test(u.pathname)) await p.evaluate(() => { window.__sent = performance.now(); }).catch(() => { }); if (p.lag) await new Promise(k => setTimeout(k, p.lag)); if (u.pathname === '/v1/pass') return fin({ status: 200, headers: J, body: JSON.stringify({ id: PASS, left: 150, of: 200 }) });
    if (u.pathname === '/v1/transcribe') { const t = p.next || ''; p.next = ''; await fin({ status: 200, headers: J, body: JSON.stringify({ text: t }) }); if (t && !PRIVATE.includes(t)) await p.evaluate(t => window.__heard(t), t).catch(() => { }); return; }
    const his = /用户说：“([^”]*)”/.exec(q.postData() || '')?.[1] || '', x = his && !PRIVATE.reduce((s, w) => s.replaceAll(w, ''), his).trim() ? sse({ text: '旁' }) : MODEL[model](his); fin(typeof x === 'number' ? { status: x, headers: J, body: JSON.stringify({ error: { code: x === 503 ? 'free_busy' : 'free_fast', message: 'm' } }) } : { status: 200, headers: { ...h, 'content-type': 'text/event-stream' }, body: x });
  });
  await p.addInitScript(() => { if (!localStorage['wuya.cfg']) localStorage['wuya.cfg'] = JSON.stringify({ brain: 'free', voiceMode: 'stream', liveSeen: true }); }); await p.addInitScript(WORLD); await p.addInitScript(PEN); await p.addInitScript(REFEREE);
  const broke = () => p.evaluate(() => [window.__broke, window.__gone]).then(([a, g]) => (gone = g, a), () => []); let hit = [], gone = {};
  try {
    await p.goto(srv.url); await p.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯', null, { timeout: 12000 }).catch(() => { }); await p.waitForTimeout(250);
    for (let a; (a = await next(p, did.length)) && !(hit = await broke()).length;) { did.push(a); await ACT[a.k](p, a); if (process.env.TALKY) console.log('  ', say(a), JSON.stringify(await p.evaluate(async () => { const m = await import('/src/main.js'); return { on: document.getElementById('orb').ariaPressed, st: m.ai.st, 收音: window.__live.size, 音量: m.ai.mic?.level, 耳: !!m.ai.earsOn, 线: document.getElementById('line').innerText.slice(0, 60), 出声: window.__spoke.length, 念: m.ai.mouth?.speaking }; }))); await p.waitForTimeout(a.gap ?? 25); }
    // 收尾：把世界修好，等它把欠着的回应补上，再看刷新以后画的东西还在不在
    if (!hit.length) { let ok = 0; for (let t = 0; t < settle && ok < 6 && !(hit = await broke()).length; t += 250) { await p.waitForTimeout(250); ok = await p.evaluate(() => window.__calm()).catch(() => true) ? ok + 1 : 0; } }
    if (!hit.length && !settle) hit = await broke(); if (!hit.length) { const now = () => p.evaluate(async () => { const m = await import('/src/main.js'); return [document.getElementById('boardName').textContent, m.board.objs.length]; }).catch(() => null), a = await now(); await p.waitForTimeout(900); const a2 = await now(); await p.reload(); await p.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯', null, { timeout: 12000 }).catch(() => { }); await p.waitForTimeout(250); const z = await now(); if (a && String(a) === String(a2) && String(a) !== String(z)) hit = [['刷新以后画的东西不许丢', `${a} → ${z}`]]; }
    if (hit.length) await p.screenshot({ path: shot('monkey') }).catch(() => { });
  } catch (e) { hit = [['页面不许卡死', e.message.split('\n')[0]]]; }
  await ctx.close().catch(() => { }); return { hit, did, gone };
}
const PEN = () => { window.pen = (P, type = 'pen', id = 7) => { const el = document.getElementById('stage'), ev = (n, x, y, p) => el.dispatchEvent(new PointerEvent(n, { pointerId: id, pointerType: type, clientX: x, clientY: y, pressure: p, button: n === 'pointermove' ? -1 : 0, buttons: n === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, isPrimary: true })); ev('pointerdown', ...P[0], .4); for (const q of P.slice(1)) ev('pointermove', ...q, .5); ev('pointerup', ...P.at(-1), 0); }; };
const replay = (L, o) => { const q = [...L]; return run(async () => q.shift(), { settle: 18e3, ...o }); };
/** 缩短：先成片地去掉，再一步一步去掉，去掉以后还撞得破同一条就留短的 */
export async function shrink(L, rule, until) {
  const same = async C => (await replay(C)).hit.some(h => h[0] === rule); let n = 2, tries = 0;
  while (L.length > 1 && Date.now() < until) { const size = Math.max(1, Math.ceil(L.length / n)), C = []; for (let i = 0; i < L.length; i += size) C.push([...L.slice(0, i), ...L.slice(i + size)]); let won = null; for (let i = 0; i < C.length && !won && Date.now() < until; i += WIDE) { const G = C.slice(i, i + WIDE), R = await Promise.all(G.map(same)); tries += G.length; const k = R.indexOf(true); if (k >= 0) won = G[k]; } if (won) { L = won; n = Math.max(2, n - 1); } else if (size === 1) break; else n = Math.min(L.length, n * 2); }
  return { L, tries };
}
const show = L => L.map((a, i) => `     ${i + 1}. ${say(a)}`).join('\n');

if (process.argv[1] === new URL(import.meta.url).pathname) {
  srv = await serve(false); b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] }); const bad = [];
  if (process.env.REPLAY) { const L = JSON.parse(process.env.REPLAY), { hit } = await replay(L); console.log(show(L)); console.log(hit.length ? '撞破：' + hit.map(h => h.join('｜')).join('；') : '没有撞破'); if (hit.length) { bad.push(hit[0][0]); if (process.env.SHRINK) { const r = await shrink(L, hit[0][0], Date.now() + +process.env.SHRINK * 1000); console.log(`试了 ${r.tries} 次，缩到 ${r.L.length} 步：\n${show(r.L)}\n     REPLAY='${JSON.stringify(r.L)}'`); } } }
  else {
    // 先考以前撞出来的
    await jobs(KNOWN.map(k => async () => { const { hit } = await replay(k.steps); if (hit.length) { bad.push(k.name); console.log(`不通过 老毛病又犯了：${k.name}\n     ${hit.map(h => h.join('｜')).join('；')}`); } else console.log('ok 老毛病：' + k.name); }), WIDE);
    const found = new Map(), sum = {}; let steps = 0; await jobs(Array.from({ length: ROUNDS }, (_, i) => async () => {
      if (Date.now() - t00 > BUDGET) return; const seed = SEED + i, r = mulberry(seed), end = Date.now() + BUDGET * .55, { hit, did, gone } = await run(async (p, n) => (n < STEPS && Date.now() < end ? n === 0 && r() < .75 ? { k: '点', sel: '#orb', name: '“实时对话”', gap: 400 } : { ...await pick(p, r, MOODS[mood(seed)]), gap: Math.floor(r() * r() * 160) } : null), { settle: 18e3 }); steps += did.length; for (const k in gone) sum[k] = (sum[k] || 0) + gone[k]; const L = did.map(({ ...a }) => a);
      if (!hit.length) return console.log(`ok 种子 ${seed}（${mood(seed)}）：乱来 ${did.length} 步，底线都守住了`); for (const [rule, why] of hit) if (!found.has(rule) || found.get(rule).L.length > L.length) found.set(rule, { L, why, seed });
    }), WIDE);
    for (const [rule, f] of found) { bad.push(rule); const { L, tries } = await shrink(f.L, rule, Date.now() + (+process.env.SHRINK || 60) * 1000); console.log(`不通过 ${rule}（种子 ${f.seed}）\n     ${f.why}\n     ${f.L.length} 步，试了 ${tries} 次，缩到 ${L.length} 步：\n${show(L)}\n     REPLAY='${JSON.stringify(L)}'`); }
    console.log(`一共乱来 ${steps} 步，走到：${Object.entries(sum).map(([k, v]) => k + ' ' + v).join('，')}`); for (const k of ['开对话', '听到', '出声', '开设置', '开画板']) if (!process.env.SEED && !sum[k]) { bad.push('没走到' + k); console.log('不通过 猴子一次都没走到“' + k + '”，这个绿灯不算数'); }
  }
  await b.close(); srv.close(); if (bad.length) process.exitCode = 1; console.log(bad.length ? `${bad.length} 处不通过` : 'monkey ok');
}
