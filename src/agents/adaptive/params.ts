/**
 * Every tuning constant of the adaptive organism, in one place, with the
 * reason each exists. Times are in ticks (100 per second) unless named
 * otherwise. Nothing elsewhere in `adaptive/` should contain a bare tuning
 * number.
 */
import type { ContextName, FrameBelief, StrategyName } from '../trace';

export const PERCEPTION = {
  /** Impulses weaker than this are never perceived, even when fully rested. */
  baseThreshold: 0.05,
  /** How far loudness adaptation can raise the threshold. */
  adaptationRange: 0.45,
  /** Adaptation halves in 6 s: after something loud, quiet things go unheard for a while. */
  adaptationDecayPerTick: Math.pow(0.5, 1 / 600),
  /** Sites further than this from the attention centre may be mislocated by one. */
  focusRadius: 4,
  blurPerSiteBeyondFocus: 0.12,
  maxBlurProbability: 0.5,
  /** Fraction of the distance attention moves toward each perceived / self-made onset. */
  attentionPullOther: 0.35,
  attentionPullSelf: 0.15,
  /** Weber fraction of interval-timing noise applied when a phrase is encoded. */
  timingWeber: 0.04,
  /** Notes sustained at least this long are perceived as "long". */
  longNoteTicks: 30,
} as const;

export const PHRASING = {
  /** A phrase closes after this multiple of its median inter-onset interval of silence… */
  gapFactor: 2.2,
  /** …clamped to this range. */
  minGap: 45,
  maxGap: 160,
  /** Closing gap for a phrase of one note (no interval to scale by). */
  singleNoteGap: 90,
  /** Working-memory span: longer streams are chunked, possibly in the "wrong" place. */
  maxNotes: 8,
  /** A held note keeps the phrase open at most this long. */
  maxHoldWait: 400,
} as const;

export const SIMILARITY = {
  intervalWeight: 0.75,
  /** Interval differences of this many sites or more count as fully different. */
  intervalSaturation: 2,
  rhythmWeight: 0.45,
  /** Weight of absolute register (where on the substrate) versus shape. */
  anchorWeight: 0.12,
  anchorSaturation: 8,
  /** Phrases at least this similar to a stored motif are the "same" motif. */
  matchThreshold: 0.78,
  /** Replies at least this similar to what the organism played count as related. */
  relatedThreshold: 0.5,
} as const;

export const MEMORY = {
  /** Motif capacity. When full, the weakest is evicted: learning interferes with remembering. */
  capacity: 10,
  /** Strength e-folding time (3 min); consolidated motifs decay more slowly, below. */
  strengthTau: 18000,
  consolidatedStrength: 4,
  consolidatedTau: 90000,
  /** Habituation added each time a motif is heard or played, and its decay (30 s). */
  habituationStep: 0.3,
  habituationTau: 3000,
  /** Above this habituation the motif's context is "saturated": the organism is bored of it. */
  saturatedAbove: 0.62,
  rhythmBlend: 0.3,
  conventionCapacity: 24,
  conventionDecayPerExchange: 0.94,
  /** `answer` is only available for conventions whose learned value exceeds this. */
  answerMinValue: 0.4,
} as const;

export const FRAMES = {
  prior: { alternate: 0.5, together: 0.12, absent: 0.38 } satisfies FrameBelief,
  /** Minimum belief in any frame after an update. */
  floor: 0.02,
  /** Leak toward uniform per update: old evidence fades so beliefs can turn around. */
  leak: 0.08,
  /**
   * P(evidence | frame). Rows are things the organism can observe about how
   * the other's activity relates in time/content to its own.
   */
  likelihood: {
    reply: { alternate: 0.6, together: 0.2, absent: 0.2 },
    overlap: { alternate: 0.12, together: 0.65, absent: 0.23 },
    silence: { alternate: 0.25, together: 0.15, absent: 0.6 },
    related: { alternate: 0.45, together: 0.4, absent: 0.15 },
    unrelated: { alternate: 0.3, together: 0.3, absent: 0.4 },
    'left-room': { alternate: 0.42, together: 0.2, absent: 0.38 },
    'stopped-on-join': { alternate: 0.5, together: 0.1, absent: 0.4 },
    'joined-through': { alternate: 0.15, together: 0.7, absent: 0.15 },
  } satisfies Record<string, FrameBelief>,
  /** Utility subtracted from every active strategy when acting under `absent`. */
  absentDiscount: 0.25,
} as const;

export type FrameEvidence = keyof typeof FRAMES.likelihood;

const NA = Number.NaN;
/**
 * Prior value of each strategy in each context (NaN = not applicable).
 * These are dispositions, not a script: they are overwritten by experience
 * and relax back only slowly. Imitation is the default with unfamiliar
 * material; variation and contribution become attractive with familiarity.
 */
