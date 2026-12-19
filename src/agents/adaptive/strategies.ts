/**
 * Response strategies: each turns what was just heard (or, in silence, what
 * the organism itself last played and remembers) into a concrete proposal.
 * All proposals are generated before one is selected, so the alternatives
 * shown in the observatory are the alternatives that really existed.
 */
import type { Rng } from '../../core/rng';
import type { PhraseNote, StrategyName } from '../trace';
import { INITIATIVE, PHRASING } from './params';
import type { Motif, MotifMemory, MotifOrigin } from './memory';
import { realiseShape, shapeLength, type Shape } from './shape';

export interface RelNote {
  offset: number;
  site: number;
  long: boolean;
}

export type Proposal =
  | { available: true; notes: RelNote[]; detail: string; parents: number[]; origin: MotifOrigin }
  | { available: false; reason: string };

export interface StrategyInput {
  /** The other's phrase as perceived; null when acting on initiative. */
  heard: readonly PhraseNote[] | null;
  /** The stored motif the heard phrase was recognised as (after assimilation). */
  heardMotifId: number | null;
  lastOwn: readonly RelNote[] | null;
  memory: MotifMemory;
  beat: number;
  siteCount: number;
  rng: Rng;
}

const no = (reason: string): Proposal => ({ available: false, reason });
const inRange = (notes: readonly RelNote[], n: number): boolean => notes.every((x) => x.site >= 0 && x.site < n);

function relative(notes: readonly PhraseNote[]): RelNote[] {
  const t0 = notes[0]?.tick ?? 0;
  return notes.map((n) => ({ offset: n.tick - t0, site: n.site, long: n.long }));
}

function lastGap(notes: readonly RelNote[], beat: number): number {
  if (notes.length < 2) return beat;
  return (notes[notes.length - 1] as RelNote).offset - (notes[notes.length - 2] as RelNote).offset;
}

function vary(base: readonly RelNote[], input: StrategyInput): Proposal {
  const { rng, siteCount } = input;
  const notes = base.map((n) => ({ ...n }));
  const ops = notes.length >= 3 ? (['bend', 'swap', 'reverse', 'stretch'] as const) : (['bend'] as const);
  const op = rng.pick(ops);
  if (op === 'bend') {
    const i = notes.length === 1 ? 0 : rng.int(1, notes.length - 1);
    const delta = rng.pick([-2, -1, 1, 2]);
    const target = notes[i] as RelNote;
    const moved = target.site + delta;
    target.site = moved < 0 || moved >= siteCount ? target.site - delta : moved;
    target.site = Math.min(siteCount - 1, Math.max(0, target.site));
    return { available: true, notes, detail: `bent note ${i + 1} by ${delta}`, parents: [], origin: 'invented' };
  }
  if (op === 'swap') {
    const i = rng.int(0, notes.length - 2);
    const a = notes[i] as RelNote;
    const b = notes[i + 1] as RelNote;
    [a.site, b.site] = [b.site, a.site];
    return { available: true, notes, detail: `swapped notes ${i + 1} and ${i + 2}`, parents: [], origin: 'invented' };
  }
  if (op === 'reverse') {
    const sites = notes.map((n) => n.site).reverse();
    notes.forEach((n, i) => (n.site = sites[i] as number));
    return { available: true, notes, detail: 'reversed order', parents: [], origin: 'invented' };
  }
  const i = rng.int(1, notes.length - 1);
  const gap = (notes[i] as RelNote).offset - (notes[i - 1] as RelNote).offset;
  const factor = rng.chance(0.5) ? 2 : 0.5;
  const change = Math.round(Math.max(8, gap * factor)) - gap;
  for (let k = i; k < notes.length; k++) (notes[k] as RelNote).offset += change;
  return { available: true, notes, detail: `stretched gap ${i} ×${factor}`, parents: [], origin: 'invented' };
}

