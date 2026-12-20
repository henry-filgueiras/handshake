/**
 * Drawing. The renderer keeps only *presentation* state (how hard each reed
 * is visibly shaking, fading marks, the counterpart's reaching filaments) and
 * derives all of it from simulation events and substrate fields. It never
 * influences the simulation.
 *
 * What is on screen, and why:
 *   reeds      — the substrate's sites; they shake when excited and sway as
 *                the substrate's wave passes through their neighbours
 *   embers     — warmth at each reed's base: where playing has accumulated
 *   filaments  — the counterpart committing to an action, from the centre,
 *                during its motor lead (anticipation before every note)
 *   marks      — each note leaves a mark that drifts outward and fades over a
 *                minute, so recent phrases of both parties hang in view as
 *                small constellations that can be compared
 */
import type { SimEvent } from '../core/simulation';
import type { Substrate } from '../core/substrate';
import { TICK_HZ } from '../core/time';
import { computeLayout, reedAngle, reedOuterRadius, reedPoint, type Layout } from './geometry';

type Rgb = readonly [number, number, number];
const BONE: Rgb = [196, 208, 216];
const AMBER: Rgb = [246, 178, 102];
const TEAL: Rgb = [104, 226, 200];
const EMBER: Rgb = [255, 208, 160];
const BACKGROUND = '#05070a';

const MARK_LIFE_SECONDS = 60;
/** Outward drift of marks, in instrument radii per second: a minute carries a mark half a radius out. */
const MARK_DRIFT_PER_SECOND = 0.0085;
const MARK_LINK_MAX_TICKS = 170;
const MAX_MARKS = 600;
const PULSE_TICKS = 42;
const REACH_FADE_TICKS = 36;

interface Mark {
  reed: number;
  tick: number;
  human: boolean;
  energy: number;
  /** Index of the previous mark of the same phrase, or -1. */
  linkedTo: number;
  serial: number;
}

interface Pulse {
  reed: number;
  tick: number;
  human: boolean;
  energy: number;
  along: number;
}

interface Reach {
  reed: number;
  commitTick: number;
  atTick: number;
  energy: number;
}

export interface DrawOptions {
  /** 0 = asleep (before the session begins) … 1 = awake. */
  wake: number;
  /** Seconds since page load, for idle breathing. Presentation only. */
  wallSeconds: number;
  hoverReed: number | null;
  /** Observatory overlay: the organism's attention centre, as a (fractional) reed. */
  attentionReed: number | null;
}

