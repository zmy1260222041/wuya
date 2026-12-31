import { INKS } from './render.js';
import { layout, makeText } from './text.js';
import { uid } from './board.js';
import { objView } from './camera.js';

const LH = 1.42, SIZE = 24, LEAST = 16, NARROW = 140, KEY = 'wuya.typing';      // LEAST：再小，iPad 一点输入框就把整页放大。KEY：还没打完的字在这台设备上留一份，刷新、被系统关掉也找得回来
/** 直接在画布上打字：字打在哪、多大、什么颜色、在哪换行，打完就是什么样。点别处、收起键盘、切走，都算打完，字不会丢 */
export class Typing {
  /** el: 输入框。h: { doc 画板, cam, rnd, color(), moved(), kb() 键盘盖住多高, top() low() 上下被顶栏和缩放尺占了多少, board() 画板编号, seen() 框动过了, done(物体或 null, 是不是新的, 他是不是说了“打完了”) } */
  constructor(el, h) {
    Object.assign(this, { el, h, on: null });
    el.oninput = () => { this.grow(); this.lift(); this.draft(); };
    el.onblur = () => this.done();
    el.onkeydown = e => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Escape' || e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.done(true); } };
    document.addEventListener('selectionchange', () => { if (this.on && document.activeElement === el) this.lift(); });
  }
  /** 在圈出来的空白里打：从左上角开始，写满就换行 */
  into(area) {
    const { cam } = this.h, W = 2 * area.hw * cam.z, H = 2 * area.hh * cam.z, IN = .14, fs = Math.max(LEAST, Math.min(SIZE, H * (1 - 2 * IN) / LH)), w = Math.max(NARROW, Math.min(W * (1 - 2 * IN), cam.w - 24));      // IN：圈多半是圆的，从角上让进来一点，字才在圈里
    const x = Math.max(12, Math.min(cam.w - w - 12, cam.sx(area.x, area.xl) - W * (.5 - IN))), y = Math.max(12, Math.min(cam.h - fs * LH - 12, cam.sy(area.y, area.yl) - H * (.5 - IN)));
    this.start({ id: uid(), at: cam.world(x, y), s: 1 / cam.z, fs, w, r: 0, c: this.h.color() }, '');
  }
  /** 改已有的一段字 */
  edit(o) { this.start({ id: o.id, at: { x: o.x, xl: o.xl, y: o.y, yl: o.yl }, s: o.s, fs: o.fs, w: o.w, r: o.r, c: o.c, old: true }, o.text); this.h.rnd.hidden = new Set([o.id]); this.h.rnd.bump(); }
  start(on, text) {
    this.done(); this.on = { ...on, up: 0 }; const e = this.el; e.value = text; e.style.color = (INKS[on.c] || INKS.ink)[this.h.rnd.dark ? 1 : 0]; e.hidden = false; this.place(); e.focus({ preventScroll: true }); e.setSelectionRange(text.length, text.length); this.lift();
  }
  /** 画面动了，框跟着走 */
  place() {
    const t = this.on; if (!t) return; const v = objView({ ...t.at, s: t.s, r: t.r }, this.h.cam), px = Math.max(LEAST, t.fs * v.k), e = this.el;
    Object.assign(e.style, { fontSize: px + 'px', width: t.w * px / t.fs + 2 + 'px', transform: `translate(${v.tx}px,${v.ty}px) rotate(${t.r}rad)` }); this.grow();
  }
  grow() { const e = this.el; e.style.height = '0'; e.style.height = e.scrollHeight + 'px'; }
  /** 光标那一行的底边，离框顶多远 */
  caret() { const e = this.el, v = e.value, c = e.selectionDirection === 'backward' ? e.selectionStart : e.selectionEnd, m = e.cloneNode(); m.value = v.slice(0, c) + /^[!-~]*/.exec(v.slice(c))[0]; m.style.height = '0'; m.style.visibility = 'hidden'; e.after(m); const h = m.scrollHeight; m.remove(); return h; }
  /** 光标那一行要看得见：被键盘、缩放尺或顶栏盖住了，画面就让一点，打完再回来 */
  lift() {
    const t = this.on; if (!t) return; const { cam, kb, top, low, moved, seen } = this.h, px = parseFloat(this.el.style.fontSize), y = objView({ ...t.at, s: t.s, r: t.r }, cam).ty + this.caret() * Math.cos(t.r), hi = innerHeight - (kb() || low()) - 14, lo = top() + 8 + px * LH, d = y > hi ? y - hi : y < lo ? y - lo : 0;
    if (Math.abs(d) >= 1) { cam.pan(0, -d); t.up += d; moved(); } seen();
  }
  /** 每一行断在第几个字 */
  breaks(text) {
    const m = document.createElement('div'), n = document.createTextNode(text), g = document.createRange(), br = []; m.id = 'typing'; m.style.cssText = this.el.style.cssText + ';height:auto;transform:none;visibility:hidden'; m.append(n); this.el.after(m); let y = null;
    for (let i = 0; i < text.length; i++) { if (text[i] === '\n') { y = null; continue; } g.setStart(n, i); g.setEnd(n, i + 1); const r = [...g.getClientRects()].pop(); if (!r) continue; if (y !== null && r.top > y + r.height / 2) br.push(i); y = r.top; }
    m.remove(); return br;
  }
  /** told：他自己说打完了（Esc、⌘回车），就选中它，好接着挪；点别处算顺手打完，不选。leaving：页面要走了，来不及等存好，草稿先留着 */
  done(told = false, leaving = false) {
    const t = this.on; if (!t) return; if (leaving) this.draft(); this.on = null; const { doc, cam, rnd } = this.h, text = this.el.value.replace(/\s+$/, ''), o = t.old && doc.map.get(t.id), br = this.breaks(text); this.el.hidden = true; this.el.value = ''; if (!leaving) this.safe();
    if (t.old) { rnd.hidden = null; rnd.bump(); } if (t.up) { cam.pan(0, t.up); this.h.moved(); } this.h.done(this.put(t, o, text, br), !t.old, told);
  }
  /** 写到画板上。改空了就是删掉，没改就什么都不做 */
  put(t, o, text, br) {
    const { doc } = this.h, how = { how: 'type' }; if (!t.old) { if (!text.trim()) return null; const n = { ...makeText(t.at, t.s, text, { fs: t.fs, w: t.w, c: t.c, z: doc.topZ(), br }), id: t.id }; doc.do({ add: [n] }, how); return n; }
    if (!o || text === o.text) return null; if (!text.trim()) { doc.do({ del: [o] }); return null; } doc.do({ upd: [{ id: o.id, a: { text: o.text, br: o.br, bb: o.bb }, b: { text, br, bb: layout({ ...o, text, br, _k: null }).bb } }] }, how); return o;
  }
  /* ---------- 草稿 ---------- */
  draft() { try { const { up, ...t } = this.on; localStorage.setItem(KEY, JSON.stringify({ ...t, board: this.h.board(), text: this.el.value })); } catch { /* 存不了就算了，打完照样在 */ } }
  safe() { try { localStorage.removeItem(KEY); } catch { /* 同上 */ } }
  /** 打开画板时：上回没打完的字补上去。已经存好了的不会多出一份 */
  rescue() {
    let t = null; try { t = JSON.parse(localStorage.getItem(KEY)); } catch { /* 没有 */ } if (!t || t.board !== this.h.board()) return; this.safe(); const text = String(t.text || '').replace(/\s+$/, ''), o = this.h.doc.map.get(t.id); if (!text.trim() || t.old && !o) return;
    this.put(o ? { ...t, old: true } : t, o, text, undefined);
  }
}
