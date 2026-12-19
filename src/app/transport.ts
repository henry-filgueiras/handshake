/**
 * Maps a real-time clock (the audio clock, in seconds) onto logical ticks.
 * This is the single place where wall time meets simulation time.
 */
import { TICK_HZ, type Tick } from '../core/time';

export class Transport {
  private anchorTick: Tick = 0;
  private anchorTime = 0;
  private rate = 1;

  constructor(private readonly clock: () => number) {}

  /** Declare that `tick` is happening now. */
  anchor(tick: Tick, rate = this.rate): void {
    this.anchorTick = tick;
    this.anchorTime = this.clock();
    this.rate = rate;
  }

  get speed(): number {
    return this.rate;
  }

  /** Fractional tick corresponding to the present moment. */
  tickNow(): number {
    return this.anchorTick + (this.clock() - this.anchorTime) * TICK_HZ * this.rate;
  }

  /** Clock time at which `tick` will occur. */
  timeOf(tick: Tick): number {
    return this.anchorTime + (tick - this.anchorTick) / (TICK_HZ * this.rate);
  }
}
