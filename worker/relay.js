// 模型中转的 Cloudflare Worker 版，规则与 server.mjs 相同。整个文件粘贴到 Worker 编辑器即可部署。
// 变量 ALLOW_ORIGIN（必填）：无涯页面的地址，如 https://me.github.io
// 不要在这里存 key：key 只从用户自己的设备上来，中转原样交给对应的服务商
// 接口地址 = https://<Worker 域名>/relay/<服务商> + 服务商原来的路径，如 …/relay/anthropic/v1、…/relay/ark/api/v3

/** 只转给这几家，不能当通用代理用 */
const VENDORS = {
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  dashscope: 'https://dashscope.aliyuncs.com',
  ark: 'https://ark.cn-beijing.volces.com',
  deepseek: 'https://api.deepseek.com',
  openrouter: 'https://openrouter.ai',
};
const FORWARD = new Set(['content-type', 'accept', 'authorization', 'x-api-key', 'x-goog-api-key']);
const forwarded = name => FORWARD.has(name) || name.startsWith('anthropic-');
const BACK = ['content-type', 'retry-after', 'request-id', 'x-request-id'];
const MAX_BODY = 32 * 2 ** 20;

const hasKey = h => !!(h.get('x-api-key') || h.get('x-goog-api-key') || h.get('authorization')?.replace(/^Bearer\s*/i, ''));

export default {
  async fetch(request, env) {
    const cors = { vary: 'Origin' };
    const fail = (status, message) => Response.json({ error: { message } }, { status, headers: { ...cors, 'cache-control': 'no-store' } });

    // 容忍填成带路径或尾斜杠的完整网址
    if (!URL.canParse(env.ALLOW_ORIGIN)) return fail(500, '请先在 Worker 变量里设置 ALLOW_ORIGIN');
    const origin = request.headers.get('origin');
    if (origin !== new URL(env.ALLOW_ORIGIN).origin) return fail(403, '中转只接受 ALLOW_ORIGIN 页面的请求');
    cors['access-control-allow-origin'] = origin;
    cors['access-control-expose-headers'] = 'retry-after, request-id, x-request-id';

    const url = new URL(request.url);
    const [, name, path] = url.pathname.match(/^\/relay\/([^/]+)(\/.*)$/) || [];
    if (!Object.hasOwn(VENDORS, name)) return fail(404, '中转没有这个服务商');

    if (request.method === 'OPTIONS') {
      // 逐个回显允许的头：规范里 * 不包含 Authorization
      const asked = (request.headers.get('access-control-request-headers') || '').toLowerCase().split(',').map(s => s.trim());
      return new Response(null, { status: 204, headers: {
        ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-max-age': '7200',
        'access-control-allow-headers': asked.filter(forwarded).join(', '),
      } });
    }
    if (request.method !== 'GET' && request.method !== 'POST') return fail(405, '中转只支持 GET 和 POST');
    // 没有 content-length 的分块上传由 Cloudflare 自己的请求体上限兜底
    if (Number(request.headers.get('content-length')) > MAX_BODY) return fail(413, `请求超过 ${MAX_BODY / 2 ** 20} MB`);

    const headers = new Headers({ 'user-agent': 'node', 'accept-encoding': 'identity' });
    for (const [k, v] of request.headers) if (forwarded(k)) headers.set(k, v);
    if (!hasKey(headers)) return fail(401, '没有填写 API key');

    let up;
    try {
      up = await fetch(VENDORS[name] + path + url.search, { method: request.method, headers, body: request.body, redirect: 'manual' });
    } catch { return fail(502, `中转连不上 ${name}`); }
    if (up.status >= 300 && up.status < 400) return fail(502, `${name} 返回了跳转，地址可能不对`);
    const back = new Headers({ ...cors, 'cache-control': 'no-store' });
    for (const k of BACK) if (up.headers.has(k)) back.set(k, up.headers.get(k));
    return new Response(up.body, { status: up.status, headers: back });
  },
};
