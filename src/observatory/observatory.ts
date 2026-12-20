/**
 * The observatory: a separate diagnostic mode, out of the way during play.
 *
 * It reads the simulation's event log and the counterpart's snapshot and
 * renders them; it steers the session only through the SessionController's
 * public transport (pause / step / seek / branch / load / begin).
 */
import type { AdaptiveSnapshot } from '../agents/adaptive/organism';
import { FRAMES } from '../agents/adaptive/params';
import { CONTEXT_NAMES, FRAME_NAMES, STRATEGY_NAMES } from '../agents/trace';
import type { CounterpartKind } from '../agents/types';
import type { SessionController } from '../app/controller';
import type { SessionRequest } from '../app/main';
import { MAPPING_NAMES, type MappingName } from '../core/mapping';
import { behaviourFingerprint } from '../core/fingerprint';
import { buildIdentity, describeSim, SIM_IDENTITY } from '../core/identity';
import { SIM_MANIFEST } from '../core/manifest';
import { assess } from '../core/provenance';
import { INTERVENTION_RECORDING_VERSION, parseRecording, RECORDING_VERSION, replay, SUPPORTED_RECORDING_VERSIONS, type Recording } from '../core/recording';
import { buildAudit, stringifyAudit, stringifyRecording } from '../eval/audit';
import type { SimEvent } from '../core/simulation';
import { TICK_HZ } from '../core/time';
import { GhostView } from '../ghost/view';
import type { VisualSettings } from '../view/stage';
import { renderPicture } from './picture';
import type { GhostSink } from '../ghost/player';
import { clock, esc, f2, renderDecision, shapeGlyph } from './inspector';
import { LogIndex } from './logIndex';
import { Timeline } from './timeline';

const FIXTURES = import.meta.glob('../../fixtures/*.json', { query: '?raw', import: 'default' }) as Record<
  string,
  () => Promise<string>
>;

