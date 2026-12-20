/**
 * Marks, audit exports, and the isolation properties that counterfactual
 * work will depend on: independent simulations do not affect each other, and
 * looking at a simulation does not change it.
 */
import { describe, expect, it } from 'vitest';
import type { CounterpartSpec } from '../src/agents/factory';
import { SessionController } from '../src/app/controller';
import { Transport } from '../src/app/transport';
import { addMark, annotateMark, emptyAnnotations, findMark, marksUpTo, normaliseMarkId, removeMark } from '../src/core/marks';
import { assess } from '../src/core/provenance';
import { behaviourDigest, parseRecording, recordingOf, RecordingError, replay } from '../src/core/recording';
import { commandsOf, Simulation, type HumanInput, type SimConfig, type SimEvent } from '../src/core/simulation';
import { buildReport, phraseInputs, runProbe } from '../src/eval/api';
import { buildAudit, stringifyAudit, stringifyRecording } from '../src/eval/audit';
import { internals, observe, transcript } from '../src/eval/metrics';
import { LogIndex } from '../src/observatory/logIndex';
import { config, runSession } from '../experiments/harness';
import { TurnTaker, Wanderer } from '../experiments/humans';

const motif = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const session = (seed: number, ticks = 5000, spec: CounterpartSpec = { kind: 'adaptive' }): Simulation =>
  runSession(config(seed, spec), new TurnTaker({ phrase: () => motif, seed }), ticks);

/** A controller on a clock that never moves: time advances only by explicit calls. */
function controllerFor(cfg: SimConfig): SessionController {
  const c = new SessionController(new Transport(() => 0), cfg);
  c.begin(cfg, { blind: false });
  c.pause();
  return c;
}
function play(c: SessionController, reeds: number[], listenTicks = 600): void {
  const { inputs, endTick } = phraseInputs(reeds, c.sim.tick, 1000 + c.sim.inputs.length, 21);
  c.inject(inputs);
  c.advanceManual(endTick - c.sim.tick + listenTicks);
}

describe('marks', () => {
  it('are numbered in order of creation and never reuse a number', () => {
    const store = emptyAnnotations();
    expect(addMark(store, 500)?.id).toBe('m1');
    expect(addMark(store, 100, '  earlier moment ')?.id).toBe('m2');
    expect(store.marks.map((m) => m.id)).toEqual(['m2', 'm1']); // kept in time order
    expect(findMark(store, '@m2')?.note).toBe('earlier moment');
    expect(removeMark(store, 'm2')).toBe(true);
    expect(addMark(store, 50)?.id).toBe('m3');
    expect(annotateMark(store, 3, 'x')?.note).toBe('x');
    expect(annotateMark(store, 'm3', '   ')?.note).toBeUndefined();
    expect(normaliseMarkId('@m17')).toBe('m17');
    expect(marksUpTo(store, 100).marks.map((m) => m.id)).toEqual(['m3']);
    expect(marksUpTo(store, 100).next).toBe(4);
  });

  it('do not change what the organism does, during the session or on replay', () => {
    const cfg = config(21);
    const plain = controllerFor(cfg);
    const marked = controllerFor(cfg);
    for (const [i, reeds] of [[8, 10, 12], [12, 10, 8], [5, 6, 7, 9]].entries()) {
      play(plain, reeds);
      marked.mark(`before phrase ${i}`);
      play(marked, reeds);
      marked.annotate(`m${i + 1}`, 'I thought it was waiting for me to finish.');
      marked.mark();
    }
    marked.unmark('m2');
    const a = plain.recording();
    const b = marked.recording();
    expect(b.annotations?.marks.length).toBe(5);
    expect(a.annotations).toBeUndefined();
    expect(b.digest).toBe(a.digest);
    expect(b.inputs).toEqual(a.inputs);
    expect(JSON.stringify(marked.sim.log)).toBe(JSON.stringify(plain.sim.log));
    expect(behaviourDigest(replay(parseRecording(JSON.stringify(b))).log)).toBe(a.digest);
  });

  it('survive export and import, keep their ids, and can be sought', () => {
    const c = controllerFor(config(22));
    play(c, [8, 10, 12]);
    const first = c.mark('It repeated something I played several minutes earlier.');
    play(c, [12, 10, 8]);
    c.mark();
    c.unmark('m2');
    play(c, [3, 4]);
    const third = c.mark('I interrupted an apparently substantial preparation.');
    c.end();
    const text = stringifyRecording(c.recording());

    const other = controllerFor(config(1));
    const assessment = other.load(parseRecording(text));
    expect(assessment.status).toBe('reproduced');
    expect(other.annotations.marks).toEqual(c.annotations.marks);
    expect(other.annotations.marks.map((m) => m.id)).toEqual(['m1', 'm3']);
    expect(other.seekMark('@m3')?.tick).toBe(third?.tick);
    expect(other.sim.tick).toBe(third?.tick);
    expect(other.mode).toBe('paused');
    // A mark made by the reviewer continues the numbering and is exported with the unchanged recording.
    other.seekMark('m1');
    expect(other.mark('auditor: agreed')?.id).toBe('m4');
    const again = other.recording();
    expect(again.digest).toBe(c.recording().digest);
    expect(again.annotations?.marks.map((m) => m.id)).toEqual(['m1', 'm4', 'm3']);
    expect(first?.tick).toBe(again.annotations?.marks[0]?.tick);
    expect(assess(parseRecording(JSON.stringify(again))).status).toBe('reproduced');
  });

  it('beyond a branch point are dropped from the branch, and numbering continues', () => {
    const c = controllerFor(config(23));
    play(c, [8, 10, 12]);
    c.mark('early');
    play(c, [8, 10, 12]);
    c.mark('late');
    c.end();
    c.seek(1000); // after 'early' (tick 675), before 'late'
    c.branch();
    expect(c.annotations.marks.map((m) => m.note)).toEqual(['early']);
    expect(c.mark()?.id).toBe('m3');
  });

  it('can be placed in a blind session and are not placed when there is no session', () => {
    const idle = new SessionController(new Transport(() => 0), config(1));
    expect(idle.mark()).toBeNull();
    const c = new SessionController(new Transport(() => 0), config(1));
    c.begin(config(1), { blind: true });
    expect(c.mark('something answered')?.id).toBe('m1');
  });
});

