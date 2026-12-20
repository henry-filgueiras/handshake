/**
 * Explicit seeded randomness (mulberry32). Every stochastic decision in the
 * simulation draws from an `Rng`; `Math.random` is never used in sim code.
 *
 * `fork(label)` derives an independent stream so that adding draws in one
 * subsystem (e.g. perception noise) does not perturb another (e.g. policy).
 */
export class Rng {
  private state: number;
  /**
   * How many numbers this stream has produced. Purely diagnostic: two
   * simulations given the same seed are using the same dice only for as long
   * as their streams are at the same position (see docs/ghost-twin.md).
   */
  draws = 0;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.draws++;
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Integer in [lo, hi] inclusive. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Standard normal via Box–Muller (one draw pair per call; simple, stateless). */
  normal(): number {
    const u = Math.max(this.next(), 1e-12);
    const v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('Rng.pick on empty list');
    return items[Math.floor(this.next() * items.length)] as T;
  }

  /** Sample an index proportionally to non-negative weights. Returns the draw too, for tracing. */
  weighted(weights: readonly number[]): { index: number; draw: number } {
    let total = 0;
    for (const w of weights) total += w;
    const draw = this.next();
    if (total <= 0) return { index: 0, draw };
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      acc += (weights[i] as number) / total;
      if (draw < acc) return { index: i, draw };
    }
    return { index: weights.length - 1, draw };
  }

  fork(label: string): Rng {
    let h = this.state ^ 0x9e3779b9;
    for (let i = 0; i < label.length; i++) {
      h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
    }
    return new Rng(h);
  }
}
