import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserEars, SynthMouth, VadEars, sentencer, voicesFor } from '../src/ai/audio.js';
import { ProviderError } from '../src/ai/errors.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 4000) => { for (const t = Date.now(); !f();) { if (Date.now() - t > ms) assert.fail('等待超时：' + f); await sleep(10); } };

/* ---------- 切句 ---------- */
const split = (text, step = 1) => { const out = [], s = sentencer(x => out.push(x)); for (let i = 0; i < text.length; i += step) s.push(text.slice(i, i + step)); s.end(); return out; };
const same = (text, want) => { for (const n of [1, 3, 1000]) assert.deepEqual(split(text, n), want, `每次 ${n} 个字符`); };

test('切句：中英文句读与换行', () => {
  same('这里缺一步。为什么成立？因为单调；所以收敛！好', ['这里缺一步。', '为什么成立？', '因为单调；', '所以收敛！', '好']);
  same('First step. Then the limit exists! Really?\nYes', ['First step.', 'Then the limit exists!', 'Really?', 'Yes']);
});
test('切句：小数、缩写、序号、千分位不断开', () => {
  same('圆周率约等于 3.14，不是 3.2。', ['圆周率约等于 3.14，不是 3.2。']);
  same('Use a metric, e.g. the L2 norm. Done.', ['Use a metric, e.g. the L2 norm.', 'Done.']);
  same('1. 先定义\n2. 再证明', ['1. 先定义', '2. 再证明']);
  same('一共有这么多很多很多很多很多很多很多很多很多样本 1,000,000 个。', ['一共有这么多很多很多很多很多很多很多很多很多样本 1,000,000 个。']);
});
test('切句：长句在逗号处断，短句不断', () => {
  same('短，不断。', ['短，不断。']);
  same('这一段从连续性直接跳到了一致收敛性而中间并没有交代理由，所以读者会困惑。', ['这一段从连续性直接跳到了一致收敛性而中间并没有交代理由', '所以读者会困惑。']);
});
test('切句：去掉 Markdown 记号，乘号保留', () => {
  same('## 小结\n- **第一点**很`重要`。\n> 见[定义](https://a.com/b)。', ['小结', '第一点很重要。', '见定义。']);
  same('面积是 2 * 3，不是*近似*。', ['面积是 2×3，不是近似。']);
  same('---\n好的👍。', ['好的。']);
});
test('切句：结果在句子完整时立刻交出，不等 end', () => {
  { const T = '你可以在图上把这几样分别连到它们各自解决的问题上，看看还缺哪一块。'; for (const step of [1, 3, 99]) { const say = [], see = [], s = sentencer((x, y) => { say.push(x); see.push(y); }); for (let i = 0; i < T.length; i += step) s.push(T.slice(i, i + step)); s.end(); assert.equal(see.join(''), T, '屏幕上逗号还在'); assert.equal(say.length, 2); assert(!say[0].endsWith('，'), '念的不带'); } }
  const out = [], s = sentencer(x => out.push(x)); s.push('你好。再'); assert.deepEqual(out, ['你好。']); s.push('见'); assert.equal(out.length, 1); s.end(); assert.deepEqual(out, ['你好。', '再见']);
});

/* ---------- 端点检测 ---------- */
const fakeMic = (rate = 16000) => { const cbs = new Set(), track = new EventTarget(); track.readyState = 'live'; return { rate, track, enabled: true, onPcm(cb) { cbs.add(cb); return () => cbs.delete(cb); }, send(pcm) { for (const cb of [...cbs]) cb(pcm); }, close() { this.closed = true; }, get users() { return cbs.size; } }; };
/** 以 40 ms 帧送入 ms 毫秒的声音：正弦 + 均匀噪声 */
const feeder = mic => { let n = 0; return (ms, amp, { hz = 300, noise = 0.001 } = {}) => { const len = mic.rate / 25; for (let k = 0; k < ms / 40; k++) mic.send(Int16Array.from({ length: len }, () => 32767 * (amp * Math.sin(2 * Math.PI * hz * n++ / mic.rate) + noise * (Math.random() * 2 - 1)))); }; };
const readWav = async blob => { const v = new DataView(await blob.arrayBuffer()), t = o => String.fromCharCode(...new Uint8Array(v.buffer, o, 4)); assert.deepEqual([t(0), t(8), t(12), t(36)], ['RIFF', 'WAVE', 'fmt ', 'data']); assert.equal(v.getUint32(4, true), v.byteLength - 8); assert.deepEqual([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)], [1, 1, 16000, 16]); assert.equal(v.getUint32(40, true), v.byteLength - 44); return new Int16Array(v.buffer, 44); };
const power = (x, hz, rate = 16000) => { let a = 0, b = 0; for (let i = 0; i < x.length; i++) { a += x[i] * Math.cos(2 * Math.PI * hz * i / rate); b += x[i] * Math.sin(2 * Math.PI * hz * i / rate); } return 2 * Math.hypot(a, b) / x.length / 32767; };
const vad = (mic, transcribe, extra = {}) => { const got = [], ears = new VadEars({ mic, transcribe }); ears.start({ lang: 'zh-CN', onPartial: t => got.push(['partial', t]), onFinal: t => got.push(['final', t]), onError: e => got.push(['error', e.code]), ...extra }); return { ears, got }; };

