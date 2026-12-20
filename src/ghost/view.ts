/**
 * The Ghost comparison: one recorded human performance, heard and seen
 * against several independently simulated counterparts.
 *
 * It is a surface over three things made elsewhere:
 *   eval/comparison.ts   the twins, their differences, the recipe
 *   ghost/player.ts      synchronized playback
 *   keys/keylight.ts     every control here is a Keylight command; buttons
 *                        invoke commands by id, so a button and its key
 *                        cannot disagree about what is possible
 *
 * Sentences about what differed are written by eval/twins.ts from the two
 * traces. This file lays them out; it adds no explanation of its own beyond
 * the opening summary, which restates the landmarks and match counts.
 */
import { VARIANTS, type Variant } from '../agents/interventions';
import type { OptionTrace, TraceDecision } from '../agents/trace';
import type { SessionController } from '../app/controller';
import type { Mark } from '../core/marks';
import { describeSim, SIM_IDENTITY } from '../core/identity';
import type { Recording } from '../core/recording';
import { TICK_HZ, type Tick } from '../core/time';
import { CAVEATS, exportComparison, isMeaningful, runComparison, stringifyComparison, type GhostResult } from '../eval/comparison';
import { localCounterfactual, REPLACEMENT_TEXT, REPLACEMENTS, selectFrom, type Replacement } from '../eval/counterfactual';
import { canCompare, sourceIsOrdinary, LANDMARK_TEXT, MATCH_TOLERANCE_TICKS, type Comparison, type DecisionAt, type Landmark, type Note, type TwinRun } from '../eval/twins';
import { stringifyRecording } from '../eval/audit';
import { clock, esc, f2, renderDecision } from '../observatory/inspector';
import { LogIndex } from '../observatory/logIndex';
import { GhostPlayer, type GhostSink, type ListenMode, type StageEvent } from './player';

export interface GhostHost {
  controller: SessionController;
  /** A sink for this many twins: the instrument's audio if there is any, otherwise a silent clock. */
  makeSink(tracks: number): GhostSink & { dispose?(): void };
  /** Invoke a Keylight command by id. */
  invoke(commandId: string): void;
  /** The key cap for a command, for tooltips ("" if it has none). */
  cap(commandId: string): string;
  download(text: string, name: string): void;
  fixtures: Record<string, () => Promise<string>>;
  /** Open a recording (text of a file) as the session under review. */
  loadText(text: string): void;
}

export type Availability = { ok: true } | { ok: false; reason: string };

/** Stable colours: a variant looks the same wherever it appears. */
export const GHOST_COLOURS: Record<string, string> = {
  human: '#f6b266',
  original: '#68e2c8',
  'frozen-policy': '#9db4ff',
  'no-conventions': '#ff9ec4',
  'innate-repertoire': '#d6e36a',
  'fixed-frames': '#7fd1ff',
  stranger: '#c79bff',
  redraw: '#a8b3bd',
  mark: '#e8d9ff',
};
const colourOf = (v: Variant): string => GHOST_COLOURS[v.id] ?? '#c4d0d8';

export const MAX_TWINS = 4;
const PRE_ROLL_TICKS = 150;
const DEFAULT_SELECTION = ['original', 'frozen-policy'];
type Tab = 'differences' | 'decision' | 'marks' | 'variants' | 'record';
const TABS: { key: Tab; label: string }[] = [
  { key: 'differences', label: 'What differs' },
  { key: 'decision', label: 'One decision' },
  { key: 'marks', label: 'Marks' },
  { key: 'variants', label: 'Variants' },
  { key: 'record', label: 'Method & export' },
];
const MODE_TEXT: Record<ListenMode, string> = {
  solo: 'one at a time',
  split: 'left | right',
  difference: 'differences only',
};

