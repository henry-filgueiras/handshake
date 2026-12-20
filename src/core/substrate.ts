/**
 * The shared causal substrate: a line of coupled sites.
 *
 * Both participants act on it only by exciting and releasing sites, and both
 * perceive only its consequences. It has modest physics of its own:
 *
 *  - `displacement`/`velocity`: a damped wave that carries every excitation to
 *    neighbouring sites (propagation the human sees; ambient field the
 *    organism can sample).
 *  - `warmth`: a slow per-site residue of past excitation. It is a persistent
 *    shared artifact — where the two have played stays warm for a while.
 *
 * The substrate does not know who excited it. Attribution is the
 * participants' problem.
 */
export interface SubstrateParams {
  siteCount: number;
  /** Squared wave speed in sites²/tick². 0.0144 → ripples travel ~12 sites/s. */
  coupling: number;
  /** Local restoring force; sets each site's own slow sway (~2 Hz). */
  restoring: number;
  /** Velocity damping per tick; ripple amplitude e-folds in ~0.7 s. */
  damping: number;
  /** Velocity injected per unit of excitation energy. */
  impulseGain: number;
  /** Per-tick drive applied while a site is held, per unit of energy. */
  holdDrive: number;
  /** Warmth added per unit of excitation energy. */
  warmthGain: number;
  /** Warmth added per tick while held, per unit of energy. */
  warmthHoldGain: number;
  /** Per-tick multiplicative warmth decay (half-life ≈ 20 s). */
  warmthDecay: number;
  /** Per-tick fraction of warmth exchanged with each neighbour. */
  warmthDiffusion: number;
}

export const DEFAULT_SUBSTRATE: Readonly<SubstrateParams> = Object.freeze({
  siteCount: 21,
  coupling: 0.0144,
  restoring: 0.02,
  damping: 0.03,
  impulseGain: 0.5,
  holdDrive: 0.012,
  warmthGain: 0.22,
  warmthHoldGain: 0.0015,
  warmthDecay: Math.pow(0.5, 1 / 2000),
  warmthDiffusion: 0.0004,
});

export class Substrate {
  readonly params: SubstrateParams;
  readonly displacement: Float32Array;
  readonly velocity: Float32Array;
  readonly warmth: Float32Array;
  /** Smoothed magnitude of motion per site, in roughly [0, 1]. */
  readonly activation: Float32Array;
  /** Energy with which each site is currently being held (0 = free). */
  private readonly held: Float32Array;
  private readonly scratch: Float32Array;

  constructor(params: SubstrateParams = DEFAULT_SUBSTRATE) {
    this.params = params;
    const n = params.siteCount;
    this.displacement = new Float32Array(n);
    this.velocity = new Float32Array(n);
    this.warmth = new Float32Array(n);
    this.activation = new Float32Array(n);
    this.held = new Float32Array(n);
    this.scratch = new Float32Array(n);
  }

  get siteCount(): number {
    return this.params.siteCount;
  }

  excite(site: number, energy: number, hold: boolean): void {
    if (site < 0 || site >= this.siteCount) return;
    this.velocity[site] = (this.velocity[site] ?? 0) + energy * this.params.impulseGain;
    this.warmth[site] = Math.min(1, (this.warmth[site] ?? 0) + energy * this.params.warmthGain);
    if (hold) this.held[site] = Math.max(this.held[site] ?? 0, energy);
  }

  release(site: number): void {
    if (site < 0 || site >= this.siteCount) return;
    this.held[site] = 0;
  }

  isHeld(site: number): boolean {
    return (this.held[site] ?? 0) > 0;
  }

  /** Advance one tick (symplectic Euler; fixed ends). */
  step(tick: number): void {
    const { coupling, restoring, damping, holdDrive, warmthDecay, warmthDiffusion, warmthHoldGain } = this.params;
    const n = this.siteCount;
    const u = this.displacement;
    const v = this.velocity;
    const w = this.warmth;
    for (let i = 0; i < n; i++) {
      const left = i > 0 ? (u[i - 1] as number) : 0;
      const right = i < n - 1 ? (u[i + 1] as number) : 0;
      const ui = u[i] as number;
      let accel = coupling * (left + right - 2 * ui) - restoring * ui - damping * (v[i] as number);
      const h = this.held[i] as number;
      if (h > 0) {
        // A held site is driven at its own sway frequency: it keeps ringing.
        accel += holdDrive * h * Math.sin(tick * Math.sqrt(restoring));
        w[i] = Math.min(1, (w[i] as number) + warmthHoldGain * h);
      }
      v[i] = (v[i] as number) + accel;
    }
    for (let i = 0; i < n; i++) {
      u[i] = (u[i] as number) + (v[i] as number);
      const motion = Math.min(1, Math.abs(u[i] as number) * 0.9 + Math.abs(v[i] as number) * 4);
      this.activation[i] = Math.max(motion, (this.activation[i] as number) * 0.985);
    }
    const s = this.scratch;
    for (let i = 0; i < n; i++) {
      const wi = w[i] as number;
      const left = i > 0 ? (w[i - 1] as number) : wi;
      const right = i < n - 1 ? (w[i + 1] as number) : wi;
      s[i] = (wi + warmthDiffusion * (left + right - 2 * wi)) * warmthDecay;
    }
    w.set(s);
  }

  totalWarmth(): number {
    let sum = 0;
    for (let i = 0; i < this.siteCount; i++) sum += this.warmth[i] as number;
    return sum;
  }
}
