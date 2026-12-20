// Representative pictures of a recording at chosen logical times.
//
//   node tools/afterimage.mjs --out shots                        every mark of the Afterimage demonstration
//   node tools/afterimage.mjs --out shots --at 17.9,18.6,19.2    chosen seconds instead
//   … --demo interruption-and-repair    another bundled recording (any name handshake.load accepts)
//   … --renderer classic | --visual experimental | --motion reduced | --quality low     the treatment under test
//   … --width 390 --height 844 --scale 3                          a phone-sized viewport
//   … --url http://localhost:5173/                                a running dev server instead of dist/
//   … --zoom 0.6                                                  also save the middle (±0.6 radii) of each picture
//   … --gpu                                                       insist on the machine's GPU through Metal (macOS). Usually unnecessary:
//                                                                 report.json names what drew the pictures either way.
//
// Each picture is reached the way a viewer would reach it: seek to one second
// before, then advance tick by tick drawing every step, so the feedback trail
// holds what it would hold. Beside the pictures, report.json records what the
// scene contained at each (handshake.visual()): the picture's own account of
// what it is showing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { launchBrowser } from './lib/browser.mjs';
import { target } from './lib/serve.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i].replace(/^--/, '');
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith('--')) args[key] = 'true';
  else args[key] = process.argv[++i];
}
const out = args.out ?? 'shots';
const demo = args.demo ?? 'afterimage';
const site = await target(args.url);
mkdirSync(out, { recursive: true });

// Afterimage is asked for by name, so that it is drawn even where WebGL is software (where it is not the default).
const q = new URLSearchParams({ quality: args.quality ?? 'high', renderer: 'afterimage' });
for (const key of ['renderer', 'visual', 'motion']) if (args[key]) q.set(key, args[key]);

const browser = args.gpu
  ? await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--headless=new'] })
  : await launchBrowser();
const page = await browser.newPage({ viewport: { width: Number(args.width ?? 1440), height: Number(args.height ?? 900) }, deviceScaleFactor: Number(args.scale ?? 2) });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${site.url}?${q}`);
await page.waitForFunction(() => window.handshake && window.__handshake);
await page.evaluate((name) => window.handshake.load(name, 0), demo);

const marks = await page.evaluate(() => window.handshake.marks());
const moments = args.at
  ? args.at.split(',').map((s, i) => ({ seconds: Number(s), name: `t${String(i + 1).padStart(2, '0')}-${s.replace('.', '_')}s`, note: null }))
  : marks.map((m, i) => ({ seconds: m.atSeconds ?? m.seconds ?? m.tick / 100, name: `${String(i + 1).padStart(2, '0')}-${m.id}`, note: m.note ?? null }));
const warm = Number(args.warm ?? 1);
const report = { url: `${site.url}?${q}`, demo, moments: [] };
for (const moment of moments) {
  const visual = await page.evaluate(([seconds, warmSeconds]) => {
    const h = window.__handshake;
    const tick = Math.round(seconds * 100);
    h.controller.seek(Math.max(0, tick - Math.round(warmSeconds * 100)));
    h.redraw();
    while (h.controller.sim.tick < tick) {
      h.controller.advanceManual(Math.min(2, tick - h.controller.sim.tick));
      h.redraw();
    }
    h.redraw();
    return window.handshake.visual();
  }, [moment.seconds, warm]);
  await page.screenshot({ path: `${out}/${moment.name}.png` });
  if (args.zoom) {
    // A second picture of the middle: ±zoom radii around the centre.
    const box = await page.evaluate((z) => { const L = window.__handshake.renderer.layout; const r = L.radius * z; return { x: Math.max(0, L.cx - r), y: Math.max(0, L.cy - r), width: 2 * r, height: 2 * r }; }, Number(args.zoom));
    await page.screenshot({ path: `${out}/${moment.name}-zoom.png`, clip: box });
  }
  report.moments.push({ ...moment, file: `${moment.name}.png`, treatment: visual.treatment, backend: visual.renderer?.backend, quality: visual.qualityInUse, policy: visual.policy, census: visual.census, tally: visual.tally });
  console.log(`${moment.name}.png  ${moment.seconds.toFixed(2)} s  ${moment.note ?? ''}`);
}
report.errors = errors;
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
if (errors.length) console.log('ERRORS\n' + errors.join('\n'));
await browser.close();
await site.close();
process.exit(errors.length ? 1 : 0);