test('VAD：一句话切成一段，带预录和尾音，语言透传', async () => {
  const mic = fakeMic(), feed = feeder(mic), wavs = [];
  const { got } = vad(mic, async (w, lang) => { wavs.push([await readWav(w), lang]); return ' 你好 '; });
  feed(1000, 0); feed(1000, 0.2); assert.deepEqual(got, [['partial', '']]); feed(1000, 0); await until(() => got.length === 2);
  assert.deepEqual(got[1], ['final', '你好']); const [pcm, lang] = wavs[0]; assert.equal(lang, 'zh-CN');
  assert.ok(Math.abs(pcm.length / 16 - 1480) <= 80, `时长 ${pcm.length / 16}ms ≈ 预录 240 + 1000 + 尾 240`);
  const from = pcm.findIndex(v => Math.abs(v) > 3000) / 16; assert.ok(from > 200 && from < 290, `预录 ${from}ms`);
});
test('VAD：最短的口令正好 0.24 秒也算话，再短一帧（0.2 秒）才当杂音', async () => {
  for (const [ms, want] of [[160, 0], [200, 0], [240, 1], [280, 1], [400, 1]]) { const mic = fakeMic(), feed = feeder(mic); let calls = 0; const { ears } = vad(mic, async () => { calls++; return '展示'; }); feed(800, 0); feed(ms, .3); feed(1200, 0); await sleep(5); ears.stop(); assert.equal(calls, want, ms + ' 毫秒'); }
});
test('VAD：短促响声（笔尖敲屏）丢弃，不产生任何回调', async () => {
  const mic = fakeMic(), feed = feeder(mic); let calls = 0; const { got } = vad(mic, async () => { calls++; return 'x'; });
  feed(800, 0); for (let i = 0; i < 12; i++) { feed(80, 0.3); feed(240, 0); } feed(200, 0.3); feed(1200, 0); await sleep(20);
  assert.equal(calls, 0); assert.deepEqual(got, []);
});
test('VAD：安静得一点声音都没有（降噪以后常见）、有点底噪、风扇声里，说多久就听多久，说完半秒多就交出去；报的“说了多久、多久前说完”是真的', async () => {
  // LOUD：一个字大约 200 毫秒，中间轻一下。lead：开口前静了多久
  for (const lead of [600, 1200, 6000]) for (const [what, floor] of [['全零', 0], ['底噪', .001], ['风扇', .004]]) for (const [long, LOUD] of [320, 900, 2000, 4800, 9000].map(n => [n, [.12, .3, .34, .24, .05]]).concat([320, 900, 2000, 3000].map(n => [n, [.3, .3, .28, .3, .3]]))) {      // 后一组：说得很平，几乎没有起伏
   
    const mic = fakeMic(), feed = feeder(mic), noise = ms => { for (let i = 0; i < ms / 40; i++) feed(40, 0, { noise: floor * (1.2 + .8 * Math.random()) }); }; let at = 0, sent = 0, len = 0, info = null; const ears = new VadEars({ mic, transcribe: async w => { sent = at; len = (w.size - 44) / 32; return '好'; } });
    ears.start({ onPartial() { }, onFinal: (t, more, o) => { info = o; }, onError() { } }); noise(lead); for (let i = 0; i < long / 40; i++) { feed(40, i === long / 40 - 1 ? .2 : LOUD[i % 5], { noise: floor }); at += 40; } for (let i = 0; i < 40 && !sent; i++) { noise(40); at += 40; await sleep(0); } await sleep(5); ears.stop();
    assert.ok(sent >= long + 480 && sent <= long + 640, `${what}：说了 ${long}，第 ${sent} 毫秒才交`); assert.ok(len >= long, `${what}：说了 ${long}，只录到 ${len}`); assert.ok(Math.abs(info.ms - long) <= 80, `${what}：说了 ${long}，报成 ${info.ms}`); assert.ok(info.ago >= 520 && info.ago < 700, `${what}：说完到交出报成 ${info.ago}`);
  }
});
test('VAD：句内停顿不断开；每句说完马上送，不等前一句；交出去还是先说的在前', async () => {
  const mic = fakeMic(), feed = feeder(mic), gate = []; let busy = 0, peak = 0;
  const { got } = vad(mic, () => new Promise(r => { peak = Math.max(peak, ++busy); gate.push(t => { busy--; r(t); }); }));
  feed(500, 0); feed(600, 0.2); feed(480, 0); feed(600, 0.2); feed(900, 0); feed(700, 0.2); feed(900, 0);
  await until(() => gate.length === 2); gate[1]('乙'); await sleep(20); assert.deepEqual(got.filter(g => g[0] === 'final'), [], '后一句先听写好了，也等前一句'); gate[0]('甲');
  await until(() => got.filter(g => g[0] === 'final').length === 2); assert.deepEqual(got.filter(g => g[0] === 'final').map(g => g[1]), ['甲', '乙']); assert.equal(peak, 2);
});
test('VAD：一句的听写卡住，十几秒后当没听成，后面的照样交出去；连着一直有响声、听不出话，就少送几次，但一段声音都不丢', async () => {
  const mic = fakeMic(), feed = feeder(mic); let n = 0; const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms > 9000 ? 60 : ms, ...a); try { const got = [], ears = new VadEars({ mic, transcribe: () => (n++ ? Promise.resolve('乙') : new Promise(() => { })) }); ears.start({ onPartial() { }, onFinal: t => got.push(t), onMiss: e => got.push(e.code) }); feed(500, 0); feed(600, .2); feed(900, 0); feed(700, .2); feed(900, 0); await until(() => got.length === 2); assert.deepEqual(got, ['server', '乙']); ears.stop(); } finally { globalThis.setTimeout = real; }
  const mic2 = fakeMic(), feed2 = feeder(mic2), secs = []; let words = ''; const ears = new VadEars({ mic: mic2, transcribe: async w => { secs.push((w.size - 44) / 32000); return words; } }); ears.start({ onPartial() { }, onFinal() { }, onError() { } }); feed2(500, 0); for (let i = 0; i < 12; i++) { feed2(600, .2); feed2(800, 0); await sleep(1); } assert.equal(secs.length, 3, '前三段照送，之后攒着'); feed2(8000, .2); feed2(800, 0); await sleep(5); assert.equal(secs.length, 4, '攒到十几秒就送'); assert.ok(secs[3] > 9 * .6, '攒着的都在里面：' + secs[3]); ears.stop();
});
test('VAD：持续噪声 4 秒内被当作底噪吸收，之后仍能听见说话', async () => {
  const mic = fakeMic(), feed = feeder(mic), sizes = []; vad(mic, async w => { sizes.push(w.size / 32000); return ''; });
  feed(2000, 0); feed(12000, 0, { noise: 0.05 }); await sleep(10); const before = sizes.length; assert.ok(before <= 1 && (sizes[0] || 0) < 6, `噪声段 ${sizes}`);
  feed(1000, 0.3, { noise: 0.05 }); feed(1000, 0, { noise: 0.05 }); await until(() => sizes.length === before + 1); assert.ok(sizes.at(-1) < 1.8);
});
test('VAD：超过 12 秒在安静处断开，不丢样本', async () => {
  const mic = fakeMic(), feed = feeder(mic), segs = []; vad(mic, async w => { segs.push(await readWav(w)); return ''; });
  feed(400, 0); for (let i = 0; i < 30; i++) { feed(880, 0.2); feed(120, 0); } feed(1000, 0); await until(() => segs.length >= 3);
  assert.ok(segs.every(s => s.length / 16000 <= 12)); const edge = segs[1].slice(0, 640); assert.ok(Math.max(...edge.map(Math.abs)) < 200, '断点落在停顿里');
  const loud = segs.reduce((n, s) => n + s.filter(v => Math.abs(v) > 1000).length, 0) / 16000; assert.ok(loud > 30 * 0.88 * 0.9, `响声共 ${loud}s`);
});
test('VAD：24 kHz 麦克风重采样到 16 kHz，音高不变，会混叠的高频被滤掉', async () => {
  const mic = fakeMic(24000), feed = feeder(mic), segs = []; vad(mic, async w => { segs.push(await readWav(w)); return ''; });
  feed(400, 0); feed(1000, 0.2, { hz: 1000 }); feed(1000, 0); feed(1000, 0.2, { hz: 10000 }); feed(1000, 0); await until(() => segs.length === 2);
  const mid = s => s.slice(6400, 6400 + 9600);
  assert.ok(Math.abs(power(mid(segs[0]), 1000) - 0.2) < 0.01, `1 kHz 幅度 ${power(mid(segs[0]), 1000)}`);
  assert.ok(power(mid(segs[1]), 6000) < 0.0005, `10 kHz 混叠到 6 kHz 的幅度 ${power(mid(segs[1]), 6000)}`);
});
test('VAD：静音即收尾；转写失败报错后继续；stop 关麦且不再回调；麦克风断开报 mic', async () => {
  const mic = fakeMic(), feed = feeder(mic); let n = 0; const { ears, got } = vad(mic, async () => { if (!n++) throw new ProviderError('quota'); await sleep(30); return '好'; });
  feed(400, 0); feed(600, 0.2); mic.enabled = false; feed(800, 0, { noise: 0 }); await until(() => got.length === 2); assert.deepEqual(got[1], ['error', 'quota']);
  mic.enabled = true; feed(600, 0.2); feed(800, 0); await until(() => got.length === 4); assert.deepEqual(got[3], ['final', '好']);
  feed(600, 0.2); feed(800, 0); ears.stop(); await sleep(60); assert.equal(got.length, 5); assert.equal(mic.users, 0); assert.ok(mic.closed);
  const m2 = fakeMic(), v2 = vad(m2, async () => ''); m2.track.dispatchEvent(new Event('ended')); assert.deepEqual(v2.got, [['error', 'mic']]); assert.equal(m2.users, 0);
});

