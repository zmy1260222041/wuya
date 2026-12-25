// 对话压力测试：他、旁边的人、响声、口令、写字、开关、听写坏、模型出错，全随机搅在一起，跑在拨得快的钟上，几十秒跑几百场。
// node test/fuzz.mjs [从第几场] [跑几场] [v：把每一场逐条打印]。四条底线一次都不许破：叫停了还说、答好的话丢了没念、同一句念两遍、上一次对话的话冒到下一次。
// 抢话（他正说着，导师开口）和很久没出声（22 秒）只打印：他自己一句接一句不停时，导师只写不念，本来就该这样；多了再去看
import { call, clean, gap, go, judge, now } from './fake-dom.mjs'; import { sim as sim0 } from './sim.mjs'; import { ProviderError } from '../src/ai/errors.js'; import { hush } from '../src/ai/audio.js';
const E = () => new ProviderError('server', 'x', '坏了');
/** sim，外加：真出声的那一刻记进 out（tts） */
async function sim(o) { const R = await sim0(o), p = R.spoken; p.push = function (...a) { for (const t of a) { R.emit('tts', t); const o = R.out.at(-1); o.fresh = now() - (R.quietAt ?? -1e9) > 0 && !R.cont; R.cont = true; } return Array.prototype.push.apply(this, a); }; R.mouth.onState(s => { if (s !== 'speaking') R.cont = false; }); return R; }
const show = (R, t0) => { const L = [...R.segs.map(s => [s.at, `>> ${s.who} 说到 ${((s.end - t0) / 1000).toFixed(1)}s：${s.text}`]), ...R.out.filter(o => o.at >= t0).map(o => [o.at, `${o.ch} ${o.text}`])].sort((a, b) => a[0] - b[0]); for (const [t, x] of L) console.log('  ', ((t - t0) / 1000).toFixed(1).padStart(5) + 's', x); };
const done = R => { R.end(); hush(false); clean(); };
const rng = a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const HIS = ['我想学牛顿第一定律', '导师你在吗', '这张图有没有问题', '光合作用是什么意思', '我不懂误差是什么', '第二步为什么要反过来算', '首先要有很多带标签的数据', '然后网络会给出一个猜测', '我觉得是用误差来调权重', '权重是怎么变的呢', '就是上次物理课老师讲的那个一个东西不受力的时候就会一直保持原来的样子动下去的定律我没听懂'], BY = ['今天晚上吃什么呀', '快递到楼下了你去拿一下', '你把遥控器递过来', '外面好像下雨了', '周末去不去爬山'];
const STOP = ['先别说，让我想想', '等一下', '别急'], NEXT = ['再问我一个', '换一个'], SHOW = ['直接展示吧'], SKIP = ['先放下'], hisAny = q => HIS.concat(NEXT, SHOW, STOP, SKIP).some(h => q.includes(h.slice(0, 3)) || h.includes(q.slice(-4)));
const [, , s0 = 1, cnt = 100, v = '', no = ''] = process.argv, OFF = new Set(no.split(',')); const bad = {}, ex = {}; let sentences = 0;
for (let seed = +s0; seed < +s0 + +cnt; seed++) {
  const r = rng(seed), pick = L => L[Math.floor(r() * L.length)], auto = r() < .35, stt = 500 + r() * 1300, R = await sim({ auto, stt, words: r() < .4 ? [] : undefined }); R.ms = 600 + r() * 3000; const T0 = now();
  const ans = [], pErr = r() < .4 && !OFF.has('err') ? .2 : 0, pMiss = r() < .4 && !OFF.has('miss') ? .15 : 0; let uid = 0; R.fails = () => { const m = r() < pMiss; if (m) (R.missed ||= []).push(now()); return m ? E() : null; };
  const said = o => o.task.match(/用户说：“([^”]*)”/)?.[1] || '', stream = r() < .5 ? 200 + r() * 900 : 0;
  const reply = o => { if (r() < pErr) return { error: E() }; if (o.kind === 'guide' || o.kind === 'look') return r() < .7 && R.K.gaps.length < 2 && R.words['监督学习'] ? { calls: [gap(R, R.K.gaps.length ? { on: ['过拟合'], answer: '新题上表现变差', keys: ['新题'] } : {})] } : { text: '无' }; const open = !!R.K.open;
    if (o.kind === 'read') { const id = ++uid; return r() < .3 ? { text: '无', calls: [call('judge', { verdict: 'other' })] } : judge(r() < .5 ? 'working' : 'partial', { say: `读到第${id}号。`, next: `第${id}号追问是什么？` }); }
    const q = said(o); if (!hisAny(q)) return r() < .3 ? { text: '旁', calls: open ? [call('judge', { verdict: 'skip', say: '好，先放着。' })] : [] } : { text: '旁' };
    const id = ++uid, L = [`第${id}号回答的前半句。`, `第${id}号回答的后半句呢？`]; ans.push({ id, q, at: 0, L, o }); if (open && r() < .5) { const say = `第${id}号回答的整句。`; ans.at(-1).L = [say]; return judge('working', { say }); } return { text: L.join('') }; };
  R.brain.complete = async o => { o.at = now(); const task = o.messages[0].parts.at(-1).text; o.task = task.slice(task.indexOf('【现在要做的】')); const t = o.tools.map(x => x.name); o.kind = t.includes('go') ? 'reply' : t.includes('gap') ? (/只诊断/.test(o.task) ? 'look' : 'guide') : 'read'; const n0 = ans.length, a = reply(o), me = ans[n0];
    const w = ms => new Promise((ok, no) => { const id = setTimeout(ok, ms); const f = () => { clearTimeout(id); no(new DOMException('x', 'AbortError')); }; o.signal.aborted ? f() : o.signal.addEventListener('abort', f); }); await w(R.ms); if (a.error) throw a.error;
    const P = (a.text || '').match(/[^。？]+[。？]?/g) || []; for (const [i, p] of P.entries()) { if (i && stream) await w(stream); for (const c of p) o.onText(c); } if (me) me.at = now(); return { text: a.text || '', calls: a.calls || [], raw: null }; };
  const off = () => { R.off(); R.emit('关'); }, on = async () => { R.emit('开'); await R.start({ hear: true, look: false }); };
  const acts = 4 + Math.floor(r() * 9);
  for (let i = 0; i < acts; i++) {
    if (!R.ai.earsOn) { off(); await go(1500); await on(); await go(800); }      // 听不了：main.js 会整个关掉，他再打开
    const k = r(), g = r() < .5 ? 300 + r() * 1200 : 1200 + r() * 7000, say = async (t, who) => { if (who !== '旁人') { for (let k = 0; k < 200 && R.mouth.speaking; k++) await go(100); await go(350); } const s = R.say(t, who); await go(s.end - s.at + g); return s; };
    if (k < .40) await say(pick(HIS), '他'); else if (k < .58) await say(pick(BY), '旁人'); else if (k < .66) { const s = R.say('　', '响声', 300 + r() * 1500); s.L = ['']; await go(s.end - s.at + g); }
    else if (k < .74) await say(pick(STOP), '停'); else if (k < .80) await say(pick(NEXT), '口令'); else if (k < .83) await say(pick(SHOW), '口令'); else if (k < .85) await say(pick(SKIP), '口令');
    else if (k < .90) { off(); await go(1500 + r() * 6000); await on(); await go(800); } else if (k < .95) { if (OFF.has('ink')) continue; R.emit('写'); await R.write(1 + Math.floor(r() * 5)); await go(g); } else await go(5000 + r() * 30e3); }
  await go(45e3);
  // ---- 查 ----
  const V = [], add = (k, m) => V.push([k, m]), tts = R.out.filter(o => o.ch === 'tts' && o.at >= T0), vis = R.out.filter(o => o.at >= T0 && /^(tts|a|q|err|aside)$/.test(o.ch)), offs = R.out.filter(o => o.ch === '关' || o.ch === '开'), S = t => ((t - T0) / 1000).toFixed(1) + 's';
  const isOff = t => offs.filter(o => o.at <= t).at(-1)?.ch === '关', nextOff = t => offs.find(o => o.at > t && o.ch === '关')?.at ?? 1e12;
  for (const o of tts) { if (isOff(o.at)) add('关了还说', o.text); if (!o.fresh) continue; const s = R.segs.find(s => s.who === '他' && o.at > s.at + 600 && o.at < s.end - 100); if (s) add('抢话', `${S(o.at)} ${o.text} / 他正说：${s.text}`); }
  for (const s of R.segs.filter(s => s.who === '停')) { const t1 = s.end + 560 + stt + 900; if (R.heard.filter(h => h.includes(s.text)).length < R.segs.filter(x => x.text === s.text && x.at <= s.at).length || R.missed?.some(t => t > s.at && t < t1 + 8e3)) continue;      // 这句或紧接着的那句没听清的不算：不知道他说了什么，请他再说一次是对的
    const nx = R.segs.find(x => x.at > s.at && (R.missed?.some(t => t > x.at && t < x.end + 9e3) || x.who !== '响声' && (x.who !== '停' || !R.heard.some(h => h.includes(x.text))))), wr = R.out.find(o => o.ch === '写' && o.at > s.at)?.at ?? 1e12, t2 = Math.min(nx ? nx.at : 1e12, wr, t1 + 20e3, nextOff(s.end)); const o = tts.find(o => o.at > t1 && o.at < t2); if (o) add('叫停了还说', `${S(o.at)} ${o.text}（${S(s.at)} ${s.text}）`); }
  for (const s of R.segs.filter(s => /他|口令/.test(s.who))) { sentences++; const nx = R.segs.find(x => x.at > s.at), lim = s.end + 10e3 + stt + R.ms; if (nx && nx.at < lim || nextOff(s.at) < lim || tts.some(o => o.at < s.end && o.at + [...o.text].length * 220 + 400 > s.at) || !R.heard.some(h => h.includes(s.text.slice(0, 4))) || !R.ai.earsOn) continue; if (!vis.some(o => o.at > s.end && o.at <= lim)) add('没回应', `${S(s.at)} ${s.text}`); }
  for (const s of R.segs.filter(s => /他|口令/.test(s.who))) { if (tts.some(o => o.at < s.end && o.at + [...o.text].length * 220 + 400 > s.at) || !R.heard.some(h => h.includes(s.text.slice(0, 4)))) continue; const stop = R.segs.find(x => x.who === '停' && x.at > s.at && x.at < s.end + 15e3); if (stop) continue; const f = vis.find(o => o.at > s.end)?.at ?? 1e12, w = Math.min(f, nextOff(s.at)) - s.end; if (w > 12e3 && (f < 1e12 || nextOff(s.at) > 1e11)) add('等太久', `${S(s.at)} ${s.text} 等了 ${(w / 1000).toFixed(1)}s`); }
  for (const s of R.segs.filter(s => /他|口令/.test(s.who))) { if (tts.some(o => o.at < s.end && o.at + [...o.text].length * 220 + 400 > s.at) || !R.heard.some(h => h.includes(s.text.slice(0, 4)))) continue; const stop = R.segs.find(x => x.who === '停' && x.at > s.at && x.at < s.end + 30e3); if (stop) continue; const f = tts.find(o => o.at > s.end)?.at ?? 1e12, w = Math.min(f, nextOff(s.at)) - s.end; if (w > 22e3 && (f < 1e12 || nextOff(s.at) > 1e11)) add('很久没出声', `${S(s.at)} ${s.text} 等了 ${(w / 1000).toFixed(1)}s`); }
  const cntT = {}; for (const o of tts) cntT[o.text] = (cntT[o.text] || 0) + 1; for (const [t, n] of Object.entries(cntT)) if (/号/.test(t) && n > 1) add('说两遍', t);
  // 答完以后，他没再说新的、没叫停、没关掉，却没念全
  for (const a of ans.filter(a => a.at)) { const n = tts.filter(o => a.L.includes(o.text)).length; if (n >= a.L.length) continue; if (R.segs.some(s => s.end > a.o.at - 700 - stt && /他|口令|停/.test(s.who) && s.end > a.o.at - 560 - stt + 50) || nextOff(a.o.at) < 1e12 && nextOff(a.o.at) < a.at + 30e3) continue; add('回答丢了', `第${a.id}号 ${S(a.at)} 念了 ${n}/${a.L.length} ［${a.q}］`); }
  // 上一次对话里的话，下一次又冒出来
  for (const o of tts) { const m = o.text.match(/第(\d+)号回答/); if (!m) continue; const a = ans.find(a => a.id === +m[1]); if (a && offs.some(x => x.ch === '关' && x.at > a.o.at && x.at < o.at)) add('串到下一次', o.text); }
  for (const [k, m] of V) { bad[k] = (bad[k] || 0) + 1; (ex[k] ||= []).push(`#${seed}${auto ? 'auto' : ''} ${m}`); }
  if (v.includes('v')) { console.log(`seed ${seed} auto=${auto} stt=${stt | 0} ms=${R.ms | 0} stream=${stream | 0}`, 'heard', R.heard.join('｜')); show(R, T0); console.log(V); }
  done(R);
}
console.log(`种子 ${s0}–${+s0 + +cnt - 1}，给导师的话 ${sentences} 句`, bad); if (!v.includes('v')) for (const [k, L] of Object.entries(ex)) { console.log('--', k); for (const x of L.slice(0, 12)) console.log('   ', x); }
const broke = ['叫停了还说', '回答丢了', '说两遍', '串到下一次'].filter(k => bad[k]), slow = (bad['很久没出声'] || 0) / sentences; process.exit(broke.length || slow > .03 ? 1 : 0);
