/**
 * Ghost Twin acceptance experiments: `npm run ghost:experiments`.
 *
 * Realistic synthetic encounters (closed loop: the scripted participant hears
 * and reacts to the ORIGINAL organism), recorded, then replayed open loop
 * against every counterpart variant. Reports, per scenario and variant, how
 * often a difference occurred and of what kind, when, whether the first
 * different selection is attributable, and how the resulting performances
 * compare — always beside the `redraw` control (same organism, new dice).
 *
 *   npm run ghost:experiments                 the report
 *   npm run ghost:experiments -- --seeds 24   more seeds (default 16)
 *   npm run ghost:experiments -- --json out.json   also write every per-run row
 *
 * Nothing is selected: every seed of every scenario is in every figure.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { VARIANTS, type Variant } from '../src/agents/interventions';
import { SIM_IDENTITY } from '../src/core/identity';
import { parseRecording, recordingOf, type Recording } from '../src/core/recording';
import { isMeaningful, runComparison } from '../src/eval/comparison';
import type { Comparison, LandmarkKind, TwinRun } from '../src/eval/twins';
import { identifyBuild } from '../tools/lib/build';
import { config, runSession, SITES } from './harness';
import { Nobody, TurnTaker, Wanderer, type PhraseSpec } from './humans';

const build = identifyBuild();
const argv = process.argv.slice(2);
const take = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv.splice(i, 2)[1] : undefined;
};
const jsonPath = take('json');
const SEEDS = Array.from({ length: Number(take('seeds') ?? 16) }, (_, i) => i + 1);
const A: PhraseSpec = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const B: PhraseSpec = { reeds: [14, 11, 11, 9], ioi: [22, 44, 22], energy: 0.55 };
const THREE_MIN = 18000;

/** A participant with a small vocabulary who answers what they hear: more like a person than a loop. */
function novelPhrases(seed: number): (turn: number) => PhraseSpec {
  let n = seed * 7919;
  const next = (): number => (n = (n * 1103515245 + 12345) % 2147483648) / 2147483648;
  return () => ({ reeds: Array.from({ length: 2 + Math.floor(next() * 4) }, () => Math.floor(next() * SITES)), ioi: 20 + Math.floor(next() * 40), energy: 0.5 });
}

const SCENARIOS: { id: string; what: string; record: (seed: number) => Recording }[] = [
  { id: 'one-motif', what: 'turn-taker repeats one three-note motif', record: (s) => recordingOf(runSession(config(s), new TurnTaker({ phrase: () => A, jitter: 1.5, seed: s }), THREE_MIN)) },
  { id: 'two-motifs', what: 'motif A for ten turns, then motif B', record: (s) => recordingOf(runSession(config(s), new TurnTaker({ phrase: (t) => (t < 10 ? A : B), jitter: 1.5, seed: s }), THREE_MIN)) },
  { id: 'new-each-turn', what: 'a new random phrase every turn', record: (s) => recordingOf(runSession(config(s), new TurnTaker({ phrase: novelPhrases(s), jitter: 1.5, seed: s }), THREE_MIN)) },
  { id: 'interrupting', what: 'turn-taking; interrupts on turns 8–13', record: (s) => recordingOf(runSession(config(s), new TurnTaker({ phrase: () => A, interruptFromTurn: 8, interruptUntilTurn: 14, jitter: 1.5, seed: s }), THREE_MIN)) },
  { id: 'wanderer', what: 'random notes, deaf to the organism', record: (s) => recordingOf(runSession(config(s), new Wanderer(SITES, s), THREE_MIN)) },
  { id: 'nobody', what: 'no participant at all', record: (s) => recordingOf(runSession(config(s), new Nobody(), THREE_MIN)) },
];

interface Row {
  scenario: string;
  seed: number | string;
  variant: string;
  sourceDigest: string;
  twinDigest: string;
  identical: boolean;
  behaviourDiffers: boolean;
  meaningful: boolean;
  landmarks: Partial<Record<LandmarkKind, number>>;
  firstKind: LandmarkKind | null;
  agreement: number | null;
  exactAgreement: number | null;
  agreementAfter: number | null;
  attributable: boolean | null;
  sufficientAlone: string[];
  diceStreams: string[];
  /** Of the decisions both twins made at the same tick after their first different selection: share made with the same policy draw. */
  sameDrawAfter: number | null;
  notes: [number, number];
  metrics: Record<string, [number, number]>;
}

