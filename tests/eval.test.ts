import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CounterpartSpec } from '../src/agents/factory';
import { behaviourDigest, parseRecording, recordingOf, replay } from '../src/core/recording';
import { commandsOf, Simulation } from '../src/core/simulation';
import { buildReport, phraseInputs, runProbe } from '../src/eval/api';
import { internals, observe, observedPhrases, transcript } from '../src/eval/metrics';
import { TurnTaker } from '../src/eval/participants';
import { config, runSession } from '../experiments/harness';

const PHRASES = [
  [8, 10, 12],
  [14, 11, 9, 11],
  [4, 6],
];
const turnTaker = (seed: number): TurnTaker =>
  new TurnTaker({ phrase: (turn) => ({ reeds: PHRASES[turn % PHRASES.length] as number[], ioi: 25, energy: 0.55 }), seed });
const yoked = (): CounterpartSpec => ({
  kind: 'yoked',
  script: commandsOf(replay(parseRecording(readFileSync('fixtures/convention-change.json', 'utf8'))).log),
});
const session = (seed: number, spec: CounterpartSpec, ticks = 9000) => runSession(config(seed, spec), turnTaker(seed), ticks);

describe('observable statistics', () => {
  it('use nothing a participant could not perceive: traces can be removed without changing them', () => {
    const sim = session(3, { kind: 'adaptive' });
    const perceptible = sim.log.filter((e) => e.type === 'impulse');
    expect(perceptible.length).toBeLessThan(sim.log.length);
    expect(observe(perceptible, 0, sim.tick)).toEqual(observe(sim.log, 0, sim.tick));
    expect(transcript(perceptible)).toEqual(transcript(sim.log));
  });

  it('describe the passive condition as silence', () => {
    const o = observe(session(1, { kind: 'passive' }).log);
    expect(o.other.notes).toBe(0);
    expect(o.responseRate).toBe(0);
    expect(o.echoRate).toBeNull();
  });

  it('describe the echo condition as exact, punctual copying', () => {
    const o = observe(session(1, { kind: 'echo' }).log);
    expect(o.echoRate).toBe(1);
    expect(o.meanNovelty).toBe(0);
    expect(o.latency?.sdSeconds).toBe(0);
    expect(o.other.distinctPhrases).toBe(PHRASES.length);
  });

  it('separate the organism from the echo: related but mostly not copied, and far more varied', () => {
    for (const seed of [1, 2, 3, 4]) {
      const o = observe(session(seed, { kind: 'adaptive' }, 18000).log);
      expect(o.echoRate as number).toBeLessThan(0.5);
      expect(o.relatedRate as number).toBeGreaterThan(0.6);
      expect(o.other.distinctPhrases).toBeGreaterThan(3 * PHRASES.length);
      expect(o.tempoRatio as number).toBeGreaterThan(0.8);
      expect(o.tempoRatio as number).toBeLessThan(1.25);
    }
  });

  it('segment phrases by silence for each party separately', () => {
    const sim = new Simulation(config(1, { kind: 'passive' }));
    for (const input of phraseInputs([3, 5, null, 7], 100, 1, 21).inputs) sim.enqueue(input);
    for (const input of phraseInputs([9], 400, 10, 21).inputs) sim.enqueue(input);
    sim.runTo(600);
    expect(observedPhrases(sim.log).map((p) => p.reeds)).toEqual([[3, 5, 7], [9]]);
  });
});

