// llm.js 的协议测试：本机起一个 HTTP 服务，按各家真实的事件格式回放，用真 fetch 走完整条路。
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { KINDS, makeBrain } from '../src/ai/providers/llm.js';
import { freeBack } from '../src/config.js'; import { pass, quota } from '../src/pass.js';

let server, root, seen, reply;
const script = [];   // 依次用掉的应答；用完后一直用 reply
before(async () => {
  server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
      const raw = Buffer.concat(chunks), isJson = req.headers['content-type']?.includes('json');
      seen.push({ url: req.url, headers: req.headers, raw, body: isJson ? JSON.parse(raw) : null });
      (script.shift() || reply)(res, req);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); root = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { seen = []; script.length = 0; });

/** 把文本切成 1~40 字节的碎块发出去，必然会切断汉字和 \r\n */
async function drip(res, text, { cut = false } = {}) {
  res.writeHead(200, { 'content-type': 'text/event-stream' }); const b = Buffer.from(text);
  for (let i = 0, n; i < b.length; i += n) { n = 1 + Math.floor(Math.random() * 40); res.write(b.subarray(i, i + n)); if (Math.random() < 0.2) await new Promise(setImmediate); }
  if (cut) { await new Promise(r => setTimeout(r, 20)); res.destroy(); } else res.end();
}
const typed = (L, nl = '\n') => L.map(e => `event: ${e.type}${nl}data: ${JSON.stringify(e)}${nl}${nl}`).join('');
const plain = (L, nl = '\n') => ': OPENROUTER PROCESSING' + nl + nl + L.map(e => `data: ${JSON.stringify(e)}${nl}${nl}`).join('');
const sse = (text, o) => res => drip(res, text, o);
const json = (status, body, headers = {}) => res => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };

const TOOLS = [{ name: 'annotate', description: '批注', parameters: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] } }];
const ASK = [{ role: 'user', parts: [{ image: { mime: 'image/jpeg', b64: 'QUJD' } }, { text: '看看' }] }];
const code = c => e => { assert.equal(e.name, 'ProviderError'); assert.equal(e.code, c, e.message); assert.ok(e.hint); return true; };

/* ---------- 四种方言的录制回答：正文“跳步了”，一个 annotate 调用 ---------- */
const claude = (stop = 'tool_use') => [
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 472, output_tokens: 2 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '不该给用户看' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG' } },
  { type: 'content_block_stop', index: 0 }, { type: 'ping' },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '跳' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '步了' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'annotate', input: {} } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"note":"缺' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '前提"}' } },
  { type: 'content_block_stop', index: 2 }, { type: 'some_future_event' },
  { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 89 } },
  { type: 'message_stop' },
];
const FC = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'annotate', arguments: '{"note":"缺前提"}', status: 'completed' };
const responses = [
  { type: 'response.created', response: { error: null }, sequence_number: 0 },
  { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'ENC' } },
  { type: 'response.reasoning_summary_text.delta', delta: '不该给用户看' },
  { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 1, content_index: 0, delta: '跳步', logprobs: [] },
  { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 1, content_index: 0, delta: '了', logprobs: [] },
  { type: 'response.output_item.done', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '跳步了', annotations: [] }] } },
  { type: 'response.output_item.added', output_index: 2, item: { ...FC, arguments: '', status: 'in_progress' } },
  { type: 'response.function_call_arguments.delta', item_id: 'fc_1', output_index: 2, delta: '{"note"' },
  { type: 'response.output_item.done', output_index: 2, item: FC },
  { type: 'response.completed', response: { usage: { input_tokens: 1 } } },
];
const gem = [
  { candidates: [{ content: { parts: [{ text: '不该给用户看', thought: true }, { text: '跳步' }], role: 'model' }, index: 0 }], usageMetadata: { promptTokenCount: 9 } },
  { candidates: [{ content: { parts: [{ text: '了' }, { functionCall: { name: 'annotate', args: { note: '缺前提' } }, thoughtSignature: 'EqUC' }], role: 'model' }, index: 0 }] },
  { candidates: [{ content: { parts: [{ text: '', thoughtSignature: 'EqsF' }], role: 'model' }, finishReason: 'STOP', index: 0 }] },
  { usageMetadata: { totalTokenCount: 89 } },
];
const chunk = (delta, finish_reason = null) => ({ id: 'c', object: 'chat.completion.chunk', model: 'q', usage: null, choices: [{ index: 0, delta, finish_reason, logprobs: null }] });
const tc = (index, id, name, args) => ({ content: null, tool_calls: [{ index, id, type: 'function', function: { ...(name && { name }), arguments: args } }] });
const qwen = [
  chunk({ role: 'assistant', content: null, reasoning_content: '不该给用户看' }), chunk({ content: '跳步' }), chunk({ content: '了' }),
  chunk(tc(0, 'call_e', 'annotate', '')), chunk(tc(0, '', null, '{"note":"缺')), chunk(tc(0, '', null, '前提"}')),
  chunk({}, 'tool_calls'), { id: 'c', choices: [], usage: { total_tokens: 317 } },
];
const CASES = {
  anthropic: nl => typed(claude(), nl), openai: nl => typed(responses, nl), gemini: nl => plain(gem, nl),
  compat: nl => plain(qwen, nl) + `data: [DONE]${nl}${nl}`,
};
const VER = { anthropic: '/v1', openai: '/v1', gemini: '/v1beta', compat: '/v1' };
const brain = (kind, model) => makeBrain({ kind, key: 'sk-secret', base: root + VER[kind], model: model || KINDS[kind].model });

