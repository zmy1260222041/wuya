// 让导师那一套（真的画布结构、观察、编排）在 Node 里跑起来：只有画图、截图、网络和钟是假的。
const ctx = () => new Proxy({ measureText: t => ({ width: [...t].reduce((n, c) => n + (c > '\xff' ? 19 : 10), 0) }) }, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() { } })), set: () => true });
let hidden = false;      // 切到后台、回来：和浏览器一样发 visibilitychange
globalThis.document = Object.defineProperty(Object.assign(new EventTarget(), { activeElement: null, createElement: () => ({ width: 1, height: 1, getContext: ctx, toDataURL: () => 'data:image/jpeg;base64,AAAA' }) }), 'hidden', { get: () => hidden, set: v => { if (hidden !== v) { hidden = v; document.dispatchEvent(new Event('visibilitychange')); } } });
globalThis.matchMedia ??= () => ({ matches: true, addEventListener() { } }); globalThis.Path2D ??= class { moveTo() { } lineTo() { } quadraticCurveTo() { } closePath() { } arc() { } };

/* ---------- 假的钟：25 秒、3 分钟都不用真等。到点的计时器按先后触发，每触发一个就让排着的 Promise 全跑完 ---------- */
let T = 1e6, tid = 0; const timers = new Map(), D0 = Date.now(), breath = setImmediate, turn = () => new Promise(r => breath(r));
const arm = (f, ms, every, a) => { const id = ++tid; timers.set(id, { id, at: T + Math.max(1, +ms || 0), every: every && Math.max(1, +ms || 0), f: () => f(...a) }); return id; };
globalThis.setTimeout = (f, ms, ...a) => arm(f, ms, 0, a); globalThis.setInterval = (f, ms, ...a) => arm(f, ms, 1, a); globalThis.clearTimeout = globalThis.clearInterval = id => { timers.delete(id); };
performance.now = () => T; Date.now = () => D0 + T;
export const now = () => T;
/** 往前拨 ms 毫秒 */
export async function go(ms = 0) {
  const end = T + ms; await turn();
  for (;;) { let n = null; for (const t of timers.values()) if (t.at <= end && (!n || t.at < n.at || t.at === n.at && t.id < n.id)) n = t; if (!n) break; T = Math.max(T, n.at); if (n.every) n.at = T + n.every; else timers.delete(n.id); n.f(); await turn(); }
  T = Math.max(T, end); await turn();
}
/** 拨到 f() 成立，返回过了多少毫秒；ms 毫秒内没等到就报错 */
export async function until(f, ms = 5000, what = f) { const t0 = T; await turn(); while (!f()) { if (T - t0 >= ms) throw new Error(`${ms / 1000} 秒内没等到：${what}`); await go(50); } return T - t0; }
/** 拨着钟等一个 Promise 有结果 */
export async function run(p, ms = 60e3) { let on = true, ok, v; Promise.resolve(p).then(x => { on = false; ok = true; v = x; }, e => { on = false; v = e; }); await until(() => !on, ms, '这件事办完'); if (!ok) throw v; return v; }

const { Board, makeInk } = await import('../src/board.js'), { Camera } = await import('../src/camera.js'), { Perceiver } = await import('../src/ai/perceive.js'), { Layer } = await import('../src/ai/layer.js');
const { makeText } = await import('../src/text.js'), { Assistant } = await import('../src/ai/session.js'), { sentencer } = await import('../src/ai/audio.js');

