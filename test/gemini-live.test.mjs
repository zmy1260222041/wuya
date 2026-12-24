// 用假的 fetch / RTCPeerConnection 回放 Live Interactions 的报文（事件名和字段取自官方 SDK 3.12.0 的类型定义）
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiLive } from '../src/ai/providers/gemini-live.js';

const API = 'https://generativelanguage.googleapis.com/v1beta', KEY = 'test-key-123';
let calls, pcs, reply, players;

class Channel {
  readyState = 'connecting'; bufferedAmount = 0; sent = [];
  send(s) { assert.equal(this.readyState, 'open'); assert.ok(Buffer.byteLength(s) <= 65536, '超过 DataChannel 上限'); this.sent.push(JSON.parse(s)); }
  open() { this.readyState = 'open'; this.onopen(); }
  drop() { this.readyState = 'closed'; this.onclose?.(); }
  emit(...evs) { this.onmessage({ data: JSON.stringify(evs.length === 1 ? evs[0] : { events: evs }) }); }
  of(type) { return this.sent.filter(e => e.event_type === type); }
}
class PC {
  connectionState = 'new'; sctp = { maxMessageSize: 65536 }; tx = []; energy = 0; secs = 0;
  constructor() { pcs.push(this); }
  createDataChannel(label) { this.label = label; this.madeBeforeOffer = !this.offered; return (this.dc = new Channel()); }
  addTransceiver(what, init) { const t = { what, init, sender: { track: typeof what === 'string' ? null : what, replaceTrack: async k => { if (this.closed) throw new DOMException('The peer connection is closed.', 'InvalidStateError'); t.sender.track = k; } } }; this.tx.push(t); return t; }
  async createOffer() { this.offered = true; if (reply.offer === false) await new Promise(() => {}); return { type: 'offer', sdp: 'OFFER' + pcs.length }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription(d) { this.remote = d; if (reply.open !== false) this.dc.open(); this.connectionState = 'connected'; this.ontrack({ track: { kind: 'audio' }, receiver: { getStats: async () => new Map([['a', { type: 'inbound-rtp', totalAudioEnergy: this.energy, totalSamplesDuration: this.secs }]]) } }); }
  close() { this.closed = true; this.connectionState = 'closed'; }
  /** 远端放 ms 毫秒声音，loud 为 false 就是静音 */
  async play(ms, loud) { for (; ms > 0; ms -= 200) { this.secs += 0.2; if (loud) this.energy += 0.2 * 0.1 ** 2; await tick(200); } }
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(r => setImmediate(r)); };
const tick = async ms => { for (; ms > 0; ms -= 100) { mock.timers.tick(Math.min(100, ms)); await flush(); } };

beforeEach(() => {
  calls = []; pcs = []; players = []; let n = 0;
  reply = { create: () => [200, { id: 'int/' + ++n }], webrtc: () => [200, { answer_sdp: 'ANSWER' }] };
  globalThis.RTCPeerConnection = PC; globalThis.MediaStream = class { constructor(t) { this.tracks = t; } };
  globalThis.document = { hidden: false, createElement: () => new Canvas() };
  globalThis.Audio = class { constructor() { players.push(this); } async play() {} };
  globalThis.fetch = async (url, { headers, body, method, signal }) => {
    signal.throwIfAborted(); calls.push({ url, headers, method, body: JSON.parse(body) });
    const [status, j] = await (url.endsWith(':webrtc') ? reply.webrtc : reply.create)(calls.at(-1));
    return new Response(typeof j === 'string' ? j : JSON.stringify(j), { status });
  };
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
});
afterEach(() => mock.timers.reset());

const TOOLS = [{ name: 'annotate', description: '批注', parameters: { type: 'object', properties: { note: { type: 'string' } } } }];
const mic = () => ({ stream: { id: 'mic' }, track: { kind: 'audio', enabled: true, stopped: false, stop() { this.stopped = true; } } });
/** 假画布：ink 是内容，编码大小与面积和质量成正比 */
class Canvas {
  width = 1280; height = 800; constructor(ink, size = 3000) { this.ink = ink; this.size = size; }
  getContext() { return { drawImage: c => { this.ink = c.ink; this.size = c.size; } }; }
  toDataURL(_, q) { return 'data:image/jpeg;base64,' + Buffer.alloc(Math.round(this.size * q * this.width * this.height / 1024000), this.ink).toString('base64'); }
}
const canvas = (...a) => new Canvas(...a);
async function live(opt = {}, over = {}) {
  const seen = { state: [], user: [], text: [], err: [], cut: 0, tool: [], ask: [] };
  const l = new GeminiLive({ key: KEY, lang: 'zh-CN', ...opt }, {
    onState: s => seen.state.push(s), onUser: (d, i) => seen.user.push([d, i.id, i.done]), onText: (d, i) => seen.text.push([d, i.id, i.done]),
    onTool: async c => { seen.tool.push(c); return '画好了'; }, onInterrupted: () => seen.cut++, onError: e => seen.err.push(e),
    onDelegate: async t => { seen.ask.push(t); return '已圈出瑞利散射'; }, ...over,
  });
  const m = mic(); await l.connect({ system: '你是朱批', tools: TOOLS, mic: m });
  return { l, seen, m, get pc() { return pcs.at(-1); }, get dc() { return pcs.at(-1).dc; } };
}
const say = (id, source, text) => [{ event_type: 'output.transcript.start', transcript_id: id, source }, { event_type: 'output.transcript.delta', transcript_id: id, text, transcription_type: 'final' }];
const stop = id => ({ event_type: 'output.transcript.stop', transcript_id: id });
const status = s => ({ event_type: 'interaction.status_update', interaction_id: 'x', status: s });

test('建连：REST 顺序、请求头、会话配置、SDP 交换', async () => {
  const { seen, m, pc } = await live();
  assert.deepEqual(calls.map(c => c.url), [`${API}/interactions`, `${API}/interactions/int%2F1:webrtc`]);
  for (const c of calls) { assert.equal(c.headers['x-goog-api-key'], KEY); assert.ok(!c.url.includes(KEY)); assert.deepEqual(Object.keys(c.headers).sort(), ['content-type', 'x-goog-api-key']); }
  assert.deepEqual(calls[0].body, {
    model: 'gemini-live-1', store: false, system_instruction: '你是朱批', tools: [{ type: 'function', ...TOOLS[0] }],
    generation_config: { thinking_level: 'low', speech_config: [{ voice: 'Fola', language: 'cmn-CN' }] },
  });
  assert.deepEqual(calls[1].body, { offer_sdp: 'OFFER1' }); assert.deepEqual(pc.remote, { type: 'answer', sdp: 'ANSWER' });
  assert.equal(pc.label, 'events'); assert.ok(pc.madeBeforeOffer);
  assert.equal(pc.tx[0].what, m.track); assert.deepEqual(pc.tx[0].init, { direction: 'sendrecv', streams: [m.stream] });
  assert.equal(pc.tx[1].what, 'video'); assert.equal(pc.tx[1].init.direction, 'recvonly');
  assert.equal(players[0].srcObject.tracks[0].kind, 'audio');
  assert.deepEqual(seen.state, ['connecting', 'listening']);
});

test('中转地址统一落到 v1beta', async () => {
  for (const base of ['https://p.example/g', 'https://p.example/g/', 'https://p.example/g/v1beta', 'https://p.example/g/v1']) { calls = []; await live({ base }); assert.equal(calls[0].url, 'https://p.example/g/v1beta/interactions'); }
});

test('key 无效（Google 回 400）报 auth，错误里不带 key', async () => {
  reply.create = () => [400, [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }]];
  const st = []; const l = new GeminiLive({ key: KEY }, { onState: s => st.push(s) });
  await assert.rejects(l.connect({ system: 's' }), e => e.name === 'ProviderError' && e.code === 'auth' && !JSON.stringify([e.message, e.hint, e.stack]).includes(KEY));
  assert.equal(calls.length, 1); assert.deepEqual(st, ['connecting', 'closed']);
});

