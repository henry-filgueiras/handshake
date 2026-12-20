// Offline level check: renders dense worst-case passages through the real
// AudioEngine in an OfflineAudioContext and reports peak / RMS / crest.
// This verifies gain staging (no clipping). It says nothing about whether the
// result is musically pleasing — that needs ears.
//
//   node tools/audiocheck.mjs                 the production build in dist/, served under /handshake/
//   node tools/audiocheck.mjs --url <url>     a running dev server
//
// Fails (exit 1) if any passage clips, is silent, or exceeds full scale.
import { launchBrowser } from './lib/browser.mjs';
import { target } from './lib/serve.mjs';
const argv = process.argv.slice(2);
const at = argv.indexOf('--url');
const site = await target(at >= 0 ? argv[at + 1] : argv[0]);
const browser = await launchBrowser();
const page = await browser.newPage();
await page.goto(site.url);
await page.waitForFunction(() => window.__handshake?.lab?.AudioEngine);
const result = await page.evaluate(async () => {
  const { AudioEngine } = window.__handshake.lab;
  const measure = async (label, seconds, script) => {
    const ctx = new OfflineAudioContext(2, 48000 * seconds, 48000);
    const engine = new AudioEngine(21, ctx);
    script(engine);
    const buffer = await ctx.startRendering();
    let peak = 0, sum = 0, n = 0, over = 0;
    for (let ch = 0; ch < 2; ch++) {
      const d = buffer.getChannelData(ch);
      for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; if (a >= 0.999) over++; sum += d[i] * d[i]; n++; }
    }
    const rms = Math.sqrt(sum / n);
    return { label, peak: +peak.toFixed(3), peakDb: +(20 * Math.log10(peak)).toFixed(1), rmsDb: +(20 * Math.log10(rms)).toFixed(1), clippedSamples: over };
  };
  const out = [];
  out.push(await measure('single soft human tap', 4, (e) => { e.humanNote(10, 0.3, 0.1).release(0.2); }));
  out.push(await measure('single loud human tap', 4, (e) => { e.humanNote(10, 0.92, 0.1).release(0.2); }));
  out.push(await measure('single organism note', 4, (e) => { e.organismNote(10, 0.6, 0.1, 0.2); }));
  out.push(await measure('typical exchange', 8, (e) => {
    [8, 10, 12].forEach((r, i) => e.humanNote(r, 0.55, 0.2 + i * 0.3).release(0.3 + i * 0.3));
    [8, 10, 12, 13].forEach((r, i) => e.organismNote(r, 0.5, 2 + i * 0.3, 0));
  }));
  out.push(await measure('worst case: 10 loud held notes + 10 organism notes at once, full warmth', 8, (e) => {
    e.setWarmth(6);
    for (let i = 0; i < 10; i++) e.humanNote(i * 2, 0.92, 0.5);
    for (let i = 0; i < 10; i++) e.organismNote(i * 2 + 1, 0.8, 0.5, 4);
  }));
  out.push(await measure('fast loud glissando across all reeds, twice', 8, (e) => {
    for (let k = 0; k < 42; k++) e.humanNote(k % 21, 0.9, 0.3 + k * 0.05).release(0.34 + k * 0.05);
  }));
  out.push(await measure('drone alone at full warmth', 8, (e) => { e.setWarmth(6); }));
  return out;
});
for (const r of result) console.log(`${r.label.padEnd(72)} peak ${String(r.peak).padStart(5)} (${r.peakDb} dBFS)  rms ${r.rmsDb} dBFS  clipped ${r.clippedSamples}`);
await browser.close();
await site.close();
const bad = result.filter((r) => r.clippedSamples > 0 || !(r.peak > 0.001) || !(r.peak < 1));
if (bad.length) {
  console.error(`\nFAIL  ${bad.map((r) => r.label).join('; ')}`);
  process.exit(1);
}
console.log(`\n${result.length}/${result.length} passages within headroom, none clipped`);
