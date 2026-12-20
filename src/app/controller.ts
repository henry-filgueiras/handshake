/**
 * Session lifecycle: owns the current Simulation and decides how it advances
 * (live, replaying a recording, paused), and how sessions begin, end, are
 * sought through and branched. Presentation attaches as listeners.
 *
 *   live    — human input is accepted and recorded
 *   replay  — inputs come from `source`; any human input branches into live
 *   paused  — time stands still; state can be inspected, sought, stepped
 */
import type { CounterpartSpec } from '../agents/factory';
import { addMark, annotateMark, emptyAnnotations, findMark, marksUpTo, removeMark, type Annotations, type Mark } from '../core/marks';
import { assess, type Assessment } from '../core/provenance';
import { behaviourDigest, cloneAnnotations, recordingOf, RecordingError, replay, type Recording } from '../core/recording';
import { Simulation, type HumanInput, type SimConfig, type SimEvent } from '../core/simulation';
import type { Tick } from '../core/time';
import type { Transport } from './transport';

export type Mode = 'idle' | 'live' | 'replay' | 'paused';

export interface SessionListener {
  /** Events produced while time advances audibly/visibly. */
  events?(events: readonly SimEvent[], controller: SessionController): void;
  /** The simulation object was replaced (new session, seek, load). */
  reset?(controller: SessionController): void;
  mode?(mode: Mode, controller: SessionController): void;
  /** Marks were added, edited, removed or replaced. Never implies the simulation changed. */
  marks?(controller: SessionController): void;
}

/** The JavaScript engine, for a recording's metadata (helps explain a cross-engine digest mismatch). */
function engineName(): string | undefined {
  const nav = (globalThis as { navigator?: { userAgent?: string } }).navigator;
  if (nav?.userAgent) return nav.userAgent.slice(0, 300);
  const proc = (globalThis as { process?: { version?: string } }).process;
  return proc?.version ? `node ${proc.version}` : undefined;
}

/** If the page stalls for longer than this many ticks, time is dropped rather than replayed in a burst. */
const MAX_CATCH_UP_TICKS = 30;

export class SessionController {
  sim: Simulation;
  mode: Mode = 'idle';
  /** True while the participant must not learn which counterpart this is. */
  blind = false;
  ended = false;
  /** The recording being followed in replay / the frozen original after seeking or ending. */
  source: Recording | null = null;
  branchedFrom: Recording['meta']['branchedFrom'];
  /**
   * True while time is being advanced faster than it can be heard (evaluator
   * fast-forward). Listeners should update state but make no sound.
   */
  fastForward = false;
  /** Exponential average of simulation cost, microseconds per tick. */
  simMicrosPerTick = 0;
  /**
   * Marked moments of the current session (core/marks.ts). Held beside the
   * simulation, never inside it: nothing here is simulation input.
   */
  annotations: Annotations = emptyAnnotations();
  /**
   * For a recording loaded from outside: whether replaying it here reproduces
   * what was recorded. Null for a session made in this page (nothing to doubt).
   */
  provenance: Assessment | null = null;

  /** The size of the instrument this page presents; recordings of another size cannot be shown on it. */
  readonly reedCount: number;

  private readonly listeners: SessionListener[] = [];
  private replayCursor = 0;

  constructor(
    readonly transport: Transport,
    initial: SimConfig,
  ) {
    this.sim = new Simulation(initial);
    this.reedCount = initial.siteCount;
  }

  listen(listener: SessionListener): void {
    this.listeners.push(listener);
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    if (mode === 'live' || mode === 'replay') this.transport.anchor(this.sim.tick);
    for (const l of this.listeners) l.mode?.(mode, this);
  }

  private replaced(): void {
    for (const l of this.listeners) l.reset?.(this);
  }

  get counterpartSpec(): CounterpartSpec {
    return this.sim.config.counterpart;
  }

  // ------------------------------------------------------------ sessions ---

  begin(config: SimConfig, options: { blind: boolean }): void {
    this.sim = new Simulation(config);
    this.blind = options.blind;
    this.ended = false;
    this.source = null;
    this.branchedFrom = undefined;
    this.provenance = null;
    this.annotations = emptyAnnotations();
    this.replaced();
    this.marksChanged();
    this.setMode('live');
  }

  /** The participant ends the experiment: freeze, keep the record, lift the blind. */
  end(): void {
    if (this.mode === 'idle') return;
    if (!this.source) this.source = this.freeze();
    this.ended = true;
    this.blind = false;
    this.setMode('paused');
  }

