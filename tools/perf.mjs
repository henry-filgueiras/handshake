// Frame timing of the picture on THIS machine, stated with what drew it.
//
//   node tools/perf.mjs                      the demonstration, each treatment and quality, two window sizes
//   node tools/perf.mjs --seconds 20         how long to replay each (default 12)
//   node tools/perf.mjs --json out.json      also write the numbers
//
// Two measurements per configuration, and they mean different things:
//
//   paced      the demonstration replayed in real time; intervals between animation frames.
//              In a headless browser frames are paced by a 60 Hz timer, not a display, so this
//              can show missed frames but cannot show better than 60.
//   unpaced    the busiest second of the demonstration drawn 240 times back to back, each frame
//              forced to complete on the GPU (a one-pixel read-back). Milliseconds per frame,
//              all costs included: the headroom figure.
//
// The first line printed is the GPU the browser reported. If it names SwiftShader or llvmpipe
// the numbers describe a software rasteriser and say nothing about any GPU. Nothing here
// measures a phone.
import { writeFileSync } from 'node:fs';
import { launchBrowser } from './lib/browser.mjs';
import { target } from './lib/serve.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i].replace(/^--/, ''); const n = process.argv[i + 1]; if (n === undefined || n.startsWith('--')) args[k] = 'true'; else args[k] = process.argv[++i]; }
const seconds = Number(args.seconds ?? 12);
const site = await target(args.url);
const browser = await launchBrowser();
const VIEWS = [{ name: '1440×900 @2x', width: 1440, height: 900, scale: 2 }, { name: '1728×1117 @2x', width: 1728, height: 1117, scale: 2 }, { name: '390×844 @3x (phone-sized window, this GPU)', width: 390, height: 844, scale: 3 }];
const CONFIGS = [['afterimage high', 'renderer=afterimage&quality=high'], ['afterimage medium', 'renderer=afterimage&quality=medium'], ['afterimage low', 'renderer=afterimage&quality=low'], ['classic', 'renderer=classic']];
const rows = [];
let gpu = null;
for (const view of VIEWS) {
  for (const [name, query] of CONFIGS) {
    const page = await browser.newPage({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.scale });
    await page.goto(`${site.url}?${query}`);
    await page.click('#begin');
    await page.waitForTimeout(400);
    const result = await page.evaluate(async (sec) => {
      const h = window.__handshake;
      await window.handshake.load('afterimage', 14);
      window.handshake.setClock('realtime');
      h.controller.play();
      const gaps = [];
      let last = 0;
      await new Promise((resolve) => { const end = performance.now() + sec * 1000; const tick = (t) => { if (last) gaps.push(t - last); last = t; if (t < end) requestAnimationFrame(tick); else resolve(); }; requestAnimationFrame(tick); });
      const report = window.handshake.visual();
      h.controller.pause();
      // Unpaced: the moment just after the interruption (most on screen), forced to finish each frame.
      h.controller.seek(1890);
      const gl = report.treatment === 'afterimage' ? document.getElementById('stage-gl').getContext('webgl2') : null;
      const g2 = gl ? null : document.getElementById('stage').getContext('2d');
      const px = new Uint8Array(4);
      const settle = () => (gl ? gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px) : g2.getImageData(0, 0, 1, 1));
      for (let i = 0; i < 30; i++) { h.redraw(); settle(); }
      const t0 = performance.now();
      for (let i = 0; i < 240; i++) { h.redraw(); settle(); }
      const unpaced = (performance.now() - t0) / 240;
      gaps.sort((a, b) => a - b);
      const q = (p) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))];
      return { backend: report.renderer.backend, size: `${report.renderer.width}×${report.renderer.height}`, quality: report.qualityInUse, frames: gaps.length, mean: gaps.reduce((s, x) => s + x, 0) / gaps.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), worst: gaps[gaps.length - 1], over20: gaps.filter((x) => x > 20).length, over33: gaps.filter((x) => x > 33.4).length, cpuMs: report.renderer.cpuMs, unpaced, late: report.scheduling.late, notes: report.scheduling.notes, minSlackMs: report.scheduling.minSlackMs };
    }, seconds);
    if (name.startsWith('afterimage') && !gpu) { gpu = result.backend; console.log(`drawn by: ${gpu}\nbrowser:  ${browser.browserType().name()} ${browser.version()} (headless)\n`); }
    rows.push({ view: view.name, config: name, ...result });
    const f = (x) => x.toFixed(1).padStart(5);
    console.log(`${view.name.padEnd(44)} ${name.padEnd(18)} ${result.size.padEnd(10)} paced: mean ${f(result.mean)} p95 ${f(result.p95)} p99 ${f(result.p99)} worst ${f(result.worst)} ms, ${result.over33}/${result.frames} > 33 ms | unpaced ${result.unpaced.toFixed(2)} ms/frame | script ${result.cpuMs} ms | audio ${result.late} late of ${result.notes}`);
    await page.close();
  }
}
if (args.json) writeFileSync(args.json, JSON.stringify({ gpu, browser: browser.version(), seconds, rows }, null, 2) + '\n');
await browser.close();
await site.close();
