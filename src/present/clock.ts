/**
 * The presentation clock: which logical tick the picture should show now.
 *
 * Four clocks meet in this application:
 *
 *   simulation ticks   advanced by the controller up to "now" on the transport
 *   the audio clock    AudioContext.currentTime — the transport's master; the
 *                      organism's notes are scheduled on it ≥ 120 ms ahead
 *   the output         what is leaving the speaker: the audio clock minus the
 *                      device's latency (reported by some browsers, guessed
 *                      at by none for Bluetooth with any reliability)
 *   animation frames   when a picture can be shown at all
 *
 * A note scheduled for audio time T is heard at T + latency. A picture drawn
 * from the audio clock therefore shows a consequence before it is heard. The
 * presentation clock is the audio clock moved back by the latency (reported
 * latency + the person's own calibration), so the picture of a sounding note
 * and its sound arrive together. Direct physical feedback — the glow under a
 * finger — does not go through this clock at all: it is drawn the frame the
 * pointer event arrives.
 *
 * The audio clock advances in steps (a render quantum at best, a whole
 * hardware buffer on some systems) and animation frames do not line up with
 * them, so the raw value judders. The clock runs a first-order loop instead:
 * it advances by frame time and is steered towards the audio clock, snapping
 * only when they disagree by more than `SNAP_TICKS` (a seek, a resume, a
 * change of rate).
 *
 * While time stands still (paused, an evaluator's manual clock) the picture
 * shows the simulation's own tick exactly: there is no sound to wait for,
 * and captures must be reproducible.
 *
 * Pure: every clock is passed in.
 */
import { TICK_HZ } from '../core/time';

export interface ClockInput {
  /** Is time running (live or replay)? */
  running: boolean;
  /** The transport's fractional tick for the present moment. */
  transportTick: number;
  /** The next tick the simulation will compute: nothing at or after it exists yet. */
  simTick: number;
  /** Playback rate (ticks advance at rate × 100 per second). */
  rate: number;
  /** Seconds between the audio clock and the ear: reported latency + calibration. May be negative only by calibration. */
  delaySeconds: number;
  /** A monotonic clock in milliseconds (performance.now). */
  nowMs: number;
}

export const SNAP_TICKS = 8;
const STEER = 0.12;

export class PresentationClock {
  private last = 0;
  private lastMs = 0;
  private wasRunning = false;
  /** Diagnostics: the last value returned and its distance behind the transport, in ticks. */
  tick = 0;
  lagTicks = 0;
  /** How many times the loop had to snap (a seek and a resume each count once). */
  snaps = 0;

  /** Forget continuity (the simulation was replaced). */
  reset(): void {
    this.wasRunning = false;
  }

  update(input: ClockInput): number {
    const ceiling = Math.max(0, input.simTick);
    if (!input.running) {
      this.wasRunning = false;
      this.tick = ceiling;
      this.lagTicks = 0;
      return ceiling;
    }
    const target = input.transportTick - input.delaySeconds * TICK_HZ * input.rate;
    let value: number;
    if (!this.wasRunning) {
      // Starting or resuming: continue from where the picture already was if that is nearby, so nothing replays.
      value = Math.abs(this.tick - target) <= SNAP_TICKS * 4 ? Math.min(this.tick, ceiling) : target;
      this.snaps++;
    } else {
      const predicted = this.last + ((input.nowMs - this.lastMs) / 1000) * TICK_HZ * input.rate;
      const error = target - predicted;
      if (Math.abs(error) > SNAP_TICKS) {
        value = target;
        this.snaps++;
      } else value = predicted + STEER * error;
      // Never run backwards while time runs: a consequence once shown stays shown.
      if (value < this.last && this.last - value < SNAP_TICKS) value = this.last;
    }
    value = Math.max(0, Math.min(value, ceiling));
    this.wasRunning = true;
    this.last = value;
    this.lastMs = input.nowMs;
    this.tick = value;
    this.lagTicks = input.transportTick - value;
    return value;
  }
}

/** What an AudioContext says about its own delay, and how much of it to believe. */
export interface LatencyReport {
  /** Seconds, as reported; null where the browser does not say. */
  base: number | null;
  output: number | null;
  /** The figure used: base + output, bounded. */
  seconds: number;
  /** `reported` when the browser gave an output latency; `partial` when only the base; `unknown` otherwise. */
  quality: 'reported' | 'partial' | 'unknown';
}

/** An output latency above this is not believed (some systems report a buffer size in the wrong unit, or a stale device). */
export const MAX_BELIEVED_LATENCY = 0.5;

export function latencyOf(ctx: { baseLatency?: number; outputLatency?: number } | null): LatencyReport {
  if (!ctx) return { base: null, output: null, seconds: 0, quality: 'unknown' };
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  const base = ok(ctx.baseLatency) ? ctx.baseLatency : null;
  const output = ok(ctx.outputLatency) && ctx.outputLatency > 0 ? ctx.outputLatency : null;
  const seconds = Math.min(MAX_BELIEVED_LATENCY, (base ?? 0) + (output ?? 0));
  return { base, output, seconds, quality: output !== null ? 'reported' : base !== null ? 'partial' : 'unknown' };
}