describe('scripted input', () => {
  it('places notes on exact ticks, treats null as a rest, and refuses reeds that do not exist', () => {
    const { inputs, endTick } = phraseInputs([3, null, 5], 1000, 7, 21, { interval: 0.5, hold: 0.2, energy: 0.4 });
    expect(inputs.map((i) => [i.tick, i.kind, i.touch])).toEqual([
      [1000, 'down', 7],
      [1020, 'up', 7],
      [1100, 'down', 9],
      [1120, 'up', 9],
    ]);
    expect(endTick).toBe(1150);
    expect(() => phraseInputs([21], 0, 1, 21)).toThrow();
  });

  it('queued ahead of time still makes a recording that replays to the same behaviour', () => {
    const sim = new Simulation(config(5, { kind: 'adaptive' }));
    // Enqueued out of chronological order, as an evaluator queuing a later phrase first might.
    for (const input of phraseInputs([8, 10, 12], 900, 20, 21).inputs) sim.enqueue(input);
    for (const input of phraseInputs([12, 10, 8], 100, 10, 21).inputs) sim.enqueue(input);
    sim.runTo(1800);
    const recording = recordingOf(sim);
    expect(recording.inputs.map((i) => i.tick)).toEqual([...recording.inputs.map((i) => i.tick)].sort((a, b) => a - b));
    expect(behaviourDigest(replay(recording).log)).toBe(recording.digest);
  });
});

describe('reports', () => {
  it('withhold the organism\'s internals while sealed', () => {
    const sim = session(2, { kind: 'adaptive' }, 3000);
    const open = buildReport(sim.log, 0, sim.tick, false);
    const sealed = buildReport(sim.log, 0, sim.tick, true);
    expect(sealed.internal).toBe('sealed');
    expect(JSON.stringify(sealed)).not.toMatch(/alternate|stamina|chose/);
    expect(sealed.observable).toEqual(open.observable);
    expect(open.internal && open.internal !== 'sealed' && open.internal.decisions.length).toBeGreaterThan(0);
  });

  it('have no internals to report for counterparts without any', () => {
    const sim = session(2, { kind: 'echo' }, 3000);
    expect(buildReport(sim.log, 0, sim.tick, false).internal).toBeNull();
    expect(internals(sim.log).decisions).toBe(0);
  });
});

describe('counterfactual probe', () => {
  const variants = { up: [8, 10, 12], down: [12, 10, 8], high: [15, 17, 19, 20] };

  it('does not disturb the recording it starts from', () => {
    const sim = session(4, { kind: 'adaptive' }, 3000);
    const base = recordingOf(sim);
    const before = JSON.stringify(base);
    runProbe(base, sim.tick, variants, { listen: 6 });
    expect(JSON.stringify(base)).toBe(before);
  });

  it('finds the organism and the echo sensitive to whether and what is played', () => {
    for (const spec of [{ kind: 'adaptive' }, { kind: 'echo' }] as CounterpartSpec[]) {
      const sim = session(4, spec, 3000);
      const probe = runProbe(recordingOf(sim), sim.tick, variants, { listen: 8 });
      expect(probe.sensitivity.toPlaying).toBe(1);
      expect(probe.sensitivity.toContent).toBeGreaterThan(0.6);
    }
  });

  it('finds a replay and an empty room insensitive, even where observation alone suggests responsiveness', () => {
    const replayed = session(4, yoked(), 6000);
    // To a participant who waits for it, the replay looks contingent…
    expect(observe(replayed.log).contingency as number).toBeGreaterThan(0.4);
    // …but intervention shows that nothing the participant does changes it.
    const probe = runProbe(recordingOf(replayed), replayed.tick, variants, { listen: 8 });
    expect(probe.sensitivity).toEqual({ toPlaying: 0, toContent: 0 });

    const empty = session(4, { kind: 'passive' }, 3000);
    expect(runProbe(recordingOf(empty), empty.tick, variants, { listen: 8 }).sensitivity).toEqual({ toPlaying: 0, toContent: 0 });
  });

  it('predicts exactly what the session then does when the same phrase is played', () => {
    const sim = session(6, { kind: 'adaptive' }, 3000);
    const now = sim.tick;
    const predicted = runProbe(recordingOf(sim), now, { up: variants.up }, { listen: 6 }).results.up;
    if (!predicted) throw new Error('probe returned no result');
    const { played: _played, ...expected } = predicted;
    for (const input of phraseInputs(variants.up, now, 5000, 21).inputs) sim.enqueue(input);
    sim.runTo(now + 75 + 600);
    expect(buildReport(sim.log, now, sim.tick, false)).toEqual(expected);
  });
});
