import { createRequire } from 'node:module'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import os from 'node:os'; import { fileURLToPath } from 'node:url';
// 需要 Playwright：项目里、全局、或 NODE_PATH 里有一份就行
const find = () => { for (const d of [import.meta.url, '/usr/lib/node_modules/', '/usr/local/lib/node_modules/', '/opt/homebrew/lib/node_modules/']) try { return createRequire(d)('playwright'); } catch { /* 换下一处找 */ } throw new Error('没有找到 Playwright，请先安装：npm i -g playwright && npx playwright install chromium'); }, pw = find();
/** 截图放到系统临时目录 */
export const shot = name => path.join(os.tmpdir(), 'wuya-' + name + '.png');
export const { chromium } = pw;
const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, ''), T = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const STUB = { '/src/ai/audio.js': `export const unlockAudio=()=>{};export const hold=()=>{};export const openMic=async()=>({level:0,close(){},setEnabled(){},onPcm(){return()=>{}}});export class BrowserEars{static supported=true;start(o){window.__ears=o}stop(){}}export class VadEars{constructor(){}start(o){window.__ears=o}stop(){}}export class SynthMouth{static supported=true;speaking=false;onState(){}speak(s){(window.__spoken||=[]).push(s)}stop(){}}export const sentencer=f=>({b:'',push(d){this.b+=d},end(){f(this.b)}});`,
  '/src/ai/providers/llm.js': `export const KINDS={gemini:{label:'Google Gemini',base:'x',model:'m',models:['m'],keyUrl:'https://x'},openai:{label:'OpenAI',base:'x',model:'m',models:['m']},anthropic:{label:'Claude',base:'x',model:'m',models:['m']},compat:{label:'兼容',base:'x',model:'m',presets:[]}};export function makeBrain(c){return {kind:c.kind,model:'mock',async complete(o){(window.__calls||=[]).push(o);const r=await window.__brain(o);if(r.text)o.onText(r.text);return r},async test(){return{ok:true,model:'mock'}}}}` };
export async function serve(stub = true) {
  const s = http.createServer((q, r) => { let u = decodeURIComponent(q.url.split('?')[0]); if (u === '/') u = '/index.html'; if (stub && STUB[u] && (stub === 'force' || !fs.existsSync(ROOT + u))) { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(STUB[u]); } const f = path.join(ROOT, u); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(fs.readFileSync(f)); });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok)); return { url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() };
}
/** clock：装上能拨的钟（page.clock），时间照常走，也能 runFor 拨过去，测计时不用真等。errs 里有东西时，close 会让整个脚本以非 0 退出 */
export async function open({ w = 1180, h = 820, dpr = 1, dark = false, stub = 'force', touch = true, init, mic = false, clock = false } = {}) {
  const srv = await serve(stub), b = await chromium.launch(mic ? { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } : {}), ctx = await b.newContext({ ...(mic && { permissions: ['microphone'] }), viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: touch, colorScheme: dark ? 'dark' : 'light', ignoreHTTPSErrors: true });
  const page = await ctx.newPage(); page.setDefaultTimeout(5000); const errs = []; page.on('pageerror', e => errs.push('PAGEERR ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n'))); page.on('console', m => { if (m.type() === 'error' && !/ERR_|Failed to load/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  if (clock) await page.clock.install(); if (init) await page.addInitScript(init); await page.goto(srv.url); await page.waitForFunction(() => document.getElementById('boardName').textContent !== '无涯', null, { timeout: 15000 }).catch(() => errs.push('boot timeout')); await page.waitForTimeout(400);
  // 合成笔事件：真实的 PointerEvent，带压感
  await page.addInitScript(PEN); await page.evaluate(PEN);
  return { page, ctx, errs, close: async () => { if (errs.length) process.exitCode = 1; await b.close(); srv.close(); } };
}
/** 跑一串任务，同时最多开 n 个浏览器：全挤在一起机器忙不过来，计时就不准。L 里是还没开始的函数 */
export const jobs = async (L, n = 6) => { const q = [...L]; await Promise.all(Array.from({ length: n }, async () => { for (let f; (f = q.shift());) await f(); })); };
const PEN = () => { window.pen = (P, type = 'pen', id = 7) => { const el = document.getElementById('stage'); let t = performance.now(); const ev = (n, x, y, p) => el.dispatchEvent(new PointerEvent(n, { pointerId: id, pointerType: type, clientX: x, clientY: y, pressure: p, button: n === 'pointermove' ? -1 : 0, buttons: n === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, isPrimary: true })); ev('pointerdown', P[0][0], P[0][1], .4); for (let i = 1; i < P.length; i++) ev('pointermove', P[i][0], P[i][1], .3 + .3 * Math.sin(i / P.length * 3.14)); ev('pointerup', P[P.length - 1][0], P[P.length - 1][1], 0); }; };
