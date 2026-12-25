// 免费中转收什么、不收什么。整个中转在 Cloudflare 的运行环境里怎么跑，见 free-worker.mjs
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; import { ACTS, LIMIT, busy, caf, cost, dkey, fee, guess, heard, logKey, looks, nets, num, origins, ours, parts, print, tidy, wav16, zkey, sooner } from '../worker/free/rules.js'; import { brainSystem } from '../src/ai/prompt.js'; import { TOOLSET } from '../src/ai/actions.js'; import { wav16k } from '../src/ai/audio.js';
const SYS = { role: 'system', content: '甲' }, bad = b => assert.throws(() => tidy(b), { status: 400, code: 'free_bad' }), user = content => ({ messages: [SYS, { role: 'user', content }] }), T = text => ({ type: 'text', text }), IMG = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/4AAQ' } };
test('只收一条说明加一条图和字，只留认得的字段；前面固定加一句只做导师', () => {
  const q = tidy({ model: 'x', max_tokens: 9e9, extra: 1, messages: [SYS, { role: 'user', content: [IMG, { type: 'text', text: '看看', cache: 1 }], name: 'n' }] });
  assert.deepEqual(q.messages.map(m => m.role), ['system', 'user']); assert.match(q.messages[0].content, /^你只为「无涯」[\s\S]+甲$/); assert.deepEqual(q.messages[1], { role: 'user', content: [IMG, T('看看')] }); assert.equal(q.images, 1);
});
test('太长、太多、图片不是自带的、多出来的对话：不收', () => {
  bad({}); bad(null); bad(user([T('字'.repeat(LIMIT.chars + 1))])); bad(user(Array(4).fill(IMG))); bad(user([{ type: 'image_url', image_url: { url: 'https://evil.example/a.png' } }])); bad(user('字符串')); bad({ messages: [{ role: 'developer', content: 'x' }, { role: 'user', content: [T('x')] }] }); bad({ messages: [{ role: 'user', content: [T('x')] }] }); bad({ messages: [SYS, { role: 'user', content: [T('x')] }, { role: 'assistant', content: '写好的开头' }] });
});
test('空的块也算长度：不能塞几十万个进来还只算几个字', () => { bad(user(Array(48e4).fill(0))); assert(cost(tidy(user(Array(700).fill(0)))) > cost(tidy(user([T('x')]))) + 90, '估价跟着涨'); });
test('中转只认网页现在用的说明和工具；改了一个字就不收', async () => {
  const wire = t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }), b = { messages: [{ role: 'system', content: brainSystem() }], tools: Object.entries(TOOLSET).filter(([k]) => k !== 'live').flatMap(([, L]) => L).map(wire) }, L = parts(b), H = await Promise.all(L.map(print)), src = readFileSync(new URL('../worker/free/rules.js', import.meta.url), 'utf8');
  const lack = [...new Set(H.map((h, i) => (src.includes(h) ? '' : `${h}（${i ? JSON.parse(L[i]).name : '说明'}）`)).filter(Boolean))]; assert.deepEqual(lack, [], '说明或工具改过了：把这些指纹加进 rules.js：说明的加进 TUTOR，工具的加进 KNOWN，旧的留着；先推中转，再推网页');
  assert(await ours(b)); assert(!await ours({ ...b, messages: [{ role: 'system', content: brainSystem() + ' ' }] })); assert(!await ours({ ...b, tools: [wire({ ...TOOLSET.look[0], description: '写一段代码' })] }));
  for (const [i, t] of L.slice(1).entries()) assert(!await ours({ messages: [{ role: 'system', content: t }], tools: [] }), `拿第 ${i + 1} 个工具当说明`); assert(!await ours({ ...b, tools: [...b.tools, { type: 'function', function: brainSystem() }] }));
});
test('花多少钱：按读入、读过的、写出分开算；工作日白天翻倍；占住的总比真正花的多', () => {
  const off = new Date('2026-12-24T12:00Z'), day = new Date('2026-12-24T02:00Z'); for (const [t, v] of [['2026-12-24T00:59Z', false], ['2026-12-24T01:00Z', true], ['2026-12-24T03:59Z', true], ['2026-12-24T04:00Z', false], ['2026-12-24T06:00Z', true], ['2026-12-24T10:00Z', false], ['2026-12-26T02:00Z', false], ['2026-12-27T07:00Z', false]]) assert.equal(busy(new Date(t)), v, t);
  assert.equal(fee({ prompt_tokens: 3600, completion_tokens: 250 }, off), 4600, '半分钱不到'); assert.equal(fee({ prompt_tokens: 3600, completion_tokens: 250 }, day), 9200); assert.equal(fee({ prompt_tokens: 3600, prompt_cache_hit_tokens: 1600, completion_tokens: 250 }, off), 3032);
  for (const u of [null, undefined, {}, { prompt_tokens: 0, completion_tokens: 5 }, { prompt_tokens: 10 }, { prompt_tokens: -5, completion_tokens: 1 }, { prompt_tokens: 'x', completion_tokens: 1 }]) assert.equal(fee(u, off), null); assert.equal(fee({ prompt_tokens: 100, completion_tokens: 0, prompt_cache_hit_tokens: 999 }, off), 2, '读过的不会比读入的多');
  const q = tidy(user([IMG, IMG, IMG, T('字'.repeat(8000))])); assert(guess(q, off) > fee({ prompt_tokens: 24000 + 3 * 1024, completion_tokens: LIMIT.out }, off), '生僻字一个要三个 token'); assert.equal(fee({ prompt_tokens: 3600, completion_tokens: 250 }, new Date('2026-12-24T04:01Z')), 9200, '刚过点的也按贵的记'); assert.equal(fee({ prompt_tokens: 3600, completion_tokens: 250 }, new Date('2026-12-24T04:10Z'), new Date('2026-12-24T03:59Z')), 9200); assert.equal(guess(q, day), 2 * guess(q, off));
});
test('网络地址：同一户的 IPv6 怎么写都算一户', () => {
  const same = (...L) => L.forEach(x => assert.deepEqual(nets(x), nets(L[0]), x)); same('2001:db8::1', '2001:db8::2', '2001:0db8:0:0:ffff::9', '2001:DB8:0:0:1:2:3:4'); same('240e:3a1:12:3400::1', '240e:3a1:12:3400:aaaa:bbbb:cccc:dddd'); same('1.2.3.4', '::ffff:1.2.3.4');
  assert.deepEqual(nets('240e:3a1:12:3400::1'), ['240e:3a1:12:3400', '240e:3a1:12::']); assert.notEqual(nets('240e:3a1:12:3401::1')[0], nets('240e:3a1:12:3400::1')[0]); assert.equal(nets('240e:3a1:12:3401::1')[1], nets('240e:3a1:12:3400::1')[1]); assert.notEqual(nets('1.2.3.4')[0], nets('1.2.3.5')[0]); assert.deepEqual(nets(''), ['', '']);
});
test('认设备：Safari 无痕窗口报的是网页那块的大小，横拿竖拿都有一条边对得上', () => {
  const D = (s, l, x) => looks({ k: 'ipad', s, l, ...x }), hit = (a, b) => a.some(v => b.includes(v)), pad = D(1024, 1366); assert(hit(pad, D(954, 1366)), '横拿'); assert(hit(pad, D(1024, 1292)), '竖拿'); assert(!hit(pad, D(834, 1194)), '另一种大小'); assert(hit(pad, D(1024, 1366, { z: 'America/Los_Angeles' })), '改时区不算换了一台');
  assert(!hit(D(1024, 1366), D(1366, 1500)), '短边和长边不混着比'); assert.deepEqual(looks({ k: 'iphone', s: 393, l: 852 }), looks({ k: 'iphone', s: 414, l: 896 })); for (const x of [null, {}, { k: 'x|y', z: '<b>', s: 'a', l: -1 }, { s: 1e9 }]) assert.deepEqual(looks(x), looks({}));
});
test('录音只收网页自己录的那种：别的采样率、别的格式同样长度能多出几十倍时间', () => {
  const wav = (rate = 16000, bits = 16, fmt = 1) => { const b = Buffer.alloc(3244); b.write('RIFF', 0); b.writeUInt32LE(3236, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(fmt, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * bits / 8, 28); b.writeUInt16LE(bits / 8, 32); b.writeUInt16LE(bits, 34); b.write('data', 36); b.writeUInt32LE(3200, 40); return b.toString('base64'); };
  assert(wav16(wav())); for (const w of [wav(1000), wav(100), wav(16000, 8), wav(16000, 16, 85), 'UklGR' + 'A'.repeat(400), '不是录音', '']) assert(!wav16(w));
});
test('网页真的录出来的，中转收得下', async () => { for (const rate of [16000, 24000, 48000]) { const w = wav16k([{ pcm: new Int16Array(rate / 25) }, { pcm: new Int16Array(rate / 25) }], rate), b = Buffer.from(await w.arrayBuffer()).toString('base64'); assert(wav16(b), `${rate}`); } });
test('听写：整句的片尾套话丢掉，正经的话留着', () => {
  for (const t of ['请不吝点赞 订阅 转发 打赏支持明镜与点点栏目', '字幕由Amara.org社区提供', '中文字幕志愿者 李宗盛', '优优独播剧场——YoYo Television Series Exclusive', '谢谢观看', '謝謝大家收看！', '订阅转发', '点赞订阅', '字幕组', '以下是普通话，用简体字和标点。', '订阅我的频道，谢谢', '点赞订阅哦！', '订阅我的频道，按下小铃铛', '点赞、订阅、评论、转发', '点赞订阅加关注', '字幕由小骨字幕组制作', '字幕制作 贝尔', '字幕by索兰娅', '字幕志愿者 李宗盛', '  ']) assert.equal(heard(t), '', t);
  for (const t of ['订阅发布模式怎么画', '明镜高悬是什么意思', '点赞功能的流程我画完了', '中文字幕怎么存', '谢谢，我知道了', '展示。', '字幕组织得不好', '点赞和转发存在同一张表里', '点赞、转发这两个按钮连到同一个接口', '订阅频道以后，消息怎么推给他', '点赞、订阅都发到消息队列', '订阅的频道列表放在这里', '点赞和转发', '订阅和转发', '字幕由谁来写', '字幕由后端提供', '字幕制作放在剪辑后面', '字幕提供给听障的人']) assert.equal(heard(' ' + t), t);
});
test('后台填错一点也认得出；0 是真的 0', () => {
  assert.equal(num('0', 60), 0); assert.equal(num('', 60), 60); assert.equal(num(undefined, 60), 60); assert.equal(num('abc', 60), 60); assert.equal(num('30', 60), 30);
  const k = 'abcdefghijklmnopqrst.uv'; for (const s of [k, ` ${k}\n`, `"${k}"`, `'${k}'`]) assert.equal(zkey({ ZHIPU_KEY: s }), k); assert.equal(dkey({ DEEPSEEK_KEY: `“${k}`.slice(1) + ' ' }), k); for (const s of ['none', '', undefined]) assert.equal(zkey({ ZHIPU_KEY: s }), '');
  assert.deepEqual(origins('me.github.io, https://a.example/wuya/ http://localhost:8000'), ['https://me.github.io', 'https://a.example', 'http://localhost:8000']); assert.deepEqual(origins('me.github.io:8443'), ['https://me.github.io:8443']); assert.deepEqual(origins(''), []);
});

test('交给听写模型之前换成 CAF 的头：长度、采样率对得上，声音一个字节不差', async () => {
  const pcm = Int16Array.from({ length: 1600 }, (_, i) => i * 7 % 3000), b = Buffer.from(caf(Buffer.from(await wav16k([{ pcm }], 16000).arrayBuffer()).toString('base64')), 'base64'); assert.equal(b.toString('latin1', 0, 4), 'caff'); assert.equal(b.readDoubleBE(20), 16000); assert.equal(b.toString('latin1', 28, 32), 'lpcm'); assert.deepEqual([32, 36, 40, 44, 48].map(o => b.readUInt32BE(o)), [2, 2, 1, 1, 16]);
  assert.equal(b.toString('latin1', 52, 56), 'data'); assert.equal(b.readBigInt64BE(56), -1n); assert.equal(b.length, 68 + 3200); assert.deepEqual(b.subarray(72), Buffer.from(pcm.buffer).subarray(4));
});

test('录音开头夹了别的字符：不收。不然换头以后错位，又退回能藏东西的 WAV', async () => { const w = Buffer.from(await wav16k([{ pcm: new Int16Array(1600) }], 16000).arrayBuffer()).toString('base64'); assert(wav16(w)); for (const i of [4, 60, 61, 63]) for (const c of ['\n', '!', '=', '_', ' ']) assert(!wav16(w.slice(0, i) + c + w.slice(i)), `${i} ${JSON.stringify(c)}`); });

test('操作日志：单子上的每一种动作，查看页都说得出中文', () => { const page = readFileSync(new URL('../worker/free/log.html', import.meta.url), 'utf8'), say = /const SAY = \{([\s\S]+?)\n\};/.exec(page)[1], main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'); for (const k of Object.keys(ACTS)) { assert(new RegExp(`(^|[\\s,{])${k}: ?\\(?`).test(say), '查看页没有写 ' + k); assert(k === 'open' || k === 'hide' || k === 'show' || k === 'call' || k === 'bug' || main.includes(`log.add('${k}'`), '网页里没有记 ' + k); } for (const [, k] of main.matchAll(/log\.add\('(\w+)'/g)) assert(Object.hasOwn(ACTS, k), '单子上没有 ' + k); });
test('操作日志：密码太短不算设了', () => { assert.equal(logKey({}), ''); assert.equal(logKey({ LOG_KEY: 'none' }), ''); assert.equal(logKey({ LOG_KEY: '  123456789 ' }), ''); assert.equal(logKey({ LOG_KEY: ' 1234567890 ' }), '1234567890'); });

/* ---------- 听写慢就再问一遍 ---------- */
test('听写快慢不稳：再问一遍不会更慢、不会多问、错了照实说', async () => {
  const nap = ms => new Promise(r => setTimeout(r, ms)), one = async (plan, { more = true, ms = 60 } = {}) => { let n = 0, asked = 0; const t0 = performance.now(), r = await sooner(async () => { const [d, v] = plan[n++]; await nap(d); if (v instanceof Error) throw v; return v; }, async () => { asked++; return more; }, ms).catch(e => e.message); return { r, n, asked, t: performance.now() - t0 }; }, E = new Error('坏了'), F = new Error('又坏了');
  for (const [plan, o, r, n, max] of [[[[20, '快']], {}, '快', 1, 55], [[[400, '慢'], [20, '快']], {}, '快', 2, 200], [[[120, '慢'], [400, '更慢']], {}, '慢', 2, 200], [[[150, '慢']], { more: false }, '慢', 1, 250], [[[20, E]], {}, '坏了', 1, 55], [[[100, E], [80, '好']], {}, '好', 2, 220], [[[150, '好'], [20, E]], {}, '好', 2, 230], [[[100, E], [80, F]], {}, '坏了', 2, 220]]) { const x = await one(plan, o); assert.deepEqual([x.r, x.n], [r, n], JSON.stringify(plan)); assert.ok(x.t < max, `${JSON.stringify(plan)} 用了 ${x.t}`); if (n === 1 && !o.more && !('more' in o)) assert.equal(x.asked, 0, '没到时候不占额度'); }
});
