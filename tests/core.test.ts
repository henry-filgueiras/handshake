import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOTOR_LEAD_TICKS } from '../src/agents/types';
import { createMapping, MAPPING_NAMES } from '../src/core/mapping';
import { behaviourDigest, parseRecording, recordingOf, replay } from '../src/core/recording';
import { Rng } from '../src/core/rng';
import { commandsOf, Simulation, type HumanInput } from '../src/core/simulation';
import { Substrate } from '../src/core/substrate';
import { config, runSession, SITES } from '../experiments/harness';
import { TurnTaker, Wanderer } from '../experiments/humans';

const motif = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };

describe('seeded randomness', () => {
  it('is reproducible and forks into independent streams', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
    const f1 = new Rng(42).fork('x');
    const f2 = new Rng(42).fork('y');
    expect(f1.next()).not.toBe(f2.next());
  });
});

describe('frame mappings', () => {
  it.each(MAPPING_NAMES)('%s is a bijection between reeds and sites', (name) => {
    const m = createMapping(name, SITES);
    const sites = new Set<number>();
    for (let reed = 0; reed < SITES; reed++) {
      sites.add(m.toSite(reed));
      expect(m.toReed(m.toSite(reed))).toBe(reed);
    }
    expect(sites.size).toBe(SITES);
  });
});

describe('substrate', () => {
  it('carries an excitation to neighbours, then comes to rest', () => {
    const s = new Substrate();
    s.excite(10, 1, false);
    let neighbourPeak = 0;
    for (let t = 0; t < 60; t++) {
      s.step(t);
      neighbourPeak = Math.max(neighbourPeak, Math.abs(s.displacement[12] as number));
    }
    expect(neighbourPeak).toBeGreaterThan(0.001);
    for (let t = 60; t < 3000; t++) s.step(t);
    expect(Math.max(...Array.from(s.displacement).map(Math.abs))).toBeLessThan(1e-4);
  });

  it('stays bounded under sustained heavy input', () => {
    const s = new Substrate();
    for (let t = 0; t < 20000; t++) {
      if (t % 5 === 0) s.excite(t % SITES, 1, true);
      s.step(t);
    }
    for (let i = 0; i < SITES; i++) {
      expect(Number.isFinite(s.displacement[i])).toBe(true);
      expect(Math.abs(s.displacement[i] as number)).toBeLessThan(50);
      expect(s.warmth[i]).toBeLessThanOrEqual(1);
    }
  });

  it('keeps warmth where playing happened and lets it fade', () => {
    const s = new Substrate();
    for (let k = 0; k < 4; k++) s.excite(5, 0.6, false);
    s.step(0);
    const warm = s.warmth[5] as number;
    expect(warm).toBeGreaterThan(0.4);
    for (let t = 1; t < 6000; t++) s.step(t);
    expect(s.warmth[5]).toBeLessThan(warm * 0.2);
  });
});

describe('simulation determinism', () => {
  it('produces identical behaviour for identical config and inputs', () => {
    const a = runSession(config(9), new TurnTaker({ phrase: () => motif, seed: 9 }), 6000);
    const b = runSession(config(9), new TurnTaker({ phrase: () => motif, seed: 9 }), 6000);
    expect(behaviourDigest(a.log)).toBe(behaviourDigest(b.log));
    expect(JSON.stringify(a.log)).toBe(JSON.stringify(b.log));
  });

  it('behaves differently under a different seed', () => {
    const a = runSession(config(1), new TurnTaker({ phrase: () => motif, seed: 1 }), 9000);
    const b = runSession(config(2), new TurnTaker({ phrase: () => motif, seed: 1 }), 9000);
    expect(behaviourDigest(a.log)).not.toBe(behaviourDigest(b.log));
  });

  it('never lets a counterpart act sooner than its motor lead', () => {
    const sim = runSession(config(4), new Wanderer(SITES, 4), 9000);
    for (const e of sim.log) if (e.type === 'command') expect(e.atTick - e.tick).toBeGreaterThanOrEqual(MOTOR_LEAD_TICKS);
  });
});

