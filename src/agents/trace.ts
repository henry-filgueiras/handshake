/**
 * Trace records: the organism's own account of its machinery, emitted at the
 * moment each computation happens.
 *
 * INVARIANT: the observatory renders these records verbatim. Nothing in the
 * presentation layer reconstructs or paraphrases a rationale after the fact;
 * if a number is shown, it is the number the organism actually used.
 */
import type { Tick } from '../core/time';

export type FrameName = 'alternate' | 'together' | 'absent';
export const FRAME_NAMES: readonly FrameName[] = ['alternate', 'together', 'absent'];
export type FrameBelief = Record<FrameName, number>;

export type StrategyName =
  | 'mirror'
  | 'shift'
  | 'answer'
  | 'vary'
  | 'extend'
  | 'truncate'
  | 'offer'
  | 'reprise'
  | 'rest';
export const STRATEGY_NAMES: readonly StrategyName[] = [
  'mirror',
  'shift',
  'answer',
  'vary',
  'extend',
  'truncate',
  'offer',
  'reprise',
  'rest',
];

export type ContextName = 'novel' | 'familiar' | 'saturated' | 'silence';
export const CONTEXT_NAMES: readonly ContextName[] = ['novel', 'familiar', 'saturated', 'silence'];

export interface PhraseNote {
  tick: Tick;
  site: number;
  energy: number;
  long: boolean;
}

export interface PlannedNote {
  atTick: Tick;
  site: number;
  energy: number;
  holdTicks: number;
}

export interface TracePercept {
  kind: 'percept';
  sensedSite: number;
  sensedEnergy: number;
  /** null when the impulse fell below the adapted threshold and was never perceived. */
  perceivedSite: number | null;
  threshold: number;
  attention: number;
  quality: 'clear' | 'blurred' | 'missed';
}

export interface TracePhrase {
  kind: 'phrase';
  phraseId: number;
  who: 'other' | 'self';
  notes: PhraseNote[];
  closedBy: 'gap' | 'capacity' | 'completed' | 'yielded';
  gapTicks: number;
}

export interface TraceInterpret {
  kind: 'interpret';
  phraseId: number;
  /** Every stored motif with its similarity to the phrase, best first. */
  candidates: { motifId: number; similarity: number }[];
  matchThreshold: number;
  context: ContextName;
  /** null only under the `freezeMotifs` intervention, when the phrase matched nothing and was not stored. */
  motifId: number | null;
  created: boolean;
  evictedMotifId: number | null;
}

export interface TraceFrame {
  kind: 'frame';
  evidence: string;
  likelihood: FrameBelief;
  before: FrameBelief;
  after: FrameBelief;
  /** Present (true) only under the `freezeFrames` intervention: the evidence was not applied. */
  held?: true;
}

export interface OptionTrace {
  strategy: StrategyName;
  available: boolean;
  unavailableBecause?: string;
  q: number;
  uses: number;
  exploreBonus: number;
  motorCost: number;
  habit: number;
  frameDiscount: number;
  utility: number;
  probability: number;
  /**
   * What the strategy's generator proposed (available options only): its own
   * description and the sites of its notes. Recorded for every candidate, so
   * that "what would it have played instead" has an answer in the trace.
   * Timing and loudness are computed only for the chosen option (`plan`).
   */
  detail?: string;
  sites?: number[];
}

export interface TraceDecision {
  kind: 'decision';
  decisionId: number;
  trigger: 'phrase' | 'initiative';
  phraseId: number | null;
  context: ContextName;
  frameBelief: FrameBelief;
  actingFrame: FrameName;
  frameDraw: number;
  options: OptionTrace[];
  chosen: StrategyName;
  draw: number;
  /** What the strategy's generator actually did, e.g. "transposed +2". */
  detail: string;
  plan: PlannedNote[];
  stamina: number;
  /** Initiative only: the hazard that fired. */
  hazard?: { perSecond: number; silenceSeconds: number; valueFactor: number };
  /**
   * How many numbers each random stream had produced when this decision
   * began. Two simulations with one seed drew `frameDraw`, the proposals and
   * `draw` from the same dice only if these positions agree.
   */
  rng?: Record<string, number>;
}

export interface TraceExpectation {
  kind: 'expect';
  decisionId: number;
  opensAt: Tick;
  closesAt: Tick;
  predictedMotifId: number | null;
  predictionSource: 'convention' | 'repeat-last' | 'none';
  latencyMean: number;
  latencySd: number;
}

export interface TraceOutcome {
  kind: 'outcome';
  decisionId: number;
  strategy: StrategyName;
  context: ContextName;
  replied: boolean;
  overlapped: boolean;
  replyPhraseId: number | null;
  latencyTicks: number | null;
  latencyZ: number | null;
  similarityToOwn: number | null;
  similarityToPrediction: number | null;
  surprise: number;
  reward: number;
  qBefore: number;
  qAfter: number;
  conventionNotes: string[];
}

export interface TraceYield {
  kind: 'yield';
  decisionId: number;
  droppedNotes: number;
  actingFrame: FrameName;
  frameDraw: number;
  yielded: boolean;
}

export interface TraceAccompany {
  kind: 'accompany';
  predictedTick: Tick;
  basedOnIoi: number;
  site: number;
  offset: number;
}

export interface TraceState {
  kind: 'state';
  stamina: number;
  threshold: number;
  attention: number;
  loudness: number;
  beat: number;
  frames: FrameBelief;
  openPhraseNotes: number;
  planNotesLeft: number;
  awaitingReply: boolean;
}

export interface TraceNote {
  kind: 'note';
  text: string;
}

export type TraceRecord =
  | TracePercept
  | TracePhrase
  | TraceInterpret
  | TraceFrame
  | TraceDecision
  | TraceExpectation
  | TraceOutcome
  | TraceYield
  | TraceAccompany
  | TraceState
  | TraceNote;
