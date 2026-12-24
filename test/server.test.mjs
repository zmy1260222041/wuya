import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, VENDORS } from '../server.mjs';
import worker from '../worker/relay.js';

const listen = s => new Promise(ok => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
/** 不经过 fetch/URL 的规整，原样发出路径和请求头 */
const raw = (port, path, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
  const q = http.request({ port, host: '127.0.0.1', path, method, headers }, r => {
    let text = ''; r.setEncoding('utf8').on('data', d => text += d).on('end', () => ok({ status: r.statusCode, headers: r.headers, text }));
  });
  q.on('error', no); q.end(body);
});
const until = async f => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail('等待超时'); };

const KEY = 'sk-secret-123', logs = [];
let dir, upstream, seen, act, app, port;

before(async () => {
  for (const k of ['log', 'error', 'warn', 'info']) { const old = console[k]; console[k] = (...a) => { logs.push(a.join(' ')); old(...a); }; }
  dir = await mkdtemp(join(tmpdir(), 'wuya-'));
  const root = join(dir, 'site');
  for (const d of ['src/ai', 'test', 'worker', 'docs', '.git', 'icons']) await mkdir(join(root, d), { recursive: true });
  await Promise.all(Object.entries({
    'index.html': '<!doctype html>首页', 'src/main.js': 'export {}', 'src/ai/w.mjs': 'export {}', 'manifest.webmanifest': '{}', 'icons/icon.svg': '<svg/>',
    'server.mjs': 'SECRET', 'package.json': '{"SECRET":1}', '.env.js': 'SECRET', '.git/a.js': 'SECRET', 'test/a.js': 'SECRET', 'worker/a.js': 'SECRET', 'src/key.pem': 'SECRET', '../out.js': 'SECRET',
  }).map(([f, t]) => writeFile(join(root, f), t)));

  act = (req, res) => res.end('ok');
  upstream = http.createServer((req, res) => {
    seen = { method: req.method, url: req.url, headers: req.headers, body: '' };
    req.on('data', d => { seen.body += d; });
    act(req, res);
  });
  const base = `http://127.0.0.1:${await listen(upstream)}`;
  const vendors = Object.fromEntries(Object.keys(VENDORS).map(k => [k, base]));
  vendors.deepseek = 'http://127.0.0.1:1'; // 连不上
  Object.assign(process.env, { OPENAI_API_KEY: 'env-openai', GEMINI_API_KEY: 'env-gemini', ANTHROPIC_API_KEY: 'env-claude' }); // 电脑上碰巧有这些变量，也绝不能用
  app = createApp({ root, vendors, maxBody: 1000 });
  port = await listen(app);
});
after(async () => { for (const s of [app, upstream]) { s.closeAllConnections(); s.close(); } await rm(dir, { recursive: true }); });

