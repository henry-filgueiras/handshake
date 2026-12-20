/**
 * Motif memory and learned conventions.
 *
 * Motifs are stored shapes with a strength (how established), a habituation
 * (how recently over-used), and a provenance. Capacity is small on purpose:
 * new learning evicts the weakest motif, and near-identical motifs are merged,
 * so the organism can confuse or lose things for intelligible reasons.
 *
 * Conventions are learned associations between motifs across a turn boundary:
 * "when I play X they tend to answer Y" (a prediction) and "when they play X,
 * answering Y went well" (a habit of reply).
 */
import type { Tick } from '../../core/time';
import { MEMORY, SIMILARITY } from './params';
import { cloneShape, shapeLength, shapeSimilarity, type Shape } from './shape';

export type MotifOrigin = 'innate' | 'other' | 'self' | 'invented';

export interface Motif {
  id: number;
  shape: Shape;
  strength: number;
  habituation: number;
  heard: number;
  played: number;
  origin: MotifOrigin;
  /** Motifs this one was derived from, when the organism made it itself. */
  parents: number[];
  createdTick: Tick;
  lastTick: Tick;
}

export interface Assimilation {
  /** The motif the phrase was recognised as or stored as; null only when the store is read-only and nothing matched. */
  motifId: number | null;
  created: boolean;
  evictedMotifId: number | null;
  candidates: { motifId: number; similarity: number }[];
}

export interface Convention {
  direction: 'i-then-they' | 'they-then-i';
  cue: number;
  response: number;
  strength: number;
  /** Running reward (they-then-i only). */
  value: number;
  count: number;
  lastTick: Tick;
}

export class MotifMemory {
  motifs: Motif[] = [];
  conventions: Convention[] = [];
  private nextId = 1;
  /**
   * The `freezeMotifs` intervention: once set (after the innate motifs are
   * seeded) `assimilate` only reads. Passive decay continues.
   */
  readOnly = false;

  get(id: number | null): Motif | undefined {
    return id === null ? undefined : this.motifs.find((m) => m.id === id);
  }

  candidates(shape: Shape): { motifId: number; similarity: number }[] {
    return this.motifs
      .map((m) => ({ motifId: m.id, similarity: shapeSimilarity(shape, m.shape) }))
      .sort((a, b) => b.similarity - a.similarity || a.motifId - b.motifId);
  }

  seedInnate(shape: Shape, tick: Tick): Motif {
    return this.create(shape, 'innate', [], tick);
  }

  /**
   * Fold a phrase into memory: reinforce the best matching motif or store a new one.
   * `who` is whose phrase this was; `originIfNew`/`parents` describe how a new motif arose.
   */
  assimilate(
    shape: Shape,
    tick: Tick,
    who: 'other' | 'self',
    originIfNew: MotifOrigin,
    parents: number[] = [],
  ): Assimilation {
    const candidates = this.candidates(shape);
    const best = candidates[0];
    if (this.readOnly) {
      const matched = best && best.similarity >= SIMILARITY.matchThreshold ? best.motifId : null;
      return { motifId: matched, created: false, evictedMotifId: null, candidates };
    }
    if (best && best.similarity >= SIMILARITY.matchThreshold) {
      const motif = this.get(best.motifId) as Motif;
      motif.strength += 1 - 0.5 * Math.min(1, motif.habituation);
      motif.habituation = Math.min(1.5, motif.habituation + MEMORY.habituationStep);
      motif.lastTick = tick;
      if (who === 'other') {
        motif.heard++;
        // The other's latest rendition overwrites the prototype's pitches and
        // pulls its rhythm: memory tracks drift, and blurs close variants.
        if (shapeLength(shape) === shapeLength(motif.shape)) {
          motif.shape.intervals = [...shape.intervals];
          motif.shape.longs = [...shape.longs];
          motif.shape.rhythm = motif.shape.rhythm.map(
            (r, i) => r + MEMORY.rhythmBlend * ((shape.rhythm[i] as number) - r),
          );
          motif.shape.anchor += 0.5 * (shape.anchor - motif.shape.anchor);
        }
      } else {
        motif.played++;
      }
      return { motifId: motif.id, created: false, evictedMotifId: null, candidates };
    }
    let evictedMotifId: number | null = null;
    if (this.motifs.length >= MEMORY.capacity) evictedMotifId = this.evictWeakest(tick);
    const motif = this.create(shape, originIfNew, parents, tick);
    if (who === 'other') motif.heard = 1;
    else motif.played = 1;
    return { motifId: motif.id, created: true, evictedMotifId, candidates };
  }

