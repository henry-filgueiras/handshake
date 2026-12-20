/**
 * The timeline: the two perceptual frames side by side, over time.
 *
 *   human frame     what was played, by reed (what the participant saw/heard)
 *   organism frame  what the organism perceived, by substrate site — including
 *                   what it mislocated (ring) and what it never heard (×)
 *   decisions       each choice, joined to the moment its outcome was known
 *   frames          the belief over interaction frames
 *   state           stamina and detection threshold
 */
import { FRAME_NAMES } from '../agents/trace';
import type { Mark } from '../core/marks';
import type { Tick } from '../core/time';
import { TICK_HZ } from '../core/time';
import { lowerBound, type LogIndex } from './logIndex';

const GUTTER = 74;
const LANES = [
  { key: 'human', label: 'human frame', sub: 'reeds', height: 92 },
  { key: 'organism', label: 'organism frame', sub: 'sites', height: 92 },
  { key: 'decisions', label: 'decisions', sub: '→ outcome', height: 40 },
  { key: 'frames', label: 'frames', sub: 'belief', height: 44 },
  { key: 'state', label: 'state', sub: 'stamina · threshold', height: 40 },
] as const;
const LANE_GAP = 8;
const AXIS = 16;

const AMBER = '#f6b266';
const TEAL = '#68e2c8';
const BONE = '#c4d0d8';
const MARK = '#e8d9ff';
const FRAME_COLOURS = { alternate: '#68e2c8', together: '#f6b266', absent: '#56606a' } as const;

export class Timeline {
  readonly canvas: HTMLCanvasElement;
  /** Visible span in ticks. */
  span = 30 * TICK_HZ;
  /** Right edge of the view when not following. */
  viewEnd: Tick = 0;
  follow = true;
  selectedDecision: number | null = null;
  onSelectDecision: (decisionId: number) => void = () => undefined;
  onSeek: (tick: Tick) => void = () => undefined;
  /** Marked moments to flag (core/marks.ts). */
  marks: () => readonly Mark[] = () => [];

  private readonly ctx: CanvasRenderingContext2D;
  private width = 0;
  private drag: { x: number; viewEnd: Tick; moved: boolean } | null = null;

  constructor(
    private readonly siteCount: number,
    private readonly index: () => LogIndex,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'obs-timeline';
    this.ctx = this.canvas.getContext('2d') as CanvasRenderingContext2D;
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    // A cancelled touch must not leave a drag in progress.
    const abandon = (): void => void (this.drag = null);
    this.canvas.addEventListener('pointercancel', abandon);
    this.canvas.addEventListener('lostpointercapture', abandon);
    this.canvas.addEventListener('dblclick', (e) => this.onSeek(Math.round(this.tickAt(e.offsetX))));
  }

  get height(): number {
    return LANES.reduce((h, l) => h + l.height + LANE_GAP, 0) + AXIS;
  }

  private tickAt(x: number): number {
    return this.viewEnd - this.span + ((x - GUTTER) / (this.width - GUTTER)) * this.span;
  }

  private xOf(tick: number): number {
    return GUTTER + ((tick - (this.viewEnd - this.span)) / this.span) * (this.width - GUTTER);
  }

