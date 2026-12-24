// 把网页和免费中转装进同一个文件夹，推上去就是同一个 Worker：网页的文件由 Cloudflare 直接给出，不占每天的请求次数；只有 /v1、/log、/status 才经过中转。
// 用法：node worker/pack.mjs ../wuya-free
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url)), OUT = process.argv[2] && path.resolve(process.argv[2]); if (!OUT) { console.error('要一个目标文件夹'); process.exit(1); }
const PAGE = ['index.html', 'privacy.html', 'app.css', 'sw.js', 'manifest.webmanifest', 'icons', 'src'], site = path.join(OUT, 'site');
// 先把该查的都查完再动手：装到一半停下，那边自己改过的就丢了
const W = path.join(OUT, 'wrangler.jsonc'), was = existsSync(W) ? readFileSync(W, 'utf8') : '', at = '  "compatibility_date"'; let s = readFileSync(path.join(ROOT, 'worker/free/wrangler.jsonc'), 'utf8'); if (s.split(at).length !== 2) throw new Error('wrangler.jsonc 的样子变了');
if (existsSync(site)) for (const f of readdirSync(site)) if (!PAGE.includes(f) && f !== '.DS_Store') throw new Error(`${path.join(site, f)} 不是这里装进去的，先看看是什么`);
for (const f of readdirSync(path.join(ROOT, 'worker/free')).filter(f => !/^(node_modules|\.wrangler|\.dev\.vars|package-lock\.json|wrangler\.jsonc|\.DS_Store)$/.test(f))) cpSync(path.join(ROOT, 'worker/free', f), path.join(OUT, f), { recursive: true });
mkdirSync(site, { recursive: true });
rmSync(path.join(site, 'src'), { recursive: true, force: true }); for (const f of PAGE) cpSync(path.join(ROOT, f), path.join(site, f), { recursive: true });      // src 里可能有改名、删掉的，整个换新
writeFileSync(path.join(site, 'src/free.js'), `/** 网页和中转在同一个网址上（worker/pack.mjs 装的）。别人贴的网址少了 https 时，先换过去：画面不能明着传，麦克风也只在 https 下给 */
const L = globalThis.location; if (L?.protocol === 'http:' && !/^(localhost|127\\.0\\.0\\.1)$/.test(L.hostname)) L.replace('https:' + L.href.slice(5));
export const FREE_URL = L?.origin || '';
`);
for (const r of [/"name"\s*:\s*"[^"]*"/, /"ALLOW_ORIGIN"\s*:\s*"[^"]*"/]) { const own = r.exec(was)?.[0]; if (own) s = s.replace(r, () => own); }      // 那个仓库里自己改过的名字和允许的网页，留着
writeFileSync(W, s.replace(at, '  // 网页的文件。只有这几个路径经过中转，别的直接给文件，不占每天的请求次数\n  "assets": { "directory": "./site", "run_worker_first": ["/v1/*", "/log", "/log/*", "/status"] },\n' + at));
console.log('装好了', OUT); if (!existsSync(path.join(OUT, '.git'))) console.log('注意：这个文件夹不是从 GitHub 下载的仓库，推不上去。先把 wuya-free 仓库下载到这里，再运行一次。');