test('不认 cmn-CN 时去掉语言重试；超额报 quota；断网报 network', async () => {
  let n = 0; reply.create = c => (c.body.generation_config.speech_config[0].language ? [400, { error: { message: 'Unsupported language', code: 'invalid_request' } }] : [200, { id: 'i' + ++n }]);
  await live(); assert.deepEqual(calls[1].body.generation_config.speech_config, [{ voice: 'Fola' }]);
  reply.create = () => [429, { error: { message: 'slow down', code: 'rate_limit_exceeded' } }]; await assert.rejects(live(), { code: 'quota' });
  reply.create = () => { throw new TypeError('Load failed'); }; await assert.rejects(live(), { code: 'network' });
});

test('转写：按 transcript_id 归属说话人，interim 不外传，兼容批量帧和二进制帧', async () => {
  const { dc, seen } = await live();
  dc.emit(...say('tr_0', 'user', '天空为什么'), { event_type: 'output.transcript.delta', transcript_id: 'tr_0', text: '是蓝', transcription_type: 'interim' });
  dc.onmessage({ data: new TextEncoder().encode(JSON.stringify({ event_type: 'output.transcript.delta', transcript_id: 'tr_0', text: '是蓝的', transcription_type: 'final' })).buffer });
  dc.emit(stop('tr_0'), { event_type: 'step.start', index: 0 }, { event_type: 'usage_update' }, ...say('tr_1', 'model', '因为瑞利散射。'), stop('tr_1')); dc.onmessage({ data: 'not json' });
  assert.deepEqual(seen.user, [['天空为什么', 'g1', false], ['是蓝的', 'g1', false], ['', 'g1', true]]);
  assert.deepEqual(seen.text.map(t => [t[0], t[2]]), [['因为瑞利散射。', false], ['', true]]); assert.equal(seen.text[0][1], seen.text[1][1]); assert.notEqual(seen.text[0][1], 'g1');
  assert.deepEqual(seen.ask, [], '有工具的模型不走 onDelegate');
  dc.emit(...say(undefined, 'user', '甲'), stop(), ...say(undefined, 'model', '乙'), stop()); assert.deepEqual([seen.user.at(-2)[0], seen.text.at(-2)[0]], ['甲', '乙'], 'transcript_id 在类型里是可选的，缺了也不能串');
});