/* ---------- 系统听写 / 朗读（替身） ---------- */
globalThis.document ??= Object.assign(new EventTarget(), { hidden: false });
class FakeRec { static all = []; constructor() { FakeRec.all.push(this); } start() { this.on = true; FakeRec.hook?.(this); } stop() { this.stopped = true; } abort() { this.on = false; } emit(...rs) { this.onresult?.({ resultIndex: 0, results: rs.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); } }
const listen = () => { FakeRec.all = []; FakeRec.hook = null; globalThis.webkitSpeechRecognition = FakeRec; const got = [], ears = new BrowserEars(); ears.start({ lang: 'zh-CN', onPartial: t => got.push('…' + t), onFinal: t => got.push(t), onError: e => got.push(e) }); return { ears, got, cur: () => FakeRec.all.at(-1) }; };

test('听写：不支持时异步报错', async () => {
  assert.equal(BrowserEars.supported, false); const got = []; new BrowserEars().start({ onError: e => got.push(e) }); assert.equal(got.length, 0); await sleep(5); assert.equal(got[0].code, 'mic');
});
test('听写：累积结果只报一次最终文字；自动重开；断开时补交未定稿文字', async () => {
  const { ears, got, cur } = listen(), r = cur(); assert.ok(r.continuous && r.interimResults && r.lang === 'zh-CN');
  r.emit(['你', false]); r.emit(['你好', true]); r.emit(['你好', true], ['世', false]); assert.deepEqual(got, ['…你', '你好', '…世']);
  r.onend(); assert.equal(got.at(-1), '世'); await until(() => FakeRec.all.length === 2, 1500); cur().emit(['再来', true]); assert.equal(got.at(-1), '再来');
  const old = cur(); ears.stop(); assert.equal(old.on, false); old.emit(['晚了', true]); await sleep(500); assert.equal(FakeRec.all.length, 2); assert.equal(got.at(-1), '再来');
});
test('听写：没有权限立即停止；反复断网放弃；no-speech 重开', async () => {
  let t = listen(); t.cur().onerror({ error: 'not-allowed' }); assert.equal(t.got[0].code, 'mic'); assert.match(t.got[0].hint, /权限/); await sleep(450); assert.equal(FakeRec.all.length, 1);
  t = listen(); t.cur().onerror({ error: 'no-speech' }); t.cur().onend?.(); await until(() => FakeRec.all.length === 2, 1500); assert.equal(t.got.length, 0); t.ears.stop();
  FakeRec.all = []; t = listen(); FakeRec.hook = r => setTimeout(() => r.onerror?.({ error: 'network' })); t.cur().onerror({ error: 'network' });
  await until(() => t.got.length, 9000); assert.equal(t.got[0].code, 'network'); assert.equal(FakeRec.all.length, 5);
});
test('没有 https：听写说真正的原因，而不是让人去开权限；解锁声音不抛错', async t => {
  globalThis.isSecureContext = false; globalThis.AudioContext = class extends EventTarget { state = 'running'; async resume() {} async suspend() {} }; t.after(() => { delete globalThis.isSecureContext; delete globalThis.AudioContext; });
  const l = listen(); l.cur().onerror({ error: 'service-not-allowed' }); assert.equal(l.got[0].code, 'mic'); assert.match(l.got[0].hint, /https/);
  const { unlockAudio, openMic } = await import('../src/ai/audio.js?http'); unlockAudio(); await assert.rejects(openMic(), e => e.code === 'mic' && /https/.test(e.hint));   // 没有 audioWorklet，也没有 mediaDevices
});
test('听写：iPadOS 27 上听到过一次以后再也没声音，提醒一次；别的系统、一直没说话的都不提醒', async t => {
  const N = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), real = performance.now.bind(performance); let skip = 0; performance.now = () => real() + skip; t.after(() => { performance.now = real; Object.defineProperty(globalThis, 'navigator', N); });
  const quiet = async (ver, first) => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 5, userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${ver} Safari/605.1.15` } });
    FakeRec.all = []; FakeRec.hook = null; let n = 0; const ears = new BrowserEars(); ears.start({ onFinal() {}, onPartial() {}, onError() {}, onDeaf: () => n++ }); if (first) FakeRec.all[0].emit(['你好', true]);
    for (let i = 0; i < 5; i++) { skip += 16e3; const k = FakeRec.all.length; await sleep(230); skip += 400; await until(() => FakeRec.all.length > k, 1500); } ears.stop(); return n;
  };
  assert.equal(await quiet('27.2', true), 1); assert.equal(await quiet('27.2', false), 0); assert.equal(await quiet('26.4', true), 0);
});
test('听写：迟迟没有最终结果时主动收尾', async () => {
  const { ears, cur } = listen(); cur().emit(['半句', false]); await until(() => cur().stopped, 3000); ears.stop();
});

test('朗读：逐句排队、状态、停止；朗读期间听写暂停，结束后恢复', async () => {
  const said = []; let cur = null; assert.equal(SynthMouth.supported, false);
  globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  globalThis.speechSynthesis = { speak(u) { said.push(u.text); cur = u; }, cancel() { const u = cur; cur = null; u?.onerror?.({ error: 'canceled' }); } }; assert.ok(SynthMouth.supported);
  const { ears, got } = listen(), m = new SynthMouth(), st = []; m.onState(s => st.push(s));
  m.speak('第一句。'); m.speak('第二句。'); assert.deepEqual(said, ['第一句。']); assert.ok(m.speaking); assert.equal(cur.lang, 'zh-CN');
  cur.onstart(); FakeRec.all[0].emit(['第一句', true]); assert.deepEqual(got, [], '不把自己的朗读当成用户说话'); await sleep(250); assert.equal(FakeRec.all[0].on, false);
  const end = async () => { cur.onstart?.(); await sleep(170); cur.onend(); await sleep(0); }; await end(); assert.deepEqual(said, ['第一句。', '第二句。']); await end(); assert.deepEqual(st, ['speaking', 'idle']); assert.equal(m.speaking, false);
  await until(() => FakeRec.all.length === 2, 1500);
  m.speak('甲'); m.speak('乙'); m.stop(); assert.equal(m.speaking, false); m.speak('丙'); assert.equal(said.at(-1), '甲', '刚取消过，稍等再说'); await until(() => said.at(-1) === '丙', 1000); assert.ok(!said.includes('乙')); m.stop(); ears.stop();
});

/* ---------- 朗读的性质：不管系统朗读怎么坏，每句都有个说法，耳朵不会一直堵着 ---------- */
const VOICE = { 国产: [['Tingting', 'zh-CN', true]], 混着: [['Google 普通话（中国大陆）', 'zh-CN', false], ['Eddy (中文（中国大陆）)', 'zh-CN', true], ['Tingting', 'zh-CN', true], ['Samantha', 'en-US', true]], 只有联网的: [['Google 普通话（中国大陆）', 'zh-CN', false], ['Samantha', 'en-US', true]], 还没到: [] }, voices = k => VOICE[k].map(([name, lang, localService]) => ({ name, lang, localService, default: false }));
/** 假的系统朗读。how(u, 第几次) 说这一次怎么样：ok 正常；hang 什么都不发生；error 马上报错；blink 没念就说念完；stuck 开始了但收不了尾 */
const fakeSynth = (how, list = []) => { const log = []; let cur = null; globalThis.SpeechSynthesisUtterance ||= class { constructor(t) { this.text = t; } }; globalThis.speechSynthesis = { getVoices: () => list, cancel() { cur = null; }, speak(u) { cur = u; const h = how(u, log.length), live = f => () => cur === u && f(); log.push([u.text, u.voice?.name, h]); if (h === 'ok') { setTimeout(live(() => u.onstart?.({})), 20); setTimeout(live(() => { cur = null; u.onend?.({}); }), 30 + 45 * u.text.length); } if (h === 'stuck') setTimeout(live(() => u.onstart?.({})), 20); if (h === 'blink') setTimeout(live(() => u.onend?.({})), 5); if (h === 'error') setTimeout(live(() => u.onerror?.({ error: 'synthesis-failed' })), 5); } }; return log; };
const recite = async (lines, how, list, wait = 6000) => { const log = fakeSynth(how, list), m = new SynthMouth(), out = [], t0 = Date.now(); m.onSaid = r => out.push(r); for (const l of lines) m.speak(l); await until(() => !m.speaking, wait); return { log, out, took: Date.now() - t0, m }; };
test('朗读的性质：正常、报错、假装念完、卡死、收不了尾，每句都报一个结果，然后把耳朵还回来', async () => {
  for (const [how, ok, max] of [['ok', true, 900], ['error', false, 900], ['blink', false, 900], ['hang', false, 4700]]) for (const list of how === 'hang' ? ['混着'] : Object.keys(VOICE)) { const { out, took, m } = await recite(['你好呀。'], () => how, voices(list)); assert.deepEqual(out.map(r => r.ok), [ok], `${how}／${list}`); assert.ok(took < max, `${how}／${list} 堵了 ${took} 毫秒`); assert.equal(m.speaking, false); if (ok) assert.ok(out[0].ms > 100 && out[0].wait < 200, '记得多久开始、念了多久'); else assert.equal(out[0].ms, 0, '没出声就是 0，不能当念过'); }
});
test('朗读的性质：开始了却收不了尾，到点就收，算念过', async () => { const { out, took } = await recite(['好'], () => 'stuck', voices('国产'), 5000); assert.deepEqual([out[0].ok, took > 3000 && took < 4200], [true, true], took); });
test('朗读：一个声音不出声，就换一个再念；记住坏的，下一句直接用好的', async () => {
  const { log, out } = await recite(['第一句。', '第二句。'], u => (u.voice?.name === 'Tingting' ? 'error' : 'ok'), voices('混着')); assert.deepEqual(out.map(r => r.ok), [true, true]); assert.deepEqual(log.map(l => l[1]), ['Tingting', 'Eddy (中文（中国大陆）)', 'Eddy (中文（中国大陆）)']);
  const b = await recite(['你好呀。'], (u, n) => (n ? 'ok' : 'error'), voices('国产')); assert.deepEqual([b.out[0].ok, b.log.length], [true, 2], '只有一个声音也再试一次');
});
test('朗读：系统那头直接抛错（声音不认、speak 本身就坏）也不会卡死：这句报没出声，下一句照念', async () => {
  for (const [what, make] of [['speak 抛错', () => { const log = fakeSynth(() => 'ok', voices('国产')), S = globalThis.speechSynthesis, speak = S.speak; let n = 0; S.speak = u => { if (n++ < 2) throw new Error('坏了'); speak(u); }; return log; }], ['声音不认', () => { const log = fakeSynth(() => 'ok', voices('混着')), U = globalThis.SpeechSynthesisUtterance; globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } set voice(v) { throw new TypeError('不是声音'); } }; log.back = () => { globalThis.SpeechSynthesisUtterance = U; }; return log; }], ['造不出一句话', () => { const log = fakeSynth(() => 'ok', voices('国产')), U = globalThis.SpeechSynthesisUtterance; let n = 0; globalThis.SpeechSynthesisUtterance = class extends U { constructor(t) { if (n++ < 2) throw new Error('这个浏览器没有'); super(t); } }; log.back = () => { globalThis.SpeechSynthesisUtterance = U; }; return log; }]]) {
    const log = make(), m = new SynthMouth(), out = []; m.onSaid = r => out.push(r.ok); m.speak('先看这里。'); m.speak('再看那里。'); await until(() => !m.speaking, 5000); log.back?.(); assert.equal(m.speaking, false, what); assert.deepEqual(out, what === '声音不认' ? [true, true] : [false, true], what); m.speak('还能念。'); await until(() => out.length === 3, 3000); m.stop(); }
});
test('朗读卡住、报错的时候，耳朵不堵：他这时说的话照样听见；真的出着声才不听，免得把自己的话当成他说的', async () => {
  for (const [how, deaf] of [['hang', false], ['error', false], ['ok', true]]) { await sleep(320); fakeSynth(() => how, voices('国产')); const mic = fakeMic(), feed = feeder(mic); let calls = 0; const { ears } = vad(mic, async () => { calls++; return '好'; }), m = new SynthMouth(); feed(1000, 0); m.speak('这是导师正在说的一句比较长的话，要念好一会儿才念得完。'); await sleep(120); feed(800, .3); feed(800, 0); await sleep(20); assert.equal(calls, deaf ? 0 : 1, how); m.stop(); ears.stop(); }
});
test('朗读：叫停的那一句不报结果，后面的也不念', async () => { await sleep(300); const log = fakeSynth(() => 'hang', []), m = new SynthMouth(), out = []; m.onSaid = r => out.push(r); m.speak('甲。'); m.speak('乙。'); await sleep(30); m.stop(); await sleep(2300); assert.deepEqual([out, log.map(l => l[0]), m.speaking], [[], ['甲。'], false]); });
test('挑声音：连不上 Google 也要能出声，所以先用本机的；全是本机的交给系统；怪声音排在后面', () => {
  const N = k => voicesFor('zh-CN', voices(k)).map(v => v && v.name); assert.deepEqual(N('混着'), ['Tingting', 'Eddy (中文（中国大陆）)', 'Google 普通话（中国大陆）']); assert.deepEqual(N('国产'), [null]); assert.deepEqual(N('还没到'), [null]); assert.deepEqual(N('只有联网的'), ['Google 普通话（中国大陆）'], '只有联网的，总比不念好');
  assert.deepEqual(voicesFor('zh-CN', [{ name: 'Meijia', lang: 'zh_TW', localService: true }, { name: 'G', lang: 'en-US', localService: false }]).map(v => v.name), ['Meijia'], '没有大陆口音的，用台湾的'); assert.deepEqual(voicesFor('zh-CN', [{ name: 'G', lang: 'en-US', localService: false }]), [null], '没有中文声音，不拿英文声音念中文');
});

/* ---------- 真实浏览器：采集与播放 ---------- */
let pw = null; try { pw = createRequire(import.meta.url)('playwright'); } catch { /* 没装就跳过 */ }

test('Chromium：麦克风与扬声器', { skip: !pw && '没有 playwright' }, async t => {
  const root = new URL('../', import.meta.url), dir = await mkdtemp(join(tmpdir(), 'wuya-audio-')), wav = join(dir, 'mic.wav');
  // 假麦克风：48 kHz，1 kHz + 0.3 倍幅度的 11 kHz（16 kHz 采样下会混叠到 5 kHz）
  const sr = 48000, n = sr * 4, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 1000 * i / sr) + 2400 * Math.sin(2 * Math.PI * 11000 * i / sr)), 44 + i * 2);
  await writeFile(wav, b);
  const server = createServer(async (q, r) => { if (q.url === '/') return r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><button id=go>go</button>'); try { r.writeHead(200, { 'content-type': 'text/javascript' }).end(await readFile(new URL('.' + q.url, root))); } catch { r.writeHead(404).end(); } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await pw.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`] });
  t.after(async () => { await browser.close(); server.close(); await rm(dir, { recursive: true }); });
  const page = await browser.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.evaluate(async () => {
    const A = window.A = await import('/src/ai/audio.js'); window.sleep = ms => new Promise(r => setTimeout(r, ms));
    // 关掉回声消除等处理，正弦波才能原样通过；记录请求次数和约束
    window.gum = []; const md = navigator.mediaDevices, orig = md.getUserMedia.bind(md); md.getUserMedia = c => { gum.push(c); return orig({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); };
    // 在终点前旁路录音，得到真正送往声卡的样本及其帧号
    window.ctxs = []; const AC = AudioContext; window.AudioContext = class extends AC { constructor(o) { super(o); ctxs.push(this); } };
    const tap = `registerProcessor('tap', class extends AudioWorkletProcessor { process([[x]]) { this.port.postMessage({ f: currentFrame, x: x ? x.slice() : new Float32Array(128) }); return true; } })`;
    window.record = async () => {
      const c = ctxs[0]; window.tapUrl ||= await c.audioWorklet.addModule(URL.createObjectURL(new Blob([tap], { type: 'text/javascript' }))).then(() => 1);
      const node = new AudioWorkletNode(c, 'tap', { channelCount: 1, channelCountMode: 'explicit' }), blocks = []; node.port.onmessage = e => blocks.push(e.data); node.connect(c.destination);
      const connect = AudioNode.prototype.connect; AudioNode.prototype.connect = function (d, ...a) { if (d === c.destination && this instanceof AnalyserNode) connect.call(this, node); return connect.call(this, d, ...a); };
      return { blocks, node, stop() { AudioNode.prototype.connect = connect; node.disconnect(); } };
    };
    window.sine = (sec, rate, hz = 400, amp = 0.5) => Int16Array.from({ length: sec * rate }, (_, i) => 32767 * amp * Math.sin(2 * Math.PI * hz * i / rate));
    window.power = (x, hz, rate) => { let a = 0, b = 0; x.forEach((v, i) => { a += v * Math.cos(2 * Math.PI * hz * i / rate); b += v * Math.sin(2 * Math.PI * hz * i / rate); }); return 2 * Math.hypot(a, b) / x.length; };
    document.querySelector('#go').onclick = () => A.unlockAudio();
  });
  await page.click('#go');
  assert.equal(await page.evaluate(async () => { await sleep(200); return ctxs.length + ctxs[0].state + ctxs[0].sampleRate; }), '1running24000');

  for (const rate of [16000, 24000]) await t.test(`采集 ${rate} Hz：帧长、节拍、音高、抗混叠`, async () => {
    const r = await page.evaluate(async rate => {
      const mic = await A.openMic({ rate }), frames = []; await sleep(300); const off = mic.onPcm(p => frames.push([performance.now(), p])); await sleep(2000); off(); const level = mic.level, n = frames.length;
      const all = frames.flatMap(f => [...f[1]]).map(v => v / 32768), out = { level, n, sizes: [...new Set(frames.map(f => f[1].length))], int16: frames[0][1] instanceof Int16Array, gap: (frames.at(-1)[0] - frames[0][0]) / (n - 1), p1: power(all, 1000, rate), p5: power(all, 5000, rate), p11: rate > 22000 ? power(all, 11000, rate) : 0, live: mic.track.readyState };
      await sleep(100); out.stopped = frames.length === n; mic.close(); out.after = mic.track.readyState; return out;
    }, rate);
    assert.ok(r.int16 && r.stopped); assert.deepEqual(r.sizes, [rate / 25]); assert.ok(Math.abs(r.gap - 40) < 1.5, `帧间隔 ${r.gap}`); assert.ok(Math.abs(r.n - 50) <= 3, `帧数 ${r.n}`);
    assert.ok(Math.abs(r.p1 - 8000 / 32768) < 0.02, `1 kHz 幅度 ${r.p1}`); assert.ok(r.p5 < 0.002, `混叠 ${r.p5}`); if (rate === 24000) assert.ok(r.p11 > 0.02, `24 kHz 应保留 11 kHz：${r.p11}`);
    assert.ok(r.level > 0.5 && r.level <= 1, `音量 ${r.level}`); assert.deepEqual([r.live, r.after], ['live', 'ended']);
  });
  await t.test('全应用一条麦克风流；静音出零帧；约束正确；拒绝时报中文原因', async () => {
    const r = await page.evaluate(async () => {
      gum.length = 0; const [a, b] = await Promise.all([A.openMic({ rate: 16000 }), A.openMic({ rate: 24000 })]), out = { calls: gum.length, c: gum[0].audio, same: a.track === b.track, ears: null };
      if (A.BrowserEars.supported) new A.BrowserEars().start({ onError: e => { out.ears = e.code; } });
      a.close(); out.keeps = b.track.readyState; let peak = 0, n = 0; b.setEnabled(false); await sleep(100); b.onPcm(p => { n++; for (const v of p) peak = Math.max(peak, Math.abs(v)); }); await sleep(400);
      Object.assign(out, { peak, n, en: b.enabled, tr: b.track.enabled, lv: b.level }); b.setEnabled(true); await sleep(300); out.back = peak; b.close(); out.end = b.track.readyState;
      const md = navigator.mediaDevices, keep = md.getUserMedia; md.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; out.err = await A.openMic().catch(e => [e.name, e.code, e.hint]); md.getUserMedia = keep; const again = await A.openMic(); out.again = again.track.readyState; again.close(); return out;
    });
    assert.equal(r.calls, 1); assert.ok(r.same); assert.deepEqual(r.c, { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }); if (r.ears !== null) assert.equal(r.ears, 'mic');
    assert.equal(r.keeps, 'live'); assert.equal(r.peak, 0); assert.ok(r.n >= 8); assert.deepEqual([r.en, r.tr, r.lv], [false, false, 0]); assert.ok(r.back > 5000); assert.equal(r.end, 'ended');
    assert.deepEqual(r.err.slice(0, 2), ['ProviderError', 'mic']); assert.match(r.err[2], /权限/); assert.equal(r.again, 'live');
  });
  await t.test('播放：样本完整、接缝无跳变、playedMs 误差 30 ms 内、播完转 idle', async () => {
    const r = await page.evaluate(async () => {
      const rec = await record(), s = new A.Speaker({ rate: 24000 }), st = []; s.onState(x => st.push([x, performance.now()])); const c = ctxs[0], pcm = sine(1.5, 24000), probes = []; await sleep(200);
      const t0 = performance.now(); for (let i = 0; i < pcm.length; i += 2400) s.push(pcm.subarray(i, i + 2400)); const at0 = [s.playing, s.playedMs]; let level = 0;
      while (s.playing) { probes.push([performance.now(), c.currentTime - c.baseLatency - c.outputLatency, s.playedMs]); level = Math.max(level, s.level); await sleep(37); }
      const end = performance.now(), total = s.playedMs; await sleep(100); rec.stop(); s.close();
      const x = []; const base = rec.blocks[0].f; for (const b of rec.blocks) x.push(...b.x); const first = x.findIndex(v => v !== 0), last = x.findLastIndex(v => v !== 0); let jump = 0; for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
      const f0 = base + first - 1;   // 正弦第一个样本恰为 0
      return { at0, st: st.map(v => v[0]), level, total, n: last - first + 2, jump, ends: end - t0, err: probes.map(([, tt, ms]) => ms - Math.max(0, Math.min(1500, (tt * 24000 - f0) / 24))), wall: probes.filter(p => p[2] > 100 && p[2] < 1400).map(([w, , ms]) => w - t0 - ms) };
    });
    assert.deepEqual(r.at0, [true, 0]); assert.deepEqual(r.st, ['speaking', 'idle']); assert.ok(Math.abs(r.n - 36000) <= 2, `样本数 ${r.n}`); assert.ok(r.jump < 0.5 * 2 * Math.PI * 400 / 24000 * 1.1, `最大跳变 ${r.jump}`);
    const worst = Math.max(...r.err.map(Math.abs)); assert.ok(worst < 30, `playedMs 与实际送出样本相差 ${worst}ms`); assert.ok(r.wall.length > 20 && Math.max(...r.wall) - Math.min(...r.wall) < 30, `与墙钟漂移 ${Math.max(...r.wall) - Math.min(...r.wall)}ms`);
    assert.equal(r.total, 1500); assert.ok(r.level > 0.5); assert.ok(r.ends < 2200, `用时 ${r.ends}`);
  });
  await t.test('flush：立即静音、无咔哒声、playedMs 归零、可立刻接着播', async () => {
    const r = await page.evaluate(async () => {
      const rec = await record(), s = new A.Speaker(), c = ctxs[0], st = []; s.onState(x => st.push(x)); await sleep(100); s.push(sine(5, 24000)); await sleep(700);
      const before = s.playedMs, f = c.currentTime * 24000; s.flush(); const after = [s.playing, s.playedMs, s.level]; await sleep(300); const late = s.playedMs; s.push(sine(0.3, 24000)); await sleep(250); const mid = s.playedMs; while (s.playing) await sleep(20); const second = s.playedMs; rec.stop(); s.close();
      const x = [], base = rec.blocks[0].f; for (const b of rec.blocks) x.push(...b.x); let jump = 0; for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
      const first = base + x.findIndex(v => v !== 0) - 1, gap = x.findIndex((_, i) => base + i > f && x.slice(i, i + 1200).every(v => v === 0)) + base; return { before, sent: (gap - first) / 24, lag: (gap - f) / 24, after, late, mid, second, jump, st };
    });
    assert.deepEqual(r.after, [false, 0, 0]); assert.equal(r.late, 0); assert.ok(r.lag < 40, `flush 后 ${r.lag}ms 静下来`); assert.ok(r.before <= r.sent && r.sent - r.before < 80, `听到 ${r.before} / 送出 ${r.sent}`); assert.ok(r.jump < 0.06, `最大跳变 ${r.jump}`);
    assert.ok(r.mid > 50 && r.mid < 260, `第二轮 ${r.mid}`); assert.equal(r.second, 300); assert.deepEqual(r.st, ['speaking', 'idle', 'speaking', 'idle']);
  });
  await t.test('断流空档不计入 playedMs，状态不闪；16 kHz 音源正常换算；首个模块就绪前推入不丢', async () => {
    const r = await page.evaluate(async () => {
      const s = new A.Speaker(), st = []; s.onState(x => st.push(x)); s.push(sine(0.3, 24000)); await sleep(480); const gap1 = s.playedMs; await sleep(20); const gap2 = s.playedMs; s.push(sine(0.4, 24000)); while (s.playing) await sleep(20); const total = s.playedMs; s.close();
      const rec = await record(), q = new A.Speaker({ rate: 16000 }); for (let i = 0; i < 10; i++) q.push(sine(1, 16000, 400).subarray(i * 1600, i * 1600 + 1600)); while (q.playing) await sleep(20); const t16 = q.playedMs; rec.stop(); q.close();
      const x = []; for (const b of rec.blocks) x.push(...b.x); const at = x.findIndex(v => Math.abs(v) > 0.01); return { gap1, gap2, total, st, t16, p: power(x.slice(at + 2400, at + 21600), 400, 24000) };
    });
    assert.equal(r.gap1, 300); assert.equal(r.gap2, 300); assert.equal(r.total, 700); assert.deepEqual(r.st, ['speaking', 'idle']); assert.ok(r.t16 >= 995 && r.t16 <= 1000, `16k 时长 ${r.t16}`); assert.ok(Math.abs(r.p - 0.5) < 0.01, `幅度 ${r.p}`);
  });
  await t.test('被系统挂起后自动恢复；空闲后停掉音频线程，再用时恢复', async () => {
    const r = await page.evaluate(async () => {
      const c = ctxs[0], s = new A.Speaker(); await sleep(100); s.push(sine(0.6, 24000)); await sleep(200); await c.suspend(); await sleep(150); const back = c.state; while (s.playing) await sleep(20); const total = s.playedMs; s.close(); await sleep(500); const idle = c.state;
      const m = await A.openMic(); let n = 0; m.onPcm(() => n++); await sleep(300); const used = c.state; m.close(); return { back, total, idle, used, n, ctxs: ctxs.length };
    });
    assert.deepEqual([r.back, r.idle, r.used, r.total, r.ctxs], ['running', 'suspended', 'running', 600, 1]); assert.ok(r.n >= 4);
  });
  assert.deepEqual(errors, []);
});
