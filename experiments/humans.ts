/**
 * Synthetic participants for behavioural experiments.
 *
 * These are *closed-loop*: like a person, they can hear the counterpart's
 * impulses and react to them. They are crude stand-ins used to probe the
 * organism's dynamics; they say nothing about how a human would feel.
 */
import { Rng } from '../src/core/rng';
import type { HumanInput, SimEvent } from '../src/core/simulation';
import type { Tick } from '../src/core/time';

export interface SyntheticHuman {
  act(tick: Tick, heard: readonly SimEvent[]): HumanInput[];
}

export interface PhraseSpec {
  reeds: number[];
  /** Inter-onset interval(s) in ticks. */
  ioi: number | number[];
  energy: number;
  /** Ticks each note is held. */
  hold?: number;
}

export interface TurnTakerOptions {
  /** The phrase to play on each turn (turn counts from 0). Return null to stay silent from then on. */
  phrase: (turn: number, tick: Tick) => PhraseSpec | null;
  startAt?: Tick;
  /** Pause after the counterpart falls silent before playing again. */
  replyDelay?: number;
  /** How long to wait for the counterpart before going again anyway. */
  patience?: number;
  /** From this turn on, start playing as soon as the counterpart starts (interrupting). */
  interruptFromTurn?: number;
  /** …until this turn (exclusive). */
  interruptUntilTurn?: number;
  /** Timing jitter in ticks (sd). */
  jitter?: number;
  seed?: number;
}

/** Plays a phrase, waits for the counterpart to answer and finish, plays again. */
export class TurnTaker implements SyntheticHuman {
  private queue: HumanInput[] = [];
  private turn = 0;
  private nextAt: Tick;
  private ownEnd: Tick = -1;
  private lastOrganismOnset: Tick = -1;
  private organismSinceOwn = false;
  private touch = 1;
  private done = false;
  private readonly rng: Rng;

  constructor(private readonly o: TurnTakerOptions) {
    this.nextAt = o.startAt ?? 100;
    this.rng = new Rng(o.seed ?? 1);
  }

  act(tick: Tick, heard: readonly SimEvent[]): HumanInput[] {
    for (const e of heard) {
      if (e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset') {
        this.lastOrganismOnset = tick;
        if (tick > this.ownEnd) {
          const interrupting =
            this.o.interruptFromTurn !== undefined &&
            this.turn >= this.o.interruptFromTurn &&
            this.turn < (this.o.interruptUntilTurn ?? Infinity);
          if (!this.organismSinceOwn && interrupting && this.nextAt === Infinity) this.nextAt = tick + 20;
          this.organismSinceOwn = true;
        }
      }
    }
    if (!this.done && this.queue.length === 0 && this.nextAt === Infinity && tick > this.ownEnd) {
      const quiet = tick - Math.max(this.lastOrganismOnset, this.ownEnd);
      if (this.organismSinceOwn && tick - this.lastOrganismOnset >= 70) this.nextAt = tick + (this.o.replyDelay ?? 40);
      else if (!this.organismSinceOwn && quiet >= (this.o.patience ?? 450)) this.nextAt = tick;
    }
    if (!this.done && tick >= this.nextAt && this.queue.length === 0) {
      const spec = this.o.phrase(this.turn, tick);
      this.nextAt = Infinity;
      if (!spec) this.done = true;
      else this.schedule(spec, tick);
    }
    const out: HumanInput[] = [];
    while (this.queue.length > 0 && (this.queue[0] as HumanInput).tick <= tick) out.push(this.queue.shift() as HumanInput);
    return out;
  }

  private schedule(spec: PhraseSpec, tick: Tick): void {
    let t = tick;
    const hold = spec.hold ?? 8;
    const events: HumanInput[] = [];
    spec.reeds.forEach((reed, i) => {
      if (i > 0) {
        const ioi = Array.isArray(spec.ioi) ? (spec.ioi[i - 1] as number) : spec.ioi;
        t += Math.max(6, Math.round(ioi + this.rng.normal() * (this.o.jitter ?? 0)));
      }
      const touch = this.touch++;
      events.push({ tick: t, kind: 'down', touch, reed, energy: spec.energy });
      events.push({ tick: t + hold, kind: 'up', touch, reed, energy: 0 });
    });
    events.sort((a, b) => a.tick - b.tick);
    this.queue = events;
    this.ownEnd = t + hold;
    this.organismSinceOwn = false;
    this.turn++;
  }
}

/** Ignores the counterpart entirely and plays random notes at random times. */
export class Wanderer implements SyntheticHuman {
  private readonly rng: Rng;
  private nextAt: Tick = 100;
  private touch = 1;
  private releases: HumanInput[] = [];
  constructor(
    private readonly reedCount: number,
    seed: number,
    private readonly meanGap = 60,
  ) {
    this.rng = new Rng(seed);
  }
  act(tick: Tick): HumanInput[] {
    const out: HumanInput[] = [];
    while (this.releases.length > 0 && (this.releases[0] as HumanInput).tick <= tick) out.push(this.releases.shift() as HumanInput);
    if (tick >= this.nextAt) {
      const touch = this.touch++;
      const reed = this.rng.int(0, this.reedCount - 1);
      out.push({ tick, kind: 'down', touch, reed, energy: this.rng.range(0.3, 0.7) });
      this.releases.push({ tick: tick + 8, kind: 'up', touch, reed, energy: 0 });
      this.nextAt = tick + Math.max(10, Math.round(-Math.log(1 - this.rng.next()) * this.meanGap));
    }
    return out;
  }
}

export class Nobody implements SyntheticHuman {
  act(): HumanInput[] {
    return [];
  }
}
