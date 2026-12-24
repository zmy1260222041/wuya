// OpenAI 两种语音会话。Realtime 用假 WebSocket 回放文档里的事件；Live 在真实 Chromium 里和页面内的假服务端走一遍真 WebRTC。
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { after, afterEach, before, describe, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OpenAIRealtime, fromB64, resampler, toB64 } from '../src/ai/providers/openai-realtime.js';
import { pieces } from '../src/ai/providers/openai-live.js';

const KEY = 'sk-test-abc123', tick = async (n = 12) => { for (let i = 0; i < n; i++) await null; };
const TOOL = { name: 'point', description: '圈出节点', parameters: { type: 'object', properties: { nodes: { type: 'array', items: { type: 'string' } } }, required: ['nodes'] } };

class FakeWS {
  static all = []; static script = null;                       // script(ws)：替换默认的握手过程
  constructor(url, protocols) { this.url = url; this.protocols = protocols; this.sent = []; this.open = true; FakeWS.all.push(this); queueMicrotask(() => (FakeWS.script ? FakeWS.script(this) : this.emit({ type: 'session.created', session: {} }))); }
  emit(ev) { this.onmessage?.({ data: JSON.stringify(ev) }); }
  send(s) { assert.ok(this.open, '往已关闭的连接发消息'); const e = JSON.parse(s); this.sent.push(e); if (e.type === 'session.update' && this.sent.length === 1 && !FakeWS.script) queueMicrotask(() => this.emit({ type: 'session.updated', session: e.session })); }
  close() { this.open = false; }
  drop(code = 1006, reason = '') { this.open = false; this.onclose?.({ code, reason }); }
  of(type) { return this.sent.filter(e => e.type === type); }
  take() { return this.sent.splice(0); }
}
class FakeSpeaker {                                             // playedMs 的语义与 audio.js 一致：flush 后归零，放空后下次 push 才归零
  static last; playing = false; playedMs = 0; pushed = 0;
  constructor(o) { this.o = o; FakeSpeaker.last = this; }
  push(p) { if (!this.playing) { this.playedMs = 0; this.pushed = 0; } this.pushed += p.length / 24; this.playing = true; this.cb?.('speaking'); }
  flush() { this.playing = false; this.playedMs = 0; this.pushed = 0; }
  drain() { this.playedMs = this.pushed; this.playing = false; this.cb?.('idle'); }
  onState(cb) { this.cb = cb; } close() { this.closed = true; }
}
const clock = () => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1.8e12 });
const pcm = ms => toB64(new Int16Array(ms * 24).fill(1000));
const canvas = name => ({ width: 800, height: 600, toDataURL: () => 'data:image/jpeg;base64,' + btoa(name) });
const fakeMic = (rate = 24000) => ({ rate, cbs: new Set(), onPcm(cb) { this.cbs.add(cb); return () => this.cbs.delete(cb); }, feed(x) { for (const cb of this.cbs) cb(x); } });

async function start({ cfg = {}, onTool = async () => '已圈出', mic = null, connect = true } = {}) {
  FakeWS.all = []; const log = [], hooks = { onTool: c => { log.push(['tool', c]); return onTool(c); } };
  for (const k of ['State', 'User', 'Text', 'Interrupted', 'Error']) hooks['on' + k] = (...a) => log.push([k.toLowerCase(), ...a]);
  const s = new OpenAIRealtime({ key: KEY, ...cfg }, hooks, { Speaker: FakeSpeaker, WebSocket: FakeWS });
  const done = s.connect({ system: '你是朱批', tools: [TOOL], mic });
  if (connect) { await done; FakeWS.all[0].hello = FakeWS.all[0].take(); }
  return { s, log, done, ws: FakeWS.all[0], sp: FakeSpeaker.last, of: k => log.filter(l => l[0] === k) };
}
/** 模型说一句话：created → 音频与字幕 → done */
const speak = (ws, r, item, ms, text) => {
  ws.emit({ type: 'response.created', response: { id: r, status: 'in_progress' } });
  ws.emit({ type: 'response.output_audio_transcript.delta', response_id: r, item_id: item, output_index: 0, content_index: 0, delta: text });
  ws.emit({ type: 'response.output_audio.delta', response_id: r, item_id: item, output_index: 0, content_index: 0, delta: pcm(ms) });
};
const spoken = (ws, r, item, text) => {
  ws.emit({ type: 'response.output_audio.done', response_id: r, item_id: item, output_index: 0, content_index: 0 });
  ws.emit({ type: 'response.output_audio_transcript.done', response_id: r, item_id: item, output_index: 0, content_index: 0, transcript: text });
};
const fnCall = (id, name = 'point', args = '{"nodes":["N3"]}') => ({ id: 'item_' + id, type: 'function_call', status: 'completed', call_id: id, name, arguments: args });
const finish = (ws, r, output = [], extra = {}) => ws.emit({ type: 'response.done', response: { id: r, object: 'realtime.response', status: 'completed', status_details: null, output, ...extra } });

afterEach(() => { FakeWS.script = null; mock.timers.reset(); });