describe('recordings', () => {
  const original = runSession(config(6), new TurnTaker({ phrase: () => motif, seed: 6 }), 8000);
  const recording = recordingOf(original);

  it('survive serialisation and replay to the same behaviour', () => {
    const restored = parseRecording(JSON.stringify(recording));
    const again = replay(restored);
    expect(again.tick).toBe(original.tick);
    expect(behaviourDigest(again.log)).toBe(recording.digest);
  });

  it('reject foreign or future-versioned files', () => {
    expect(() => parseRecording('{"format":"other"}')).toThrow();
    expect(() => parseRecording(JSON.stringify({ ...recording, version: 99 }))).toThrow();
  });

  it('can be branched: same past, different future', () => {
    const at = 4000;
    const branch = replay(recording, at);
    const prefix = original.log.filter((e) => e.tick < at);
    expect(JSON.stringify(branch.log)).toBe(JSON.stringify(prefix));
    // From here the participant falls silent instead.
    branch.runTo(8000);
    expect(behaviourDigest(branch.log)).not.toBe(recording.digest);
    const organismAfter = (log: typeof original.log): number =>
      log.filter((e) => e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset' && e.tick >= at + 600).length;
    expect(organismAfter(branch.log)).toBeLessThan(organismAfter(original.log));
  });
});

describe('bundled fixtures', () => {
  const dir = new URL('../fixtures/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  it('exist', () => expect(files.length).toBeGreaterThanOrEqual(3));
  it.each(files)('%s still reproduces its recorded behaviour', (file) => {
    const recording = parseRecording(readFileSync(new URL(file, dir), 'utf8'));
    expect(behaviourDigest(replay(recording).log)).toBe(recording.digest);
  });
});

describe('control counterparts', () => {
  const inputsOf = (seed: number): HumanInput[] =>
    runSession(config(seed, { kind: 'passive' }), new TurnTaker({ phrase: () => motif, seed, patience: 300 }), 6000).inputs;
  const feed = (sim: Simulation, inputs: HumanInput[], until: number): Simulation => {
    let i = 0;
    while (sim.tick < until) {
      while (i < inputs.length && (inputs[i] as HumanInput).tick <= sim.tick) sim.enqueue(inputs[i++] as HumanInput);
      sim.step();
    }
    return sim;
  };
  const organismOnsets = (sim: Simulation): number[] =>
    sim.log.flatMap((e) => (e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset' ? [e.site] : []));

  it('passive never acts', () => {
    expect(organismOnsets(feed(new Simulation(config(3, { kind: 'passive' })), inputsOf(3), 6000))).toEqual([]);
  });

  it('echo returns exactly the notes it was given', () => {
    const inputs = inputsOf(3);
    const sim = feed(new Simulation(config(3, { kind: 'echo' })), inputs, 6400);
    const played = inputs.filter((i) => i.kind === 'down').map((i) => i.reed);
    expect(organismOnsets(sim)).toEqual(played);
  });

  it('yoked reproduces an earlier session whatever happens now', () => {
    const source = runSession(config(8), new TurnTaker({ phrase: () => motif, seed: 8 }), 6000);
    const script = commandsOf(source.log);
    expect(script.length).toBeGreaterThan(5);
    const silent = feed(new Simulation(config(1, { kind: 'yoked', script })), [], 6000);
    const busy = runSession(config(2, { kind: 'yoked', script }), new Wanderer(SITES, 5), 6000);
    expect(commandsOf(silent.log)).toEqual(script);
    expect(commandsOf(busy.log)).toEqual(script);
  });

  it('identical inputs yield different behaviour from each counterpart', () => {
    const inputs = inputsOf(5);
    const digests = (['passive', 'echo', 'adaptive'] as const).map((kind) =>
      behaviourDigest(feed(new Simulation(config(5, { kind })), inputs, 6000).log),
    );
    expect(new Set(digests).size).toBe(3);
  });
});