  private create(shape: Shape, origin: MotifOrigin, parents: number[], tick: Tick): Motif {
    const motif: Motif = {
      id: this.nextId++,
      shape: cloneShape(shape),
      strength: 1,
      habituation: 0,
      heard: 0,
      played: 0,
      origin,
      parents,
      createdTick: tick,
      lastTick: tick,
    };
    this.motifs.push(motif);
    return motif;
  }

  private evictWeakest(tick: Tick): number {
    let worst = this.motifs[0] as Motif;
    let worstScore = Infinity;
    for (const m of this.motifs) {
      const recency = Math.exp(-(tick - m.lastTick) / MEMORY.strengthTau);
      const score = m.strength * (0.5 + recency);
      if (score < worstScore) {
        worst = m;
        worstScore = score;
      }
    }
    this.motifs = this.motifs.filter((m) => m !== worst);
    this.conventions = this.conventions.filter((c) => c.cue !== worst.id && c.response !== worst.id);
    return worst.id;
  }

  /** Passive forgetting over `dt` ticks. */
  decay(dt: number): void {
    for (const m of this.motifs) {
      const tau = m.strength >= MEMORY.consolidatedStrength ? MEMORY.consolidatedTau : MEMORY.strengthTau;
      m.strength *= Math.exp(-dt / tau);
      m.habituation *= Math.exp(-dt / MEMORY.habituationTau);
    }
  }

  // ---- conventions -------------------------------------------------------

  private findConvention(direction: Convention['direction'], cue: number, response: number): Convention | undefined {
    return this.conventions.find((c) => c.direction === direction && c.cue === cue && c.response === response);
  }

  /** Record one observed cue→response pair; all other conventions fade slightly (interference). */
  reinforceConvention(
    direction: Convention['direction'],
    cue: number,
    response: number,
    reward: number,
    tick: Tick,
  ): Convention {
    for (const c of this.conventions) if (c.direction === direction) c.strength *= MEMORY.conventionDecayPerExchange;
    let conv = this.findConvention(direction, cue, response);
    if (!conv) {
      conv = { direction, cue, response, strength: 0, value: reward, count: 0, lastTick: tick };
      this.conventions.push(conv);
      if (this.conventions.length > MEMORY.conventionCapacity) {
        const fresh = conv;
        const weakest = this.conventions.filter((c) => c !== fresh).reduce((a, b) => (a.strength <= b.strength ? a : b));
        this.conventions = this.conventions.filter((c) => c !== weakest);
      }
    }
    conv.strength += 1;
    conv.count++;
    conv.value += 0.4 * (reward - conv.value);
    conv.lastTick = tick;
    return conv;
  }

  /** What the other is expected to play after the organism plays `cue`. */
  predictReply(cue: number): Convention | undefined {
    let best: Convention | undefined;
    for (const c of this.conventions) {
      if (c.direction !== 'i-then-they' || c.cue !== cue) continue;
      if (!best || c.strength > best.strength) best = c;
    }
    return best && best.strength >= 0.8 ? best : undefined;
  }

  /** The reply to `cue` that has worked best, if any has worked well enough. */
  bestAnswer(cue: number): Convention | undefined {
    let best: Convention | undefined;
    for (const c of this.conventions) {
      if (c.direction !== 'they-then-i' || c.cue !== cue || c.value < MEMORY.answerMinValue) continue;
      if (!best || c.value * c.strength > best.value * best.strength) best = c;
    }
    return best;
  }
}
