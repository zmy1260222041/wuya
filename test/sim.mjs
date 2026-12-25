// 真的断句（VadEars）配假麦克风、假听写、假嘴，跑在拨得快的钟上。听写只写得出真送去的那几帧里的字：话被切掉一截，写出来就缺那一截。
// 嘴念着的时候，耳朵和真的一样是堵上的：导师抢了话，他正说的就丢了，看得出来
import { now, rig, go } from './fake-dom.mjs'; import { VadEars, hush } from '../src/ai/audio.js';
/** o：stt 听写要多久，rate 念一个字多少毫秒。返回的 R 上：say(话, 谁) 接着上一句说；heard 听写出来的；cuts 念到一半被打断的 */
export async function sim({ auto = false, stt = 900, rate = 220, ...o } = {}) {
  const R = rig({ ends: true, ...o }); R.h.auto = auto; R.segs = []; R.heard = []; R.cuts = []; let cb = null, k = 0;
  const mic = { rate: 16000, enabled: true, level: 0, track: Object.assign(new EventTarget(), { readyState: 'live' }), onPcm(f) { cb = f; return () => { cb = null; }; }, close() { } };
  // 每帧头两个数写着“第几句、第几个字”，听写时照着还原
  const tick = setInterval(() => { const t = now(), p = new Int16Array(640), s = R.segs.find(s => t >= s.at && t < s.end), a = s ? 4000 : 20; for (let i = 0; i < 640; i++) p[i] = Math.round(a * Math.sin(i * .35 + k) * (s ? .6 + .4 * Math.sin(k * .9) : 1)); k++; p[0] = s ? s.id : 0; p[1] = s ? 1 + Math.min(s.L.length - 1, Math.floor((t - s.at) / (s.end - s.at) * s.L.length)) : 0; cb?.(p); }, 40);
  R.say = (text, who = '他', ms = 0) => { const L = [...text], at = now(), s = { id: R.segs.length + 1, L, text, who, at, end: at + (ms || L.length * 220) }; R.segs.push(s); return s; };
  /** 一句接一句，中间停 pause 毫秒 */
  R.talk = async (L, pause, who) => { for (const t of L) { const s = R.say(t, who); await go(s.end - s.at + pause); } };
  R.h.makeEars = async () => new VadEars({ mic, transcribe: async blob => { const b = new Int16Array(await blob.arrayBuffer(), 44), got = []; for (let i = 0; i + 640 <= b.length; i += 640) { const s = R.segs[b[i] - 1], key = b[i] + ':' + b[i + 1]; if (s && got.at(-1)?.key !== key) got.push({ key, ch: s.L[b[i + 1] - 1] }); } await new Promise(r => setTimeout(r, stt)); const e = R.fails?.(); if (e) throw e; const t = got.map(x => x.ch).join(''); R.heard.push(t); return t; } });
  const M = R.mouth; let q = [], cur = null, tid = 0; const next = () => { cur = q.shift(); if (!cur) { hush(false); M.to(false); return; } hush(true); R.spoken.push(cur); R.spokeAt = now(); tid = setTimeout(next, [...cur].length * rate); };
  M.speak = s => { q.push(s); if (!M.speaking) { M.to(true); next(); } }; M.stop = () => { clearTimeout(tid); if (cur) R.cuts.push(cur, ...q); q = []; cur = null; hush(false); if (M.speaking) M.to(false); };
  R.end = () => clearInterval(tick); R.reply = {}; await R.start({ hear: true, look: false }); await go(1500); R.spoken.length = R.cuts.length = 0; return R;
}
