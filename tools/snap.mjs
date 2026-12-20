// Snap to a state, perturb it, and save what an evaluator needs to look at:
//   <out>/screen.png        the instrument with the evaluation overlay
//   <out>/spectrogram.png   the rendered audio of the window (with --hear)
//   <out>/report.json       state, report, audio numbers, statistics
//
// Usage (after `npm run build`; or add --url http://localhost:5173/ to use a running dev server):
//   node tools/snap.mjs --out /tmp/snap --seed 3 --play "8 10 12" --listen 6 --hear 8
//   node tools/snap.mjs --out /tmp/snap --fixture interruption-and-repair --t 120
//   node tools/snap.mjs --out /tmp/snap --condition echo --script script.json
//
// --script is a JSON array of steps run in order after start, each one of:
//   {"perturb":[8,10,12],"listen":6}  {"advance":10}  {"bookmark":"a"}  {"goto":"a"}
//   {"probe":{"up":[8,10,12],"down":[12,10,8]}}  {"shot":"name"}  {"hear":8}
// Each step's result is appended to report.json; {"shot"} saves <out>/<name>.png.
import { launchBrowser } from './lib/browser.mjs';
import { target } from './lib/serve.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const out = args.out ?? 'snap';
const site = await target(args.url);
const base = site.url;
mkdirSync(out, { recursive: true });

const q = new URLSearchParams({ eval: '1' });
for (const key of ['seed', 'condition', 'mapping', 'fixture', 't', 'listen', 'hear']) if (args[key] !== undefined) q.set(key, args[key]);
if (args.play) q.set('play', args.play.trim().split(/[\s,]+/).join(','));

const browser = await launchBrowser();
const page = await browser.newPage({
  viewport: { width: Number(args.width ?? 1440), height: Number(args.height ?? 900) },
  deviceScaleFactor: Number(args.scale ?? 1),
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${base}?${q}`);
await page.waitForFunction(() => window.handshakeReady === true, null, { timeout: 60000 });

const savePng = (dataUrl, path) => writeFileSync(path, Buffer.from(dataUrl.split(',')[1], 'base64'));
const report = { url: `${base}?${q}`, boot: await page.evaluate(() => window.handshakeBoot), steps: [] };

if (args.script) {
  for (const step of JSON.parse(readFileSync(args.script, 'utf8'))) {
    if (step.shot) {
      await page.screenshot({ path: `${out}/${step.shot}.png` });
      report.steps.push({ step, saved: `${out}/${step.shot}.png` });
      continue;
    }
    const result = await page.evaluate(async (s) => {
      const h = window.handshake;
      if (s.perturb) return h.perturb(s.perturb, s);
      if (s.advance !== undefined) return h.advance(s.advance);
      if (s.bookmark) return h.bookmark(s.bookmark);
      if (s.goto) return h.goto(s.goto);
      if (s.probe) return h.probe(s.probe, s);
      if (s.hear) return h.hear({ last: s.hear });
      if (s.ensemble) return h.ensemble(s.ensemble);
      if (s.end) return h.end();
      throw new Error(`unknown step ${JSON.stringify(s)}`);
    }, step);
    report.steps.push({ step, result });
  }
}

report.state = await page.evaluate(() => window.handshake.state());
report.stats = await page.evaluate(() => window.handshake.stats());
report.transcript = await page.evaluate(() => window.handshake.transcript());
if (args.hear || args.script) {
  const src = await page.evaluate(() => document.querySelector('#eval-audio img')?.getAttribute('src') ?? null);
  if (src) savePng(src, `${out}/spectrogram.png`);
}
await page.screenshot({ path: `${out}/screen.png` });
report.errors = errors;
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ out, state: report.state, response: report.boot?.report?.response ?? null, errors }, null, 2));
await browser.close();
await site.close();
