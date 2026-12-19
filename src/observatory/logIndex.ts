/**
 * An index over a simulation event log, built incrementally, so the timeline
 * and inspector can look things up by time and by id without rescanning.
 * It stores references to the log's own records — never copies or summaries.
 */
import type {
  TraceAccompany,
  TraceDecision,
  TraceExpectation,
  TraceFrame,
  TraceInterpret,
  TraceOutcome,
  TracePercept,
  TracePhrase,
  TraceState,
  TraceYield,
} from '../agents/trace';
import type { CommandEvent, ImpulseEvent, SimEvent } from '../core/simulation';
import type { Tick } from '../core/time';

export interface At<T> {
  tick: Tick;
  trace: T;
}

export class LogIndex {
  log: readonly SimEvent[] = [];
  private consumed = 0;

  impulses: ImpulseEvent[] = [];
  commands: CommandEvent[] = [];
  percepts: At<TracePercept>[] = [];
  phrases: At<TracePhrase>[] = [];
  interprets = new Map<number, At<TraceInterpret>>();
  decisions: At<TraceDecision>[] = [];
  expects = new Map<number, At<TraceExpectation>>();
  outcomes = new Map<number, At<TraceOutcome>>();
  yields: At<TraceYield>[] = [];
  frames: At<TraceFrame>[] = [];
  accompanies: At<TraceAccompany>[] = [];
  states: At<TraceState>[] = [];

  /** Point at a log (possibly a new one) and index whatever has not been seen yet. */
  sync(log: readonly SimEvent[]): void {
    if (log !== this.log || log.length < this.consumed) {
      this.log = log;
      this.consumed = 0;
      this.impulses = [];
      this.commands = [];
      this.percepts = [];
      this.phrases = [];
      this.interprets = new Map();
      this.decisions = [];
      this.expects = new Map();
      this.outcomes = new Map();
      this.yields = [];
      this.frames = [];
      this.accompanies = [];
      this.states = [];
    }
    for (let i = this.consumed; i < log.length; i++) {
      const e = log[i] as SimEvent;
      if (e.type === 'impulse') this.impulses.push(e);
      else if (e.type === 'command') this.commands.push(e);
      else {
        const t = e.trace;
        const tick = e.tick;
        switch (t.kind) {
          case 'percept':
            this.percepts.push({ tick, trace: t });
            break;
          case 'phrase':
            this.phrases.push({ tick, trace: t });
            break;
          case 'interpret':
            this.interprets.set(t.phraseId, { tick, trace: t });
            break;
          case 'decision':
            this.decisions.push({ tick, trace: t });
            break;
          case 'expect':
            this.expects.set(t.decisionId, { tick, trace: t });
            break;
          case 'outcome':
            this.outcomes.set(t.decisionId, { tick, trace: t });
            break;
          case 'yield':
            this.yields.push({ tick, trace: t });
            break;
          case 'frame':
            this.frames.push({ tick, trace: t });
            break;
          case 'accompany':
            this.accompanies.push({ tick, trace: t });
            break;
          case 'state':
            this.states.push({ tick, trace: t });
            break;
          case 'note':
            break;
        }
      }
    }
    this.consumed = log.length;
  }

  get endTick(): Tick {
    const last = this.log[this.log.length - 1];
    return last ? last.tick : 0;
  }
}

/** First index in a tick-sorted array whose tick is ≥ `tick`. */
export function lowerBound<T extends { tick: Tick }>(items: readonly T[], tick: Tick): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((items[mid] as T).tick < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
