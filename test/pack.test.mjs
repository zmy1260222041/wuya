// 把网页和中转装进同一个文件夹（worker/pack.mjs）：自己改过的留着，不该装的不装。
import test from 'node:test'; import assert from 'node:assert/strict'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
const PACK = new URL('../worker/pack.mjs', import.meta.url).pathname, dir = () => mkdtempSync(path.join(os.tmpdir(), 'wuya-pack-')), run = d => execFileSync('node', [PACK, d], { stdio: 'pipe' }), conf = d => JSON.parse(readFileSync(path.join(d, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
test('重装一遍：那个仓库里改过的名字、允许的网页都留着；新文件夹用默认的', () => {
  const d = dir(), W = path.join(d, 'wrangler.jsonc'); run(d); const was = conf(d); assert.equal(was.name, 'wuya-free'); assert.deepEqual(was.assets, { directory: './site', run_worker_first: ['/v1/*', '/log', '/log/*', '/status'] });
  writeFileSync(W, readFileSync(W, 'utf8').replace('"wuya-free"', '"my-relay"').replace(`"${was.vars.ALLOW_ORIGIN}"`, '"https://a.example, https://b.example"')); for (let i = 0; i < 2; i++) { run(d); assert.equal(conf(d).name, 'my-relay'); assert.equal(conf(d).vars.ALLOW_ORIGIN, 'https://a.example, https://b.example'); assert.deepEqual(conf(d).assets, was.assets); }
});
test('只装网页要用的文件；网页里不认识的东西不删，先停下', () => {
  const d = dir(); run(d); assert.deepEqual(readdirSync(path.join(d, 'site')).sort(), ['app.css', 'icons', 'index.html', 'manifest.webmanifest', 'privacy.html', 'src', 'sw.js']); assert(!existsSync(path.join(d, '.dev.vars'))); const W = path.join(d, 'wrangler.jsonc'), mine = readFileSync(W, 'utf8').replace('"wuya-free"', '"my-relay"'); writeFileSync(W, mine); mkdirSync(path.join(d, 'site/mine')); assert.throws(() => run(d), /先看看是什么/); assert(existsSync(path.join(d, 'site/mine'))); assert.equal(readFileSync(W, 'utf8'), mine, '停下时什么都还没动');
  const e = dir(); writeFileSync(path.join(e, 'x'), ''); assert.match(run(e) + '', /不是从 GitHub 下载的仓库/); writeFileSync(path.join(e, 'site/.DS_Store'), ''); run(e);
});
test('装好的网页认自己的网址；http 打开的先换成 https', async () => {
  const d = dir(); run(d); const code = readFileSync(path.join(d, 'site/src/free.js'), 'utf8').replace('export const', 'const'), at = href => { const u = new URL(href), to = []; return [new Function('globalThis', code + 'return FREE_URL')({ location: { protocol: u.protocol, hostname: u.hostname, origin: u.origin, href: u.href, replace: x => to.push(x) } }), to]; };
  assert.deepEqual(at('https://a.example/'), ['https://a.example', []]); assert.deepEqual(at('http://a.example/?x=1#y')[1], ['https://a.example/?x=1#y']); assert.deepEqual(at('http://localhost:8000/')[1], []);
});