for (const kind of Object.keys(CASES)) for (const nl of ['\n', '\r\n']) {
  test(`${kind} 流式解析 ${JSON.stringify(nl)}：正文、调用、思考不外泄`, async () => {
    const deltas = [], early = [];
    reply = sse(CASES[kind](nl));
    const r = await brain(kind).complete({ system: '你是审阅者', messages: ASK, tools: TOOLS, onText: d => deltas.push(d), onCall: c => early.push(c) });
    assert.equal(r.text, '跳步了'); assert.equal(deltas.join(''), '跳步了'); assert.ok(deltas.length >= 2);
    assert.equal(r.calls.length, 1); assert.equal(r.calls[0].name, 'annotate'); assert.deepEqual(r.calls[0].args, { note: '缺前提' }); assert.ok(r.calls[0].id);
    assert.deepEqual(early, r.calls); assert.ok(r.raw);
  });
}

test('请求格式：地址、请求头、图片、工具、低思考', async () => {
  const go = async (kind, model) => { reply = sse(CASES[kind]('\n')); await brain(kind, model).complete({ system: 'S', messages: ASK, tools: TOOLS }); return seen.at(-1); };
  let q = await go('anthropic');
  assert.equal(q.url, '/v1/messages');
  assert.equal(q.headers['x-api-key'], 'sk-secret'); assert.equal(q.headers['anthropic-version'], '2026-10-21'); assert.equal(q.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.deepEqual(q.body, {
    model: 'claude-sonnet-5-6', max_tokens: 8192, stream: true, output_config: { effort: 'low' },
    system: [{ type: 'text', text: 'S', cache_control: { type: 'ephemeral' } }],
    tools: [{ name: 'annotate', description: '批注', input_schema: TOOLS[0].parameters }],
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }, { type: 'text', text: '看看' }] }],
  });
  assert.deepEqual((await go('anthropic', 'claude-haiku-5-5')).body.thinking, { type: 'disabled' });

  q = await go('openai');
  assert.equal(q.url, '/v1/responses'); assert.equal(q.headers.authorization, 'Bearer sk-secret');
  assert.deepEqual(q.body, {
    model: 'gpt-6.1-terra', stream: true, store: false, stream_options: { include_obfuscation: false }, max_output_tokens: 8192, reasoning: { effort: 'low' }, include: ['reasoning.encrypted_content'],
    instructions: 'S', tools: [{ type: 'function', name: 'annotate', description: '批注', parameters: TOOLS[0].parameters, strict: false }],
    input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'data:image/jpeg;base64,QUJD', detail: 'auto' }, { type: 'input_text', text: '看看' }] }],
  });

  q = await go('gemini');
  assert.equal(q.url, '/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse'); assert.equal(q.headers['x-goog-api-key'], 'sk-secret');
  assert.deepEqual(q.body, {
    systemInstruction: { parts: [{ text: 'S' }] }, tools: [{ functionDeclarations: [{ name: 'annotate', description: '批注', parametersJsonSchema: TOOLS[0].parameters }] }],
    generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: 'LOW' } },
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }, { text: '看看' }] }],
  });

  q = await go('compat');
  assert.equal(q.url, '/v1/chat/completions'); assert.equal(q.headers.authorization, 'Bearer sk-secret');
  assert.deepEqual(q.body, {
    model: 'qwen3.8-flash', stream: true, max_tokens: 8192, enable_thinking: false,
    tools: [{ type: 'function', function: { name: 'annotate', description: '批注', parameters: TOOLS[0].parameters } }],
    messages: [{ role: 'system', content: 'S' }, { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }, { type: 'text', text: '看看' }] }],
  });
});

test('兼容接口：按厂商关掉思考，走中转时按模型名认', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, o) => { sent.push({ url, ...JSON.parse(o.body) }); return new Response(CASES.compat('\n'), { headers: { 'content-type': 'text/event-stream' } }); });
  const off = async (base, model) => { await makeBrain({ kind: 'compat', key: 'k', base, model }).complete({ messages: ASK }); const { url, model: m, stream, max_tokens, messages, ...rest } = sent.at(-1); return [url, m, rest]; };
  const at = Object.fromEntries(KINDS.compat.presets.map(p => [p.id, p.base]));
  assert.deepEqual(await off(at.qwen, ''), [at.qwen + '/chat/completions', 'qwen3.8-flash', { enable_thinking: false }]);
  assert.deepEqual((await off(at.qwen, 'qwen4-max'))[2], { reasoning_effort: 'none' });
  assert.deepEqual(await off(at.doubao + '/', ''), [at.doubao + '/chat/completions', 'doubao-seed-2-1-lite-260915', { reasoning_effort: 'none' }]);
  assert.deepEqual(await off(at.deepseek), ['https://api.deepseek.com/chat/completions', 'deepseek-flash', { thinking: { type: 'disabled' } }]);
  assert.deepEqual((await off(at.openrouter))[2], { reasoning: { effort: 'none' } });
  assert.deepEqual((await off(at.openrouter, 'qwen/qwen3.8-flash'))[2], { reasoning: { enabled: false } });
  assert.deepEqual((await off('https://relay.example/v1', 'doubao-seed-2-1-pro-260915'))[2], { reasoning_effort: 'none' });
  assert.deepEqual((await off('https://relay.example/v1', 'some-model'))[2], {});
  // 自带的中转（server.mjs / worker）把服务商写在路径里
  assert.deepEqual((await off('https://me.workers.dev/relay/openrouter/api/v1', 'qwen/qwen3.8-flash'))[2], { reasoning: { enabled: false } });
  assert.deepEqual((await off('https://me.workers.dev/relay/ark/api/v3', 'ep-20260915'))[2], { reasoning_effort: 'none' });
  await assert.rejects(off('https://relay.example/v1', ''), code('config'));
});

