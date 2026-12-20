/**
 * Synchronized playback of one shared human performance and several
 * counterpart performances (the Ghost comparison's transport).
 *
 * The twins were simulated in full beforehand (eval/twins.ts); this plays
 * their notes back. It never touches a simulation, so seeking, looping and
 * switching cannot corrupt one.
 *
 * HOW SWITCHING STAYS SMOOTH
 *   Every twin's notes are always scheduled, each twin on its own pair of
 *   buses ("common": notes that have a partner in the twin it is being
 *   compared with; "own": notes that do not). Which performance is heard is
 *   only a matter of bus levels, which ramp over a few tens of milliseconds
 *   (`GhostSink.mix`). Switching therefore never restarts or truncates a
 *   note: the other performance was already sounding, silently.
 *
 * HOW NOTHING GOES STALE
 *   Notes are handed to the sink only a short lookahead before they sound.
 *   Any jump in position (seek, a change of loop that the lookahead has
 *   already crossed, pause) hushes the sink — which silences everything
 *   scheduled, sounding or not — and starts again from the new position.
 *   A loop boundary crossed in the ordinary course of playing is not a jump:
 *   the next pass is scheduled seamlessly and tails ring across it.
 */
import { TICK_HZ, type Tick } from '../core/time';
import type { Note } from '../eval/twins';

/** How far ahead of the playhead notes are handed to the sink. */
export const LOOKAHEAD_SECONDS = 0.18;
/** Delay before the first note after starting or jumping, so that it is never late. */
export const START_DELAY_SECONDS = 0.05;
export const MIN_LOOP_TICKS = 50;

/**
 *   solo        one twin (the focus), centred
 *   split       the focus on the left, the other on the right
 *   difference  as split, but only notes without a partner in the other twin
 */
export type ListenMode = 'solo' | 'split' | 'difference';
export type Lane = 'common' | 'own';

export interface Mix {
  human: number;
  tracks: { common: number; own: number; pan: number }[];
}

export interface GhostSink {
  /** Seconds, on the clock the sink schedules against. */
  now(): number;
  human(note: Note, when: number, heldSeconds: number): void;
  twin(track: number, lane: Lane, note: Note, when: number, heldSeconds: number): void;
  /** Silence everything handed over so far, whether or not it has begun to sound. */
  hush(): void;
  /** Move bus levels and positions to these targets, smoothly. */
  mix(mix: Mix): void;
}

/** A note as it reaches the playhead (for drawing the instrument). */
export interface StageEvent {
  time: number;
  tick: Tick;
  who: 'human' | number;
  lane: Lane;
  kind: 'on' | 'off';
  note: Note;
}

const SPLIT_PAN = 0.85;
/** Two performances at once are each turned down by about 3 dB, so the sum is no louder than one. */
const PAIR_LEVEL = 0.72;
/** Unpartnered notes alone are sparse; they can sit a little higher than a full performance in a pair. */
const DIFFERENCE_LEVEL = 0.85;

