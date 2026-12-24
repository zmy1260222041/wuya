// key 只能去它该去的地方：按地址分开存、认得出不对的 key、没有地址就不发、遇到跳转不跟过去
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as C from '../src/config.js';
import { KINDS, makeBrain } from '../src/ai/providers/llm.js';
import { GeminiLive } from '../src/ai/providers/gemini-live.js';

const { loadCfg, saveCfg, keyOf, putKey, wrongKey, voiceBlocked, VOICES } = C;
let box = {}; Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => box[k] ?? null, setItem: (k, v) => { box[k] = String(v); } } });
const stored = o => { box = { 'wuya.cfg': JSON.stringify(o) }; return loadCfg(); };
const at = Object.fromEntries(KINDS.compat.presets.map(p => [p.id, p.base]));
beforeEach(() => { box = {}; });

test('兼容接口的 key 跟着地址走：换平台不会带过去，换回来还在', () => {
  const c = loadCfg(); c.bases.compat = at.deepseek; putKey(c, 'compat', 'sk-deep'); putKey(c, 'gemini', 'AIza1');
  assert.equal(keyOf(c, 'compat'), 'sk-deep'); assert.equal(c.keys['compat|https://api.deepseek.com'], 'sk-deep'); assert.equal(c.keys.compat, undefined);
  c.bases.compat = at.qwen; assert.equal(keyOf(c, 'compat'), ''); putKey(c, 'compat', 'sk-qwen'); assert.equal(keyOf(c, 'gemini'), 'AIza1');
  c.bases.compat = ''; assert.equal(keyOf(c, 'compat'), '');
  for (const same of [at.deepseek + '/', ' HTTPS://API.deepseek.com:443// ']) { c.bases.compat = same; assert.equal(keyOf(c, 'compat'), 'sk-deep', same); }
  saveCfg(c); const d = loadCfg(); d.bases.compat = at.qwen; assert.equal(keyOf(d, 'compat'), 'sk-qwen');
  putKey(d, 'compat', ''); assert.equal(keyOf(d, 'compat'), ''); assert.ok(!Object.keys(d.keys).some(k => k.includes('aliyuncs')), '清空就不留痕迹');
  // 同一个中转里，路径不同就是不同的服务商
  d.bases.compat = 'https://me.dev/relay/ark/api/v3'; putKey(d, 'compat', 'ark'); d.bases.compat = 'https://me.dev/relay/deepseek'; assert.equal(keyOf(d, 'compat'), '');
});

test('旧设置里共用的 key 归到当时选的地址名下；没选过地址的留着但不属于任何平台', () => {
  const c = stored({ brain: 'compat', keys: { compat: 'sk-old', openai: 'sk-o' }, bases: { compat: at.deepseek } });
  assert.deepEqual(c.keys, { openai: 'sk-o', 'compat|https://api.deepseek.com': 'sk-old' }); assert.equal(keyOf(c, 'compat'), 'sk-old');
  saveCfg(c); assert.deepEqual(loadCfg().keys, c.keys, '再读一次不变');
  const n = stored({ keys: { compat: 'sk-old' } }); assert.equal(keyOf(n, 'compat'), 'sk-old'); n.bases.compat = at.qwen; assert.equal(keyOf(n, 'compat'), '');
  assert.deepEqual(stored({ keys: { compat: '' } }).keys, {});
});

test('没有地址的兼容接口：直接说清楚，什么都不发', t => {
  const f = t.mock.method(globalThis, 'fetch', async () => new Response(''));
  for (const base of [undefined, '', '  ', '/']) assert.throws(() => makeBrain({ kind: 'compat', key: 'sk-deep', base }), e => e.name === 'ProviderError' && e.code === 'config' && e.hint === '先选平台，或者填接口地址');
  assert.equal(f.mock.callCount(), 0);
});

