// Headless tour of the observatory: plays a few turns, then exercises
// inspection, tabs, pause/seek/replay/branch, export digest verification.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const outDir = process.argv[2] ?? 'shots';
const url = process.argv[3] ?? 'http://localhost:5173/?seed=7';
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.goto(url);
await page.waitForTimeout(500);
await page.mouse.click(720, 840);
await page.waitForTimeout(1500);
const pt = (reed, along) => page.evaluate(([r, a]) => {
  const L = window.__handshake.renderer.layout; const t = r / (L.reedCount - 1);
  const ang = (-235 + t * 290) * Math.PI / 180; const outer = L.radius * (1 - 0.44 * Math.pow(t, 0.85));
  const rad = L.innerRadius + (outer - L.innerRadius) * a;
  return { x: L.cx + Math.cos(ang) * rad, y: L.cy + Math.sin(ang) * rad };
}, [reed, along]);
const tap = async (reed, hold = 80) => { const p = await pt(reed, 0.45); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.waitForTimeout(hold); await page.mouse.up(); };
const phrase = async (reeds) => { for (const r of reeds) { await tap(r); await page.waitForTimeout(220); } };
for (let i = 0; i < 6; i++) { await phrase([8, 10, 12]); await page.waitForTimeout(3300); }
await page.keyboard.press('o');
await page.waitForTimeout(500);
const shot = (name) => page.screenshot({ path: `${outDir}/${name}.png`, clip: { x: 760, y: 0, width: 680, height: 900 } });
await page.click('[data-decision]');
await page.waitForTimeout(300);
await shot('1-inspect-top');
await page.evaluate(() => { document.querySelector('.obs-body').scrollTop = 560; });
await shot('2-inspect-bottom');
for (const tab of ['motifs', 'conventions', 'policy', 'frames', 'log', 'session']) {
  await page.click(`[data-tab="${tab}"]`);
  await page.waitForTimeout(350);
  await shot(`3-${tab}`);
}
const state = () => page.evaluate(() => { const c = window.__handshake.controller; return { mode: c.mode, tick: c.sim.tick, ended: c.ended, source: !!c.source, inputs: c.sim.inputs.length }; });
const report = {};
await page.keyboard.press(' ');
report.paused = await state();
await page.evaluate(() => window.__handshake.controller.seek(900));
await page.waitForTimeout(300);
report.sought = await state();
await page.screenshot({ path: `${outDir}/4-sought.png` });
await page.click('[data-do="play"]');
await page.waitForTimeout(1500);
report.replaying = await state();
await tap(4); // touching during replay branches
await page.waitForTimeout(1200);
report.branched = await state();
report.branchedFrom = await page.evaluate(() => window.__handshake.controller.branchedFrom);
await page.click('[data-tab="session"]');
await page.click('[data-do="end"]');
await page.waitForTimeout(200);
await page.click('[data-do="verify"]');
await page.waitForTimeout(300);
report.verify = await page.evaluate(() => document.querySelector('.obs-body .obs-mono')?.textContent);
await page.click('[data-fixture*="interruption"]');
await page.waitForTimeout(800);
report.fixture = await state();
await page.evaluate(() => window.__handshake.controller.seek(9000));
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/5-fixture.png` });
console.log(JSON.stringify(report, null, 1), errors.length ? '\nERRORS\n' + errors.join('\n') : '\nno console errors');
await browser.close();