let made = [];
/** 一块画着三个词的画板 + 接好假模型的导师。R.reply：一次请求返回什么（函数或对象：text 正文、calls 工具、early 先到的工具、error 出错），R.ms：多久才回；mouthMs：念一句要多久；ends：耳朵自己会断句（中转听写、设备上听写都是），不会的是浏览器自带的听写 */
export function rig({ words = [['监督学习', 330, 300], ['神经网络', 660, 300], ['过拟合', 660, 500]], mouthMs = 0, mouth = true, ends = false } = {}) {
  const board = new Board(), cam = new Camera({ w: 1180, h: 820, x: 590, y: 410 }), layer = new Layer(board, cam, { touch() { }, dpr: 1 }), perc = new Perceiver(board, cam);
  const R = { board, cam, layer, perc, calls: [], out: [], scr: { q: '', a: '', u: '' }, spoken: [], caps: [], errors: [], asked: [], states: [], flown: [], asides: 0, rushes: 0, mutes: 0, turns: [], pen: false, away: false, on: false, reply: {}, ms: 5, words: {} };
  /** 他看得到、听得到的每一样都记在 out 里：q 问题 a 跟在后面的一句 tts 朗读 err 出错 say/ctx/tool 给语音助手的话 look 给语音助手的画面 */
  const emit = R.emit = (ch, text = '') => { const o = { at: T, ch, text }; R.out.push(o); R.onOut?.(o); };
  const put = (text, x, y, s = 1) => { const o = makeText({ x, xl: 0, y, yl: 0 }, s, text, { fs: 26 }); board.do({ add: [o] }); R.words[text] = o; return o; }, ink = (x, y, s = 1) => { const o = makeInk({ x, xl: 0, y, yl: 0 }, s, Float32Array.from([0, 0, 2, 20, 6, 2, 40, 0, 2]), 'ink'); board.do({ add: [o] }); return o; };
  for (const w of words) put(...w);
  const M = { speaking: false, cbs: [], onState(f) { this.cbs.push(f); }, to(on) { this.speaking = on; for (const f of this.cbs) f(on ? 'speaking' : 'idle'); }, speak(s) { R.spoken.push(s); emit('tts', s); if (mouthMs) { this.to(true); clearTimeout(this.t); this.t = setTimeout(() => this.to(false), mouthMs); } }, stop() { clearTimeout(this.t); if (this.speaking) this.to(false); } };
  // 假的“脑”：和真的一样认得取消，正文一个字一个字地来
  const brain = { async complete(o) {
    const n = R.calls.push(o) - 1, task = o.messages[0].parts.at(-1).text; o.at = T; o.structure = task.slice(0, task.indexOf('【你私下记着的】')); o.task = task.slice(task.indexOf('【现在要做的】')); o.kind = kind(o); const a = typeof R.reply === 'function' ? R.reply(o, n) : R.reply;
    const cut = new Promise((_, no) => { const f = () => no(new DOMException('x', 'AbortError')); o.signal.aborted ? f() : o.signal.addEventListener('abort', f); }); cut.catch(() => { });
    for (const c of a.early || []) o.onCall(c); await Promise.race([wait(R.ms), cut]); if (a.error) throw a.error; for (const ch of a.text || '') o.onText(ch); return { text: a.text || '', calls: a.calls || [], raw: null };
  } };
  const ears = { ends, start(h) { R.ears = h; }, stop() { R.earsStopped = true; } };
  const h = { board, cam, layer, perc, fly: t => R.flown.push(t), saved() { }, penDown: () => R.pen, away: () => R.away, sentencer, auto: false, pace: 'normal', lang: 'zh-CN', makeBrain: async () => brain, makeLive: async () => null, makeEars: async () => ears, makeMouth: async () => (mouth ? M : null), turned: (how, ms) => R.turns.push([how, ms]) };
  // 屏幕上那一行字：q 正在问的（一直留着）、a 跟在后面的一句、u 他说的话。换问题时后两样一起收起，和 line.js 一样
  const ai = new Assistant(h, {
    aside: () => { R.asides++; emit('aside', '（像是旁边的人在说话）'); }, mute: () => { R.mutes++; }, rush: () => { R.rushes++; emit('aside', '（说得太密）'); },
    state: s => R.states.push(s), error: e => { R.errors.push(e); emit('err', e.hint); },
    ask: (g, text, pre) => { if (g) R.asked.push(g.id); R.scr = { q: g ? [pre, text].filter(Boolean).join('\n') : '', a: '', u: '' }; if (g) emit('q', R.scr.q); },
    add: text => { R.scr.a = text; if (text) { R.scr.u = ''; emit('a', text); } },
    caption: (who, text, done) => { R.caps.push({ who, text, done }); if (who === 'user') R.scr.u = text; else { R.scr.a = text; R.scr.u = ''; emit('a', text); } },
  });
  made.push(ai); return Object.assign(R, { ai, h, K: ai.tutor, mouth: M, brain, put, ink, id: w => perc.analyse().label.get(R.words[w].id),
    /** 他写了 n 笔，每笔隔 every 毫秒。默认写在正在问的两处旁边 */
    write: async (n = 1, { x = 480, y = 400, every = 300 } = {}) => { const L = []; for (let i = 0; i < n; i++) { if (i) await go(every); L.push(ink(x + i * 6, y)); } return L; },
    /** 屏幕上现在写着什么，如 “问:… 答:…” */
    screen: () => [['问', R.scr.q], ['跟', R.scr.a]].filter(x => x[1]).map(x => x.join(':')).join(' '), cap: (who = 'ai') => R.caps.filter(c => c.who === who && c.done).at(-1)?.text,
    /** 导师到现在为止说过的一切：屏幕、朗读、给语音助手的上下文和工具结果 */
    told: (from = 0) => R.out.slice(from).map(o => o.text).join('\n') + (R.live ? JSON.stringify(R.live.o) : ''), marks: k => layer.marks.filter(m => m.kind === k && !(m.ttl && T >= m.t0 + m.ttl)), kinds: k => R.calls.filter(c => c.kind === k),
    /** 打开对话，和 main.js 的 setLive(true) 一样：看、说、听，然后先看一遍。start 不拨钟，open 拨到打开为止 */
    start: async ({ hear = false, voice = true, look = true } = {}) => { R.on = true; ai.act.spots(); ai.setEyes(true); ai.setVoice(voice); if (hear) { await ai.openEars(); if (!R.on) { ai.closeEars(); return; } } if (R.on && look) return ai.guide({ auto: true }); },
    open: o => run(R.start(o)),
    /** 关掉，和 setLive(false) 一样 */
    off: () => { R.on = false; ai.stop(); ai.closeEars(); ai.setEyes(false); ai.setVoice(false); R.scr = { q: '', a: '', u: '' }; } });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
/** 这次请求是干什么的：look 后台诊断 guide 找一处来问 read 读他写的 check 语音助手转述 reply 他说了话 */
const kind = o => { const t = o.tools.map(x => x.name), has = n => t.includes(n); return has('go') ? 'reply' : has('gap') ? (/只诊断/.test(o.task) ? 'look' : 'guide') : has('point') ? 'check' : 'read'; };
/** 假的实时语音会话。L.h 是编排给它的回调，L.tool 是它调用工具 */
export function liveRig(R, { caps = {}, connect } = {}) {
  const L = R.live = { caps: { tools: true, textIn: true, images: true, ...caps }, said: [], ctx: [], looks: 0, muted: null, closed: 0, async connect(o) { L.o = o; L.h.onState('connecting'); if (connect) await connect(L); L.h.onState('listening'); }, look() { L.looks++; R.emit('look'); }, context(t) { L.ctx.push(t); R.emit('ctx', t); }, say(t) { L.said.push(t); R.emit('say', t); }, setMuted(b) { L.muted = b; }, stop() { L.stopped = (L.stopped || 0) + 1; }, close() { if (L.closed++) return; L.h.onState('closed'); } };
  R.h.makeLive = async hooks => { L.h = hooks; L.closed = 0; return { live: L, mic: { close() { L.micClosed = true; }, level: 0 } }; }; let n = 0; L.tool = async (name, args = {}) => { const r = await L.h.onTool({ id: 't' + ++n, name, args }); if (!L.closed) R.emit('tool', r); return r; }; return L;
}
let n = 0; export const call = (name, args = {}) => ({ id: 'c' + ++n, name, args });
export const judge = (verdict, o = {}) => ({ text: '无', calls: [call('judge', { verdict, ...o })] });
export const gap = (R, o = {}) => { const { on = ['监督学习', '神经网络'], ...x } = o; return call('gap', { kind: on.length > 1 ? 'leap' : 'parts', nodes: on.map(R.id), labels: on, doubt: 'x', sure: .9, derivable: true, answer: '用标注数据算出误差再反向调整权重', keys: ['反向调整', '误差'], ok: '说到用误差调整', ask: `从「${on[0]}」到「${on[1] || '别处'}」，中间一步步发生了什么？`, hint: '拿一张标好答案的图片给它，它答错了之后会怎样？', ...x }); };
/** 每个测试后调用：停掉定时器，别让上一个测试的导师接着动 */
export function clean() { for (const a of made) { clearInterval(a.timer); a.stop(); a.closeEars(); } made = []; timers.clear(); document.activeElement = null; document.hidden = false; }
