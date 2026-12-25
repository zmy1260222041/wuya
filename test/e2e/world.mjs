// 假的麦克风和朗读，装在页面最开始。说话、断句、排队、开始和念完的先后都和真的一样，只有声音是假的
/** __talk(毫秒) 对着麦克风响一阵；__voice 决定朗读怎么坏：好的、卡住、报错、没有声音可选；__micLag 开麦克风要等多少毫秒；__spoke 真的念出来的每一句；__sounding() 这一刻有没有声音在响 */
export const WORLD = () => {
  const md = navigator.mediaDevices, live = new Set(); window.__live = live; let gain, actx; window.__voice = '好的'; window.__spoke = [];
  if (md) md.getUserMedia = async () => { if (window.__micLag) await new Promise(r => setTimeout(r, window.__micLag)); actx ||= new AudioContext(); const o = new OscillatorNode(actx, { frequency: 180, type: 'sawtooth' }), d = actx.createMediaStreamDestination(); gain = new GainNode(actx, { gain: 0 }); o.connect(gain).connect(d); o.start(); const t = d.stream.getAudioTracks()[0], stop = t.stop.bind(t); live.add(t); t.stop = () => { live.delete(t); stop(); }; return d.stream; };
  window.__saying = () => performance.now() < talkTill; let talkTill = 0; window.__talk = ms => { if (!gain || !live.size) return false; const t = actx.currentTime; gain.gain.cancelScheduledValues(t); gain.gain.setValueAtTime(.35, t); gain.gain.setValueAtTime(0, t + ms / 1000); talkTill = performance.now() + ms; return true; };
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };      // 真的只收真的声音，假声音要配假的句子
  const q = []; let cur = null, T = 0; const S = {
    paused: false, get speaking() { return !!cur; }, get pending() { return q.length > 0; }, onvoiceschanged: null, addEventListener() { }, removeEventListener() { }, resume() { }, pause() { },
    getVoices: () => (window.__voice === '没有声音可选' ? [] : [{ name: 'Google 普通话（中国大陆）', lang: 'zh-CN', localService: false, default: false, voiceURI: 'g' }, { name: 'Tingting', lang: 'zh-CN', localService: true, default: false, voiceURI: 't' }]),
    speak(u) { q.push(u); go(); }, cancel() { clearTimeout(T); const c = cur; cur = null; q.length = 0; if (c) setTimeout(() => c.onerror?.({ error: 'interrupted' })); },
  }, go = () => { if (cur || !q.length) return; const u = cur = q.shift(), v = window.__voice, end = () => { if (cur !== u) return; cur = null; u.onend?.({}); go(); }; if (!u.text) return void (T = setTimeout(end, 5)); if (v === '卡住' || v === '没有声音可选') return; if (v === '报错') return void (T = setTimeout(() => { if (cur !== u) return; cur = null; u.onerror?.({ error: 'synthesis-failed' }); go(); }, 30)); T = setTimeout(() => { if (cur !== u) return; u.on = true; u.onstart?.({}); window.__spoke.push([performance.now(), u.text]); T = setTimeout(end, 70 * u.text.length); }, 60); };
  window.__sounding = () => !!cur?.on;
  try { Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: S }); } catch { /* 用自带的 */ }
};