const hexA = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const pct = (x: number | null): string => (x === null ? '—' : `${Math.round(x * 100)}%`);
const mmss = (tick: Tick): string => {
  const s = Math.floor(tick / TICK_HZ);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

interface LaneRect {
  track: number | 'human';
  y: number;
  h: number;
}

export class GhostView {
  active = false;
  selected: string[] = [...DEFAULT_SELECTION];
  result: GhostResult | null = null;
  /** Why there is no comparison, when there is none. */
  problem: string | null = null;
  player: GhostPlayer | null = null;
  /** The twin compared with the reference (index into the twins; ≥ 1). */
  alt = 1;
  /** The twin heard when listening to one at a time. */
  heard = 0;
  mode: ListenMode = 'solo';
  private sink: (GhostSink & { dispose?(): void }) | null = null;
  private source: Recording | null = null;
  private sourceKey = '';
  private tab: Tab = 'differences';
  private selectedDecision: { tick: Tick; trigger: string } | null = null;
  private replaced: Replacement[] = ['values-at-priors'];
  private viewTicks = 3000;
  private viewStart = 0;
  private dirty = true;
  private frameCount = 0;
  private stageReset = true;
  private lastGeneration = -1;
  private lanes: LaneRect[] = [];
  private indexes = new WeakMap<TwinRun, LogIndex>();
  private drag: { x0: number; tick0: Tick; moved: boolean } | null = null;
  private els: {
    source: HTMLElement;
    chips: HTMLElement;
    bar: HTMLElement;
    lanes: HTMLCanvasElement;
    overview: HTMLCanvasElement;
    headline: HTMLElement;
    tabs: HTMLElement;
    body: HTMLElement;
  } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: GhostHost,
  ) {
    host.controller.listen({
      marks: () => {
        this.dirty = true;
      },
    });
  }

  // ---------------------------------------------------------- lifecycle ---

  activate(): void {
    const c = this.host.controller;
    if (c.mode === 'live' || c.mode === 'replay') c.pause();
    this.active = true;
    this.build();
    this.refreshSource(true);
  }

  deactivate(): void {
    this.active = false;
    this.player?.pause();
    this.sink?.dispose?.();
    this.sink = null;
    this.player = null;
    this.sourceKey = '';
  }

  /** Audio became available (or went away): continue through the new sink. */
  audioChanged(): void {
    if (!this.active || !this.player || !this.result) return;
    const old = this.sink;
    this.sink = this.host.makeSink(this.result.set.runs.length);
    this.player.setSink(this.sink);
    old?.dispose?.();
  }

  /** Whether a comparison is loaded and can be played. */
  ready(): Availability {
    if (!this.active) return { ok: false, reason: 'the Ghost comparison is not open' };
    if (!this.result || !this.player) return { ok: false, reason: this.problem ?? 'no comparison yet' };
    return { ok: true };
  }

  get reference(): TwinRun | null {
    return this.result?.reference ?? null;
  }

  get pair(): Comparison | null {
    return this.result?.pairs[this.alt - 1] ?? null;
  }

  private run(track: number): TwinRun | null {
    return this.result?.set.runs[track] ?? null;
  }

  private marks(): Mark[] {
    return [...this.host.controller.annotations.marks].sort((a, b) => a.tick - b.tick);
  }

  private refreshSource(force = false): void {
    const c = this.host.controller;
    let source: Recording | null = null;
    let problem: string | null = null;
    if (c.blind) problem = 'This is a blind session. End it to compare.';
    else if (c.mode === 'idle') problem = 'No session yet.';
    else {
      // While reviewing, the frozen source object is stable; a live session is frozen where it stands.
      source = c.source ?? (this.source && this.source.endTick === c.sim.tick && this.source.config.seed === c.sim.config.seed ? this.source : c.recording());
      const can = canCompare(source);
      if (!can.ok) problem = can.reason;
      else if (source.endTick < 200) problem = 'The session is too short to compare (under two seconds).';
    }
    const key = problem ? `!${problem}` : `${source!.digest}:${source!.endTick}:${source!.config.seed}:${this.selected.join(',')}`;
    if (!force && key === this.sourceKey) return;
    this.sourceKey = key;
    this.source = source;
    this.problem = problem;
    this.player?.pause();
    this.sink?.dispose?.();
    this.sink = null;
    this.player = null;
    this.result = null;
    this.selectedDecision = null;
    if (!problem && source) {
      try {
        const variants = this.selected.map((id) => VARIANTS.find((v) => v.id === id)).filter((v): v is Variant => !!v);
        this.result = runComparison(source, variants);
        const set = this.result.set;
        this.sink = this.host.makeSink(set.runs.length);
        this.player = new GhostPlayer(this.sink, set.human, set.runs.map((r) => r.notes), set.endTick);
        this.alt = Math.min(Math.max(1, this.alt), set.runs.length - 1);
        this.heard = Math.min(this.heard, set.runs.length - 1);
        this.viewTicks = Math.min(Math.max(1500, this.viewTicks), Math.max(1500, set.endTick));
        this.applyPair();
        // Start where there is something to hear: just before the first clearly different note, if there is one.
        const first = this.firstDivergence();
        if (first) this.player.seek(Math.max(0, first.tick - PRE_ROLL_TICKS));
      } catch (error) {
        this.problem = error instanceof Error ? error.message : String(error);
        this.result = null;
        this.player = null;
      }
    }
    this.stageReset = true;
    this.dirty = true;
    this.renderSource();
    this.renderChips();
  }

  private applyPair(): void {
    const p = this.player;
    const c = this.pair;
    if (!p || !c) return;
    const ownRef = c.match.a.map((m) => m.kind === 'none');
    const ownAlt = c.match.b.map((m) => m.kind === 'none');
    // Left | right is always reference | alternate; one-at-a-time follows what was asked for.
    if (this.mode === 'solo' && this.heard !== 0) p.setPair(this.alt, 0, ownAlt, ownRef);
    else p.setPair(0, this.alt, ownRef, ownAlt);
    p.setMode(this.mode);
    this.dirty = true;
  }

  // ----------------------------------------------------------- commands ---
  // Called by Keylight commands (app/commands.ts). Each assumes `ready()`.

  toggle(): void {
    this.player?.toggle();
  }

  get playing(): boolean {
    return this.player?.playing ?? false;
  }

  tick(): number {
    return this.player?.tickNow() ?? 0;
  }

  seek(tick: Tick): void {
    this.player?.seek(tick);
    this.stageReset = true;
  }

  nudge(seconds: number): void {
    this.seek(this.tick() + seconds * TICK_HZ);
  }

  /** Listen to twin `track` (0 = the reference). Any other twin also becomes the one compared. */
  hear(track: number): Availability {
    const run = this.run(track);
    if (!run) return { ok: false, reason: `there is no twin ${track + 1}` };
    this.heard = track;
    if (track !== 0) this.alt = track;
    this.applyPair();
    return { ok: true };
  }

  /** Switch between the reference and the twin compared with it. */
  flip(): void {
    this.heard = this.heard === 0 ? this.alt : 0;
    if (this.mode !== 'solo') this.mode = 'solo';
    this.applyPair();
  }

  setMode(mode: ListenMode): void {
    this.mode = this.mode === mode ? 'solo' : mode;
    this.applyPair();
  }

  toggleHuman(): void {
    this.player?.setHumanMuted(!this.player.humanMuted);
  }

  get humanMuted(): boolean {
    return this.player?.humanMuted ?? false;
  }

  /** The first clearly different note between the reference and the compared twin; failing that, their first difference of any kind. */
  firstDivergence(): Landmark | null {
    const c = this.pair;
    if (!c) return null;
    return c.landmarks.find((l) => l.kind === 'audible') ?? c.landmarks.find((l) => l.kind === 'note') ?? c.first;
  }

  jumpFirst(): void {
    const l = this.firstDivergence();
    if (l) this.seek(Math.max(0, l.tick - PRE_ROLL_TICKS));
  }

  /** Starts of the stretches where the two performances have notes without partners. */
  divergences(): Tick[] {
    return this.pair?.passages.map((p) => p.fromTick) ?? [];
  }

  neighbour(ticks: readonly Tick[], direction: 1 | -1): Tick | null {
    // The playhead sits a pre-roll before the place it was sent to; "next" must not return that same place.
    const at = this.tick() + PRE_ROLL_TICKS;
    if (direction > 0) return ticks.find((t) => t > at + 20) ?? null;
    let found: Tick | null = null;
    for (const t of ticks) if (t < at - 100) found = t;
    return found;
  }

  jumpDivergence(direction: 1 | -1): void {
    const t = this.neighbour(this.divergences(), direction);
    if (t !== null) this.seek(Math.max(0, t - PRE_ROLL_TICKS));
  }

  markTicks(): Tick[] {
    return this.marks().map((m) => m.tick);
  }

  jumpMark(direction: 1 | -1): void {
    const t = this.neighbour(this.markTicks(), direction);
    if (t !== null) this.seek(Math.max(0, t - PRE_ROLL_TICKS));
  }

  get looping(): boolean {
    return !!this.player?.loop;
  }

  /** Loop the passage under the playhead if there is one; otherwise about eight seconds from here. */
  toggleLoop(): void {
    const p = this.player;
    if (!p) return;
    if (p.loop) {
      p.setLoop(null);
      return;
    }
    const at = this.tick();
    const passage = this.pair?.passages.find((x) => at >= x.fromTick - PRE_ROLL_TICKS - 50 && at <= x.toTick + 100);
    if (passage) {
      const from = Math.max(0, passage.fromTick - PRE_ROLL_TICKS);
      const to = Math.min(p.endTick, Math.max(from + 400, Math.min(from + 1200, passage.toTick + 200)));
      p.setLoop({ from, to });
    } else {
      const from = Math.max(0, Math.min(p.endTick - 800, Math.round(at) - 100));
      p.setLoop({ from, to: Math.min(p.endTick, from + 800) });
    }
    this.stageReset = true;
  }

  loopAround(tick: Tick, before = 300, after = 500): void {
    const p = this.player;
    if (!p) return;
    p.setLoop({ from: Math.max(0, tick - before), to: Math.min(p.endTick, tick + after) });
    p.seek(Math.max(0, tick - before));
    this.stageReset = true;
  }

  /** Open the evidence for the decision at (or last before) the playhead. */
  inspectAtCursor(): Availability {
    const ref = this.reference;
    if (!ref) return { ok: false, reason: 'no comparison yet' };
    const at = this.tick() + 5;
    const runs = [ref, this.run(this.alt)].filter((r): r is TwinRun => !!r);
    let best: DecisionAt | null = null;
    for (const r of runs) for (const d of r.decisions) if (d.tick <= at && (!best || d.tick > best.tick)) best = d;
    best ??= ref.decisions[0] ?? null;
    if (!best) return { ok: false, reason: 'neither twin made a decision' };
    this.selectDecision(best.tick, best.trace.trigger);
    return { ok: true };
  }

  showTab(tab: Tab): void {
    this.tab = tab;
    this.dirty = true;
    this.syncTabs();
  }

  zoom(factor: number): void {
    const end = this.player?.endTick ?? 3000;
    this.viewTicks = Math.round(Math.min(Math.max(600, this.viewTicks * factor), Math.max(1500, end)));
  }

  private selectDecision(tick: Tick, trigger: string): void {
    this.selectedDecision = { tick, trigger };
    this.showTab('decision');
  }

  /** What an evaluator may read about the surface (no DOM). */
  describe(): Record<string, unknown> {
    const r = this.result;
    const p = this.player;
    return {
      open: this.active,
      ready: this.ready().ok,
      problem: this.problem,
      variants: r ? r.set.runs.map((x) => x.variant.id) : this.selected,
      reference: r?.reference.variant.id ?? null,
      compared: this.run(this.alt)?.variant.id ?? null,
      hearing: this.mode === 'solo' ? [this.run(this.heard)?.variant.id ?? null] : [r?.reference.variant.id ?? null, this.run(this.alt)?.variant.id ?? null],
      mode: this.mode,
      humanMuted: this.humanMuted,
      playing: this.playing,
      seconds: Math.round(this.tick()) / TICK_HZ,
      loop: p?.loop ? { from: p.loop.from / TICK_HZ, to: p.loop.to / TICK_HZ } : null,
      mix: p?.mix() ?? null,
      firstDivergenceSeconds: this.firstDivergence()?.seconds ?? null,
      divergences: this.divergences().map((t) => t / TICK_HZ),
      tab: this.tab,
      selectedDecision: this.selectedDecision,
    };
  }

  // -------------------------------------------------------------- stage ---

  /** For the instrument: where the playhead is and which audible notes have just reached it. */
  stageFrame(): { tick: number; reset: boolean; events: StageEvent[] } | null {
    const p = this.player;
    if (!this.active || !p) return null;
    const reset = this.stageReset || p.generation !== this.lastGeneration;
    this.stageReset = false;
    this.lastGeneration = p.generation;
    const events = p.drain().filter((e) => (e.who === 'human' ? !p.humanMuted : p.audible(e.who, e.lane)));
    return { tick: p.tickNow(), reset, events };
  }

  // --------------------------------------------------------------- build ---

  private build(): void {
    const cap = (id: string): string => {
      const k = this.host.cap(id);
      return k ? ` (${k})` : '';
    };
    const b = (id: string, text: string, title: string, extra = ''): string => `<button data-cmd="${id}" title="${esc(title + cap(id))}"${extra}>${text}</button>`;
    this.root.innerHTML = `
      <div class="ghost-source" data-el="source"></div>
      <div class="ghost-chips" data-el="chips"></div>
      <div class="ghost-bar" data-el="bar">
        ${b('ghost.play', '▶', 'Play / pause', ' data-el="play" class="ghost-play"')}
        <span class="obs-mono ghost-time" data-el="time"></span>
        <span class="ghost-sep"></span>
        ${b('ghost.flip', '⇄', 'Switch between the two being compared', ' data-el="flip"')}
        ${b('ghost.mode.split', 'L | R', 'Stereo: the first twin on the left, the compared twin on the right', ' data-el="split"')}
        ${b('ghost.mode.difference', 'differences', 'Hear only the notes one twin played and the other did not (approximate: see Method)', ' data-el="difference"')}
        ${b('ghost.human', 'you', 'Mute / unmute the shared human performance', ' data-el="human"')}
        <span class="ghost-sep"></span>
        ${b('ghost.jump.first', '⇤ first', 'Jump to just before the first clearly different note')}
        ${b('ghost.jump.previous', '‹', 'Previous stretch that differs')}
        ${b('ghost.jump.next', '›', 'Next stretch that differs')}
        ${b('ghost.loop', 'loop', 'Loop the passage here', ' data-el="loop"')}
        <span class="ghost-sep"></span>
        ${b('ghost.mark.previous', '◆‹', 'Previous mark')}
        ${b('ghost.mark.next', '◆›', 'Next mark')}
        <span class="obs-spacer"></span>
        <button data-do="zoomin" title="Zoom in">+</button><button data-do="zoomout" title="Zoom out">−</button>
      </div>
      <div class="ghost-canvases">
        <canvas class="ghost-lanes" data-el="lanes"></canvas>
        <canvas class="ghost-overview" data-el="overview"></canvas>
      </div>
      <div class="obs-hint">click: go there · drag: loop that stretch · click a ◆ under a lane: that decision's evidence · strip below: whole session, tinted where the two differ</div>
      <div class="ghost-headline" data-el="headline"></div>
      <div class="obs-tabs" data-el="tabs">${TABS.map((t) => `<button data-tab="${t.key}">${t.label}</button>`).join('')}</div>
      <div class="obs-body ghost-body" data-el="body"></div>`;
    const el = <T extends HTMLElement>(name: string): T => this.root.querySelector(`[data-el="${name}"]`) as T;
    this.els = { source: el('source'), chips: el('chips'), bar: el('bar'), lanes: el('lanes'), overview: el('overview'), headline: el('headline'), tabs: el('tabs'), body: el('body') };
    this.root.onclick = (e) => this.onClick(e);
    this.root.onchange = (e) => this.onChange(e);
    const lanes = this.els.lanes;
    lanes.onpointerdown = (e) => {
      lanes.setPointerCapture(e.pointerId);
      this.drag = { x0: e.offsetX, tick0: this.tickAtX(e.offsetX), moved: false };
    };
    lanes.onpointermove = (e) => {
      if (this.drag && Math.abs(e.offsetX - this.drag.x0) > 6) this.drag.moved = true;
      if (this.drag?.moved) this.dragTo = this.tickAtX(e.offsetX);
    };
    lanes.onpointerup = (e) => {
      const d = this.drag;
      this.drag = null;
      this.dragTo = null;
      if (!d || !this.player) return;
      const tick = this.tickAtX(e.offsetX);
      if (d.moved) {
        this.player.setLoop({ from: Math.min(d.tick0, tick), to: Math.max(d.tick0, tick) });
        this.stageReset = true;
        return;
      }
      // A click under a lane, on its row of decisions, opens the nearest one.
      const lane = this.lanes.find((l) => e.offsetY >= l.y && e.offsetY <= l.y + l.h);
      if (lane && lane.track !== 'human' && e.offsetY > lane.y + lane.h - 12) {
        const run = this.run(lane.track);
        const near = run?.decisions.reduce<DecisionAt | null>((best, x) => (!best || Math.abs(x.tick - tick) < Math.abs(best.tick - tick) ? x : best), null);
        if (near && Math.abs(near.tick - tick) < this.viewTicks * 0.03) {
          this.selectDecision(near.tick, near.trace.trigger);
          return;
        }
      }
      this.seek(tick);
    };
    lanes.onpointercancel = () => {
      this.drag = null;
      this.dragTo = null;
    };
    lanes.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15);
      },
      { passive: false },
    );
    const overview = this.els.overview;
    const scrubTo = (e: PointerEvent): void => {
      if (this.player) this.seek((e.offsetX / Math.max(1, overview.clientWidth)) * this.player.endTick);
    };
    overview.onpointerdown = (e) => {
      overview.setPointerCapture(e.pointerId);
      scrubTo(e);
    };
    overview.onpointermove = (e) => {
      if (e.buttons & 1) scrubTo(e);
    };
    this.syncTabs();
  }

  private dragTo: Tick | null = null;

  private tickAtX(x: number): Tick {
    const w = Math.max(1, this.els?.lanes.clientWidth ?? 1);
    return Math.round(this.viewStart + (x / w) * this.viewTicks);
  }

  private onClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement).closest('button, tr[data-seek], [data-decision]') as HTMLElement | null;
    if (!target) return;
    const d = target.dataset;
    if (d.cmd) {
      this.host.invoke(d.cmd);
      (target as HTMLButtonElement).blur?.();
    } else if (d.tab) this.showTab(d.tab as Tab);
    else if (d.variant) this.toggleVariant(d.variant);
    else if (d.hear !== undefined) this.host.invoke(`ghost.hear.${Number(d.hear) + 1}`);
    else if (d.seek !== undefined) this.seek(Math.max(0, Number(d.seek) - PRE_ROLL_TICKS));
    else if (d.loopFrom !== undefined) this.loopAround(Number(d.loopFrom), 0, Number(d.loopTo) - Number(d.loopFrom));
    else if (d.loopMark !== undefined) this.loopAround(Number(d.loopMark));
    else if (d.decision !== undefined) this.selectDecision(Number(d.decision), d.trigger ?? 'phrase');
    else if (d.fixture && this.host.fixtures[d.fixture]) void this.host.fixtures[d.fixture]!().then((text) => this.host.loadText(text));
    else if (d.do === 'zoomin') this.zoom(0.6);
    else if (d.do === 'zoomout') this.zoom(1 / 0.6);
    else if (d.do === 'export' || d.do === 'export-embedded') {
      if (!this.result) return;
      const text = stringifyComparison(exportComparison(this.result, { embed: d.do === 'export-embedded', engine: navigator.userAgent }));
      this.host.download(text, `handshake-comparison-${this.result.set.source.digest}.json`);
    } else if (d.do === 'export-recording' && this.source) {
      this.host.download(stringifyRecording(this.source), `handshake-${this.source.config.seed}-${this.source.digest}.json`);
    } else if (d.do === 'import') (this.root.querySelector('input[type="file"]') as HTMLInputElement | null)?.click();
    else if (d.do === 'flipped') {
      const points = this.result?.sensitivity.points.filter((p) => p.changed) ?? [];
      const at = this.selectedDecision?.tick ?? -1;
      const next = d.dir === 'prev' ? [...points].reverse().find((p) => p.tick < at) : points.find((p) => p.tick > at);
      const go = next ?? (d.dir === 'prev' ? points[points.length - 1] : points[0]);
      if (go) {
        this.selectDecision(go.tick, this.reference?.decisions.find((x) => x.tick === go.tick)?.trace.trigger ?? 'phrase');
        this.seek(Math.max(0, go.tick - PRE_ROLL_TICKS));
      }
    }
  }

  private onChange(e: Event): void {
    const target = e.target as HTMLInputElement;
    if (target.type === 'file') {
      const file = target.files?.[0];
      if (file) void file.text().then((text) => this.host.loadText(text));
      target.value = '';
      return;
    }
    const r = target.dataset.replace as Replacement | undefined;
    if (r) {
      this.replaced = REPLACEMENTS.filter((x) => (x === r ? target.checked : this.replaced.includes(x)));
      this.dirty = true;
    }
  }

  toggleVariant(id: string): void {
    const on = this.selected.includes(id);
    if (on && this.selected.length <= 2) return;
    if (!on && this.selected.length >= MAX_TWINS) return;
    const want = on ? this.selected.filter((x) => x !== id) : [...this.selected, id];
    // Keep the catalogue's order, so the reference (Original, when chosen) is always first.
    const comparedId = this.run(this.alt)?.variant.id;
    this.selected = VARIANTS.map((v) => v.id).filter((x) => want.includes(x));
    const at = this.tick();
    const wasPlaying = this.playing;
    this.refreshSource(true);
    // Keep the listener where they were, comparing what they were comparing (or the twin just added).
    const keep = !on ? id : comparedId;
    const index = this.result?.set.runs.findIndex((r) => r.variant.id === keep) ?? -1;
    if (index > 0) {
      this.alt = index;
      if (this.heard !== 0) this.heard = index;
      this.applyPair();
    } else if (this.heard !== 0) {
      this.heard = this.alt;
      this.applyPair();
    }
    this.player?.seek(at);
    if (wasPlaying) this.player?.play();
  }

  // -------------------------------------------------------------- frame ---

  frame(): void {
    if (!this.active || !this.els) return;
    this.refreshSource();
    this.player?.pump();
    this.frameCount++;
    this.drawLanes();
    this.drawOverview();
    if (this.frameCount % 4 === 0) this.syncBar();
    if (this.dirty) {
      this.dirty = false;
      this.renderChips();
      this.renderHeadline();
      this.renderBody();
    }
  }

  private syncTabs(): void {
    if (!this.els) return;
    for (const b of Array.from(this.els.tabs.children)) b.classList.toggle('on', (b as HTMLElement).dataset.tab === this.tab);
  }

  private syncBar(): void {
    if (!this.els) return;
    const p = this.player;
    const q = (name: string): HTMLButtonElement => this.els!.bar.querySelector(`[data-el="${name}"]`) as HTMLButtonElement;
    q('play').textContent = this.playing ? '❚❚' : '▶';
    (this.els.bar.querySelector('[data-el="time"]') as HTMLElement).textContent = p ? `${clock(Math.round(p.tickNow()))} / ${mmss(p.endTick)}` : '—';
    q('split').classList.toggle('on', this.mode === 'split');
    q('difference').classList.toggle('on', this.mode === 'difference');
    q('human').classList.toggle('on', !this.humanMuted);
    q('human').classList.toggle('muted', this.humanMuted);
    q('loop').classList.toggle('on', this.looping);
    const ready = this.ready().ok;
    for (const button of Array.from(this.els.bar.querySelectorAll('button[data-cmd]'))) (button as HTMLButtonElement).disabled = !ready;
    // Which chip is being heard.
    for (const chip of Array.from(this.els.chips.querySelectorAll('[data-hear]'))) {
      const i = Number((chip as HTMLElement).dataset.hear);
      const audible = !!p && (this.mode === 'solo' ? i === this.heard : i === 0 || i === this.alt);
      chip.classList.toggle('heard', audible);
      chip.classList.toggle('compared', i === this.alt || i === 0);
    }
  }

  // ------------------------------------------------------------- render ---

  private renderSource(): void {
    if (!this.els) return;
    const s = this.source;
    const fixtures = Object.keys(this.host.fixtures)
      .map((path) => `<button data-fixture="${esc(path)}">${esc(path.split('/').pop()!.replace('.json', ''))}</button>`)
      .join(' ');
    const chooser = `<span class="ghost-load"><span class="obs-dim">open:</span> ${fixtures} <button data-do="import">file…</button><input type="file" accept="application/json,.json" hidden></span>`;
    if (!s || !this.result) {
      this.els.source.innerHTML = `<p class="ghost-problem">${esc(this.problem ?? 'No comparison yet.')}</p><p>${chooser}</p><p class="obs-dim">Ghost Twin replays one recorded performance to several versions of the adaptive organism. It needs a session with the adaptive organism: one of the bundled recordings, a file, or your own once you have played for a while.</p>`;
      return;
    }
    const check = this.result.set.sourceCheck;
    // A recording of a twin: its own counterpart already had mechanisms held, so "Original" is not what was recorded.
    const intervened = !sourceIsOrdinary(s);
    const what = this.host.controller.source ? (s.meta.label ? `recording “${esc(s.meta.label)}”` : 'recording') : 'this session so far';
    this.els.source.innerHTML = `<p><b>${what}</b> <span class="obs-mono obs-dim">· ${mmss(s.endTick)} · ${this.result.set.human.length} notes played · seed ${s.config.seed} · ${esc(s.digest)}</span> ${
      check.reproduced
        ? intervened
          ? '<span class="obs-badge caveat warn" title="This recording was made with a counterpart that already had mechanisms held still. It replays as recorded, but the twin called Original here is the unswitched organism, which is NOT the counterpart the participant met.">recorded with interventions: Original is not what was met</span>'
          : '<span class="obs-badge caveat" title="Replaying the source with the unchanged organism gives exactly its recorded behaviour, so the Original twin is the encounter that happened.">original reproduces</span>'
        : `<span class="obs-badge caveat warn" title="This build replays the source to ${esc(check.replayed)}, not the recorded ${esc(check.recorded)}. Every twin here, Original included, is this build's replay and not the encounter that was recorded.">does not reproduce: exploratory</span>`
    } ${chooser}</p>`;
  }

  private renderChips(): void {
    if (!this.els) return;
    const runs = this.result?.set.runs ?? [];
    const chosen = runs.length
      ? runs
          .map((r, i) => {
            const c = i === 0 ? null : this.result!.pairs[i - 1]!;
            const figure = c ? (c.identical ? 'identical' : !isMeaningful(c) ? 'same notes' : `${pct(c.match.agreement)} shared`) : 'reference';
            return `<button class="ghost-chip" data-hear="${i}" style="--c:${colourOf(r.variant)}" title="${esc(`${r.variant.changes}\n\nStill active: ${r.variant.retains}`)}${this.host.cap(`ghost.hear.${i + 1}`) ? ` (${this.host.cap(`ghost.hear.${i + 1}`)})` : ''}"><kbd>${i + 1}</kbd><span class="dot"></span>${esc(r.variant.label)}<small>${figure}</small></button>`;
          })
          .join('')
      : '';
    const rest = VARIANTS.filter((v) => !this.selected.includes(v.id))
      .map((v) => `<button class="ghost-add" data-variant="${v.id}" style="--c:${colourOf(v)}" title="${esc(v.changes)}"${this.selected.length >= MAX_TWINS ? ' disabled' : ''}>+ ${esc(v.label)}</button>`)
      .join('');
    const remove = this.selected.length > 2 ? this.selected.map((id) => `<button class="ghost-add" data-variant="${id}" title="Remove this twin">− ${esc(VARIANTS.find((v) => v.id === id)?.label ?? id)}</button>`).join('') : '';
    this.els.chips.innerHTML = `<div class="ghost-chosen">${chosen}</div><details class="ghost-more"><summary>twins…</summary><div>${rest}${remove ? `<span class="ghost-sep"></span>${remove}` : ''}</div><p class="obs-dim">Up to ${MAX_TWINS} at once. The first is the reference; each other twin is compared with it. What each one holds still is under “Variants”.</p></details>`;
  }

  private renderHeadline(): void {
    if (!this.els) return;
    const c = this.pair;
    const ref = this.reference;
    const alt = this.run(this.alt);
    if (!c || !ref || !alt) {
      this.els.headline.innerHTML = '';
      return;
    }
    const A = `<b style="color:${colourOf(ref.variant)}">${esc(ref.variant.label)}</b>`;
    const B = `<b style="color:${colourOf(alt.variant)}">${esc(alt.variant.label)}</b>`;
    let text: string;
    const audible = c.landmarks.find((l) => l.kind === 'audible');
    if (c.identical) {
      text = `${A} and ${B} never differ in anything recorded: the same notes, the same choices, the same weighing. In this encounter, what ${B} holds still made no difference.`;
    } else if (!audible) {
      const first = c.first!;
      const sameNotes = alt.digest === ref.digest;
      text = `${A} and ${B} play ${sameNotes ? 'exactly the same notes' : `the same notes to within ${MATCH_TOLERANCE_TICKS * 10} ms`} from beginning to end. Inside they are not the same from ${clock(first.tick)} (${LANDMARK_TEXT[first.kind]}), but it never reached a note you could tell apart.`;
    } else {
      const selection = c.landmarks.find((l) => l.kind === 'selection');
      text = `${A} and ${B} play ${c.phases.before === 1 || c.phases.before === null ? 'identically' : 'almost identically'} for the first ${clock(audible.tick)}, then part. ${esc(audible.headline)} From there, ${pct(c.phases.after)} of their notes still have a partner in the other (${pct(c.match.agreement)} over the whole session).`;
      if (selection && c.attribution) text += ` <span class="obs-dim">${esc(c.attribution.verdict)}</span>`;
    }
    const redrawIndex = this.result!.set.runs.findIndex((r) => r.variant.id === 'redraw');
    if (redrawIndex > 0 && redrawIndex !== this.alt) {
      const base = this.result!.pairs[redrawIndex - 1]!;
      text += ` <span class="obs-dim">For scale: the same organism with different dice shares ${pct(base.match.agreement)} of its notes with ${esc(ref.variant.label)}.</span>`;
    }
    this.els.headline.innerHTML = `<p>${text}</p><p class="ghost-caveat">An alternate history, not a prediction: each twin was played the same recorded touches. Whoever played them was answering ${this.source && !sourceIsOrdinary(this.source) ? 'the recorded counterpart (which had mechanisms held still)' : ref.variant.id === 'original' ? 'the Original' : 'the Original (not among these twins)'}, and never heard the ${ref.variant.id === 'original' && this.source && sourceIsOrdinary(this.source) ? 'others' : 'twins shown'}.</p>`;
  }

  private renderBody(): void {
    if (!this.els) return;
    if (!this.result) {
      this.els.body.innerHTML = this.tab === 'variants' ? this.renderVariants() : '';
      return;
    }
    const html = this.tab === 'differences' ? this.renderDifferences() : this.tab === 'decision' ? this.renderDecisionTab() : this.tab === 'marks' ? this.renderMarks() : this.tab === 'variants' ? this.renderVariants() : this.renderRecord();
    const top = this.els.body.scrollTop;
    this.els.body.innerHTML = html;
    this.els.body.scrollTop = top;
  }

  private renderDifferences(): string {
    const c = this.pair!;
    const ref = this.reference!;
    const alt = this.run(this.alt)!;
    const out: string[] = [];
    out.push(`<h3>${esc(ref.variant.label)} <span class="obs-dim">and</span> ${esc(alt.variant.label)}</h3>`);
    out.push(`<p class="obs-dim">${esc(alt.variant.changes)}</p>`);
    out.push(
      `<table class="obs-table narrow"><thead><tr><th></th><th>notes</th><th title="same reed, same instant">identical partner</th><th title="same reed, within ${MATCH_TOLERANCE_TICKS * 10} ms">near partner</th><th>no partner</th><th>decisions</th></tr></thead><tbody>` +
        `<tr><td style="color:${colourOf(ref.variant)}">${esc(ref.variant.label)}</td><td>${ref.notes.length}</td><td>${c.match.exact}</td><td>${c.match.near}</td><td>${c.match.onlyA}</td><td>${ref.decisions.length}</td></tr>` +
        `<tr><td style="color:${colourOf(alt.variant)}">${esc(alt.variant.label)}</td><td>${alt.notes.length}</td><td>${c.match.exact}</td><td>${c.match.near}</td><td>${c.match.onlyB}</td><td>${alt.decisions.length}</td></tr></tbody></table>`,
    );
    out.push(`<p class="obs-dim">Shared notes: ${pct(c.match.agreement)} overall · ${pct(c.phases.before)} before the first non-identical note · ${pct(c.phases.after)} after it. A partner is a note on the same reed within ${MATCH_TOLERANCE_TICKS * 10} ms: a rule, not a judgement of likeness.</p>`);

    out.push('<h4>The first time each kind of difference appears</h4>');
    if (c.landmarks.length === 0) out.push('<p>None. Nothing recorded differs.</p>');
    else {
      out.push(
        `<table class="obs-table ghost-landmarks"><tbody>${c.landmarks
          .map((l) => `<tr class="click" data-seek="${l.tick}" title="Go there"><td>${clock(l.tick)}</td><td>${esc(LANDMARK_TEXT[l.kind])}</td><td class="wrap">${esc(l.headline)}</td></tr>`)
          .join('')}</tbody></table>`,
      );
      out.push('<p class="obs-dim">In time order, and for ties in causal order: what was heard, how it was taken, what was believed, how options were weighed, what was chosen, what was played.</p>');
    }
    if (c.attribution) out.push(`<h4>Why the first different choice</h4><p>${esc(c.attribution.verdict)}</p>${c.attribution.differing.length ? `<p class="obs-dim">Differing at that decision: ${esc(c.attribution.differing.join(', '))}.${c.attribution.sufficientAlone.length ? ` Enough alone to produce the other choice: ${esc(c.attribution.sufficientAlone.join(', '))}.` : ''}</p>` : ''}`);

    const dice = c.landmarks.find((l) => l.kind === 'dice');
    out.push('<h4>Chance</h4>');
    if (dice && dice.evidence.byConstruction) out.push(`<p>${esc(dice.headline)}</p>`);
    else if (dice) out.push(`<p>The twins rolled the same dice until ${clock(dice.tick)}. ${esc(dice.headline)} Differences before then follow from what ${esc(alt.variant.label)} holds still; later ones mix that with chance, and nothing here can separate the two.</p>`);
    else if (!c.identical) out.push('<p>The twins drew the same random numbers at every step of the session. Every difference between them follows from what is held still, not from chance.</p>');
    else out.push('<p>The twins drew the same random numbers throughout.</p>');
    if (alt.variant.id !== 'redraw' && !this.selected.includes('redraw')) out.push('<p class="obs-dim">To see how different two performances become from chance alone, add the twin “Same organism, new dice”.</p>');

    if (c.passages.length) {
      out.push('<h4>Stretches that differ</h4>');
      out.push(
        `<table class="obs-table narrow"><tbody>${c.passages
          .slice(0, 60)
          .map((p) => `<tr><td>${clock(p.fromTick)} – ${clock(p.toTick)}</td><td>${p.onlyA} only ${esc(ref.variant.label)}</td><td>${p.onlyB} only ${esc(alt.variant.label)}</td><td><button data-seek="${p.fromTick}">go</button> <button data-loop-from="${Math.max(0, p.fromTick - PRE_ROLL_TICKS)}" data-loop-to="${Math.min(this.player!.endTick, Math.max(p.fromTick + 250, Math.min(p.toTick + 200, p.fromTick + 1050)))}">loop</button></td></tr>`)
          .join('')}</tbody></table>${c.passages.length > 60 ? `<p class="obs-dim">… and ${c.passages.length - 60} more.</p>` : ''}`,
      );
    }
    const s = this.result!.sensitivity;
    out.push('<h4>Decision by decision</h4>');
    out.push(
      `<p>${s.changed} of ${ref.variant.label}'s ${s.decisions} choices would have come out differently with its strategy values put back to their starting points — each recomputed alone, with the dice it actually rolled${s.firstChangedAtSeconds === null ? '' : `; the first at ${clock(Math.round(s.firstChangedAtSeconds * TICK_HZ))}`}. ${s.changed ? '<button data-do="flipped" data-dir="next">show the next one</button>' : ''}</p><p class="obs-dim">This is the local counterfactual: one decision at a time, nothing that would have followed. The twins above are the other kind of answer: whole alternate histories.</p>`,
    );
    return out.join('');
  }

  private indexOf(run: TwinRun): LogIndex {
    let index = this.indexes.get(run);
    if (!index) {
      index = new LogIndex();
      index.sync(run.log);
      this.indexes.set(run, index);
    }
    return index;
  }

  private renderDecisionTab(): string {
    const ref = this.reference!;
    const alt = this.run(this.alt)!;
    const sel = this.selectedDecision;
    const s = this.result!.sensitivity;
    const nav = s.changed ? `<p><button data-do="flipped" data-dir="prev">‹ previous choice that depended on learned values</button> <button data-do="flipped" data-dir="next">next ›</button> <span class="obs-dim">${s.changed} of ${s.decisions}</span></p>` : '';
    if (!sel) return `<p>No decision selected. Click a ◆ under a lane, or press ${esc(this.host.cap('ghost.inspect') || 'the inspect key')} to open the one at the playhead.</p>${nav}`;
    const find = (r: TwinRun): DecisionAt | undefined => r.decisions.find((d) => d.tick === sel.tick && d.trace.trigger === sel.trigger);
    const a = find(ref);
    const b = find(alt);
    const out: string[] = [];
    out.push(`<h3>The decision at ${clock(sel.tick)} <span class="obs-dim">${sel.trigger === 'initiative' ? 'on its own initiative' : 'in response to a phrase'}</span> <button data-seek="${sel.tick}">go there</button></h3>${nav}`);
    const col = (r: TwinRun, d: DecisionAt | undefined): string => {
      if (!d) return `<div><h4 style="color:${colourOf(r.variant)}">${esc(r.variant.label)}</h4><p class="obs-dim">made no decision at this instant. Its history had already gone another way, or the mechanism that prompts this decision is held still.</p></div>`;
      const t = d.trace;
      return `<div><h4 style="color:${colourOf(r.variant)}">${esc(r.variant.label)}</h4><p>chose <b>${t.chosen}</b> <span class="obs-dim">${esc(t.detail)}</span></p><p class="obs-dim">context ${t.context} · acting as if ${t.actingFrame} · draw ${t.draw.toFixed(4)}</p></div>`;
    };
    out.push(`<div class="ghost-cols">${col(ref, a)}${col(alt, b)}</div>`);
    if (a && b) out.push(this.optionsCompared(ref, a.trace, alt, b.trace));

    // Mode A: the local counterfactual, on the reference's own decision.
    const subject = a ?? b;
    const owner = a ? ref : alt;
    if (subject) {
      out.push(`<h4>Local counterfactual <span class="obs-dim">— ${esc(owner.variant.label)}'s decision, recomputed</span></h4>`);
      out.push(`<p class="ghost-replace">${REPLACEMENTS.map((r) => `<label><input type="checkbox" data-replace="${r}"${this.replaced.includes(r) ? ' checked' : ''}> ${esc(REPLACEMENT_TEXT[r])}</label>`).join('')}</p>`);
      const cf = localCounterfactual(subject.trace, this.replaced);
      if (!cf.computable) out.push(`<p>Cannot be computed: ${esc(cf.reason)}</p>`);
      else {
        out.push(`<p class="${cf.changed ? 'ghost-changed' : ''}">${esc(cf.why)}</p>`);
        out.push(
          `<table class="obs-table"><thead><tr><th>strategy</th><th>value</th><th>→</th><th>utility</th><th>→</th><th>chance</th><th>→</th></tr></thead><tbody>${cf.options
            .map((o) => {
              const cls = o.strategy === cf.counterfactual.strategy ? 'chosen' : '';
              const gone = !o.available.counterfactual;
              return `<tr class="${cls}"><td>${o.strategy}${o.strategy === cf.recorded.strategy ? ' <span class="obs-dim">(recorded)</span>' : ''}</td><td>${f2(o.value.recorded)}</td><td>${gone ? '—' : f2(o.value.counterfactual)}</td><td>${f2(o.utility.recorded)}</td><td>${gone ? '—' : f2(o.utility.counterfactual)}</td><td>${(o.probability.recorded * 100).toFixed(1)}%</td><td>${gone ? 'not offered' : `${(o.probability.counterfactual * 100).toFixed(1)}%`}</td></tr>`;
            })
            .join('')}</tbody></table>`,
        );
        out.push(`<p class="obs-dim">Same observation, same candidates, same frame, same random draw (${cf.draw.toFixed(4)}); only the ticked components replaced. ${cf.selfCheck ? 'Recomputing with nothing replaced gives the recorded choice, as it must.' : '<b>Recomputing with nothing replaced does NOT give the recorded choice: this trace was not made by this build, and the result above is not to be trusted.</b>'} Choice distribution moved by ${f2(cf.shift)} (0 = unchanged, 1 = entirely different).</p>`);
        out.push(`<ul class="ghost-limits">${cf.limits.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`);
      }
    }
    const siteCount = ref.config.siteCount;
    if (a) out.push(`<details><summary>${esc(ref.variant.label)}: everything recorded about this decision</summary>${renderDecision(this.indexOf(ref), a.trace.decisionId, siteCount)}</details>`);
    if (b) out.push(`<details><summary>${esc(alt.variant.label)}: everything recorded about this decision</summary>${renderDecision(this.indexOf(alt), b.trace.decisionId, siteCount)}</details>`);
    return out.join('');
  }

  private optionsCompared(ra: TwinRun, a: TraceDecision, rb: TwinRun, b: TraceDecision): string {
    const pa = selectFrom(a.options, a.draw)?.probabilities;
    const pb = selectFrom(b.options, b.draw)?.probabilities;
    const cell = (o: OptionTrace | undefined, f: (o: OptionTrace) => string): string => (!o ? '' : !o.available ? '<span class="obs-dim">n/a</span>' : f(o));
    const rows = a.options
      .map((oa) => {
        const ob = b.options.find((x) => x.strategy === oa.strategy);
        const differs = !!ob && (oa.available !== ob.available || Math.abs(oa.utility - ob.utility) > 1e-9);
        const chosen = [a.chosen === oa.strategy ? `<span style="color:${colourOf(ra.variant)}">●</span>` : '', b.chosen === oa.strategy ? `<span style="color:${colourOf(rb.variant)}">●</span>` : ''].join('');
        return `<tr class="${differs ? 'differs' : ''}"><td>${oa.strategy} ${chosen}</td><td>${cell(oa, (o) => f2(o.q))}</td><td>${cell(ob, (o) => f2(o.q))}</td><td>${cell(oa, (o) => f2(o.utility))}</td><td>${cell(ob, (o) => f2(o.utility))}</td><td>${cell(oa, (o) => `${((pa?.get(o.strategy) ?? o.probability) * 100).toFixed(1)}%`)}</td><td>${cell(ob, (o) => `${((pb?.get(o.strategy) ?? o.probability) * 100).toFixed(1)}%`)}</td><td class="wrap">${cell(oa, (o) => esc(o.detail ?? ''))}${ob && ob.available && ob.detail !== oa.detail ? ` <span class="obs-dim">/ ${esc(ob.detail ?? '')}</span>` : ''}</td></tr>`;
      })
      .join('');
    const A = esc(ra.variant.label.split(' ')[0]);
    const B = esc(rb.variant.label.split(' ')[0]);
    return `<table class="obs-table ghost-options"><thead><tr><th>strategy</th><th colspan="2" title="learned value in this context">value ${A} / ${B}</th><th colspan="2">utility</th><th colspan="2">chance</th><th>would have played</th></tr></thead><tbody>${rows}</tbody></table><p class="obs-dim">● marks what each chose. Rows where the two differ are lit. ${a.draw === b.draw ? 'Both used the same random draw.' : 'They used different random draws.'}</p>`;
  }

  private renderMarks(): string {
    const marks = this.marks();
    const ref = this.reference!;
    const alt = this.run(this.alt)!;
    const c = this.pair!;
    if (marks.length === 0) return '<p>No marks on this session. A mark is a moment the participant flagged while playing (M). When there are some, this shows what each twin did around each of them.</p>';
    const W = 400;
    const rows = marks
      .map((m) => {
        const inWindow = (n: Note): boolean => n.tick >= m.tick - W && n.tick <= m.tick + W;
        const an = ref.notes.map((n, i) => ({ n, k: c.match.a[i]!.kind })).filter((x) => inWindow(x.n));
        const bn = alt.notes.map((n, i) => ({ n, k: c.match.b[i]!.kind })).filter((x) => inWindow(x.n));
        const shared = an.filter((x) => x.k !== 'none').length + bn.filter((x) => x.k !== 'none').length;
        const total = an.length + bn.length;
        const verdict = total === 0 ? 'neither played' : shared === total ? 'the same' : `${Math.round((100 * shared) / total)}% shared`;
        return `<tr><td>@${esc(m.id)}</td><td>${clock(m.tick)}</td><td class="wrap">${esc(m.note ?? '')}</td><td>${an.length}</td><td>${bn.length}</td><td>${verdict}</td><td><button data-seek="${m.tick}">go</button> <button data-loop-mark="${m.tick}">loop</button></td></tr>`;
      })
      .join('');
    return `<p class="obs-dim">Within ${W / TICK_HZ} s either side of each mark: how many notes each twin played, and how many have a partner in the other.</p><table class="obs-table"><thead><tr><th>mark</th><th>at</th><th>note</th><th>${esc(ref.variant.label)}</th><th>${esc(alt.variant.label)}</th><th></th><th></th></tr></thead><tbody>${rows}</tbody></table><p class="obs-dim">A mark says only that the participant noticed something then. They were hearing the recorded organism${ref.variant.id === 'original' && this.source && sourceIsOrdinary(this.source) ? ' (the Original)' : ''}; what any other twin does there was never heard by them.</p>`;
  }

  private renderVariants(): string {
    return (
      '<p class="obs-dim">Each twin is the same organism from the same starting state with one thing held still. Nothing is removed that is not listed.</p>' +
      VARIANTS.map(
        (v) =>
          `<div class="ghost-variant" style="--c:${colourOf(v)}"><h4><span class="dot"></span>${esc(v.label)} <span class="obs-dim obs-mono">${esc(v.id)} · ${v.role}${Object.keys(v.interventions).length ? ` · ${esc(JSON.stringify(v.interventions))}` : ''}</span></h4><p>${esc(v.changes)}</p><p class="obs-dim"><b>Still active:</b> ${esc(v.retains)}</p><p class="obs-dim"><b>Follows from it:</b> ${esc(v.coupled)}</p></div>`,
      ).join('')
    );
  }

  private renderRecord(): string {
    const r = this.result!;
    const s = r.set.source;
    const out: string[] = [];
    out.push('<h4>Two different questions</h4>');
    out.push('<p><b>Alternate histories</b> (the lanes, the sound). The recorded touches are replayed from the beginning to each twin, and each twin lives its whole session. This shows how a differently built counterpart would have behaved <i>given exactly these touches</i>. It does not show what the participant would have done: after a twin first plays something different, the touches it receives were answers to someone else.</p>');
    out.push('<p><b>Local counterfactual</b> (“One decision”). One recorded decision is recomputed with the same observation, candidates, frame and random draw, and one component replaced. This shows whether <i>that</i> choice depended on the component. It says nothing about what would have followed.</p>');
    out.push('<h4>What cannot be concluded</h4>');
    out.push(`<ul class="ghost-limits">${CAVEATS.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`);
    out.push('<h4>Differences-only listening</h4>');
    out.push(`<p class="obs-dim">Plays, left and right, only the notes that have no partner in the other twin under the matching rule (same reed, within ${MATCH_TOLERANCE_TICKS * 10} ms). It is a way of pointing the ear, not an exact subtraction: a “partner” may differ in length and loudness, and two unpartnered notes may be musically alike.</p>`);
    out.push('<h4>Reconstructing this comparison</h4>');
    out.push(
      `<table class="obs-table narrow"><tbody><tr><td>source</td><td>digest ${esc(s.digest)} · seed ${s.config.seed} · ${s.inputs.length} inputs · ${s.endTick} ticks</td></tr><tr><td>simulation</td><td>${esc(describeSim(SIM_IDENTITY))}</td></tr><tr><td>source replays to</td><td>${esc(r.set.sourceCheck.replayed)} ${r.set.sourceCheck.reproduced ? '(as recorded)' : `(recorded: ${esc(r.set.sourceCheck.recorded)})`}</td></tr>${r.set.runs
        .map((x) => `<tr><td style="color:${colourOf(x.variant)}">${esc(x.variant.label)}</td><td>${esc(x.digest)} · ${x.notes.length} notes · ${esc(JSON.stringify(x.variant.interventions))}</td></tr>`)
        .join('')}</tbody></table>`,
    );
    out.push('<p><button data-do="export" title="Small: identifies the recording by digest and lists the twins, what was observed and what was derived. Needs the recording alongside it.">export comparison</button> <button data-do="export-embedded" title="Self-contained: the same, with the recording copied in.">export with recording</button> <button data-do="export-recording">export recording</button></p>');
    out.push('<p class="obs-dim">Files are made in this browser and saved by you. Nothing is sent anywhere. To check one: <span class="obs-mono">npm run ghost -- recording.json --verify comparison.json</span></p>');
    return out.join('');
  }

  // --------------------------------------------------------------- draw ---

  private fit(canvas: HTMLCanvasElement, height: number): CanvasRenderingContext2D | null {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    if (w === 0) return null;
    if (canvas.style.height !== `${height}px`) canvas.style.height = `${height}px`;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    return ctx;
  }

  private drawLanes(): void {
    const els = this.els!;
    const r = this.result;
    const p = this.player;
    const runs = r?.set.runs ?? [];
    const RULER = 16;
    const LANE = runs.length > 3 ? 44 : 54;
    const HUMAN = 40;
    const GAP = 5;
    const height = RULER + HUMAN + GAP + runs.length * (LANE + GAP) + 4;
    const ctx = this.fit(els.lanes, r ? height : 60);
    if (!ctx) return;
    const w = els.lanes.clientWidth;
    if (!r || !p) {
      this.lanes = [];
      return;
    }
    const now = p.tickNow();
    const end = p.endTick;
    // Keep the playhead a third of the way in, without scrolling past either end.
    const span = Math.min(this.viewTicks, Math.max(600, end));
    this.viewTicks = span;
    if (!this.drag) this.viewStart = Math.max(0, Math.min(Math.max(0, end - span), now - span * 0.35));
    const x = (tick: number): number => ((tick - this.viewStart) / span) * w;
    const from = this.viewStart - 300;
    const to = this.viewStart + span + 50;
    const reeds = r.reference.config.siteCount;
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';

    // Ruler.
    const step = span > 9000 ? 3000 : span > 4000 ? 1000 : span > 1500 ? 500 : 100;
    ctx.fillStyle = 'rgba(196,208,216,0.4)';
    for (let t = Math.ceil(this.viewStart / step) * step; t <= this.viewStart + span; t += step) {
      ctx.fillRect(x(t), RULER - 4, 1, height);
      ctx.fillStyle = 'rgba(196,208,216,0.45)';
      ctx.fillText(mmss(t), x(t) + 3, 7);
      ctx.fillStyle = 'rgba(196,208,216,0.07)';
    }

    const lanes: LaneRect[] = [];
    let y = RULER;
    const lane = (track: number | 'human', h: number, colour: string, label: string, audible: boolean): { y: number; h: number } => {
      ctx.fillStyle = audible ? hexA(colour, 0.07) : 'rgba(196,208,216,0.025)';
      ctx.fillRect(0, y, w, h);
      ctx.fillStyle = hexA(colour, audible ? 0.95 : 0.35);
      ctx.fillRect(0, y, 2, h);
      lanes.push({ track, y, h });
      const rect = { y, h };
      y += h + GAP;
      void label;
      return rect;
    };
    const noteY = (rect: { y: number; h: number }, reed: number, pad: number): number => rect.y + rect.h - pad - 3 - (reed / Math.max(1, reeds - 1)) * (rect.h - pad - 9);
    const drawNotes = (rect: { y: number; h: number }, notes: readonly Note[], colour: string, kindAt: ((i: number) => 'exact' | 'near' | 'none') | null, audible: boolean, pad: number): void => {
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i] as Note;
        if (n.tick + n.holdTicks < from) continue;
        if (n.tick > to) break;
        const kind = kindAt ? kindAt(i) : 'exact';
        const nx = x(n.tick);
        const nw = Math.max(3, (n.holdTicks / span) * w);
        const ny = noteY(rect, n.reed, pad);
        const sounding = now >= n.tick && now <= n.tick + Math.max(n.holdTicks, 25);
        const alpha = (kindAt ? (kind === 'none' ? 1 : kind === 'near' ? 0.6 : 0.34) : 0.8) * (audible ? 1 : 0.6);
        ctx.fillStyle = hexA(colour, sounding && audible ? 1 : alpha);
        ctx.fillRect(nx, ny - 1.5, nw, 3);
        if (kind === 'none') {
          ctx.fillStyle = hexA('#ffffff', audible ? 0.9 : 0.5);
          ctx.fillRect(nx, ny - 2.5, 2, 5);
        }
        if (sounding && audible) {
          ctx.fillStyle = hexA(colour, 0.25);
          ctx.fillRect(nx - 2, ny - 4, nw + 4, 8);
        }
      }
    };

    // The shared human performance.
    const human = lane('human', HUMAN, GHOST_COLOURS.human as string, 'you', !p.humanMuted);
    drawNotes(human, r.set.human, GHOST_COLOURS.human as string, null, !p.humanMuted, 0);

    // Each twin.
    runs.forEach((run, i) => {
      const colour = colourOf(run.variant);
      const audible = this.mode === 'solo' ? i === this.heard : i === 0 || i === this.alt;
      const rect = lane(i, LANE, colour, run.variant.label, audible);
      // The reference is shown against the compared twin; every other twin against the reference.
      const c = i === 0 ? r.pairs[this.alt - 1] : r.pairs[i - 1];
      const kinds = c ? (i === 0 ? c.match.a : c.match.b) : null;
      drawNotes(rect, run.notes, colour, kinds ? (k) => kinds[k]!.kind : null, audible, 11);
      // Decisions, along the foot of the lane: lit where this twin chose differently from the one it is shown against.
      const other = i === 0 ? runs[this.alt] : runs[0];
      const others = new Map(other?.decisions.map((d) => [`${d.tick}:${d.trace.trigger}`, d.trace.chosen]));
      const dy = rect.y + rect.h - 6;
      for (const d of run.decisions) {
        if (d.tick < from || d.tick > to) continue;
        const theirs = others.get(`${d.tick}:${d.trace.trigger}`);
        const differs = theirs !== d.trace.chosen;
        const dx = x(d.tick);
        const selected = this.selectedDecision && this.selectedDecision.tick === d.tick && this.selectedDecision.trigger === d.trace.trigger;
        ctx.beginPath();
        ctx.moveTo(dx, dy - 4);
        ctx.lineTo(dx + 4, dy);
        ctx.lineTo(dx, dy + 4);
        ctx.lineTo(dx - 4, dy);
        ctx.closePath();
        if (differs) {
          ctx.fillStyle = hexA('#ffffff', 0.92);
          ctx.fill();
        } else {
          ctx.strokeStyle = hexA(colour, 0.5);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        if (selected) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(dx - 6.5, dy - 6.5, 13, 13);
        }
      }
      // Label.
      ctx.fillStyle = hexA(colour, audible ? 0.95 : 0.5);
      ctx.fillText(`${i + 1} ${run.variant.label}${audible ? '  ♪' : ''}`, 7, rect.y + 8);
    });
    ctx.fillStyle = hexA(GHOST_COLOURS.human as string, p.humanMuted ? 0.4 : 0.9);
    ctx.fillText(p.humanMuted ? 'the participant (muted)' : 'the participant  ♪', 7, human.y + 8);
    this.lanes = lanes;

    // Loop region, or the one being dragged out.
    const region = this.drag?.moved && this.dragTo !== null ? { from: Math.min(this.drag.tick0, this.dragTo), to: Math.max(this.drag.tick0, this.dragTo) } : p.loop;
    if (region) {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(x(region.from), RULER, x(region.to) - x(region.from), height - RULER);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(x(region.from), RULER, 1, height - RULER);
      ctx.fillRect(x(region.to), RULER, 1, height - RULER);
      ctx.fillText('loop', x(region.from) + 4, RULER + HUMAN - 6);
    }

    // Marks.
    for (const m of this.marks()) {
      if (m.tick < from || m.tick > to) continue;
      ctx.fillStyle = hexA(GHOST_COLOURS.mark as string, 0.5);
      for (let yy = RULER; yy < height; yy += 6) ctx.fillRect(x(m.tick), yy, 1, 3);
      ctx.fillStyle = GHOST_COLOURS.mark as string;
      ctx.fillText(`◆ @${m.id}`, x(m.tick) + 3, RULER + 6);
    }

    // The first clearly different note between the two being compared.
    const first = this.firstDivergence();
    if (first && first.tick >= from && first.tick <= to) {
      const fx = x(first.tick);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(fx, RULER + HUMAN + GAP, 1, height);
      const text = first.kind === 'audible' ? 'they part here' : 'first difference';
      const tw = ctx.measureText(text).width;
      ctx.fillText(text, fx + 4 + tw > w ? fx - tw - 4 : fx + 4, height - 6 - (runs.length > 0 ? 0 : 0));
    }

    // Playhead.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x(now) - 0.5, 0, 1.5, height);
  }

  private overviewCache: { key: string; bins: { a: number; b: number; shared: number }[] } | null = null;

  private drawOverview(): void {
    const els = this.els!;
    const H = 38;
    const ctx = this.fit(els.overview, this.result ? H : 0);
    const r = this.result;
    const p = this.player;
    if (!ctx || !r || !p) return;
    const w = els.overview.clientWidth;
    const end = Math.max(1, p.endTick);
    const x = (tick: number): number => (tick / end) * w;
    const c = this.pair;
    const ref = r.reference;
    const alt = this.run(this.alt);
    const BINS = Math.max(40, Math.min(240, Math.floor(w / 4)));
    const key = `${this.sourceKey}:${this.alt}:${BINS}`;
    if (c && alt && this.overviewCache?.key !== key) {
      const bins = Array.from({ length: BINS }, () => ({ a: 0, b: 0, shared: 0 }));
      const at = (tick: number): { a: number; b: number; shared: number } => bins[Math.min(BINS - 1, Math.floor((tick / end) * BINS))]!;
      ref.notes.forEach((n, i) => {
        const bin = at(n.tick);
        bin.a++;
        if (c.match.a[i]!.kind !== 'none') bin.shared++;
      });
      alt.notes.forEach((n, i) => {
        const bin = at(n.tick);
        bin.b++;
        if (c.match.b[i]!.kind !== 'none') bin.shared++;
      });
      this.overviewCache = { key, bins };
    }
    ctx.fillStyle = 'rgba(196,208,216,0.04)';
    ctx.fillRect(0, 0, w, H);
    // Human notes, as a faint row of ticks.
    ctx.fillStyle = hexA(GHOST_COLOURS.human as string, 0.45);
    for (const n of r.set.human) ctx.fillRect(x(n.tick), 2, 1, 5);
    // Agreement between the two being compared: teal where they share notes, white where they do not.
    if (c && alt && this.overviewCache) {
      const bw = w / BINS;
      this.overviewCache.bins.forEach((bin, i) => {
        const total = bin.a + bin.b;
        if (total === 0) return;
        const apart = 1 - bin.shared / total;
        const h = Math.min(20, 3 + total * 1.6);
        ctx.fillStyle = hexA(colourOf(ref.variant), 0.2 + 0.5 * (1 - apart));
        ctx.fillRect(i * bw, 10 + (20 - h), Math.max(1, bw - 0.5), h * (1 - apart));
        ctx.fillStyle = hexA('#ffffff', 0.85);
        ctx.fillRect(i * bw, 10 + (20 - h) + h * (1 - apart), Math.max(1, bw - 0.5), h * apart);
      });
    }
    for (const m of this.marks()) {
      ctx.fillStyle = GHOST_COLOURS.mark as string;
      ctx.fillRect(x(m.tick) - 1, H - 7, 3, 7);
    }
    const first = this.firstDivergence();
    if (first) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x(first.tick), 0, 1, H);
      ctx.beginPath();
      ctx.moveTo(x(first.tick) - 4, 0);
      ctx.lineTo(x(first.tick) + 4, 0);
      ctx.lineTo(x(first.tick), 6);
      ctx.fill();
    }
    if (p.loop) {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(x(p.loop.from), 0, Math.max(2, x(p.loop.to) - x(p.loop.from)), H);
    }
    ctx.strokeStyle = 'rgba(196,208,216,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x(this.viewStart) + 0.5, 0.5, Math.max(3, x(this.viewTicks) - 1), H - 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x(p.tickNow()) - 0.5, 0, 1.5, H);
  }
}