describe('opening recordings', () => {
  it('keeps a legacy recording exactly as it was when re-exported, adding only marks', () => {
    const { sim: _s, build: _b, ...rest } = recordingOf(session(7));
    const legacy = parseRecording(JSON.stringify({ ...rest, version: 1 }));
    const c = controllerFor(config(1));
    expect(c.load(legacy).status).toBe('legacy-reproduced');
    c.seek(1000);
    c.mark('noted');
    const out = c.recording();
    expect(out.version).toBe(1);
    expect(out.sim).toBeUndefined(); // provenance is not invented after the fact
    expect(out.annotations?.marks.length).toBe(1);
    expect({ ...out, annotations: undefined }).toEqual({ ...legacy, annotations: undefined });
  });

  it('opens an altered recording for exploratory replay and says so until it is branched', () => {
    const altered = parseRecording(JSON.stringify({ ...recordingOf(session(8)), digest: '00000000' }));
    const c = controllerFor(config(1));
    expect(c.load(altered)).toMatchObject({ status: 'digest-mismatch', exploratory: true });
    expect(c.provenance?.exploratory).toBe(true);
    c.seek(2000);
    expect(c.sim.tick).toBe(2000); // still inspectable
    c.branch();
    expect(c.provenance).toBeNull(); // a branch is a new session made here
  });

  it('refuses a recording made on an instrument of another size', () => {
    const small = recordingOf(new Simulation({ seed: 1, siteCount: 13, mapping: 'identity', counterpart: { kind: 'echo' } }));
    expect(() => controllerFor(config(1)).load(parseRecording(JSON.stringify(small)))).toThrow(RecordingError);
  });
});

