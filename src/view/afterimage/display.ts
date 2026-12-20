/**
 * Afterimage's display list: the scene at one tick, as line segments,
 * sprites and wave sources. Pure arithmetic over typed arrays — no GL, no
 * DOM, no allocation per frame — so it runs under test in Node and the
 * mapping from musical fact to primitive can be checked without a GPU.
 *
 * THE ONE SPATIAL RULE: radius is time.
 *
 *   inside the ring    the future. A moment τ seconds ahead lies at
 *                      futureRadius(τ); it travels outward and reaches the
 *                      reed bases exactly when it becomes now.
 *   the reeds          the present: what is sounding.
 *   beyond the tips    the past. A note's mark leaves the tip and drifts
 *                      outward for a minute.
 *
 * So a note of the organism's makes one outward journey: intended (hollow,
 * in the chamber) → committed (solid, tethered to its reed) → sounding (the
 * reed) → remembered (a mark). A note that is abandoned stops on the way and
 * never crosses the ring.
 *
 * VISUAL RANDOMNESS comes from `vhash`, an integer hash of identifiers. It
 * shares nothing with the simulation's Rng and consumes nothing from it.
 */
import { reedFrequency, ROOT_HZ } from '../../audio/scale';
import { TICK_HZ } from '../../core/time';
import { noteLevel, soundingUntil } from '../../present/envelope';
import { ABANDON_VISIBLE_TICKS, ALTERNATIVE_VISIBLE_TICKS, HISTORY_TICKS, type Intention, type SceneNote } from '../../present/scene';
import { reedAngle, reedOuterRadius, type Layout } from '../geometry';
import type { FrameInput } from '../treatment';
import { MAX_SOURCES } from './shaders';

export const SEGMENT_FLOATS = 11;
export const SPRITE_FLOATS = 9;
const SEGMENT_CAPACITY = 9000;
const SPRITE_CAPACITY = 6000;

type Rgb = readonly [number, number, number];
export const PALETTE = {
  bone: [0.74, 0.8, 0.84] as Rgb,
  human: [0.98, 0.69, 0.38] as Rgb,
  organism: [0.4, 0.9, 0.79] as Rgb,
  ember: [1.0, 0.8, 0.6] as Rgb,
  /** What was prepared and given up. */
  ash: [0.66, 0.6, 0.86] as Rgb,
  pale: [1.0, 0.94, 0.84] as Rgb,
};

/** Seconds of future that fit between the centre and the ring, as an e-folding. */
const FUTURE_SCALE = 2.3;
const FUTURE_EDGE = 0.92;
/** Radius, as a fraction of the inner radius, of a moment `seconds` ahead of now. */
export function futureFraction(seconds: number): number {
  return FUTURE_EDGE * Math.exp(-Math.max(0, seconds) / FUTURE_SCALE);
}

const MARK_LIFE_SECONDS = HISTORY_TICKS / TICK_HZ;
const MARK_DRIFT_PER_SECOND = 0.0085;
const PULSE_SECONDS = 0.42;
const CONDENSE_TICKS = 42;
const STRING_POINTS = 22;
const MODES = 4;
const VIBS_PER_REED = 4;

