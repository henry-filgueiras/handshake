// Headless inspection helper: load the app, optionally run a scripted
// interaction, save screenshots. Usage: node tools/shot.mjs <outDir> [url]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const outDir = process.argv[2] ?? 'shots';
const url = process.argv[3] ?? 'http://localhost:5173/?seed=7';
const scenario = process.argv[4] ?? 'play';
const width = Number(process.env.W ?? 1440);
const height = Number(process.env.H ?? 900);
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(url);
await page.waitForTimeout(800);
await page.screenshot({ path: `${outDir}/00-intro.png` });

const reedPoint = (reed, along) => page.evaluate(([r, a]) => {
  const L = window.__handshake.renderer.layout;
  const start = (-235 * Math.PI) / 180, span = (290 * Math.PI) / 180;
  const t = r / (L.reedCount - 1);
  const angle = start + t * span;
  const outer = L.radius * (1 - 0.44 * Math.pow(t, 0.85));
  const rad = L.innerRadius + (outer - L.innerRadius) * a;
  return { x: L.cx + Math.cos(angle) * rad, y: L.cy + Math.sin(angle) * rad };
}, [reed, along]);

const tap = async (reed, along = 0.5, hold = 90) => {
  const p = await reedPoint(reed, along);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.waitForTimeout(hold);
  await page.mouse.up();
};

await page.mouse.click(width / 2, height - 60);
await page.waitForTimeout(3200);
await page.screenshot({ path: `${outDir}/01-awake.png` });

if (scenario !== 'none') {
  for (let turn = 0; turn < Number(process.env.TURNS ?? 5); turn++) {
    for (const reed of [8, 10, 12]) { await tap(reed, 0.45); await page.waitForTimeout(210); }
    if (turn === 0) await page.screenshot({ path: `${outDir}/02-first-phrase.png` });
    await page.waitForTimeout(1500);
    if (turn === 0) await page.screenshot({ path: `${outDir}/03-first-reply.png` });
    await page.waitForTimeout(1900);
  }
  await page.screenshot({ path: `${outDir}/04-after-turns.png` });
}
if (scenario === 'observatory') {
  await page.keyboard.press('o');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${outDir}/05-observatory.png` });
  if (process.env.EVAL) console.log(JSON.stringify(await page.evaluate(process.env.EVAL)));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/06-observatory.png` });
}
const info = await page.evaluate(() => {
  const c = window.__handshake.controller;
  return { tick: c.sim.tick, mode: c.mode, events: c.sim.log.length, inputs: c.sim.inputs.length,
    organismNotes: c.sim.log.filter((e) => e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset').length };
});
console.log(JSON.stringify(info), errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nno console errors');
await browser.close();