test('工具：function_call → onTool → function_result，抛错时 is_error', async () => {
  const { dc, seen } = await live({}, { onTool: async c => { if (c.args.note === 'x') throw new Error('没有这个节点'); return '画好了'; } });
  dc.emit({ event_type: 'function_call', call_id: 'c1', name: 'annotate', arguments: { note: '缺一步' } }, { event_type: 'function_call', call_id: 'c2', name: 'annotate', arguments: { note: 'x' } }); await flush();
  assert.deepEqual(dc.of('function_result'), [
    { event_type: 'function_result', call_id: 'c1', name: 'annotate', is_error: false, result: { output: '画好了' } },
    { event_type: 'function_result', call_id: 'c2', name: 'annotate', is_error: true, result: { error: '没有这个节点' } }]);
  assert.deepEqual(seen.err, []);
});

test('画面：每路每秒最多一张、最新的赢、没变化不发、永远不超过 64 KiB', async () => {
  const { l, dc } = await live(), F = () => dc.of('input.video.append');
  l.look({ canvas: canvas(1), caption: '屏幕', id: 'view' }); l.look({ canvas: canvas(2), caption: '屏幕', id: 'view' }); l.look({ canvas: canvas(3), caption: '屏幕', id: 'view' }); l.look({ canvas: canvas(9), id: 'V1' }); await flush();
  assert.deepEqual(F().map(e => e.stream_id), ['view', 'V1']);
  assert.deepEqual({ ...F()[0], data: Buffer.from(F()[0].data, 'base64')[0] }, { event_type: 'input.video.append', mime_type: 'image/jpeg', data: 1, stream_id: 'view' });
  await tick(800); assert.equal(F().length, 2); await tick(400); assert.equal(F().length, 3); assert.equal(Buffer.from(F()[2].data, 'base64')[0], 3);
  await tick(2000); l.look({ canvas: canvas(3), caption: '屏幕', id: 'view' }); await tick(1500); assert.equal(F().length, 3, '同样的画面不重发');
  l.look({ canvas: canvas(4, 200_000), id: 'view' }); await tick(200); assert.equal(F().length, 4); assert.ok(Buffer.from(F()[3].data, 'base64').length <= 46 * 1024);
  dc.bufferedAmount = 1e6; l.look({ canvas: canvas(5), id: 'view' }); await tick(2000); assert.equal(F().length, 4, '通道堵着就不塞'); dc.bufferedAmount = 0; await tick(200); assert.equal(F().length, 5);
});