test('base：留空用官方，只填域名自动补版本路径', async t => {
  const urls = []; t.mock.method(globalThis, 'fetch', async url => { urls.push(url); return new Response(CASES.anthropic('\n')); });
  for (const base of ['', 'https://relay.example', 'https://relay.example/claude/v1/']) await makeBrain({ kind: 'anthropic', key: ' k\n', base }).complete({ messages: ASK });
  assert.deepEqual(urls, ['https://api.anthropic.com/v1/messages', 'https://relay.example/v1/messages', 'https://relay.example/claude/v1/messages']);
});

test('工具回合：raw 原样回放签名，并行结果合并成一条', async () => {
  const history = r => [...ASK, { role: 'assistant', ...r }, { role: 'tool', id: r.calls[0].id, name: 'annotate', result: '已批注' }, { role: 'tool', id: 'x2', name: 'annotate', result: '第二个' }, { role: 'user', parts: [{ text: '' }, { text: '继续' }] }];
  const go = async kind => { reply = sse(CASES[kind]('\n')); const b = brain(kind), r = await b.complete({ messages: ASK }); await b.complete({ messages: history(r) }); return [seen.at(-1).body, r]; };

  let [b] = await go('anthropic');
  assert.deepEqual(b.messages.slice(1), [
    { role: 'assistant', content: [{ type: 'thinking', thinking: '不该给用户看', signature: 'SIG' }, { type: 'text', text: '跳步了' }, { type: 'tool_use', id: 'toolu_1', name: 'annotate', input: { note: '缺前提' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '已批注' }, { type: 'tool_result', tool_use_id: 'x2', content: '第二个' }] },
    { role: 'user', content: [{ type: 'text', text: '继续' }] },
  ]);
  [b] = await go('openai');
  assert.deepEqual(b.input.slice(1).map(i => i.type || i.role), ['reasoning', 'message', 'function_call', 'function_call_output', 'function_call_output', 'user']);
  assert.equal(b.input[1].encrypted_content, 'ENC'); assert.deepEqual(b.input[4], { type: 'function_call_output', call_id: 'call_1', output: '已批注' });

  let r; [b, r] = await go('gemini');
  assert.match(r.calls[0].id, /^local_/);
  assert.deepEqual(b.contents[1], { role: 'model', parts: gem.slice(0, 3).flatMap(c => c.candidates[0].content.parts) });
  assert.deepEqual(b.contents[2].parts[0], { functionResponse: { name: 'annotate', response: { output: '已批注' } } });   // 对方没给编号就不带编号
  assert.equal(b.contents[2].parts.length, 2);

  [b] = await go('compat');
  assert.deepEqual(b.messages.slice(1, 3), [
    { role: 'assistant', content: '跳步了', tool_calls: [{ id: 'call_e', type: 'function', function: { name: 'annotate', arguments: '{"note":"缺前提"}' } }], reasoning_content: '不该给用户看' },
    { role: 'tool', tool_call_id: 'call_e', content: '已批注' },
  ]);
});

test('换了服务商：别家的 raw 不回放，按正文和调用重建', async () => {
  const other = [...ASK, { role: 'assistant', text: '嗯', calls: [{ id: 'toolu_9', name: 'annotate', args: { note: 'a' } }], raw: { kind: 'anthropic', model: 'x', items: ['别家的'] } }, { role: 'tool', id: 'toolu_9', name: 'annotate', result: 'ok' }, { role: 'assistant', text: '', calls: [] }];
  reply = sse(CASES.gemini('\n')); await brain('gemini').complete({ messages: other });
  assert.deepEqual(seen.at(-1).body.contents.slice(1), [
    { role: 'model', parts: [{ text: '嗯' }, { functionCall: { id: 'toolu_9', name: 'annotate', args: { note: 'a' } }, thoughtSignature: 'skip_thought_signature_validator' }] },
    { role: 'user', parts: [{ functionResponse: { id: 'toolu_9', name: 'annotate', response: { output: 'ok' } } }] },
  ]);
  reply = sse(CASES.openai('\n')); await brain('openai').complete({ messages: other });
  reply = sse(CASES.anthropic('\n')); await brain('anthropic').complete({ messages: [{ role: 'user', parts: [{ text: '' }] }, ...ASK] }); assert.equal(seen.pop().body.messages.length, 1);   // 空的用户消息不发
  assert.deepEqual(seen.at(-1).body.input.slice(1), [{ role: 'assistant', content: '嗯' }, { type: 'function_call', call_id: 'toolu_9', name: 'annotate', arguments: '{"note":"a"}' }, { type: 'function_call_output', call_id: 'toolu_9', output: 'ok' }]);
});

test('兼容接口：并行调用逐个交付，经兼容接口的 Gemini 签名会带回去', async () => {
  const sig = { google: { thought_signature: 'G' } }, first = tc(0, 'a', 'annotate', '{"note":"一"}'); first.tool_calls[0].extra_content = sig;
  let release; const gate = new Promise(r => { release = r; });
  reply = async res => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(plain([chunk(first), chunk(tc(1, 'b', 'annotate', '{"no'))])); await gate; res.end(plain([chunk(tc(1, '', null, 'te":"二"}')), chunk({}, 'tool_calls')]) + 'data: [DONE]\n\n'); };
  const got = [], b = brain('compat'), p = b.complete({ messages: ASK, onCall: c => { got.push(c.id); release(); } });
  const r = await p;   // 第二个调用写完之前第一个就已交付，否则 gate 不会打开
  assert.deepEqual(got, ['a', 'b']); assert.deepEqual(r.calls.map(c => c.args.note), ['一', '二']);
  await b.complete({ messages: [...ASK, { role: 'assistant', ...r }] });
  assert.deepEqual(seen.at(-1).body.messages[1].tool_calls.map(c => c.extra_content), [sig, undefined]);
});

