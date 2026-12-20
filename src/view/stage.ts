/**
 * The stage: owns the scene and the visual treatments, chooses between them,
 * and keeps the books (frame statistics, quality, fallbacks).
 *
 *   afterimage   WebGL2 (view/afterimage/). Reads the scene.
 *   classic      the original Canvas 2D drawing (view/renderer.ts), unchanged:
 *                the fallback where WebGL2 is missing or lost, and the control
 *                treatment for judging what the new one does to playing.
 *
 * Both are fed every event, so switching between them at any moment is a
 * change of picture and nothing else. Neither can reach the simulation.
 *
 * Two canvases are stacked: WebGL below, 2D above. The 2D canvas takes the
 * pointer in both treatments (hit-testing never changes with the picture) and
 * carries the evaluation overlay; under Afterimage it is otherwise clear.
 */
import type { SimEvent } from '../core/simulation';
import type { Substrate } from '../core/substrate';
import { TICK_HZ } from '../core/time';
import { Scene, type SceneCensus, type VisualPolicy } from '../present/scene';
import { AfterimageRenderer } from './afterimage/renderer';
import type { Tally } from './afterimage/display';
import type { Layout } from './geometry';
import { Renderer } from './renderer';
import type { FrameInput, LiveTouch, QualityName, TreatmentName, TreatmentStats } from './treatment';

export type QualitySetting = 'auto' | QualityName;
export type MotionSetting = 'auto' | 'full' | 'reduced';

export interface VisualSettings {
  treatment: TreatmentName;
  quality: QualitySetting;
  /** What is shown outside blind sessions. A blind session is always `experimental`. */
  policy: VisualPolicy;
  /** Added to the reported output latency, in milliseconds: positive shows the picture later. */
  calibrationMs: number;
  motion: MotionSetting;
}

export const DEFAULT_SETTINGS: VisualSettings = { treatment: 'afterimage', quality: 'auto', policy: 'theatrical', calibrationMs: 0, motion: 'auto' };
export const CALIBRATION_RANGE_MS = { min: -150, max: 400 } as const;
const STORAGE_KEY = 'handshake.visual.v1';
const ORDER: QualityName[] = ['high', 'medium', 'low'];
const FRAME_WINDOW = 240;
/** Adaptive quality: step down when the mean frame interval over the window exceeds this (below ~42 fps). */
const SLOW_FRAME_MS = 24;
const SLOW_FRAMES = 120;

/** Read settings: stored preferences, then the URL (which wins, and is not stored). */
export function loadSettings(search: string): { settings: VisualSettings; pinned: Partial<Record<keyof VisualSettings, true>> } {
  const settings = { ...DEFAULT_SETTINGS };
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<VisualSettings> | null;
    if (stored && typeof stored === 'object') Object.assign(settings, sanitise(stored));
  } catch {
    /* no storage, or nothing sensible in it */
  }
  const q = new URLSearchParams(search);
  const fromUrl = sanitise({
    treatment: (q.get('renderer') ?? undefined) as TreatmentName | undefined,
    quality: (q.get('quality') ?? undefined) as QualitySetting | undefined,
    policy: (q.get('visual') ?? undefined) as VisualPolicy | undefined,
    motion: (q.get('motion') ?? undefined) as MotionSetting | undefined,
    calibrationMs: q.has('avsync') ? Number(q.get('avsync')) : undefined,
  });
  Object.assign(settings, fromUrl);
  const pinned: Partial<Record<keyof VisualSettings, true>> = {};
  for (const key of Object.keys(fromUrl) as (keyof VisualSettings)[]) pinned[key] = true;
  return { settings, pinned };
}

function sanitise(raw: Partial<VisualSettings>): Partial<VisualSettings> {
  const out: Partial<VisualSettings> = {};
  if (raw.treatment === 'afterimage' || raw.treatment === 'classic') out.treatment = raw.treatment;
  if (raw.quality === 'auto' || raw.quality === 'high' || raw.quality === 'medium' || raw.quality === 'low') out.quality = raw.quality;
  if (raw.policy === 'theatrical' || raw.policy === 'experimental') out.policy = raw.policy;
  if (raw.motion === 'auto' || raw.motion === 'full' || raw.motion === 'reduced') out.motion = raw.motion;
  if (typeof raw.calibrationMs === 'number' && Number.isFinite(raw.calibrationMs)) out.calibrationMs = Math.max(CALIBRATION_RANGE_MS.min, Math.min(CALIBRATION_RANGE_MS.max, Math.round(raw.calibrationMs)));
  return out;
}