test('背景：gemini-live-1 用 interaction.update 整体替换系统指令，合并发送，说话时不打扰', async () => {
  const { l, dc } = await live(), U = () => dc.of('interaction.update');
  l.look({ canvas: canvas(1), caption: '用户屏幕', id: 'view' }); l.context('节点 N1、N2'); l.context('N1—N2'); await tick(200);
  assert.equal(U().length, 1); assert.deepEqual(Object.keys(U()[0]), ['event_type', 'system_instruction']);
  assert.match(U()[0].system_instruction, /^你是朱批[\s\S]*view：用户屏幕[\s\S]*节点 N1、N2\n\nN1—N2$/);
  dc.emit(...say('t', 'model', '嗯')); l.context('新增 N3'); await tick(600); assert.equal(U().length, 1);
  await tick(4000); assert.equal(U().length, 2); assert.ok(U()[1].system_instruction.endsWith('新增 N3'));
  for (let i = 0; i < 9; i++) l.context(i + '字'.repeat(3000)); await tick(3500); assert.ok(U()[2].system_instruction.length < 7000);
  assert.equal(dc.of('input').length, 0, '背景绝不能触发回答');
});

test('打字：先补背景，把还没发出去的画面内联进同一条 input', async () => {
  const { l, dc, seen } = await live();
  l.look({ canvas: canvas(1), caption: '屏幕', id: 'view' }); l.look({ canvas: canvas(2, 90_000), caption: '屏幕', id: 'view' }); l.context('刚改了 N2'); await l.say('这里"对"吗\n' + '长'.repeat(3000));
  assert.deepEqual(dc.sent.map(e => e.event_type), ['input.video.append', 'interaction.update', 'input']);
  const c = dc.sent[2].content; assert.deepEqual(c.map(p => p.type), ['text', 'image', 'text']); assert.equal(Buffer.from(c[1].data, 'base64')[0], 2); assert.ok(c[2].text.startsWith('这里"对"吗'));
  assert.equal(seen.state.at(-1), 'thinking');
  await l.say('再来'); assert.deepEqual(dc.sent.at(-1), { event_type: 'input', content: [{ type: 'text', text: '再来' }] });
});

test('状态：按远端音量判断在不在说，idle 之后声音放完才回到 listening', async () => {
  const { dc, pc, seen } = await live(), last = () => seen.state.at(-1);
  dc.emit(status('in_progress')); assert.equal(last(), 'listening', '没人问就不算在想'); dc.emit(...say('u', 'user', '为什么')); assert.equal(last(), 'thinking');
  dc.emit(...say('m', 'model', '好')); assert.equal(last(), 'speaking'); dc.emit(stop('m'), status('idle'));
  await pc.play(3000, true); assert.equal(last(), 'speaking'); await pc.play(1400, false); assert.equal(last(), 'listening');
  await pc.play(1000, true); dc.emit({ event_type: 'output.interrupted' }); assert.equal(seen.cut, 1); assert.equal(last(), 'listening');
  await pc.play(200, true); assert.equal(last(), 'listening', '打断后的尾音不算在说');
});

test('音量：来自远端音轨，安静、静音、被叫停、断开时都是 0', async () => {
  const { l, dc, pc } = await live(); assert.equal(l.level, 0); await pc.play(400, true); assert.ok(l.level > 0.8 && l.level <= 1, `${l.level}`);   // 振幅 0.1 约 -20 dB
  l.setMuted(true); assert.equal(l.level, 0); l.setMuted(false); assert.ok(l.level > 0.8); await pc.play(400, false); assert.equal(l.level, 0);
  dc.emit(status('in_progress'), ...say('a', 'model', '第一')); await pc.play(200, true); l.stop(); await pc.play(200, true); assert.equal(l.level, 0); l.close(); assert.equal(l.level, 0);
});

test('插话打断：迟到的字丢掉，下一句照常', async () => {
  const { dc, seen } = await live();
  dc.emit(...say('a', 'model', '我觉得'), { event_type: 'output.interrupted' }, { event_type: 'output.transcript.delta', transcript_id: 'a', text: '应该', transcription_type: 'final' }, stop('a'), ...say('b', 'model', '你说'), stop('b'));
  assert.deepEqual(seen.text.map(t => t[0]), ['我觉得', '你说', '']); assert.equal(seen.cut, 1);
});