test('兼容接口：并行调用没有 index、共用一个 index、夹着无参调用，都不丢不乱', async () => {
  const run = async (...L) => { reply = sse(plain([...L, chunk({}, 'tool_calls')])); const got = [], r = await brain('compat').complete({ messages: ASK, onCall: c => got.push(c) }); assert.deepEqual(got, r.calls); assert.ok(r.raw); return r.calls.map(c => [c.id, c.args.note]); };
  const two = [['a', '一'], ['b', '二']];
  assert.deepEqual(await run(chunk(tc(undefined, 'a', 'annotate', '{"note":"一"}')), chunk(tc(undefined, 'b', 'annotate', '{"note":"二"}'))), two);   // Google 的兼容接口
  assert.deepEqual(await run(chunk(tc(undefined, 'a', 'annotate', '{"note"')), chunk(tc(undefined, undefined, null, ':"一"}')), chunk(tc(undefined, 'b', 'annotate', '{"note":"二"}'))), two);
  assert.deepEqual(await run(chunk(tc(0, 'a', 'annotate', '{"note"')), chunk(tc(0, 'a', 'annotate', ':"一"}')), chunk(tc(0, 'b', 'annotate', '{"note":')), chunk(tc(0, '', null, '"二"}'))), two);
  assert.deepEqual(await run(chunk(tc(0, 'z', 'review', '')), chunk(tc(1, 'a', 'annotate', '{"note":"一"}')), chunk(tc(2, 'b', 'annotate', '{"note":"二"}'))), [['z', undefined], ...two]);
});

for (const kind of Object.keys(CASES)) test(`${kind} 流被截断：抛 closed，不返回调用`, async () => {
  const full = CASES[kind]('\n'), mark = { anthropic: 'event: message_stop', openai: 'event: response.completed', gemini: '"finishReason"', compat: '"finish_reason":"tool_calls"' }[kind];
  for (const cut of [true, false]) {   // 连接被掐断 / 正常关闭但缺结束标志
    reply = sse(full.slice(0, full.indexOf(mark)), { cut });
    await assert.rejects(brain(kind).complete({ messages: ASK, tools: TOOLS }), code('closed'));
  }
  if (kind === 'compat') { reply = sse(plain([chunk({ content: '半' }), chunk(tc(0, 'a', 'annotate', ''))]) + 'data: [DONE]\n\n'); await assert.rejects(brain(kind).complete({ messages: ASK }), code('closed')); }   // 上游断了，中转仍补一个 [DONE]
});

test('空的 data 事件忽略；混进来的非 JSON 内容报错，但不把原文（可能含 key）带出去', async () => {
  reply = sse('data:\n\n' + plain([chunk({ content: '好' })]) + 'data: \n\n' + plain([chunk({}, 'stop')])); assert.equal((await brain('compat').complete({ messages: ASK })).text, '好');
  reply = sse('data: bad key sk-secret\n\n'); await assert.rejects(brain('compat').complete({ messages: ASK }), e => code('closed')(e) && !`${e.message}${e.hint}`.includes('sk-secret'));
});