const share = (run: TwinRun, strategy: string): number => (run.summary.decisions ? ((run.summary.strategies as Record<string, number>)[strategy] ?? 0) / run.summary.decisions : 0);
const metricsOf = (run: TwinRun): Record<string, number> => ({
  notes: run.summary.notes,
  decisions: run.summary.decisions,
  'mirror share': share(run, 'mirror'),
  'answer share': share(run, 'answer'),
  'rest share': share(run, 'rest'),
  initiatives: run.summary.initiatives,
  'gave way': run.summary.yields,
  'played along': run.summary.accompaniments,
  'mean reward': run.summary.meanReward ?? 0,
  'belief: alternate': run.summary.finalFrames?.alternate ?? 0,
});

function sameDrawAfter(a: TwinRun, b: TwinRun, c: Comparison): number | null {
  const selection = c.landmarks.find((l) => l.kind === 'selection');
  if (!selection) return null;
  const other = new Map(b.decisions.map((d) => [`${d.tick}:${d.trace.trigger}`, d.trace]));
  let aligned = 0;
  let same = 0;
  for (const d of a.decisions) {
    if (d.tick <= selection.tick) continue;
    const o = other.get(`${d.tick}:${d.trace.trigger}`);
    if (!o) continue;
    aligned++;
    if (o.draw === d.trace.draw) same++;
  }
  return aligned ? same / aligned : null;
}

const rows: Row[] = [];
const sensitivities: { scenario: string; seed: number | string; decisions: number; changed: number; meanShift: number | null; thirds: (number | null)[]; firstChanged: number | null }[] = [];

function examine(scenario: string, seed: number | string, source: Recording): void {
  const result = runComparison(source, VARIANTS as Variant[]);
  if (!result.set.sourceCheck.reproduced) throw new Error(`${scenario} seed ${seed}: the original twin does not reproduce the recording`);
  const s = result.sensitivity;
  sensitivities.push({ scenario, seed, decisions: s.decisions, changed: s.changed, meanShift: s.meanShift, thirds: s.thirds.map((t) => t.meanShift), firstChanged: s.firstChangedAtSeconds });
  const base = metricsOf(result.reference);
  result.pairs.forEach((c, i) => {
    const run = result.set.runs[i + 1] as TwinRun;
    const now = metricsOf(run);
    const dice = c.landmarks.find((l) => l.kind === 'dice');
    rows.push({
      scenario,
      seed,
      variant: run.variant.id,
      sourceDigest: source.digest,
      twinDigest: run.digest,
      identical: c.identical,
      behaviourDiffers: run.digest !== result.reference.digest,
      meaningful: isMeaningful(c),
      landmarks: Object.fromEntries(c.landmarks.map((l) => [l.kind, l.seconds])),
      firstKind: c.first?.kind ?? null,
      agreement: c.match.agreement,
      exactAgreement: c.match.exactAgreement,
      agreementAfter: c.phases.after,
      // The dice-only control differs in its dice by construction: there is nothing to attribute.
      attributable: c.attribution && !dice?.evidence.byConstruction ? c.attribution.sameDraw : null,
      sufficientAlone: c.attribution?.sufficientAlone ?? [],
      diceStreams: dice?.evidence.byConstruction ? ['(different dice from the start, by construction)'] : ((dice?.evidence.streams as string[] | undefined) ?? (dice ? ['(a decision only one twin made)'] : [])),
      sameDrawAfter: sameDrawAfter(result.reference, run, c),
      notes: [result.reference.notes.length, run.notes.length],
      metrics: Object.fromEntries(Object.keys(base).map((k) => [k, [base[k] as number, now[k] as number]])),
    });
  });
}

const started = Date.now();
for (const scenario of SCENARIOS) for (const seed of SEEDS) examine(scenario.id, seed, scenario.record(seed));
const fixtureDir = new URL('../fixtures/', import.meta.url);
for (const file of readdirSync(fixtureDir).filter((f) => f.endsWith('.json')).sort()) {
  examine('fixture', file.replace('.json', ''), parseRecording(readFileSync(new URL(file, fixtureDir), 'utf8')));
}
const elapsed = Date.now() - started;