test('stop（gemini-live-1）：静音 + immediate 输入，绝不发 interaction.cancel；残句和工具都不放行，之后恢复', async () => {
  const { l, dc, pc, seen } = await live(); l.stop(); assert.equal(dc.sent.length, 0, '没在说话时什么都不做');
  dc.emit(status('in_progress'), ...say('a', 'model', '第一')); l.stop();
  assert.equal(players[0].muted, true); assert.equal(seen.cut, 1); assert.equal(seen.state.at(-1), 'listening');
  assert.equal(dc.of('input').length, 1); assert.equal(dc.of('input')[0].mode, 'immediate'); assert.equal(dc.of('interaction.cancel').length, 0);
  dc.emit({ event_type: 'output.interrupted' }, { event_type: 'function_call', call_id: 'c', name: 'annotate', arguments: {} }, ...say('b', 'model', '好的'), stop('b')); await flush();
  assert.equal(seen.cut, 1); assert.deepEqual(seen.text.map(t => t[0]), ['第一']); assert.equal(seen.tool.length, 0); assert.equal(dc.of('function_result').length, 1);
  await pc.play(600, true); assert.equal(players[0].muted, true); dc.emit(status('idle')); await pc.play(1600, false); assert.equal(players[0].muted, false);
  dc.emit(status('in_progress'), ...say('c', 'model', '第二')); l.stop(); dc.emit(...say('u', 'user', '那')); assert.equal(players[0].muted, false, '用户再开口就放行');
});

test('只关声音不影响字幕', async () => {
  const { l, dc, seen } = await live(); l.setMuted(true); assert.equal(players[0].muted, true); dc.emit(...say('a', 'model', '嗯')); assert.equal(seen.text.length, 1); l.setMuted(false); assert.equal(players[0].muted, false);
});

test('全双工：不声明工具、不发文字、不发 update；说完一句交给 onDelegate', async () => {
  const { l, dc, pc, seen } = await live({ model: 'gemini-live-duplex-1' });
  assert.deepEqual(l.caps, { duplex: true, tools: false, textIn: false, images: true, sampleRate: 16000 }); assert.deepEqual(GeminiLive.caps.tools, true);
  assert.equal(calls[0].body.tools, undefined); assert.equal(calls[0].body.generation_config.thinking_level, 'low');
  dc.emit(...say('u', 'user', '把瑞利散射')); await tick(1000); dc.emit({ event_type: 'output.transcript.delta', transcript_id: 'u', text: '圈出来', transcription_type: 'final' }); await tick(1400); assert.deepEqual(seen.ask, []);
  await tick(200); assert.deepEqual(seen.ask, ['把瑞利散射圈出来'], '没有 stop 也按停顿断句');
  dc.emit({ event_type: 'output.transcript.delta', transcript_id: 'u', text: '还有这里', transcription_type: 'final' }, stop('u')); assert.deepEqual(seen.ask, ['把瑞利散射圈出来', '还有这里']);
  assert.deepEqual(seen.user.map(u => [u[1], u[2]]), [['g1', false], ['g1', false], ['g1', true], ['g2', false], ['g2', true]]);
  l.context('背景'); await l.say('打字'); dc.emit(...say('m', 'model', '好，')); await pc.play(400, true); l.stop();
  assert.equal(players[0].muted, true); assert.equal(seen.cut, 1); dc.emit({ event_type: 'output.transcript.delta', transcript_id: 'm', text: '马上', transcription_type: 'final' });
  await pc.play(1000, true); assert.equal(players[0].muted, true, '它还在说就继续静音'); await pc.play(1600, false); assert.equal(players[0].muted, false); dc.emit({ event_type: 'output.transcript.delta', transcript_id: 'm', text: '下一段', transcription_type: 'final' });
  assert.deepEqual(seen.text.map(t => t[0]), ['好，', '下一段']); assert.deepEqual(dc.sent, []);
});

test('requires_reconnection：同一个 interaction、同一支麦克风，断线期间打的字补发', async () => {
  const { l, dc, pc, m, seen } = await live(); await tick(11000); let go; reply.webrtc = () => new Promise(r => { go = () => r([200, { answer_sdp: 'A2' }]); });
  dc.emit({ event_type: 'interaction.requires_reconnection' }); await flush();
  assert.deepEqual(dc.sent.at(-1), { event_type: 'interaction.disconnect' }); assert.ok(pc.closed); assert.equal(seen.state.at(-1), 'connecting');
  await l.say('还在吗'); go(); await flush(); await flush();
  assert.equal(calls.length, 3); assert.equal(calls[2].url, calls[1].url); assert.equal(pcs.length, 2); assert.equal(pcs[1].tx[0].what, m.track); assert.equal(m.track.stopped, false);
  assert.deepEqual(pcs[1].dc.sent, [{ event_type: 'input', content: [{ type: 'text', text: '还在吗' }] }]); assert.deepEqual(seen.err, []);
  pc.dc.drop(); await tick(500); assert.equal(pcs.length, 2, '旧连接的关闭事件不算数');
});