test('流内错误：归类正确，且不泄露 key', async () => {
  const cases = [
    ['anthropic', typed([claude()[0], { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]), 'quota'],
    ['openai', typed([{ type: 'error', code: 'rate_limit_exceeded', message: 'slow down', param: null }]), 'quota'],
    ['openai', typed([{ type: 'response.failed', response: { error: { code: 'server_error', message: 'boom' } } }]), 'server'],
    ['gemini', plain([[{ error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }]]), 'server'],
    ['compat', plain([chunk({ content: '半' }), { error: { code: 502, message: 'upstream sk-secret died' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] }]), 'server'],
    ['compat', plain([chunk({ content: '半' }), chunk({}, 'error')]), 'closed'],
  ];
  for (const [kind, text, want] of cases) { reply = sse(text); await assert.rejects(brain(kind).complete({ messages: ASK }), e => code(want)(e) && !`${e.message}${e.hint}`.includes('sk-secret')); }
});

test('到长度上限：保留完整的调用，丢掉写了一半的；什么都没写出来则报错', async () => {
  const L = claude('max_tokens'), half = [...L.slice(0, 15), { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'toolu_2', name: 'annotate', input: {} } }, { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"note":"写了一' } }, { type: 'content_block_stop', index: 3 }, ...L.slice(-2)];
  reply = sse(typed(half)); let r = await brain('anthropic').complete({ messages: ASK });
  assert.deepEqual(r.calls.map(c => c.id), ['toolu_1']); assert.equal(r.raw, null);
  reply = sse(plain([chunk({ content: '半句' }), chunk(tc(0, 'a', 'annotate', '{"note":"写')), chunk({}, 'length')])); r = await brain('compat').complete({ messages: ASK });
  assert.equal(r.text, '半句'); assert.deepEqual(r.calls, []); assert.equal(r.raw, null);
  reply = sse(typed([{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }]));
  await assert.rejects(brain('openai').complete({ messages: ASK }), code('server'));
});

test('刚开头就到长度上限的调用不能当成无参调用；真正的无参调用照常交付', async () => {
  const L = claude(), bare = (index, id) => [{ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name: 'review', input: {} } }, { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: '' } }, { type: 'content_block_stop', index }];
  const run = async (kind, events) => { reply = sse(typed(events)); const got = [], r = await brain(kind).complete({ messages: ASK, onCall: c => got.push(c) }); assert.deepEqual(got, r.calls); return r; };
  let r = await run('anthropic', [...L.slice(0, 10), ...bare(2, 't2'), ...claude('max_tokens').slice(-2)]); assert.deepEqual(r.calls, []); assert.equal(r.text, '跳步了');
  r = await run('anthropic', [...L.slice(0, 10), ...bare(2, 't2'), ...L.slice(10, 15).map(e => ({ ...e, index: 3 })), ...bare(4, 't4'), ...L.slice(-2)]);
  assert.deepEqual(r.calls.map(c => [c.id, c.args]), [['t2', {}], ['toolu_1', { note: '缺前提' }], ['t4', {}]]); assert.deepEqual(r.raw.items.slice(2).map(b => b.input), [{}, { note: '缺前提' }, {}]);
  r = await run('openai', [responses[3], { type: 'response.output_item.done', output_index: 2, item: { ...FC, arguments: '', status: 'incomplete' } }, { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }]); assert.deepEqual(r.calls, []);
});

test('拒答或被拦截：抛错，不把半截内容当回答', async () => {
  const no = [
    ['anthropic', typed(claude('refusal'))],
    ['openai', typed([{ type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: '不行' }] } }, { type: 'response.completed', response: {} }])],
    ['gemini', plain([{ promptFeedback: { blockReason: 'SAFETY' } }])], ['gemini', plain([{ candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] }])],
    ['compat', plain([chunk({}, 'content_filter')])], ['compat', plain([chunk({ refusal: '不行' }), chunk({}, 'stop')])],
  ];
  for (const [kind, text] of no) { reply = sse(text); await assert.rejects(brain(kind).complete({ messages: ASK }), code('server')); }
});

test('429：按 retry-after 重试一次；再失败、要等太久或明说别重试就直接抛', async t => {
  const busy = h => json(429, { error: { type: 'rate_limit_error', message: 'slow' } }, h);
  reply = sse(CASES.anthropic('\n')); script.push(busy({ 'retry-after': '0.1' }));
  const t0 = performance.now(); assert.equal((await brain('anthropic').complete({ messages: ASK })).text, '跳步了');
  assert.equal(seen.length, 2); assert.ok(performance.now() - t0 >= 95);
  for (const [h, times] of [[{ 'retry-after': '0' }, 2], [{ 'retry-after': '600' }, 1], [{ 'x-should-retry': 'false' }, 1]]) {
    seen = []; reply = busy(h); await assert.rejects(brain('anthropic').complete({ messages: ASK }), code('quota')); assert.equal(seen.length, times);
  }
  t.mock.timers.enable({ apis: ['setTimeout'] }); seen = []; reply = sse(CASES.anthropic('\n')); script.push(busy({ 'retry-after': 'Wed, 23 Dec 2026 10:00:00 GMT' }));   // 写成日期：当读不到，等 2 秒
  let done; const p = brain('anthropic').complete({ messages: ASK }).then(r => { done = r; }); while (!done) { await new Promise(setImmediate); t.mock.timers.tick(100); }
  await p; assert.equal(done.text, '跳步了'); assert.equal(seen.length, 2);
});

test('HTTP 错误归类', async () => {
  const cases = [
    ['anthropic', 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'auth'],
    ['anthropic', 401, { error: { message: 'CORS requests are not allowed for this Organization because of its settings' } }, 'network'],
    ['gemini', 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 'auth'],
    ['compat', 402, { error: { message: 'Insufficient Balance' } }, 'quota'],
    ['compat', 404, '<html>nginx</html>', 'config'],
    ['openai', 401, { error: { message: 'Incorrect API key provided: sk-secret' } }, 'auth'],
    ['openai', 500, { error: { message: 'x' } }, 'server'],
  ];
  for (const [kind, status, body, want] of cases) { reply = json(status, body); await assert.rejects(brain(kind).complete({ messages: ASK }), e => code(want)(e) && !`${e.message}${e.hint}`.includes('sk-secret')); }
  reply = res => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html>'); };
  await assert.rejects(brain('compat').complete({ messages: ASK }), code('config'));
  const freed = new Promise(ok => { reply = res => { res.on('close', ok); res.writeHead(200, { 'content-type': 'text/html' }); res.write('<html>'); }; });   // 一直不结束的网页：不读了就要断开
  await assert.rejects(brain('compat').complete({ messages: ASK }), code('config')); await freed;
  await assert.rejects(makeBrain({ kind: 'openai', key: 'k', base: 'http://127.0.0.1:1/v1' }).complete({ messages: ASK }), code('network'));
});