/** Recordings bundled for the Ghost comparison as examples of little or no effect (experiments/makeSpecimens.ts). */
const SPECIMENS = import.meta.glob('../../specimens/*.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

/** Demonstration encounters (experiments/makeDemo.ts): an authored participant, the ordinary organism. */
export const DEMOS = import.meta.glob('../../demos/*.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

type Tab = 'inspect' | 'motifs' | 'conventions' | 'policy' | 'frames' | 'log' | 'marks' | 'picture' | 'session';
const REPOSITORY = 'https://github.com/henry-filgueiras/handshake';
const TABS: { key: Tab; label: string }[] = [
  { key: 'inspect', label: 'Inspect' },
  { key: 'motifs', label: 'Motifs' },
  { key: 'conventions', label: 'Conventions' },
  { key: 'policy', label: 'Policy' },
  { key: 'frames', label: 'Frames & timing' },
  { key: 'log', label: 'Log' },
  { key: 'marks', label: 'Marks' },
  { key: 'picture', label: 'Picture' },
  { key: 'session', label: 'Session' },
];

export interface ObservatoryHooks {
  begin(request: SessionRequest): void;
  blindConditions: readonly CounterpartKind[];
  /** A sink for the Ghost comparison's playback: the instrument's audio if there is any. */
  makeSink(tracks: number): GhostSink & { dispose?(): void };
  /** Invoke a Keylight command by id (buttons and keys share one model). */
  invoke(commandId: string): void;
  /** The key cap bound to a command, for tooltips. */
  cap(commandId: string): string;
  /** Show or hide the key overlay. */
  toggleKeys(): void;
  /** Put the instrument back as the session has it (after the Ghost comparison used it). */
  restoreStage(): void;
  /** The picture: its diagnostics, and its settings (view/stage.ts). */
  visual: {
    report(): Record<string, unknown>;
    set<K extends keyof VisualSettings>(key: K, value: VisualSettings[K]): void;
  };
}

/** What the panel is showing: the session and the organism's records, or the Ghost comparison. */
export type ObservatoryView = 'session' | 'ghost';

const REFRESH_EVERY_FRAMES = 15;

export class Observatory {
  open = false;
  view: ObservatoryView = 'session';
  readonly ghost: GhostView;
  private readonly ghostRoot = document.createElement('div');
  private readonly index = new LogIndex();
  private readonly timeline: Timeline;
  private tab: Tab = 'inspect';
  private selectedDecision: number | null = null;
  private selectedRaw: SimEvent | null = null;
  private logFilter = 'all';
  private fullLog: { source: Recording; log: readonly SimEvent[] } | null = null;
  private frameCount = 0;
  private dirty = true;
  private lastInspectKey = '';
  private verifyText = '';
  private selfCheckText = '';
  private attention: { sim: unknown; tick: number; reed: number | null } | null = null;
  private perf = { fps: 0, voices: 0 };
  private built = false;
  /** Re-render the body even if a form field in it has focus (after an explicit action). */
  private forceBody = false;
  /** Whether the panel currently shows the sealed (blind) notice. */
  private sealed = false;
  private els!: {
    badge: HTMLElement;
    time: HTMLElement;
    condition: HTMLElement;
    caveat: HTMLElement;
    play: HTMLButtonElement;
    branch: HTMLButtonElement;
    follow: HTMLButtonElement;
    speed: HTMLSelectElement;
    scrub: HTMLCanvasElement;
    tabs: HTMLElement;
    body: HTMLElement;
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly controller: SessionController,
    private readonly onLayout: (dock: number) => void,
    private readonly hooks: ObservatoryHooks,
  ) {
    this.timeline = new Timeline(controller.sim.config.siteCount, () => this.index);
    this.timeline.onSelectDecision = (id) => this.selectDecision(id);
    this.timeline.onSeek = (tick) => controller.seek(tick);
    this.timeline.marks = () => controller.annotations.marks;
    this.ghostRoot.className = 'ghost';
    this.ghost = new GhostView(this.ghostRoot, {
      controller,
      makeSink: (tracks) => hooks.makeSink(tracks),
      invoke: (id) => hooks.invoke(id),
      cap: (id) => hooks.cap(id),
      download: (text, name) => this.download(text, name),
      fixtures: { ...FIXTURES, ...SPECIMENS },
      loadText: (text) => this.loadText(text),
    });
    controller.listen({
      marks: () => {
        this.dirty = true;
      },
      reset: () => {
        this.dirty = true;
      },
      mode: () => {
        this.dirty = true;
        // A blind session seals everything, the Ghost comparison included. And the comparison is of a session
        // standing still: if the session starts moving (a new one begun, an evaluator's clock), go back to it.
        const moving = this.controller.mode === 'live' || this.controller.mode === 'replay';
        if ((this.controller.blind || moving) && this.view === 'ghost') {
          if (this.open) this.setView('session');
          else this.view = 'session';
        }
        if (this.open && this.sealed !== this.controller.blind) this.build();
      },
    });
  }

  // ------------------------------------------------------------ plumbing ---

  dockWidth(): number {
    if (!this.open || window.innerWidth <= 900) return 0;
    return this.root.getBoundingClientRect().width;
  }

  toggle(): void {
    this.open = !this.open;
    this.root.hidden = !this.open;
    if (this.open) {
      this.built = false;
      this.build();
      if (this.view === 'ghost' && !this.controller.blind) this.ghost.activate();
    } else if (this.ghost.active) this.leaveGhost();
    this.onLayout(this.dockWidth());
  }

  /** Whether the Ghost comparison can be opened now, and if not, why. Never depends on a hidden condition. */
  canGhost(): { ok: true } | { ok: false; reason: string } {
    if (this.controller.mode === 'idle') return { ok: false, reason: 'no session yet' };
    if (this.controller.blind) return { ok: false, reason: 'sealed until the session ends' };
    return { ok: true };
  }

  setView(view: ObservatoryView): void {
    if (view === 'ghost' && !this.canGhost().ok) return;
    if (view === this.view && (view !== 'ghost' || this.ghost.active)) return;
    this.view = view;
    if (!this.open) {
      if (view === 'ghost') this.toggle();
      return;
    }
    if (view === 'ghost') this.ghost.activate();
    else if (this.ghost.active) this.leaveGhost();
    this.syncView();
    this.onLayout(this.dockWidth());
  }

  private leaveGhost(): void {
    this.ghost.deactivate();
    this.hooks.restoreStage();
  }

  private syncView(): void {
    const ghost = this.view === 'ghost' && !this.sealed;
    this.root.classList.toggle('ghosting', ghost);
    for (const b of Array.from(this.root.querySelectorAll('[data-view]'))) b.classList.toggle('on', (b as HTMLElement).dataset.view === this.view);
    for (const el of Array.from(this.root.querySelectorAll('.obs-session-only'))) (el as HTMLElement).hidden = ghost;
    this.ghostRoot.hidden = !ghost;
    this.dirty = true;
  }

  /** The transport and timeline actions of the session view, for Keylight commands. */
  act(action: string): void {
    if (!this.built || this.view !== 'session') return;
    this.onBar(action);
  }

  /** Whether the session view's transport is on screen (Observatory open, not sealed, not showing the Ghost comparison). */
  get sessionShown(): boolean {
    return this.open && this.built && !this.sealed && this.view === 'session';
  }

  get following(): boolean {
    return this.timeline.follow;
  }

  /** Whether "play" can do anything from here. */
  canPlay(): boolean {
    const c = this.controller;
    return !(c.mode === 'paused' && c.ended && (!c.source || c.sim.tick >= c.source.endTick));
  }

  attentionReed(): number | null {
    if (this.controller.blind) return null;
    // Called every frame; a snapshot copies the organism's whole memory, so take one per tick at most.
    const sim = this.controller.sim;
    if (this.attention && this.attention.sim === sim && this.attention.tick === sim.tick) return this.attention.reed;
    const snap = sim.counterpart.snapshot() as Partial<AdaptiveSnapshot>;
    // Attention is a position in the organism's frame; show it where that site sits for the human.
    const reed = snap.kind !== 'adaptive' || snap.attention === undefined ? null : sim.mapping.toReed(Math.round(snap.attention));
    this.attention = { sim, tick: sim.tick, reed };
    return reed;
  }

  /** The log to show: the whole recording when one is being reviewed, else the live log. */
  private activeLog(): readonly SimEvent[] {
    const source = this.controller.source;
    if (!source) {
      this.fullLog = null;
      return this.controller.sim.log;
    }
    if (!this.fullLog || this.fullLog.source !== source) {
      this.fullLog = { source, log: replay(source).log };
    }
    return this.fullLog.log;
  }

  private selectDecision(id: number): void {
    this.selectedDecision = id;
    this.selectedRaw = null;
    this.timeline.selectedDecision = id;
    this.tab = 'inspect';
    this.lastInspectKey = '';
    this.dirty = true;
    this.syncTabs();
  }

  // --------------------------------------------------------------- frame ---

  frame(fps: number, voices: number): void {
    if (!this.open) return;
    this.perf = { fps, voices };
    if (this.controller.blind) return;
    if (!this.built) this.build();
    if (this.view === 'ghost') {
      this.ghost.frame();
      return;
    }
    this.index.sync(this.activeLog());
    const c = this.controller;
    this.timeline.draw(c.sim.tick);
    this.drawScrub();
    this.frameCount++;
    if (this.frameCount % 6 === 0) this.syncHeader();
    const moving = c.mode === 'live' || c.mode === 'replay';
    // The Picture tab reports frames, which keep coming while time stands still.
    if (this.dirty || ((moving || this.tab === 'picture') && this.frameCount % (this.tab === 'picture' ? 30 : REFRESH_EVERY_FRAMES) === 0)) {
      this.dirty = false;
      this.renderBody();
    }
  }

  // --------------------------------------------------------------- build ---

  private build(): void {
    const c = this.controller;
    this.sealed = c.blind;
    if (c.blind) {
      this.built = false;
      this.root.innerHTML = `<div class="obs-sealed"><h2 style="font-size:11px;letter-spacing:.32em;text-transform:uppercase;font-weight:500">Sealed</h2><p>This is a blind session: which counterpart is present is withheld, and so is everything that would give it away.</p><p>End the experiment to open the record.</p><p><button data-do="end">end and reveal</button> <button data-do="close">keep playing</button></p></div>`;
      this.root.onclick = (e) => {
        const act = (e.target as HTMLElement).dataset.do;
        if (act === 'end') c.end();
        else if (act === 'close') this.toggle();
      };
      this.root.classList.remove('ghosting');
      return;
    }
    this.root.onclick = null;
    this.root.innerHTML = `
      <div class="obs-head">
        <h2>Observatory</h2>
        <span class="obs-views"><button data-view="session" title="The session and the organism's own records">Session</button><button data-view="ghost" title="Ghost Twin: replay this performance to differently built counterparts, and listen (G)">Ghost twin</button></span>
        <span class="obs-badge obs-session-only" data-el="badge"></span>
        <span class="obs-mono obs-session-only" data-el="time"></span>
        <span class="obs-badge caveat obs-session-only" data-el="caveat" hidden></span>
        <span class="obs-spacer"></span>
        <span class="obs-mono obs-dim" data-el="condition"></span>
        <button data-do="keys" title="Show what the keyboard can do here (?)">keys</button>
        <button data-do="close" title="Close (O or Esc)">×</button>
      </div>
      <div class="obs-bar obs-session-only">
        <button data-do="start" title="Seek to the beginning">⏮</button>
        <button data-do="play" data-el="play" title="Space"></button>
        <button data-do="step1" title="Advance one tick (10 ms)">+1</button>
        <button data-do="step10" title="Advance ten ticks">+10</button>
        <button data-do="step100" title="Advance one second">+1 s</button>
        <select data-el="speed" title="Replay speed">
          <option value="0.25">¼×</option><option value="0.5">½×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option>
        </select>
        <button data-do="branch" data-el="branch" title="Leave the recording here and continue live: what if you had played differently?">branch from here</button>
        <span class="obs-spacer"></span>
        <button data-do="zoomin" title="Zoom in">+</button>
        <button data-do="zoomout" title="Zoom out">−</button>
        <button data-do="follow" data-el="follow" title="Keep the cursor in view">follow</button>
      </div>
      <div class="obs-timeline-wrap obs-session-only"></div>
      <div class="obs-hint obs-session-only">click: inspect nearest decision · double-click: seek there · drag: pan · scroll: zoom · strip below: whole session</div>
      <div class="obs-tabs obs-session-only" data-el="tabs">${TABS.map((t) => `<button data-tab="${t.key}">${t.label}</button>`).join('')}</div>
      <div class="obs-body obs-session-only" data-el="body"></div>`;
    this.root.appendChild(this.ghostRoot);
    const el = <T extends HTMLElement>(name: string): T => this.root.querySelector(`[data-el="${name}"]`) as T;
    const wrap = this.root.querySelector('.obs-timeline-wrap') as HTMLElement;
    wrap.appendChild(this.timeline.canvas);
    const scrub = document.createElement('canvas');
    scrub.className = 'obs-scrub';
    wrap.appendChild(scrub);
    this.els = {
      badge: el('badge'),
      time: el('time'),
      condition: el('condition'),
      caveat: el('caveat'),
      play: el('play'),
      branch: el('branch'),
      follow: el('follow'),
      speed: el('speed'),
      scrub,
      tabs: el('tabs'),
      body: el('body'),
    };
    scrub.addEventListener('pointerdown', (e) => {
      const end = Math.max(this.index.endTick, c.sim.tick, 1);
      c.seek(Math.round((e.offsetX / scrub.clientWidth) * end));
      this.timeline.follow = true;
    });
    this.els.speed.addEventListener('change', () => c.setRate(Number(this.els.speed.value)));
    this.root.querySelector('.obs-bar')?.addEventListener('click', (e) => this.onBar((e.target as HTMLElement).dataset.do));
    this.root.querySelector('.obs-head')?.addEventListener('click', (e) => {
      const d = (e.target as HTMLElement).dataset;
      if (d.do === 'close') this.toggle();
      else if (d.do === 'keys') this.hooks.toggleKeys();
      else if (d.view) this.setView(d.view as ObservatoryView);
    });
    this.els.tabs.addEventListener('click', (e) => {
      const tab = (e.target as HTMLElement).dataset.tab as Tab | undefined;
      if (!tab) return;
      this.tab = tab;
      this.lastInspectKey = '';
      this.dirty = true;
      this.syncTabs();
    });
    this.els.body.addEventListener('click', (e) => this.onBodyClick(e));
    this.els.body.addEventListener('change', (e) => this.onBodyChange(e));
    this.built = true;
    this.dirty = true;
    this.syncTabs();
    this.syncHeader();
    this.syncView();
  }

  private onBar(action: string | undefined): void {
    const c = this.controller;
    switch (action) {
      case 'start':
        c.seek(0);
        this.timeline.follow = true;
        break;
      case 'play':
        if (c.mode === 'paused') {
          c.play(Number(this.els.speed.value));
          this.timeline.follow = true;
        } else c.pause();
        break;
      case 'step1':
      case 'step10':
      case 'step100': {
        if (c.mode !== 'paused') c.pause();
        const n = action === 'step1' ? 1 : action === 'step10' ? 10 : 100;
        for (let i = 0; i < n; i++) c.stepOnce();
        this.dirty = true;
        break;
      }
      case 'branch':
        c.branch();
        break;
      case 'zoomin':
        this.timeline.zoom(0.6);
        break;
      case 'zoomout':
        this.timeline.zoom(1 / 0.6);
        break;
      case 'follow':
        this.timeline.follow = !this.timeline.follow;
        break;
    }
    this.syncHeader();
  }

  private syncTabs(): void {
    if (!this.built) return;
    for (const b of Array.from(this.els.tabs.children)) {
      b.classList.toggle('on', (b as HTMLElement).dataset.tab === this.tab);
    }
  }

  private syncHeader(): void {
    if (!this.built) return;
    const c = this.controller;
    const reviewing = c.source !== null;
    const label = c.mode === 'live' ? 'live' : c.mode === 'replay' ? 'replay' : c.ended ? 'ended' : 'paused';
    this.els.badge.textContent = label + (c.branchedFrom && c.mode === 'live' ? ' · branch' : '');
    this.els.badge.className = `obs-badge obs-session-only ${c.mode}`;
    const end = reviewing ? ` / ${clock(c.source!.endTick)}` : '';
    this.els.time.textContent = `${clock(c.sim.tick)}${end}  ·  tick ${c.sim.tick}`;
    const cfg = c.sim.config;
    this.els.condition.textContent = `${cfg.counterpart.kind} · seed ${cfg.seed} · ${cfg.mapping}`;
    // A record that does not replay to what was recorded is shown, but never unlabelled.
    const p = reviewing ? c.provenance : null;
    this.els.caveat.hidden = !p || p.status === 'reproduced';
    if (p) {
      this.els.caveat.textContent = p.exploratory ? 'exploratory replay — not the recorded behaviour' : p.status === 'legacy-reproduced' ? 'reproduced · provenance unknown' : 'reproduced · different simulation';
      this.els.caveat.classList.toggle('warn', p.exploratory);
      this.els.caveat.title = [p.headline, ...p.detail].join('\n');
    }
    this.els.play.textContent = c.mode === 'paused' ? '▶' : '⏸';
    this.els.play.disabled = c.mode === 'paused' && c.ended && (!c.source || c.sim.tick >= c.source.endTick);
    this.els.branch.disabled = !reviewing;
    this.els.follow.classList.toggle('on', this.timeline.follow);
  }

  private drawScrub(): void {
    const canvas = this.els.scrub;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0) return;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(196,208,216,0.05)';
    ctx.fillRect(0, 0, w, h);
    const end = Math.max(this.index.endTick, this.controller.sim.tick, 1);
    const stride = Math.max(1, Math.floor(this.index.impulses.length / 4000));
    for (let i = 0; i < this.index.impulses.length; i += stride) {
      const e = this.index.impulses[i]!;
      if (e.kind !== 'onset') continue;
      ctx.fillStyle = e.source === 'human' ? 'rgba(246,178,102,0.7)' : 'rgba(104,226,200,0.7)';
      ctx.fillRect((e.tick / end) * w, e.source === 'human' ? 3 : h / 2 + 1, 1, h / 2 - 4);
    }
    const t0 = this.timeline.viewEnd - this.timeline.span;
    ctx.strokeStyle = 'rgba(196,208,216,0.45)';
    ctx.strokeRect((Math.max(0, t0) / end) * w + 0.5, 0.5, Math.max(2, ((this.timeline.viewEnd - Math.max(0, t0)) / end) * w), h - 1);
    ctx.fillStyle = '#e8d9ff';
    for (const mark of this.controller.annotations.marks) ctx.fillRect((mark.tick / end) * w - 0.5, 0, 2, h);
    ctx.fillStyle = '#fff';
    ctx.fillRect((this.controller.sim.tick / end) * w, 0, 1, h);
  }

  // ---------------------------------------------------------------- body ---

  private snapshot(): Partial<AdaptiveSnapshot> & { kind: string } {
    return this.controller.sim.counterpart.snapshot() as Partial<AdaptiveSnapshot> & { kind: string };
  }

  private renderBody(): void {
    const body = this.els.body;
    if (this.tab === 'inspect') {
      const outcomeKnown = this.selectedDecision !== null && this.index.outcomes.has(this.selectedDecision);
      const expectKnown = this.selectedDecision !== null && this.index.expects.has(this.selectedDecision);
      const key = `${this.selectedDecision}|${outcomeKnown}|${expectKnown}|${this.selectedRaw ? this.selectedRaw.tick : ''}|${this.index.decisions.length > 0}`;
      if (key === this.lastInspectKey) return; // Do not disturb someone reading.
      this.lastInspectKey = key;
      body.innerHTML = this.renderInspect();
      return;
    }
    // Keep form state on the session tab while time advances.
    const focused = document.activeElement;
    const editing = focused instanceof HTMLInputElement || focused instanceof HTMLSelectElement;
    if ((this.tab === 'session' || this.tab === 'marks' || this.tab === 'picture') && body.dataset.tab === this.tab && editing && body.contains(focused) && !this.forceBody) return;
    this.forceBody = false;
    const scroll = body.scrollTop;
    body.dataset.tab = this.tab;
    body.innerHTML =
      this.tab === 'motifs'
        ? this.renderMotifs()
        : this.tab === 'conventions'
          ? this.renderConventions()
          : this.tab === 'policy'
            ? this.renderPolicy()
            : this.tab === 'frames'
              ? this.renderFrames()
              : this.tab === 'log'
                ? this.renderLog()
                : this.tab === 'marks'
                  ? this.renderMarks()
                  : this.tab === 'picture'
                    ? renderPicture(this.hooks.visual.report())
                    : this.renderSession();
    body.scrollTop = scroll;
  }

  private notAdaptive(): string {
    const kind = this.controller.sim.config.counterpart.kind;
    const why: Record<string, string> = {
      passive: 'The passive condition has no counterpart: only the substrate responds.',
      echo: 'The echo counterpart has no memory, beliefs or policy. It replays each phrase after a fixed silence.',
      yoked: 'The yoked counterpart replays motor commands recorded in an earlier session, regardless of what happens now.',
    };
    return `<p class="obs-dim">${why[kind] ?? ''} There is no internal state of this kind to show; the timeline above still shows everything that happened.</p>`;
  }

  private renderInspect(): string {
    if (this.selectedRaw) {
      return `<h3>event at ${clock(this.selectedRaw.tick)}</h3><div class="obs-json">${esc(JSON.stringify(this.selectedRaw, null, 2))}</div>`;
    }
    if (this.selectedDecision === null) {
      if (this.index.decisions.length === 0) {
        return this.controller.sim.config.counterpart.kind === 'adaptive'
          ? '<p class="obs-dim">No decisions yet. Play something, or wait.</p>'
          : this.notAdaptive();
      }
      const last = this.index.decisions[this.index.decisions.length - 1]!;
      return `<p class="obs-dim">Click a diamond on the timeline to inspect that decision, or <a href="#" data-decision="${last.trace.decisionId}" style="color:var(--teal)">inspect the most recent one</a>.</p>`;
    }
    return renderDecision(this.index, this.selectedDecision, this.controller.sim.config.siteCount);
  }

  private renderMotifs(): string {
    const snap = this.snapshot();
    if (snap.kind !== 'adaptive' || !snap.motifs) return this.notAdaptive();
    const rows = this.controller.sim.config.siteCount;
    const cards = [...snap.motifs]
      .sort((a, b) => b.strength - a.strength)
      .map((m) => {
        const colour = m.origin === 'other' ? '#f6b266' : m.origin === 'innate' ? '#c4d0d8' : '#68e2c8';
        const shared =
          m.origin !== 'other' && m.heard > 0
            ? ' · <b style="color:#f6b266">played back by the other</b>'
            : m.origin === 'other' && m.played > 0
              ? ' · <b style="color:#68e2c8">played by the organism</b>'
              : '';
        return `<div class="obs-motif">${shapeGlyph(m.shape, colour, rows)}<div><b>#${m.id}</b> ${m.origin}${m.parents.length ? ` ← ${m.parents.map((p) => '#' + p).join(', ')}` : ''}${shared}<br>strength ${f2(m.strength)} · habituation ${f2(m.habituation)}<br>heard ${m.heard}× · played ${m.played}× · last ${clock(m.lastTick)}<br>intervals [${m.shape.intervals.join(', ')}] · rhythm [${m.shape.rhythm.map((r) => r.toFixed(2)).join(', ')}]</div></div>`;
      })
      .join('');
    return `<p class="obs-dim">Motif memory at the cursor (${snap.motifs.length} stored; weakest is forgotten when full). Shapes are drawn from the stored intervals and rhythm, in the organism's frame.</p><div class="obs-motifs">${cards}</div>`;
  }

  private renderConventions(): string {
    const snap = this.snapshot();
    if (snap.kind !== 'adaptive' || !snap.conventions) return this.notAdaptive();
    const sorted = [...snap.conventions].sort((a, b) => b.strength - a.strength);
    const part = (direction: string, title: string, valueColumn: boolean): string => {
      const rows = sorted
        .filter((c) => c.direction === direction)
        .map(
          (c) =>
            `<tr><td>#${c.cue} → #${c.response}</td><td>${f2(c.strength)}</td><td>${c.count}</td>${valueColumn ? `<td>${f2(c.value)}</td>` : ''}<td>${clock(c.lastTick)}</td></tr>`,
        )
        .join('');
      return `<h4>${title}</h4>${rows ? `<table class="obs-table"><thead><tr><th>cue → response</th><th>strength</th><th>seen</th>${valueColumn ? '<th>value</th>' : ''}<th>last</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="obs-dim">None yet.</p>'}`;
    };
    return (
      part('i-then-they', 'Predictions — when I play X, they play Y', false) +
      part('they-then-i', 'Habits of reply — when they play X, answering Y was worth…', true) +
      '<p class="obs-note">Every new observation weakens all other conventions of the same kind slightly; conventions involving a forgotten motif are dropped with it.</p>'
    );
  }

  private renderPolicy(): string {
    const snap = this.snapshot();
    if (snap.kind !== 'adaptive' || !snap.q || !snap.uses || !snap.habit) return this.notAdaptive();
    const head = `<tr><th>context</th>${STRATEGY_NAMES.map((s) => `<th>${s}</th>`).join('')}</tr>`;
    const rows = CONTEXT_NAMES.map((c) => {
      const cells = STRATEGY_NAMES.map((s) => {
        const q = snap.q![c][s];
        if (q === null) return '<td class="obs-dim">·</td>';
        return `<td style="background:rgba(104,226,200,${(q * 0.35).toFixed(3)})" title="chosen ${snap.uses![c][s]}×">${f2(q)}<span class="obs-dim"> ${snap.uses![c][s]}</span></td>`;
      }).join('');
      return `<tr><td>${c}</td>${cells}</tr>`;
    }).join('');
    const habit = STRATEGY_NAMES.map((s) => `<td>${f2(snap.habit![s])}</td>`).join('');
    return `<p class="obs-dim">Learned value of each response strategy in each context at the cursor (small number: times chosen). Values start at fixed priors, move toward observed reward, and relax back slowly.</p><table class="obs-table"><thead>${head}</thead><tbody>${rows}<tr><td>recent use</td>${habit}</tr></tbody></table>`;
  }

  private renderFrames(): string {
    const snap = this.snapshot();
    if (snap.kind !== 'adaptive' || !snap.frames) return this.notAdaptive();
    const meter = (v: number, colour: string): string => `<span class="obs-meter"><i style="width:${(Math.min(1, v) * 100).toFixed(1)}%;background:${colour}"></i></span>`;
    const colours = { alternate: '#68e2c8', together: '#f6b266', absent: '#8a949c' } as const;
    const beliefs = FRAME_NAMES.map((f) => `<tr><td>${f}</td><td style="text-align:left">${meter(snap.frames![f], colours[f])}${f2(snap.frames![f])}</td></tr>`).join('');
    const likelihood = Object.entries(FRAMES.likelihood)
      .map(([k, v]) => `<tr><td>${k}</td>${FRAME_NAMES.map((f) => `<td>${f2(v[f])}</td>`).join('')}</tr>`)
      .join('');
    const recent = this.index.frames
      .filter((f) => f.tick <= this.controller.sim.tick)
      .slice(-10)
      .reverse()
      .map((f) => `<tr><td>${clock(f.tick)}</td><td>${esc(f.trace.evidence)}</td>${FRAME_NAMES.map((n) => `<td>${f2(f.trace.before[n])} → ${f2(f.trace.after[n])}</td>`).join('')}</tr>`)
      .join('');
    return `
      <h4>Belief over interaction frames</h4>
      <table class="obs-table narrow"><tbody>${beliefs}</tbody></table>
      <p class="obs-dim">alternate: we take turns · together: we sound at once · absent: the other is not addressing me. A frame is sampled from this belief at every decision.</p>
      <h4>Recent evidence</h4>
      ${recent ? `<table class="obs-table"><thead><tr><th>at</th><th>evidence</th>${FRAME_NAMES.map((n) => `<th>${n}</th>`).join('')}</tr></thead><tbody>${recent}</tbody></table>` : '<p class="obs-dim">None yet.</p>'}
      <h4>Timing, perception, body</h4>
      <table class="obs-table narrow"><tbody>
        <tr><td>expected reply latency</td><td>${((snap.latencyMean ?? 0) / TICK_HZ).toFixed(2)} s ± ${((snap.latencySd ?? 0) / TICK_HZ).toFixed(2)} s</td></tr>
        <tr><td>pulse (other's typical interval)</td><td>${((snap.beat ?? 0) / TICK_HZ).toFixed(2)} s</td></tr>
        <tr><td>loudness model</td><td>${f2(snap.loudness)}</td></tr>
        <tr><td>detection threshold</td><td>${f2(snap.threshold)}</td></tr>
        <tr><td>attention centre (site)</td><td>${f2(snap.attention)}</td></tr>
        <tr><td>stamina</td><td>${f2(snap.stamina)}</td></tr>
        <tr><td>worth of calling out (recent)</td><td>${f2(snap.callValue)}</td></tr>
        <tr><td>accompaniment offset (sites)</td><td>${snap.accompanyOffset ?? '—'}</td></tr>
      </tbody></table>
      <h4>Likelihoods used (fixed parameters)</h4>
      <table class="obs-table"><thead><tr><th>evidence</th>${FRAME_NAMES.map((n) => `<th>P(· | ${n})</th>`).join('')}</tr></thead><tbody>${likelihood}</tbody></table>`;
  }

  private renderLog(): string {
    const cursor = this.controller.sim.tick;
    const kinds = ['all', 'decision', 'outcome', 'expect', 'phrase', 'interpret', 'frame', 'percept', 'yield', 'accompany', 'impulse', 'command'];
    const rows: string[] = [];
    const log = this.index.log;
    for (let i = log.length - 1; i >= 0 && rows.length < 160; i--) {
      const e = log[i]!;
      if (e.tick > cursor) continue;
      const kind = e.type === 'trace' ? e.trace.kind : e.type;
      if (kind === 'state') continue;
      if (this.logFilter !== 'all' && kind !== this.logFilter) continue;
      if (this.logFilter === 'all' && (kind === 'percept' || kind === 'impulse' || kind === 'command')) continue;
      rows.push(`<tr class="click" data-log="${i}"><td>${clock(e.tick)}</td><td>${kind}</td><td class="wrap">${esc(this.summarise(e))}</td></tr>`);
    }
    return `<p><select data-el="logfilter">${kinds.map((k) => `<option${k === this.logFilter ? ' selected' : ''}>${k}</option>`).join('')}</select> <span class="obs-dim">newest first, up to the cursor · click a row for the full record${this.logFilter === 'all' ? ' · percepts, impulses and commands hidden unless selected' : ''}</span></p><table class="obs-table"><tbody>${rows.join('')}</tbody></table>`;
  }

  private summarise(e: SimEvent): string {
    if (e.type === 'impulse') return `${e.source} ${e.kind} reed ${e.reed} / site ${e.site}${e.kind === 'onset' ? ` energy ${f2(e.energy)}` : ''}`;
    if (e.type === 'command') return `commit site ${e.site} for ${clock(e.atTick)} energy ${f2(e.energy)}${e.holdTicks ? ` hold ${e.holdTicks}` : ''}`;
    const t = e.trace;
    switch (t.kind) {
      case 'decision':
        return `#${t.decisionId} ${t.context} → ${t.chosen} (${t.detail}) under ${t.actingFrame}`;
      case 'outcome':
        return `#${t.decisionId} ${t.strategy}: ${t.replied ? 'reply' : 'silence'}${t.overlapped ? ' (overlapped)' : ''}, reward ${f2(t.reward)}, value ${f2(t.qBefore)}→${f2(t.qAfter)}`;
      case 'expect':
        return `#${t.decisionId} expects reply by ${clock(t.closesAt)}, motif ${t.predictedMotifId === null ? '—' : '#' + t.predictedMotifId} (${t.predictionSource})`;
      case 'phrase':
        return `${t.who} phrase #${t.phraseId}: sites ${t.notes.map((n) => n.site).join(' ')} (${t.closedBy})`;
      case 'interpret':
        return `phrase #${t.phraseId} → ${t.context}, ${t.motifId === null ? 'not stored' : `motif #${t.motifId}`}${t.created ? ' (new)' : ''}; best ${t.candidates[0] ? `#${t.candidates[0].motifId} ${f2(t.candidates[0].similarity)}` : '—'}`;
      case 'frame':
        return `${t.evidence}: ${FRAME_NAMES.map((f) => `${f} ${f2(t.after[f])}`).join(' ')}`;
      case 'percept':
        return `site ${t.sensedSite} energy ${f2(t.sensedEnergy)} → ${t.quality}${t.perceivedSite !== null && t.perceivedSite !== t.sensedSite ? ` as ${t.perceivedSite}` : ''} (threshold ${f2(t.threshold)})`;
      case 'yield':
        return `#${t.decisionId} ${t.yielded ? `gave way, dropped ${t.droppedNotes}` : 'kept playing'} under ${t.actingFrame}`;
      case 'accompany':
        return `plays along: site ${t.site} at ${clock(t.predictedTick)} (predicted from interval ${t.basedOnIoi})`;
      default:
        return '';
    }
  }

  private renderMarks(): string {
    const c = this.controller;
    const rows = c.annotations.marks
      .map(
        (m) =>
          `<tr><td><a href="#" data-mark="${m.id}" title="Seek to this moment" style="color:var(--teal)">@${m.id}</a></td><td>${clock(m.tick)}</td><td class="wrap"><input type="text" data-note="${m.id}" value="${esc(m.note ?? '')}" maxlength="2000" placeholder="what did you notice?" aria-label="Note for mark ${m.id}"></td><td><button data-unmark="${m.id}" title="Remove this mark" aria-label="Remove mark ${m.id}">×</button></td></tr>`,
      )
      .join('');
    return `
      <p><button data-do="mark">mark this moment</button> <span class="obs-dim">cursor at ${clock(c.sim.tick)} · press <b>M</b> at any time, including while playing</span></p>
      ${rows ? `<table class="obs-table obs-marks"><thead><tr><th>mark</th><th>at</th><th style="text-align:left">note</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="obs-dim">No marks yet.</p>'}
      <p class="obs-note">A mark names a moment of simulation time; the note is yours. Marks travel with exported recordings and can be cited as @m1, @m2, … They are not shown to the organism, are not part of the behavioural digest, and removing one never frees its number for reuse.</p>`;
  }

  private renderProvenance(): string {
    const c = this.controller;
    const p = c.provenance;
    if (!c.source) return '<p class="obs-dim">A live session, being recorded by this build. Nothing to verify until it is ended or exported.</p>';
    if (!p) return `<p class="obs-dim">Recorded in this page by this build${c.branchedFrom ? ', as a branch of another session' : ''}.</p>`;
    const by = p.recordedBy;
    const commit = by.build && by.build.commit !== 'unknown' ? `<a href="${REPOSITORY}/tree/${esc(by.build.commit)}" target="_blank" rel="noopener" style="color:var(--teal)">${esc(by.build.commit.slice(0, 7))}</a>${by.build.dirty ? ' + uncommitted changes' : ''}` : 'not recorded';
    return `
      <p class="${p.exploratory ? 'obs-warn' : 'obs-ok'}">${esc(p.headline)}</p>
      ${p.detail.map((d) => `<p class="obs-dim">${esc(d)}</p>`).join('')}
      <table class="obs-table narrow"><tbody>
        <tr><td>status</td><td>${p.status}</td></tr>
        <tr><td>recording schema</td><td>${by.schema}</td></tr>
        <tr><td>recorded by simulation</td><td>${by.sim ? esc(describeSim(by.sim)) : 'not recorded'}</td></tr>
        <tr><td>recorded by build</td><td>${by.build ? `${esc(by.build.app === 'unknown' ? 'unversioned' : 'v' + by.build.app)} · ` : ''}${commit}</td></tr>
        ${by.engine ? `<tr><td>recorded in</td><td class="wrap">${esc(by.engine)}</td></tr>` : ''}
        <tr><td>digest recorded / replayed</td><td>${p.digest.recorded} / ${p.digest.replayed}</td></tr>
      </tbody></table>`;
  }

  private renderBuild(): string {
    const build = buildIdentity();
    const reference = SIM_MANIFEST[SIM_IDENTITY.behaviour];
    const commit = build.commit === 'unknown' ? 'unknown' : `<a href="${REPOSITORY}/tree/${esc(build.commit)}" target="_blank" rel="noopener" style="color:var(--teal)">${esc(build.commit.slice(0, 12))}</a>${build.dirty ? ' + uncommitted changes' : ''}`;
    return `
      <h4>This build</h4>
      <table class="obs-table narrow" data-el="build"><tbody>
        <tr><td>application</td><td>${esc(build.app === 'unknown' ? 'unversioned' : 'v' + build.app)}</td></tr>
        <tr><td>source revision</td><td>${commit}</td></tr>
        <tr><td>simulation behaviour</td><td>version ${SIM_IDENTITY.behaviour}</td></tr>
        <tr><td>parameters</td><td>${SIM_IDENTITY.params}</td></tr>
        <tr><td>behaviour fingerprint (reference)</td><td>${reference ? reference.fingerprint : 'none'}</td></tr>
        <tr><td>recording schema</td><td>writes ${RECORDING_VERSION} (${INTERVENTION_RECORDING_VERSION} for a counterpart with interventions) · reads ${SUPPORTED_RECORDING_VERSIONS.join(', ')}</td></tr>
        <tr><td>logical clock</td><td>${SIM_IDENTITY.tickHz} ticks per second</td></tr>
      </tbody></table>
      <p><button data-do="selfcheck" title="Run the reference battery in this browser and compare with the manifest">self-check this browser</button> <span class="obs-mono">${esc(this.selfCheckText)}</span></p>
      <p class="obs-note">Only the simulation behaviour version and parameters decide whether a recording means the same thing here. The application version and revision say which code to return to.</p>`;
  }

  private download(text: string, name: string): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    // Revoked on a later turn: some browsers begin the download asynchronously.
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  private renderSession(): string {
    const c = this.controller;
    const cfg = c.sim.config;
    const src = c.source;
    const conditions = ['adaptive', 'echo', 'passive', 'yoked', 'blind'];
    const fixtures = Object.keys(FIXTURES)
      .map((path) => `<button data-fixture="${esc(path)}">${esc(path.split('/').pop()!.replace('.json', ''))}</button>`)
      .join(' ');
    return `
      <h4>This session</h4>
      <table class="obs-table narrow"><tbody>
        <tr><td>counterpart</td><td>${cfg.counterpart.kind}${src?.meta.blind ? ' <span class="obs-dim">(was blind to the participant)</span>' : ''}</td></tr>
        <tr><td>seed</td><td>${cfg.seed}</td></tr>
        <tr><td>frame mapping</td><td>${cfg.mapping}</td></tr>
        <tr><td>duration</td><td>${clock(src ? src.endTick : c.sim.tick)} <span class="obs-dim">(${src ? src.endTick : c.sim.tick} ticks)</span></td></tr>
        <tr><td>inputs recorded</td><td>${src ? src.inputs.length : c.sim.inputs.length}</td></tr>
        <tr><td>marks</td><td>${c.annotations.marks.length}</td></tr>
        ${src ? `<tr><td>recording digest</td><td>${src.digest}</td></tr>` : ''}
        ${src?.meta.label ? `<tr><td>label</td><td class="wrap">${esc(src.meta.label)}</td></tr>` : ''}
        ${c.branchedFrom ? `<tr><td>branched from</td><td>${c.branchedFrom.digest} at ${clock(c.branchedFrom.atTick)}</td></tr>` : ''}
      </tbody></table>
      <p><button data-do="end"${c.ended ? ' disabled' : ''}>end session</button> <button data-do="export" title="Compact: configuration, seed, your inputs, marks. Everything else is regenerated on replay.">export recording</button> <button data-do="audit" title="For an auditor: the recording plus verification, regenerated events and decision traces, and summaries.">export audit</button> <button data-do="import">import…</button> <button data-do="verify"${src ? '' : ' disabled'}>verify replay</button><input type="file" accept="application/json,.json" data-el="file" hidden></p>
      <p class="obs-mono wrap" data-el="verify">${esc(this.verifyText)}</p>
      <h4>Provenance</h4>
      ${this.renderProvenance()}
      <h4>Demonstration</h4>
      <p>${Object.keys(DEMOS)
        .map((path) => `<button data-fixture="${esc(path)}">${esc(path.split('/').pop()!.replace('.json', ''))}</button>`)
        .join(' ')}</p>
      <p class="obs-dim">Forty-five seconds: an authored participant plays; the organism answers, prepares a longer answer, is interrupted, and gives up what it had prepared. Only the participant is scripted (<code>experiments/makeDemo.ts</code>). Press ▶; the marks (<b>[</b> and <b>]</b>) name the moments.</p>
      <h4>Bundled recordings</h4>
      <p>${fixtures}</p>
      <p class="obs-dim">Synthetic sessions (a scripted participant, the adaptive organism). Load one, press ▶, and touch the instrument at any moment to branch.</p>
      <h4>New session</h4>
      <div class="obs-form">
        <label>counterpart</label><select data-el="newcondition">${conditions.map((k) => `<option${k === cfg.counterpart.kind ? ' selected' : ''}>${k}</option>`).join('')}</select>
        <label>seed</label><input type="number" data-el="newseed" value="${cfg.seed}">
        <label>frame mapping</label><select data-el="newmapping">${MAPPING_NAMES.map((m) => `<option${m === cfg.mapping ? ' selected' : ''}>${m}</option>`).join('')}</select>
        <span></span><span><button data-do="new">begin</button> <button data-do="newrandom">begin with a fresh seed</button></span>
      </div>
      <p class="obs-note">blind draws one of ${this.hooks.blindConditions.join(', ')} from the seed and seals the observatory until the session is ended. The frame mapping changes how reeds correspond to substrate sites without changing either party: identity keeps neighbours neighbours; mirror reverses the order; scatter makes neighbouring reeds distant sites.</p>
      <h4>Performance</h4>
      <table class="obs-table narrow"><tbody>
        <tr><td>frames per second</td><td>${this.perf.fps.toFixed(0)}</td></tr>
        <tr><td>simulation cost</td><td>${c.simMicrosPerTick.toFixed(1)} µs / tick</td></tr>
        <tr><td>audio voices</td><td>${this.perf.voices}</td></tr>
        <tr><td>events in log</td><td>${this.index.log.length}</td></tr>
      </tbody></table>
      ${this.renderBuild()}`;
  }

  // -------------------------------------------------------------- events ---

  private onBodyChange(e: Event): void {
    const target = e.target as HTMLElement;
    if (target.dataset.visual) {
      const key = target.dataset.visual as keyof VisualSettings;
      const raw = (target as HTMLInputElement | HTMLSelectElement).value;
      this.hooks.visual.set(key, (key === 'calibrationMs' ? Number(raw) : raw) as never);
      this.forceBody = true;
      this.dirty = true;
    } else if (target.dataset.el === 'logfilter') {
      this.logFilter = (target as HTMLSelectElement).value;
      this.dirty = true;
    } else if (target.dataset.el === 'file') {
      const file = (target as HTMLInputElement).files?.[0];
      if (file) void file.text().then((text) => this.loadText(text));
    } else if (target.dataset.note) {
      this.controller.annotate(target.dataset.note, (target as HTMLInputElement).value);
    }
  }

  private loadText(text: string): void {
    try {
      const assessment = this.controller.load(parseRecording(text));
      this.verifyText = assessment.headline;
      this.selectedDecision = null;
      this.timeline.selectedDecision = null;
      this.timeline.follow = true;
    } catch (error) {
      this.verifyText = `could not load: ${(error as Error).message}`;
    }
    this.dirty = true;
  }

  private onBodyClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const c = this.controller;
    const decision = target.closest<HTMLElement>('[data-decision]');
    if (decision) {
      e.preventDefault();
      this.selectDecision(Number(decision.dataset.decision));
      return;
    }
    const markLink = target.closest<HTMLElement>('[data-mark]');
    if (markLink) {
      e.preventDefault();
      if (c.seekMark(markLink.dataset.mark as string)) this.timeline.follow = true;
      return;
    }
    if (target.dataset.unmark) {
      c.unmark(target.dataset.unmark);
      this.forceBody = true;
      return;
    }
    const row = target.closest<HTMLElement>('[data-log]');
    if (row) {
      const event = this.index.log[Number(row.dataset.log)];
      if (!event) return;
      if (event.type === 'trace' && (event.trace.kind === 'decision' || event.trace.kind === 'outcome' || event.trace.kind === 'expect')) {
        this.selectDecision(event.trace.decisionId);
      } else {
        this.selectedRaw = event;
        this.selectedDecision = null;
        this.tab = 'inspect';
        this.lastInspectKey = '';
        this.dirty = true;
        this.syncTabs();
      }
      return;
    }
    const fixture = target.dataset.fixture;
    const bundled = fixture ? (FIXTURES[fixture] ?? DEMOS[fixture]) : undefined;
    if (bundled) {
      void bundled().then((text) => this.loadText(text));
      return;
    }
    const field = <T extends HTMLElement>(name: string): T => this.els.body.querySelector(`[data-el="${name}"]`) as T;
    switch (target.dataset.do) {
      case 'end':
        c.end();
        break;
      case 'export': {
        const recording = c.recording();
        this.download(stringifyRecording(recording), `handshake-${recording.config.counterpart.kind}-${recording.config.seed}-${recording.digest}.json`);
        break;
      }
      case 'audit': {
        const recording = c.recording();
        const audit = buildAudit(recording, { engine: navigator.userAgent });
        this.download(stringifyAudit(audit), `handshake-audit-${recording.config.counterpart.kind}-${recording.config.seed}-${recording.digest}.json`);
        this.verifyText = `audit exported · ${audit.verification.headline}`;
        break;
      }
      case 'import':
        field<HTMLInputElement>('file').click();
        break;
      case 'verify': {
        if (!c.source) break;
        const assessment = assess(c.source);
        this.verifyText = `${assessment.exploratory ? '✗' : '✓'} ${assessment.headline}`;
        break;
      }
      case 'mark':
        c.mark();
        break;
      case 'selfcheck': {
        const reference = SIM_MANIFEST[SIM_IDENTITY.behaviour];
        const measured = behaviourFingerprint();
        this.selfCheckText =
          reference && reference.fingerprint === measured.fingerprint && reference.params === SIM_IDENTITY.params
            ? `✓ ${measured.fingerprint}: this browser reproduces the reference behaviour`
            : `✗ measured ${measured.fingerprint}, reference ${reference?.fingerprint ?? 'none'}: recordings may not replay identically in this browser`;
        break;
      }
      case 'new':
      case 'newrandom': {
        const seed = target.dataset.do === 'newrandom' ? (crypto.getRandomValues(new Uint32Array(1))[0] as number) : Number(field<HTMLInputElement>('newseed').value) >>> 0;
        this.selectedDecision = null;
        this.timeline.selectedDecision = null;
        this.timeline.follow = true;
        this.hooks.begin({
          condition: field<HTMLSelectElement>('newcondition').value as SessionRequest['condition'],
          seed,
          mapping: field<HTMLSelectElement>('newmapping').value as MappingName,
        });
        if (c.blind) this.build();
        break;
      }
      default:
        return;
    }
    this.dirty = true;
    this.forceBody = true;
  }
}