describe('Realtime：握手与配置', () => {
  test('key 只走子协议；session.update 是 GA 结构', async () => {
    const { ws, s, of } = await start({ cfg: { lang: 'zh-CN' } }), [ev] = ws.hello, c = ev.session;
    assert.equal(ws.url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1');
    assert.deepEqual(ws.protocols, ['realtime', 'openai-insecure-api-key.' + KEY]);
    assert.deepEqual([ev.type, c.type, c.output_modalities], ['session.update', 'realtime', ['audio']]);
    assert.deepEqual(c.audio.input.format, { type: 'audio/pcm', rate: 24000 });
    assert.deepEqual(c.audio.input.transcription, { model: 'gpt-live-transcribe', languages: ['zh', 'en'] });
    assert.deepEqual(c.audio.input.turn_detection, { type: 'semantic_vad', eagerness: 'low', create_response: true, interrupt_response: true });
    assert.deepEqual(c.audio.output, { format: { type: 'audio/pcm', rate: 24000 }, voice: 'marin' });
    assert.deepEqual(c.tools[0], { type: 'function', ...TOOL });
    assert.equal(c.tools[1].name, 'wait_for_user');
    assert.ok(c.instructions.startsWith('你是朱批'));
    for (const old of ['modalities', 'voice', 'input_audio_format', 'turn_detection', 'input_audio_transcription', 'model']) assert.ok(!(old in c), old);
    assert.deepEqual(of('state').map(x => x[1]), ['connecting', 'listening']); s.close();
  });
  test('中转地址：http(s) 换成 ws(s)，去掉末尾的 /v1', async () => {
    const { ws } = await start({ cfg: { base: 'https://relay.example/relay/openai/v1/', model: 'gpt-realtime-2.1-mini' } });
    assert.equal(ws.url, 'wss://relay.example/relay/openai/v1/realtime?model=gpt-realtime-2.1-mini');
  });
  test('key 无效、握手被拒、key 格式不对，都不泄露 key', async () => {
    FakeWS.script = ws => { ws.emit({ type: 'error', error: { type: 'invalid_request_error', code: 'invalid_api_key', message: `Incorrect API key provided: ${KEY}.` } }); };
    const a = await start({ connect: false }); await assert.rejects(a.done, e => e.code === 'auth' && !e.message.includes(KEY));
    assert.ok(!FakeWS.all[0].open); assert.equal(a.of('state').at(-1)[1], 'closed');
    FakeWS.script = ws => ws.drop(1006);
    const b = await start({ connect: false }); await assert.rejects(b.done, e => e.code === 'network' && /API key/.test(e.hint));
    // 自己填的地址连不上：说出是哪个地址，并给出能走通的办法；key 只发到那里
    const c = await start({ connect: false, cfg: { base: 'https://relay.example/v1' } }); await assert.rejects(c.done, e => e.code === 'network' && /relay\.example/.test(e.hint) && /流式/.test(e.hint) && !e.hint.includes(KEY)); assert.deepEqual(FakeWS.all.map(w => new URL(w.url).host), ['relay.example']);
    for (const key of ['sk 1', 'sk-中文', '']) { const c = await start({ connect: false, cfg: { key } }); await assert.rejects(c.done, e => e.code === 'auth'); assert.equal(FakeWS.all.length, 0); }
  });
  test('连接途中关闭：立即以 aborted 结束；重复 close 无害', async () => {
    FakeWS.script = () => {}; const { s, done, ws, of } = await start({ connect: false }); await tick(); s.close(); s.close();
    await assert.rejects(done, e => e.code === 'aborted'); assert.ok(!ws.open); assert.equal(of('state').filter(x => x[1] === 'closed').length, 1);
  });
});

describe('Realtime：音频', () => {
  test('16 kHz 麦克风重采样到 24 kHz：时长、波形、跨块接缝都正确', async () => {
    const mic = fakeMic(16000), { s, ws } = await start({ mic }), N = 16000, f = 440;
    const x = Int16Array.from({ length: N }, (_, i) => 10000 * Math.sin(2 * Math.PI * f * i / 16000));
    for (let i = 0; i < N; i += 640) mic.feed(x.subarray(i, i + 640));
    const out = ws.of('input_audio_buffer.append').flatMap(e => [...fromB64(e.audio)]);
    assert.ok(Math.abs(out.length - 24000) < 8, `${out.length}`);
    const err = Math.max(...out.map((v, i) => Math.abs(v - 10000 * Math.sin(2 * Math.PI * f * i / 24000)))); assert.ok(err < 120, `最大误差 ${err}`);
    s.setMic(null); mic.feed(x.subarray(0, 640)); assert.equal(mic.cbs.size, 0); s.close();
  });
  test('48 → 24 kHz 时压低会混叠的高频', () => {
    const rs = resampler(48000, 24000), tone = f => { const o = rs(Int16Array.from({ length: 9600 }, (_, i) => 10000 * Math.sin(2 * Math.PI * f * i / 48000))).slice(50); return Math.sqrt(o.reduce((m, v) => m + v * v, 0) / o.length); };
    assert.ok(tone(500) > 6900); assert.ok(tone(23000) < 200);
  });
  test('话说到一半关掉麦克风：替 VAD 收尾并要求回答', async () => {
    const { s, ws } = await start({ mic: fakeMic() }); ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u1' });
    s.setMic(null); assert.deepEqual(ws.take().map(e => e.type), ['input_audio_buffer.commit', 'response.create']);
  });
  test('用户转写：增量透传，终稿只补尾巴', async () => {
    const { ws, of } = await start(), T = 'conversation.item.input_audio_transcription.';
    ws.emit({ type: T + 'delta', item_id: 'u1', content_index: 0, delta: '为什么天' }); ws.emit({ type: T + 'completed', item_id: 'u1', content_index: 0, transcript: '为什么天是蓝的？' });
    ws.emit({ type: T + 'completed', item_id: 'u2', content_index: 0, transcript: '嗯' });
    ws.emit({ type: T + 'failed', item_id: 'u3', content_index: 0, error: { type: 'transcription_error', code: 'audio_unintelligible', message: 'x' } });
    assert.deepEqual(of('user').map(([, d, o]) => [d, o.id, o.done]), [['为什么天', 'u1', false], ['是蓝的？', 'u1', true], ['嗯', 'u2', true], ['', 'u3', true]]);
  });
});

test('Realtime：音量来自播放器，没连上时是 0', async () => {
  const fresh = new OpenAIRealtime({ key: KEY }, {}, { Speaker: FakeSpeaker, WebSocket: FakeWS }); assert.equal(fresh.level, 0);
  const { s, sp } = await start(); assert.equal(s.level, 0); sp.level = 0.6; assert.equal(s.level, 0.6); s.close();
});

describe('Realtime：打断', () => {
  test('用户插话：停播、按听到的长度截断、丢弃迟到的音频', async () => {
    const { ws, sp, of } = await start(); speak(ws, 'r1', 'm1', 2000, '天空是蓝的，因为'); assert.equal(of('state').at(-1)[1], 'speaking');
    sp.playedMs = 740; ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 5000, item_id: 'u2' });
    const [t, ...rest] = ws.take(); delete t.event_id;
    assert.deepEqual(t, { type: 'conversation.item.truncate', item_id: 'm1', content_index: 0, audio_end_ms: 740 });
    assert.equal(rest.length, 0, '服务器会自己取消，不用再发 response.cancel');
    assert.equal(sp.playing, false); assert.equal(of('interrupted').length, 1); assert.equal(of('state').at(-1)[1], 'listening');
  });
  test('被取消的回答迟到的内容不出声、不上字幕', async () => {
    const { ws, sp, of } = await start(); speak(ws, 'r1', 'm1', 1000, '甲'); ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u' });
    ws.emit({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'm1', content_index: 0, delta: pcm(500) }); ws.emit({ type: 'response.output_audio_transcript.delta', response_id: 'r1', item_id: 'm1', delta: '乙' });
    finish(ws, 'r1', [fnCall('c9')], { status: 'cancelled', status_details: { type: 'cancelled', reason: 'turn_detected' } });
    assert.equal(sp.playing, false); assert.deepEqual(of('text').map(x => x[1]), ['甲']); assert.equal(of('tool').length, 0);
    assert.equal(ws.of('response.create').length, 0);
    ws.emit({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 900, item_id: 'u' }); speak(ws, 'r2', 'm2', 300, '丙'); assert.equal(sp.playing, true); assert.equal(of('text').at(-1)[1], '丙');
  });
  test('排队的两句：听完的不动，正在放的截到位，没放的截到 0；已放完的不截', async () => {
    const { ws, sp } = await start(); const items = [['r1', 'm1'], ['r2', 'm2'], ['r3', 'm3']];
    for (const [r, m] of items) { speak(ws, r, m, 1000, m); spoken(ws, r, m, m); finish(ws, r); }
    sp.playedMs = 1300; ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u' });
    assert.deepEqual(ws.of('conversation.item.truncate').map(e => [e.item_id, e.audio_end_ms]), [['m2', 300], ['m3', 0]]);
    ws.take(); speak(ws, 'r4', 'm4', 1000, '丁'); spoken(ws, 'r4', 'm4', '丁'); finish(ws, 'r4'); sp.drain();
    ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u' }); assert.equal(ws.of('conversation.item.truncate').length, 0);
  });
  test('一句话中途断流（播放器重新计时）后被打断，长度仍然算对', async () => {
    const { ws, sp } = await start(); speak(ws, 'r1', 'm1', 800, '甲'); sp.drain();
    ws.emit({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'm1', content_index: 0, delta: pcm(600) }); sp.playedMs = 250;
    ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u' }); assert.equal(ws.of('conversation.item.truncate')[0].audio_end_ms, 1050);
  });
  test('断线时旧声音还没放完：重连后的新一句排在它后面，截断长度要扣掉旧声音', async () => {
    clock(); const { ws, sp } = await start(); mock.timers.tick(60000); speak(ws, 'r1', 'm1', 3000, '因为'); sp.playedMs = 400; ws.drop(1006); mock.timers.tick(500); await tick(30);
    const w2 = FakeWS.all[1]; speak(w2, 'r2', 'm2', 2000, '接着说'); sp.playedMs = 3500; w2.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u' });
    assert.deepEqual(w2.of('conversation.item.truncate').map(e => [e.item_id, e.audio_end_ms]), [['m2', 500]]);
  });
  test('按停止：取消并截断；请求还没编号时也能取消', async () => {
    const { s, ws, sp, of } = await start(); speak(ws, 'r1', 'm1', 1000, '甲'); sp.playedMs = 100; s.stop();
    assert.deepEqual(ws.take().map(e => [e.type, e.response_id ?? e.audio_end_ms]), [['response.cancel', 'r1'], ['conversation.item.truncate', 100]]); assert.equal(of('interrupted').length, 1);
    finish(ws, 'r1', [], { status: 'cancelled' });
    await s.say('你好'); assert.equal(ws.of('response.create').length, 1); s.stop(); assert.equal(ws.of('response.cancel').length, 0);
    ws.emit({ type: 'response.created', response: { id: 'r2' } }); assert.equal(ws.of('response.cancel')[0].response_id, 'r2');
    finish(ws, 'r2', [], { status: 'cancelled' }); assert.equal(ws.of('response.create').length, 1); assert.equal(of('state').at(-1)[1], 'listening');
  });
});