describe('audit export', () => {
  const sim = session(9, 9000);
  const recording = recordingOf(sim, { label: 'audit test' }, { next: 3, marks: [{ id: 'm1', tick: 1200, note: 'here' }, { id: 'm2', tick: 6000 }] });
  const audit = buildAudit(recording, { exportedAt: '2026-12-19T00:00:00.000Z' });
  const text = stringifyAudit(audit);

  it('is valid JSON that reads back to the same content', () => {
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(audit)));
    expect(text.split('\n').length).toBeGreaterThan(audit.regenerated.events.length); // one event per line
  });

  it('carries the authoritative recording unchanged, and is itself importable', () => {
    expect(audit.recording).toEqual(recording);
    const imported = parseRecording(text);
    expect(imported).toEqual(recording);
    expect(assess(imported).status).toBe('reproduced');
  });

  it('states identity, clock, digest and verification status', () => {
    expect(audit.verification).toMatchObject({ status: 'reproduced', digest: { recorded: recording.digest, replayed: recording.digest, match: true } });
    expect(audit.session.clock).toMatchObject({ tickHz: 100, endTick: 9000, durationSeconds: 90 });
    expect(audit.session).toMatchObject({ counterpart: 'adaptive', seed: 9, label: 'audit test' });
    expect(audit.exportedBy.sim).toEqual(recording.sim);
    expect(Object.keys(audit.provenance).sort()).toEqual(['marks', 'recording', 'regenerated', 'session', 'summary', 'verification']);
  });

  it('contains every impulse and command, and the decision traces, in simulation order', () => {
    const count = (type: string): number => sim.log.filter((e) => (e.type === 'trace' ? e.trace.kind : e.type) === type).length;
    expect(audit.regenerated.counts.impulse).toBe(count('impulse'));
    expect(audit.regenerated.counts.command).toBe(count('command'));
    expect(audit.regenerated.counts.decision).toBe(count('decision'));
    expect(audit.regenerated.counts.decision).toBeGreaterThan(5);
    expect(audit.regenerated.omitted).toEqual({ state: count('state'), percept: count('percept') });
    const ticks = audit.regenerated.events.map((e) => e.t);
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
    const all = buildAudit(recording, { traces: 'all' });
    expect(all.regenerated.events.length).toBe(sim.log.length);
    expect(buildAudit(recording, { traces: 'none' }).regenerated.events.every((e) => e.type !== 'trace')).toBe(true);
  });

  it('gives each mark its note verbatim and derived context beside it', () => {
    expect(audit.marks.map((m) => [m.id, m.atSeconds, m.note])).toEqual([['m1', 12, 'here'], ['m2', 60, undefined]]);
    expect(audit.marks[0]?.around).toMatch(/you\s+8 10 12/);
    expect(audit.marks[1]?.nearestDecision?.decisionId).toBeGreaterThan(0);
  });

  it('summaries agree with the metrics computed directly', () => {
    const { pairs: _pairs, ...observable } = observe(sim.log, 0, sim.tick);
    expect(audit.summary.observable).toEqual(observable);
    expect(audit.summary.internal).toEqual(internals(sim.log, 0, sim.tick));
    expect(audit.summary.transcript).toBe(transcript(sim.log, 0, sim.tick, 2000));
  });

  it('labels the regenerated part as not the recorded session when the digest does not match', () => {
    const wrong = buildAudit({ ...recording, digest: '00000000' });
    expect(wrong.verification.exploratory).toBe(true);
    expect(wrong.regenerated.basis).toMatch(/does NOT match/);
    expect(wrong.recording.digest).toBe('00000000'); // the authoritative part is not corrected
  });

  it('writes non-finite numbers explicitly instead of as null', () => {
    const odd = { ...audit, summary: { ...audit.summary, transcript: 'x' }, regenerated: { ...audit.regenerated, events: [{ t: 0, s: 0, type: 'trace', kind: 'outcome', latencyTicks: -Infinity } as never] } };
    expect(stringifyAudit(odd)).toContain('"latencyTicks":"-Infinity"');
  });

  it('is an explicit, larger thing than a recording', () => {
    expect(stringifyRecording(recording).length * 5).toBeLessThan(text.length);
  });
});

describe('isolation between simulations', () => {
  const inputsOf = (seed: number, ticks: number): HumanInput[] => runSession(config(seed, { kind: 'passive' }), new Wanderer(21, seed), ticks).inputs;
  const feed = (sim: Simulation, inputs: readonly HumanInput[], cursor: number): number => {
    while (cursor < inputs.length && (inputs[cursor] as HumanInput).tick <= sim.tick) sim.enqueue(inputs[cursor++] as HumanInput);
    return cursor;
  };
  const solo = (cfg: SimConfig, inputs: readonly HumanInput[], ticks: number): string => {
    const sim = new Simulation(cfg);
    let cursor = 0;
    while (sim.tick < ticks) {
      cursor = feed(sim, inputs, cursor);
      sim.step();
    }
    return JSON.stringify(sim.log);
  };

  it('two simulations with the same seed and inputs behave identically when stepped interleaved', () => {
    const inputs = inputsOf(31, 6000);
    const a = new Simulation(config(31));
    const b = new Simulation(config(31));
    let ca = 0;
    let cb = 0;
    // Uneven interleaving: a runs ahead in bursts, b catches up, each fed from the same stream.
    while (a.tick < 6000 || b.tick < 6000) {
      for (let k = 0; k < 7 && a.tick < 6000; k++) {
        ca = feed(a, inputs, ca);
        a.step();
      }
      for (let k = 0; k < 3 && b.tick < 6000; k++) {
        cb = feed(b, inputs, cb);
        b.step();
      }
    }
    expect(JSON.stringify(a.log)).toBe(JSON.stringify(b.log));
    expect(JSON.stringify(a.log)).toBe(solo(config(31), inputs, 6000));
    expect(JSON.stringify(a.counterpart.snapshot())).toBe(JSON.stringify(b.counterpart.snapshot()));
  });

  it('several different simulations sharing one input stream each behave as they would alone', () => {
    const inputs = inputsOf(32, 5000);
    const yoke = commandsOf(session(3, 5000).log);
    const configs: SimConfig[] = [
      config(1),
      config(2),
      { ...config(1), mapping: 'scatter' },
      config(1, { kind: 'echo' }),
      config(1, { kind: 'yoked', script: yoke }),
      config(1, { kind: 'passive' }),
    ];
    const sims = configs.map((cfg) => new Simulation(cfg));
    const cursors = sims.map(() => 0);
    for (let tick = 0; tick < 5000; tick++) {
      sims.forEach((sim, i) => {
        cursors[i] = feed(sim, inputs, cursors[i] as number);
        sim.step();
      });
    }
    sims.forEach((sim, i) => expect(JSON.stringify(sim.log), `instance ${i}`).toBe(solo(configs[i] as SimConfig, inputs, 5000)));
    // Same seed and inputs, different mapping: genuinely different sessions, not copies.
    expect(JSON.stringify(sims[0]?.log)).not.toBe(JSON.stringify(sims[2]?.log));
  });

  it('a simulation keeps its own copy of its configuration', () => {
    const script = commandsOf(session(3, 3000).log);
    const cfg: SimConfig = { ...config(4), counterpart: { kind: 'yoked', script } };
    const before = solo(cfg, [], 3000);
    const sim = new Simulation(cfg);
    script.length = 0; // the caller mutates what it passed in
    cfg.seed = 99;
    sim.runTo(3000);
    expect(JSON.stringify(sim.log)).toBe(before);
    expect(sim.config.seed).toBe(4);
    expect(() => ((sim.config as { seed: number }).seed = 5)).toThrow();
  });

  it('replays of one recording do not share state with each other or with the recording', () => {
    const recording = recordingOf(session(5, 4000));
    const frozen = JSON.stringify(recording);
    const a = replay(recording, 2000);
    const b = replay(recording, 2000);
    for (const input of phraseInputs([15, 17, 19], 2000, 9000, 21).inputs) a.enqueue(input);
    a.runTo(4000);
    b.runTo(4000);
    expect(behaviourDigest(a.log)).not.toBe(behaviourDigest(b.log));
    expect(JSON.stringify(recording)).toBe(frozen);
    expect(behaviourDigest(replay(recording).log)).toBe(recording.digest);
  });
});

