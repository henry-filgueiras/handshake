/**
 * Ghost Twin: interventions, isolated alternate-history replays, divergence
 * landmarks, local decision counterfactuals, and the comparison recipe.
 * (The acceptance experiments of 0.3.0; numbers across seeds are in
 * `npm run ghost:experiments` and docs/experiments.md.)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AdaptiveSnapshot } from '../src/agents/adaptive/organism';
import { FRAMES, INITIATIVE, MOTOR, POLICY_PRIORS, TIMING } from '../src/agents/adaptive/params';
import { INTERVENTION_FLAGS, normaliseInterventions, variantById, variantOf, VARIANTS, type Variant } from '../src/agents/interventions';
import { CONTEXT_NAMES, STRATEGY_NAMES, type TraceDecision } from '../src/agents/trace';
import { INTERVENTION_RECORDING_VERSION, parseRecording, RECORDING_VERSION, recordingOf, RecordingError, replay, type Recording } from '../src/core/recording';
import { Simulation } from '../src/core/simulation';
import { exportComparison, inputsDigest, isMeaningful, runComparison, stringifyComparison, verifyComparison } from '../src/eval/comparison';
import { localCounterfactual, REPLACEMENTS, selectFrom, sensitivity } from '../src/eval/counterfactual';
import { canCompare, compareRuns, GhostError, matchNotes, runTwins, twinConfig, type Note, type TwinRun } from '../src/eval/twins';
import { config, runSession, SITES } from '../experiments/harness';
import { Nobody, TurnTaker, Wanderer } from '../experiments/humans';

const A = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const B = { reeds: [14, 11, 11, 9], ioi: [22, 44, 22], energy: 0.55 };
const SEEDS = [1, 2, 3, 4, 5, 6];
const turnTaking = (seed: number, ticks = 12000): Recording => recordingOf(runSession(config(seed), new TurnTaker({ phrase: (t) => (t < 10 ? A : B), jitter: 1.5, seed }), ticks));
const wandering = (seed: number, ticks = 9000): Recording => recordingOf(runSession(config(seed), new Wanderer(SITES, seed), ticks));
const alone = (seed: number, ticks = 12000): Recording => recordingOf(runSession(config(seed), new Nobody(), ticks));
const V = (id: string): Variant => variantById(id) as Variant;
const snap = (run: TwinRun): AdaptiveSnapshot => run.sim.counterpart.snapshot() as AdaptiveSnapshot;
const decisionsOf = (run: TwinRun): TraceDecision[] => run.decisions.map((d) => d.trace);
const fixtureDir = new URL('../fixtures/', import.meta.url);
const fixtures = readdirSync(fixtureDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ name: f, recording: parseRecording(readFileSync(new URL(f, fixtureDir), 'utf8')) }));

describe('interventions: configuration', () => {
  it('names every variant by what is held, and says what stays active', () => {
    expect(VARIANTS.map((v) => v.id)).toEqual(['original', 'frozen-policy', 'no-conventions', 'innate-repertoire', 'fixed-frames', 'stranger', 'redraw']);
    for (const v of VARIANTS) {
      expect(v.label).not.toMatch(/no learning/i);
      expect(v.changes.length).toBeGreaterThan(20);
      expect(v.retains.length).toBeGreaterThan(3);
      expect(variantOf(v.interventions).id).toBe(v.id);
    }
    expect(Object.keys(V('stranger').interventions).sort()).toEqual([...INTERVENTION_FLAGS].sort());
  });

  it('has one canonical form, and "nothing held" is the absence of the field', () => {
    expect(normaliseInterventions({})).toBeUndefined();
    expect(normaliseInterventions(undefined)).toBeUndefined();
    expect(JSON.stringify(normaliseInterventions({ freezeFrames: true, freezePolicyValues: true }))).toBe('{"freezePolicyValues":true,"freezeFrames":true}');
    expect(normaliseInterventions({ redraw: 0 })).toBeUndefined();
    const source = turnTaking(1, 3000);
    expect(twinConfig(source, {})).toEqual(source.config);
    expect(JSON.stringify(twinConfig(source, {}).counterpart)).toBe('{"kind":"adaptive"}');
  });

  it('an ordinary session is still written as schema 2; a twin as schema 3, which round-trips', () => {
    const source = turnTaking(2, 4000);
    expect(source.version).toBe(RECORDING_VERSION);
    const twin = new Simulation(twinConfig(source, V('frozen-policy').interventions));
    for (const input of source.inputs) twin.enqueue(input);
    twin.runTo(source.endTick);
    const recorded = recordingOf(twin);
    expect(recorded.version).toBe(INTERVENTION_RECORDING_VERSION);
    const back = parseRecording(JSON.stringify(recorded));
    expect(back.config.counterpart).toEqual({ kind: 'adaptive', interventions: { freezePolicyValues: true } });
    expect(recordingOf(replay(back)).digest).toBe(recorded.digest);
  });

  it('refuses interventions it cannot honour instead of dropping them', () => {
    const code = (mutate: (r: Recording & { config: { counterpart: Record<string, unknown> } }) => void): string => {
      const r = JSON.parse(JSON.stringify(turnTaking(2, 2000))) as Recording & { config: { counterpart: Record<string, unknown> } };
      r.version = INTERVENTION_RECORDING_VERSION;
      mutate(r);
      try {
        parseRecording(JSON.stringify(r));
      } catch (error) {
        return error instanceof RecordingError ? `${error.code}: ${error.message}` : String(error);
      }
      return 'accepted';
    };
    expect(code((r) => (r.config.counterpart.interventions = { freezeFrames: true }))).toBe('accepted');
    expect(code((r) => (r.config.counterpart.interventions = { freezeEverything: true }))).toMatch(/unknown intervention/);
    expect(code((r) => (r.config.counterpart.interventions = { freezeFrames: false }))).toMatch(/must be true/);
    expect(code((r) => (r.config.counterpart.interventions = { redraw: -1 }))).toMatch(/redraw/);
    // A schema-2 file cannot carry them: an older reader would have ignored the field.
    expect(code((r) => ((r.version = 2), (r.config.counterpart.interventions = { freezeFrames: true })))).toMatch(/schema 3/);
  });
});

describe('acceptance 1–3: isolation and reproduction', () => {
  it('1 · two unchanged originals agree completely under identical input and initial conditions', () => {
    for (const seed of SEEDS) {
      const set = runTwins(turnTaking(seed), [V('original'), { ...V('original'), id: 'original-again' }]);
      const [a, b] = set.runs as [TwinRun, TwinRun];
      expect(b.digest).toBe(a.digest);
      expect(JSON.stringify(b.log)).toBe(JSON.stringify(a.log)); // traces included
      const c = compareRuns(a, b);
      expect(c.identical).toBe(true);
      expect(c.landmarks).toEqual([]);
      expect(c.match.agreement).toBe(1);
      expect(c.match.exact).toBe(a.notes.length);
    }
  });

  it('2 · the original twin reproduces every bundled reference recording', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(3);
    for (const { name, recording } of fixtures) {
      const set = runTwins(recording, [V('original'), V('frozen-policy')]);
      expect(set.sourceCheck, name).toEqual({ reproduced: true, recorded: recording.digest, replayed: recording.digest });
      expect((set.runs[0] as TwinRun).digest, name).toBe(recording.digest);
    }
  });

  it('2b · says so when the source does not reproduce, whichever twins were asked for', () => {
    const altered = { ...turnTaking(3, 4000), digest: '00000000' };
    expect(runTwins(altered, [V('original'), V('frozen-policy')]).sourceCheck.reproduced).toBe(false);
    expect(runTwins(altered, [V('frozen-policy'), V('stranger')]).sourceCheck.reproduced).toBe(false);
    expect(runTwins(turnTaking(3, 4000), [V('frozen-policy'), V('stranger')]).sourceCheck.reproduced).toBe(true);
  });

  it('3 · twins stepped together behave exactly as each does alone (no cross-contamination)', () => {
    for (const source of [turnTaking(4), wandering(4)]) {
      const set = runTwins(source, VARIANTS);
      for (const run of set.runs) {
        const solo = replay({ ...source, config: twinConfig(source, run.variant.interventions) });
        expect(JSON.stringify(run.log), run.variant.id).toBe(JSON.stringify(solo.log));
      }
      // Order and company do not matter either.
      const reversed = runTwins(source, [...VARIANTS].reverse());
      for (const run of set.runs) expect(reversed.runs.find((r) => r.variant.id === run.variant.id)?.digest).toBe(run.digest);
      // Every twin heard the same person.
      for (const run of set.runs) {
        const human = run.log.filter((e) => e.type === 'impulse' && e.source === 'human');
        expect(JSON.stringify(human)).toBe(JSON.stringify((set.runs[0] as TwinRun).log.filter((e) => e.type === 'impulse' && e.source === 'human')));
      }
    }
  });

  it('refuses sources that are not the adaptive organism, with a reason', () => {
    const echo = recordingOf(runSession(config(1, { kind: 'echo' }), new TurnTaker({ phrase: () => A, seed: 1 }), 2000));
    expect(() => runTwins(echo, [V('original'), V('frozen-policy')])).toThrow(GhostError);
    expect(canCompare(echo)).toMatchObject({ ok: false });
    expect(canCompare(turnTaking(1, 2000))).toEqual({ ok: true });
    expect(canCompare(null)).toMatchObject({ ok: false });
  });
});

describe('acceptance 4: each intervention holds what it says and nothing else', () => {
  const source = turnTaking(5, 18000);
  const set = runTwins(source, VARIANTS);
  const run = (id: string): TwinRun => set.runs.find((r) => r.variant.id === id) as TwinRun;
  const priorsHeld = (s: AdaptiveSnapshot): boolean => CONTEXT_NAMES.every((c) => STRATEGY_NAMES.every((k) => (Number.isNaN(POLICY_PRIORS[c][k]) ? s.q[c][k] === null : s.q[c][k] === POLICY_PRIORS[c][k])));
  const outcomes = (r: TwinRun) => r.log.flatMap((e) => (e.type === 'trace' && e.trace.kind === 'outcome' ? [e.trace] : []));
  const usesTotal = (s: AdaptiveSnapshot): number => CONTEXT_NAMES.reduce((n, c) => n + STRATEGY_NAMES.reduce((m, k) => m + s.uses[c][k], 0), 0);

  it('the original learns: this session is one in which there is something to hold', () => {
    const s = snap(run('original'));
    expect(priorsHeld(s)).toBe(false);
    expect(outcomes(run('original')).some((o) => o.qBefore !== o.qAfter)).toBe(true);
    expect(s.conventions.length).toBeGreaterThan(0);
    expect(s.motifs.length).toBeGreaterThan(2);
    expect(s.frames.alternate).toBeGreaterThan(0.8);
    expect(usesTotal(s)).toBeGreaterThan(10);
    expect(s.latencyMean).not.toBe(TIMING.latencyMean);
    expect(s.interventions).toEqual({});
  });

  it('frozen policy: every strategy value is at its prior at the end, and was at every outcome on the way', () => {
    const r = run('frozen-policy');
    const s = snap(r);
    expect(priorsHeld(s)).toBe(true);
    const seen = outcomes(r);
    expect(seen.length).toBeGreaterThan(10);
    for (const o of seen) {
      expect(o.qAfter).toBe(o.qBefore);
      expect(o.qBefore).toBe(POLICY_PRIORS[o.context][o.strategy]);
    }
    for (const d of decisionsOf(r)) for (const o of d.options) expect(o.q).toBe(POLICY_PRIORS[d.context][o.strategy]);
    // …while the mechanisms it retains keep working:
    expect(seen.some((o) => o.reward > 0)).toBe(true); // rewards are still computed
    expect(s.conventions.length).toBeGreaterThan(0); // conventions still form
    expect(s.motifs.length).toBeGreaterThan(2); // memory still fills
    expect(s.motifs.some((m) => m.habituation > 0 || m.heard > 1)).toBe(true);
    expect(s.frames.alternate).toBeGreaterThan(0.8); // beliefs still move
    expect(usesTotal(s)).toBeGreaterThan(10); // exploration bonus still shrinks with use
    expect(s.latencyMean).not.toBe(TIMING.latencyMean); // timing still adapts
    expect(new Set(decisionsOf(r).map((d) => d.context)).size).toBeGreaterThan(1); // habituation still changes context
    expect(s.interventions).toEqual({ freezePolicyValues: true });
  });

  it('no convention learning: none is ever stored and `answer` is never a candidate; values and memory still move', () => {
    const r = run('no-conventions');
    const s = snap(r);
    expect(s.conventions).toEqual([]);
    expect(decisionsOf(r).every((d) => d.options.every((o) => o.strategy !== 'answer' || !o.available))).toBe(true);
    expect(decisionsOf(run('original')).some((d) => d.options.some((o) => o.strategy === 'answer' && o.available))).toBe(true);
    expect(r.log.every((e) => e.type !== 'trace' || e.trace.kind !== 'expect' || e.trace.predictionSource !== 'convention')).toBe(true);
    expect(priorsHeld(s)).toBe(false);
    expect(s.motifs.length).toBeGreaterThan(2);
  });

  it('innate repertoire: the motif store is exactly the two innate motifs, never reinforced; values still move', () => {
    const r = run('innate-repertoire');
    const s = snap(r);
    const born = snap(runTwins({ ...source, endTick: 1, inputs: [] }, [V('original')]).runs[0] as TwinRun).motifs;
    expect(s.motifs.map((m) => m.origin)).toEqual(['innate', 'innate']);
    expect(s.motifs.map((m) => m.shape)).toEqual(born.map((m) => m.shape));
    expect(s.motifs.every((m) => m.heard === 0 && m.played === 0 && m.habituation === 0)).toBe(true);
    expect(decisionsOf(r).every((d) => d.context !== 'saturated')).toBe(true);
    expect(priorsHeld(s)).toBe(false);
    expect(s.frames.alternate).toBeGreaterThan(0.8);
  });

  it('fixed frames: the belief is the prior throughout, evidence is traced as held; values and memory still move', () => {
    const r = run('fixed-frames');
    const s = snap(r);
    expect(s.frames).toEqual(FRAMES.prior);
    const updates = r.log.flatMap((e) => (e.type === 'trace' && e.trace.kind === 'frame' ? [e.trace] : []));
    expect(updates.length).toBeGreaterThan(10);
    expect(updates.every((u) => u.held === true && JSON.stringify(u.after) === JSON.stringify(u.before))).toBe(true);
    expect(decisionsOf(r).every((d) => JSON.stringify(d.frameBelief) === JSON.stringify(FRAMES.prior))).toBe(true);
    expect(priorsHeld(s)).toBe(false);
    expect(s.motifs.length).toBeGreaterThan(2);
    // The ordinary organism never marks an update as held.
    expect(run('original').log.every((e) => e.type !== 'trace' || e.trace.kind !== 'frame' || e.trace.held === undefined)).toBe(true);
  });

  it('perpetual stranger: everything carried between exchanges is at its starting value; the within-exchange machinery still runs', () => {
    const r = run('stranger');
    const s = snap(r);
    expect(priorsHeld(s)).toBe(true);
    expect(usesTotal(s)).toBe(0);
    expect(s.callValue).toBe(INITIATIVE.callValueInitial);
    expect(s.conventions).toEqual([]);
    expect(s.motifs.length).toBe(2);
    expect(s.frames).toEqual(FRAMES.prior);
    expect(s.latencyMean).toBe(TIMING.latencyMean);
    expect(s.latencySd).toBe(TIMING.latencySd);
    expect(s.beat).toBe(MOTOR.defaultBeat);
    expect(s.loudness).toBe(0.45);
    expect(r.notes.length).toBeGreaterThan(20);
    expect(new Set(decisionsOf(r).map((d) => d.chosen)).size).toBeGreaterThan(2);
    expect(Object.values(s.habit).some((h) => h > 0)).toBe(true); // recent-use penalty
    expect(r.log.some((e) => e.type === 'trace' && e.trace.kind === 'state' && e.trace.stamina < 0.95)).toBe(true); // tires
    expect(r.log.some((e) => e.type === 'trace' && e.trace.kind === 'state' && e.trace.threshold > 0.06)).toBe(true); // hearing adapts
  });

  it('the single switches not offered alone hold exactly their own state', () => {
    const lone = runTwins(source, [variantOf({ freezeUseCounts: true }), variantOf({ freezeCallValue: true }), variantOf({ freezeTiming: true })]);
    const [uses, call, timing] = lone.runs.map(snap) as [AdaptiveSnapshot, AdaptiveSnapshot, AdaptiveSnapshot];
    expect(usesTotal(uses)).toBe(0);
    expect(priorsHeld(uses)).toBe(false);
    expect(call.callValue).toBe(INITIATIVE.callValueInitial);
    expect(usesTotal(call)).toBeGreaterThan(10);
    expect([timing.latencyMean, timing.latencySd, timing.beat, timing.loudness]).toEqual([TIMING.latencyMean, TIMING.latencySd, MOTOR.defaultBeat, 0.45]);
    expect(timing.conventions.length).toBeGreaterThan(0);
    // Left alone for five minutes the ordinary organism's call value falls; the held one cannot.
    const quiet = runTwins(alone(5, 30000), [V('original'), variantOf({ freezeCallValue: true })]).runs.map(snap) as [AdaptiveSnapshot, AdaptiveSnapshot];
    expect(quiet[0].callValue).toBeLessThan(INITIATIVE.callValueInitial - 0.05);
    expect(quiet[1].callValue).toBe(INITIATIVE.callValueInitial);
  });

  it('redraw is the same organism with different dice: same innate motifs, same mechanisms, different behaviour', () => {
    const o = run('original');
    const r = run('redraw');
    const born = (id: string): unknown => snap(runTwins({ ...source, endTick: 1, inputs: [] }, [V(id)]).runs[0] as TwinRun).motifs.map((m) => m.shape);
    expect(born('redraw')).toEqual(born('original'));
    expect(r.digest).not.toBe(o.digest);
    expect(priorsHeld(snap(r))).toBe(false);
    expect(snap(r).conventions.length).toBeGreaterThan(0);
  });
});

describe('acceptance 5: a changed decision can be inspected', () => {
  it('repeats the organism\'s own selection exactly from the trace (self-check on every decision)', () => {
    let n = 0;
    for (const source of [turnTaking(1), wandering(2), alone(3)]) {
      for (const run of runTwins(source, [V('original'), V('fixed-frames')]).runs) {
        for (const d of decisionsOf(run)) {
          const again = selectFrom(d.options, d.draw);
          expect(again?.chosen).toBe(d.chosen);
          for (const o of d.options) if (o.available) expect(again?.probabilities.get(o.strategy)).toBe(o.probability);
          const nothing = localCounterfactual(d, []);
          expect(nothing.computable && nothing.selfCheck && !nothing.changed && nothing.shift === 0).toBe(true);
          n++;
        }
      }
    }
    expect(n).toBeGreaterThan(100);
  });

  it('records what every available alternative had proposed, and the dice positions', () => {
    const run = runTwins(turnTaking(1), [V('original')]).runs[0] as TwinRun;
    for (const d of decisionsOf(run)) {
      for (const o of d.options) {
        if (o.available) expect(Array.isArray(o.sites) && typeof o.detail === 'string').toBe(true);
        else expect(o.sites).toBeUndefined();
      }
      const chosen = d.options.find((o) => o.strategy === d.chosen);
      expect(chosen?.detail).toBe(d.detail);
      expect(chosen?.sites).toEqual(d.plan.map((p) => p.site));
      expect(Object.keys(d.rng ?? {}).sort()).toEqual(['encode', 'frame', 'initiative', 'motor', 'perception', 'policy', 'strategy']);
    }
    // Positions never decrease, and the policy stream advances by exactly one draw per selection.
    const ds = decisionsOf(run);
    for (let i = 1; i < ds.length; i++) expect((ds[i] as TraceDecision).rng?.policy).toBe(((ds[i - 1] as TraceDecision).rng?.policy ?? 0) + 1);
  });

  it('the local counterfactual and the frozen-policy twin agree about the first decision that changes', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const result = runComparison(turnTaking(seed), [V('original'), V('frozen-policy')]);
      const pair = result.pairs[0]!;
      const selection = pair.landmarks.find((l) => l.kind === 'selection');
      const firstFlip = result.sensitivity.points.find((p) => p.changed);
      if (!selection) {
        expect(firstFlip).toBeUndefined();
        continue;
      }
      // Until that decision the twins differ only in their strategy values, so
      // "the same decision with values at priors, same draw" (mode A) must be
      // exactly what the twin without learned values did (mode B).
      expect(firstFlip?.tick).toBe(selection.tick);
      const original = result.reference.decisions.find((d) => d.tick === selection.tick)!.trace;
      const twin = result.set.runs[1]!.decisions.find((d) => d.tick === selection.tick)!.trace;
      const local = localCounterfactual(original, ['values-at-priors']);
      if (!local.computable) throw new Error(local.reason);
      expect(local.changed).toBe(true);
      expect(local.counterfactual.strategy).toBe(twin.chosen);
      expect(local.counterfactual.sites).toEqual(twin.options.find((o) => o.strategy === twin.chosen)?.sites);
      expect(local.recorded.strategy).toBe(original.chosen);
      expect(local.draw).toBe(twin.draw);
      expect(local.why).toContain(twin.chosen);
      expect(local.limits.join(' ')).toMatch(/Local/);
      // …and the divergence is attributed, not assumed.
      expect(pair.attribution).toMatchObject({ sameDraw: true, samePolicyStream: true });
      expect(pair.attribution?.sufficientAlone).toContain('strategy values');
      const dice = pair.landmarks.find((l) => l.kind === 'dice');
      expect(!dice || dice.tick > selection.tick).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  it('each replacement changes only its own component, and says when it cannot be computed', () => {
    const run = runTwins(turnTaking(2, 18000), [V('original')]).runs[0] as TwinRun;
    const late = decisionsOf(run).filter((d) => d.options.some((o) => o.strategy === 'answer' && o.available)).pop() as TraceDecision;
    expect(late).toBeDefined();
    for (const r of REPLACEMENTS) {
      const out = localCounterfactual(late, [r]);
      if (!out.computable) throw new Error(out.reason);
      const total = out.options.reduce((s, o) => s + o.probability.counterfactual, 0);
      expect(total).toBeCloseTo(1, 12);
      if (r !== 'values-at-priors') for (const o of out.options) expect(o.value.counterfactual).toBe(o.value.recorded);
      if (r === 'without-answer') expect(out.options.find((o) => o.strategy === 'answer')?.available).toEqual({ recorded: true, counterfactual: false });
    }
    expect(localCounterfactual({ ...late, options: [] })).toMatchObject({ computable: false });
    const s = sensitivity(run.log);
    expect(s.decisions).toBe(run.decisions.length);
    expect(s.thirds.reduce((n, t) => n + t.decisions, 0)).toBe(s.decisions);
  });
});

describe('acceptance 6–7: divergence where there is something to diverge about, and none where there is not', () => {
  it('6 · against a turn-taking participant, holding strategy values changes what is played, and the first change is attributable', () => {
    const result = runComparison(turnTaking(1, 18000), [V('original'), V('frozen-policy'), V('redraw')]);
    const [frozen, redraw] = result.pairs as [typeof result.pairs[0], typeof result.pairs[0]];
    expect(isMeaningful(frozen)).toBe(true);
    const kinds = frozen.landmarks.map((l) => l.kind);
    // The causal chain appears in order: weighed differently → chose differently → sounded different.
    expect(kinds.indexOf('weighing')).toBeLessThan(kinds.indexOf('selection'));
    expect(kinds.indexOf('selection')).toBeLessThan(kinds.indexOf('audible'));
    expect(frozen.first?.kind).toBe('weighing');
    expect(frozen.phases.before).toBe(1);
    expect(frozen.passages.length).toBeGreaterThan(0);
    // Read against the control: re-rolling the dice alone moves the performance further.
    expect(isMeaningful(redraw)).toBe(true);
    expect(redraw.attribution?.sameDraw ?? false).toBe(false);
    expect(frozen.match.agreement as number).toBeGreaterThan(redraw.match.agreement as number);
  });

  it('7 · with nobody there, holding strategy values or conventions changes nothing that is played', () => {
    const result = runComparison(alone(1, 18000), [V('original'), V('frozen-policy'), V('no-conventions')]);
    const [frozen, conventions] = result.pairs as [typeof result.pairs[0], typeof result.pairs[0]];
    expect(result.reference.notes.length).toBeGreaterThan(5);
    expect(isMeaningful(frozen)).toBe(false);
    expect(frozen.match).toMatchObject({ agreement: 1, exactAgreement: 1, onlyA: 0, onlyB: 0 });
    expect(result.set.runs[1]!.digest).toBe(result.reference.digest);
    // Not "identical": its values did differ (unanswered calls are learned from); they never tipped a choice.
    expect(frozen.identical).toBe(false);
    expect(frozen.landmarks.map((l) => l.kind)).toEqual(['weighing']);
    // Conventions need another party: here the twin is the original in every recorded respect.
    expect(conventions.identical).toBe(true);
    expect(result.sensitivity.changed).toBe(0);
  });
});

describe('note matching', () => {
  const n = (tick: number, reed: number): Note => ({ tick, reed, site: reed, energy: 0.5, holdTicks: 0 });
  it('pairs identical, then nearby notes on the same reed, each once', () => {
    const a = [n(100, 5), n(200, 5), n(300, 7), n(400, 9)];
    const b = [n(100, 5), n(210, 5), n(300, 8), n(430, 9), n(500, 9)];
    const m = matchNotes(a, b, 15);
    expect(m.a.map((x) => x.kind)).toEqual(['exact', 'near', 'none', 'none']);
    expect(m.b.map((x) => x.kind)).toEqual(['exact', 'near', 'none', 'none', 'none']);
    expect(m).toMatchObject({ exact: 1, near: 1, onlyA: 2, onlyB: 3 });
    expect(m.agreement).toBeCloseTo(4 / 9, 12);
    expect(m.a[1]?.other).toBe(1);
  });
  it('never uses a note twice and prefers identity', () => {
    const m = matchNotes([n(100, 3), n(105, 3)], [n(105, 3)], 15);
    expect(m.a.map((x) => x.kind)).toEqual(['none', 'exact']);
    const repeated = matchNotes([n(100, 3), n(110, 3), n(120, 3)], [n(104, 3), n(114, 3)], 15);
    expect(repeated.near).toBe(2);
    expect(repeated.onlyA).toBe(1);
  });
  it('is symmetric in its counts and total for empty performances', () => {
    expect(matchNotes([], []).agreement).toBeNull();
    expect(matchNotes([n(1, 1)], []).agreement).toBe(0);
    const run = runTwins(turnTaking(3), [V('original'), V('stranger')]).runs as [TwinRun, TwinRun];
    const ab = matchNotes(run[0].notes, run[1].notes);
    const ba = matchNotes(run[1].notes, run[0].notes);
    expect([ab.exact, ab.near, ab.onlyA, ab.onlyB]).toEqual([ba.exact, ba.near, ba.onlyB, ba.onlyA]);
  });
});

describe('comparison recipe', () => {
  const source = { ...turnTaking(6, 9000) };
  source.annotations = { next: 2, marks: [{ id: 'm1', tick: 3000, note: 'it seemed to change its mind here' }] };
  const result = runComparison(source, [V('original'), V('frozen-policy'), V('stranger')]);
  const file = exportComparison(result, { exportedAt: '2026-12-19T00:00:00.000Z' });
  const text = stringifyComparison(file);

  it('identifies the source, the build, each configuration and each twin\'s behaviour', () => {
    expect(file.source).toMatchObject({ digest: source.digest, inputsDigest: inputsDigest(source.inputs), reproduced: true, seed: 6 });
    expect(file.exportedBy.sim.behaviour).toBeGreaterThan(0);
    expect(file.recipe.reference).toBe('original');
    expect(file.recipe.twins.map((t) => [t.id, t.interventions])).toEqual([
      ['original', {}],
      ['frozen-policy', { freezePolicyValues: true }],
      ['stranger', V('stranger').interventions],
    ]);
    expect(file.observations.twins.map((t) => t.digest)).toEqual(result.set.runs.map((r) => r.digest));
    expect(file.observations.twins[0]?.digest).toBe(source.digest);
    expect(file.derived.pairs.map((p) => p.b)).toEqual(['frozen-policy', 'stranger']);
    expect(file.derived.pairs[0]?.landmarks.length).toBeGreaterThan(0);
    expect(file.derived.marks[0]).toMatchObject({ id: 'm1', note: 'it seemed to change its mind here' });
    expect(Object.keys(file.derived.marks[0]!.around)).toEqual(['original', 'frozen-policy', 'stranger']);
    expect(file.caveats.join(' ')).toMatch(/Open loop/);
    expect(Object.keys(file.provenance)).toEqual(['source', 'recipe', 'observations', 'derived', 'caveats']);
  });

  it('is a recipe, not a copy: far smaller than the recording unless asked to embed it', () => {
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(file)));
    expect(text).not.toContain('"inputs":[');
    expect(file.source.recording).toBeUndefined();
    const embedded = stringifyComparison(exportComparison(result, { embed: true }));
    expect(embedded.length).toBeGreaterThan(text.length + JSON.stringify(source.inputs).length * 0.9);
    expect(parseRecording(JSON.stringify(JSON.parse(embedded).source.recording)).digest).toBe(source.digest);
  });

  it('can be re-made from the recording and the recipe, and notices when either is not the one named', () => {
    const again = verifyComparison(JSON.parse(text), source);
    expect(again.checks.filter((c) => !c.ok)).toEqual([]);
    expect(again.checks.length).toBeGreaterThanOrEqual(10);
    expect(verifyComparison(JSON.parse(text)).ok).toBe(false); // no recording supplied
    expect(verifyComparison(JSON.parse(stringifyComparison(exportComparison(result, { embed: true })))).ok).toBe(true);
    const other = verifyComparison(JSON.parse(text), turnTaking(5, 9000));
    expect(other.ok).toBe(false);
    expect(other.checks.find((c) => /behavioural digest/.test(c.name))?.ok).toBe(false);
    const tampered = JSON.parse(text);
    tampered.recipe.twins[1].interventions = { freezeFrames: true };
    expect(verifyComparison(tampered, source).checks.find((c) => c.name === 'twin frozen-policy behaves as recorded')?.ok).toBe(false);
    expect(verifyComparison({ format: 'something-else' }).ok).toBe(false);
  });

  it('needs two different variants', () => {
    expect(() => runComparison(source, [V('original')])).toThrow(/two/);
    expect(() => runComparison(source, [V('original'), V('original')])).toThrow(/twice/);
  });
});

describe('specimens: bundled examples of little or no effect', () => {
  const read = (name: string): Recording => parseRecording(readFileSync(new URL(`../specimens/${name}.json`, import.meta.url), 'utf8'));

  it('alone: with nobody playing, holding strategy values, conventions or the motif store changes no note', () => {
    const r = runComparison(read('alone'), [variantById('original')!, variantById('frozen-policy')!, variantById('no-conventions')!, variantById('innate-repertoire')!, variantById('redraw')!]);
    expect(r.set.sourceCheck.reproduced).toBe(true);
    expect(r.set.human.length).toBe(0);
    for (const c of r.pairs.slice(0, 3)) {
      expect(isMeaningful(c)).toBe(false);
      expect(c.match.agreement).toBe(1);
    }
    expect(r.pairs[1]!.identical).toBe(true);
    expect(r.sensitivity.changed).toBe(0);
    // The comparison is not simply unable to see differences: other dice give another performance.
    expect(isMeaningful(r.pairs[3]!)).toBe(true);
  });

  it('wanderer: convention learning changed no note in three minutes, while other variants clearly did', () => {
    const r = runComparison(read('wanderer'), [variantById('original')!, variantById('no-conventions')!, variantById('frozen-policy')!]);
    expect(r.set.sourceCheck.reproduced).toBe(true);
    expect(r.pairs[0]!.match.agreement).toBe(1);
    expect(isMeaningful(r.pairs[0]!)).toBe(false);
    expect(isMeaningful(r.pairs[1]!)).toBe(true);
  });
});