  zoom(factor: number, aroundX = this.width): void {
    const anchor = this.tickAt(aroundX);
    const next = Math.min(40 * 60 * TICK_HZ, Math.max(3 * TICK_HZ, this.span * factor));
    const fraction = (aroundX - GUTTER) / (this.width - GUTTER);
    this.span = next;
    this.viewEnd = anchor + (1 - fraction) * next;
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      this.zoom(Math.exp(e.deltaY * 0.0022), e.offsetX);
    } else {
      this.viewEnd += (e.deltaX / (this.width - GUTTER)) * this.span;
    }
    this.follow = false;
  };

  private readonly onDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { x: e.offsetX, viewEnd: this.viewEnd, moved: false };
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.drag) return;
    const dx = e.offsetX - this.drag.x;
    if (Math.abs(dx) > 3) this.drag.moved = true;
    if (this.drag.moved) {
      this.viewEnd = this.drag.viewEnd - (dx / (this.width - GUTTER)) * this.span;
      this.follow = false;
    }
  };

  private readonly onUp = (e: PointerEvent): void => {
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.moved) return;
    // A click selects the decision nearest in time.
    const tick = this.tickAt(e.offsetX);
    const decisions = this.index().decisions;
    let best: { id: number; d: number } | null = null;
    for (const d of decisions) {
      const distance = Math.abs(d.tick - tick);
      if (!best || distance < best.d) best = { id: d.trace.decisionId, d: distance };
    }
    if (best && (best.d / this.span) * (this.width - GUTTER) < 60) this.onSelectDecision(best.id);
  };

  draw(cursor: Tick): void {
    const canvas = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = this.height;
    if (width === 0) return;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.height = `${height}px`;
    }
    this.width = width;
    const index = this.index();
    if (this.follow) this.viewEnd = cursor + this.span * 0.08;
    const t0 = this.viewEnd - this.span;
    const t1 = this.viewEnd;
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';

    let y = 0;
    const laneTop: Record<string, number> = {};
    for (const lane of LANES) {
      laneTop[lane.key] = y;
      ctx.fillStyle = 'rgba(196,208,216,0.035)';
      ctx.fillRect(GUTTER, y, width - GUTTER, lane.height);
      ctx.fillStyle = 'rgba(196,208,216,0.7)';
      ctx.fillText(lane.label, 0, y + 10);
      ctx.fillStyle = 'rgba(196,208,216,0.38)';
      ctx.fillText(lane.sub, 0, y + 23);
      y += lane.height + LANE_GAP;
    }
    const axisY = y;

    // Time axis.
    const seconds = this.span / TICK_HZ;
    const stepS = [1, 2, 5, 10, 30, 60, 120, 300].find((s) => seconds / s <= 10) ?? 600;
    ctx.fillStyle = 'rgba(196,208,216,0.4)';
    ctx.strokeStyle = 'rgba(196,208,216,0.07)';
    ctx.lineWidth = 1;
    for (let s = Math.ceil(t0 / TICK_HZ / stepS) * stepS; s * TICK_HZ <= t1; s += stepS) {
      if (s < 0) continue;
      const x = this.xOf(s * TICK_HZ);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, axisY - LANE_GAP);
      ctx.stroke();
      const m = Math.floor(s / 60);
      ctx.fillText(`${m}:${String(s % 60).padStart(2, '0')}`, x + 3, axisY + 6);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(GUTTER, 0, width - GUTTER, axisY);
    ctx.clip();

    // --- human frame: every impulse, by reed -----------------------------
    const rowY = (top: number, h: number, row: number): number => top + h - 5 - (row / (this.siteCount - 1)) * (h - 10);
    {
      const top = laneTop.human as number;
      const h = LANES[0].height;
      const from = lowerBound(index.impulses, t0 - 400);
      const openHuman = new Map<number, { tick: Tick; reed: number }>();
      for (let i = from; i < index.impulses.length; i++) {
        const e = index.impulses[i]!;
        if (e.tick > t1) break;
        const human = e.source === 'human';
        const yy = rowY(top, h, e.reed);
        if (e.kind === 'onset') {
          if (human) openHuman.set(e.ref, { tick: e.tick, reed: e.reed });
          ctx.fillStyle = human ? AMBER : TEAL;
          ctx.globalAlpha = 0.45 + 0.55 * e.energy;
          ctx.beginPath();
          ctx.arc(this.xOf(e.tick), yy, 2.4, 0, Math.PI * 2);
          ctx.fill();
        } else if (human) {
          const start = openHuman.get(e.ref);
          if (start && e.tick - start.tick > 12) {
            ctx.strokeStyle = AMBER;
            ctx.globalAlpha = 0.4;
            ctx.beginPath();
            ctx.moveTo(this.xOf(start.tick), yy);
            ctx.lineTo(this.xOf(e.tick), yy);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    // --- organism frame: its percepts and its own actions, by site -------
    {
      const top = laneTop.organism as number;
      const h = LANES[1].height;
      for (let i = lowerBound(index.percepts, t0); i < index.percepts.length; i++) {
        const p = index.percepts[i]!;
        if (p.tick > t1) break;
        const x = this.xOf(p.tick);
        const t = p.trace;
        if (t.perceivedSite === null) {
          const yy = rowY(top, h, t.sensedSite);
          ctx.strokeStyle = 'rgba(255,120,110,0.8)';
          ctx.beginPath();
          ctx.moveTo(x - 3, yy - 3);
          ctx.lineTo(x + 3, yy + 3);
          ctx.moveTo(x + 3, yy - 3);
          ctx.lineTo(x - 3, yy + 3);
          ctx.stroke();
        } else if (t.quality === 'blurred') {
          const yy = rowY(top, h, t.perceivedSite);
          ctx.strokeStyle = BONE;
          ctx.beginPath();
          ctx.arc(x, yy, 3, 0, Math.PI * 2);
          ctx.moveTo(x, yy);
          ctx.lineTo(x, rowY(top, h, t.sensedSite));
          ctx.stroke();
        } else {
          ctx.fillStyle = BONE;
          ctx.globalAlpha = 0.45 + 0.55 * t.sensedEnergy;
          ctx.beginPath();
          ctx.arc(x, rowY(top, h, t.perceivedSite), 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
      ctx.fillStyle = TEAL;
      for (let i = lowerBound(index.commands, t0 - 200); i < index.commands.length; i++) {
        const c = index.commands[i]!;
        if (c.tick > t1) break;
        const x = this.xOf(c.atTick);
        const yy = rowY(top, h, c.site);
        ctx.globalAlpha = 0.45 + 0.55 * c.energy;
        ctx.beginPath();
        ctx.arc(x, yy, 2.4, 0, Math.PI * 2);
        ctx.fill();
        if (c.holdTicks > 0) ctx.fillRect(x, yy - 0.5, this.xOf(c.atTick + c.holdTicks) - x, 1);
      }
      ctx.globalAlpha = 1;
      // Phrase brackets with the motif each was taken to be.
      for (let i = lowerBound(index.phrases, t0); i < index.phrases.length; i++) {
        const p = index.phrases[i]!;
        const notes = p.trace.notes;
        const first = notes[0];
        const last = notes[notes.length - 1];
        if (!first || !last || first.tick > t1) break;
        const self = p.trace.who === 'self';
        const x0 = this.xOf(first.tick) - 4;
        const x1 = this.xOf(last.tick) + 4;
        const by = self ? top + 3 : top + h - 2;
        ctx.strokeStyle = self ? 'rgba(104,226,200,0.5)' : 'rgba(196,208,216,0.5)';
        ctx.beginPath();
        ctx.moveTo(x0, by);
        ctx.lineTo(x1, by);
        ctx.stroke();
        const interp = index.interprets.get(p.trace.phraseId);
        if (interp && !self && x1 - x0 > 6) {
          ctx.fillStyle = 'rgba(196,208,216,0.6)';
          ctx.fillText(`${interp.trace.motifId === null ? '—' : `#${interp.trace.motifId}`}${interp.trace.created ? '*' : ''}`, x1 + 3, by - 5);
        }
      }
    }

    // --- decisions and their outcomes -----------------------------------
    {
      const top = laneTop.decisions as number;
      const mid = top + 13;
      for (let i = lowerBound(index.decisions, t0 - 1500); i < index.decisions.length; i++) {
        const d = index.decisions[i]!;
        if (d.tick > t1) break;
        const x = this.xOf(d.tick);
        const selected = d.trace.decisionId === this.selectedDecision;
        const expect = index.expects.get(d.trace.decisionId);
        const outcome = index.outcomes.get(d.trace.decisionId);
        if (expect) {
          ctx.fillStyle = 'rgba(196,208,216,0.09)';
          ctx.fillRect(this.xOf(expect.trace.opensAt), top + 22, this.xOf(expect.trace.closesAt) - this.xOf(expect.trace.opensAt), 6);
        }
        if (outcome) {
          const xo = this.xOf(outcome.tick);
          ctx.strokeStyle = `rgba(196,208,216,${selected ? 0.8 : 0.25})`;
          ctx.beginPath();
          ctx.moveTo(x, mid);
          ctx.lineTo(xo, mid);
          ctx.stroke();
          ctx.fillStyle = outcome.trace.replied ? `rgba(104,226,200,${0.35 + 0.65 * outcome.trace.reward})` : 'rgba(255,120,110,0.8)';
          ctx.fillRect(xo - 2, mid - 5, 4, 10);
        }
        const rest = d.trace.chosen === 'rest';
        ctx.fillStyle = selected ? '#ffffff' : d.trace.trigger === 'initiative' ? TEAL : BONE;
        ctx.globalAlpha = rest ? 0.4 : 1;
        ctx.beginPath();
        ctx.moveTo(x, mid - 5);
        ctx.lineTo(x + 5, mid);
        ctx.lineTo(x, mid + 5);
        ctx.lineTo(x - 5, mid);
        ctx.closePath();
        ctx.fill();
        if ((this.width - GUTTER) / this.span > 0.12) ctx.fillText(d.trace.chosen, x + 8, top + 32);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = 'rgba(255,120,110,0.9)';
      for (let i = lowerBound(index.yields, t0); i < index.yields.length; i++) {
        const yl = index.yields[i]!;
        if (yl.tick > t1) break;
        if (!yl.trace.yielded) continue;
        const x = this.xOf(yl.tick);
        ctx.beginPath();
        ctx.moveTo(x, top + 2);
        ctx.lineTo(x, top + 24);
        ctx.stroke();
      }
    }

    // --- frame beliefs (stacked) -----------------------------------------
    {
      const top = laneTop.frames as number;
      const h = LANES[3].height;
      const states = index.states;
      const from = Math.max(0, lowerBound(states, t0) - 1);
      const stride = Math.max(1, Math.floor((this.span / 25 / (width - GUTTER)) * 1.5));
      let previousX = this.xOf(states[from]?.tick ?? t0);
      for (let i = from; i < states.length; i += stride) {
        const s = states[i]!;
        if (s.tick > t1 + 50) break;
        const x = this.xOf(s.tick);
        let acc = 0;
        for (const f of FRAME_NAMES) {
          const v = s.trace.frames[f];
          ctx.fillStyle = FRAME_COLOURS[f];
          ctx.globalAlpha = f === 'absent' ? 0.5 : 0.62;
          ctx.fillRect(previousX, top + acc * h, Math.max(1, x - previousX + 0.5), v * h);
          acc += v;
        }
        previousX = x;
      }
      ctx.globalAlpha = 1;
      let lx = GUTTER + 6;
      for (const f of FRAME_NAMES) {
        ctx.fillStyle = 'rgba(5,7,10,0.75)';
        ctx.fillRect(lx - 3, top + h - 14, ctx.measureText(f).width + 6, 12);
        ctx.fillStyle = FRAME_COLOURS[f] === '#56606a' ? '#aab4bc' : FRAME_COLOURS[f];
        ctx.fillText(f, lx, top + h - 8);
        lx += ctx.measureText(f).width + 12;
      }
    }

    // --- stamina & threshold ---------------------------------------------
    {
      const top = laneTop.state as number;
      const h = LANES[4].height;
      const states = index.states;
      const from = Math.max(0, lowerBound(states, t0) - 1);
      for (const [key, colour] of [
        ['stamina', BONE],
        ['threshold', 'rgba(255,120,110,0.9)'],
      ] as const) {
        ctx.strokeStyle = colour;
        ctx.beginPath();
        let started = false;
        for (let i = from; i < states.length; i++) {
          const s = states[i]!;
          if (s.tick > t1 + 50) break;
          const x = this.xOf(s.tick);
          const yy = top + h - 3 - s.trace[key] * (h - 6);
          if (started) ctx.lineTo(x, yy);
          else ctx.moveTo(x, yy);
          started = true;
        }
        ctx.stroke();
      }
    }

    // Region beyond the cursor (not yet happened / recorded future).
    const cx = this.xOf(cursor);
    if (cx < width) {
      ctx.fillStyle = 'rgba(5,7,10,0.5)';
      ctx.fillRect(Math.max(GUTTER, cx), 0, width - Math.max(GUTTER, cx), axisY - LANE_GAP);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.moveTo(cx + 0.5, 0);
    ctx.lineTo(cx + 0.5, axisY - LANE_GAP);
    ctx.stroke();

    // Marked moments: a dashed line through every lane, labelled with its id.
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = MARK;
    ctx.fillStyle = MARK;
    for (const mark of this.marks()) {
      if (mark.tick < t0 || mark.tick > t1) continue;
      const x = this.xOf(mark.tick);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, axisY - LANE_GAP);
      ctx.stroke();
      ctx.fillText(`@${mark.id}`, x + 3, 6);
    }
    ctx.setLineDash([]);
    ctx.restore();
  }
}
