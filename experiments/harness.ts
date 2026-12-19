import type { CounterpartSpec } from '../src/agents/factory';
import type { ContextName, FrameBelief, StrategyName, TraceDecision, TraceOutcome } from '../src/agents/trace';
import { Simulation, type SimConfig, type SimEvent } from '../src/core/simulation';
import type { Tick } from '../src/core/time';
import type { SyntheticHuman } from './humans';

export const SITES = 21;

export function config(seed: number, counterpart: CounterpartSpec = { kind: 'adaptive' }): SimConfig {
  return { seed, siteCount: SITES, mapping: 'identity', counterpart };
}

/** Run a closed-loop session: the synthetic human hears each tick's events before acting on the next. */
export function runSession(cfg: SimConfig, human: SyntheticHuman, ticks: Tick): Simulation {
  const sim = new Simulation(cfg);
  let heard: SimEvent[] = [];
  while (sim.tick < ticks) {
    for (const input of human.act(sim.tick, heard)) sim.enqueue(input);
    heard = sim.step();
  }
  return sim;
}

export interface Summary {
  humanNotes: number;
  organismNotes: number;
  decisions: TraceDecision[];
  outcomes: TraceOutcome[];
  strategyCounts: Partial<Record<StrategyName, number>>;
  contextCounts: Partial<Record<ContextName, number>>;
  initiatives: number;
  yields: number;
  accompaniments: number;
  finalFrames: FrameBelief | null;
  replyRate: number;
  meanReward: number;
}

export function summarise(log: readonly SimEvent[], from: Tick = 0, to: Tick = Infinity): Summary {
  const s: Summary = {
    humanNotes: 0,
    organismNotes: 0,
    decisions: [],
    outcomes: [],
    strategyCounts: {},
    contextCounts: {},
    initiatives: 0,
    yields: 0,
    accompaniments: 0,
    finalFrames: null,
    replyRate: 0,
    meanReward: 0,
  };
  for (const e of log) {
    if (e.tick < from || e.tick >= to) continue;
    if (e.type === 'impulse' && e.kind === 'onset') {
      if (e.source === 'human') s.humanNotes++;
      else s.organismNotes++;
    } else if (e.type === 'trace') {
      const t = e.trace;
      if (t.kind === 'decision') {
        s.decisions.push(t);
        s.strategyCounts[t.chosen] = (s.strategyCounts[t.chosen] ?? 0) + 1;
        s.contextCounts[t.context] = (s.contextCounts[t.context] ?? 0) + 1;
        if (t.trigger === 'initiative') s.initiatives++;
      } else if (t.kind === 'outcome') s.outcomes.push(t);
      else if (t.kind === 'yield' && t.yielded) s.yields++;
      else if (t.kind === 'accompany') s.accompaniments++;
      else if (t.kind === 'state') s.finalFrames = t.frames;
    }
  }
  if (s.outcomes.length > 0) {
    s.replyRate = s.outcomes.filter((o) => o.replied).length / s.outcomes.length;
    s.meanReward = s.outcomes.reduce((a, o) => a + o.reward, 0) / s.outcomes.length;
  }
  return s;
}

export const fmtFrames = (f: FrameBelief | null): string =>
  f ? `alt ${f.alternate.toFixed(2)} tog ${f.together.toFixed(2)} abs ${f.absent.toFixed(2)}` : '—';

export const fmtCounts = (c: Partial<Record<string, number>>): string =>
  Object.entries(c)
    .sort((a, b) => (b[1] as number) - (a[1] as number))
    .map(([k, v]) => `${k}:${v}`)
    .join(' ');
