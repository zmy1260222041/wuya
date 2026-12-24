import fs from 'node:fs';
/** 汉字 → 笔画折线（屏幕坐标），带一点手抖。HANZI_DIR 指向 hanzi-writer-data 时写真字，否则每个字用几笔折线代替 */
const DIR = process.env.HANZI_DIR || '', FAKE = { medians: [[[150, 700], [500, 720], [860, 700]], [[500, 850], [490, 500], [500, 40]], [[480, 480], [300, 250], [120, 120]], [[520, 480], [700, 260], [900, 110]]] };
export function write(text, x, y, sz = 40, seed = 1) {
  let r = seed; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647 - .5, out = []; let cx = x;
  for (const ch of text) {
    const f = `${DIR}/${ch}.json`, data = DIR && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : FAKE;
    const k = sz / 1024, oy = rnd() * 4;
    for (const m of data.medians) { const P = []; for (let i = 0; i < m.length - 1; i++) for (let j = 0; j < 4; j++) { const t = j / 4; P.push([cx + (m[i][0] + (m[i + 1][0] - m[i][0]) * t) * k + rnd() * .7, y + oy + (900 - (m[i][1] + (m[i + 1][1] - m[i][1]) * t)) * k + rnd() * .7]); } const l = m[m.length - 1]; P.push([cx + l[0] * k, y + oy + (900 - l[1]) * k]); out.push(P); }
    cx += sz * 1.05 + rnd() * 3;
  }
  return out;
}
export const line = (a, b, n = 14, bow = .06) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, q = Math.sin(t * Math.PI) * bow; return [a[0] + (b[0] - a[0]) * t - (b[1] - a[1]) * q, a[1] + (b[1] - a[1]) * t + (b[0] - a[0]) * q]; });
export const ring = (x, y, rx, ry) => Array.from({ length: 41 }, (_, i) => { const t = -2 + 6.5 * i / 40; return [x + rx * Math.cos(t), y + ry * Math.sin(t)]; });
