/**
 * The logical simulation clock.
 *
 * INVARIANT: nothing inside `src/core` or `src/agents` ever reads wall-clock
 * time. All behaviour is a function of integer ticks, so a recording
 * (config + seed + timestamped inputs) reproduces every behavioural decision.
 */
export const TICK_HZ = 100;
export const TICK_SECONDS = 1 / TICK_HZ;

export type Tick = number;

export const secondsToTicks = (s: number): Tick => Math.round(s * TICK_HZ);
export const ticksToSeconds = (t: Tick): number => t / TICK_HZ;
