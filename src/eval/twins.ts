/**
 * Ghost twins (mode B): independent alternate-history replays.
 *
 * Several counterparts — the original organism and variants with one
 * mechanism held (agents/interventions.ts) — are each given the *same
 * recorded human inputs* from the same initial conditions (seed, mapping,
 * instrument size), and allowed to diverge.
 *
 * WHAT THIS IS AND IS NOT
 *  - Each twin is a complete, ordinary `Simulation`. Twins share nothing but
 *    the input stream; they are stepped in lockstep here, and
 *    `tests/ghost.test.ts` shows that this equals running each alone.
 *  - The replay is OPEN LOOP. The recorded human was answering the original
 *    organism. From a twin's first different note onward, the human it hears
 *    is no longer answering *it*. What a twin does after that point shows how
 *    this machinery responds to a fixed stream of input; it is not evidence
 *    of how the encounter with that person would have gone.
 *  - Identical seeds mean identical dice only while the twins' random
 *    streams are at identical positions. `compareRuns` reports where that
 *    stops being true (`dice`), and for the first different selection whether
 *    it was made with the same draw (attributable to the options) or not.
 */
import { hasInterventions, normaliseInterventions, type Interventions, type Variant, variantOf } from '../agents/interventions';
import type { ContextName, FrameBelief, OptionTrace, StrategyName, TraceDecision, TraceInterpret, TracePercept } from '../agents/trace';
import { behaviourDigest, type Recording } from '../core/recording';
import { Simulation, type HumanInput, type SimConfig, type SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';
import { selectFrom } from './counterfactual';

/** Why a comparison cannot be run at all. `sealed` is used by callers that must not say more. */
export class GhostError extends Error {
  constructor(
    readonly code: 'not-adaptive' | 'too-few-variants' | 'empty' | 'sealed' | 'recipe-mismatch',
    message: string,
  ) {
    super(message);
    this.name = 'GhostError';
  }
}

/** Notes on the same reed within this many ticks (150 ms) are counted as "the same note, moved". */
export const MATCH_TOLERANCE_TICKS = 15;
/** Unmatched notes separated by more than this (3 s) belong to different divergent passages. */
export const PASSAGE_GAP_TICKS = 300;
const EPS = 1e-12;

export interface Note {
  /** When it sounds. */
  tick: Tick;
  reed: number;
  site: number;
  energy: number;
  /** 0 for a pluck. */
  holdTicks: number;
}

export interface DecisionAt {
  tick: Tick;
  trace: TraceDecision;
}

export interface BehaviourSummary {
  notes: number;
  decisions: number;
  initiatives: number;
  strategies: Partial<Record<StrategyName, number>>;
  contexts: Partial<Record<ContextName, number>>;
  yields: number;
  accompaniments: number;
  outcomes: number;
  replyRate: number | null;
  meanReward: number | null;
  finalFrames: FrameBelief | null;
}

export interface TwinRun {
  variant: Variant;
  config: SimConfig;
  /** The finished simulation (for snapshots at the end of the session). */
  sim: Simulation;
  log: readonly SimEvent[];
  /** Behavioural digest of the whole log (human impulses + this twin's commands). */
  digest: string;
  /** Every note the counterpart played, in order of sounding. */
  notes: Note[];
  decisions: DecisionAt[];
  summary: BehaviourSummary;
}

export interface TwinSet {
  source: Recording;
  endTick: Tick;
  /** What the participant played: identical for every twin by construction. */
  human: Note[];
  runs: TwinRun[];
  /**
   * Whether replaying the source with its own counterpart reproduces its
   * recorded digest. If not, *every* twin — the "original" included — is an
   * exploratory replay by this build, not the recorded encounter.
   */
  sourceCheck: { reproduced: boolean; recorded: string; replayed: string };
}

/** The configuration of a twin: the source's initial conditions with a different set of held mechanisms. */
export function twinConfig(source: Recording, interventions: Interventions | undefined): SimConfig {
  if (source.config.counterpart.kind !== 'adaptive') {
    throw new GhostError('not-adaptive', `Ghost twins compare versions of the adaptive organism; this recording's counterpart is "${source.config.counterpart.kind}".`);
  }
  const held = normaliseInterventions(interventions);
  return {
    seed: source.config.seed,
    siteCount: source.config.siteCount,
    mapping: source.config.mapping,
    counterpart: held ? { kind: 'adaptive', interventions: held } : { kind: 'adaptive' },
  };
}

function notesOf(log: readonly SimEvent[]): Note[] {
  const notes: Note[] = [];
  for (const e of log) {
    if (e.type === 'command') notes.push({ tick: e.atTick, reed: e.reed, site: e.site, energy: e.energy, holdTicks: e.holdTicks });
  }
  return notes.sort((a, b) => a.tick - b.tick || a.reed - b.reed);
}

function humanNotesOf(log: readonly SimEvent[], endTick: Tick): Note[] {
  const open = new Map<number, Note>();
  const notes: Note[] = [];
  for (const e of log) {
    if (e.type !== 'impulse' || e.source !== 'human') continue;
    if (e.kind === 'onset') {
      const note: Note = { tick: e.tick, reed: e.reed, site: e.site, energy: e.energy, holdTicks: -1 };
      open.set(e.ref, note);
      notes.push(note);
    } else {
      const note = open.get(e.ref);
      if (note) note.holdTicks = Math.max(1, e.tick - note.tick);
      open.delete(e.ref);
    }
  }
  for (const note of notes) if (note.holdTicks < 0) note.holdTicks = Math.max(1, endTick - note.tick);
  return notes;
}

export function summariseBehaviour(log: readonly SimEvent[]): BehaviourSummary {
  const s: BehaviourSummary = { notes: 0, decisions: 0, initiatives: 0, strategies: {}, contexts: {}, yields: 0, accompaniments: 0, outcomes: 0, replyRate: null, meanReward: null, finalFrames: null };
  let replied = 0;
  let reward = 0;
  for (const e of log) {
    if (e.type === 'command') s.notes++;
    else if (e.type === 'trace') {
      const t = e.trace;
      if (t.kind === 'decision') {
        s.decisions++;
        if (t.trigger === 'initiative') s.initiatives++;
        s.strategies[t.chosen] = (s.strategies[t.chosen] ?? 0) + 1;
        s.contexts[t.context] = (s.contexts[t.context] ?? 0) + 1;
      } else if (t.kind === 'yield' && t.yielded) s.yields++;
      else if (t.kind === 'accompany') s.accompaniments++;
      else if (t.kind === 'outcome') {
        s.outcomes++;
        if (t.replied) replied++;
        reward += t.reward;
      } else if (t.kind === 'state') s.finalFrames = t.frames;
    }
  }
  if (s.outcomes > 0) {
    s.replyRate = replied / s.outcomes;
    s.meanReward = reward / s.outcomes;
  }
  return s;
}

function finish(variant: Variant, sim: Simulation): TwinRun {
  const decisions: DecisionAt[] = [];
  for (const e of sim.log) if (e.type === 'trace' && e.trace.kind === 'decision') decisions.push({ tick: e.tick, trace: e.trace });
  return { variant, config: sim.config, sim, log: sim.log, digest: behaviourDigest(sim.log), notes: notesOf(sim.log), decisions, summary: summariseBehaviour(sim.log) };
}

/**
 * Run one twin per variant against the recording's inputs. The simulations
 * are advanced together, one tick each in turn, each fed its own copy of
 * every input.
 */
export function runTwins(source: Recording, variants: readonly Variant[]): TwinSet {
  if (variants.length === 0) throw new GhostError('too-few-variants', 'Choose at least one counterpart variant.');
  const own = source.config.counterpart.kind === 'adaptive' ? source.config.counterpart.interventions : undefined;
  const sims = variants.map((v) => new Simulation(twinConfig(source, v.interventions)));
  // The source's own counterpart, for verification, if it is not already among the twins.
  const key = (i: Interventions | undefined): string => JSON.stringify(normaliseInterventions(i) ?? {});
  let referenceIndex = variants.findIndex((v) => key(v.interventions) === key(own));
  if (referenceIndex < 0) {
    sims.push(new Simulation(twinConfig(source, own)));
    referenceIndex = sims.length - 1;
  }
  const inputs = source.inputs;
  let cursor = 0;
  for (let tick = 0; tick < source.endTick; tick++) {
    const from = cursor;
    while (cursor < inputs.length && (inputs[cursor] as HumanInput).tick <= tick) cursor++;
    for (const sim of sims) {
      for (let i = from; i < cursor; i++) sim.enqueue(inputs[i] as HumanInput);
      sim.step();
    }
  }
  const runs = variants.map((v, i) => finish(v, sims[i] as Simulation));
  const reference = sims[referenceIndex] as Simulation;
  const replayed = referenceIndex < runs.length ? (runs[referenceIndex] as TwinRun).digest : behaviourDigest(reference.log);
  return {
    source,
    endTick: source.endTick,
    human: humanNotesOf(reference.log, source.endTick),
    runs,
    sourceCheck: { reproduced: replayed === source.digest, recorded: source.digest, replayed },
  };
}

/** Convenience: twins by variant id or explicit switches. */
export function resolveVariants(wanted: readonly (string | Interventions)[], named: readonly Variant[]): Variant[] {
  return wanted.map((w) => {
    if (typeof w !== 'string') return variantOf(w);
    const found = named.find((v) => v.id === w);
    if (!found) throw new GhostError('too-few-variants', `no variant "${w}" (have: ${named.map((v) => v.id).join(', ')})`);
    return found;
  });
}

// ------------------------------------------------------------ note matching ---

export type MatchKind = 'exact' | 'near' | 'none';

export interface NoteMatch {
  /** For each note of `a`: how it corresponds to a note of `b`, and which one. */
  a: { kind: MatchKind; other: number }[];
  b: { kind: MatchKind; other: number }[];
  exact: number;
  near: number;
  onlyA: number;
  onlyB: number;
  /** 2·matched / (|a| + |b|): 1 when every note has a partner, 0 when none has. Null when neither played. */
  agreement: number | null;
  /** The same, counting only exact matches. */
  exactAgreement: number | null;
  toleranceTicks: number;
}

/**
 * Pair the notes of two performances.
 *
 *   exact  same reed, same tick
 *   near   same reed, onsets within `tolerance` ticks, each note used once
 *   none   no note of the other performance on that reed within the tolerance
 *
 * This is a matching rule, not a judgement of musical sameness: two notes a
 * listener would call "the same gesture, an octave up" are `none`; two notes
 * that coincide by chance are `near`. Exact matches are literal identity;
 * everything else is approximate and is labelled so wherever it is shown.
 * (Within a reed, pairing each note with the earliest free partner in range
 * yields the largest possible number of pairs.)
 */
export function matchNotes(a: readonly Note[], b: readonly Note[], tolerance = MATCH_TOLERANCE_TICKS): NoteMatch {
  const ma = a.map(() => ({ kind: 'none' as MatchKind, other: -1 }));
  const mb = b.map(() => ({ kind: 'none' as MatchKind, other: -1 }));
  const byReed = (notes: readonly Note[]): Map<number, number[]> => {
    const map = new Map<number, number[]>();
    notes.forEach((n, i) => {
      const list = map.get(n.reed);
      if (list) list.push(i);
      else map.set(n.reed, [i]);
    });
    return map;
  };
  const ra = byReed(a);
  const rb = byReed(b);
  let exact = 0;
  let near = 0;
  for (const [reed, ia] of ra) {
    const ib = rb.get(reed);
    if (!ib) continue;
    // Pass 1: identical onsets.
    let j = 0;
    for (const i of ia) {
      while (j < ib.length && (b[ib[j] as number] as Note).tick < (a[i] as Note).tick) j++;
      let k = j;
      while (k < ib.length && (b[ib[k] as number] as Note).tick === (a[i] as Note).tick && (mb[ib[k] as number] as { kind: MatchKind }).kind !== 'none') k++;
      if (k < ib.length && (b[ib[k] as number] as Note).tick === (a[i] as Note).tick) {
        ma[i] = { kind: 'exact', other: ib[k] as number };
        mb[ib[k] as number] = { kind: 'exact', other: i };
        exact++;
      }
    }
    // Pass 2: the rest, earliest free partner within tolerance.
    const fa = ia.filter((i) => (ma[i] as { kind: MatchKind }).kind === 'none');
    const fb = ib.filter((i) => (mb[i] as { kind: MatchKind }).kind === 'none');
    let p = 0;
    let q = 0;
    while (p < fa.length && q < fb.length) {
      const na = a[fa[p] as number] as Note;
      const nb = b[fb[q] as number] as Note;
      if (Math.abs(na.tick - nb.tick) <= tolerance) {
        ma[fa[p] as number] = { kind: 'near', other: fb[q] as number };
        mb[fb[q] as number] = { kind: 'near', other: fa[p] as number };
        near++;
        p++;
        q++;
      } else if (na.tick < nb.tick) p++;
      else q++;
    }
  }
  const total = a.length + b.length;
  return {
    a: ma,
    b: mb,
    exact,
    near,
    onlyA: a.length - exact - near,
    onlyB: b.length - exact - near,
    agreement: total ? (2 * (exact + near)) / total : null,
    exactAgreement: total ? (2 * exact) / total : null,
    toleranceTicks: tolerance,
  };
}

// --------------------------------------------------------------- landmarks ---

export type LandmarkKind =
  /** The same sounded note was perceived differently (or by only one twin). */
  | 'perception'
  /** The same phrase was taken as a different context or motif. */
  | 'interpretation'
  /** The belief over interaction frames differs after the same piece of evidence (or the evidence itself differs). */
  | 'belief'
  /** At the same decision, the options carried different utilities. */
  | 'weighing'
  /** At the same decision, a different set of strategies was available. */
  | 'candidates'
  /** A random stream is at a different position: the twins are no longer rolling the same dice. */
  | 'dice'
  /** A different strategy was selected, or one twin decided when the other did not. */
  | 'selection'
  /** The same strategy was selected and produced different notes. */
  | 'plan'
  /** The first note that is not identical in tick, reed, length and loudness. */
  | 'note'
  /** The first note with no partner on the same reed within the matching tolerance. */
  | 'audible';

/** Causal order used to sort landmarks that fall on the same tick. */
const ORDER: readonly LandmarkKind[] = ['perception', 'interpretation', 'belief', 'weighing', 'candidates', 'dice', 'selection', 'plan', 'note', 'audible'];

export const LANDMARK_TEXT: Record<LandmarkKind, string> = {
  perception: 'heard a note differently',
  interpretation: 'took a phrase differently',
  belief: 'believed differently about the exchange',
  weighing: 'weighed the options differently',
  candidates: 'had different options',
  dice: 'no longer rolling the same dice',
  selection: 'chose differently',
  plan: 'same strategy, different notes',
  note: 'first note not identical',
  audible: 'first clearly different note',
};

export interface Landmark {
  kind: LandmarkKind;
  tick: Tick;
  seconds: number;
  /** What was observed, in one sentence. Derived from the two traces; contains no interpretation of intent. */
  headline: string;
  /** Supporting numbers read from the traces. */
  evidence: Record<string, unknown>;
}

export interface Passage {
  fromTick: Tick;
  toTick: Tick;
  onlyA: number;
  onlyB: number;
}

export interface Attribution {
  /** True when both selections used the same random number: the choice differs because the options did. */
  sameDraw: boolean;
  /** True when the policy stream was at the same position in both (the precondition for `sameDraw` to mean anything). */
  samePolicyStream: boolean;
  /** Components of the options that differ between the twins at this decision. */
  differing: string[];
  /** Components that, transplanted alone from A into B's options, make B select what A selected (same draw). */
  sufficientAlone: string[];
  verdict: string;
}

export interface Comparison {
  a: string;
  b: string;
  match: NoteMatch;
  /** Earliest occurrence of each kind of difference, in time order. Kinds that never occurred are absent. */
  landmarks: Landmark[];
  /** The earliest landmark of any kind, if the twins ever differed in anything recorded. */
  first: Landmark | null;
  /** Stretches of notes without partners, for navigation. */
  passages: Passage[];
  /** Agreement before and after the first non-identical note. */
  phases: { before: number | null; after: number | null; splitTick: Tick | null };
  /** For the first different selection: was it attributable? */
  attribution: Attribution | null;
  identical: boolean;
}

const sec = (tick: Tick): number => Math.round((tick / TICK_HZ) * 100) / 100;
const clockText = (tick: Tick): string => {
  const s = tick / TICK_HZ;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
const decisionKey = (d: DecisionAt): string => `${d.tick}:${d.trace.trigger}`;

const COMPONENTS: { name: string; differs: (x: OptionTrace, y: OptionTrace) => boolean; transplant: (to: OptionTrace, from: OptionTrace) => void }[] = [
  { name: 'strategy values', differs: (x, y) => Math.abs(x.q - y.q) > EPS, transplant: (to, from) => void (to.q = from.q) },
  { name: 'use counts (exploration bonus)', differs: (x, y) => Math.abs(x.exploreBonus - y.exploreBonus) > EPS, transplant: (to, from) => void ((to.exploreBonus = from.exploreBonus), (to.uses = from.uses)) },
  { name: 'motor cost (stamina or the proposed notes)', differs: (x, y) => Math.abs(x.motorCost - y.motorCost) > EPS, transplant: (to, from) => void (to.motorCost = from.motorCost) },
  { name: 'recent-use penalty', differs: (x, y) => Math.abs(x.habit - y.habit) > EPS, transplant: (to, from) => void (to.habit = from.habit) },
  { name: 'frame discount (sampled frame)', differs: (x, y) => Math.abs(x.frameDiscount - y.frameDiscount) > EPS, transplant: (to, from) => void (to.frameDiscount = from.frameDiscount) },
  { name: 'availability', differs: (x, y) => x.available !== y.available, transplant: (to, from) => void (to.available = from.available) },
];

function optionPairs(x: TraceDecision, y: TraceDecision): [OptionTrace, OptionTrace][] {
  const pairs: [OptionTrace, OptionTrace][] = [];
  for (const o of x.options) {
    const other = y.options.find((p) => p.strategy === o.strategy);
    if (other) pairs.push([o, other]);
  }
  return pairs;
}

function attribute(a: TraceDecision, b: TraceDecision, sharedSeed: boolean): Attribution {
  const sameDraw = sharedSeed && a.draw === b.draw;
  const samePolicyStream = a.rng !== undefined && b.rng !== undefined && a.rng.policy === b.rng.policy;
  const pairs = optionPairs(a, b);
  const sameOptionSet = a.context === b.context && pairs.length === a.options.length && pairs.length === b.options.length;
  const differing = COMPONENTS.filter((c) => pairs.some(([x, y]) => c.differs(x, y))).map((c) => c.name);
  if (a.context !== b.context) differing.unshift(`context (${a.context} / ${b.context})`);
  const sufficientAlone: string[] = [];
  if (sameDraw && sameOptionSet) {
    for (const c of COMPONENTS) {
      if (!pairs.some(([x, y]) => c.differs(x, y))) continue;
      const transplanted = b.options.map((o) => {
        const next = { ...o };
        const donor = a.options.find((p) => p.strategy === o.strategy);
        if (donor) c.transplant(next, donor);
        next.utility = next.q + next.exploreBonus - next.motorCost - next.habit - next.frameDiscount;
        return next;
      });
      if (selectFrom(transplanted, b.draw)?.chosen === a.chosen) sufficientAlone.push(c.name);
    }
  }
  let verdict: string;
  if (!sharedSeed) {
    verdict = 'These twins roll different dice by construction (one is the `redraw` control). Their different choices are what chance alone produces; nothing is attributed.';
  } else if (!sameDraw) {
    verdict = samePolicyStream
      ? 'The two selections used different random numbers although the policy stream was at the same position: not attributable (unexpected; please report).'
      : 'The two selections were made with different random numbers (the policy stream had already been consumed differently). The different choice cannot be attributed to the options: it may be the dice.';
  } else if (!sameOptionSet) {
    verdict = `Same random number, but the phrase was heard in a different context (${a.context} / ${b.context}), so the options are not comparable one for one. The difference is upstream, in how the phrase was taken.`;
  } else if (sufficientAlone.length > 0) {
    verdict = `Same random number in both. The different choice follows from the options alone; giving this twin the other's ${sufficientAlone.join(' — or, separately, its ')} would by itself have produced the other's choice.`;
  } else {
    verdict = `Same random number in both. The different choice follows from the options alone, through several differences acting together (${differing.join(', ') || 'none found'}); no single one is enough.`;
  }
  return { sameDraw, samePolicyStream, differing, sufficientAlone, verdict };
}

function firstPerception(a: readonly SimEvent[], b: readonly SimEvent[]): Landmark | null {
  const percepts = (log: readonly SimEvent[]): { tick: Tick; trace: TracePercept }[] => {
    const out: { tick: Tick; trace: TracePercept }[] = [];
    for (const e of log) if (e.type === 'trace' && e.trace.kind === 'percept') out.push({ tick: e.tick, trace: e.trace });
    return out;
  };
  const pa = percepts(a);
  const pb = percepts(b);
  const n = Math.min(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] as { tick: Tick; trace: TracePercept };
    const y = pb[i] as { tick: Tick; trace: TracePercept };
    if (x.tick !== y.tick || x.trace.sensedSite !== y.trace.sensedSite) {
      const tick = Math.min(x.tick, y.tick);
      return { kind: 'perception', tick, seconds: sec(tick), headline: `At ${clockText(tick)} one twin perceived an impulse the other attributed to itself or did not receive as the other's.`, evidence: { a: x, b: y } };
    }
    if (x.trace.perceivedSite !== y.trace.perceivedSite || x.trace.quality !== y.trace.quality) {
      return {
        kind: 'perception',
        tick: x.tick,
        seconds: sec(x.tick),
        headline: `At ${clockText(x.tick)} the same note (site ${x.trace.sensedSite}) was heard as ${x.trace.quality}${x.trace.perceivedSite === null ? '' : ` at site ${x.trace.perceivedSite}`} by one twin and ${y.trace.quality}${y.trace.perceivedSite === null ? '' : ` at site ${y.trace.perceivedSite}`} by the other.`,
        evidence: { a: x.trace, b: y.trace },
      };
    }
  }
  if (pa.length !== pb.length) {
    const extra = (pa.length > pb.length ? pa[n] : pb[n]) as { tick: Tick; trace: TracePercept };
    return { kind: 'perception', tick: extra.tick, seconds: sec(extra.tick), headline: `At ${clockText(extra.tick)} one twin perceived an impulse that the other took for its own.`, evidence: { only: pa.length > pb.length ? 'a' : 'b', percept: extra.trace } };
  }
  return null;
}

function firstInterpretation(a: readonly SimEvent[], b: readonly SimEvent[]): Landmark | null {
  const read = (log: readonly SimEvent[]): Map<Tick, TraceInterpret> => {
    const out = new Map<Tick, TraceInterpret>();
    for (const e of log) if (e.type === 'trace' && e.trace.kind === 'interpret') out.set(e.tick, e.trace);
    return out;
  };
  const ia = read(a);
  const ib = read(b);
  const ticks = [...new Set([...ia.keys(), ...ib.keys()])].sort((x, y) => x - y);
  for (const tick of ticks) {
    const x = ia.get(tick);
    const y = ib.get(tick);
    if (!x || !y) {
      return { kind: 'interpretation', tick, seconds: sec(tick), headline: `At ${clockText(tick)} one twin closed a phrase of the other's and the other twin did not (they had segmented what they heard differently).`, evidence: { a: x ?? null, b: y ?? null } };
    }
    if (x.context !== y.context) {
      return { kind: 'interpretation', tick, seconds: sec(tick), headline: `At ${clockText(tick)} the same phrase was taken as ${x.context} by one twin and ${y.context} by the other.`, evidence: { a: { context: x.context, motifId: x.motifId, created: x.created }, b: { context: y.context, motifId: y.motifId, created: y.created } } };
    }
    if (x.motifId !== y.motifId || x.created !== y.created) {
      return {
        kind: 'interpretation',
        tick,
        seconds: sec(tick),
        headline: `At ${clockText(tick)} the same phrase (${x.context} for both) was filed differently in memory: ${x.created ? 'stored as new' : x.motifId === null ? 'not stored' : `recognised as #${x.motifId}`} / ${y.created ? 'stored as new' : y.motifId === null ? 'not stored' : `recognised as #${y.motifId}`}.`,
        evidence: { a: { motifId: x.motifId, created: x.created }, b: { motifId: y.motifId, created: y.created } },
      };
    }
  }
  return null;
}

function firstBelief(a: readonly SimEvent[], b: readonly SimEvent[]): Landmark | null {
  const read = (log: readonly SimEvent[]): { tick: Tick; evidence: string; after: FrameBelief }[] => {
    const out: { tick: Tick; evidence: string; after: FrameBelief }[] = [];
    for (const e of log) if (e.type === 'trace' && e.trace.kind === 'frame') out.push({ tick: e.tick, evidence: e.trace.evidence, after: e.trace.after });
    return out;
  };
  const fa = read(a);
  const fb = read(b);
  const text = (f: FrameBelief): string => `alternate ${f.alternate.toFixed(2)}, together ${f.together.toFixed(2)}, absent ${f.absent.toFixed(2)}`;
  for (let i = 0; i < Math.max(fa.length, fb.length); i++) {
    const x = fa[i];
    const y = fb[i];
    if (!x || !y || x.tick !== y.tick || x.evidence !== y.evidence) {
      const tick = Math.min(x?.tick ?? Infinity, y?.tick ?? Infinity);
      return { kind: 'belief', tick, seconds: sec(tick), headline: `At ${clockText(tick)} the twins met different evidence about the exchange (${x && x.tick === tick ? x.evidence : '—'} / ${y && y.tick === tick ? y.evidence : '—'}).`, evidence: { a: x ?? null, b: y ?? null } };
    }
    if (Math.abs(x.after.alternate - y.after.alternate) > EPS || Math.abs(x.after.together - y.after.together) > EPS || Math.abs(x.after.absent - y.after.absent) > EPS) {
      return { kind: 'belief', tick: x.tick, seconds: sec(x.tick), headline: `At ${clockText(x.tick)}, after the same evidence (${x.evidence}), the twins' beliefs about the exchange differ: ${text(x.after)} / ${text(y.after)}.`, evidence: { evidence: x.evidence, a: x.after, b: y.after } };
    }
  }
  return null;
}

const sameNote = (x: Note, y: Note): boolean => x.tick === y.tick && x.reed === y.reed && x.holdTicks === y.holdTicks && Math.abs(x.energy - y.energy) < 1e-9;

/** Everything that can be said about how two twins' recorded behaviour and traces differ. */
export function compareRuns(a: TwinRun, b: TwinRun, tolerance = MATCH_TOLERANCE_TICKS): Comparison {
  const match = matchNotes(a.notes, b.notes, tolerance);
  const found = new Map<LandmarkKind, Landmark>();
  const put = (l: Landmark | null): void => {
    if (l && (!found.has(l.kind) || (found.get(l.kind) as Landmark).tick > l.tick)) found.set(l.kind, l);
  };
  // Twins share dice only if neither (or both, equally) was re-seeded.
  const sharedSeed = (a.variant.interventions.redraw ?? 0) === (b.variant.interventions.redraw ?? 0);
  if (!sharedSeed) {
    put({
      kind: 'dice',
      tick: 0,
      seconds: 0,
      headline: 'From the start: these twins were given different dice on purpose (the `redraw` control). Every difference between them is what chance alone produces.',
      evidence: { byConstruction: true },
    });
  }
  put(firstPerception(a.log, b.log));
  put(firstInterpretation(a.log, b.log));
  put(firstBelief(a.log, b.log));

  // Decisions, aligned by the tick they were made at and what triggered them.
  const bByKey = new Map(b.decisions.map((d) => [decisionKey(d), d]));
  const aKeys = new Set(a.decisions.map(decisionKey));
  let attribution: Attribution | null = null;
  const unaligned = [...a.decisions.filter((d) => !bByKey.has(decisionKey(d))).map((d) => ({ d, who: 'a' as const })), ...b.decisions.filter((d) => !aKeys.has(decisionKey(d))).map((d) => ({ d, who: 'b' as const }))].sort(
    (x, y) => x.d.tick - y.d.tick,
  );
  const firstUnaligned = unaligned[0];
  for (const da of a.decisions) {
    const db = bByKey.get(decisionKey(da));
    if (!db) continue;
    const x = da.trace;
    const y = db.trace;
    const tick = da.tick;
    const at = clockText(tick);
    if (!found.has('dice') && x.rng && y.rng) {
      const streams = Object.keys(x.rng).filter((k) => (x.rng as Record<string, number>)[k] !== (y.rng as Record<string, number>)[k]);
      if (streams.length > 0) {
        put({
          kind: 'dice',
          tick,
          seconds: sec(tick),
          headline: `By ${at} the twins had drawn different numbers of random values (${streams.map((k) => `${k}: ${(x.rng as Record<string, number>)[k]} / ${(y.rng as Record<string, number>)[k]}`).join(', ')}). From here the same seed no longer gives them the same dice in ${streams.length === 1 ? 'that stream' : 'those streams'}.`,
          evidence: { streams, a: x.rng, b: y.rng },
        });
      }
    }
    const pairs = optionPairs(x, y);
    if (!found.has('candidates')) {
      const changed = pairs.filter(([p, q]) => p.available !== q.available).map(([p, q]) => `${p.strategy} (${p.available ? 'available' : 'unavailable'} / ${q.available ? 'available' : 'unavailable'})`);
      if (changed.length > 0) put({ kind: 'candidates', tick, seconds: sec(tick), headline: `At ${at} the twins did not have the same strategies to choose from: ${changed.join(', ')}.`, evidence: { changed } });
    }
    if (!found.has('weighing')) {
      let worst: { strategy: string; a: number; b: number } | null = null;
      for (const [p, q] of pairs) {
        if (!p.available || !q.available) continue;
        const delta = Math.abs(p.utility - q.utility);
        if (delta > EPS && (!worst || delta > Math.abs(worst.a - worst.b))) worst = { strategy: p.strategy, a: p.utility, b: q.utility };
      }
      if (worst || x.context !== y.context) {
        const parts = COMPONENTS.filter((c) => c.name !== 'availability' && pairs.some(([p, q]) => c.differs(p, q))).map((c) => c.name);
        put({
          kind: 'weighing',
          tick,
          seconds: sec(tick),
          headline: worst
            ? `At ${at} the same decision carried different utilities (largest gap: ${worst.strategy} ${worst.a.toFixed(3)} / ${worst.b.toFixed(3)}), through ${parts.join(', ') || 'the context'}.`
            : `At ${at} the decision was made in a different context (${x.context} / ${y.context}).`,
          evidence: { largest: worst, components: parts, contexts: [x.context, y.context] },
        });
      }
    }
    if (!found.has('selection') && x.chosen !== y.chosen) {
      attribution = attribute(x, y, sharedSeed);
      put({
        kind: 'selection',
        tick,
        seconds: sec(tick),
        headline: `At ${at} one twin chose ${x.chosen}${x.detail ? ` (${x.detail})` : ''} and the other ${y.chosen}${y.detail ? ` (${y.detail})` : ''}.`,
        evidence: { a: { decisionId: x.decisionId, chosen: x.chosen, draw: x.draw, context: x.context }, b: { decisionId: y.decisionId, chosen: y.chosen, draw: y.draw, context: y.context }, attribution },
      });
    }
    if (!found.has('plan') && x.chosen === y.chosen) {
      const same = x.plan.length === y.plan.length && x.plan.every((n, i) => n.atTick === (y.plan[i] as { atTick: number }).atTick && n.site === (y.plan[i] as { site: number }).site);
      if (!same) {
        put({
          kind: 'plan',
          tick,
          seconds: sec(tick),
          headline: `At ${at} both chose ${x.chosen} and planned different notes: ${x.detail || '—'} / ${y.detail || '—'}.`,
          evidence: { a: { decisionId: x.decisionId, detail: x.detail, sites: x.plan.map((n) => n.site), at: x.plan.map((n) => n.atTick) }, b: { decisionId: y.decisionId, detail: y.detail, sites: y.plan.map((n) => n.site), at: y.plan.map((n) => n.atTick) } },
        });
      }
    }
  }
  if (firstUnaligned && (!found.has('selection') || (found.get('selection') as Landmark).tick > firstUnaligned.d.tick)) {
    const t = firstUnaligned.d.trace;
    attribution = null;
    found.set('selection', {
      kind: 'selection',
      tick: firstUnaligned.d.tick,
      seconds: sec(firstUnaligned.d.tick),
      headline: `At ${clockText(firstUnaligned.d.tick)} only one twin made a decision (${t.trigger === 'initiative' ? 'it began a phrase on its own initiative' : 'it answered a phrase the other was not in a position to answer'}: ${t.chosen}).`,
      evidence: { only: firstUnaligned.who, decisionId: t.decisionId, trigger: t.trigger, chosen: t.chosen },
    });
  }
  if (firstUnaligned && (!found.has('dice') || (found.get('dice') as Landmark).tick > firstUnaligned.d.tick)) {
    found.set('dice', {
      kind: 'dice',
      tick: firstUnaligned.d.tick,
      seconds: sec(firstUnaligned.d.tick),
      headline: `At ${clockText(firstUnaligned.d.tick)} one twin made a decision the other did not, drawing random numbers the other did not draw. From here the same seed no longer gives them the same dice.`,
      evidence: { only: firstUnaligned.who },
    });
  }

  // Notes.
  let splitTick: Tick | null = null;
  {
    let i = 0;
    let j = 0;
    while (i < a.notes.length || j < b.notes.length) {
      const x = a.notes[i];
      const y = b.notes[j];
      if (x && y && sameNote(x, y)) {
        i++;
        j++;
        continue;
      }
      const tick = Math.min(x?.tick ?? Infinity, y?.tick ?? Infinity);
      splitTick = tick;
      const mine = x && x.tick === tick ? x : null;
      const theirs = y && y.tick === tick ? y : null;
      put({
        kind: 'note',
        tick,
        seconds: sec(tick),
        headline:
          mine && theirs
            ? `At ${clockText(tick)} the twins' notes stop being identical: reed ${mine.reed} / reed ${theirs.reed}${mine.reed === theirs.reed ? ' (same reed, different length or loudness)' : ''}.`
            : `At ${clockText(tick)} one twin played reed ${(mine ?? theirs)?.reed} and the other played nothing at that instant.`,
        evidence: { a: mine, b: theirs },
      });
      break;
    }
  }
  {
    let first: { tick: Tick; who: 'a' | 'b'; note: Note } | null = null;
    a.notes.forEach((n, i) => {
      if ((match.a[i] as { kind: MatchKind }).kind === 'none' && (!first || n.tick < first.tick)) first = { tick: n.tick, who: 'a', note: n };
    });
    b.notes.forEach((n, i) => {
      if ((match.b[i] as { kind: MatchKind }).kind === 'none' && (!first || n.tick < first.tick)) first = { tick: n.tick, who: 'b', note: n };
    });
    const f = first as { tick: Tick; who: 'a' | 'b'; note: Note } | null;
    if (f) {
      put({
        kind: 'audible',
        tick: f.tick,
        seconds: sec(f.tick),
        headline: `At ${clockText(f.tick)} one twin played reed ${f.note.reed} and the other played nothing on that reed within ${tolerance * 10} ms.`,
        evidence: { only: f.who, note: f.note, toleranceTicks: tolerance },
      });
    }
  }

  // Passages of unmatched notes.
  const loose: { tick: Tick; who: 'a' | 'b' }[] = [];
  a.notes.forEach((n, i) => (match.a[i] as { kind: MatchKind }).kind === 'none' && loose.push({ tick: n.tick, who: 'a' }));
  b.notes.forEach((n, i) => (match.b[i] as { kind: MatchKind }).kind === 'none' && loose.push({ tick: n.tick, who: 'b' }));
  loose.sort((x, y) => x.tick - y.tick);
  const passages: Passage[] = [];
  for (const n of loose) {
    const last = passages[passages.length - 1];
    if (last && n.tick - last.toTick <= PASSAGE_GAP_TICKS) {
      last.toTick = n.tick;
      if (n.who === 'a') last.onlyA++;
      else last.onlyB++;
    } else passages.push({ fromTick: n.tick, toTick: n.tick, onlyA: n.who === 'a' ? 1 : 0, onlyB: n.who === 'b' ? 1 : 0 });
  }

  const phase = (keep: (tick: Tick) => boolean): number | null => {
    let matched = 0;
    let total = 0;
    a.notes.forEach((n, i) => {
      if (!keep(n.tick)) return;
      total++;
      if ((match.a[i] as { kind: MatchKind }).kind !== 'none') matched++;
    });
    b.notes.forEach((n, i) => {
      if (!keep(n.tick)) return;
      total++;
      if ((match.b[i] as { kind: MatchKind }).kind !== 'none') matched++;
    });
    return total ? matched / total : null;
  };
  const landmarks = [...found.values()].sort((x, y) => x.tick - y.tick || ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
  return {
    a: a.variant.id,
    b: b.variant.id,
    match,
    landmarks,
    first: landmarks[0] ?? null,
    passages,
    phases: splitTick === null ? { before: match.agreement, after: null, splitTick: null } : { before: phase((t) => t < (splitTick as Tick)), after: phase((t) => t >= (splitTick as Tick)), splitTick },
    attribution,
    identical: a.digest === b.digest && landmarks.length === 0,
  };
}

/** Whether a recording can be compared at all, without running anything (and without saying why when sealed). */
export function canCompare(recording: Recording | null): { ok: true } | { ok: false; reason: string } {
  if (!recording) return { ok: false, reason: 'there is no session yet' };
  if (recording.config.counterpart.kind !== 'adaptive') return { ok: false, reason: `the counterpart of this session is "${recording.config.counterpart.kind}"; twins are versions of the adaptive organism` };
  if (recording.endTick < TICK_HZ) return { ok: false, reason: 'the session is shorter than a second' };
  return { ok: true };
}

export const sourceIsOrdinary = (recording: Recording): boolean =>
  recording.config.counterpart.kind === 'adaptive' && !hasInterventions(recording.config.counterpart.interventions);
