// 黄金样本：同一段对话走完整条链路，得到三份结果，和 test/golden/ 里存着的那几份逐字对（人看过没有，见那里的 README）。差一个字就不通过，并指出是哪一行。
// 每次都不一样的只有时间，对之前换成“＿”。真要改样子：GOLDEN=write 重新生成，再请他看一遍。需要 miniflare，同 voice.mjs
import assert from 'node:assert'; import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { S, finish, it, logPage, say, until, visit } from './chain.mjs';
const DIR = new URL('../golden/', import.meta.url), out = {};
const TALK = [['我想学牛顿第一定律', '答：好。冰面上推一下石头，它为什么会停下来？'], ['因为有摩擦力', '答：那要是一点摩擦都没有，它会怎么样？'], ['喂喂喂', '答：我在，听得到。石头那一问，你想到哪了？'], ['今天晚上吃什么呀', '旁'], ['应该会一直滑下去', '答：这就是你自己说出来的第一定律。再想想：它一直滑，需要有什么在推它吗？']];
const { r: talk } = await visit(async T => {
  const L = ['（打开一张空画板，点一下角上的对话按钮）']; let n = 0; const told = async () => { const a = await T.spoke(); for (const x of a.slice(n)) L.push('导师念：' + x); n = a.length; }; await told();
  for (const [q, a] of TALK) { S.model = say(a); L.push('', '他说：' + q); await T.talk(q, 900, { voice: a !== '旁' }); if (a === '旁') await T.p.waitForTimeout(4500); await until(async () => !(await T.p.evaluate(async () => (await import('/src/main.js')).ai.mouth?.speaking)), '念完'); await T.p.waitForTimeout(500); const m = n; await told(); if (a === '旁') { L.push(n === m ? '（没有出声）' : '（出声了）'); } L.push('屏幕上：' + (await T.line()).split('\n').map(x => x.trim()).filter(x => x && !/（AI 生成）$/.test(x)).join(' ｜ ').replace(/AI 生成$/, '　〔AI 生成〕')); }
  return L.join('\n') + '\n';
}, { words: false });
out['talk.txt'] = talk;
out['log.txt'] = (await logPage()).s.replace(/\d+(?:\.\d+)?(?= ?(?:毫秒|秒|分|%))/g, '＿').replace(/\d+:\d\d(?::\d\d)?/g, '＿:＿').replace(/\d+ 月 \d+ 日|\d{4}-\d\d-\d\d/g, '＿') + '\n';
out['sent.txt'] = S.seen.filter(x => /messages/.test(x)).map((x, i) => { const { messages, tools } = JSON.parse(x); return `—— 第 ${i + 1} 次发给模型 ——\n` + messages.map(m => m.role === 'system' ? `【导师的固定说明，${m.content.length} 字】` : `【${{ user: '网页说', assistant: '模型之前说' }[m.role] || m.role}】\n` + (typeof m.content === 'string' ? m.content : m.content.map(c => c.type === 'text' ? c.text : '[一张画板截图]').join('\n'))).join('\n') + (tools ? `\n【模型能做的动作】${tools.map(t => t.function.name).join('、')}` : ''); }).join('\n\n') + '\n';
for (const [f, now] of Object.entries(out)) { const u = new URL(f, DIR); if (process.env.GOLDEN === 'write') { writeFileSync(u, now); console.log('写下', f, now.length, '字'); continue; } await it(`${f} 和确认过的一字不差`, () => { assert.ok(existsSync(u), '还没有样本'); const a = readFileSync(u, 'utf8').split('\n'), b = now.split('\n'), i = a.findIndex((x, i) => x !== b[i]); assert.ok(now === a.join('\n'), `第 ${i + 1} 行不一样\n  确认过的：${a[i]}\n  现在的　：${b[i]}`); }); }
await finish();