test('会话已过期：带对话摘要和背景新开一个，并补上最后一张画面', async () => {
  const { l, dc, seen } = await live({ model: 'gemini-live-duplex-1' }); await tick(11000);
  l.look({ canvas: canvas(7), caption: '屏幕', id: 'view' }); await flush(); l.context('N1 是主题'); dc.emit(...say('u', 'user', '先讲散射'), stop('u'), ...say('m', 'model', '好'), stop('m'), ...say('m2', 'model', '接下来')); await flush();
  let n = 0; reply.webrtc = () => (n++ ? [200, { answer_sdp: 'A' }] : [404, { error: { message: 'Interaction not found' } }]);
  pcs[0].connectionState = 'failed'; pcs[0].onconnectionstatechange(); await tick(1200);
  assert.deepEqual(calls.slice(2).map(c => c.url.slice(API.length)), ['/interactions/int%2F1:webrtc', '/interactions', '/interactions/int%2F2:webrtc']);
  const s = calls[3].body.system_instruction; for (const w of ['view：屏幕', 'N1 是主题', '已圈出瑞利散射', '用户：先讲散射\n你：好\n你：接下来']) assert.ok(s.includes(w), w);
  assert.deepEqual([seen.text.at(-1)[0], seen.text.at(-1)[1] === seen.text.at(-2)[1], seen.text.at(-1)[2]], ['', true, true], '说到一半的话要收尾');
  const F = pcs.at(-1).dc.of('input.video.append'); assert.equal(F.length, 1); assert.equal(Buffer.from(F[0].data, 'base64')[0], 7);
  pcs.at(-1).dc.emit(...say('u', 'user', '继续')); assert.notEqual(seen.user.at(-1)[1], seen.user[0][1], '新会话的编号不和旧的撞'); assert.equal(seen.state.at(-1), 'listening');
});

test('连续 3 次续接失败才 onError + closed；切到后台时先不试', async () => {
  const { l, dc, seen } = await live(); await tick(11000); reply.webrtc = () => { throw new TypeError('Load failed'); }; reply.create = reply.webrtc;
  document.hidden = true; dc.drop(); await tick(5000); assert.equal(calls.length, 2); document.hidden = false; await tick(600); assert.equal(calls.length, 3); await tick(1100); assert.equal(calls.length, 4); assert.deepEqual(seen.err, []); await tick(3200);
  assert.equal(calls.length, 5); assert.equal(calls[4].url, `${API}/interactions`, '最后一次换新会话再试');
  assert.equal(seen.err.length, 1); assert.equal(seen.err[0].code, 'network'); assert.equal(seen.state.at(-1), 'closed'); await tick(20000); assert.equal(calls.length, 5); l.close();
});

test('刚连上就掉不会原地打转；长时间 disconnected 会主动重连', async () => {
  const { seen } = await live(); for (let i = 0; i < 6 && seen.state.at(-1) !== 'closed'; i++) { pcs.at(-1).dc.drop(); await tick(4000); }
  assert.equal(pcs.length, 3); assert.equal(seen.err.length, 1); assert.equal(seen.err[0].code, 'closed');
  await live(); await tick(11000); pcs.at(-1).connectionState = 'disconnected'; await tick(3500); assert.equal(pcs.length, 4); await tick(1000); assert.equal(pcs.length, 5);
});

test('服务端 error 事件：转成中文提示，不断开，同一条不重复', async () => {
  const { dc, seen } = await live(), e = { event_type: 'error', error: { code: 'quota_exceeded', message: 'Quota exceeded' } }; dc.emit(e, e, { event_type: 'error', error: { code: 'invalid_request', message: 'bad frame' } });
  assert.deepEqual(seen.err.map(x => x.code), ['quota', 'server']); assert.match(seen.err[1].hint, /bad frame/); assert.equal(seen.state.at(-1), 'listening');
});

test('setMic 不重新协商；close 发 interaction.complete，等到 completed 才断，不碰别人的麦克风', async () => {
  const { l, dc, pc, m, seen } = await live(), b = mic(); l.setMic(b); assert.equal(pc.tx[0].sender.track, b.track); l.setMic(null); assert.equal(pc.tx[0].sender.track, null); l.setMic(b);
  l.close(); l.close(); assert.deepEqual(dc.sent, [{ event_type: 'interaction.complete' }]); assert.equal(seen.state.filter(s => s === 'closed').length, 1); assert.equal(pc.tx[0].sender.track, null); assert.equal(m.track.stopped || b.track.stopped, false); assert.ok(!pc.closed);
  dc.emit(...say('z', 'model', '尾巴')); assert.equal(seen.text.length, 0); dc.emit({ event_type: 'interaction.completed' }); assert.ok(pc.closed);
  l.look({ canvas: canvas(1) }); l.context('x'); await l.say('x'); l.stop(); assert.equal(dc.sent.length, 1); await tick(3000); assert.equal(calls.length, 2);
  const two = await live(); two.l.close(); await tick(1600); assert.ok(two.pc.closed, '等不到 completed 也会断');
});