// ------------------------------------------------------------------ report ---

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? (s[(s.length - 1) / 2] as number) : ((s[s.length / 2 - 1] as number) + (s[s.length / 2] as number)) / 2;
};
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sd = (xs: number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
const f = (x: number | null, d = 2): string => (x === null ? '  —  ' : x.toFixed(d)).padStart(5);
const t = (x: number | null): string => (x === null ? '    — ' : `${x.toFixed(1)}s`.padStart(6));
const pad = (s: string, n: number): string => s.padEnd(n);
const variants = VARIANTS.slice(1).map((v) => v.id);

console.log(`Ghost Twin experiments · ${build.app} ${build.commit.slice(0, 7)}${build.dirty ? '+' : ''} · behaviour ${SIM_IDENTITY.behaviour} params ${SIM_IDENTITY.params}`);
console.log(`${SCENARIOS.length} scenarios × ${SEEDS.length} seeds × ${variants.length} variants (+ ${rows.filter((r) => r.scenario === 'fixture').length / variants.length} fixtures), three simulated minutes each; ${rows.length} comparisons in ${elapsed} ms.`);
console.log('Every twin is compared with the Original twin, which reproduced its recording in every case.\n');
console.log('DEFINITIONS');
console.log('  differs      the twin\'s behavioural digest is not the original\'s (any note differs in any way)');
console.log('  meaningful   at least one note has no partner on the same reed within 150 ms');
console.log('  weighed/chose/heard   median time of the first decision with different utilities / different selection / first unpartnered note,');
console.log('               over the runs in which it happened');
console.log('  attrib.      first different selection made with the SAME random draw in both twins (so it follows from the options, not the dice)');
console.log('  agree        median note agreement over the whole session (1 = every note partnered); after = from the first non-identical note on');
console.log('  dice kept    median share of later same-tick decisions still made with the same policy draw\n');

for (const scenario of [...SCENARIOS.map((s) => s.id), 'fixture']) {
  const what = SCENARIOS.find((s) => s.id === scenario)?.what ?? 'the three bundled recordings';
  console.log(`${scenario} — ${what}`);
  console.log(`  ${pad('variant', 19)} differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept`);
  for (const v of variants) {
    const rs = rows.filter((r) => r.scenario === scenario && r.variant === v);
    const n = rs.length;
    const times = (k: LandmarkKind): number[] => rs.flatMap((r) => (r.landmarks[k] === undefined ? [] : [r.landmarks[k] as number]));
    const withSelection = rs.filter((r) => r.attributable !== null);
    console.log(
      `  ${pad(v, 19)} ${String(rs.filter((r) => r.behaviourDiffers).length).padStart(3)}/${n}   ${String(rs.filter((r) => r.meaningful).length).padStart(3)}/${n}     ${t(median(times('weighing')))}  ${t(median(times('selection')))}  ${t(median(times('audible')))}  ${withSelection.length ? `${withSelection.filter((r) => r.attributable).length}/${withSelection.length}`.padStart(5) : '    —'}    ${f(median(rs.flatMap((r) => (r.agreement === null ? [] : [r.agreement]))))}  ${f(median(rs.flatMap((r) => (r.agreementAfter === null ? [] : [r.agreementAfter]))))}  ${f(median(rs.flatMap((r) => (r.sameDrawAfter === null ? [] : [r.sameDrawAfter]))))}`,
    );
  }
  console.log('');
}

console.log('WHICH RANDOM STREAM STOPS BEING SHARED FIRST (count of runs; a run can name several)');
for (const v of variants) {
  const tally: Record<string, number> = {};
  for (const r of rows.filter((x) => x.variant === v)) for (const s of r.diceStreams) tally[s] = (tally[s] ?? 0) + 1;
  const never = rows.filter((x) => x.variant === v && x.diceStreams.length === 0).length;
  console.log(`  ${pad(v, 19)} ${Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ') || '—'}${never ? ` · never ${never}` : ''}`);
}

console.log('\nWHAT ALONE WOULD HAVE PRODUCED THE ORIGINAL\'S CHOICE AT THE FIRST DIFFERENT SELECTION (attributable runs only)');
for (const v of variants) {
  const rs = rows.filter((x) => x.variant === v && x.attributable === true);
  const tally: Record<string, number> = {};
  for (const r of rs) for (const s of r.sufficientAlone.length ? r.sufficientAlone : ['(no single component)']) tally[s] = (tally[s] ?? 0) + 1;
  console.log(`  ${pad(v, 19)} of ${rs.length}: ${Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ') || '—'}`);
}

console.log('\nAGGREGATE BEHAVIOUR: mean paired difference from Original (twin − original), ± its standard error over seeds');
console.log('  Read each row against `redraw`: a difference no larger than re-rolling the dice produces is not evidence of an effect.');
for (const scenario of SCENARIOS.map((s) => s.id)) {
  console.log(`\n  ${scenario}`);
  const keys = Object.keys(rows[0]!.metrics);
  console.log(`    ${pad('', 19)} ${keys.map((k) => k.padStart(16)).join('')}`);
  const base = rows.filter((r) => r.scenario === scenario && r.variant === variants[0]);
  console.log(`    ${pad('(original mean)', 19)} ${keys.map((k) => mean(base.map((r) => r.metrics[k]![0])).toFixed(2).padStart(16)).join('')}`);
  for (const v of variants) {
    const rs = rows.filter((r) => r.scenario === scenario && r.variant === v);
    const cell = (k: string): string => {
      const d = rs.map((r) => r.metrics[k]![1] - r.metrics[k]![0]);
      const se = sd(d) / Math.sqrt(d.length);
      const m = mean(d);
      const flag = se > 0 && Math.abs(m) > 3 * se ? '*' : ' ';
      return `${m >= 0 ? '+' : ''}${m.toFixed(2)}±${se.toFixed(2)}${flag}`.padStart(16);
    };
    console.log(`    ${pad(v, 19)} ${keys.map(cell).join('')}`);
  }
}
console.log('\n  * mean paired difference more than three standard errors from zero (uncorrected for the number of cells: expect a few by chance).');

console.log('\nLOCAL SENSITIVITY OF THE ORIGINAL\'S OWN DECISIONS (strategy values → priors, each with its own recorded draw; no dice involved)');
console.log(`  ${pad('scenario', 16)} decisions  would change   mean shift   by thirds of the session   first change (median)`);
for (const scenario of [...SCENARIOS.map((s) => s.id), 'fixture']) {
  const ss = sensitivities.filter((s) => s.scenario === scenario);
  const decisions = ss.reduce((n, s) => n + s.decisions, 0);
  const changed = ss.reduce((n, s) => n + s.changed, 0);
  const third = (k: number): number => mean(ss.flatMap((s) => (s.thirds[k] === null ? [] : [s.thirds[k] as number])));
  console.log(
    `  ${pad(scenario, 16)} ${String(decisions).padStart(7)}   ${`${changed} (${((100 * changed) / Math.max(1, decisions)).toFixed(0)}%)`.padStart(12)}   ${f(mean(ss.flatMap((s) => (s.meanShift === null ? [] : [s.meanShift]))), 3)}        ${f(third(0), 3)} → ${f(third(1), 3)} → ${f(third(2), 3)}      ${t(median(ss.flatMap((s) => (s.firstChanged === null ? [] : [s.firstChanged]))))}  (${ss.filter((s) => s.firstChanged === null).length}/${ss.length} never)`,
  );
}

// Cross-check of the two modes, over everything.
{
  const frozen = rows.filter((r) => r.variant === 'frozen-policy');
  let agree = 0;
  let both = 0;
  for (const r of frozen) {
    const s = sensitivities.find((x) => x.scenario === r.scenario && x.seed === r.seed)!;
    const twin = r.landmarks.selection ?? null;
    if (twin === null && s.firstChanged === null) continue;
    both++;
    if (twin !== null && s.firstChanged !== null && Math.abs(twin - s.firstChanged) < 0.005) agree++;
  }
  console.log(`\nMODE A vs MODE B: in ${agree} of ${both} sessions where either found one, the first decision the local counterfactual says would change`);
  console.log('  is the first decision at which the frozen-policy twin chose differently.');
}

if (jsonPath) {
  writeFileSync(jsonPath, JSON.stringify({ build, sim: SIM_IDENTITY, seeds: SEEDS, scenarios: SCENARIOS.map((s) => ({ id: s.id, what: s.what })), rows, sensitivities }, null, 1));
  console.log(`\nper-run rows written to ${jsonPath}`);
}
