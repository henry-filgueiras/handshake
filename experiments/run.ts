/**
 * Behavioural experiments. `npm run experiments` prints a report; the same
 * scenarios back the assertions in tests/behaviour.test.ts.
 */
import { fmtCounts, fmtFrames, config, runSession, summarise, SITES } from './harness';
import { Nobody, TurnTaker, Wanderer, type PhraseSpec } from './humans';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const MOTIF_A: PhraseSpec = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const MOTIF_B: PhraseSpec = { reeds: [14, 11, 11, 9], ioi: [22, 44, 22], energy: 0.5 };
const MIN = 6000;

function line(label: string, text: string): void {
  console.log(`  ${label.padEnd(26)} ${text}`);
}

function report(title: string, run: (seed: number) => { text: string }): void {
  console.log(`\n${title}`);
  for (const seed of SEEDS) line(`seed ${seed}`, run(seed).text);
}

report('1. Nobody there (5 min): activity must stay sparse, never stop permanently', (seed) => {
  const sim = runSession(config(seed), new Nobody(), 5 * MIN);
  const first = summarise(sim.log, 0, MIN);
  const last = summarise(sim.log, 4 * MIN, 5 * MIN);
  const all = summarise(sim.log);
  return { text: `notes min1 ${first.organismNotes}, min5 ${last.organismNotes}, total ${all.organismNotes} | ${fmtFrames(all.finalFrames)}` };
});

report('2. Repeated motif, regular timing (3 min)', (seed) => {
  const sim = runSession(config(seed), new TurnTaker({ phrase: () => MOTIF_A, seed }), 3 * MIN);
  const s = summarise(sim.log);
  return { text: `${fmtCounts(s.strategyCounts)} | ctx ${fmtCounts(s.contextCounts)} | reply ${s.replyRate.toFixed(2)} reward ${s.meanReward.toFixed(2)} | ${fmtFrames(s.finalFrames)}` };
});