test('连接途中 close：connect 以 aborted 失败', async () => {
  reply.open = false; const l = new GeminiLive({ key: KEY }, {}), p = l.connect({ system: 's' }); p.catch(() => {}); await flush(); assert.equal(pcs.length, 1); l.close(); await assert.rejects(p, { code: 'aborted' }); assert.ok(pcs[0].closed);
});

/* ---------- 复查时补的回归 ---------- */
/** 让下一次续接停在信令阶段，返回放行函数 */
const hold = () => { let go; reply.webrtc = () => new Promise(r => { go = () => r([200, { answer_sdp: 'A2' }]); }); return async () => { go(); await flush(); await flush(); }; };
const inputs = dc => dc.of('input').map(e => e.content.at(-1).text);
const tainted = () => Object.assign(canvas(1), { toDataURL() { throw new DOMException('tainted', 'SecurityError'); } });

test('key 不会从报错里漏出去：格式不对时不发请求，服务端回显的也遮掉', async () => {
  const clean = k => e => { assert.equal(e.code, 'auth'); assert.ok(!(e.message + e.hint).includes(k), e.message); return true; };
  await assert.rejects(new GeminiLive({ key: 'AIzaSECRET\n甲' }, {}).connect({ system: 's' }), clean('AIzaSECRET')); await assert.rejects(new GeminiLive({}, {}).connect({ system: 's' }), { code: 'auth' }); assert.equal(calls.length, 0);
  reply.create = () => [403, { error: { code: 403, message: `Permission denied: Consumer 'api_key:${KEY}' has been suspended.` } }]; await assert.rejects(live(), clean(KEY));
});

test('createOffer 途中 close：promise 永远不落定也要以 aborted 结束', async () => {
  reply.offer = false; const l = new GeminiLive({ key: KEY }, {}), p = l.connect({ system: 's' }).catch(e => e.code); await flush(); assert.equal(calls.length, 1); l.close(); assert.equal(await Promise.race([p, flush().then(() => '挂住了')]), 'aborted'); assert.ok(pcs[0].closed);
});

test('重连建到一半时 close：不留连接，不再重试，不报错', async () => {
  const { l, dc, seen } = await live(); await tick(11000); reply.open = false; dc.drop(); await flush(); assert.equal(pcs.length, 2); l.close(); await tick(30000);
  assert.ok(pcs.every(p => p.closed)); assert.equal(pcs.length, 2); assert.equal(seen.state.at(-1), 'closed'); assert.deepEqual(seen.err, []);
});

test('等着重试时换麦克风：不误报，新连接用新的那支', async () => {
  const { l, dc, seen } = await live(); await tick(11000); let n = 0; reply.webrtc = () => { if (!n++) throw new TypeError('Load failed'); return [200, { answer_sdp: 'A2' }]; };
  dc.drop(); await flush(); const b = mic(); l.setMic(b); await tick(1500); assert.deepEqual(seen.err, []); assert.equal(pcs.at(-1).tx[0].sender.track, b.track);
});

test('断线丢了 transcript.stop：旧句子也要收尾，不能和下一句粘在一起', async () => {
  const { dc, seen } = await live(); await tick(11000); dc.emit(...say('u1', 'user', '前半句'), ...say('m1', 'model', '我在说')); dc.drop(); await flush();
  assert.deepEqual(seen.user, [['前半句', 'g1', false], ['', 'g1', true]]); assert.deepEqual(seen.text.map(t => [t[0], t[2]]), [['我在说', false], ['', true]]);
  pcs.at(-1).dc.emit({ event_type: 'output.transcript.delta', transcript_id: 'm1', text: '下文', transcription_type: 'final' }); assert.equal(seen.text.at(-1)[0], '下文'); assert.notEqual(seen.text.at(-1)[1], seen.text[0][1]);
});

