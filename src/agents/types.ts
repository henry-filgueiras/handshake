/**
 * The contract every counterpart implements.
 *
 * A counterpart is given only what the substrate carries: unlabelled impulses
 * and the ambient fields. It is never told who caused an impulse, where the
 * human's pointer is, what the human intends, or what any site sounds like.
 * It answers with motor commands that the simulation applies to the substrate
 * at their stated tick.
 */
import type { Tick } from '../core/time';
import type { TraceRecord } from './trace';

export type CounterpartKind = 'passive' | 'echo' | 'adaptive' | 'yoked';
export const COUNTERPART_KINDS: readonly CounterpartKind[] = ['passive', 'echo', 'adaptive', 'yoked'];

/**
 * Motor commitment horizon. A command must be issued at least this many ticks
 * before it takes effect; once issued it cannot be recalled. (This is also
 * what lets the audio layer schedule the organism's notes sample-accurately.)
 */
export const MOTOR_LEAD_TICKS = 12;

export interface SensedImpulse {
  readonly site: number;
  readonly energy: number;
  readonly kind: 'onset' | 'release';
}

export interface Observation {
  readonly tick: Tick;
  readonly impulses: readonly SensedImpulse[];
  /** Read-only views of the substrate's ambient fields. */
  readonly activation: Float32Array;
  readonly warmth: Float32Array;
}

export interface MotorCommand {
  atTick: Tick;
  site: number;
  energy: number;
  /** 0 = pluck and let go; >0 = sustain for this many ticks. */
  holdTicks: number;
}

export interface StepResult {
  commands: MotorCommand[];
  traces: TraceRecord[];
}

export interface Counterpart {
  readonly kind: CounterpartKind;
  step(observation: Observation): StepResult;
  /** A JSON-serialisable view of current internal state, for the observatory. */
  snapshot(): unknown;
}

/**
 * Efference copy: remembers which impulses the counterpart itself commanded so
 * it can tell its own consequences from the other's. An impulse by the other
 * on the same site at the same tick is indistinguishable and is attributed to
 * self — a real perceptual limitation, not a bug.
 */
export class SelfMonitor {
  private pending: { tick: Tick; site: number; kind: 'onset' | 'release' }[] = [];

  expect(command: MotorCommand): void {
    this.pending.push({ tick: command.atTick, site: command.site, kind: 'onset' });
    if (command.holdTicks > 0) {
      this.pending.push({ tick: command.atTick + command.holdTicks, site: command.site, kind: 'release' });
    }
  }

  /** Returns true (and consumes the expectation) if this impulse is one's own. */
  claims(tick: Tick, impulse: SensedImpulse): boolean {
    const i = this.pending.findIndex((p) => p.tick === tick && p.site === impulse.site && p.kind === impulse.kind);
    if (i >= 0) this.pending.splice(i, 1);
    // Drop stale expectations defensively (should not occur).
    if (this.pending.length > 64) this.pending = this.pending.filter((p) => p.tick >= tick);
    return i >= 0;
  }
}
