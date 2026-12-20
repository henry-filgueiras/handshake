/**
 * Statistics for evaluators.
 *
 * `observe()` uses ONLY what a participant could perceive: who sounded which
 * reed when. It never reads trace records, so it is legitimate evidence in a
 * blind session and comparable across every counterpart (including passive).
 * Phrases are segmented here by a fixed silence, deliberately not by the
 * organism's own segmentation.
 *
 * `internals()` summarises the organism's trace records. It is unavailable
 * while a session is blind.
 */
import { encodeShape, shapeSimilarity } from '../agents/adaptive/shape';
import type { FrameBelief, StrategyName } from '../agents/trace';
import type { SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';

/** Silence that ends a phrase for the purposes of these statistics. */
const PHRASE_GAP_TICKS = 80;
/** An organism phrase starting within this long of a human phrase's end counts as a response. */
const RESPONSE_WINDOW_TICKS = 400;
const RELATED_SIMILARITY = 0.5;

export interface ObservedPhrase {
  who: 'you' | 'other';
  startTick: Tick;
  endTick: Tick;
  reeds: number[];
  ticks: Tick[];
  meanEnergy: number;
}

export interface ResponsePair {
  /** Seconds from the end of your phrase to the start of the other's (negative: it came in over you). */
  latencySeconds: number;
  yours: number[];
  theirs: number[];
  exactCopy: boolean;
  /** Same intervals and rhythm at a different register. */
  transposedCopy: boolean;
  similarity: number;
  /** Fraction of their reeds that you had not just played. */
  novelty: number;
}

export interface ObservableStats {
  window: { fromSeconds: number; toSeconds: number };
  you: { notes: number; phrases: number; medianIntervalSeconds: number | null };
  other: {
    notes: number;
    phrases: number;
    medianIntervalSeconds: number | null;
    /** Phrases not preceded by one of yours within the response window. */
    unpromptedPhrases: number;
    distinctPhrases: number;
    /** Shannon entropy of which reeds it used, in bits (max ≈ 4.39 for 21 reeds). */
    reedEntropyBits: number;
    meanReed: number | null;
  };
  /** Fraction of your phrases that were followed by a phrase of the other's within the window. */
  responseRate: number | null;
  /**
   * responseRate minus the chance a phrase would have started in such a window
   * anyway. Correlational: a participant who waits for the other before playing
   * scores high even against a replay. Cause needs an intervention (`probe`).
   */
  contingency: number | null;
  latency: { meanSeconds: number; sdSeconds: number } | null;
  /** Fraction of the other's notes that began while one of your phrases was still going. */
  overlapRate: number | null;
  echoRate: number | null;
  transposedCopyRate: number | null;
  relatedRate: number | null;
  meanSimilarity: number | null;
  meanNovelty: number | null;
  /** Other's median interval ÷ yours: ≈1 means it plays at your tempo. */
  tempoRatio: number | null;
  pairs: ResponsePair[];
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
};
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (x: number, places = 3): number => Math.round(x * 10 ** places) / 10 ** places;

/** Group audible onsets into phrases, per party, by silence. */
export function observedPhrases(log: readonly SimEvent[], from: Tick = 0, to: Tick = Infinity): ObservedPhrase[] {
  const phrases: ObservedPhrase[] = [];
  const open: Partial<Record<'you' | 'other', ObservedPhrase & { energies: number[] }>> = {};
  for (const e of log) {
    if (e.type !== 'impulse' || e.kind !== 'onset' || e.tick < from || e.tick >= to) continue;
    const who = e.source === 'human' ? 'you' : 'other';
    let phrase = open[who];
    if (!phrase || e.tick - phrase.endTick > PHRASE_GAP_TICKS) {
      phrase = { who, startTick: e.tick, endTick: e.tick, reeds: [], ticks: [], meanEnergy: 0, energies: [] };
      open[who] = phrase;
      phrases.push(phrase);
    }
    phrase.reeds.push(e.reed);
    phrase.ticks.push(e.tick);
    phrase.energies.push(e.energy);
    phrase.endTick = e.tick;
    phrase.meanEnergy = mean(phrase.energies);
  }
  return phrases
    .sort((a, b) => a.startTick - b.startTick)
    .map(({ who, startTick, endTick, reeds, ticks, meanEnergy }) => ({ who, startTick, endTick, reeds, ticks, meanEnergy: round(meanEnergy) }));
}

const shapeOf = (p: ObservedPhrase) =>
  encodeShape(p.reeds.map((reed, i) => ({ tick: p.ticks[i] as number, site: reed, energy: 0.5, long: false })));

const intervals = (ticks: Tick[]): number[] => ticks.slice(1).map((t, i) => t - (ticks[i] as number));

export function observe(log: readonly SimEvent[], from: Tick = 0, to: Tick = Infinity): ObservableStats {
  const phrases = observedPhrases(log, from, to);
  const yours = phrases.filter((p) => p.who === 'you');
  const theirs = phrases.filter((p) => p.who === 'other');
  const end = Number.isFinite(to) ? to : (log[log.length - 1]?.tick ?? 0) + 1;

  const pairs: ResponsePair[] = [];
  const prompted = new Set<ObservedPhrase>();
  let answered = 0;
  for (const mine of yours) {
    const nextMine = yours.find((p) => p.startTick > mine.startTick);
    const reply = theirs.find(
      (p) =>
        !prompted.has(p) &&
        p.startTick > mine.startTick &&
        p.startTick <= mine.endTick + RESPONSE_WINDOW_TICKS &&
        (!nextMine || p.startTick < nextMine.startTick),
    );
    if (!reply) continue;
    prompted.add(reply);
    answered++;
    const similarity = shapeSimilarity(shapeOf(mine), shapeOf(reply));
    const exactCopy = mine.reeds.join() === reply.reeds.join();
    const sameIntervals =
      mine.reeds.length === reply.reeds.length &&
      mine.reeds.length > 1 &&
      mine.reeds.every((r, i) => i === 0 || r - (mine.reeds[i - 1] as number) === (reply.reeds[i] as number) - (reply.reeds[i - 1] as number));
    pairs.push({
      latencySeconds: round((reply.startTick - mine.endTick) / TICK_HZ, 2),
      yours: mine.reeds,
      theirs: reply.reeds,
      exactCopy,
      transposedCopy: sameIntervals && !exactCopy,
      similarity: round(similarity),
      novelty: round(reply.reeds.filter((r) => !mine.reeds.includes(r)).length / reply.reeds.length),
    });
  }

  // How often would a phrase of theirs have begun in a response-sized window by chance?
  const unprompted = theirs.filter((p) => !prompted.has(p));
  const spanTicks = Math.max(1, end - (Number.isFinite(from) ? from : 0));
  const baseRatePerTick = unprompted.length / spanTicks;
  const chance = 1 - Math.exp(-baseRatePerTick * RESPONSE_WINDOW_TICKS);

  let overlapping = 0;
  let theirNotes = 0;
  for (const p of theirs) {
    for (const t of p.ticks) {
      theirNotes++;
      if (yours.some((m) => t >= m.startTick && t <= m.endTick + 10)) overlapping++;
    }
  }

  const reedCounts = new Map<number, number>();
  for (const p of theirs) for (const r of p.reeds) reedCounts.set(r, (reedCounts.get(r) ?? 0) + 1);
  let entropy = 0;
  for (const c of reedCounts.values()) entropy -= (c / theirNotes) * Math.log2(c / theirNotes);

  const myInterval = median(yours.flatMap((p) => intervals(p.ticks)));
  const theirInterval = median(theirs.flatMap((p) => intervals(p.ticks)));
  const latencies = pairs.map((p) => p.latencySeconds);
  const rate = (pred: (p: ResponsePair) => boolean): number | null => (pairs.length ? round(pairs.filter(pred).length / pairs.length) : null);
  const responseRate = yours.length ? answered / yours.length : null;

  return {
    window: { fromSeconds: round((Number.isFinite(from) ? from : 0) / TICK_HZ, 2), toSeconds: round(end / TICK_HZ, 2) },
    you: { notes: yours.reduce((n, p) => n + p.reeds.length, 0), phrases: yours.length, medianIntervalSeconds: myInterval === null ? null : myInterval / TICK_HZ },
    other: {
      notes: theirNotes,
      phrases: theirs.length,
      medianIntervalSeconds: theirInterval === null ? null : theirInterval / TICK_HZ,
      unpromptedPhrases: unprompted.length,
      distinctPhrases: new Set(theirs.map((p) => p.reeds.join())).size,
      reedEntropyBits: round(entropy, 2),
      meanReed: theirNotes ? round(theirs.reduce((s, p) => s + p.reeds.reduce((a, b) => a + b, 0), 0) / theirNotes, 1) : null,
    },
    responseRate: responseRate === null ? null : round(responseRate),
    contingency: responseRate === null ? null : round(responseRate - chance),
    latency: latencies.length ? { meanSeconds: round(mean(latencies), 2), sdSeconds: round(Math.sqrt(mean(latencies.map((l) => (l - mean(latencies)) ** 2))), 2) } : null,
    overlapRate: theirNotes ? round(overlapping / theirNotes) : null,
    echoRate: rate((p) => p.exactCopy),
    transposedCopyRate: rate((p) => p.transposedCopy),
    relatedRate: rate((p) => p.similarity >= RELATED_SIMILARITY),
    meanSimilarity: pairs.length ? round(mean(pairs.map((p) => p.similarity))) : null,
    meanNovelty: pairs.length ? round(mean(pairs.map((p) => p.novelty))) : null,
    tempoRatio: myInterval && theirInterval ? round(theirInterval / myInterval, 2) : null,
    pairs,
  };
}

/** A plain-text account of who played what, newest last. Reeds are numbered 0 (lowest) to 20. */
export function transcript(log: readonly SimEvent[], from: Tick = 0, to: Tick = Infinity, limit = 24): string {
  return observedPhrases(log, from, to)
    .slice(-limit)
    .map((p) => `${(p.startTick / TICK_HZ).toFixed(2).padStart(7)}s  ${p.who === 'you' ? 'you  ' : 'other'}  ${p.reeds.join(' ')}`)
    .join('\n');
}

export interface InternalStats {
  decisions: number;
  strategies: Partial<Record<StrategyName, number>>;
  contexts: Record<string, number>;
  initiatives: number;
  yields: number;
  playedAlong: number;
  outcomes: number;
  repliedRate: number | null;
  meanReward: number | null;
  percepts: { clear: number; blurred: number; missed: number };
  frames: FrameBelief | null;
  stamina: number | null;
  threshold: number | null;
}

export function internals(log: readonly SimEvent[], from: Tick = 0, to: Tick = Infinity): InternalStats {
  const s: InternalStats = {
    decisions: 0, strategies: {}, contexts: {}, initiatives: 0, yields: 0, playedAlong: 0, outcomes: 0,
    repliedRate: null, meanReward: null, percepts: { clear: 0, blurred: 0, missed: 0 }, frames: null, stamina: null, threshold: null,
  };
  let replied = 0;
  let reward = 0;
  for (const e of log) {
    if (e.type !== 'trace' || e.tick < from || e.tick >= to) continue;
    const t = e.trace;
    if (t.kind === 'decision') {
      s.decisions++;
      s.strategies[t.chosen] = (s.strategies[t.chosen] ?? 0) + 1;
      s.contexts[t.context] = (s.contexts[t.context] ?? 0) + 1;
      if (t.trigger === 'initiative') s.initiatives++;
    } else if (t.kind === 'outcome') {
      s.outcomes++;
      if (t.replied) replied++;
      reward += t.reward;
    } else if (t.kind === 'yield' && t.yielded) s.yields++;
    else if (t.kind === 'accompany') s.playedAlong++;
    else if (t.kind === 'percept') s.percepts[t.quality]++;
    else if (t.kind === 'state') {
      s.frames = { alternate: round(t.frames.alternate), together: round(t.frames.together), absent: round(t.frames.absent) };
      s.stamina = round(t.stamina);
      s.threshold = round(t.threshold);
    }
  }
  if (s.outcomes) {
    s.repliedRate = round(replied / s.outcomes);
    s.meanReward = round(reward / s.outcomes);
  }
  return s;
}