  private freeze(label?: string): Recording {
    const meta: Recording['meta'] = { createdAt: new Date().toISOString() };
    if (label) meta.label = label;
    if (this.blind) meta.blind = true;
    if (this.branchedFrom) meta.branchedFrom = this.branchedFrom;
    const engine = engineName();
    if (engine) meta.engine = engine;
    return recordingOf(this.sim, meta);
  }

  /**
   * The session as a recording, with the current marks. While reviewing, this
   * is the frozen source exactly as it was recorded (its schema version and
   * provenance are not rewritten), plus whatever marks exist now.
   */
  recording(label?: string): Recording {
    const base = this.source && this.mode !== 'live' ? this.source : this.freeze(label);
    const { annotations: _previous, ...rest } = base;
    return this.annotations.marks.length > 0 ? { ...rest, annotations: cloneAnnotations(this.annotations) } : rest;
  }

  /**
   * Open a recording from outside for review. It is replayed once in full to
   * establish whether this build reproduces it; the result is `provenance`.
   */
  load(recording: Recording): Assessment {
    if (recording.config.siteCount !== this.reedCount) {
      throw new RecordingError(
        'invalid',
        `this instrument has ${this.reedCount} reeds and the recording was made on ${recording.config.siteCount}; it can be verified from the command line (npm run verify) but not shown here`,
      );
    }
    this.source = recording;
    this.blind = false;
    this.ended = true;
    this.branchedFrom = recording.meta.branchedFrom;
    this.provenance = assess(recording, behaviourDigest(replay(recording).log));
    this.annotations = recording.annotations ? cloneAnnotations(recording.annotations) : emptyAnnotations();
    this.seek(0);
    this.marksChanged();
    return this.provenance;
  }

  // -------------------------------------------------------------- marks ---

  private marksChanged(): void {
    for (const l of this.listeners) l.marks?.(this);
  }

  /** Mark a moment (default: now). Allowed in any mode but idle, including a blind session. */
  mark(note?: string, tick: Tick = this.sim.tick): Mark | null {
    if (this.mode === 'idle') return null;
    const end = this.source && this.mode !== 'live' ? Math.max(this.source.endTick, this.sim.tick) : this.sim.tick;
    const mark = addMark(this.annotations, Math.min(Math.max(0, tick), end), note, new Date().toISOString());
    if (mark) this.marksChanged();
    return mark;
  }

  annotate(id: string | number, note: string): Mark | null {
    const mark = annotateMark(this.annotations, id, note) ?? null;
    if (mark) this.marksChanged();
    return mark;
  }

  unmark(id: string | number): boolean {
    const removed = removeMark(this.annotations, id);
    if (removed) this.marksChanged();
    return removed;
  }

  /** Seek to a mark (pauses, like any seek). Returns the mark, or null if there is none by that id. */
  seekMark(id: string | number): Mark | null {
    const mark = findMark(this.annotations, id) ?? null;
    if (mark) this.seek(mark.tick);
    return mark;
  }

  // ---------------------------------------------------------- transport ---

  pause(): void {
    if (this.mode === 'live' || this.mode === 'replay') this.setMode('paused');
  }

  /** Resume from pause: follow the source recording if there is more of it, otherwise go live. */
  play(rate = 1): void {
    if (this.mode !== 'paused') return;
    this.transport.anchor(this.sim.tick, rate);
    if (this.source && this.sim.tick < this.source.endTick) this.setMode('replay');
    else if (this.ended) return;
    else this.setMode('live');
  }

  setRate(rate: number): void {
    this.transport.anchor(this.sim.tick, rate);
  }

  /** Rebuild the simulation at `tick` from the source recording. Leaves the session paused. */
  seek(tick: Tick): void {
    if (!this.source) this.source = this.freeze();
    const target = Math.max(0, Math.min(tick, this.source.endTick));
    this.sim = replay(this.source, target);
    this.replayCursor = this.source.inputs.findIndex((i) => i.tick >= target);
    if (this.replayCursor < 0) this.replayCursor = this.source.inputs.length;
    this.replaced();
    this.setMode('paused');
  }

  /** Advance exactly one tick while paused. */
  stepOnce(): void {
    if (this.mode !== 'paused') return;
    const following = this.source !== null && this.sim.tick < this.source.endTick;
    if (!following && this.ended) return;
    this.advanceOne(following);
  }

