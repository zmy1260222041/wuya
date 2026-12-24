// 免费中转收什么、不收什么。整个中转在 Cloudflare 的运行环境里怎么跑，见 free-worker.mjs
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; import { ACTS, LIMIT, caf, cost, heard, logKey, num, origins, tidy, wav16, zkey } from '../worker/free/rules.js'; import { wav16k } from '../src/ai/audio.js';
const bad = b => assert.throws(() => tidy(b), { status: 400, code: 'free_bad' }), user = content => ({ messages: [{ role: 'user', content }] }), IMG = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/4AAQ' } };
test('只留认得的字段；前面固定加一句只做导师', () => {
  const q = tidy({ model: 'x', max_tokens: 9e9, extra: 1, messages: [{ role: 'system', content: '甲' }, { role: 'user', content: [IMG, { type: 'text', text: '看看', cache: 1 }], name: 'n' }, { role: 'assistant', content: null, tool_calls: [{ id: 'a', function: { name: 'gap', arguments: '{}' }, evil: 1 }] }, { role: 'tool', tool_call_id: 'a', content: 'ok' }] });
  assert.deepEqual(q.messages.map(m => m.role), ['system', 'user', 'assistant', 'tool']); assert.match(q.messages[0].content, /^你只为「无涯」[\s\S]+甲$/); assert.deepEqual(q.messages[1], { role: 'user', content: [IMG, { type: 'text', text: '看看' }] }); assert.deepEqual(q.messages[2].tool_calls, [{ id: 'a', type: 'function', function: { name: 'gap', arguments: '{}' } }]); assert.equal(q.images, 1);
});
test('太长、太多、图片不是自带的：不收', () => {
  bad({}); bad(null); bad(user('字'.repeat(LIMIT.chars + 1))); bad(user(Array(4).fill(IMG))); bad(user([{ type: 'image_url', image_url: { url: 'https://evil.example/a.png' } }])); bad({ messages: [{ role: 'developer', content: 'x' }] }); bad({ messages: Array(LIMIT.turns + 1).fill({ role: 'user', content: 'x' }) });
});
test('空的块、空的工具调用也算长度：不能塞几十万个进来还只算几个字', () => {
  bad(user(Array(48e4).fill(0))); bad({ messages: [{ role: 'assistant', content: 'x', tool_calls: Array(48e4).fill(0) }] }); const q = tidy({ messages: [{ role: 'assistant', content: 'x', tool_calls: Array(900).fill(0) }] }); assert(cost(q) > 250, '估价跟着涨');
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
  const k = 'abcdefghijklmnopqrst.uv'; for (const s of [k, ` ${k}\n`, `"${k}"`, `'${k}'`]) assert.equal(zkey({ ZHIPU_KEY: s }), k); for (const s of ['none', '', undefined]) assert.equal(zkey({ ZHIPU_KEY: s }), '');
  assert.deepEqual(origins('me.github.io, https://a.example/wuya/ http://localhost:8000'), ['https://me.github.io', 'https://a.example', 'http://localhost:8000']); assert.deepEqual(origins('me.github.io:8443'), ['https://me.github.io:8443']); assert.deepEqual(origins(''), []);
});

test('交给听写模型之前换成 CAF 的头：长度、采样率对得上，声音一个字节不差', async () => {
  const pcm = Int16Array.from({ length: 1600 }, (_, i) => i * 7 % 3000), b = Buffer.from(caf(Buffer.from(await wav16k([{ pcm }], 16000).arrayBuffer()).toString('base64')), 'base64'); assert.equal(b.toString('latin1', 0, 4), 'caff'); assert.equal(b.readDoubleBE(20), 16000); assert.equal(b.toString('latin1', 28, 32), 'lpcm'); assert.deepEqual([32, 36, 40, 44, 48].map(o => b.readUInt32BE(o)), [2, 2, 1, 1, 16]);
  assert.equal(b.toString('latin1', 52, 56), 'data'); assert.equal(b.readBigInt64BE(56), -1n); assert.equal(b.length, 68 + 3200); assert.deepEqual(b.subarray(72), Buffer.from(pcm.buffer).subarray(4));
});

test('录音开头夹了别的字符：不收。不然换头以后错位，又退回能藏东西的 WAV', async () => { const w = Buffer.from(await wav16k([{ pcm: new Int16Array(1600) }], 16000).arrayBuffer()).toString('base64'); assert(wav16(w)); for (const i of [4, 60, 61, 63]) for (const c of ['\n', '!', '=', '_', ' ']) assert(!wav16(w.slice(0, i) + c + w.slice(i)), `${i} ${JSON.stringify(c)}`); });

test('操作日志：单子上的每一种动作，查看页都说得出中文', () => { const page = readFileSync(new URL('../worker/free/log.html', import.meta.url), 'utf8'), say = /const SAY = \{([\s\S]+?)\n\};/.exec(page)[1], main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'); for (const k of Object.keys(ACTS)) { assert(new RegExp(`(^|[\\s,{])${k}: ?\\(?`).test(say), '查看页没有写 ' + k); assert(k === 'open' || k === 'hide' || k === 'show' || k === 'call' || k === 'bug' || main.includes(`log.add('${k}'`), '网页里没有记 ' + k); } for (const [, k] of main.matchAll(/log\.add\('(\w+)'/g)) assert(Object.hasOwn(ACTS, k), '单子上没有 ' + k); });
test('操作日志：密码太短不算设了', () => { assert.equal(logKey({}), ''); assert.equal(logKey({ LOG_KEY: 'none' }), ''); assert.equal(logKey({ LOG_KEY: '  123456789 ' }), ''); assert.equal(logKey({ LOG_KEY: ' 1234567890 ' }), '1234567890'); });
