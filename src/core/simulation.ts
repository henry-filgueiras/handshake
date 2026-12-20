/**
 * The simulation: substrate + one counterpart + the human's timestamped
 * inputs, advanced one logical tick at a time.
 *
 * INVARIANTS
 *  - `step()` is the only thing that advances time. It reads no clock, no
 *    DOM, no `Math.random`. Given the same `SimConfig` and the same inputs it
 *    produces the same event log.
 *  - The counterpart sees only `Observation`s built here: impulses stripped
 *    of their source, plus the substrate's fields.
 *  - Presentation (audio, canvas, observatory) consumes the returned events
 *    and never writes back except through `enqueue`.
 */
import { createCounterpart, type CounterpartSpec } from '../agents/factory';
import type { TraceRecord } from '../agents/trace';
import { MOTOR_LEAD_TICKS, type Counterpart, type MotorCommand, type SensedImpulse } from '../agents/types';
import { createMapping, type FrameMapping, type MappingName } from './mapping';
import { Rng } from './rng';
import { DEFAULT_SUBSTRATE, Substrate } from './substrate';
import type { Tick } from './time';

export interface SimConfig {
  seed: number;
  siteCount: number;
  mapping: MappingName;
  counterpart: CounterpartSpec;
}

/** One human action, in the human's frame (reeds, not sites). */
export interface HumanInput {
  tick: Tick;
  kind: 'down' | 'up';
  /** Identifies a finger/pointer so its release can be paired with its press. */
  touch: number;
  reed: number;
  energy: number;
}

export type ImpulseSource = 'human' | 'organism';

export interface ImpulseEvent {
  type: 'impulse';
  tick: Tick;
  kind: 'onset' | 'release';
  site: number;
  reed: number;
  energy: number;
  source: ImpulseSource;
  /** Touch id (human) or command id (organism). */
  ref: number;
}

export interface CommandEvent {
  type: 'command';
  /** Tick at which the organism committed to the action. */
  tick: Tick;
  id: number;
  atTick: Tick;
  site: number;
  reed: number;
  energy: number;
  holdTicks: number;
}

export interface TraceEvent {
  type: 'trace';
  tick: Tick;
  trace: TraceRecord;
}

export type SimEvent = ImpulseEvent | CommandEvent | TraceEvent;

interface DueAction {
  atTick: Tick;
  kind: 'onset' | 'release';
  site: number;
  energy: number;
  hold: boolean;
  id: number;
}

function freezeDeep<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

export class Simulation {
  readonly config: SimConfig;
  readonly substrate: Substrate;
  readonly mapping: FrameMapping;
  readonly counterpart: Counterpart;
  /** Complete event history, in order. */
  readonly log: SimEvent[] = [];
  /** Every human input accepted so far, in order: the replayable record. */
  readonly inputs: HumanInput[] = [];

  private currentTick: Tick = 0;
  private pendingInputs: HumanInput[] = [];
  private due: DueAction[] = [];
  private readonly touchSites = new Map<number, number>();
  private nextCommandId = 1;

  constructor(config: SimConfig) {
    // A private, frozen copy: several simulations may be built from one
    // recording or one config object, and none may see another's changes.
    this.config = freezeDeep(JSON.parse(JSON.stringify(config)) as SimConfig);
    this.substrate = new Substrate({ ...DEFAULT_SUBSTRATE, siteCount: config.siteCount });
    this.mapping = createMapping(config.mapping, config.siteCount);
    this.counterpart = createCounterpart(config.counterpart, config.siteCount, new Rng(config.seed).fork('counterpart'));
  }

  /** The next tick `step()` will simulate. */
  get tick(): Tick {
    return this.currentTick;
  }

  /** Queue a human input. Inputs stamped in the past are moved to the next tick. */
  enqueue(input: HumanInput): void {
    const stamped = { ...input, tick: Math.max(input.tick, this.currentTick) };
    this.pendingInputs.push(stamped);
    this.inputs.push(stamped);
  }

