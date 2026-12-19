/**
 * Behavioural experiments across seeds, with synthetic closed-loop
 * participants. These establish properties of the organism's dynamics. They
 * do not, and cannot, establish anything about how a person experiences it.
 */
import { describe, expect, it } from 'vitest';
import type { AdaptiveSnapshot } from '../src/agents/adaptive/organism';
import { MEMORY } from '../src/agents/adaptive/params';
import type { StrategyName } from '../src/agents/trace';
import { config, runSession, summarise, SITES } from '../experiments/harness';
import { Nobody, TurnTaker, Wanderer, type PhraseSpec } from '../experiments/humans';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const MIN = 6000;
const A: PhraseSpec = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const B: PhraseSpec = { reeds: [14, 11, 11, 9], ioi: [22, 44, 22], energy: 0.5 };
const count = <T>(items: T[], pred: (x: T) => boolean): number => items.filter(pred).length;
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('left alone', () => {
  const runs = SEEDS.map((seed) => runSession(config(seed), new Nobody(), 10 * MIN));
  it('acts on its own, sparsely', () => {
    for (const sim of runs) {
      const s = summarise(sim.log);
      expect(s.organismNotes).toBeGreaterThan(5);
      expect(s.organismNotes).toBeLessThan(10 * 30); // well under a note every two seconds
    }
  });
  it('quietens but never withdraws for good', () => {
    const early = mean(runs.map((sim) => summarise(sim.log, 0, 2 * MIN).organismNotes));
    const late = mean(runs.map((sim) => summarise(sim.log, 6 * MIN, 10 * MIN).organismNotes / 2));
    expect(late).toBeLessThan(early);
    expect(count(runs, (sim) => summarise(sim.log, 6 * MIN, 10 * MIN).organismNotes > 0)).toBe(SEEDS.length);
  });
  it('comes to believe nobody is there', () => {
    for (const sim of runs) expect(summarise(sim.log).finalFrames?.absent).toBeGreaterThan(0.8);
  });
});

describe('a repeated motif with regular timing', () => {
  const runs = SEEDS.map((seed) => runSession(config(seed), new TurnTaker({ phrase: () => A, seed }), 3 * MIN));
  it('settles into turn-taking', () => {
    for (const sim of runs) expect(summarise(sim.log).finalFrames?.alternate).toBeGreaterThan(0.8);
  });
  it('does not imitate endlessly: habituation moves it to other strategies', () => {
    for (const sim of runs) {
      const s = summarise(sim.log);
      const total = s.decisions.length;
      expect((s.strategyCounts.mirror ?? 0) / total).toBeLessThan(0.35);
      expect(Object.keys(s.strategyCounts).length).toBeGreaterThanOrEqual(4);
      expect((s.strategyCounts.rest ?? 0) / total).toBeLessThan(0.3);
    }
  });
  it('does not collapse to a fixed point: consecutive replies differ', () => {
    for (const sim of runs) {
      const plans = summarise(sim.log, MIN).decisions.map((d) => d.plan.map((n) => n.site).join(','));
      const repeats = count(plans.slice(1), (p, ) => p === plans[plans.indexOf(p) - 1]);
      expect(repeats / plans.length).toBeLessThan(0.5);
      expect(new Set(plans).size).toBeGreaterThan(4);
    }
  });
  it('learns conventions and a prediction of when the participant replies', () => {
    for (const sim of runs) {
      const snap = sim.counterpart.snapshot() as AdaptiveSnapshot;
      expect(snap.conventions.length).toBeGreaterThan(1);
      expect(snap.latencySd).toBeLessThan(80); // tighter than the initial guess
      expect(snap.motifs.length).toBeLessThanOrEqual(MEMORY.capacity);
    }
  });
});