test('认得出肯定不对的 key；拿不准的一律放行', () => {
  const bad = [['gemini', 'sk-0123456789abcdef'], ['gemini', 'sk-ant-api03-x'], ['anthropic', 'AIzaSyA'], ['anthropic', 'sk-0123456789abcdef'], ['anthropic', 'sk-or-v1-x'], ['openai', 'AIzaSyA'], ['openai', 'sk-ant-api03-x'], ['openai', 'sk-or-v1-x'],
    ['compat', 'sk-or-v1-x', at.qwen], ['compat', 'sk-proj-x', at.deepseek], ['compat', 'AIzaSyA', at.doubao], ['compat', 'sk-ant-api03-x', at.openrouter], ['compat', 'sk-or-v1-x', 'https://me.dev/relay/deepseek'], ['anthropic', 'sk-0123', 'https://me.dev/relay/anthropic/v1'], ['openai', 'AIzaSyA', 'https://eu.api.openai.com/v1']];
  const fine = [['gemini', 'AIzaSyA'], ['gemini', 'AQ.Ab8RN6'], ['anthropic', 'sk-ant-api03-x'], ['openai', 'sk-proj-x'], ['openai', 'sk-0123456789abcdef'], ['openai', 'whatever'], ['compat', 'sk-0123', at.qwen], ['compat', 'sk-or-v1-x', at.openrouter], ['compat', '6f1c-uuid', at.doubao],
    // 别人的中转和自填的地址自己发 key，什么格式都可能
    ['anthropic', 'sk-0123', 'https://relay.example/v1'], ['openai', 'AIzaSyA', 'https://relay.example/v1'], ['gemini', 'sk-0123', 'https://relay.example'], ['compat', 'AIzaSyA', 'https://generativelanguage.googleapis.com/v1beta/openai'], ['compat', 'sk-ant-api03-x', 'https://api.anthropic.com/v1'], ['compat', 'sk-or-v1-x', ''],
    ...Object.keys(KINDS).flatMap(k => [[k, ''], [k, undefined]])];
  for (const a of bad) assert.equal(wrongKey(...a), true, a.join(' ')); for (const a of fine) assert.equal(wrongKey(...a), false, a.join(' '));
});

test('语音方式和接口地址对不上时，事先就说清楚', () => {
  const ask = (mode, o = {}) => voiceBlocked({ ...loadCfg(), voiceMode: mode, ...o }), relay = 'https://me.dev';
  for (const m of Object.keys(VOICES).filter(m => m !== 'openai-duplex')) assert.equal(ask(m), '', m);
  for (const base of ['https://api.openai.com/v1', 'https://relay.example/v1']) assert.equal(ask('openai-rt', { bases: { openai: base } }), '', '能不能接要连了才知道');
  assert.match(ask('openai-rt', { bases: { openai: relay + '/relay/openai/v1' } }), /流式/);
  assert.match(ask('openai-duplex'), /中转地址/); assert.equal(ask('openai-duplex', { relay }), ''); assert.equal(ask('openai-duplex', { relay, bases: { openai: relay + '/relay/openai/v1' } }), '');
  assert.match(ask('openai-duplex', { relay, bases: { openai: 'https://relay.example/v1' } }), /key/, '别家中转的 key 不能经自己的中转送到 OpenAI');
  assert.equal(voiceBlocked({ ...loadCfg(), voiceMode: 'openai-rt', bases: { openai: relay + '/relay/openai' } }, 'stream'), '');
});

/** 一台要求跳转的服务和它指向的另一台 */
const pair = async t => {
  const got = [], serve = f => new Promise(ok => { const s = http.createServer(f).listen(0, '127.0.0.1', () => ok(s)); t.after(() => { s.closeAllConnections(); s.close(); }); });
  const b = await serve((q, r) => { got.push([q.url, q.headers['x-api-key'] || q.headers['x-goog-api-key'] || q.headers.authorization]); r.end('{}'); });
  const a = await serve((q, r) => { q.resume(); r.writeHead(307, { location: `http://127.0.0.1:${b.address().port}${q.url}` }).end(); });
  return { got, base: `http://127.0.0.1:${a.address().port}` };
};
test('接口要求跳转：不跟过去，另一台什么都收不到', async t => {
  const { got, base } = await pair(t), net = e => e.name === 'ProviderError' && e.code === 'network' && !e.message?.includes('SECRET');
  for (const kind of Object.keys(KINDS)) await assert.rejects(makeBrain({ kind, key: 'SECRET', base: base + '/v1', model: 'm' }).test(), net, kind);
  await assert.rejects(makeBrain({ kind: 'openai', key: 'SECRET', base }).transcribe(new Blob(['x']), 'zh'), net);
  globalThis.Audio = class {}; await assert.rejects(new GeminiLive({ key: 'SECRET', base }, {}).connect({ system: 's' }), net);
  assert.deepEqual(got, []);
});
