import { open, shot } from './lib.mjs'; import assert from 'node:assert';
const job = async (name, o, f) => { const { page, errs, close } = await open(o); try { await f(page, errs); } catch (e) { errs.push('T ' + e.message); } await page.screenshot({ path: shot(name) }); console.log(name, errs.join('\n') || 'ok'); await close(); };
const cfg = p => p.evaluate(() => JSON.parse(localStorage.getItem('wuya.cfg') || '{}'));
await Promise.all([
  job('x1', {}, async p => {
    await p.click('[data-tool=eraser]'); assert.equal((await cfg(p)).tool, 'eraser'); await p.click('[data-tool=eraser]'); await p.waitForTimeout(400); await p.click('[aria-label=擦整笔]'); assert.equal((await cfg(p)).eraseWhole, true);
    await p.click('[data-tool=pen][data-n="2"]'); let c = await cfg(p); assert.equal(c.color, 'ochre'); assert.equal(c.size, 11); assert(await p.isVisible('.arc'), 'fan follows tool'); await p.waitForTimeout(400);
    await p.click('[aria-label=绿]'); c = await cfg(p); assert.equal(c.pens[2].color, 'green'); assert.equal(c.color, 'green');
    // 沿弧拖动：粗细变大、连续
    const q = await p.evaluate(() => { const s = document.querySelector('.arc'), a = s.querySelector('circle').getBoundingClientRect(), r = document.getElementById('wheel').getBoundingClientRect(); return [a.x + a.width / 2, a.y + a.height / 2, r.x, r.y]; });
    const an = Math.atan2(q[1] - q[3], q[0] - q[2]), R = Math.hypot(q[0] - q[2], q[1] - q[3]); await p.mouse.move(q[0], q[1]); await p.mouse.down(); for (let i = 1; i <= 6; i++) await p.mouse.move(q[2] + R * Math.cos(an + i * .06), q[3] + R * Math.sin(an + i * .06)); await p.mouse.up(); c = await cfg(p); console.log('size', c.size); assert(c.size > 14 && c.pens[2].size === c.size);
    await p.click('[data-tool=pen][data-n="0"]'); assert.equal((await cfg(p)).size, 3.6);
    await p.keyboard.press('e'); assert.equal((await cfg(p)).tool, 'eraser'); await p.click('.hub'); await p.waitForTimeout(400);
  }),
  job('x2', {}, async p => { // 拖到右下角，展开方向自动换
    await p.mouse.move(114, 170); await p.mouse.down(); await p.mouse.move(600, 500, { steps: 5 }); await p.mouse.move(1170, 560, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(100); assert(await p.isHidden('.arc'), 'no fan after drag'); await p.click('.hub'); await p.waitForTimeout(400);
    const c = await cfg(p); assert(c.wheel); }),
  job('x3', { w: 400, h: 820 }, async p => { await p.click('.hub'); await p.waitForTimeout(400); }),
  job('x4', {}, async p => { await p.click('#toast button'); await p.waitForTimeout(300); await p.click('.hub'); await p.waitForTimeout(300); await p.evaluate(P => window.pen(P), [[600, 400], [640, 420], [700, 430]]); assert(await p.isHidden('.arc'), 'drawing closes fan'); assert(await p.isEnabled('#bUndo')); await p.click('#bUndo'); assert(await p.isEnabled('#bRedo')); await p.click('#bRedo'); }),
]);
