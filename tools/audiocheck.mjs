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

  // ---- Ghost comparison: several performances at once, switched by bus levels ----
  const { EngineSink, GhostPlayer, runComparison, VARIANTS } = window.__handshake.lab.ghost;
  window.handshake.start({ condition: 'adaptive', seed: 1 });
  await window.handshake.load('interruption-and-repair');
  const recording = window.handshake.exportRecording();
  const pick = (ids) => ids.map((id) => VARIANTS.find((v) => v.id === id));
  const render = async (label, ids, seconds, fromTick, setup, during = []) => {
    const result = runComparison(recording, pick(ids));
    const runs = result.set.runs;
    const ctx = new OfflineAudioContext(2, 48000 * seconds, 48000);
    const engine = new AudioEngine(21, ctx);
    const sink = new EngineSink(engine, runs.length);
    // The player is used only for its mixing rules; notes are scheduled directly, since offline time does not pass.
    const player = new GhostPlayer(sink, result.set.human, runs.map((r) => r.notes), result.set.endTick);
    const c = result.pairs[0];
    player.setPair(0, 1, c.match.a.map((m) => m.kind === 'none'), c.match.b.map((m) => m.kind === 'none'));
    setup(player);
    const toTick = fromTick + seconds * 100;
    const when = (tick) => 0.05 + (tick - fromTick) / 100;
    let scheduled = 0;
    for (const n of result.set.human) if (n.tick >= fromTick && n.tick < toTick) { sink.human(n, when(n.tick), n.holdTicks / 100); scheduled++; }
    runs.forEach((run, track) => run.notes.forEach((n, i) => {
      if (n.tick < fromTick || n.tick >= toTick) return;
      const own = track === 0 ? c.match.a[i].kind === 'none' : track === 1 ? c.match.b[i].kind === 'none' : false;
      sink.twin(track, own ? 'own' : 'common', n, when(n.tick), n.holdTicks / 100);
      scheduled++;
    }));
    for (const [t, act] of during) ctx.suspend(t).then(() => { act(player, sink); ctx.resume(); });
    const buffer = await ctx.startRendering();
    const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
    let peak = 0, over = 0, sum = 0, sumL = 0, sumR = 0;
    for (let i = 0; i < L.length; i++) {
      const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (a > peak) peak = a; if (a >= 0.999) over++;
      sum += L[i] * L[i] + R[i] * R[i]; sumL += L[i] * L[i]; sumR += R[i] * R[i];
    }
    const step = (from, to) => { let m = 0; for (let i = Math.max(1, Math.floor(from * 48000)); i < Math.min(L.length, Math.floor(to * 48000)); i++) m = Math.max(m, Math.abs(L[i] - L[i - 1]), Math.abs(R[i] - R[i - 1])); return m; };
    return { label, scheduled, peak: +peak.toFixed(3), peakDb: +(20 * Math.log10(peak)).toFixed(1), rmsDb: +(20 * Math.log10(Math.sqrt(sum / (2 * L.length)))).toFixed(1), clippedSamples: over,
      balanceDb: +(10 * Math.log10((sumL + 1e-12) / (sumR + 1e-12))).toFixed(1), step, samples: { L, R } };
  };
  const four = ['original', 'frozen-policy', 'stranger', 'redraw'];
  const FROM = 4000; // after the twins have parted, in the densest part of the fixture
  const ghost = [];
  const solo = await render('ghost: one of four twins heard, all four sounding', four, 16, FROM, () => {});
  const split = await render('ghost: left | right', four, 16, FROM, (p) => p.setMode('split'));
  const diff = await render('ghost: differences only', four, 16, FROM, (p) => p.setMode('difference'));
  const muted = await render('ghost: participant muted', four, 16, FROM, (p) => p.setHumanMuted(true));
  ghost.push(solo, split, diff, muted);

  // Switching between two IDENTICAL twins must be inaudible: the two bus ramps are complementary, so the
  // rendered sound should be the same as without the switch. Any click or level bump would show as a difference.
  const same = ['original', 'original'];
  const identicalPair = [VARIANTS[0], { ...VARIANTS[0], id: 'original-again' }];
  const renderPair = async (label, during) => {
    const keep = pick; void keep;
    const result = runComparison(recording, identicalPair);
    const runs = result.set.runs;
    const ctx = new OfflineAudioContext(2, 48000 * 10, 48000);
    const engine = new AudioEngine(21, ctx);
    const sink = new EngineSink(engine, 2);
    const player = new GhostPlayer(sink, result.set.human, runs.map((r) => r.notes), result.set.endTick);
    player.setPair(0, 1, [], []);
    const when = (tick) => 0.05 + (tick - FROM) / 100;
    for (const n of result.set.human) if (n.tick >= FROM && n.tick < FROM + 1000) sink.human(n, when(n.tick), n.holdTicks / 100);
    runs.forEach((run, track) => run.notes.forEach((n) => { if (n.tick >= FROM && n.tick < FROM + 1000) sink.twin(track, 'common', n, when(n.tick), n.holdTicks / 100); }));
    for (const [t, act] of during) ctx.suspend(t).then(() => { act(player, sink); ctx.resume(); });
    const buffer = await ctx.startRendering();
    return { label, L: buffer.getChannelData(0), R: buffer.getChannelData(1) };
  };
  void same;
  const steady = await renderPair('steady', []);
  const flips = [];
  for (let t = 1; t < 9.5; t += 0.37) flips.push([+t.toFixed(2), (p) => p.setPair(p.focus === 0 ? 1 : 0, p.focus === 0 ? 0 : 1, [], [])]);
  const flipped = await renderPair('flipped', flips);
  let worst = 0, ref = 0;
  for (let i = 0; i < steady.L.length; i++) { worst = Math.max(worst, Math.abs(steady.L[i] - flipped.L[i]), Math.abs(steady.R[i] - flipped.R[i])); ref = Math.max(ref, Math.abs(steady.L[i])); }
  const switching = { flips: flips.length, worstDifference: +worst.toExponential(2), relativeDb: +(20 * Math.log10((worst + 1e-12) / ref)).toFixed(1) };

  // A seek hushes everything. The cut must be a fade, not a step: the largest sample-to-sample jump around
  // the hush may not exceed what ordinary playing already contains.
  const hushed = await render('ghost: seek (hush) in mid-passage', four, 8, FROM, () => {}, [[3, (p, sink) => sink.hush()]]);
  const seek = { before: +hushed.step(0.2, 3).toFixed(4), atHush: +hushed.step(3, 3.2).toFixed(4), tailDb: +(20 * Math.log10(Math.sqrt(hushed.samples.L.slice(3.5 * 48000, 4.5 * 48000).reduce((a, x) => a + x * x, 0) / 48000) / Math.sqrt(hushed.samples.L.slice(2 * 48000, 3 * 48000).reduce((a, x) => a + x * x, 0) / 48000))).toFixed(1) };
  // Switching between two DIFFERENT twins, twenty times: the largest jump at any switch against ordinary playing.
  const hops = [];
  for (let t = 1; t < 15; t += 0.7) hops.push([+t.toFixed(2), (p) => p.setPair(p.focus === 0 ? 1 : 0, p.focus === 0 ? 0 : 1, [], [])]);
  const hopped = await render('ghost: twenty switches between different twins', ['original', 'stranger'], 16, FROM, () => {}, hops);
  let atSwitch = 0;
  for (const [t] of hops) atSwitch = Math.max(atSwitch, hopped.step(t, t + 0.12));
  const hopping = { switches: hops.length, largestStepAtASwitch: +atSwitch.toFixed(4), largestStepAnywhere: +hopped.step(0.2, 16).toFixed(4), steadyReference: +solo.step(0.2, 16).toFixed(4) };
  ghost.push(hopped);
  const strip = (r) => { const { step, samples, ...rest } = r; return rest; };
  return { out: [...out, ...ghost.map(strip)], ghost: { split: split.balanceDb, solo: solo.balanceDb, diffRms: diff.rmsDb, splitRms: split.rmsDb, soloRms: solo.rmsDb, mutedRms: muted.rmsDb, switching, seek, hopping } };
});
const { out: passages, ghost } = result;
for (const r of passages) console.log(`${r.label.padEnd(72)} peak ${String(r.peak).padStart(5)} (${r.peakDb} dBFS)  rms ${r.rmsDb} dBFS  clipped ${r.clippedSamples}`);
await browser.close();
await site.close();
const bad = passages.filter((r) => r.clippedSamples > 0 || !(r.peak > 0.001) || !(r.peak < 1));
console.log('\nGhost comparison');
const problems = [];
const expect = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${detail}`); if (!ok) problems.push(name); };
expect('one at a time is centred', Math.abs(ghost.solo) < 1.5, `left/right balance ${ghost.solo} dB`);
expect('left | right keeps both sides sounding', Math.abs(ghost.split) < 9, `left/right balance ${ghost.split} dB`);
// After the twins have parted, the unpartnered notes of two twins can be as many as one whole performance: no "quieter" claim is made.
expect('differences only is not silent, and no louder than both twins in full', ghost.diffRms <= ghost.splitRms + 0.5 && ghost.diffRms > -70, `${ghost.diffRms} dBFS; left | right ${ghost.splitRms} dBFS; one at a time ${ghost.soloRms} dBFS`);
expect('muting the participant lowers the level', ghost.mutedRms < ghost.soloRms, `${ghost.mutedRms} dBFS against ${ghost.soloRms} dBFS`);
expect('switching between identical twins changes nothing audible', ghost.switching.relativeDb < -40, `${ghost.switching.flips} switches; largest difference from never switching ${ghost.switching.worstDifference} (${ghost.switching.relativeDb} dB re the passage peak)`);
// The room's reverberation is not cut (it rings on, as after any note); the voices themselves are.
expect('a seek fades out rather than cutting', ghost.seek.atHush <= ghost.seek.before * 1.25 && ghost.seek.tailDb < -10, `largest sample step at the hush ${ghost.seek.atHush}, in ordinary playing before it ${ghost.seek.before}; half a second later only the room is left, ${ghost.seek.tailDb} dB re the passage`);
expect('switching between different twins adds no step larger than playing itself', ghost.hopping.largestStepAtASwitch <= ghost.hopping.largestStepAnywhere * 1.0001 && ghost.hopping.largestStepAnywhere <= ghost.hopping.steadyReference * 1.5, `${ghost.hopping.switches} switches; largest step at a switch ${ghost.hopping.largestStepAtASwitch}, anywhere ${ghost.hopping.largestStepAnywhere}, without switching ${ghost.hopping.steadyReference}`);
if (bad.length || problems.length) {
  console.error(`\nFAIL  ${[...bad.map((r) => r.label), ...problems].join('; ')}`);
  process.exit(1);
}
console.log(`\n${passages.length}/${passages.length} passages within headroom, none clipped; Ghost switching, seeking and modes behave`);