  /** Advance one tick; returns the events produced during it. */
  step(): SimEvent[] {
    const tick = this.currentTick;
    const produced: SimEvent[] = [];
    const sensed: SensedImpulse[] = [];
    const impulse = (kind: 'onset' | 'release', site: number, energy: number, source: ImpulseSource, ref: number): void => {
      produced.push({ type: 'impulse', tick, kind, site, reed: this.mapping.toReed(site), energy, source, ref });
      sensed.push({ site, energy, kind });
    };

    // 1. The human's actions for this tick.
    if (this.pendingInputs.length > 0) {
      const rest: HumanInput[] = [];
      for (const input of this.pendingInputs) {
        if (input.tick > tick) {
          rest.push(input);
          continue;
        }
        if (input.kind === 'down') {
          const site = this.mapping.toSite(input.reed);
          this.touchSites.set(input.touch, site);
          this.substrate.excite(site, input.energy, true);
          impulse('onset', site, input.energy, 'human', input.touch);
        } else {
          const site = this.touchSites.get(input.touch);
          if (site === undefined) continue;
          this.touchSites.delete(input.touch);
          this.substrate.release(site);
          impulse('release', site, 0, 'human', input.touch);
        }
      }
      this.pendingInputs = rest;
    }

    // 2. The counterpart's previously committed actions that fall due now.
    if (this.due.length > 0) {
      const later: DueAction[] = [];
      for (const action of this.due) {
        if (action.atTick > tick) {
          later.push(action);
          continue;
        }
        if (action.kind === 'onset') {
          this.substrate.excite(action.site, action.energy, action.hold);
          impulse('onset', action.site, action.energy, 'organism', action.id);
        } else {
          this.substrate.release(action.site);
          impulse('release', action.site, 0, 'organism', action.id);
        }
      }
      this.due = later;
    }

    // 3. Physics.
    this.substrate.step(tick);

    // 4. The counterpart observes and may commit to future actions.
    const result = this.counterpart.step({
      tick,
      impulses: sensed,
      activation: this.substrate.activation,
      warmth: this.substrate.warmth,
    });
    for (const trace of result.traces) produced.push({ type: 'trace', tick, trace });
    for (const command of result.commands) this.accept(command, tick, produced);

    for (const e of produced) this.log.push(e);
    this.currentTick = tick + 1;
    return produced;
  }

  private accept(command: MotorCommand, tick: Tick, produced: SimEvent[]): void {
    if (command.atTick < tick + MOTOR_LEAD_TICKS) {
      throw new Error(`counterpart violated motor lead: command for ${command.atTick} issued at ${tick}`);
    }
    const site = Math.min(this.config.siteCount - 1, Math.max(0, Math.round(command.site)));
    const energy = Math.min(1, Math.max(0, command.energy));
    const id = this.nextCommandId++;
    const hold = command.holdTicks > 0;
    this.due.push({ atTick: command.atTick, kind: 'onset', site, energy, hold, id });
    if (hold) this.due.push({ atTick: command.atTick + command.holdTicks, kind: 'release', site, energy: 0, hold: false, id });
    produced.push({
      type: 'command',
      tick,
      id,
      atTick: command.atTick,
      site,
      reed: this.mapping.toReed(site),
      energy,
      holdTicks: command.holdTicks,
    });
  }

  /** Touch ids currently pressed (needed to let go of them when a recording is branched). */
  heldTouches(): number[] {
    return [...this.touchSites.keys()];
  }

  /** Run until `tick` (exclusive) without presentation. */
  runTo(tick: Tick): void {
    while (this.currentTick < tick) this.step();
  }
}

/** Extract the organism's motor commands from a log, e.g. to build a yoked control. */
export function commandsOf(log: readonly SimEvent[]): MotorCommand[] {
  const out: MotorCommand[] = [];
  for (const e of log) {
    if (e.type === 'command') out.push({ atTick: e.atTick, site: e.site, energy: e.energy, holdTicks: e.holdTicks });
  }
  return out;
}