test('断线期间打的字：排在最新背景后面；按了停止就不再发', async () => {
  const a = await live(); await tick(11000); let go = hold(); a.dc.drop(); a.l.context('新增 N9'); await a.l.say('N9 对吗'); await flush(); await go();
  assert.deepEqual(a.pc.dc.sent.map(e => e.event_type), ['interaction.update', 'input']);
  reply.webrtc = () => [200, { answer_sdp: 'A' }]; const b = await live(); await tick(11000); go = hold(); b.dc.drop(); await b.l.say('算了'); b.l.stop(); await flush(); await go(); assert.deepEqual(inputs(b.pc.dc), []);
});

test('同一刻连说两句：带着画面的前一句不能被后一句超过', async () => {
  const { l, dc } = await live(); l.look({ canvas: canvas(1) }); l.look({ canvas: canvas(2) }); l.say('甲'); await l.say('乙'); assert.deepEqual(inputs(dc), ['甲', '乙']); assert.deepEqual(dc.of('input').map(e => e.content.length), [3, 1]);
});

test('interaction.complete 之后什么都不再发', async () => {
  let done; const { l, dc } = await live({}, { onTool: () => new Promise(r => { done = r; }) }); dc.emit({ event_type: 'function_call', call_id: 'c', name: 'annotate', arguments: {} });
  l.look({ canvas: canvas(1) }); l.context('x'); const p = l.say('问'); l.close(); await p; done('ok'); await flush(); assert.deepEqual(dc.sent, [{ event_type: 'interaction.complete' }]);
});

test('画面编码失败不连累打字，只提示一次', async () => {
  const { l, dc, seen } = await live(); l.look({ canvas: tainted() }); await l.say('一'); l.look({ canvas: canvas(2) }); await tick(1200); l.look({ canvas: tainted() }); await tick(200); l.look({ canvas: tainted() }); await tick(3000);
  assert.deepEqual(inputs(dc), ['一']); assert.equal(dc.of('input.video.append').length, 1); assert.deepEqual(seen.err.map(e => e.code), ['config']);
});

test('太长的文字明说发不了；长文字挤不下的画面改走画面流', async () => {
  const { l, dc, seen } = await live(); await l.say('长'.repeat(30000)); assert.deepEqual(dc.sent, []); assert.deepEqual(seen.err.map(e => e.code), ['config']); assert.equal(seen.state.at(-1), 'listening');
  l.look({ canvas: canvas(1) }); await flush(); l.look({ canvas: canvas(2) }); await l.say('长'.repeat(21300)); assert.equal(dc.of('input')[0].content.length, 1); await tick(1500);
  assert.deepEqual(dc.of('input.video.append').map(e => Buffer.from(e.data, 'base64')[0]), [1, 2]);
});

test('再问一次又遇到同样的错误要再提示；很久以前的报错不当断线原因', async () => {
  const { l, dc, seen } = await live(), e = { event_type: 'error', error: { code: 'quota_exceeded', message: 'Quota exceeded' } };
  await l.say('一'); dc.emit(e, e); assert.equal(seen.err.length, 1); await l.say('二'); dc.emit(e); assert.equal(seen.err.length, 2); dc.emit(...say('u', 'user', '三'), stop('u'), e); assert.equal(seen.err.length, 3);
  await tick(600_000); for (let i = 0; i < 6 && seen.state.at(-1) !== 'closed'; i++) { pcs.at(-1).dc.drop(); await tick(4000); } assert.equal(seen.err.at(-1).code, 'closed');
});

test('停止之后不会又显示在思考；打过的字进断线摘要', async () => {
  const { l, dc, seen } = await live(); dc.emit(status('in_progress')); await l.say('N1 和 N2 有关系吗'); assert.equal(seen.state.at(-1), 'thinking'); l.stop(); await tick(6000); assert.equal(seen.state.at(-1), 'listening');
  await tick(6000); dc.emit(...say('m', 'model', '有'), stop('m'), { event_type: 'interaction.completed' }); await flush(); assert.match(calls.at(-2).body.system_instruction, /用户：N1 和 N2 有关系吗\n你：有$/);
});

test('同一轮两个工具调用：乱序完成、中途被插话，结果各回各的', async () => {
  const done = {}, { dc } = await live({}, { onTool: c => new Promise(r => { done[c.id] = r; }) }), call = id => ({ event_type: 'function_call', call_id: id, name: 'annotate', arguments: {} });
  dc.emit(call('c1'), call('c2'), { event_type: 'output.interrupted' }); done.c2('二'); await flush(); done.c1('一'); await flush(); assert.deepEqual(dc.of('function_result').map(e => [e.call_id, e.result.output]), [['c2', '二'], ['c1', '一']]);
});