describe('Realtime：工具', () => {
  test('一轮多个调用：各执行一次，全部交回后只发一次 response.create', async () => {
    const wait = {}, { ws, of } = await start({ onTool: c => new Promise(r => { wait[c.id] = r; }) });
    ws.emit({ type: 'response.created', response: { id: 'r1' } });
    const calls = [fnCall('c1'), fnCall('c2', 'point', '{"nodes":["N5"]}')];
    for (const item of calls) ws.emit({ type: 'response.output_item.done', response_id: 'r1', output_index: 0, item });
    assert.deepEqual(of('tool').map(x => x[1]), [{ id: 'c1', name: 'point', args: { nodes: ['N3'] } }, { id: 'c2', name: 'point', args: { nodes: ['N5'] } }]);
    wait.c2('乙'); await tick(); finish(ws, 'r1', calls); await tick();
    assert.equal(of('tool').length, 2); assert.equal(ws.of('response.create').length, 0); assert.equal(of('state').at(-1)[1], 'thinking');
    wait.c1('甲'); await tick();
    assert.deepEqual(ws.sent.map(e => e.item ? [e.item.type, e.item.call_id, e.item.output] : e.type), [['function_call_output', 'c2', '乙'], ['function_call_output', 'c1', '甲'], 'response.create']);
  });
  test('wait_for_user：不出声、不执行、不再要求回答；和落笔同时调用也一样', async () => {
    const { ws, of } = await start(); ws.emit({ type: 'response.created', response: { id: 'r1' } }); finish(ws, 'r1', [fnCall('w1', 'wait_for_user', '{}')]); await tick();
    ws.emit({ type: 'response.created', response: { id: 'r2' } }); finish(ws, 'r2', [fnCall('c1'), fnCall('w2', 'wait_for_user', '{}')]); await tick();
    assert.deepEqual(ws.sent.map(e => [e.item?.call_id, e.item?.output]), [['w1', ''], ['w2', ''], ['c1', '已圈出']]); assert.equal(of('tool').length, 1); assert.equal(of('state').at(-1)[1], 'listening');
  });
  test('工具抛错、参数残缺都如实告诉模型', async () => {
    const { ws } = await start({ onTool: async () => { throw new Error('画布忙'); } }); ws.emit({ type: 'response.created', response: { id: 'r1' } });
    finish(ws, 'r1', [fnCall('c1'), fnCall('c2', 'point', '{"nodes":["N')]); await tick();
    assert.deepEqual(new Set(ws.of('conversation.item.create').map(e => e.item.output)), new Set(['执行失败：画布忙', '参数不完整，没有执行'])); assert.equal(ws.of('response.create').length, 1);
  });
  test('工具运行时用户又开口，或按了停止：交回结果但不催回答', async () => {
    for (const how of ['speech', 'stop']) {
      let ok; const { s, ws } = await start({ onTool: () => new Promise(r => { ok = r; }) }); ws.emit({ type: 'response.created', response: { id: 'r1' } }); finish(ws, 'r1', [fnCall('c1')]);
      if (how === 'speech') ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u' }); else s.stop();
      ok('好了'); await tick(); assert.deepEqual(ws.sent.map(e => e.type), ['conversation.item.create'], how);
    }
  });
});