test('不认“低思考”字段的模型：去掉后重发一次并记住；别的 400 不重发', async () => {
  reply = sse(CASES.compat('\n')); script.push(json(400, { error: { message: 'Unrecognized request argument: enable_thinking' } }));
  const b = brain('compat'); await b.complete({ messages: ASK }); await b.complete({ messages: ASK });
  assert.deepEqual(seen.map(s => 'enable_thinking' in s.body), [true, false, false]);
  seen = []; reply = json(400, { error: { message: 'image too large' } });
  await assert.rejects(brain('compat').complete({ messages: ASK }), code('config')); assert.equal(seen.length, 1);

  // 听写和分析用的是两个模型，一个不认不影响另一个
  seen = []; reply = sse(CASES.gemini('\n')); script.push(json(400, { error: { message: 'Thinking level is not supported' } }));
  const g = brain('gemini'); await g.transcribe(new Blob(['x'])); await g.complete({ messages: ASK }); assert.deepEqual(seen.map(s => 'thinkingConfig' in s.body.generationConfig), [true, false, true]);
});

test('取消：等响应、读流、等重试时都立即停下', async () => {
  const stops = [res => { res.on('close', () => {}); }, res => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(typed(claude().slice(0, 9))); }, json(429, {}, { 'retry-after': '15' })];
  for (const how of stops) {
    reply = how; const ctl = new AbortController(); setTimeout(() => ctl.abort(), 60); const t0 = performance.now();
    await assert.rejects(brain('anthropic').complete({ messages: ASK, signal: ctl.signal }), code('aborted')); assert.ok(performance.now() - t0 < 1000);
  }
  await assert.rejects(brain('anthropic').complete({ messages: ASK, signal: AbortSignal.abort('自定义原因') }), code('aborted'));
});

test('在回调里取消：已经收到的后续内容不再交付，也不当成功返回', async () => {
  for (const kind of Object.keys(CASES)) {
    reply = res => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(CASES[kind]('\n')); };   // 整段回答在一个包里
    const ctl = new AbortController(), got = [];
    await assert.rejects(brain(kind).complete({ messages: ASK, signal: ctl.signal, onText: d => { got.push(d); ctl.abort(); }, onCall: c => got.push(c) }), code('aborted')); assert.equal(got.length, 1);
  }
  reply = sse(plain([chunk({ content: '完' }), chunk({}, 'stop')])); const ctl = new AbortController();
  await assert.rejects(brain('compat').complete({ messages: ASK, signal: ctl.signal, onText: () => ctl.abort() }), code('aborted'));
});

test('连接悄悄死掉：一分钟没数据就放弃', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(': ping\n\n')); signal.addEventListener('abort', () => c.error(signal.reason)); } })));
  const p = assert.rejects(makeBrain({ kind: 'gemini', key: 'k' }).complete({ messages: ASK }), code('closed'));
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  t.mock.timers.tick(60_000); await p;
});

test('填写错误在发请求之前就指出', async () => {
  for (const [o, want] of [[{ key: '' }, 'auth'], [{ key: 'sk-测试' }, 'auth'], [{ key: 'k', base: 'api.example.com' }, 'config']]) await assert.rejects(makeBrain({ kind: 'openai', ...o }).test(), code(want));
  await assert.rejects(brain('anthropic').complete({ messages: [{ role: 'user', parts: [{ audio: { mime: 'audio/wav', b64: '' } }] }] }), code('config'));
  assert.equal(seen.length, 0);
});

test('测试连接：真的带一张图问所选模型，输出上限很小，被截断也算通过', async () => {
  reply = sse(plain([{ candidates: [{ finishReason: 'MAX_TOKENS' }] }]));
  assert.deepEqual(await brain('gemini').test(), { ok: true, model: 'gemini-3.8-flash' });
  const { contents, generationConfig } = seen[0].body; assert.equal(generationConfig.maxOutputTokens, 32); assert.equal(contents[0].parts[0].inlineData.mimeType, 'image/png');
  assert.equal(Buffer.from(contents[0].parts[0].inlineData.data, 'base64').readUInt32BE(16), 64);
  reply = json(401, { error: { message: 'bad' } }); await assert.rejects(brain('openai').test(), code('auth'));
});

