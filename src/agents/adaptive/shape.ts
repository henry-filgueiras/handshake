/**
 * A phrase's *shape* is what the organism remembers of it: successive site
 * intervals (so the same figure elsewhere on the substrate is the same
 * shape), inter-onset intervals relative to their mean (so the same figure
 * faster or slower is the same shape), and which notes were long.
 */
import type { PhraseNote } from '../trace';
import { SIMILARITY } from './params';

export interface Shape {
  /** n−1 signed site intervals. */
  intervals: number[];
  /** n−1 inter-onset intervals divided by their mean. */
  rhythm: number[];
  /** n flags. */
  longs: boolean[];
  /** Site of the first note. */
  anchor: number;
}

export const shapeLength = (s: Shape): number => s.longs.length;

export function encodeShape(notes: readonly PhraseNote[], ioiNoise?: () => number): Shape {
  const intervals: number[] = [];
  const iois: number[] = [];
  for (let i = 1; i < notes.length; i++) {
    const prev = notes[i - 1] as PhraseNote;
    const cur = notes[i] as PhraseNote;
    intervals.push(cur.site - prev.site);
    const raw = Math.max(1, cur.tick - prev.tick);
    iois.push(raw * (1 + (ioiNoise ? ioiNoise() : 0)));
  }
  const mean = iois.length ? iois.reduce((a, b) => a + b, 0) / iois.length : 1;
  return {
    intervals,
    rhythm: iois.map((x) => x / mean),
    longs: notes.map((n) => n.long),
    anchor: notes[0]?.site ?? 0,
  };
}

/** Median inter-onset interval in ticks, or null for a single note. */
export function medianIoi(notes: readonly PhraseNote[]): number | null {
  if (notes.length < 2) return null;
  const iois: number[] = [];
  for (let i = 1; i < notes.length; i++) iois.push((notes[i] as PhraseNote).tick - (notes[i - 1] as PhraseNote).tick);
  iois.sort((a, b) => a - b);
  return iois[Math.floor(iois.length / 2)] as number;
}

function elementCost(a: Shape, i: number, b: Shape, j: number): number {
  // Element 0 has no predecessor: transposition and tempo are free.
  if (i === 0 || j === 0) return i === j ? 0 : 1;
  const di = Math.abs((a.intervals[i - 1] as number) - (b.intervals[j - 1] as number));
  const ri = Math.abs(Math.log2((a.rhythm[i - 1] as number) / (b.rhythm[j - 1] as number)));
  return Math.min(
    1,
    SIMILARITY.intervalWeight * Math.min(di / SIMILARITY.intervalSaturation, 1) +
      SIMILARITY.rhythmWeight * Math.min(ri, 1),
  );
}

/**
 * Similarity in [0, 1]: one minus a normalised edit distance over notes,
 * blended with a small term for absolute register.
 */
export function shapeSimilarity(a: Shape, b: Shape): number {
  const n = shapeLength(a);
  const m = shapeLength(b);
  if (n === 0 || m === 0) return 0;
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(
        (prev[j] as number) + 1,
        (cur[j - 1] as number) + 1,
        (prev[j - 1] as number) + elementCost(a, i - 1, b, j - 1),
      );
    }
    [prev, cur] = [cur, prev];
  }
  const shapeSim = 1 - (prev[m] as number) / Math.max(n, m);
  const anchorSim = 1 - Math.min(Math.abs(a.anchor - b.anchor) / SIMILARITY.anchorSaturation, 1);
  return (1 - SIMILARITY.anchorWeight) * shapeSim + SIMILARITY.anchorWeight * anchorSim;
}

export function cloneShape(s: Shape): Shape {
  return { intervals: [...s.intervals], rhythm: [...s.rhythm], longs: [...s.longs], anchor: s.anchor };
}

/** Realise a shape as concrete (offset, site) pairs that fit on the substrate. */
export function realiseShape(
  shape: Shape,
  anchor: number,
  beatTicks: number,
  siteCount: number,
): { offset: number; site: number; long: boolean }[] {
  const sites: number[] = [Math.round(anchor)];
  for (const d of shape.intervals) sites.push((sites[sites.length - 1] as number) + d);
  const lo = Math.min(...sites);
  const hi = Math.max(...sites);
  let shift = 0;
  if (lo < 0) shift = -lo;
  else if (hi > siteCount - 1) shift = siteCount - 1 - hi;
  const out: { offset: number; site: number; long: boolean }[] = [];
  let t = 0;
  for (let i = 0; i < sites.length; i++) {
    if (i > 0) t += Math.max(6, Math.round((shape.rhythm[i - 1] as number) * beatTicks));
    const site = Math.min(siteCount - 1, Math.max(0, (sites[i] as number) + shift));
    out.push({ offset: t, site, long: shape.longs[i] ?? false });
  }
  return out;
}
