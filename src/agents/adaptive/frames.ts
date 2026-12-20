/**
 * Competing interpretations of what kind of interaction this is.
 *
 *   alternate — we take turns; the other waits for me and answers after.
 *   together  — we sound at once; overlapping is the convention.
 *   absent    — the other's activity (if any) is not addressed to me.
 *
 * The organism never commits to one. It keeps a belief over all three,
 * updates it with each piece of timing/content evidence, lets old evidence
 * leak away, and *samples* a frame from the belief whenever it must act —
 * so its behaviour hedges in proportion to its uncertainty.
 */
import type { Rng } from '../../core/rng';
import { FRAME_NAMES, type FrameBelief, type FrameName, type TraceFrame } from '../trace';
import { FRAMES, type FrameEvidence } from './params';

export class FrameBeliefs {
  belief: FrameBelief = { ...FRAMES.prior };

  /** `hold`: the `freezeFrames` intervention — evidence is traced but the belief does not move. */
  constructor(private readonly hold = false) {}

  update(evidence: FrameEvidence): TraceFrame {
    const before = { ...this.belief };
    const likelihood = FRAMES.likelihood[evidence];
    if (this.hold) return { kind: 'frame', evidence, likelihood: { ...likelihood }, before, after: { ...before }, held: true };
    const uniform = 1 / FRAME_NAMES.length;
    let total = 0;
    const next = { ...this.belief };
    for (const f of FRAME_NAMES) {
      const leaked = Math.pow(this.belief[f], 1 - FRAMES.leak) * Math.pow(uniform, FRAMES.leak);
      next[f] = leaked * likelihood[f];
      total += next[f];
    }
    // No interpretation is ever fully ruled out: a floor keeps each recoverable.
    let floored = 0;
    for (const f of FRAME_NAMES) {
      next[f] = Math.max(FRAMES.floor, next[f] / total);
      floored += next[f];
    }
    for (const f of FRAME_NAMES) next[f] /= floored;
    this.belief = next;
    return { kind: 'frame', evidence, likelihood: { ...likelihood }, before, after: { ...next } };
  }

  sample(rng: Rng): { frame: FrameName; draw: number } {
    const { index, draw } = rng.weighted(FRAME_NAMES.map((f) => this.belief[f]));
    return { frame: FRAME_NAMES[index] as FrameName, draw };
  }

  dominant(): FrameName {
    return FRAME_NAMES.reduce((a, b) => (this.belief[a] >= this.belief[b] ? a : b));
  }
}