export interface StageFrame {
  substrate: Substrate;
  /** Presentation tick (what is being heard). */
  tick: number;
  /** The controller's tick: what the classic treatment has always drawn. */
  simTick: number;
  wake: number;
  wallSeconds: number;
  hoverReed: number | null;
  attentionReed: number | null;
  level: number | null;
  siteOfReed: (reed: number) => number;
}

export interface StageStats {
  treatment: TreatmentName;
  /** Why the requested treatment is not the one in use, if it is not. */
  fallback: string | null;
  renderer: TreatmentStats;
  settings: VisualSettings;
  /** The policy in force now (a blind session forces `experimental`). */
  policy: VisualPolicy;
  qualityInUse: QualityName | null;
  reducedMotion: boolean;
  frames: { count: number; meanMs: number; p95Ms: number; maxMs: number; fps: number; over33Ms: number };
  /** Automatic quality changes made so far, with the reason. */
  adaptations: string[];
  tally: Tally | null;
}

export class Stage {
  readonly scene = new Scene();
  settings: VisualSettings;
  fallback: string | null = null;
  private readonly classic: Renderer;
  private afterimage: AfterimageRenderer | null = null;
  private readonly touches = new Map<number, LiveTouch>();
  private readonly ctx2d: CanvasRenderingContext2D;
  private readonly intervals = new Float32Array(FRAME_WINDOW);
  private frameIndex = 0;
  private frameCount = 0;
  private lastFrameMs = 0;
  private slowRun = 0;
  private autoQuality: QualityName;
  private upgradeAt = 0;
  private upgrades = 0;
  private readonly adaptations: string[] = [];
  private dock = 0;
  private lostSince = 0;
  /** The treatment was chosen by name (address or interface), not merely defaulted to. */
  private asked = false;
  private readonly reduceQuery: MediaQueryList | null;
  private readonly frame: FrameInput;

  constructor(
    private readonly canvas2d: HTMLCanvasElement,
    private readonly canvasGl: HTMLCanvasElement,
    private readonly reedCount: number,
    settings: VisualSettings,
    private readonly pinned: Partial<Record<keyof VisualSettings, true>> = {},
  ) {
    this.settings = { ...settings };
    this.asked = pinned.treatment === true;
    this.classic = new Renderer(canvas2d, reedCount);
    this.ctx2d = canvas2d.getContext('2d') as CanvasRenderingContext2D;
    this.reduceQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    const small = Math.max(screen.width, screen.height) < 1000 && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.autoQuality = small ? 'medium' : 'high';
    this.frame = {
      scene: this.scene,
      substrate: null as unknown as Substrate,
      tick: 0,
      wake: 0,
      wallSeconds: 0,
      hoverReed: null,
      attentionReed: null,
      touches: this.touches,
      level: null,
      reducedMotion: false,
      siteOfReed: (reed) => reed,
    };
    this.apply();
  }

  // ----------------------------------------------------------- treatment ---

  get treatment(): TreatmentName {
    return this.settings.treatment === 'afterimage' && this.afterimage && !this.fallback ? 'afterimage' : 'classic';
  }

  private get quality(): QualityName {
    return this.settings.quality === 'auto' ? this.autoQuality : this.settings.quality;
  }

  /** Bring the canvases into line with the settings. */
  private apply(): void {
    if (this.settings.treatment === 'afterimage' && !this.afterimage && !this.fallback) {
      try {
        const made = new AfterimageRenderer(this.canvasGl, this.reedCount, this.quality);
        if (made.software && !this.asked) {
          // Without hardware acceleration every pass is computed on the CPU: the picture would be correct and
          // slow. The classic picture is the better instrument there, unless Afterimage is asked for by name.
          const backend = made.stats().backend;
          made.dispose();
          this.fallback = `WebGL is drawn in software here (${backend.replace('WebGL2 · ', '')}); using the classic treatment, which is faster without a GPU. Choosing Afterimage shows it anyway, at low quality`;
        } else {
          this.afterimage = made;
          if (made.software) this.autoQuality = 'low';
        }
      } catch (error) {
        this.fallback = `${error instanceof Error ? error.message : String(error)}; using the classic treatment`;
      }
    }
    const gl = this.treatment === 'afterimage';
    this.canvasGl.hidden = !gl;
    this.canvas2d.classList.toggle('overlay', gl);
    if (gl) this.afterimage?.setQuality(this.quality);
    this.resize(this.dock);
  }