describe('Realtime：画面、文字、背景', () => {
  test('同 id 换图：先建新条目再删旧的；最多三张；都不要求回答', async () => {
    clock(); const { s, ws } = await start();
    s.look({ canvas: canvas('A1'), caption: '全图', id: 'a' }); await tick(); const [e] = ws.take();
    assert.deepEqual(e.item.content, [{ type: 'input_text', text: '全图' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,' + btoa('A1'), detail: 'high' }]); assert.equal(e.item.role, 'user'); assert.ok(e.item.id.length <= 32);
    s.look({ canvas: canvas('A2'), caption: '全图', id: 'a' }); s.look({ canvas: canvas('A3'), caption: '全图', id: 'a' }); await tick(); assert.equal(ws.sent.length, 0, '一秒内只排队');
    mock.timers.tick(1000); await tick(); const [n, d] = ws.take(); assert.ok(n.item.content[1].image_url.endsWith(btoa('A3'))); assert.deepEqual([d.type, d.item_id], ['conversation.item.delete', e.item.id]); assert.notEqual(n.item.id, e.item.id);
    for (const id of ['b', 'c', 'd']) { s.look({ canvas: canvas(id), caption: id, id }); await tick(); }
    assert.deepEqual(ws.of('conversation.item.delete').map(x => x.item_id), [n.item.id]); assert.equal(ws.of('response.create').length, 0);
    ws.emit({ type: 'error', error: { type: 'invalid_request_error', code: 'item_not_found', message: 'x', event_id: ws.of('conversation.item.delete')[0].event_id } });
  });
  test('打字提问：打断旧回答，最新画面先到，等旧回答结束才要新回答', async () => {
    clock(); const { s, ws } = await start();
    s.look({ canvas: canvas('v1'), caption: '屏幕', id: 'view' }); await tick(); speak(ws, 'r1', 'm1', 900, '甲'); ws.take();
    s.look({ canvas: canvas('v2'), caption: '屏幕', id: 'view' }); s.context('结构'); await s.say('漏了什么？');
    assert.deepEqual(ws.sent.map(e => [e.type, e.item?.role]), [['conversation.item.create', 'system'], ['response.cancel', undefined], ['conversation.item.truncate', undefined], ['conversation.item.create', 'user'], ['conversation.item.delete', undefined], ['conversation.item.create', 'user']]);
    assert.ok(ws.sent[3].item.content[1].image_url.endsWith(btoa('v2'))); assert.deepEqual(ws.sent[5].item.content, [{ type: 'input_text', text: '漏了什么？' }]);
    finish(ws, 'r1', [], { status: 'cancelled' }); assert.equal(ws.of('response.create').length, 1);
  });
  test('编排层让它念的话不算用户说的', async () => {
    clock(); const { s, ws } = await start(), line = '（系统）把这句话自然地说给用户：“为什么？”'; await s.say(line); assert.equal(ws.sent[0].item.role, 'system'); assert.equal(ws.sent[1].type, 'response.create');
    mock.timers.tick(60000); ws.drop(1006); mock.timers.tick(500); await tick(30); const recap = FakeWS.all[1].sent[1].item.content[0].text; assert.ok(recap.includes('系统：' + line) && !/^用户：/m.test(recap), recap);
  });
  test('与 VAD 自动回答撞车：不报错，等它说完再补发', async () => {
    const { s, ws, of } = await start(); await s.say('在吗'); const id = ws.of('response.create')[0].event_id; ws.emit({ type: 'response.created', response: { id: 'vad' } });
    ws.emit({ type: 'error', error: { type: 'invalid_request_error', code: 'conversation_already_has_active_response', message: 'Conversation already has an active response', event_id: id } });
    assert.equal(ws.of('response.create').length, 1); finish(ws, 'vad'); assert.equal(ws.of('response.create').length, 2); assert.equal(of('error').length, 0);
  });
  test('按了停止之后，撞车错误、断线重连都不能让它又开口', async () => {
    const a = await start(); await a.s.say('在吗'); const id = a.ws.of('response.create')[0].event_id; a.s.stop(); a.ws.emit({ type: 'response.created', response: { id: 'vad' } });
    a.ws.emit({ type: 'error', error: { type: 'invalid_request_error', code: 'conversation_already_has_active_response', message: 'Conversation already has an active response', event_id: id } });
    finish(a.ws, 'vad', [], { status: 'cancelled' }); assert.equal(a.ws.of('response.create').length, 1);
    clock(); const b = await start(); mock.timers.tick(60000); await b.s.say('在吗'); b.s.stop(); b.ws.drop(1006); mock.timers.tick(500); await tick(30); assert.equal(FakeWS.all[1].of('response.create').length, 0);
  });
  test('上一问的请求失败，排在后面的那一问照样要答', async () => {
    const { s, ws, of } = await start(); await s.say('甲'); const id = ws.of('response.create')[0].event_id; await s.say('乙'); assert.equal(ws.of('response.create').length, 1);
    ws.emit({ type: 'error', error: { type: 'server_error', code: null, message: 'oops', event_id: id } }); assert.equal(ws.of('response.create').length, 2); assert.equal(of('error').length, 1);
  });
  test('背景信息只留最近三条', async () => { const { s, ws } = await start(); for (let i = 0; i < 6; i++) s.context('结构' + i); assert.equal(ws.of('conversation.item.create').length, 6); assert.equal(ws.of('conversation.item.delete').length, 3); assert.equal(ws.of('response.create').length, 0); });
  test('静音：改为只出文字，在途音频不播', async () => {
    const { s, ws, sp, of } = await start(); speak(ws, 'r1', 'm1', 500, '甲'); s.setMuted(true); assert.equal(sp.playing, false);
    assert.deepEqual(ws.of('session.update')[0].session, { type: 'realtime', output_modalities: ['text'] });
    ws.emit({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'm1', content_index: 0, delta: pcm(100) }); assert.equal(sp.playing, false);
    finish(ws, 'r1'); ws.emit({ type: 'response.created', response: { id: 'r2' } }); ws.emit({ type: 'response.output_text.delta', response_id: 'r2', item_id: 'm2', delta: '文字' }); assert.equal(of('text').at(-1)[1], '文字');
  });
});

describe('Realtime：断线与错误', () => {
  test('断线后重连，补上对话、背景和画面', async () => {
    clock(); const { s, ws, log, of } = await start();
    s.look({ canvas: canvas('v1'), caption: '屏幕', id: 'view' }); s.context('结构说明'); await tick();
    ws.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: '天为什么蓝' }); speak(ws, 'r1', 'm1', 500, '因为散射'); spoken(ws, 'r1', 'm1', '因为散射'); finish(ws, 'r1');
    mock.timers.tick(60000); ws.drop(1001); assert.equal(of('state').at(-1)[1], 'connecting'); await s.say('那傍晚呢？'); await tick();
    mock.timers.tick(500); await tick(30); const w2 = FakeWS.all[1]; assert.equal(FakeWS.all.length, 2);
    const [cfg, recap, fact, img, ask] = w2.sent; assert.equal(cfg.type, 'session.update');
    assert.match(recap.item.content[0].text, /用户：天为什么蓝\n你：因为散射\n用户：那傍晚呢？/); assert.equal(fact.item.content[0].text, '结构说明'); assert.ok(img.item.content[1].image_url.endsWith(btoa('v1'))); assert.equal(ask.type, 'response.create');
    assert.equal(of('error').length, 0); assert.ok(!log.some(l => l[1] === 'closed'));
  });
  test('答到一半断线：接上以后继续答', async () => {
    clock(); const { ws } = await start(); mock.timers.tick(60000); speak(ws, 'r1', 'm1', 500, '因为'); ws.drop(1006); mock.timers.tick(500); await tick(30);
    assert.match(FakeWS.all[1].sent[1].item.content[0].text, /你：因为/); assert.equal(FakeWS.all[1].of('response.create').length, 1);
  });
  test('用户说到一半断线：这句字幕要收尾，也要进摘要', async () => {
    clock(); const { ws, of } = await start(); mock.timers.tick(60000); ws.emit({ type: 'input_audio_buffer.speech_started', audio_start_ms: 0, item_id: 'u1' }); ws.emit({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'u1', delta: '我觉得蓝光' }); ws.drop(1006);
    assert.deepEqual(of('user').at(-1).slice(1), ['', { id: 'u1', done: true }]); mock.timers.tick(500); await tick(30); assert.match(FakeWS.all[1].sent[1].item.content[0].text, /用户：我觉得蓝光/);
  });
  test('工具没跑完、response.done 也没到就断线：等结果出来再答，不空口先答', async () => {
    clock(); let ok; const { ws } = await start({ onTool: () => new Promise(r => { ok = r; }) }); mock.timers.tick(60000); ws.emit({ type: 'response.created', response: { id: 'r1' } }); ws.emit({ type: 'response.output_item.done', response_id: 'r1', output_index: 0, item: fnCall('c1') });
    ws.drop(1006); mock.timers.tick(500); await tick(30); const w2 = FakeWS.all[1]; assert.deepEqual(w2.take().map(e => e.type), ['session.update']);
    ok('照原话问他：为什么？'); await tick(30); assert.deepEqual(w2.sent.map(e => e.item?.content[0].text ?? e.type), ['point 的结果：照原话问他：为什么？', 'response.create']);
  });
  test('握手途中切换静音：就绪后补发', async () => {
    let ws; FakeWS.script = w => { ws = w; w.emit({ type: 'session.created', session: {} }); }; const { s, done } = await start({ connect: false }); await tick(); s.setMuted(true); ws.emit({ type: 'session.updated', session: {} }); await done;
    assert.deepEqual(ws.sent.map(e => e.session.output_modalities), [['audio'], ['text']]);
  });
  test('回答被内容过滤截断：告诉用户，但不断开', async () => {
    const { ws, of } = await start(); speak(ws, 'r1', 'm1', 100, '甲'); finish(ws, 'r1', [], { status: 'incomplete', status_details: { type: 'incomplete', reason: 'content_filter' } }); assert.match(of('error')[0][1].hint, /内容安全/); assert.ok(ws.open);
  });
  test('连续三次连不上才放弃；额度用完则立刻停', async () => {
    clock(); const { ws, of } = await start(); mock.timers.tick(60000); FakeWS.script = w => w.drop(1006);
    ws.drop(1006); for (const [ms, n] of [[500, 2], [1500, 3]]) { mock.timers.tick(ms); await tick(30); assert.equal(FakeWS.all.length, n); assert.equal(of('error').length, 0); }
    mock.timers.tick(4500); await tick(30); assert.equal(FakeWS.all.length, 4); assert.equal(of('error').length, 1); assert.equal(of('state').at(-1)[1], 'closed'); assert.ok(FakeSpeaker.last.closed);
    FakeWS.script = null; const b = await start(); b.ws.emit({ type: 'response.created', response: { id: 'r' } });
    finish(b.ws, 'r', [], { status: 'failed', status_details: { type: 'failed', error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota' } } });
    assert.equal(b.of('error')[0][1].code, 'quota'); assert.equal(b.of('state').at(-1)[1], 'closed'); await tick(); assert.equal(FakeWS.all.length, 1);
  });
  test('普通错误上报但不断开', async () => { const { ws, of } = await start(); ws.emit({ type: 'error', error: { type: 'server_error', code: null, message: 'oops' } }); assert.equal(of('error')[0][1].code, 'server'); assert.ok(ws.open); });
});

test('Live：长文按 500 token 上限切开，不丢字，尽量断在句末', () => {
  const zh = '这一步从散射直接跳到了结论，中间缺了波长的影响。'.repeat(60), out = pieces(zh);
  assert.equal(out.join(''), zh); assert.ok(out.length > 1 && out.every(p => [...p].length <= 375 && p.endsWith('。')));
  assert.ok(pieces('字'.repeat(1000)).every(p => p.length <= 375)); assert.ok(pieces('😀'.repeat(400)).every(p => [...p].length <= 150)); assert.deepEqual(pieces('  '), []); assert.deepEqual(pieces('短'), ['短']);
});

/* ---------- Live：真实 Chromium + 真 WebRTC，服务端是页面里的另一个 RTCPeerConnection ---------- */
let chromium; try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* 没装就跳过 */ }

/** 页面里的假服务端：只收 H.264，能发事件、能出声，并记下收到的一切 */
function fakeOpenAI() {
  const F = window.F = { msgs: [], log: [], sessions: 0, video: true };
  const ac = new AudioContext(), tone = () => { const o = ac.createOscillator(), g = ac.createGain(), d = ac.createMediaStreamDestination(); g.gain.value = 0; o.connect(g).connect(d); o.start(); return { gain: g.gain, track: d.stream.getAudioTracks()[0], stream: d.stream }; };
  F.mic = tone(); F.mic.gain.value = 0.3;
  F.answer = async sdp => {
    const pc = F.pc = new RTCPeerConnection(), v = F.voice = tone(); F.sessions++; F.el = document.createElement('video'); F.el.muted = F.el.autoplay = true;
    pc.ondatachannel = ({ channel }) => { F.dc = channel; channel.onmessage = m => F.msgs.push(JSON.parse(m.data)); channel.onopen = () => F.send({ type: 'session.started', event_id: 'e', session: { id: 'live_123' } }); };
    pc.ontrack = e => { if (e.track.kind === 'video') F.el.srcObject = new MediaStream([e.track]); else { F.ear = new Audio(); F.ear.srcObject = new MediaStream([e.track]); F.ear.play(); } };
    await pc.setRemoteDescription({ type: 'offer', sdp }); pc.addTrack(v.track, v.stream);
    const t = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
    if (F.video) t.setCodecPreferences(RTCRtpReceiver.getCapabilities('video').codecs.filter(c => /h264/i.test(c.mimeType))); else t.direction = 'inactive';
    await pc.setLocalDescription(await pc.createAnswer());
    await new Promise(ok => { const f = () => pc.iceGatheringState === 'complete' && ok(); pc.onicegatheringstatechange = f; f(); });
    return pc.localDescription.sdp;
  };
  F.send = e => F.dc.send(JSON.stringify(e));
  F.stat = async (kind, key) => [...(await F.pc.getStats()).values()].find(s => s.type === 'inbound-rtp' && s.kind === kind)?.[key] ?? 0;
  F.until = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise(r => setTimeout(r, 30))) { const v = await f(); if (v) return v; } throw new Error('等不到：' + f); };
  F.take = () => F.msgs.splice(0).map(({ event_id, ...m }) => m);
  F.open = async (cfg = {}, mic = F.mic) => {
    const { OpenAILive } = await import('/src/ai/providers/openai-live.js'), hooks = { onDelegate: async t => { F.log.push(['delegate', t]); return F.reply; } };
    for (const k of ['State', 'User', 'Text', 'Interrupted', 'Error']) hooks['on' + k] = (...a) => F.log.push([k.toLowerCase(), ...a.map(x => (x instanceof Error ? { code: x.code, hint: x.hint } : x))]);
    const s = window.S = new OpenAILive({ key: 'sk-test-abc123', base: '/relay/openai', ...cfg }, hooks); await s.connect({ system: '你是朱批', mic }); return s;
  };
  F.of = k => F.log.filter(l => l[0] === k);
}

describe('Live：WebRTC', { skip: !chromium && '没有 Playwright' }, () => {
  let browser, server, origin, page, posts = [], reply = null;
  before(async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    server = createServer(async (req, res) => {
      if (req.method === 'POST') {
        let body = ''; for await (const c of req) body += c; posts.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
        if (reply) { res.writeHead(reply[0], { 'content-type': 'text/plain', ...reply[2] }); return res.end(reply[1]); }
        const sdp = await page.evaluate(s => F.answer(s), JSON.parse(body).transport.sdp); res.writeHead(201, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ session: { id: 'live_123' }, transport: { type: 'webrtc', sdp } }));
      }
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><body>'); }
      res.writeHead(200, { 'content-type': 'text/javascript' }); createReadStream(root + req.url).on('error', () => res.end()).pipe(res);
    }).listen(0, '127.0.0.1');
    await new Promise(ok => server.once('listening', ok)); origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  });
  after(async () => { await browser?.close(); server?.close(); });
  const fresh = async () => { await page?.close(); posts = []; reply = null; page = await browser.newPage(); page.on('pageerror', e => assert.fail(e)); await page.goto(origin); await page.evaluate(fakeOpenAI); };

  test('建会话的请求、画面、委托、叫停、收尾', async () => {
    await fresh();
    const r = await page.evaluate(async () => {
      const s = await F.open(), out = { caps: s.caps, hello: F.take(), state: F.of('state').map(x => x[1]) };
      out.mic = await F.until(async () => (await F.stat('audio', 'totalAudioEnergy')) > 0.001);
      // 画面：左红右蓝的宽图，应居中、上下留白、满分辨率
      const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 600 }), x = c.getContext('2d'); x.fillStyle = '#d00'; x.fillRect(0, 0, 600, 600); x.fillStyle = '#00d'; x.fillRect(600, 0, 600, 600);
      s.look({ canvas: c, caption: '用户屏幕现在的画面', id: 'view' }); s.look({ canvas: c, caption: '用户屏幕现在的画面', id: 'view' });
      await F.until(async () => F.el.videoWidth === 1088 && await F.stat('video', 'framesDecoded') >= 5);
      const d = Object.assign(document.createElement('canvas'), { width: 1088, height: 816 }), y = d.getContext('2d'); y.drawImage(F.el, 0, 0); out.px = [[20, 20], [200, 408], [900, 408], [544, 800]].map(p => [...y.getImageData(...p, 1, 1).data].slice(0, 3));
      await new Promise(r => setTimeout(r, 1500)); const n = await F.stat('video', 'framesDecoded'); await new Promise(r => setTimeout(r, 700)); out.idleFrames = await F.stat('video', 'framesDecoded') - n; out.codec = [...(await F.pc.getStats()).values()].filter(s => s.type === 'codec').map(s => s.mimeType);
      out.look = F.take(); s.say('（系统）把这句话自然地说给用户：“为什么？”'); out.sys = await F.until(() => F.msgs.length && F.take());
      // 委托：任务内容来自转写，结果带委托编号交回
      F.reply = '已批注：缺了波长。'; F.send({ type: 'session.input_transcript.delta', delta: '帮我标一下', start_ms: 1000, end_ms: 1800 }); F.send({ type: 'session.output_transcript.delta', delta: '好，我标出来。', start_ms: 1900, end_ms: 2600 });
      F.send({ type: 'session.delegation.created', offset_ms: 2600, delegation: { id: 'del_1', type: 'delegation', target: 'client' } }); F.send({ type: 'session.input_transcript.delta', delta: '缺的那步', start_ms: 1800, end_ms: 2400 });
      out.result = await F.until(() => F.msgs.length && F.take()); out.asked = F.of('delegate').map(x => x[1]); out.thinking = F.of('state').some(x => x[1] === 'thinking');
      F.reply = ''; F.send({ type: 'session.input_transcript.delta', delta: '嗯', start_ms: 9000, end_ms: 9200 }); F.send({ type: 'session.delegation.created', offset_ms: 9200, delegation: { id: 'del_2', type: 'delegation', target: 'client' } });
      out.nothing = await F.until(() => F.msgs.length && F.take()); out.asked2 = F.of('delegate').at(-1)[1];
      await F.until(() => F.of('user').filter(x => x[2].done).length === 2); out.user = F.of('user').map(([, t, o]) => [t, o.id, o.done]);
      // 说话状态来自真实音量；叫停后静音，安静下来再放开
      out.quiet = s.level; F.voice.gain.value = 0.3; await F.until(() => F.of('state').at(-1)[1] === 'speaking'); out.level = await F.until(() => s.level > 0.3 && s.level); s.stop(); out.gagged = s.level; out.stop = { muted: s.out.muted, state: F.of('state').at(-1)[1], interrupted: F.of('interrupted').length };
      F.send({ type: 'session.output_transcript.delta', delta: '还在说', start_ms: 20000, end_ms: 20500 }); await new Promise(r => setTimeout(r, 1300)); out.stillMuted = s.out.muted; F.voice.gain.value = 0; await F.until(() => !s.out.muted); out.leak = F.of('text').some(x => x[1] === '还在说');
      s.say('漏了什么？'); s.context('结构\n' + '节点。'.repeat(400)); await F.until(() => F.msgs.length >= 5); out.said = F.take();
      s.close(); s.close(); await F.until(() => F.msgs.length); out.bye = F.take(); out.before = s.closed && F.pc.connectionState; F.send({ type: 'session.closed', reason: 'close_requested', usage: { seconds: 9 } }); await F.until(() => F.dc.readyState === 'closed'); out.end = F.of('state').slice(-1)[0][1]; out.errors = F.of('error'); return out;
    });
    const [p] = posts; assert.equal(posts.length, 1); assert.equal(p.url, '/relay/openai/v1/live/sessions'); assert.equal(p.headers.authorization, 'Bearer sk-test-abc123');
    const { session, transport } = p.body; assert.equal(transport.type, 'webrtc'); assert.match(transport.sdp, /m=audio/); assert.match(transport.sdp, /H264/); assert.match(transport.sdp, /a=candidate/);
    assert.ok(session.instructions.startsWith('你是朱批')); assert.match(session.instructions, /Delegate to the backend when:/); delete session.instructions;
    assert.deepEqual(session, { model: 'gpt-live-1.2', speech_eagerness: 'low', audio: { output: { voice: 'marin' } }, delegation: { type: 'client' } });
    assert.deepEqual(r.hello, []); assert.deepEqual(r.state, ['connecting', 'listening']); assert.deepEqual([r.caps.duplex, r.caps.tools, r.caps.images], [true, false, true]);
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 40); assert.ok(near(r.px[0], [255, 255, 255]) && near(r.px[3], [255, 255, 255]) && near(r.px[1], [221, 0, 0]) && near(r.px[2], [0, 0, 221]), JSON.stringify(r.px));
    assert.ok(r.codec.includes('video/H264')); assert.equal(r.idleFrames, 0, '没有新画面时不该再出帧');
    assert.deepEqual(r.look, [{ type: 'session.thinking.append', delegation_id: null, content: '视频里是用户的画布：用户屏幕现在的画面' }]);
    assert.deepEqual(r.sys, [{ type: 'session.instructions.append', delegation_id: null, content: '（系统）把这句话自然地说给用户：“为什么？”' }]);
    assert.deepEqual(r.asked, ['帮我标一下缺的那步\n（语音助手说：好，我标出来。）']); assert.ok(r.thinking); assert.deepEqual(r.result, [{ type: 'session.commentary.append', delegation_id: 'del_1', content: '已批注：缺了波长。' }]);
    assert.equal(r.asked2, '嗯'); assert.equal(r.nothing[0].type, 'session.thinking.append'); assert.equal(r.nothing[0].delegation_id, 'del_2');
    const [a, , , b] = r.user.map(x => x[1]); assert.notEqual(a, b); assert.deepEqual(r.user, [['帮我标一下', a, false], ['缺的那步', a, false], ['', a, true], ['嗯', b, false], ['', b, true]]);
    assert.ok(r.quiet < 0.1 && r.level > 0.3 && r.level <= 1 && r.gagged === 0, `音量 ${r.quiet} → ${r.level} → ${r.gagged}`); assert.deepEqual(r.stop, { muted: true, state: 'listening', interrupted: 1 }); assert.ok(r.stillMuted); assert.ok(!r.leak);
    assert.equal(r.said[0].type, 'session.instructions.append'); assert.match(r.said[0].content, /停止/); assert.match(r.said[1].content, /漏了什么？/); assert.ok(r.said.slice(2).length >= 3 && r.said.slice(2).every(m => m.type === 'session.thinking.append' && m.content.length <= 375));
    assert.deepEqual(r.bye, [{ type: 'session.close' }]); assert.equal(r.before, 'connected'); assert.equal(r.end, 'closed'); assert.deepEqual(r.errors, []);
  });

  test('会话到期自动重连并带上历史；没有麦克风也持续送音；对方不收视频时如实声明', async () => {
    await fresh();
    const r = await page.evaluate(async () => {
      F.video = false; const s = await F.open({}, null), out = { images: s.caps.images }; await F.until(async () => (await F.stat('audio', 'packetsReceived')) > 20);
      s.context('结构说明'); F.send({ type: 'session.input_transcript.delta', delta: '天为什么蓝', start_ms: 0, end_ms: 900 }); F.send({ type: 'session.output_transcript.delta', delta: '因为散射。', start_ms: 1000, end_ms: 1900 }); await F.until(() => F.of('text').length); F.take(); s.since -= 60000;
      F.send({ type: 'session.closed', reason: 'expired', usage: {} }); await F.until(() => F.of('state').at(-1)[1] === 'connecting'); s.say('那傍晚呢？'); await F.until(() => F.sessions === 2 && F.msgs.length >= 2); out.msgs = F.take(); out.state = F.of('state').map(x => x[1]); out.errors = F.of('error');
      F.send({ type: 'session.closed', reason: 'content', usage: {} }); await F.until(() => s.closed); out.final = F.of('error'); return out;
    });
    assert.equal(r.images, false); assert.deepEqual(r.errors, []); assert.deepEqual(r.state, ['connecting', 'listening', 'connecting', 'listening']);
    assert.deepEqual(posts[1].body.session.input, [['user', 'input_text', '天为什么蓝'], ['assistant', 'output_text', '因为散射。'], ['user', 'input_text', '那傍晚呢？']].map(([role, type, text]) => ({ type: 'message', role, content: [{ type, text }] }))); assert.ok(!('input' in posts[0].body.session));
    assert.deepEqual(r.msgs.map(m => m.type), ['session.thinking.append', 'session.instructions.append']); assert.match(r.msgs[1].content, /那傍晚呢？/); assert.equal(r.final.length, 1); assert.match(r.final[0][1].hint, /内容安全/); assert.equal(posts.length, 2);
  });

  test('重连期间：打的字、委托的结果都不丢；按了停止则作废', async () => {
    await fresh();
    const r = await page.evaluate(async () => {
      const s = await F.open(), out = {}, drop = async () => { const n = F.sessions; s.since -= 60000; F.take(); F.send({ type: 'session.closed', reason: 'expired', usage: {} }); await F.until(() => s.state === 'connecting'); return () => F.until(() => F.sessions === n + 1 && s.link?.ready).then(() => new Promise(r => setTimeout(r, 300))).then(F.take); };
      let ok; s.hooks.onDelegate = () => new Promise(r => { ok = r; }); F.send({ type: 'session.delegation.created', offset_ms: 1, delegation: { id: 'd1', type: 'delegation', target: 'client' } }); await F.until(() => ok);
      let back = await drop(); s.say('漏了什么？'); ok('缺了波长。'); out.kept = await back();
      back = await drop(); s.say('那傍晚呢？'); s.stop(); out.stopped = await back(); return out;
    });
    assert.deepEqual(r.kept.map(m => [m.type, m.delegation_id]), [['session.instructions.append', null], ['session.commentary.append', null]]); assert.match(r.kept[0].content, /漏了什么？/); assert.equal(r.kept[1].content, '缺了波长。'); assert.deepEqual(r.stopped, []);
  });

  test('委托刚到就按停止或关闭：不再交给脑', async () => {
    await fresh();
    const n = await page.evaluate(async () => { for (const how of ['stop', 'close']) { const s = await F.open(); F.send({ type: 'session.delegation.created', offset_ms: 1, delegation: { id: 'd1', type: 'delegation', target: 'client' } }); await F.until(() => s.jobs); s[how](); await new Promise(r => setTimeout(r, 700)); s.close(); } return F.of('delegate').length; });
    assert.equal(n, 0);
  });

  test('视频轨换不上：connect 照样就绪，并如实关掉看图能力', async () => {
    for (const how of ['hang', 'reject']) {
      await fresh();
      const r = await page.evaluate(async how => {
        const real = RTCRtpSender.prototype.replaceTrack; RTCRtpSender.prototype.replaceTrack = function (t) { return t?.kind !== 'video' ? real.call(this, t) : how === 'hang' ? new Promise(() => {}) : Promise.reject(new DOMException('closed', 'InvalidStateError')); };
        return [await Promise.race([F.open().then(() => 'ok', e => e.message), new Promise(r => setTimeout(() => r('挂住'), 5000))]), S.caps.images];
      }, how);
      assert.deepEqual(r, ['ok', how === 'hang'], how);
    }
  });

  test('重连后不等新画面，新会话就能看到原来的画面', async () => {
    await fresh();
    const px = await page.evaluate(async () => {
      const s = await F.open(), c = Object.assign(document.createElement('canvas'), { width: 400, height: 300 }), x = c.getContext('2d'); x.fillStyle = '#0a0'; x.fillRect(0, 0, 400, 300); s.look({ canvas: c }); await new Promise(r => setTimeout(r, 1500)); s.since -= 60000;
      F.pc.close(); await F.until(() => F.sessions === 2 && F.el.videoWidth === 1088); const d = document.createElement('canvas').getContext('2d'); d.drawImage(F.el, 0, 0); return [...d.getImageData(100, 100, 1, 1).data];
    });
    assert.ok(px[1] > 130 && px[0] < 50 && px[2] < 50, String(px));
  });

  test('中转出错时说得清原因', async () => {
    await fresh(); const fail = cfg => page.evaluate(cfg => F.open(cfg).then(() => null, e => ({ code: e.code, hint: e.hint, msg: e.message, last: F.of('state').at(-1)?.[1] })), cfg);
    assert.equal((await fail({ base: '' })).code, 'config'); assert.equal((await fail({ key: '' })).code, 'auth'); assert.equal((await fail({ key: 'sk-中文' })).code, 'auth'); assert.equal(posts.length, 0);
    reply = [401, '{"error":{"message":"没有填写 API key"}}']; assert.deepEqual(await fail({}), { code: 'auth', hint: 'API key 无效或没有权限', msg: '没有填写 API key', last: 'closed' });
    reply = [400, '{"error":{"message":"bad key sk-test-abc123"}}']; assert.doesNotMatch(JSON.stringify(await fail({})), /sk-test-abc123/);
    for (const body of ['<!doctype html>', '{"session":{"id":"x"},"transport":{}}']) { reply = [200, body]; assert.match((await fail({})).hint, /中转地址/); } reply = [503, 'upstream busy']; assert.equal((await fail({})).code, 'server');
    assert.equal((await fail({ base: 'http://127.0.0.1:9' })).code, 'network');
    posts = []; reply = [307, '', { location: '/elsewhere' }]; assert.equal((await fail({})).code, 'network'); assert.deepEqual(posts.map(p => p.url), ['/relay/openai/v1/live/sessions'], '不跟跳转，key 和对话不会到别处');
    reply = null; const e = await page.evaluate(async () => { window.S = null; const p = F.open().then(() => 'ok', e => e.code); await F.until(() => window.S); S.close(); return p; }); assert.equal(e, 'aborted');
    const none = await page.evaluate(() => { window.RTCPeerConnection = undefined; return F.open().then(() => 'ok', e => [e.name, e.code]); }); assert.deepEqual(none, ['ProviderError', 'config']);
  });
});