report('3. Novel phrase every turn (3 min)', (seed) => {
  const rng = { n: seed * 7919 };
  const next = (): number => (rng.n = (rng.n * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sim = runSession(
    config(seed),
    new TurnTaker({
      phrase: () => ({
        reeds: Array.from({ length: 2 + Math.floor(next() * 4) }, () => Math.floor(next() * SITES)),
        ioi: 20 + Math.floor(next() * 40),
        energy: 0.5,
      }),
      seed,
    }),
    3 * MIN,
  );
  const s = summarise(sim.log);
  return { text: `${fmtCounts(s.strategyCounts)} | ctx ${fmtCounts(s.contextCounts)} | reward ${s.meanReward.toFixed(2)}` };
});

report('4. Irregular wanderer who ignores the organism (3 min)', (seed) => {
  const sim = runSession(config(seed), new Wanderer(SITES, seed), 3 * MIN);
  const s = summarise(sim.log);
  return { text: `human ${s.humanNotes} organism ${s.organismNotes} yields ${s.yields} acc ${s.accompaniments} | ${fmtFrames(s.finalFrames)}` };
});

report('5. Turn-taking, then interruptions (turns 8–13), then turn-taking again', (seed) => {
  const sim = runSession(
    config(seed),
    new TurnTaker({ phrase: () => MOTIF_A, interruptFromTurn: 8, interruptUntilTurn: 14, seed }),
    4 * MIN,
  );
  const frames: string[] = [];
  let turn = 0;
  let at8 = 0;
  let at14 = 0;
  for (const e of sim.log) {
    if (e.type === 'trace' && e.trace.kind === 'phrase' && e.trace.who === 'other') {
      turn++;
      if (turn === 8) at8 = e.tick;
      if (turn === 14) at14 = e.tick;
    }
  }
  for (const [label, t] of [['before', at8], ['during', at14], ['end', 4 * MIN]] as const) {
    frames.push(`${label}: ${fmtFrames(summarise(sim.log, 0, t).finalFrames)}`);
  }
  const during = summarise(sim.log, at8, at14);
  return { text: `${frames.join(' | ')} | yields ${during.yields} acc ${during.accompaniments}` };
});

report('6. Established exchange, then silence (human stops after 10 turns; +3 min)', (seed) => {
  const sim = runSession(config(seed), new TurnTaker({ phrase: (t) => (t < 10 ? MOTIF_A : null), seed }), 5 * MIN);
  let stopTick = 0;
  for (const e of sim.log) if (e.type === 'impulse' && e.source === 'human') stopTick = e.tick;
  const after = summarise(sim.log, stopTick + 1);
  const recalls = after.decisions.filter((d) => d.detail.includes('recalled') || d.chosen === 'reprise').length;
  return { text: `after silence: organism notes ${after.organismNotes}, initiatives ${after.initiatives} (${fmtCounts(after.strategyCounts)}), recalls ${recalls} | ${fmtFrames(after.finalFrames)}` };
});

report('7. Convention change midway (motif A ×10 then motif B)', (seed) => {
  const sim = runSession(config(seed), new TurnTaker({ phrase: (t) => (t < 10 ? MOTIF_A : MOTIF_B), seed }), 4 * MIN);
  let turn = 0;
  let switchTick = 0;
  for (const e of sim.log) {
    if (e.type === 'trace' && e.trace.kind === 'phrase' && e.trace.who === 'other' && ++turn === 10) switchTick = e.tick;
  }
  const a = summarise(sim.log, 0, switchTick);
  const b = summarise(sim.log, switchTick);
  return { text: `A: ${fmtCounts(a.strategyCounts)} reward ${a.meanReward.toFixed(2)} | B: ${fmtCounts(b.strategyCounts)} ctx ${fmtCounts(b.contextCounts)} reward ${b.meanReward.toFixed(2)}` };
});

report('8. Same inputs, different counterparts (motif A, 2 min)', (seed) => {
  const parts: string[] = [];
  for (const kind of ['passive', 'echo', 'adaptive'] as const) {
    const sim = runSession(config(seed, { kind }), new TurnTaker({ phrase: () => MOTIF_A, seed }), 2 * MIN);
    const s = summarise(sim.log);
    parts.push(`${kind}: human ${s.humanNotes} organism ${s.organismNotes}`);
  }
  return { text: parts.join(' | ') };
});

report('9. Loud burst then soft playing: perception', (seed) => {
  const sim = runSession(
    config(seed),
    new TurnTaker({
      phrase: (t) => (t === 4 ? { reeds: [3, 5, 7, 9, 11, 13], ioi: 12, energy: 0.98 } : { ...MOTIF_A, energy: 0.3 }),
      seed,
    }),
    2 * MIN,
  );
  let missed = 0;
  let heard = 0;
  for (const e of sim.log) {
    if (e.type === 'trace' && e.trace.kind === 'percept') {
      if (e.trace.quality === 'missed') missed++;
      else heard++;
    }
  }
  return { text: `percepts heard ${heard}, missed ${missed}` };
});

report('10. Long run (30 min turn-taking with drifting motifs): stability', (seed) => {
  const t0 = performance.now();
  const sim = runSession(
    config(seed),
    new TurnTaker({ phrase: (t) => ({ reeds: [5 + (t % 7), 8 + (t % 5), 10 + (t % 3)], ioi: 28, energy: 0.5 }), seed }),
    30 * MIN,
  );
  const ms = performance.now() - t0;
  const early = summarise(sim.log, 0, 5 * MIN);
  const late = summarise(sim.log, 25 * MIN);
  return { text: `organism notes first 5 min ${early.organismNotes}, last 5 min ${late.organismNotes} | late ${fmtCounts(late.strategyCounts)} | ${(ms / (30 * MIN) * 1000).toFixed(1)} µs/tick` };
});