  private save(): void {
    try {
      // What the URL pinned was asked for once; it does not become the stored preference.
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<VisualSettings> | null;
      const next: VisualSettings = { ...DEFAULT_SETTINGS, ...(stored ? sanitise(stored) : {}) };
      for (const key of Object.keys(this.settings) as (keyof VisualSettings)[]) if (!this.pinned[key]) Object.assign(next, { [key]: this.settings[key] });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* preferences are a convenience */
    }
  }

  /** Change a setting from the interface: it takes effect now and is remembered. */
  set<K extends keyof VisualSettings>(key: K, value: VisualSettings[K]): void {
    const clean = sanitise({ [key]: value } as Partial<VisualSettings>);
    if (!(key in clean)) return;
    delete this.pinned[key];
    this.settings = { ...this.settings, ...clean };
    if (key === 'treatment') this.asked = true;
    if (key === 'treatment' && value === 'afterimage' && this.fallback && this.lostSince === 0) {
      // Asked for again: try once more rather than insisting on an old failure.
      this.fallback = null;
    }
    if (key === 'quality') this.slowRun = 0;
    this.save();
    this.apply();
  }

  toggleTreatment(): TreatmentName {
    this.set('treatment', this.settings.treatment === 'afterimage' ? 'classic' : 'afterimage');
    return this.treatment;
  }

  get reducedMotion(): boolean {
    return this.settings.motion === 'reduced' || (this.settings.motion === 'auto' && this.reduceQuery?.matches === true);
  }

  // -------------------------------------------------------------- layout ---

  get layout(): Layout {
    return this.treatment === 'afterimage' ? (this.afterimage as AfterimageRenderer).layout : this.classic.layout;
  }

  /** Device pixels per CSS pixel of the 2D canvas (overlays are drawn on it). */
  get pixelRatio(): number {
    return this.classic.pixelRatio;
  }

  resize(dockRight: number): void {
    this.dock = dockRight;
    this.classic.resize(dockRight);
    this.afterimage?.resize(dockRight);
  }

  // --------------------------------------------------------------- scene ---

  ingest(events: readonly SimEvent[]): void {
    this.classic.ingest(events);
    this.scene.ingest(events);
  }

  /**
   * Show the instrument as a log has it at `tick` (new session, seek, return
   * from the Ghost comparison): the last minute, rebuilt, with nothing left
   * over from whatever was on screen before.
   */
  restore(log: readonly SimEvent[], tick: number, policy: VisualPolicy, siteOfReed: (reed: number) => number, toReed: (site: number) => number): void {
    this.classic.reset();
    this.classic.siteOfReed = siteOfReed;
    this.frame.siteOfReed = siteOfReed;
    const from = tick - 60 * TICK_HZ;
    this.classic.ingest(
      log.filter((e) => e.tick >= from && e.type === 'impulse'),
      true,
    );
    this.scene.toReed = toReed;
    this.scene.rebuild(log, tick, policy);
    this.touches.clear();
  }

  /** Empty the stage (the Ghost comparison feeds it its own notes). */
  clear(): void {
    this.classic.reset();
    this.scene.reset();
    this.touches.clear();
  }

  touchDown(id: number, reed: number, along: number): void {
    this.touches.set(id, { reed, along });
  }

  touchUp(id: number): void {
    this.touches.delete(id);
  }

  releaseTouches(): void {
    this.touches.clear();
  }

  // ---------------------------------------------------------------- draw ---

  draw(input: StageFrame, nowMs: number, countFrame = true): void {
    if (countFrame) this.measure(nowMs);
    const gl = this.afterimage;
    if (this.settings.treatment === 'afterimage' && gl && !this.fallback) {
      if (!gl.ready) {
        // A lost context usually comes back within a frame or two. If it does not, stop waiting.
        if (this.lostSince === 0) this.lostSince = nowMs;
        else if (nowMs - this.lostSince > 2500) {
          this.fallback = 'the WebGL context was lost and did not return; using the classic treatment';
          this.apply();
        }
      } else this.lostSince = 0;
    }
    this.scene.settle(Math.floor(input.simTick));
    if (this.treatment === 'afterimage') {
      const f = this.frame;
      f.substrate = input.substrate;
      f.tick = input.tick;
      f.wake = input.wake;
      f.wallSeconds = input.wallSeconds;
      f.hoverReed = input.hoverReed;
      f.attentionReed = input.attentionReed;
      f.level = input.level;
      f.reducedMotion = this.reducedMotion;
      f.siteOfReed = input.siteOfReed;
      (this.afterimage as AfterimageRenderer).draw(f);
      this.ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx2d.clearRect(0, 0, this.canvas2d.width, this.canvas2d.height);
    } else {
      this.classic.siteOfReed = input.siteOfReed;
      this.classic.draw(input.substrate, input.simTick, { wake: input.wake, wallSeconds: input.wallSeconds, hoverReed: input.hoverReed, attentionReed: input.attentionReed });
    }
  }

