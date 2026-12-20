/**
 * How loud a note is at a moment, as a number in [0, 1]: a closed-form model
 * of the envelopes in `src/audio/engine.ts`, so that "sounding energy" can be
 * drawn at any tick (after a seek, on a manual clock, with no audio at all)
 * without analysing sound to recover what the simulation already knows.
 *
 * It mirrors the engine's time constants; it is not measured from the output.
 * The reverb tail and the limiter are not modelled. If the voices are
 * re-tuned, re-tune this (tests/present.test.ts pins the shape, not the
 * engine's numbers).
 */
import { TICK_HZ, type Tick } from '../core/time';
import type { SceneNote } from './scene';

/** Seconds a pluck is treated as held: the engine never cuts an attack shorter. */
const MIN_HOLD = { human: 0.05, organism: 0.14 } as const;

export function releaseTau(who: 'human' | 'organism', high: number): number {
  return who === 'human' ? 0.35 + 0.75 * (1 - high) : 0.45 + 0.7 * (1 - high);
}

/**
 * Level of `note` at fractional tick `t`, relative to a full-energy note of
 * the same performer. Zero before the onset.
 */
export function noteLevel(note: SceneNote, t: number, reedCount: number): number {
  const age = (t - note.onTick) / TICK_HZ;
  if (age < 0) return 0;
  const high = note.reed / Math.max(1, reedCount - 1);
  const peak = 0.3 + 0.7 * note.energy;
  const human = note.who === 'human';
  const attack = human ? 0.004 : 0.028 + 0.03 * (1 - high);
  const sustain = human ? 0.5 : 0.6;
  const settle = human ? 0.3 : 0.5;
  const body = (a: number): number => (a < attack ? a / attack : sustain + (1 - sustain) * Math.exp(-(a - attack) / settle));
  const held = note.offTick === null ? Infinity : Math.max(MIN_HOLD[note.who], (note.offTick - note.onTick) / TICK_HZ);
  if (age <= held) return peak * body(age);
  return peak * body(held) * Math.exp(-(age - held) / releaseTau(note.who, high));
}

/** The last tick at which a released note is still worth drawing as sound (level above ~0.5 %). */
export function soundingUntil(note: SceneNote, reedCount: number): Tick {
  if (note.offTick === null) return Infinity;
  const high = note.reed / Math.max(1, reedCount - 1);
  return note.offTick + Math.ceil((MIN_HOLD[note.who] + 5.3 * releaseTau(note.who, high)) * TICK_HZ);
}