/** A reproducible number in [0, 1) from up to three integers. Presentation only. */
export function vhash(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b) ^ Math.imul((c | 0) + 0x165667b1, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const smooth = (x: number): number => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

/** What the last frame contained, by meaning: the audit trail from primitive back to source. */
export interface Tally {
  sounding: number;
  marks: number;
  links: number;
  recalled: number;
  lineage: number;
  intended: number;
  committed: number;
  abandoned: number;
  debris: number;
  alternatives: number;
  expectations: number;
  touches: number;
}

export class DisplayList {
  readonly segments = new Float32Array(SEGMENT_CAPACITY * SEGMENT_FLOATS);
  readonly sprites = new Float32Array(SPRITE_CAPACITY * SPRITE_FLOATS);
  readonly sources = new Float32Array(MAX_SOURCES * 4);
  readonly sourceWho = new Float32Array(MAX_SOURCES);
  segmentCount = 0;
  spriteCount = 0;
  sourceCount = 0;
  /** Modelled loudness of everything sounding, 0…1: stands in for a measured level when there is none. */
  modelledLevel = 0;
  tally: Tally = { sounding: 0, marks: 0, links: 0, recalled: 0, lineage: 0, intended: 0, committed: 0, abandoned: 0, debris: 0, alternatives: 0, expectations: 0, touches: 0 };

  private tintHuman = new Float32Array(0);
  private tintOrganism = new Float32Array(0);
  private strike = new Float32Array(0);
  private vibCount = new Uint8Array(0);
  private vibAlong = new Float32Array(0);
  private vibAmp = new Float32Array(0);
  private vibAge = new Float32Array(0);
  private readonly sourceAmp = new Float32Array(MAX_SOURCES);
  private readonly plans = new Map<number, Intention>();
  private L!: Layout;

  private seg(x0: number, y0: number, x1: number, y1: number, half: number, glow: number, cap: number, c: Rgb, a: number): void {
    if (a <= 0.002 || this.segmentCount >= SEGMENT_CAPACITY) return;
    const o = this.segmentCount++ * SEGMENT_FLOATS;
    const s = this.segments;
    s[o] = x0;
    s[o + 1] = y0;
    s[o + 2] = x1;
    s[o + 3] = y1;
    s[o + 4] = half;
    s[o + 5] = glow;
    s[o + 6] = cap;
    s[o + 7] = c[0];
    s[o + 8] = c[1];
    s[o + 9] = c[2];
    s[o + 10] = a;
  }

  /** shape: 0 soft disc, 1 ring (param = half thickness), 2 dot. */
  private spr(x: number, y: number, radius: number, shape: number, c: Rgb, a: number, param = 0): void {
    if (a <= 0.002 || this.spriteCount >= SPRITE_CAPACITY) return;
    const o = this.spriteCount++ * SPRITE_FLOATS;
    const s = this.sprites;
    s[o] = x;
    s[o + 1] = y;
    s[o + 2] = radius;
    s[o + 3] = shape;
    s[o + 4] = c[0];
    s[o + 5] = c[1];
    s[o + 6] = c[2];
    s[o + 7] = a;
    s[o + 8] = param;
  }

  private arc(r: number, a0: number, a1: number, steps: number, half: number, c: Rgb, alpha: number, dash = false): void {
    const { cx, cy } = this.L;
    let px = cx + Math.cos(a0) * r;
    let py = cy + Math.sin(a0) * r;
    for (let k = 1; k <= steps; k++) {
      const a = a0 + ((a1 - a0) * k) / steps;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (!dash || k % 2 === 1) this.seg(px, py, x, y, half, 0, 0, c, alpha);
      px = x;
      py = y;
    }
  }

  private mixTo(out: [number, number, number], a: Rgb, b: Rgb, t: number): Rgb {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }
  private readonly tmp: [number, number, number] = [0, 0, 0];

  build(frame: FrameInput, L: Layout): void {
    this.L = L;
    this.segmentCount = 0;
    this.spriteCount = 0;
    this.sourceCount = 0;
    const tally = this.tally;
    tally.sounding = tally.marks = tally.links = tally.recalled = tally.lineage = tally.intended = tally.committed = tally.abandoned = tally.debris = tally.alternatives = tally.expectations = tally.touches = 0;
    const n = L.reedCount;
    if (this.tintHuman.length !== n) {
      this.tintHuman = new Float32Array(n);
      this.tintOrganism = new Float32Array(n);
      this.strike = new Float32Array(n);
      this.vibCount = new Uint8Array(n);
      this.vibAlong = new Float32Array(n * VIBS_PER_REED);
      this.vibAmp = new Float32Array(n * VIBS_PER_REED);
      this.vibAge = new Float32Array(n * VIBS_PER_REED);
    }
    this.tintHuman.fill(0);
    this.tintOrganism.fill(0);
    this.strike.fill(0);
    this.vibCount.fill(0);
    this.sourceAmp.fill(0);
    this.plans.clear();
    for (const p of frame.scene.intentions) this.plans.set(p.decisionId, p);

    this.sound(frame);
    this.past(frame);
    this.armature(frame);
    this.reeds(frame);
    this.future(frame);
    this.contact(frame);
    if (frame.attentionReed !== null) {
      const a = reedAngle(L, frame.attentionReed);
      const spacing = reedAngle(L, 1) - reedAngle(L, 0);
      this.arc(L.innerRadius - 14, a - spacing * 4, a + spacing * 4, 16, 1, PALETTE.organism, 0.5);
    }
  }

  private point(reed: number, s: number): [number, number] {
    const L = this.L;
    const a = reedAngle(L, reed);
    const r = L.innerRadius + (reedOuterRadius(L, reed) - L.innerRadius) * s;
    this.pt[0] = L.cx + Math.cos(a) * r;
    this.pt[1] = L.cy + Math.sin(a) * r;
    return this.pt;
  }
  private readonly pt: [number, number] = [0, 0];

  /** Which notes are sounding: reed tints, string vibrations, wave sources. */
  private sound(frame: FrameInput): void {
    const L = this.L;
    const t = frame.tick;
    const n = L.reedCount;
    let total = 0;
    for (const note of frame.scene.notes) {
      if (note.onTick > t) continue;
      if (t > soundingUntil(note, n)) continue;
      const level = noteLevel(note, t, n);
      if (level < 0.004) continue;
      this.tally.sounding++;
      total += level;
      const reed = note.reed;
      const tint = note.who === 'human' ? this.tintHuman : this.tintOrganism;
      tint[reed] = Math.min(1.2, (tint[reed] as number) + level * 1.5);
      const age = (t - note.onTick) / TICK_HZ;
      this.strike[reed] = Math.max(this.strike[reed] as number, Math.exp(-age / 0.14) * (0.4 + 0.6 * note.energy));
      const count = this.vibCount[reed] as number;
      // Keep the strongest few vibrations per reed.
      let slot = count < VIBS_PER_REED ? count : -1;
      if (slot < 0) {
        let weakest = 0;
        for (let j = 1; j < VIBS_PER_REED; j++) if ((this.vibAmp[reed * VIBS_PER_REED + j] as number) < (this.vibAmp[reed * VIBS_PER_REED + weakest] as number)) weakest = j;
        if ((this.vibAmp[reed * VIBS_PER_REED + weakest] as number) < level) slot = weakest;
      } else this.vibCount[reed] = count + 1;
      if (slot >= 0) {
        const o = reed * VIBS_PER_REED + slot;
        this.vibAlong[o] = Math.min(0.9, Math.max(0.1, note.along));
        this.vibAmp[o] = level;
        this.vibAge[o] = age;
      }
      if (level > 0.012) this.addSource(note, level);
    }
    this.modelledLevel = Math.min(1, total * 0.55);
  }

  private addSource(note: SceneNote, level: number): void {
    const L = this.L;
    let slot = this.sourceCount < MAX_SOURCES ? this.sourceCount : -1;
    if (slot < 0) {
      let weakest = 0;
      for (let j = 1; j < MAX_SOURCES; j++) if ((this.sourceAmp[j] as number) < (this.sourceAmp[weakest] as number)) weakest = j;
      if ((this.sourceAmp[weakest] as number) >= level) return;
      slot = weakest;
    } else this.sourceCount++;
    const p = this.point(note.reed, note.who === 'human' ? note.along : 0.06);
    // One medium, one wave speed: wavelength falls with pitch (compressed, so four octaves fit on a screen).
    const wavelength = L.radius * 0.17 * Math.pow(ROOT_HZ / reedFrequency(note.reed), 0.42);
    this.sources[slot * 4] = p[0];
    this.sources[slot * 4 + 1] = p[1];
    this.sources[slot * 4 + 2] = (Math.PI * 2) / wavelength;
    this.sources[slot * 4 + 3] = level * 0.78;
    this.sourceWho[slot] = note.who === 'human' ? 0 : 1;
    this.sourceAmp[slot] = level;
  }

  /** Radius of a note's mark, `age` seconds after it sounded. */
  private markRadius(reed: number, age: number): number {
    const L = this.L;
    return reedOuterRadius(L, reed) + 22 + age * L.radius * MARK_DRIFT_PER_SECOND;
  }

  /** Beyond the tips: what has been played, drifting outward for a minute. */
  private past(frame: FrameInput): void {
    const L = this.L;
    const t = frame.tick;
    const notes = frame.scene.notes;
    if (notes.length === 0) return;
    const first = (notes[0] as SceneNote).serial;
    for (const note of notes) {
      if (note.onTick > t) continue;
      const age = (t - note.onTick) / TICK_HZ;
      const life = 1 - age / MARK_LIFE_SECONDS;
      if (life <= 0) continue;
      const human = note.who === 'human';
      const colour = human ? PALETTE.human : PALETTE.organism;
      // A mark appears as the note's pulse reaches the tip, so the outward journey is unbroken.
      const fade = Math.pow(life, 1.4) * frame.wake * smooth((age - 0.12) / 0.4);
      if (fade <= 0.003) continue;
      const a = reedAngle(L, note.reed);
      const r = this.markRadius(note.reed, age);
      const x = L.cx + Math.cos(a) * r;
      const y = L.cy + Math.sin(a) * r;
      this.tally.marks++;
      const prev = note.linkedTo >= 0 ? notes[note.linkedTo - first] : undefined;
      if (prev && prev.serial === note.linkedTo) {
        // A phrase's thread follows the shell (angle and radius interpolated), so a wide leap wraps round the instrument instead of crossing it.
        const pa = reedAngle(L, prev.reed);
        const pr = this.markRadius(prev.reed, (t - prev.onTick) / TICK_HZ);
        const steps = Math.max(1, Math.ceil(Math.abs(a - pa) / 0.16));
        let lx = L.cx + Math.cos(pa) * pr;
        let ly = L.cy + Math.sin(pa) * pr;
        for (let k = 1; k <= steps; k++) {
          const u = k / steps;
          const ang = pa + (a - pa) * u;
          const rad = pr + (r - pr) * u;
          const nx = L.cx + Math.cos(ang) * rad;
          const ny = L.cy + Math.sin(ang) * rad;
          this.seg(lx, ly, nx, ny, 0.5, 0, steps === 1 ? 1 : 0, colour, 0.26 * fade);
          lx = nx;
          ly = ny;
        }
        this.tally.links++;
      }
      this.spr(x, y, 4.5 + 6 * note.energy, 0, colour, 0.16 * fade);
      this.spr(x, y, 1.15 + 1.5 * note.energy, 2, colour, 0.9 * fade);

      const plan = note.decisionId !== null ? this.plans.get(note.decisionId) : undefined;
      const recalled = (note.recalledAt !== null && note.recalledAt <= t) || plan?.derived === 'memory';
      if (recalled) {
        // A ring: this was already known — recognised (yours) or recalled (its own).
        this.spr(x, y, 4.6 + 1.6 * note.energy, 1, colour, 0.34 * fade, 0.45);
        this.tally.recalled++;
      }
      if (plan && plan.derived === 'heard' && plan.cueNote >= first && (!prev || prev.decisionId !== note.decisionId)) {
        // Ancestry: a thread from the phrase it was made from.
        const cue = notes[plan.cueNote - first];
        if (cue && cue.onTick <= t && t - cue.onTick < HISTORY_TICKS) {
          const ca = reedAngle(L, cue.reed);
          const cr = this.markRadius(cue.reed, (t - cue.onTick) / TICK_HZ);
          // Drawn in polar form, so the thread arcs around the instrument instead of cutting across it.
          const lift = L.radius * (0.05 + 0.05 * Math.min(1, Math.abs(a - ca)));
          let px = L.cx + Math.cos(ca) * cr;
          let py = L.cy + Math.sin(ca) * cr;
          for (let k = 1; k <= 14; k++) {
            const u = k / 14;
            const ang = ca + (a - ca) * u;
            const rad = cr + (r - cr) * u + lift * Math.sin(Math.PI * u);
            const bx = L.cx + Math.cos(ang) * rad;
            const by = L.cy + Math.sin(ang) * rad;
            this.seg(px, py, bx, by, 0.45, 0, 0, PALETTE.pale, 0.13 * fade);
            px = bx;
            py = by;
          }
          this.tally.lineage++;
        }
      }
    }
  }

  /** The static frame: the ring through the reed bases, the shell line, and the one-second circle. */
  private armature(frame: FrameInput): void {
    const L = this.L;
    const wake = 0.5 + 0.5 * frame.wake;
    const breath = 0.5 + 0.5 * Math.sin(frame.wallSeconds * 0.55);
    const a0 = reedAngle(L, 0);
    const a1 = reedAngle(L, L.reedCount - 1);
    this.arc(L.innerRadius - 7, a0 - 0.05, a1 + 0.05, 96, 0.5, PALETTE.bone, (0.11 + 0.03 * breath) * wake);
    // The shell line just beyond the tips.
    let px = 0;
    let py = 0;
    for (let k = 0; k <= (L.reedCount - 1) * 4; k++) {
      const reed = k / 4;
      const a = reedAngle(L, reed);
      const r = reedOuterRadius(L, reed) + 11;
      const x = L.cx + Math.cos(a) * r;
      const y = L.cy + Math.sin(a) * r;
      if (k > 0) this.seg(px, py, x, y, 0.5, 0, 0, PALETTE.bone, 0.06 * wake);
      px = x;
      py = y;
    }
    // The inner circle is not decoration: it is the radius of "one second from now".
    this.arc(L.innerRadius * futureFraction(1), 0, Math.PI * 2, 72, 0.5, PALETTE.bone, (0.075 + 0.03 * breath) * wake);
  }

  private reeds(frame: FrameInput): void {
    const L = this.L;
    const n = L.reedCount;
    const t = frame.tick;
    const substrate = frame.substrate;
    const wake = 0.42 + 0.58 * frame.wake;
    const breath = 0.5 + 0.5 * Math.sin(frame.wallSeconds * 0.55);
    const still = frame.reducedMotion;
    for (let i = 0; i < n; i++) {
      const site = frame.siteOfReed(i);
      const sway = substrate.displacement[site] ?? 0;
      const warmth = substrate.warmth[site] ?? 0;
      const activation = substrate.activation[site] ?? 0;
      const tH = this.tintHuman[i] as number;
      const tO = this.tintOrganism[i] as number;
      const total = Math.min(1, tH + tO);
      const strike = this.strike[i] as number;
      const hover = frame.hoverReed === i ? 1 : 0;
      const idle = 0.5 + 0.5 * Math.sin(frame.wallSeconds * 0.55 - i * 0.33);
      const lit = Math.min(1.25, total * 0.85 + strike * 0.6 + activation * 0.16);
      let colour: Rgb = PALETTE.bone;
      if (total > 0.01) colour = this.mixTo(this.tmp, PALETTE.bone, tO > tH ? PALETTE.organism : PALETTE.human, Math.min(1, total * 1.25));
      if (tH > 0.02 && tO > 0.02) {
        // Both on one reed: neither colour — the pale of the cross term.
        colour = this.mixTo(this.tmp, colour, PALETTE.pale, Math.min(1, 2 * Math.min(tH, tO)));
      }
      const alpha = (0.25 + 0.06 * idle * (1 - frame.wake * 0.5) + 0.06 * breath + 0.16 * hover + 0.72 * lit + 0.12 * warmth) * wake;

      const a = reedAngle(L, i);
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const nx = -dy;
      const ny = dx;
      const outer = reedOuterRadius(L, i);
      const length = outer - L.innerRadius;
      const reach = Math.min(length * 0.075, L.radius * 0.036);
      const slow = L.radius * 0.05 * Math.max(-1, Math.min(1, sway * 1.4));
      const f = 2.6 + 3.4 * (i / (n - 1));
      const vibs = this.vibCount[i] as number;
      const half = 0.5 + 0.85 * Math.min(1, lit) + 0.3 * hover;
      const glow = lit > 0.03 ? 2.5 + 6.5 * Math.min(1, lit) : 0;

      let px = 0;
      let py = 0;
      let tipX = 0;
      let tipY = 0;
      for (let k = 0; k <= STRING_POINTS; k++) {
        const s = k / STRING_POINTS;
        // A string fixed at both ends: the substrate's slow sway, plus each sounding note's own modes.
        // A pluck at fraction p excites mode m in proportion to sin(mπp)/m — touch near the tip and the reed writhes; near the middle it bows.
        let d = slow * Math.sin(Math.PI * s);
        for (let j = 0; j < vibs; j++) {
          const o = i * VIBS_PER_REED + j;
          const p = this.vibAlong[o] as number;
          const amp = (this.vibAmp[o] as number) * reach;
          const age = this.vibAge[o] as number;
          for (let m = 1; m <= MODES; m++) {
            const shape = (Math.sin(m * Math.PI * p) / m) * Math.sin(m * Math.PI * s);
            const ring = still ? (m === 1 ? 0.6 : 0) : Math.cos(Math.PI * 2 * m * f * age) * Math.exp(-age * (m - 1) * 1.3);
            d += amp * 1.5 * shape * ring;
          }
        }
        const r = L.innerRadius + length * s;
        const x = L.cx + dx * r + nx * d;
        const y = L.cy + dy * r + ny * d;
        if (k > 0) {
          this.seg(px, py, x, y, half, 0, 0, colour, alpha);
          if (glow > 0) this.seg(px, py, x, y, 0.2, glow, 0, colour, 0.5 * Math.min(1, lit));
        }
        px = x;
        py = y;
        tipX = x;
        tipY = y;
      }
      const bx = L.cx + dx * L.innerRadius;
      const by = L.cy + dy * L.innerRadius;
      // Ember at the base: accumulated warmth of this site.
      if (warmth > 0.02) this.spr(bx, by, 5 + 15 * warmth, 0, PALETTE.ember, 0.34 * warmth * frame.wake);
      this.spr(bx, by, 1.3 + 2.2 * warmth + 0.7 * Math.min(1, lit), 2, this.mixTo(this.tmp2, PALETTE.bone, PALETTE.ember, Math.min(1, warmth * 1.5)), (0.3 + 0.6 * warmth + 0.3 * Math.min(1, lit)) * (0.4 + 0.6 * frame.wake));
      this.spr(tipX, tipY, 1.0 + 0.8 * Math.min(1, lit), 2, colour, alpha * 0.9);
    }

    // Onsets: the human's touch rings outward from where it landed; the counterpart's impulse runs up its reed.
    for (const note of frame.scene.notes) {
      const age = (t - note.onTick) / TICK_HZ;
      if (age < 0 || age >= PULSE_SECONDS) continue;
      const u = age / PULSE_SECONDS;
      const fade = (1 - u) * (1 - u) * frame.wake;
      const ease = 1 - (1 - u) * (1 - u);
      if (note.who === 'human') {
        const p = this.point(note.reed, note.along);
        this.spr(p[0], p[1], 4 + 30 * ease * (0.5 + 0.5 * note.energy), 1, PALETTE.human, 0.6 * fade, 0.6);
      } else {
        const p = this.point(note.reed, ease);
        this.spr(p[0], p[1], 5 + 9 * note.energy, 0, PALETTE.organism, 0.85 * fade);
      }
    }
  }
  private readonly tmp2: [number, number, number] = [0, 0, 0];

  /** Inside the ring: what is committed, what is intended, what was considered, what is awaited, and what was given up. */
  private future(frame: FrameInput): void {
    const L = this.L;
    const t = frame.tick;
    const scene = frame.scene;
    const inner = L.innerRadius;
    const wake = frame.wake;
    const unit = L.radius / 340;
    let effort = 0;
    let preparing = 0;

    // Anticipated: the moment the organism's patience runs out, as a ring on its way to the present.
    for (const x of scene.expectations) {
      if (x.tick > t) continue;
      let alpha = 0.15;
      let r: number;
      if (x.endTick !== null && x.endTick <= t) {
        if (!x.replied) continue;
        // Answered: the ring lets go where it stood.
        const since = (t - x.endTick) / TICK_HZ;
        if (since > 0.6) continue;
        r = inner * futureFraction((x.closesAt - x.endTick) / TICK_HZ) * (1 + 0.25 * since);
        alpha *= 1 - since / 0.6;
      } else {
        if (x.closesAt <= t) continue;
        r = inner * futureFraction((x.closesAt - t) / TICK_HZ);
        if (t < x.opensAt) alpha *= 0.45;
      }
      this.arc(r, 0, Math.PI * 2, 72, 0.5, PALETTE.human, alpha * wake, true);
      this.tally.expectations++;
    }

    // Considered: what each unchosen strategy proposed, at the weight the policy gave it. They were never timed, so they have no radius of their own: they hang in bands and go out.
    let band = 0;
    let lastDecision = -1;
    for (const alt of scene.alternatives) {
      if (alt.tick > t || t - alt.tick >= ALTERNATIVE_VISIBLE_TICKS) continue;
      if (alt.decisionId !== lastDecision) {
        lastDecision = alt.decisionId;
        band = 0;
      }
      const life = (t - alt.tick) / ALTERNATIVE_VISIBLE_TICKS;
      const alpha = (0.08 + 0.92 * Math.min(1, alt.probability * 2.5)) * Math.pow(1 - life, 1.8) * smooth(life * 8) * 0.34 * wake;
      const r = inner * (0.14 + 0.05 * (band % 6));
      band++;
      let px = 0;
      let py = 0;
      for (let k = 0; k < alt.reeds.length; k++) {
        const a = reedAngle(L, alt.reeds[k] as number);
        const x = L.cx + Math.cos(a) * r;
        const y = L.cy + Math.sin(a) * r;
        if (k > 0) this.seg(px, py, x, y, 0.4, 0, 1, PALETTE.bone, alpha * 0.6);
        this.spr(x, y, 1.1 * unit + 0.5, 2, PALETTE.bone, alpha);
        px = x;
        py = y;
      }
      this.tally.alternatives++;
    }

    // Intended and committed.
    for (const plan of scene.intentions) {
      if (plan.decidedTick > t) continue;
      const appear = smooth((t - plan.decidedTick) / CONDENSE_TICKS);
      let px = 0;
      let py = 0;
      let linked = false;
      for (let k = 0; k < plan.notes.length; k++) {
        const note = plan.notes[k] as (typeof plan.notes)[number];
        const a = reedAngle(L, note.reed);
        if (note.abandonTick !== null && note.abandonTick <= t) {
          this.abandoned(frame, plan, k, a);
          linked = false;
          continue;
        }
        if (note.atTick <= t) {
          linked = false;
          continue;
        }
        const tau = (note.atTick - t) / TICK_HZ;
        const committed = note.commitTick !== null && note.commitTick <= t;
        // Condensation: a plan gathers from a looser, more central scatter into place.
        const loose = 1 - appear;
        const ang = a + (vhash(plan.decisionId, k, 1) - 0.5) * 1.1 * loose;
        const r = inner * futureFraction(tau) * (1 - loose * (0.3 + 0.3 * vhash(plan.decisionId, k, 2)));
        const x = L.cx + Math.cos(ang) * r;
        const y = L.cy + Math.sin(ang) * r;
        const size = (2.6 + 3.4 * note.energy) * unit + 0.6;
        if (linked) this.seg(px, py, x, y, 0.45, 0, 1, PALETTE.organism, 0.34 * appear * wake);
        if (note.holdTicks > 0) {
          // A held note has length: its tail reaches back into the future by its duration.
          const r2 = inner * futureFraction(tau + note.holdTicks / TICK_HZ);
          this.seg(x, y, L.cx + Math.cos(ang) * r2, L.cy + Math.sin(ang) * r2, 0.5, 0, 1, PALETTE.organism, 0.22 * appear * wake);
        }
        if (committed) {
          const lead = Math.max(1, note.atTick - (note.commitTick as number));
          const progress = Math.min(1, (t - (note.commitTick as number)) / lead);
          const eased = 1 - Math.pow(1 - progress, 2.2);
          const bx = L.cx + Math.cos(a) * inner;
          const by = L.cy + Math.sin(a) * inner;
          this.seg(x, y, bx, by, 0.55, 2.2, 1, PALETTE.organism, (0.25 + 0.6 * eased) * (0.5 + 0.5 * note.energy) * wake);
          this.spr(x, y, size * 2.4, 0, PALETTE.organism, 0.5 * wake);
          this.spr(x, y, size * 0.8, 2, PALETTE.pale, 0.95 * wake);
          effort = Math.max(effort, progress);
          this.tally.committed++;
        } else {
          this.spr(x, y, size, 1, PALETTE.organism, 0.62 * appear * wake, 0.5);
          this.spr(x, y, size * 1.8, 0, PALETTE.organism, 0.1 * appear * wake);
          preparing = Math.max(preparing, appear);
          this.tally.intended++;
        }
        px = x;
        py = y;
        linked = true;
      }
      if (plan.abandonedTick !== null && plan.abandonedTick <= t) {
        // One ring for the whole of what was dropped, as large as the energy it would have had.
        const since = (t - plan.abandonedTick) / TICK_HZ;
        if (since < 1.3) {
          const size = Math.min(1, plan.droppedEnergy / 1.6);
          const u = since / 1.3;
          this.arc(inner * (0.12 + (0.3 + 0.5 * size) * (1 - Math.pow(1 - u, 2.4))), 0, Math.PI * 2, 72, 0.45, PALETTE.ash, (0.1 + 0.22 * size) * (1 - u) * (1 - u) * wake);
        }
      }
    }

    // Commitments outside any plan (every counterpart makes these; under the experimental policy they are all there is).
    for (const c of scene.commitments) {
      if (c.commitTick > t) continue;
      const lead = Math.max(1, c.atTick - c.commitTick);
      if (c.atTick <= t) {
        effort = Math.max(effort, 1 - (t - c.atTick) / 36);
        continue;
      }
      if (c.decisionId !== null) continue;
      const progress = Math.min(1, (t - c.commitTick) / lead);
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const a = reedAngle(L, c.reed);
      const r = inner * futureFraction((c.atTick - t) / TICK_HZ);
      const x = L.cx + Math.cos(a) * r;
      const y = L.cy + Math.sin(a) * r;
      const size = (2.6 + 3.4 * c.energy) * unit + 0.6;
      this.seg(x, y, L.cx + Math.cos(a) * inner, L.cy + Math.sin(a) * inner, 0.55, 2.2, 1, PALETTE.organism, (0.25 + 0.6 * eased) * (0.5 + 0.5 * c.energy) * wake);
      this.spr(x, y, size * 2.4, 0, PALETTE.organism, 0.5 * eased * wake);
      this.spr(x, y, size * 0.8, 2, PALETTE.pale, 0.95 * eased * wake);
      effort = Math.max(effort, progress);
      this.tally.committed++;
    }

    // The core: brightens with motor effort; glows faintly while something is being prepared.
    const breath = 0.5 + 0.5 * Math.sin(frame.wallSeconds * 0.55);
    const e = Math.max(0, Math.min(1, effort));
    if (e > 0.01 || preparing > 0.01) this.spr(L.cx, L.cy, inner * 0.3, 0, PALETTE.organism, (0.26 * e + 0.09 * preparing) * wake);
    this.spr(L.cx, L.cy, 1.7 + 1.3 * e, 2, this.mixTo(this.tmp, PALETTE.bone, PALETTE.organism, Math.max(e, preparing * 0.6)), (0.3 + 0.12 * breath + 0.5 * e) * (0.5 + 0.5 * wake));
  }

  /**
   * A planned note that was given up. It stops where it stood — it will never
   * reach the ring — loses its outline, sheds debris in proportion to the
   * energy it would have had, and leaves a hollow ring that lingers.
   */
  private abandoned(frame: FrameInput, plan: Intention, k: number, a: number): void {
    const L = this.L;
    const note = plan.notes[k] as (typeof plan.notes)[number];
    const at = note.abandonTick as number;
    const since = (frame.tick - at) / TICK_HZ;
    if (since * TICK_HZ >= ABANDON_VISIBLE_TICKS) return;
    const inner = L.innerRadius;
    const unit = L.radius / 340;
    const wake = frame.wake;
    const r0 = inner * futureFraction((note.atTick - at) / TICK_HZ);
    const x0 = L.cx + Math.cos(a) * r0;
    const y0 = L.cy + Math.sin(a) * r0;
    const size = (2.6 + 3.4 * note.energy) * unit + 0.6;
    const turn = Math.min(1, since / 0.35);
    const colour = this.mixTo(this.tmp2, PALETTE.organism, PALETTE.ash, turn);
    const swell = 1 + 1.15 * (1 - Math.exp(-3 * since));
    const linger = Math.max(0, 1 - (since * TICK_HZ) / ABANDON_VISIBLE_TICKS);
    this.spr(x0, y0, size * swell, 1, colour, (0.5 * Math.exp(-since / 1.1) + 0.2 * linger * linger) * wake, 0.45);
    this.tally.abandoned++;

    // The thread to the next dropped note frays.
    const next = plan.notes[k + 1];
    if (next && next.abandonTick !== null && since < 1.4) {
      const na = reedAngle(L, next.reed);
      const nr = inner * futureFraction((next.atTick - at) / TICK_HZ);
      const x1 = L.cx + Math.cos(na) * nr;
      const y1 = L.cy + Math.sin(na) * nr;
      const fray = frame.reducedMotion ? 0 : since * 26 * unit;
      const alpha = 0.34 * (1 - since / 1.4) * (1 - since / 1.4) * wake;
      let px = x0;
      let py = y0;
      const lx = -(y1 - y0);
      const ly = x1 - x0;
      const ll = Math.hypot(lx, ly) || 1;
      for (let s = 1; s <= 7; s++) {
        const u = s / 7;
        const w = s === 7 ? 0 : (vhash(plan.decisionId, k, 40 + s) - 0.5) * 2 * fray * Math.sin(Math.PI * u);
        // The thread parts in the middle.
        const gap = Math.abs(u - 0.5) < Math.min(0.42, since * 0.5);
        const x = x0 + (x1 - x0) * u + (lx / ll) * w;
        const y = y0 + (y1 - y0) * u + (ly / ll) * w;
        if (!gap) this.seg(px, py, x, y, 0.45, 0, 1, colour, alpha);
        px = x;
        py = y;
      }
    }

    if (since >= 2) return;
    const count = 5 + Math.round(14 * note.energy);
    const fade = (1 - since / 2) * (1 - since / 2);
    const travel = frame.reducedMotion ? 0.15 : (1 - Math.exp(-1.7 * since)) / 1.7;
    const fall = frame.reducedMotion ? 0 : 0.3 * (1 - Math.exp(-0.9 * since));
    for (let j = 0; j < count; j++) {
      const dir = vhash(plan.decisionId, k, 100 + j) * Math.PI * 2;
      const speed = (18 + 60 * vhash(plan.decisionId, k, 200 + j)) * unit;
      let x = x0 + Math.cos(dir) * speed * travel;
      let y = y0 + Math.sin(dir) * speed * travel;
      // Having lost its place in time, it falls back toward the centre: further into a future that will not come.
      x += (L.cx - x) * fall;
      y += (L.cy - y) * fall;
      this.spr(x, y, 0.9 + 0.9 * vhash(plan.decisionId, k, 300 + j), 2, colour, 0.75 * fade * wake);
      this.tally.debris++;
    }
  }

  /** Direct physical feedback: where fingers are now, and where held notes are being held. */
  private contact(frame: FrameInput): void {
    const t = frame.tick;
    for (const note of frame.scene.notes) {
      if (note.who !== 'human' || note.onTick > t) continue;
      if (note.offTick !== null && note.offTick <= t) continue;
      const p = this.point(note.reed, note.along);
      this.spr(p[0], p[1], 13, 0, PALETTE.human, 0.34);
    }
    for (const touch of frame.touches.values()) {
      const p = this.point(touch.reed, touch.along);
      this.spr(p[0], p[1], 15, 0, PALETTE.human, 0.36);
      this.spr(p[0], p[1], 2.2, 2, PALETTE.pale, 0.7);
      this.tally.touches++;
    }
  }
}