  private measure(nowMs: number): void {
    if (this.lastFrameMs > 0) {
      const dt = nowMs - this.lastFrameMs;
      // A gap of more than a second is a hidden tab or a debugger, not a frame.
      if (dt > 0 && dt < 1000) {
        this.intervals[this.frameIndex] = dt;
        this.frameIndex = (this.frameIndex + 1) % FRAME_WINDOW;
        this.frameCount++;
        this.adapt(dt, nowMs);
      }
    }
    this.lastFrameMs = nowMs;
  }

  /** Automatic quality: give up resolution and passes before giving up frames. */
  private adapt(dt: number, nowMs: number): void {
    if (this.settings.quality !== 'auto' || this.treatment !== 'afterimage') return;
    this.slowRun = dt > SLOW_FRAME_MS ? this.slowRun + 1 : Math.max(0, this.slowRun - 2);
    const at = ORDER.indexOf(this.autoQuality);
    if (this.slowRun >= SLOW_FRAMES && at < ORDER.length - 1) {
      this.autoQuality = ORDER[at + 1] as QualityName;
      this.adaptations.push(`→ ${this.autoQuality}: ${SLOW_FRAMES} frames mostly slower than ${SLOW_FRAME_MS} ms`);
      this.slowRun = 0;
      this.upgradeAt = nowMs + 30000;
      this.afterimage?.setQuality(this.autoQuality);
    } else if (this.upgradeAt > 0 && nowMs > this.upgradeAt && this.upgrades < 1 && at > 0 && this.slowRun === 0 && this.stats().frames.p95Ms < 14) {
      // One attempt to climb back, in case the slowness was something passing.
      this.autoQuality = ORDER[at - 1] as QualityName;
      this.adaptations.push(`→ ${this.autoQuality}: frames steady again after 30 s (one retry)`);
      this.upgrades++;
      this.upgradeAt = 0;
      this.afterimage?.setQuality(this.autoQuality);
    }
  }

  // --------------------------------------------------------- diagnostics ---

  census(tick: number): SceneCensus {
    return this.scene.census(tick);
  }

  stats(): StageStats {
    const n = Math.min(this.frameCount, FRAME_WINDOW);
    const sorted = Array.from(this.intervals.subarray(0, n)).sort((a, b) => a - b);
    const mean = n ? sorted.reduce((s, x) => s + x, 0) / n : 0;
    const gl = this.treatment === 'afterimage' ? (this.afterimage as AfterimageRenderer) : null;
    const renderer: TreatmentStats = gl
      ? gl.stats()
      : { name: 'classic', backend: 'Canvas 2D', quality: null, pixelRatio: this.classic.pixelRatio, width: this.canvas2d.width, height: this.canvas2d.height, hdr: false, cpuMs: 0, segments: 0, sprites: 0, sources: 0, contextLosses: 0 };
    return {
      treatment: this.treatment,
      fallback: this.fallback,
      renderer,
      settings: { ...this.settings },
      policy: this.scene.policy,
      qualityInUse: gl ? gl.quality : null,
      reducedMotion: this.reducedMotion,
      frames: {
        count: this.frameCount,
        meanMs: mean,
        p95Ms: n ? (sorted[Math.min(n - 1, Math.floor(n * 0.95))] as number) : 0,
        maxMs: n ? (sorted[n - 1] as number) : 0,
        fps: mean > 0 ? 1000 / mean : 0,
        over33Ms: sorted.filter((x) => x > 33.4).length,
      },
      adaptations: [...this.adaptations],
      tally: gl ? gl.tally() : null,
    };
  }

  /** Forget frame statistics (before a measurement). */
  resetStats(): void {
    this.frameCount = 0;
    this.frameIndex = 0;
    this.lastFrameMs = 0;
  }

  /** The picture as shown, both layers, as a canvas. Call in the same task as a draw: the WebGL buffer is not preserved between frames. */
  snapshot(maxWidth: number): HTMLCanvasElement {
    const source = this.canvas2d;
    const scale = Math.min(1, maxWidth / source.width);
    const out = document.createElement('canvas');
    out.width = Math.round(source.width * scale);
    out.height = Math.round(source.height * scale);
    const ctx = out.getContext('2d') as CanvasRenderingContext2D;
    if (this.treatment === 'afterimage') ctx.drawImage(this.canvasGl, 0, 0, out.width, out.height);
    ctx.drawImage(source, 0, 0, out.width, out.height);
    return out;
  }
}