const rgba = (c: Rgb, a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export class Renderer {
  layout: Layout;
  private readonly ctx: CanvasRenderingContext2D;
  private background: HTMLCanvasElement | null = null;
  private dpr = 1;
  private readonly shake: Float32Array;
  private readonly tintHuman: Float32Array;
  private readonly tintOrganism: Float32Array;
  private readonly phase: Float32Array;
  private marks: Mark[] = [];
  private pulses: Pulse[] = [];
  private reaches: Reach[] = [];
  private readonly heldHuman = new Map<number, { reed: number; along: number }>();
  private lastMark: { human: number; organism: number } = { human: -1, organism: -1 };
  private markSerial = 0;
  private lastDrawTick = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reedCount: number,
  ) {
    // Not opaque: under the Afterimage treatment this canvas is a clear overlay above the WebGL one (view/stage.ts).
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
    this.shake = new Float32Array(reedCount);
    this.tintHuman = new Float32Array(reedCount);
    this.tintOrganism = new Float32Array(reedCount);
    this.phase = new Float32Array(reedCount);
    this.layout = computeLayout(1, 1, reedCount);
    this.resize(0);
  }

  /** Device pixels per CSS pixel in use (for overlays drawn on the same canvas). */
  get pixelRatio(): number {
    return this.dpr;
  }

  resize(dockRight: number): void {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.layout = computeLayout(width, height, this.reedCount, dockRight);
    this.background = this.paintBackground();
  }

  /** Forget all presentation state (new session, seek). */
  reset(): void {
    this.shake.fill(0);
    this.tintHuman.fill(0);
    this.tintOrganism.fill(0);
    this.marks = [];
    this.pulses = [];
    this.reaches = [];
    this.heldHuman.clear();
    this.lastMark = { human: -1, organism: -1 };
  }

  /** Feed simulation events as they are produced (or re-produced during a seek). */
  ingest(events: readonly SimEvent[], marksOnly = false): void {
    for (const e of events) {
      if (e.type === 'command') {
        if (marksOnly) continue;
        this.reaches.push({ reed: e.reed, commitTick: e.tick, atTick: e.atTick, energy: e.energy });
      } else if (e.type === 'impulse') {
        const human = e.source === 'human';
        if (e.kind === 'release') {
          if (human) this.heldHuman.delete(e.ref);
          continue;
        }
        const along = human ? Math.min(1, Math.max(0, 1 - (e.energy - 0.22) / 0.7)) : 0;
        if (!marksOnly) {
          if (human) this.heldHuman.set(e.ref, { reed: e.reed, along });
          this.shake[e.reed] = Math.min(1.4, (this.shake[e.reed] as number) + 0.35 + 0.75 * e.energy);
          const tint = human ? this.tintHuman : this.tintOrganism;
          tint[e.reed] = 1;
          this.pulses.push({ reed: e.reed, tick: e.tick, human, energy: e.energy, along });
        }
        const key = human ? 'human' : 'organism';
        const prevSerial = this.lastMark[key];
        const prev = this.marks.find((m) => m.serial === prevSerial);
        const linkedTo = prev && e.tick - prev.tick <= MARK_LINK_MAX_TICKS ? prev.serial : -1;
        const serial = this.markSerial++;
        this.marks.push({ reed: e.reed, tick: e.tick, human, energy: e.energy, linkedTo, serial });
        this.lastMark[key] = serial;
        if (this.marks.length > MAX_MARKS) this.marks.splice(0, this.marks.length - MAX_MARKS);
      }
    }
  }

  draw(substrate: Substrate, tick: number, options: DrawOptions): void {
    const ctx = this.ctx;
    const L = this.layout;
    // Large steps are legitimate (seek, evaluator fast-forward): decay by the true elapsed time.
    const dtTicks = Math.max(0, Math.min(6000, tick - this.lastDrawTick));
    this.lastDrawTick = tick;
    this.decay(dtTicks);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (this.background) ctx.drawImage(this.background, 0, 0, L.width, L.height);
    else {
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, L.width, L.height);
    }

    const wake = options.wake;
    const breath = 0.5 + 0.5 * Math.sin(options.wallSeconds * 0.55);
    ctx.globalCompositeOperation = 'lighter';
    this.drawMarks(tick, wake);
    this.drawFrame(wake, breath);
    this.drawReeds(substrate, options, wake, breath);
    this.drawReaches(tick, wake);
    this.drawPulses(tick);
    this.drawCore(tick, wake, breath);
    if (options.attentionReed !== null) this.drawAttention(options.attentionReed);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------- pieces ---

  private decay(dtTicks: number): void {
    const shakeKeep = Math.pow(0.977, dtTicks);
    const tintKeep = Math.pow(0.9915, dtTicks);
    for (let i = 0; i < this.reedCount; i++) {
      this.shake[i] = (this.shake[i] as number) * shakeKeep;
      this.tintHuman[i] = (this.tintHuman[i] as number) * tintKeep;
      this.tintOrganism[i] = (this.tintOrganism[i] as number) * tintKeep;
      this.phase[i] = ((this.phase[i] as number) + (dtTicks / TICK_HZ) * (5.5 + 7 * (i / this.reedCount)) * Math.PI * 2) % (Math.PI * 2);
    }
  }

  private paintBackground(): HTMLCanvasElement {
    const L = this.layout;
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = BACKGROUND;
    g.fillRect(0, 0, L.width, L.height);
    const glow = g.createRadialGradient(L.cx, L.cy, 0, L.cx, L.cy, L.radius * 1.9);
    glow.addColorStop(0, 'rgba(16,34,40,0.85)');
    glow.addColorStop(0.35, 'rgba(10,20,26,0.6)');
    glow.addColorStop(1, 'rgba(5,7,10,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, L.width, L.height);
    const pupil = g.createRadialGradient(L.cx, L.cy, 0, L.cx, L.cy, L.innerRadius * 0.95);
    pupil.addColorStop(0, 'rgba(2,3,5,0.9)');
    pupil.addColorStop(0.7, 'rgba(2,3,5,0.55)');
    pupil.addColorStop(1, 'rgba(2,3,5,0)');
    g.fillStyle = pupil;
    g.fillRect(0, 0, L.width, L.height);
    return c;
  }

  /** The static armature: inner ring through the reed bases, faint shell line past the tips. */
  private drawFrame(wake: number, breath: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    const a0 = reedAngle(L, 0);
    const a1 = reedAngle(L, this.reedCount - 1);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(BONE, (0.1 + 0.03 * breath) * (0.5 + 0.5 * wake));
    ctx.beginPath();
    ctx.arc(L.cx, L.cy, L.innerRadius - 7, a0 - 0.05, a1 + 0.05);
    ctx.stroke();
    // The shell line: a smooth curve just beyond the reed tips.
    ctx.strokeStyle = rgba(BONE, 0.055 * (0.5 + 0.5 * wake));
    ctx.beginPath();
    const tipBeyond = (i: number): { x: number; y: number } => {
      const a = reedAngle(L, i);
      const r = reedOuterRadius(L, i) + 11;
      return { x: L.cx + Math.cos(a) * r, y: L.cy + Math.sin(a) * r };
    };
    let previous = tipBeyond(0);
    ctx.moveTo(previous.x, previous.y);
    for (let i = 1; i < this.reedCount; i++) {
      const p = tipBeyond(i);
      ctx.quadraticCurveTo(previous.x, previous.y, (previous.x + p.x) / 2, (previous.y + p.y) / 2);
      previous = p;
    }
    ctx.lineTo(previous.x, previous.y);
    ctx.stroke();
  }

  private drawReeds(substrate: Substrate, options: DrawOptions, wake: number, breath: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    ctx.lineCap = 'round';
    for (let i = 0; i < this.reedCount; i++) {
      const shake = this.shake[i] as number;
      const sway = this.fieldAt(substrate.displacement, i);
      const warmth = this.fieldAt(substrate.warmth, i);
      const tH = this.tintHuman[i] as number;
      const tO = this.tintOrganism[i] as number;
      const hover = options.hoverReed === i ? 1 : 0;
      const idle = 0.5 + 0.5 * Math.sin(options.wallSeconds * 0.55 - i * 0.33);

      const base = reedPoint(L, i, 0);
      const tip = reedPoint(L, i, 1);
      const a = reedAngle(L, i);
      const nx = -Math.sin(a);
      const ny = Math.cos(a);
      const length = Math.hypot(tip.x - base.x, tip.y - base.y);
      const envelope = Math.min(length * 0.085, L.radius * 0.028 * shake);
      const slow = L.radius * 0.05 * Math.max(-1, Math.min(1, sway * 1.4));
      const instant = envelope * Math.sin(this.phase[i] as number) + slow;
      const midX = (base.x + tip.x) / 2;
      const midY = (base.y + tip.y) / 2;

      const tintTotal = Math.min(1, tH + tO);
      let colour: Rgb = BONE;
      if (tintTotal > 0.01) colour = mix(BONE, mix(AMBER, TEAL, tO / (tH + tO)), Math.min(1, tintTotal * 1.1));
      const lit = Math.min(1, shake * 0.8 + tintTotal * 0.35);
      const alpha = (0.27 + 0.06 * idle * (1 - wake * 0.5) + 0.07 * breath + 0.16 * hover + 0.6 * lit + 0.12 * warmth) * (0.42 + 0.58 * wake);

      if (envelope > 0.4) {
        // The blur of a fast-vibrating string: a filled lens between its extremes.
        ctx.fillStyle = rgba(colour, 0.05 + 0.1 * lit);
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.quadraticCurveTo(midX + nx * (slow + envelope) * 2, midY + ny * (slow + envelope) * 2, tip.x, tip.y);
        ctx.quadraticCurveTo(midX + nx * (slow - envelope) * 2, midY + ny * (slow - envelope) * 2, base.x, base.y);
        ctx.fill();
      }
      if (lit > 0.03) {
        ctx.strokeStyle = rgba(colour, 0.07 * lit);
        ctx.lineWidth = 7 + 9 * lit;
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.quadraticCurveTo(midX + nx * instant * 2, midY + ny * instant * 2, tip.x, tip.y);
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(colour, alpha);
      ctx.lineWidth = 1 + 1.3 * lit + 0.4 * hover;
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.quadraticCurveTo(midX + nx * instant * 2, midY + ny * instant * 2, tip.x, tip.y);
      ctx.stroke();

      // Ember at the base: accumulated warmth of this site.
      const ember = 1.5 + 2.8 * warmth + 0.8 * lit;
      if (warmth > 0.02) {
        const r = 6 + 18 * warmth;
        const glow = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, r);
        glow.addColorStop(0, rgba(EMBER, 0.32 * warmth * wake));
        glow.addColorStop(1, rgba(EMBER, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(base.x, base.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = rgba(mix(BONE, EMBER, Math.min(1, warmth * 1.5)), (0.3 + 0.6 * warmth + 0.3 * lit) * (0.4 + 0.6 * wake));
      ctx.beginPath();
      ctx.arc(base.x, base.y, ember, 0, Math.PI * 2);
      ctx.fill();
      // Tip bead.
      ctx.fillStyle = rgba(colour, alpha * 0.9);
      ctx.beginPath();
      ctx.arc(tip.x + nx * instant * 0.2, tip.y + ny * instant * 0.2, 1.1 + 0.9 * lit, 0, Math.PI * 2);
      ctx.fill();
    }
    // Where the human is holding a reed.
    for (const held of this.heldHuman.values()) {
      const p = reedPoint(L, held.reed, held.along);
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 16);
      glow.addColorStop(0, rgba(AMBER, 0.55));
      glow.addColorStop(1, rgba(AMBER, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 16, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Substrate fields are indexed by site; reeds by screen order. Set by the app when the mapping changes. */
  siteOfReed: (reed: number) => number = (reed) => reed;

  private fieldAt(field: Float32Array, reed: number): number {
    return field[this.siteOfReed(reed)] ?? 0;
  }

  private drawReaches(tick: number, wake: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    this.reaches = this.reaches.filter((r) => tick < r.atTick + REACH_FADE_TICKS && tick >= r.commitTick - 1);
    for (const reach of this.reaches) {
      const lead = Math.max(1, reach.atTick - reach.commitTick);
      const progress = Math.min(1, Math.max(0, (tick - reach.commitTick) / lead));
      const after = Math.max(0, (tick - reach.atTick) / REACH_FADE_TICKS);
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const alpha = (after > 0 ? 0.6 * (1 - after) : 0.15 + 0.5 * eased) * (0.5 + 0.5 * reach.energy) * wake;
      const base = reedPoint(L, reach.reed, 0);
      const a = reedAngle(L, reach.reed);
      // A filament that leaves the centre at a slant and bends in to meet the reed.
      const bend = a + 0.9;
      const cxp = L.cx + Math.cos(bend) * L.innerRadius * 0.55;
      const cyp = L.cy + Math.sin(bend) * L.innerRadius * 0.55;
      const steps = 14;
      ctx.strokeStyle = rgba(TEAL, alpha);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let k = 0; k <= steps; k++) {
        const s = (k / steps) * (after > 0 ? 1 : eased);
        const x = (1 - s) * (1 - s) * L.cx + 2 * (1 - s) * s * cxp + s * s * base.x;
        const y = (1 - s) * (1 - s) * L.cy + 2 * (1 - s) * s * cyp + s * s * base.y;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  private drawPulses(tick: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    this.pulses = this.pulses.filter((p) => tick - p.tick < PULSE_TICKS);
    for (const pulse of this.pulses) {
      const t = Math.max(0, (tick - pulse.tick) / PULSE_TICKS);
      const fade = (1 - t) * (1 - t);
      if (pulse.human) {
        const p = reedPoint(L, pulse.reed, pulse.along);
        ctx.strokeStyle = rgba(AMBER, 0.55 * fade);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4 + 30 * (1 - Math.pow(1 - t, 2)) * (0.5 + 0.5 * pulse.energy), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // The counterpart's impulse runs outward along the reed from its base.
        const p = reedPoint(L, pulse.reed, 1 - Math.pow(1 - t, 2));
        const r = 3 + 5 * pulse.energy;
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3);
        glow.addColorStop(0, rgba(TEAL, 0.8 * fade));
        glow.addColorStop(1, rgba(TEAL, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawCore(tick: number, wake: number, breath: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    let effort = 0;
    for (const r of this.reaches) {
      if (tick <= r.atTick) effort = Math.max(effort, Math.min(1, (tick - r.commitTick) / Math.max(1, r.atTick - r.commitTick)));
      else effort = Math.max(effort, 1 - (tick - r.atTick) / REACH_FADE_TICKS);
    }
    const r = L.innerRadius * 0.4;
    ctx.strokeStyle = rgba(BONE, (0.07 + 0.03 * breath) * (0.5 + 0.5 * wake));
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(L.cx, L.cy, r, 0, Math.PI * 2);
    ctx.stroke();
    if (effort > 0.01) {
      const glow = ctx.createRadialGradient(L.cx, L.cy, 0, L.cx, L.cy, r * 1.6);
      glow.addColorStop(0, rgba(TEAL, 0.28 * effort * wake));
      glow.addColorStop(1, rgba(TEAL, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(L.cx, L.cy, r * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = rgba(mix(BONE, TEAL, effort), (0.28 + 0.12 * breath + 0.5 * effort) * (0.5 + 0.5 * wake));
    ctx.beginPath();
    ctx.arc(L.cx, L.cy, 1.8 + 1.4 * effort, 0, Math.PI * 2);
    ctx.fill();
  }

  private markPosition(mark: Mark, tick: number): { x: number; y: number; life: number } {
    const L = this.layout;
    const age = (tick - mark.tick) / TICK_HZ;
    const life = 1 - age / MARK_LIFE_SECONDS;
    const a = reedAngle(L, mark.reed);
    const r = reedOuterRadius(L, mark.reed) + 22 + age * L.radius * MARK_DRIFT_PER_SECOND;
    return { x: L.cx + Math.cos(a) * r, y: L.cy + Math.sin(a) * r, life };
  }

  private drawMarks(tick: number, wake: number): void {
    const ctx = this.ctx;
    this.marks = this.marks.filter((m) => tick - m.tick < MARK_LIFE_SECONDS * TICK_HZ && m.tick <= tick);
    const bySerial = new Map<number, Mark>();
    for (const m of this.marks) bySerial.set(m.serial, m);
    for (const mark of this.marks) {
      const p = this.markPosition(mark, tick);
      const colour = mark.human ? AMBER : TEAL;
      const fade = Math.pow(Math.max(0, p.life), 1.4) * wake;
      const prev = mark.linkedTo >= 0 ? bySerial.get(mark.linkedTo) : undefined;
      if (prev) {
        const q = this.markPosition(prev, tick);
        ctx.strokeStyle = rgba(colour, 0.2 * fade);
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(q.x, q.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
      ctx.fillStyle = rgba(colour, 0.75 * fade);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.1 + 1.5 * mark.energy, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawAttention(reed: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    const a = reedAngle(L, reed);
    const spacing = reedAngle(L, 1) - reedAngle(L, 0);
    ctx.strokeStyle = rgba(TEAL, 0.5);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(L.cx, L.cy, L.innerRadius - 14, a - spacing * 4, a + spacing * 4);
    ctx.stroke();
  }
}