test('静态文件：类型、304、HEAD', async () => {
  const types = { '/': 'text/html', '/src/main.js': 'text/javascript', '/src/ai/w.mjs': 'text/javascript', '/manifest.webmanifest': 'application/manifest+json', '/icons/icon.svg': 'image/svg+xml' };
  for (const [p, t] of Object.entries(types)) {
    const r = await raw(port, p);
    assert.equal(r.status, 200, p); assert.ok(r.headers['content-type'].startsWith(t), p);
  }
  const { headers: { etag } } = await raw(port, '/');
  assert.equal((await raw(port, '/?a=1', { headers: { 'if-none-match': etag } })).status, 304);
  const head = await raw(port, '/', { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(head.text, ''); assert.ok(+head.headers['content-length'] > 0);
  assert.equal((await raw(port, '/', { method: 'POST', body: 'x' })).status, 405);
});

test('静态文件：越界、点文件、服务端文件都拿不到', async () => {
  for (const p of ['/../out.js', '/src/../../out.js', '/..%2fout.js', '/%2e%2e/out.js', '/src/..%5c..%5cout.js', '/src/%2e%2e%2f%2e%2e%2fout.js', '//out.js', '/src/main.js%00.js', '/%', '/%zz',
    '/server.mjs', '/SERVER.mjs', '/server%2emjs', '/server.mjs.', '/package.json', '/.env.js', '/.git/a.js', '/test/a.js', '/Test/a.js', '/test./a.js', '/src/../test/a.js', '/worker/a.js', '/src/key.pem', '/src', '/src/', '/nope.js']) {
    const r = await raw(port, p);
    assert.equal(r.status, 404, p); assert.ok(!r.text.includes('SECRET'), p);
  }
  assert.equal((await raw(port, 'http://evil/x')).status, 400);
});

test('中转：只转发需要的头，路径和查询原样', async () => {
  act = (req, res) => req.on('end', () => {
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7', 'request-id': 'r1', 'set-cookie': 'a=1', 'access-control-allow-origin': '*' });
    res.end('{"error":{"message":"慢点"}}');
  });
  const r = await raw(port, '/relay/gemini/v1beta/models/gemini-x:streamGenerateContent?alt=sse', {
    method: 'POST', body: '{"a":"无涯"}',
    headers: { 'x-goog-api-key': KEY, 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': 'v', 'anthropic-beta': 'b',
      cookie: 'c=1', origin: `http://127.0.0.1:${port}`, referer: 'http://127.0.0.1/', 'x-other': 't', 'x-forwarded-for': '1.2.3.4', 'user-agent': 'iPad' },
  });
  assert.equal(seen.method, 'POST');
  assert.equal(seen.url, '/v1beta/models/gemini-x:streamGenerateContent?alt=sse');
  assert.equal(seen.body, '{"a":"无涯"}');
  assert.deepEqual(Object.keys(seen.headers).sort(), ['accept', 'accept-encoding', 'anthropic-beta', 'anthropic-version', 'connection', 'content-length', 'content-type', 'host', 'user-agent', 'x-goog-api-key']);
  assert.equal(seen.headers['user-agent'], 'node');
  assert.equal(r.status, 429); assert.equal(r.headers['retry-after'], '7'); assert.equal(r.headers['request-id'], 'r1');
  assert.equal(r.headers['set-cookie'], undefined); assert.equal(r.headers['access-control-allow-origin'], undefined);
  assert.equal(r.headers['cache-control'], 'no-store'); assert.match(r.text, /慢点/);
});

test('中转：只认白名单里的服务商，拒绝跨源页面', async () => {
  seen = null;
  const headers = { authorization: `Bearer ${KEY}` };
  for (const p of ['/relay/evil/x', '/relay/__proto__/x', '/relay/constructor/x', '/relay/openai', '/relay/openai@evil.com/x', '/relay//x', '/relay/undefined/x'])
    assert.equal((await raw(port, p, { headers })).status, 404, p);
  for (const h of [{ origin: 'https://evil.com' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }])
    assert.equal((await raw(port, '/relay/openai/v1/models', { headers: { ...headers, ...h } })).status, 403);
  assert.equal(seen, null);
  act = (req, res) => res.end('ok');
  // 隧道把 Host 改成了本机，但浏览器说是同源
  assert.equal((await raw(port, '/relay/openai/v1/models', { headers: { ...headers, origin: 'https://a.trycloudflare.com', 'sec-fetch-site': 'same-origin' } })).status, 200);
  await raw(port, '/relay/openai//evil.com/x', { headers });
  assert.equal(seen.url, '//evil.com/x'); // 双斜杠仍然只是路径
});

test('中转：上游的 SSE 逐块到达，不等结束', async () => {
  let out;
  act = (req, res) => { out = res; res.writeHead(200, { 'content-type': 'text/event-stream' }); res.flushHeaders(); };
  const r = await fetch(`http://127.0.0.1:${port}/relay/openai/v1/responses`, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${KEY}` } });
  assert.equal(r.headers.get('content-type'), 'text/event-stream');
  const rd = r.body.getReader(), dec = new TextDecoder();
  for (const s of ['data: 一\n\n', 'data: 二\n\n']) { out.write(s); assert.equal(dec.decode((await rd.read()).value), s); }
  out.end(); assert.equal((await rd.read()).done, true);
});

test('中转：上传也是边收边转；上游中断时下游不会当成正常结束', async () => {
  let got = '', out;
  act = (req, res) => { out = res; req.on('data', d => { got += d; }); };
  const q = http.request({ port, host: '127.0.0.1', path: '/relay/openai/v1/x', method: 'POST', headers: { authorization: 'k' } });
  const reply = new Promise(ok => q.on('response', ok));
  q.write('前半'); await until(() => got === '前半');
  q.end('后半'); await until(() => got === '前半后半');
  out.write('data: 1\n\n');
  const r = await reply; const end = new Promise(ok => r.on('error', () => ok('断')).on('end', () => ok('完')).resume());
  out.destroy(); assert.equal(await end, '断');
});

test('中转：页面中止后上游连接随即关闭', async () => {
  let closed = false;
  act = (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: 1\n\n'); res.on('close', () => { closed = true; }); };
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${port}/relay/openai/v1/x`, { headers: { authorization: KEY }, signal: ac.signal });
  await r.body.getReader().read(); ac.abort();
  await until(() => closed);
});

test('中转：key 只用页面带来的，没带就拒绝，服务器自己的一概不用', async () => {
  act = (req, res) => res.end('ok'); seen = null;
  for (const vendor of ['openai', 'gemini', 'anthropic', 'ark']) for (const headers of [{}, { authorization: 'Bearer ' }]) {
    const r = await raw(port, `/relay/${vendor}/m`, { headers }); assert.equal(r.status, 401, vendor); assert.match(r.text, /没有填写 API key/);
  }
  assert.equal(seen, null);
  for (const [name, value] of [['authorization', `Bearer ${KEY}`], ['x-api-key', KEY], ['x-goog-api-key', KEY]]) {
    assert.equal((await raw(port, '/relay/openai/m', { headers: { [name]: value } })).status, 200);
    assert.equal(seen.headers[name], value); assert.ok(!JSON.stringify(seen.headers).includes('env-'));
  }
});

test('中转：方法与体积限制', async () => {
  const headers = { authorization: KEY }, path = '/relay/openai/v1/x';
  seen = null;
  for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) assert.equal((await raw(port, path, { method, headers })).status, 405);
  assert.equal((await raw(port, path, { method: 'POST', headers, body: 'x'.repeat(1001) })).status, 413);
  assert.equal(seen, null);
  act = (req, res) => req.on('end', () => res.end('ok'));
  assert.equal((await raw(port, path, { method: 'POST', headers, body: 'x'.repeat(1000) })).status, 200);
  // 分块上传、不报长度
  assert.equal((await raw(port, path, { method: 'POST', headers: { ...headers, 'transfer-encoding': 'chunked' }, body: 'x'.repeat(5000) })).status, 413);
});

test('中转：连不上或被要求跳转时给 502', async () => {
  const headers = { authorization: `Bearer ${KEY}` };
  assert.equal((await raw(port, `/relay/deepseek/x?key=${KEY}`, { headers })).status, 502);
  act = (req, res) => { res.writeHead(302, { location: 'https://evil.com/' }); res.end(); };
  const r = await raw(port, '/relay/openai/x', { headers });
  assert.equal(r.status, 502); assert.equal(r.headers.location, undefined);
});

test('Worker：跨源只放行 ALLOW_ORIGIN，其余规则与本地一致', async t => {
  const base = `http://127.0.0.1:${upstream.address().port}`, real = fetch;
  t.mock.method(globalThis, 'fetch', (u, o) => real(String(u).replace('https://api.openai.com', base), { ...o, duplex: 'half' }));
  const env = { ALLOW_ORIGIN: 'https://me.github.io/wuya/', OPENAI_API_KEY: 'env-openai' };
  const call = (path, { env: e = env, headers, ...o } = {}) => worker.fetch(new Request('https://w.dev' + path, { ...o, headers: { origin: 'https://me.github.io', ...headers } }), e);

  const pre = await call('/relay/openai/v1/x', { method: 'OPTIONS', headers: { 'access-control-request-headers': 'Authorization, content-type,x-evil,anthropic-version' } });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'https://me.github.io');
  assert.equal(pre.headers.get('access-control-allow-headers'), 'authorization, content-type, anthropic-version');

  act = (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream', 'set-cookie': 'a=1' }); req.on('end', () => { res.write('data: 1\n\n'); setTimeout(() => res.end('data: 2\n\n'), 20); }); };
  const r = await call('/relay/openai/v1/x?a=1', { method: 'POST', body: '{"a":1}', headers: { authorization: `Bearer ${KEY}`, 'x-other': '1' } });
  assert.equal(r.status, 200); assert.equal(r.headers.get('set-cookie'), null); assert.equal(r.headers.get('access-control-allow-origin'), 'https://me.github.io');
  assert.equal(await r.text(), 'data: 1\n\ndata: 2\n\n');
  assert.equal(seen.url, '/v1/x?a=1'); assert.equal(seen.body, '{"a":1}');
  assert.equal(seen.headers.origin, undefined); assert.equal(seen.headers['x-other'], undefined); assert.equal(seen.headers.authorization, `Bearer ${KEY}`);

  seen = null;
  for (const [status, path, o] of [
    [500, '/relay/openai/x', { env: {} }], [403, '/relay/openai/x', { headers: { origin: 'https://evil.com' } }], [404, '/relay/evil/x', {}], [404, '/', {}],
    [401, '/relay/openai/x', {}], [401, '/relay/openai/x', { headers: { authorization: 'Bearer ' } }],
    [405, '/relay/openai/x', { method: 'DELETE' }], [413, '/relay/openai/x', { method: 'POST', body: 'x', headers: { 'content-length': String(33 * 2 ** 20) } }],
  ]) assert.equal((await call(path, o)).status, status, `${status} ${path}`);
  assert.equal(seen, null, '被拒绝的请求一个都没有转出去');
  act = (req, res) => { res.writeHead(302, { location: 'https://evil.com/' }); res.end(); };
  assert.equal((await call('/relay/openai/x', { headers: { authorization: `Bearer ${KEY}` } })).status, 502, '不跟跳转');
});

test('日志里从不出现 key', () => {
  assert.ok(logs.some(l => l.includes('deepseek'))); // 确有日志，断言才有意义
  assert.ok(!logs.join('\n').match(/sk-secret|env-|Bearer/));
});