describe('novel versus familiar material', () => {
  it('imitates what is new and varies what is familiar', () => {
    const tally = (context: string): Partial<Record<StrategyName, number>> => {
      const out: Partial<Record<StrategyName, number>> = {};
      for (const seed of SEEDS) {
        let n = seed * 7919;
        const next = (): number => (n = (n * 1103515245 + 12345) % 2147483648) / 2147483648;
        const novel = runSession(
          config(seed),
          new TurnTaker({
            phrase: () => ({ reeds: Array.from({ length: 2 + Math.floor(next() * 4) }, () => Math.floor(next() * SITES)), ioi: 20 + Math.floor(next() * 40), energy: 0.5 }),
            seed,
          }),
          3 * MIN,
        );
        const familiar = runSession(config(seed), new TurnTaker({ phrase: () => A, seed }), 3 * MIN);
        for (const sim of [novel, familiar]) {
          for (const d of summarise(sim.log).decisions) if (d.context === context) out[d.chosen] = (out[d.chosen] ?? 0) + 1;
        }
      }
      return out;
    };
    const novel = tally('novel');
    const saturated = tally('saturated');
    const share = (t: Partial<Record<StrategyName, number>>, s: StrategyName): number =>
      (t[s] ?? 0) / Object.values(t).reduce((a, b) => a + (b ?? 0), 0);
    const others = (Object.keys(novel) as StrategyName[]).filter((k) => k !== 'mirror');
    for (const k of others) expect(share(novel, 'mirror')).toBeGreaterThan(share(novel, k));
    expect(share(novel, 'mirror')).toBeGreaterThan(share(saturated, 'mirror') * 2);
    expect(share(saturated, 'vary') + share(saturated, 'extend') + share(saturated, 'offer')).toBeGreaterThan(0.4);
  });
});

describe('history changes outcomes', () => {
  it('answers the same phrase differently after different pasts', () => {
    let different = 0;
    for (const seed of SEEDS) {
      // Same seed, same final phrase A; one past is ten turns of A, the other ten turns of B.
      const pastA = runSession(config(seed), new TurnTaker({ phrase: () => A, seed }), 2 * MIN);
      const pastB = runSession(config(seed), new TurnTaker({ phrase: (t) => (t < 10 ? B : A), seed }), 2 * MIN);
      const lastA = summarise(pastA.log).decisions.filter((d) => d.trigger === 'phrase').at(-1);
      const lastB = summarise(pastB.log).decisions.filter((d) => d.trigger === 'phrase').at(-1);
      const qa = (pastA.counterpart.snapshot() as AdaptiveSnapshot).q;
      const qb = (pastB.counterpart.snapshot() as AdaptiveSnapshot).q;
      expect(JSON.stringify(qa)).not.toBe(JSON.stringify(qb));
      if (lastA && lastB && JSON.stringify(lastA.options.map((o) => o.probability.toFixed(3))) !== JSON.stringify(lastB.options.map((o) => o.probability.toFixed(3)))) different++;
    }
    expect(different).toBe(SEEDS.length);
  });
});

describe('regular versus irregular timing', () => {
  it('enters on the participant’s pulse: reply delay scales with their tempo', () => {
    const entryDelay = (ioi: number): number => {
      const delays: number[] = [];
      for (const seed of SEEDS) {
        const sim = runSession(config(seed), new TurnTaker({ phrase: () => ({ ...A, ioi }), seed }), 2 * MIN);
        for (const d of summarise(sim.log).decisions) {
          if (d.trigger !== 'phrase' || d.plan.length === 0 || d.phraseId === null) continue;
          const phrase = sim.log.find((e) => e.type === 'trace' && e.trace.kind === 'phrase' && e.trace.phraseId === d.phraseId);
          if (phrase?.type === 'trace' && phrase.trace.kind === 'phrase') delays.push(d.plan[0]!.atTick - phrase.trace.notes.at(-1)!.tick);
        }
      }
      return mean(delays);
    };
    const fast = entryDelay(18);
    const slow = entryDelay(55);
    expect(slow).toBeGreaterThan(fast * 1.5); // not a fixed timer
  });
  it('against an irregular participant who ignores it, stays restrained', () => {
    for (const seed of SEEDS) {
      const s = summarise(runSession(config(seed), new Wanderer(SITES, seed), 3 * MIN).log);
      expect(s.organismNotes).toBeLessThan(s.humanNotes * 0.6);
      expect(s.finalFrames?.alternate).toBeLessThan(0.5);
    }
  });
});