function offer(input: StrategyInput): Proposal {
  const { memory, rng, siteCount, beat, heardMotifId } = input;
  const pool = memory.motifs.filter((m) => m.id !== heardMotifId);
  if (pool.length === 0) return no('nothing else in memory');
  const weightOf = (m: Motif): number => m.strength * Math.max(0.05, 1 - m.habituation);
  const pickMotif = (from: Motif[]): Motif => from[rng.weighted(from.map(weightOf)).index] as Motif;
  const splittable = pool.filter((m) => shapeLength(m.shape) >= 2);
  if (splittable.length >= 2 && rng.chance(INITIATIVE.inventProbability)) {
    const a = pickMotif(splittable);
    const b = pickMotif(splittable.filter((m) => m !== a));
    const headLen = Math.ceil(shapeLength(a.shape) / 2);
    const tailLen = Math.max(1, Math.floor(shapeLength(b.shape) / 2));
    const nb = shapeLength(b.shape);
    // Head of A, then the closing gesture of B (its last intervals and rhythm).
    const shape: Shape = {
      intervals: [...a.shape.intervals.slice(0, headLen - 1), ...b.shape.intervals.slice(nb - 1 - tailLen)],
      rhythm: [...a.shape.rhythm.slice(0, headLen - 1), ...b.shape.rhythm.slice(nb - 1 - tailLen)],
      longs: [...a.shape.longs.slice(0, headLen), ...b.shape.longs.slice(nb - tailLen)],
      anchor: a.shape.anchor,
    };
    return {
      available: true,
      notes: realiseShape(shape, shape.anchor, beat, siteCount),
      detail: `recombined head of #${a.id} with tail of #${b.id}`,
      parents: [a.id, b.id],
      origin: 'invented',
    };
  }
  const m = pickMotif(pool);
  return {
    available: true,
    notes: realiseShape(m.shape, m.shape.anchor, beat, siteCount),
    detail: `recalled #${m.id} (${m.origin})`,
    parents: [m.id],
    origin: m.origin === 'innate' ? 'innate' : 'self',
  };
}

export function proposeAll(input: StrategyInput): Record<StrategyName, Proposal> {
  const { heard, lastOwn, memory, rng, siteCount, beat, heardMotifId } = input;
  const base = heard ? relative(heard) : null;
  const out = {} as Record<StrategyName, Proposal>;
  const plain = (notes: RelNote[], detail: string, parents: number[] = []): Proposal => ({
    available: true,
    notes,
    detail,
    parents,
    origin: 'self',
  });

  out.mirror = base ? plain(base, 'as heard', heardMotifId ? [heardMotifId] : []) : no('nothing heard');

  if (!base) out.shift = no('nothing heard');
  else {
    const ks = [-4, -3, -2, 2, 3, 4].filter((k) => inRange(base.map((n) => ({ ...n, site: n.site + k })), siteCount));
    if (ks.length === 0) out.shift = no('no transposition fits on the substrate');
    else {
      const k = rng.pick(ks);
      out.shift = plain(
        base.map((n) => ({ ...n, site: n.site + k })),
        `transposed ${k > 0 ? '+' : ''}${k}`,
        heardMotifId ? [heardMotifId] : [],
      );
    }
  }

  const conv = heardMotifId !== null ? memory.bestAnswer(heardMotifId) : undefined;
  const answerMotif = conv ? memory.get(conv.response) : undefined;
  if (!base || !conv || !answerMotif) out.answer = no('no reply to this motif has worked well enough yet');
  else {
    out.answer = plain(
      realiseShape(answerMotif.shape, answerMotif.shape.anchor, beat, siteCount),
      `convention #${conv.cue}→#${conv.response} (value ${conv.value.toFixed(2)}, seen ${conv.count}×)`,
      [answerMotif.id],
    );
  }

  const varyBase = base ?? lastOwn;
  out.vary = varyBase ? vary(varyBase, input) : no('nothing to vary');

  if (!base) out.extend = no('nothing heard');
  else if (base.length >= PHRASING.maxNotes) out.extend = no('phrase already fills working memory');
  else {
    const last = base[base.length - 1] as RelNote;
    const prev = base[base.length - 2];
    let step = prev ? last.site - prev.site : 0;
    if (step === 0) step = rng.pick([-2, -1, 1, 2]);
    step = Math.max(-3, Math.min(3, step));
    let site = last.site + step;
    if (site < 0 || site >= siteCount) site = last.site - step;
    site = Math.min(siteCount - 1, Math.max(0, site));
    out.extend = {
      available: true,
      notes: [...base, { offset: last.offset + lastGap(base, beat), site, long: false }],
      detail: `added a note ${site - last.site > 0 ? '+' : ''}${site - last.site} from the last`,
      parents: heardMotifId ? [heardMotifId] : [],
      origin: 'invented',
    };
  }

  out.truncate =
    base && base.length >= 3
      ? plain(base.slice(0, -1), 'left the last note unplayed', heardMotifId ? [heardMotifId] : [])
      : no('phrase too short to leave unfinished');

  out.offer = offer(input);
  out.reprise = lastOwn ? plain([...lastOwn], 'own last phrase again') : no('has not played yet');
  out.rest = { available: true, notes: [], detail: 'stay silent', parents: [], origin: 'self' };
  return out;
}