export const POLICY_PRIORS: Record<ContextName, Record<StrategyName, number>> = {
  novel: { mirror: 0.55, shift: 0.4, answer: NA, vary: 0.35, extend: 0.3, truncate: 0.15, offer: 0.2, reprise: NA, rest: 0.15 },
  familiar: { mirror: 0.4, shift: 0.4, answer: 0.5, vary: 0.5, extend: 0.45, truncate: 0.35, offer: 0.3, reprise: NA, rest: 0.15 },
  saturated: { mirror: 0.15, shift: 0.3, answer: 0.45, vary: 0.5, extend: 0.5, truncate: 0.4, offer: 0.5, reprise: NA, rest: 0.2 },
  silence: { mirror: NA, shift: NA, answer: NA, vary: 0.3, extend: NA, truncate: NA, offer: 0.35, reprise: 0.3, rest: NA },
};

export const POLICY = {
  learningRate: 0.25,
  /** Softmax temperature over utilities. */
  temperature: 0.12,
  /** Optimism for rarely tried strategies: bonus = explore / sqrt(1 + uses). */
  explore: 0.12,
  /** Each recent use of a strategy subtracts this; recent-use counts decay per decision. */
  habitPenalty: 0.22,
  habitDecay: 0.7,
  /** Learned values relax to priors with this half-life (4 min): no grudge is permanent. */
  relaxHalfLife: 24000,
  /** Reward for any reply at all, and the extra for a reply of well-judged novelty. */
  replyBase: 0.35,
  replyNoveltyBonus: 0.65,
  /** The surprise (1 − similarity to prediction) the organism finds most rewarding, and tolerance. */
  preferredSurprise: 0.3,
  surpriseTolerance: 0.3,
  /** Surprise assumed when no prediction was available. */
  neutralSurprise: 0.5,
  /** Reward multiplier when a reply cut across the organism's phrase under a non-`together` frame. */
  overlapPenalty: 0.6,
} as const;

export const MOTOR = {
  /** Preparation time: base + per note; familiar material is quicker to prepare. */
  prepBase: 25,
  prepPerNote: 6,
  familiarPrepFactor: 0.7,
  /** A response enters at least this many beats after the other's last onset. */
  minBeatsBeforeEntry: 2,
  /** Timing and loudness execution noise. */
  timingJitterTicks: 1.2,
  energyJitter: 0.05,
  /** Stamina economy: playing costs, resting restores. Bounds the activity rate. */
  noteCostBase: 0.03,
  noteCostPerEnergy: 0.03,
  recoveryPerTick: 0.00035,
  /** Motor cost weight in utility (scaled up when tired). */
  costWeight: 0.5,
  /** After its last note the organism still counts as "speaking" for this long. */
  speakingGrace: 15,
  minEnergy: 0.18,
  maxEnergy: 0.8,
  longHoldMax: 80,
  defaultBeat: 40,
  minBeat: 14,
  maxBeat: 120,
} as const;

export const TIMING = {
  /** Initial belief about how long the other takes to reply. */
  latencyMean: 150,
  latencySd: 80,
  learningRate: 0.25,
  /** Reply window = mean + this many sd, clamped. */
  windowSd: 2.5,
  minWindow: 150,
  maxWindow: 600,
  beatLearningRate: 0.3,
  loudnessLearningRate: 0.3,
} as const;

export const INITIATIVE = {
  /** Peak rate of self-started phrases per second of silence. */
  basePerSecond: 0.22,
  /** Silence must last about this long before boredom outweighs waiting. */
  boredomOnsetSeconds: 5,
  boredomSlopeSeconds: 1.5,
  /**
   * How worthwhile calling out has recently been: a running average of the
   * reward of self-started phrases. Unanswered calls lower it, so the organism
   * calls less; it drifts back toward its initial value over minutes.
   */
  callValueInitial: 0.5,
  callValueLearningRate: 0.3,
  callValueRelaxHalfLife: 36000,
  /** valueFactor = clamp(valueFloor + valueGain · callValue, valueFloor, 1). */
  valueFloor: 0.15,
  valueGain: 1.6,
  /** Under a dominant `absent` belief, calls are sparser and softer (self-rehearsal). */
  absentRateFactor: 0.45,
  absentEnergyFactor: 0.7,
  minStamina: 0.3,
  evaluateEveryTicks: 10,
  /** Probability that an offer recombines two motifs into a new one. */
  inventProbability: 0.3,
} as const;

export const ACCOMPANY = {
  /** Under `together`, join only when successive intervals agree within this fraction. */
  steadiness: 0.3,
  /** Preferred accompaniment offsets in sites; the working choice is learned from outcomes. */
  offsets: [2, -2, 3, 4, -3] as readonly number[],
  energyFactor: 0.8,
} as const;

export const STATE_TRACE_EVERY_TICKS = 25;

/**
 * `as const` is a promise to the compiler only. Freeze the tables for real:
 * they are shared by every organism in the process, so one instance must not
 * be able to retune another (and the parameter fingerprint in a recording
 * must stay true for as long as the page lives).
 */
function freezeDeep(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeDeep(child);
}
for (const table of [PERCEPTION, PHRASING, SIMILARITY, MEMORY, FRAMES, POLICY_PRIORS, POLICY, MOTOR, TIMING, INITIATIVE, ACCOMPANY]) freezeDeep(table);
