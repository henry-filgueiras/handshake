/**
 * What a visual treatment of the instrument is given, and what it must
 * report. A treatment reads the scene (present/scene.ts) and the substrate's
 * fields; it never reads the simulation, the organism or the event log, and
 * it writes nothing back. Replacing one treatment with another cannot change
 * a recording.
 */
import type { Substrate } from '../core/substrate';
import type { Scene } from '../present/scene';
import type { Layout } from './geometry';

export type TreatmentName = 'afterimage' | 'classic';
export type QualityName = 'high' | 'medium' | 'low';

export interface LiveTouch {
  reed: number;
  along: number;
}

export interface FrameInput {
  scene: Scene;
  substrate: Substrate;
  /** The tick to show (the presentation clock's: what is being heard now). */
  tick: number;
  /** 0 = asleep (before the session begins) … 1 = awake. */
  wake: number;
  /** Seconds since page load, for idle breathing. Presentation only. */
  wallSeconds: number;
  hoverReed: number | null;
  /** Observatory overlay: the organism's attention centre, as a (fractional) reed. */
  attentionReed: number | null;
  /** Fingers on the instrument right now. Drawn the frame they arrive, not through the presentation clock. */
  touches: ReadonlyMap<number, LiveTouch>;
  /** Measured output level, 0…1, or null when there is no audio to measure. */
  level: number | null;
  reducedMotion: boolean;
  siteOfReed: (reed: number) => number;
}

export interface TreatmentStats {
  name: TreatmentName;
  /** e.g. "WebGL2 · ANGLE (Apple, Apple M3 Pro, …)" or "Canvas 2D". */
  backend: string;
  quality: QualityName | null;
  /** Internal pixels per CSS pixel. */
  pixelRatio: number;
  width: number;
  height: number;
  /** Is the colour buffer floating-point (headroom above white before tone mapping)? */
  hdr: boolean;
  /** Milliseconds of JavaScript spent building and submitting the last frames (mean). GPU time is not included: it cannot be read portably. */
  cpuMs: number;
  /** What was drawn in the last frame. */
  segments: number;
  sprites: number;
  sources: number;
  contextLosses: number;
}

export interface Treatment {
  readonly name: TreatmentName;
  layout: Layout;
  readonly pixelRatio: number;
  resize(dockRight: number): void;
  draw(frame: FrameInput): void;
  stats(): TreatmentStats;
  dispose(): void;
}
