// 无涯的本地服务：静态文件 + 模型中转。只用 Node 20+ 自带模块。
// 这里不存任何 key，也不读环境变量里的 key：key 只从用户自己的设备上来，中转原样交给对应的服务商。
import http from 'node:http';
import https from 'node:https';
import { createReadStream, realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

/** 只转给这几家，不能当通用代理用 */
export const VENDORS = {
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  dashscope: 'https://dashscope.aliyuncs.com',
  ark: 'https://ark.cn-beijing.volces.com',
  deepseek: 'https://api.deepseek.com',
  openrouter: 'https://openrouter.ai',
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const PRIVATE = new Set(['server.mjs', 'package.json', 'package-lock.json', 'worker', 'test', 'docs', 'node_modules']);
// 每一段只许“字母数字 _ - 加单个点”：一条规则同时挡住 ..、点文件、反斜杠、%2f 和 Windows 的尾点/冒号别名
const SEGMENT = /^[\w-]+(\.[\w-]+)*$/;

const FORWARD = new Set(['content-type', 'content-length', 'accept', 'authorization', 'x-api-key', 'x-goog-api-key']);
const BACK = ['content-type', 'content-length', 'content-encoding', 'retry-after', 'request-id', 'x-request-id'];
const IDLE_MS = 10 * 60e3; // 思考模型可能好几分钟不吐字

function fail(res, status, message, headers) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify({ error: { message } }));
}

// ---- 静态文件 ----
async function serveFile(req, res, pathname, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '只支持 GET', { allow: 'GET, HEAD' });
  const parts = (pathname === '/' ? '/index.html' : pathname).slice(1).split('/');
  const type = MIME[extname(parts.at(-1)).toLowerCase()];
  // 转小写再比：macOS / Windows 的文件系统不分大小写
  const ok = type && parts.every(p => SEGMENT.test(p)) && !PRIVATE.has(parts[0].toLowerCase());
  const file = join(root, ...parts);
  const info = ok && await stat(file).catch(() => null);
  if (!info || !info.isFile()) return fail(res, 404, '没有这个文件');
  const headers = {
    'content-type': type, 'x-content-type-options': 'nosniff',
    'cache-control': 'no-cache', etag: `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`,
  };
  if (req.headers['if-none-match'] === headers.etag) return res.writeHead(304, headers).end();
  res.writeHead(200, { ...headers, 'content-length': info.size });
  if (req.method === 'HEAD') return res.end();
  pipeline(createReadStream(file), res, () => {});
}

// ---- 中转 ----
/** 只给本页用。隧道可能改写 Host，所以优先信浏览器自己填、网页改不了的 Sec-Fetch-Site */
function sameOrigin({ headers: h }) {
  if (h['sec-fetch-site']) return h['sec-fetch-site'] === 'same-origin';
  return !h.origin || h.origin.replace(/^https?:\/\//, '') === h.host;
}
const hasKey = h => !!(h['x-api-key'] || h['x-goog-api-key'] || h.authorization?.replace(/^Bearer\s*/i, ''));

function relay(req, res, url, { vendors, maxBody }) {
  const [, name, path] = url.pathname.match(/^\/relay\/([^/]+)(\/.*)$/) || [];
  if (!Object.hasOwn(vendors, name)) return fail(res, 404, '中转没有这个服务商');
  if (!sameOrigin(req)) return fail(res, 403, '中转只接受本站页面的请求');
  if (req.method !== 'GET' && req.method !== 'POST') return fail(res, 405, '中转只支持 GET 和 POST', { allow: 'GET, POST' });
  const tooBig = () => fail(res, 413, `请求超过 ${Math.round(maxBody / 2 ** 20)} MB`);
  if (Number(req.headers['content-length']) > maxBody) return tooBig();

  const headers = { 'user-agent': 'node', 'accept-encoding': 'identity' }; // 有的防火墙拦没有 UA 的请求；不压缩才能逐字流出
  for (const [k, v] of Object.entries(req.headers)) if (FORWARD.has(k) || k.startsWith('anthropic-')) headers[k] = v;
  if (!hasKey(headers)) return fail(res, 401, '没有填写 API key');

  const target = new URL(vendors[name] + path + url.search);
  const up = (target.protocol === 'https:' ? https : http).request(target, { method: req.method, headers, timeout: IDLE_MS });
  up.on('timeout', () => up.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
  up.on('error', e => {
    if (res.headersSent || res.destroyed) return;
    console.error(`中转 ${name} 失败：${e.code || e.name}`); // 只记错误码：路径和请求头里可能有 key
    fail(res, 502, `中转连不上 ${name}`);
  });
  up.on('response', r => {
    if (r.statusCode >= 300 && r.statusCode < 400) { r.resume(); return fail(res, 502, `${name} 返回了跳转，地址可能不对`); }
    const back = { 'cache-control': 'no-store', 'x-accel-buffering': 'no' };
    for (const k of BACK) if (r.headers[k]) back[k] = r.headers[k];
    res.writeHead(r.statusCode, back);
    res.flushHeaders();
    pipeline(r, res, () => {});
  });
  up.on('close', () => { req.unpipe(up); req.resume(); }); // 上游提前答复时把剩余请求体读完，连接才能复用
  res.on('close', () => up.destroy()); // 页面中止 → 上游也立刻停，不再计费

  let size = 0;
  req.on('data', c => { // 分块上传没有 content-length，只能边收边数
    if ((size += c.length) <= maxBody || res.headersSent) return;
    tooBig();
    up.destroy();
  });
  req.pipe(up);
}

/** 参数只为测试注入假上游而开 */
export function createApp({ root = fileURLToPath(new URL('.', import.meta.url)), vendors = VENDORS, maxBody = 32 * 2 ** 20 } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = req.url.startsWith('/') && URL.canParse('http://x' + req.url) ? new URL('http://x' + req.url) : null;
      if (!url) fail(res, 400, '地址不对');
      else if (url.pathname.startsWith('/relay/')) relay(req, res, url, { vendors, maxBody });
      else await serveFile(req, res, url.pathname, root);
    } catch (e) {
      console.error(`请求处理出错：${e.code || e.name}`);
      if (res.headersSent) res.destroy(); else fail(res, 500, '服务内部错误');
    }
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PORT = 8787, HOST = '127.0.0.1' } = process.env;
  const server = createApp();
  server.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用，换一个：PORT=${Number(PORT) + 1} npm start` : `启动失败：${e.message}`);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log(`无涯已启动：http://${HOST}:${PORT}

iPad 必须用 HTTPS 打开，否则麦克风和离线都不可用。两种办法任选：
  1. 隧道：另开终端运行 cloudflared tunnel --url http://127.0.0.1:${PORT}，在 iPad 上打开它给出的 https 地址（设置里的“中转地址”也填它）
  2. 静态托管：把本目录传到任意 HTTPS 静态托管；需要中转时再部署 worker/relay.js
打开后点“分享 → 添加到主屏幕”，就能像 App 一样全屏使用。`);
  });
}