describe('interruption after a learned turn-taking pattern', () => {
  const runs = SEEDS.map((seed) => {
    const sim = runSession(config(seed), new TurnTaker({ phrase: () => A, interruptFromTurn: 8, interruptUntilTurn: 14, seed }), 4 * MIN);
    let turn = 0;
    let t8 = 0;
    let t14 = 0;
    for (const e of sim.log) {
      if (e.type === 'trace' && e.trace.kind === 'phrase' && e.trace.who === 'other') {
        turn++;
        if (turn === 8) t8 = e.tick;
        if (turn === 14) t14 = e.tick;
      }
    }
    return { sim, t8, t14 };
  });
  it('shifts belief toward playing together, and sometimes gives way mid-phrase', () => {
    const before = mean(runs.map((r) => summarise(r.sim.log, 0, r.t8).finalFrames?.together ?? 0));
    const during = mean(runs.map((r) => summarise(r.sim.log, 0, r.t14).finalFrames?.together ?? 0));
    expect(during).toBeGreaterThan(before + 0.3);
    expect(runs.reduce((n, r) => n + summarise(r.sim.log, r.t8, r.t14).yields, 0)).toBeGreaterThan(SEEDS.length);
  });
  it('recovers turn-taking once the participant waits again', () => {
    expect(count(runs, (r) => (summarise(r.sim.log).finalFrames?.alternate ?? 0) > 0.5)).toBeGreaterThanOrEqual(SEEDS.length - 2);
  });
  it('is changed by the episode: values differ from an uninterrupted session', () => {
    for (const seed of SEEDS.slice(0, 4)) {
      const plain = runSession(config(seed), new TurnTaker({ phrase: () => A, seed }), 4 * MIN);
      const r = runs[SEEDS.indexOf(seed)]!;
      expect(JSON.stringify((plain.counterpart.snapshot() as AdaptiveSnapshot).q)).not.toBe(
        JSON.stringify((r.sim.counterpart.snapshot() as AdaptiveSnapshot).q),
      );
    }
  });
});

describe('silence after an established exchange', () => {
  const runs = SEEDS.map((seed) => {
    const sim = runSession(config(seed), new TurnTaker({ phrase: (t) => (t < 10 ? A : null), seed }), 6 * MIN);
    let stop = 0;
    for (const e of sim.log) if (e.type === 'impulse' && e.source === 'human') stop = e.tick;
    return { sim, stop };
  });
  it('calls out, then calls less, and comes to believe the participant has gone', () => {
    let firstMinute = 0;
    let laterPerMinute = 0;
    for (const { sim, stop } of runs) {
      const first = summarise(sim.log, stop, stop + MIN).initiatives;
      expect(first).toBeGreaterThan(0);
      firstMinute += first;
      laterPerMinute += summarise(sim.log, stop + MIN, stop + 5 * MIN).initiatives / 4;
      expect(summarise(sim.log).finalFrames?.absent).toBeGreaterThan(0.6);
    }
    // Per-seed minute counts are small and noisy; the claim is about the aggregate.
    expect(laterPerMinute).toBeLessThan(firstMinute * 0.75);
    expect(laterPerMinute).toBeGreaterThan(0);
  });
  it('brings back what it learned from the participant, minutes later', () => {
    const recalled = count(runs, ({ sim, stop }) =>
      summarise(sim.log, stop + 2 * MIN).decisions.some((d) => /recalled #\d+ \(other\)/.test(d.detail)),
    );
    expect(recalled).toBeGreaterThanOrEqual(SEEDS.length / 2);
  });
});

describe('a change of convention midway', () => {
  it('treats the new motif as new, then as familiar', () => {
    for (const seed of SEEDS) {
      const sim = runSession(config(seed), new TurnTaker({ phrase: (t) => (t < 10 ? A : B), seed }), 3 * MIN);
      const contexts = summarise(sim.log).decisions.filter((d) => d.trigger === 'phrase').map((d) => d.context);
      const firstNovelAfterStart = contexts.indexOf('novel', 3);
      expect(firstNovelAfterStart).toBeGreaterThan(0);
      expect(contexts.slice(firstNovelAfterStart + 1)).toContain('saturated');
    }
  });
});

describe('long sessions', () => {
  it('remain stable for an hour of simulated play', () => {
    const sim = runSession(
      config(21),
      new TurnTaker({ phrase: (t) => ({ reeds: [5 + (t % 7), 8 + (t % 5), 10 + (t % 3)], ioi: 28, energy: 0.5 }), seed: 21 }),
      60 * MIN,
    );
    const snap = sim.counterpart.snapshot() as AdaptiveSnapshot;
    expect(snap.stamina).toBeGreaterThanOrEqual(0);
    expect(snap.stamina).toBeLessThanOrEqual(1);
    expect(snap.motifs.length).toBeLessThanOrEqual(MEMORY.capacity);
    expect(snap.conventions.length).toBeLessThanOrEqual(MEMORY.conventionCapacity);
    expect(snap.frames.alternate + snap.frames.together + snap.frames.absent).toBeCloseTo(1, 6);
    const first = summarise(sim.log, 0, 10 * MIN).organismNotes;
    const last = summarise(sim.log, 50 * MIN).organismNotes;
    expect(last).toBeGreaterThan(first * 0.5);
    expect(last).toBeLessThan(first * 1.5);
  });
});