test('听写：Gemini 走内联音频，OpenAI 走转写接口，其余不提供', async () => {
  const wav = new Blob([new Uint8Array(70000).fill(7)], { type: 'audio/wav' });
  const say = text => sse(plain([{ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }]));
  reply = say('你好，world。'); const { transcribe } = brain('gemini', 'gemini-4-neon');   // 可以脱离对象单独调用
  assert.equal(await transcribe(wav, 'zh-CN'), '你好，world。');
  assert.equal(seen[0].url, '/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse'); assert.equal(seen[0].body.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
  const a = seen[0].body.contents[0].parts[0].inlineData; assert.equal(a.mimeType, 'audio/wav'); assert.deepEqual(Buffer.from(a.data, 'base64'), Buffer.alloc(70000, 7));
  for (const silent of ['[无语音]', '[无语音]。', '。']) { reply = say(silent); assert.equal(await transcribe(wav), ''); }

  reply = json(200, { text: ' 你好 ' }); assert.equal(await brain('openai').transcribe(wav, 'zh-CN'), '你好');
  const q = seen.at(-1); assert.equal(q.url, '/v1/audio/transcriptions'); assert.match(q.headers['content-type'], /^multipart\/form-data; boundary=/); assert.equal(q.headers.authorization, 'Bearer sk-secret');
  const form = await new Response(q.raw, { headers: { 'content-type': q.headers['content-type'] } }).formData();
  assert.equal(form.get('model'), 'gpt-transcribe'); assert.deepEqual(form.getAll('languages[]'), ['zh', 'en']); assert.equal(form.get('file').name, 'speech.wav'); assert.equal(form.get('file').size, 70000);
  assert.equal(brain('anthropic').transcribe, undefined); assert.equal(brain('compat').transcribe, undefined);
});

test('KINDS：设置页需要的字段齐全', () => {
  const { free, ...OWN } = KINDS; assert.deepEqual(Object.keys(KINDS), ['free', 'anthropic', 'openai', 'gemini', 'compat']); assert.equal(free.base, '', '免费中转的地址另外配，没配就不能用'); assert.equal(free.needsKey, false);
  for (const k of [...Object.values(OWN), ...KINDS.compat.presets]) { assert.ok(k.label && k.keyHint && k.keyUrl); assert.equal(k.model, k.models[0]); if (k !== KINDS.compat) assert.ok(k.base.startsWith('https://')); }
  assert.equal(KINDS.compat.base, '', '兼容接口没有默认地址');
});

/* ---------- 免费试用 ---------- */
globalThis.screen ||= { width: 820, height: 1180 }; const PASS = 'a1'.repeat(16), trial = () => makeBrain({ kind: 'free', base: root });
/** 先领好一张通行证：下面几条测的是领到以后的事 */
const admit = async (o = {}) => { await pass(async () => ({ id: PASS, left: 200, of: 200, same: false, ...o }), true); };
test('免费试用：同一种话，不带 key，只带通行证；听写发 base64', async () => {
  await admit();   reply = sse(CASES.compat('\n')); const b = trial(), r = await b.complete({ system: 'S', messages: ASK, tools: TOOLS }); assert.equal(r.text, '跳步了'); assert.equal(r.calls[0].name, 'annotate');
  let q = seen.at(-1); assert.equal(q.url, '/v1/chat/completions'); assert.equal(q.headers['x-wuya-pass'], PASS); assert.equal(q.headers.authorization, undefined); assert(b.shots <= 2 && b.bytes <= 300_000, '几张图加起来不超过中转收的大小');
  reply = json(200, { text: ' 展示。 ' }); assert.equal(await b.transcribe(new Blob(['RIFFx']), 'zh-CN'), '展示。'); q = seen.at(-1); assert.equal(q.url, '/v1/transcribe?lang=zh'); assert.equal(q.headers['content-type'], 'text/plain'); assert.equal(q.headers['x-wuya-pass'], PASS);
});
test('免费试用：用完了、太忙、连不上，各说各的，不自动重试', async () => {
  await admit();
  const no = (status, code, message = 'm') => json(status, { error: { code, message } }, { 'x-should-retry': 'false' }), go = async (r, f = b => b.complete({ messages: ASK }), n = 1) => { reply = r; seen.length = 0; const e = await f(trial()).then(() => null, e => e); assert(e); assert.equal(seen.length, n); return e; };
  let e = await go(no(429, 'free_you')); assert.equal(e.code, 'quota'); assert.match(e.hint, /^免费的 200 次用完了。.*自己的 key$/); assert.equal(quota.left, 0, '另一个窗口用完的，这里也记下'); e = await go(no(429, 'free_you'), undefined, 0); assert.equal(e.code, 'quota', '之后不再把画面发出去'); await admit(); e = await go(no(429, 'free_all')); assert.equal(e.code, 'quota'); assert.match(e.hint, /大家/);
  e = await go(no(503, 'free_busy')); assert.equal(e.code, 'server'); assert.match(e.hint, /太忙/); e = await go(no(403, 'free_origin')); assert.equal(e.code, 'server'); assert.doesNotMatch(e.hint, /key 无效/);
  const hear = b => b.transcribe(new Blob(['x'])); e = await go(no(429, 'free_voice', '今天的免费语音用完了'), hear); assert.equal(e.code, 'mic'); assert.match(e.hint, /用完了，(今天|明天) \d+:\d\d 恢复/); e = await go(no(503, 'free_voice', '免费语音现在用不了'), hear, 2); assert.equal(e.code, 'mic', '听写坏了只是听不了，对话还开着'); assert.match(e.hint, /按钮关了再开/); assert(!e.offline);
  script.push(no(503, 'free_voice')); reply = json(200, { text: '展示' }); assert.equal(await hear(trial()), '展示', '只忙了一下：自己再试一次');
  e = await makeBrain({ kind: 'free', base: 'http://127.0.0.1:9' }).transcribe(new Blob(['x'])).then(() => null, e => e); assert.equal(e.code, 'mic'); assert(e.offline, '断网时写在图上也不通，不能叫他改用写的'); const stop = new AbortController(); setTimeout(() => stop.abort(), 100); reply = no(503, 'free_voice'); e = await trial().transcribe(new Blob(['x']), 'zh', stop.signal).then(() => null, e => e); assert.equal(e.code, 'aborted');
  e = await makeBrain({ kind: 'free', base: 'http://127.0.0.1:9' }).complete({ messages: ASK }).then(() => null, e => e); assert.equal(e.code, 'network'); assert.match(e.hint, /免费模型/); assert.throws(() => makeBrain({ kind: 'free', base: '' }), { code: 'config' });
});
test('免费试用的通行证：第一次先领，之后不再领；中转不认得了就换一张再发一次；还剩几次跟着变', async () => {
  const card = (id, left, same = false) => json(200, { id, left, of: 200, same }), ok = left => (q, r) => sse(CASES.compat('\n'), { 'x-wuya-left': String(left) })(r), urls = () => seen.map(q => q.url); await pass(() => Promise.reject(new Error('x')), true).catch(() => { }); seen.length = 0;
  script.push(card('b2'.repeat(16), 12)); reply = sse(CASES.compat('\n')); await trial().complete({ messages: ASK }); assert.deepEqual(urls(), ['/v1/pass', '/v1/chat/completions']); assert.deepEqual(Object.keys(seen[0].body.dev).sort(), ['k', 'l', 's']); assert.equal(seen[0].headers['x-wuya-pass'], undefined); assert.equal(seen[1].headers['x-wuya-pass'], 'b2'.repeat(16)); assert.equal(quota.left, 12); seen.length = 0; await trial().complete({ messages: ASK }); assert.deepEqual(urls(), ['/v1/chat/completions']);
  seen.length = 0; script.push(json(401, { error: { code: 'free_pass', message: 'm' } }, { 'x-should-retry': 'false' }), card('c3'.repeat(16), 0, true)); let e = await trial().complete({ messages: ASK }).then(() => null, e => e); assert.equal(e.code, 'quota'); assert.match(e.hint, /这个网络里已经有人用过/); assert.deepEqual(urls(), ['/v1/chat/completions', '/v1/pass']); seen.length = 0; e = await trial().transcribe(new Blob(['x'])).then(() => null, e => e); assert.equal(e.code, 'quota'); assert.equal(seen.length, 0, '用完了就不再发'); await admit();
});
test('免费试用：通行证迟迟领不到时，这一次马上能停下，下一次接着等同一张；一直领不到就说网络太慢', async t => {
  await pass(() => Promise.reject(new Error('x')), true).catch(() => { }); seen.length = 0; let give; const cut = new AbortController(); script.push(r => { give = () => json(200, { id: 'd4'.repeat(16), left: 9, of: 200, same: false })(r); }); reply = sse(CASES.compat('\n'));
  const a = trial().complete({ messages: ASK, signal: cut.signal }).then(() => null, e => e); while (!give) await new Promise(k => setTimeout(k, 5)); const t0 = performance.now(); cut.abort(); assert.equal((await a).code, 'aborted'); assert(performance.now() - t0 < 200);
  const b = trial().complete({ messages: ASK }); await new Promise(k => setTimeout(k, 30)); assert.equal(seen.length, 1, '不再领第二张'); give(); assert.equal((await b).text, '跳步了'); assert.equal(quota.left, 9);
  await pass(() => Promise.reject(new Error('x')), true).catch(() => { }); seen.length = 0; let end; script.push(r => { end = () => r.end(); }); t.mock.timers.enable({ apis: ['setTimeout'] }); const c = trial().complete({ messages: ASK }).then(() => null, e => e); while (!end) await new Promise(k => setImmediate(k)); t.mock.timers.tick(12e3); const e = await c; t.mock.timers.reset(); end(); assert.equal(e.code, 'closed'); assert.match(e.hint, /网络太慢/); await admit();
});
test('免费试用：别的几种不给用，各有各的说法', async () => { await admit(); for (const [s, c, code, re] of [[429, 'free_fast', 'server', /等一分钟/], [429, 'free_net', 'quota', /你所在的网络.*恢复/], [429, 'free_month', 'quota', /你所在的网络这个月/], [400, 'free_old', 'server', /关掉再打开/], [422, 'free_risk', 'server', /不能回答/]]) { reply = json(s, { error: { code: c, message: 'm' } }, { 'x-should-retry': 'false' }); const e = await trial().complete({ messages: ASK }).then(() => null, e => e); assert.equal(e.code, code, c); assert.match(e.hint, re); } });
test('智谱拦下的回答（sensitive）：说没有回答，不当成看过了', async () => { await admit(); for (const why of ['sensitive', 'content_filter']) { reply = sse(plain([{ choices: [{ delta: { content: '' }, finish_reason: why }] }])); const r = await trial().complete({ messages: ASK }).then(() => null, e => e); assert(r, why); assert.match(r.hint, /没有回答/); } });
test('免费额度几点恢复：换成当地时间', () => { const t = freeBack(new Date()); assert.match(t, /^(今天|明天) \d+:\d\d$/); const n = new Date(), at = new Date(Math.floor(n / 864e5 + 1) * 864e5); assert.equal(t.startsWith('今天'), at.toDateString() === n.toDateString()); });