  /**
   * Advance `ticks` at once while paused, as fast as the machine allows,
   * following the source recording if there is more of it. Used by evaluators
   * running on a manual clock. Returns the number of ticks actually advanced.
   */
  advanceManual(ticks: number): number {
    if (this.mode !== 'paused') return 0;
    this.fastForward = true;
    const produced: SimEvent[] = [];
    let done = 0;
    try {
      for (; done < ticks; done++) {
        const following = this.source !== null && this.sim.tick < this.source.endTick;
        if (!following && this.ended) break;
        for (const e of this.advanceOne(following, true)) produced.push(e);
      }
      if (produced.length) this.dispatch(produced);
    } finally {
      this.fastForward = false;
    }
    return done;
  }

  /**
   * Scripted input at explicit ticks (evaluators). If a recording is being
   * followed, this branches from it first. Works while paused, so a manual
   * clock can queue input and then advance.
   */
  inject(inputs: readonly HumanInput[]): boolean {
    if (this.mode === 'idle') return false;
    if (this.source) {
      const wasPaused = this.mode === 'paused';
      this.branch();
      if (wasPaused) this.pause();
    }
    if (this.ended) return false;
    for (const input of inputs) this.sim.enqueue(input);
    return true;
  }

  /**
   * Leave the recording behind at the current tick and continue live with
   * whatever the human now does: "what if I had behaved differently here?"
   */
  branch(): void {
    if (!this.source) return;
    this.branchedFrom = { digest: this.source.digest, atTick: this.sim.tick };
    this.source = null;
    this.ended = false;
    // From here on this is a new session made by this build. Marks beyond the
    // branch point name moments that no longer exist in it.
    this.provenance = null;
    const kept = marksUpTo(this.annotations, this.sim.tick);
    if (kept.marks.length !== this.annotations.marks.length) {
      this.annotations = kept;
      this.marksChanged();
    }
    for (const touch of this.sim.heldTouches()) {
      this.sim.enqueue({ tick: this.sim.tick, kind: 'up', touch, reed: 0, energy: 0 });
    }
    this.setMode('live');
  }

  // -------------------------------------------------------------- input ---

  down(touch: number, reed: number, energy: number): boolean {
    // Touching the instrument while a recording plays takes over from it.
    if (this.mode === 'replay') this.branch();
    if (this.mode !== 'live') return false;
    this.sim.enqueue({ tick: this.sim.tick, kind: 'down', touch, reed, energy });
    return true;
  }

  up(touch: number): void {
    if (this.mode !== 'live') return;
    this.sim.enqueue({ tick: this.sim.tick, kind: 'up', touch, reed: 0, energy: 0 });
  }

  // -------------------------------------------------------------- frame ---

  /** Call once per animation frame. Returns the fractional tick to draw at. */
  frame(): number {
    if (this.mode !== 'live' && this.mode !== 'replay') return this.sim.tick;
    const now = this.transport.tickNow();
    let pending = Math.floor(now) - this.sim.tick;
    if (pending > MAX_CATCH_UP_TICKS * Math.max(1, this.transport.speed)) {
      this.transport.anchor(this.sim.tick);
      pending = 1;
    }
    if (pending <= 0) return this.sim.tick;
    const started = performance.now();
    let stepped = 0;
    const produced: SimEvent[] = [];
    while (stepped < pending && (this.mode === 'live' || this.mode === 'replay')) {
      const following = this.mode === 'replay';
      for (const e of this.advanceOne(following, true)) produced.push(e);
      stepped++;
      if (following && this.source && this.sim.tick >= this.source.endTick) {
        if (produced.length) this.dispatch(produced.splice(0));
        this.setMode('paused');
      }
    }
    if (produced.length) this.dispatch(produced);
    const micros = ((performance.now() - started) * 1000) / Math.max(1, stepped);
    this.simMicrosPerTick += 0.05 * (micros - this.simMicrosPerTick);
    return Math.min(now, this.sim.tick);
  }

  private advanceOne(following: boolean, defer = false): SimEvent[] {
    if (following && this.source) {
      const inputs = this.source.inputs;
      while (this.replayCursor < inputs.length && (inputs[this.replayCursor] as HumanInput).tick <= this.sim.tick) {
        this.sim.enqueue(inputs[this.replayCursor] as HumanInput);
        this.replayCursor++;
      }
    }
    const events = this.sim.step();
    if (!defer && events.length) this.dispatch(events);
    return events;
  }

  private dispatch(events: readonly SimEvent[]): void {
    for (const l of this.listeners) l.events?.(events, this);
  }
}