const lowerBound = (notes: readonly Note[], tick: Tick): number => {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((notes[mid] as Note).tick < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

export class GhostPlayer {
  playing = false;
  mode: ListenMode = 'solo';
  /** Track heard in solo; left in split. */
  focus = 0;
  /** The track it is compared with: heard on the right in split; what X switches to. */
  other = 1;
  humanMuted = false;
  loop: { from: Tick; to: Tick } | null = null;

  private segments: { time: number; tick: Tick }[] = [];
  private pausedAt: Tick = 0;
  private scheduled: Tick = 0;
  private endsAt: number | null = null;
  private humanCursor = 0;
  private cursors: number[];
  private own: boolean[][];
  private stage: StageEvent[] = [];
  /** Counts jumps: anything handed to the sink before the latest one has been hushed. */
  generation = 0;

  constructor(
    private sink: GhostSink,
    private readonly human: readonly Note[],
    private readonly twins: readonly (readonly Note[])[],
    readonly endTick: Tick,
  ) {
    this.cursors = twins.map(() => 0);
    this.own = twins.map((t) => t.map(() => false));
    if (twins.length < 2) this.other = 0;
    this.sink.mix(this.mix());
  }

  // ----------------------------------------------------------- position ---

  /** The playhead, in (fractional) ticks. */
  tickNow(): number {
    if (!this.playing) return this.pausedAt;
    const now = this.sink.now();
    let seg = this.segments[0] as { time: number; tick: Tick };
    for (const s of this.segments) if (s.time <= now) seg = s;
    return Math.min(this.endTick, Math.max(seg.tick, seg.tick + (now - seg.time) * TICK_HZ));
  }

  private timeOf(tick: Tick): number {
    const seg = this.segments[this.segments.length - 1] as { time: number; tick: Tick };
    return seg.time + (tick - seg.tick) / TICK_HZ;
  }

  private startFrom(tick: Tick): void {
    this.generation++;
    this.sink.hush();
    this.stage = [];
    this.segments = [{ time: this.sink.now() + START_DELAY_SECONDS, tick }];
    this.scheduled = tick;
    this.endsAt = null;
    this.humanCursor = lowerBound(this.human, tick);
    this.cursors = this.twins.map((t) => lowerBound(t, tick));
  }

  // ---------------------------------------------------------- transport ---

  play(): void {
    if (this.playing) return;
    let from = this.pausedAt >= this.endTick ? 0 : this.pausedAt;
    if (this.loop && (from < this.loop.from || from >= this.loop.to)) from = this.loop.from;
    this.playing = true;
    this.startFrom(from);
    this.pump();
  }

  pause(): void {
    if (!this.playing) return;
    this.pausedAt = Math.round(this.tickNow());
    this.playing = false;
    this.generation++;
    this.sink.hush();
    this.stage = [];
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Move the playhead. Going outside a loop ends the loop: the listener has asked to be somewhere else. */
  seek(tick: Tick): void {
    const target = Math.max(0, Math.min(this.endTick, Math.round(tick)));
    if (this.loop && (target < this.loop.from || target >= this.loop.to)) this.loop = null;
    if (this.playing) {
      this.startFrom(target);
      this.pump();
    } else {
      this.pausedAt = target;
      this.generation++;
      this.stage = [];
    }
  }

  /** Loop a passage (null: stop looping). A playhead outside the new loop moves to its start. */
  setLoop(loop: { from: Tick; to: Tick } | null): void {
    // A pass of the old loop that has already been handed to the sink, but has not begun, must be taken back.
    const wrapped = this.playing && this.segments.length > 1 && (this.segments[this.segments.length - 1] as { time: number }).time > this.sink.now();
    if (!loop) {
      this.loop = null;
      // Otherwise playing simply continues past the old end.
      if (wrapped) this.seek(this.tickNow());
      return;
    }
    const from = Math.max(0, Math.min(this.endTick - MIN_LOOP_TICKS, Math.round(Math.min(loop.from, loop.to))));
    const to = Math.max(from + MIN_LOOP_TICKS, Math.min(this.endTick, Math.round(Math.max(loop.from, loop.to))));
    this.loop = { from, to };
    const at = this.tickNow();
    if (at < from || at >= to) this.seek(from);
    else if (wrapped || (this.playing && this.scheduled > to)) this.seek(at);
  }

  /** Swap in a different sink (audio became available): continue from the same position. */
  setSink(sink: GhostSink): void {
    const at = this.tickNow();
    const was = this.playing;
    if (was) this.pause();
    this.sink = sink;
    this.pausedAt = Math.round(at);
    this.sink.mix(this.mix());
    if (was) this.play();
  }

  // ------------------------------------------------------------ listening ---

  /** Which notes of the two compared twins have no partner in the other (eval/twins.ts `matchNotes`). */
  setPair(focus: number, other: number, ownFocus: readonly boolean[], ownOther: readonly boolean[]): void {
    this.focus = focus;
    this.other = other;
    this.own = this.twins.map((t, i) => (i === focus ? [...ownFocus] : i === other ? [...ownOther] : t.map(() => false)));
    this.sink.mix(this.mix());
  }

  setMode(mode: ListenMode): void {
    this.mode = mode;
    this.sink.mix(this.mix());
  }

  setHumanMuted(muted: boolean): void {
    this.humanMuted = muted;
    this.sink.mix(this.mix());
  }

  /** Whether a twin's note in this lane is currently audible (for drawing). */
  audible(track: number, lane: Lane): boolean {
    const t = this.mix().tracks[track];
    return !!t && (lane === 'own' ? t.own : t.common) > 0;
  }

  mix(): Mix {
    const pair = this.twins.length >= 2 && this.other !== this.focus;
    const mode: ListenMode = pair ? this.mode : 'solo';
    return {
      human: this.humanMuted ? 0 : 1,
      tracks: this.twins.map((_, i) => {
        if (mode === 'solo') return { common: i === this.focus ? 1 : 0, own: i === this.focus ? 1 : 0, pan: 0 };
        const side = i === this.focus ? -SPLIT_PAN : i === this.other ? SPLIT_PAN : 0;
        const heard = i === this.focus || i === this.other;
        if (mode === 'split') return { common: heard ? PAIR_LEVEL : 0, own: heard ? PAIR_LEVEL : 0, pan: side };
        return { common: 0, own: heard ? DIFFERENCE_LEVEL : 0, pan: side };
      }),
    };
  }

  // --------------------------------------------------------------- pump ---

  /** Hand the sink every note due within the lookahead. Call often (every frame and on a timer). */
  pump(): void {
    if (!this.playing) return;
    const now = this.sink.now();
    const horizonTime = now + LOOKAHEAD_SECONDS;
    for (let guard = 0; guard < 16; guard++) {
      const seg = this.segments[this.segments.length - 1] as { time: number; tick: Tick };
      const horizonTick = seg.tick + (horizonTime - seg.time) * TICK_HZ;
      const limit = this.loop ? this.loop.to : this.endTick;
      const upto = Math.min(horizonTick, limit);
      if (upto > this.scheduled) this.schedule(upto);
      if (horizonTick < limit) break;
      if (!this.loop) {
        this.endsAt = this.timeOf(this.endTick);
        break;
      }
      // The lookahead has reached the end of the loop: the next pass begins exactly there.
      this.segments.push({ time: this.timeOf(limit), tick: this.loop.from });
      this.scheduled = this.loop.from;
      this.humanCursor = lowerBound(this.human, this.loop.from);
      this.cursors = this.twins.map((t) => lowerBound(t, (this.loop as { from: Tick }).from));
    }
    // Forget position segments that are over.
    while (this.segments.length > 1 && (this.segments[1] as { time: number }).time <= now) this.segments.shift();
    if (this.endsAt !== null && now >= this.endsAt) {
      this.playing = false;
      this.pausedAt = this.endTick;
      this.endsAt = null;
    }
  }

  private schedule(upto: number): void {
    while (this.humanCursor < this.human.length && (this.human[this.humanCursor] as Note).tick < upto) {
      const note = this.human[this.humanCursor++] as Note;
      const when = this.timeOf(note.tick);
      const held = note.holdTicks / TICK_HZ;
      this.sink.human(note, when, held);
      this.stage.push({ time: when, tick: note.tick, who: 'human', lane: 'common', kind: 'on', note }, { time: when + held, tick: note.tick + note.holdTicks, who: 'human', lane: 'common', kind: 'off', note });
    }
    this.twins.forEach((notes, track) => {
      let cursor = this.cursors[track] as number;
      while (cursor < notes.length && (notes[cursor] as Note).tick < upto) {
        const note = notes[cursor] as Note;
        const lane: Lane = (this.own[track] as boolean[])[cursor] ? 'own' : 'common';
        const when = this.timeOf(note.tick);
        this.sink.twin(track, lane, note, when, note.holdTicks / TICK_HZ);
        this.stage.push({ time: when, tick: note.tick, who: track, lane, kind: 'on', note });
        cursor++;
      }
      this.cursors[track] = cursor;
    });
    this.scheduled = upto;
  }

  /** Notes that have reached the playhead since the last call, in time order. */
  drain(): StageEvent[] {
    if (this.stage.length === 0) return [];
    const now = this.sink.now();
    const due: StageEvent[] = [];
    const later: StageEvent[] = [];
    for (const e of this.stage) (e.time <= now ? due : later).push(e);
    this.stage = later;
    return due.sort((a, b) => a.time - b.time);
  }
}

/** A sink that makes no sound and keeps its own clock: playback is still seen when audio is unavailable. */
export class SilentSink implements GhostSink {
  now(): number {
    return performance.now() / 1000;
  }
  human(): void {}
  twin(): void {}
  hush(): void {}
  mix(): void {}
}
