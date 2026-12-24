// 实时语音走一遍：真的麦克风采集、真的 Gemini Live 适配器和导师流程；只有网络那头是假的。屏幕上只有那一行字，答案在他说“展示”之前哪儿都不出现。
import assert from 'node:assert'; import { open, shot } from './lib.mjs';
const init = () => {
  if (!localStorage.getItem('wuya.cfg')) localStorage.setItem('wuya.cfg', JSON.stringify({ keys: { gemini: 'test-key' }, brain: 'gemini', voiceMode: 'gemini-live', voiceOn: true }));
  const L = window.__live = { sent: [], pcs: 0 };
  window.RTCPeerConnection = class { constructor() { L.pcs++; this.connectionState = 'new'; this.sctp = { maxMessageSize: 262144 }; }
    createDataChannel(label) { const dc = this.dc = { label, readyState: 'connecting', bufferedAmount: 0, close() { },
      send: s => { const e = JSON.parse(s); L.sent.push(e); if (e.event_type === 'input') for (const [status, ms] of [['in_progress', 10], ['idle', 300]]) setTimeout(() => L.emit({ event_type: 'interaction.status_update', status }), ms); } };      // 收到要说的话：忙一会儿，然后说完
    L.emit = (...e) => dc.onmessage({ data: JSON.stringify({ events: e }) }); return dc; }
    addTransceiver(t) { if (t?.kind === 'audio') L.mic = t; return { sender: { replaceTrack: async k => { L.mic = k; } } }; }
    async createOffer() { return { type: 'offer', sdp: 'OFFER' }; } async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() { this.connectionState = 'connected'; this.dc.readyState = 'open'; this.dc.onopen(); }
    close() { this.connectionState = 'closed'; } };
};
const gap = { kind: 'leap', nodes: ['N2', 'N5'], labels: ['瑞利散射', '天空是蓝的'], doubt: '无', sure: .9, derivable: true, answer: '波长越短散射越强，所以蓝光被散到各个方向', keys: ['波长'], ok: 'x', ask: '同样穿过大气，哪种颜色的光更容易被弹开？', hint: '白天抬头，最先进眼睛的是从哪边来的光？' };
const OFFER = '需要我直接展示吗，还是先放下这个知识点？', LEAK = /散到各个方向|波长越短|散射越强/;
const { page: p, errs, close } = await open({ stub: false, init, mic: true }); const posts = [];
const json = (r, j) => r.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify(j) });
await p.route('https://generativelanguage.googleapis.com/**', async r => {
  const q = r.request(), h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }; if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h });
  posts.push([q.url().replace(/.*v1beta/, ''), JSON.parse(q.postData())]);
  if (/:webrtc$/.test(q.url())) return json(r, { answer_sdp: 'ANSWER' }); if (/\/interactions$/.test(q.url())) return json(r, { id: 'i1' });
  await r.fulfill({ status: 200, headers: { ...h, 'content-type': 'text/event-stream' }, body: 'data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'gap', args: gap } }] }, finishReason: 'STOP' }] }) + '\n\n' });
});
const sent = t => p.evaluate(t => window.__live.sent.filter(e => e.event_type === t), t), until = async (f, what) => { for (let i = 0; i < 80; i++) { const v = await f(); if (v) return v; await p.waitForTimeout(100); } throw new Error('没等到：' + what); };
const line = () => p.evaluate(() => { const t = s => { const e = document.querySelector('#line ' + s); return e.hidden || e.classList.contains('off') ? '' : e.textContent.replace(/AI 生成$/, ''); }; return { q: t('.q'), u: t('.u'), a: t('.a') }; }), all = async () => JSON.stringify(await p.evaluate(() => window.__live.sent)) + JSON.stringify(posts.filter(x => /^\/interactions/.test(x[0]))) + await p.evaluate(() => document.body.textContent + document.querySelector('#line .q').ariaLabel);
/** 语音那头发来的事件：谁说了一句（先出字，过一会儿才说完）/ 助手调一个工具，等结果 */
let n = 0; const hears = (text, source = 'user') => p.evaluate(([id, text, source]) => { const t = (k, o) => ({ event_type: 'output.transcript.' + k, transcript_id: id, ...o }); window.__live.emit(t('start', { source }), t('delta', { text, transcription_type: 'final' })); setTimeout(() => window.__live.emit(t('stop')), 150); }, ['t' + ++n, text, source]);
const call = async (name, args = {}) => { const id = 'c' + ++n; await p.evaluate(e => window.__live.emit(e), { event_type: 'function_call', call_id: id, name, arguments: args }); return until(async () => { const r = (await sent('function_result')).find(e => e.call_id === id); return r && JSON.stringify(r.result); }, `${name} 的结果`); };
try {
  await p.waitForTimeout(500); await p.evaluate(() => import('/src/ai/watch.js').then(({ WAIT }) => Object.assign(WAIT, { see: 200, glyph: 5, offer: 1200, wrote: 1200, steady: 100 }))); assert.deepEqual(await line(), { q: '', u: '', a: '' }, '对话关着：什么都没有'); assert.equal(posts.length, 0); await p.click('#orb');
  await until(async () => (await sent('input.video.append')).length, '画面送进语音会话'); const [, body] = posts.find(x => x[0] === '/interactions');
  assert(await p.evaluate(() => window.__live.mic?.readyState === 'live'), '麦克风轨道'); assert.equal(await p.getAttribute('#orb', 'aria-pressed'), 'true');
  console.log('语音会话', body.model, '工具', body.tools?.map(t => t.name).join(',')); assert.equal(body.tools.map(t => t.name).join(), 'next,check,hint,tell,park,point,go');
  // 示例图上先记着一处：一打开就问，屏幕上一行字，声音交给语音助手。他说“先放下”，助手调 park
  const first = await until(async () => (await line()).q, '第一问'); assert(/瑞利散射/.test(first)); await until(async () => JSON.stringify(await sent('input')).includes(first), '第一问交给语音说出来'); await hears('先放下'); assert.match(await call('park', { q: 'G1' }), /放下/); await until(async () => (await line()).a === '好，先放下。', '放下');
  // 他开口：字幕出现；助手调用 next，由“脑”去看图找问题
  await hears('帮我看看哪里没想清楚'); await until(async () => /没想清楚/.test((await line()).u), '字幕'); const res = await call('next'); console.log('回给语音模型', res.slice(0, 120)); assert(/哪种颜色/.test(res)); assert.equal((await line()).q, gap.ask);
  assert(!LEAK.test(await all()) && !/最先进眼睛/.test(await all()), '答案或下一级提示泄露了');
  await hears(gap.ask, 'model'); await p.waitForTimeout(300); assert.equal((await line()).a, '', '助手念的就是屏幕上那句，不用再写一遍'); await p.screenshot({ path: shot('live') });
  // 要提示；停住以后征询也由它说出口；说“展示”，答案这时才出现，屏幕和声音是同一句
  assert.match(await call('hint', { q: 'G9' }), /已经结束/); assert.match(await call('hint', { q: 'G2' }), /最先进眼睛/); assert.equal((await line()).q, gap.hint); await until(async () => (await line()).a === OFFER, '征询'); await until(async () => JSON.stringify(await sent('input')).includes(OFFER), '征询交给语音说出来'); assert(!LEAK.test(await all()), '他还没要，答案就出现了');
  await hears('展示'); assert(LEAK.test(await call('tell', { q: 'G2' }))); const r = await line(); assert.equal(r.q, gap.answer + '\n用你自己的话写到图上吧。'); assert.equal(r.a, '');
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('button')].filter(e => e.checkVisibility() && !e.closest('#top,#wheel,#toast')).map(e => e.id).join()), 'orb', '屏幕上没有别的按钮');
  await p.click('#orb'); await p.waitForTimeout(300); assert.equal(await p.getAttribute('#orb', 'aria-pressed'), 'false'); assert.deepEqual(await line(), { q: '', u: '', a: '' }); assert((await sent('interaction.complete')).length, '会话正常结束'); assert.equal(await p.evaluate(() => window.__live.pcs), 1);
} catch (e) { errs.push('T ' + e.message + (e.stack || '').split('\n').filter(l => /live-voice.mjs:[3-9]\d/.test(l))[0]); await p.screenshot({ path: shot('live') }); }
console.log(errs.join('\n') || 'live voice ok'); await close(); process.exit(errs.length ? 1 : 0);