describe('observation does not change the observed', () => {
  it('snapshots, indexes, reports, probes, audits and marks leave behaviour and traces untouched', () => {
    const cfg = config(41);
    const human = (): TurnTaker => new TurnTaker({ phrase: (t) => ({ reeds: [[8, 10, 12], [14, 11, 9]][t % 2] as number[], ioi: 25, energy: 0.55 }), seed: 41 });
    const quiet = runSession(cfg, human(), 6000);

    const watched = new Simulation(cfg);
    const person = human();
    const index = new LogIndex();
    let heard: SimEvent[] = [];
    while (watched.tick < 6000) {
      for (const input of person.act(watched.tick, heard)) watched.enqueue(input);
      heard = watched.step();
      // Everything a diagnostic view or evaluator does, far more often than they do it.
      const snapshot = watched.counterpart.snapshot() as { motifs?: { strength: number }[]; frames?: Record<string, number> };
      if (snapshot.motifs?.[0]) snapshot.motifs[0].strength = 1e9; // a careless consumer scribbling on what it was given
      if (snapshot.frames) snapshot.frames.alternate = -1;
      if (watched.tick % 50 === 0) {
        index.sync(watched.log);
        observe(watched.log, 0, watched.tick);
        internals(watched.log);
        transcript(watched.log);
        buildReport(watched.log, Math.max(0, watched.tick - 600), watched.tick, false);
      }
      if (watched.tick % 1500 === 0) {
        const now = recordingOf(watched);
        runProbe(now, watched.tick, { up: [8, 10, 12], down: [12, 10, 8] }, { listen: 4 });
        buildAudit(now, { traces: 'all' });
      }
    }
    expect(JSON.stringify(watched.log)).toBe(JSON.stringify(quiet.log));
    expect(JSON.stringify(watched.counterpart.snapshot())).toBe(JSON.stringify(quiet.counterpart.snapshot()));
  });

  it('seeking, stepping and reviewing through the controller reproduce the same session', () => {
    const cfg = config(42);
    const straight = controllerFor(cfg);
    const wandering = controllerFor(cfg);
    for (const reeds of [[8, 10, 12], [12, 10, 8], [4, 6, 9, 11]]) {
      play(straight, reeds);
      play(wandering, reeds);
      // Review in the middle of a live session: seek back, step about, look, come back to the end.
      const end = wandering.sim.tick;
      wandering.seek(Math.floor(end / 2));
      for (let i = 0; i < 20; i++) wandering.stepOnce();
      wandering.sim.counterpart.snapshot();
      wandering.seek(end);
      wandering.play();
      wandering.pause();
    }
    expect(wandering.recording().digest).toBe(straight.recording().digest);
    expect(wandering.recording().inputs).toEqual(straight.recording().inputs);
  });
});
