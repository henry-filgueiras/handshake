/**
 * Response selection: a small table of learned values per (context, strategy),
 * chosen by softmax over a utility that also weighs curiosity about untried
 * strategies, motor cost, boredom with recently used strategies, and the
 * currently sampled interaction frame.
 */
import type { Rng } from '../../core/rng';
import {
  CONTEXT_NAMES,
  STRATEGY_NAMES,
  type ContextName,
  type OptionTrace,
  type StrategyName,
} from '../trace';
import { MOTOR, POLICY, POLICY_PRIORS } from './params';

export interface Candidate {
  strategy: StrategyName;
  available: boolean;
  unavailableBecause?: string;
  /** Stamina the plan would cost. */
  motorCost: number;
  /** What this strategy's generator proposed, for the trace (available candidates only). */
  detail?: string;
  sites?: number[];
}

export interface Selection {
  options: OptionTrace[];
  chosen: StrategyName;
  draw: number;
}

type Table = Record<ContextName, Record<StrategyName, number>>;

function emptyTable(fill: (c: ContextName, s: StrategyName) => number): Table {
  const t = {} as Table;
  for (const c of CONTEXT_NAMES) {
    t[c] = {} as Record<StrategyName, number>;
    for (const s of STRATEGY_NAMES) t[c][s] = fill(c, s);
  }
  return t;
}

export class Policy {
  q: Table = emptyTable((c, s) => POLICY_PRIORS[c][s]);
  uses: Table = emptyTable(() => 0);
  habit: Record<StrategyName, number> = Object.fromEntries(STRATEGY_NAMES.map((s) => [s, 0])) as Record<
    StrategyName,
    number
  >;

  /**
   * Interventions (agents/interventions.ts). Both default to off, in which
   * case nothing below behaves differently from a policy without them.
   */
  constructor(private readonly hold: { values?: boolean; uses?: boolean } = {}) {}

  select(
    context: ContextName,
    candidates: readonly Candidate[],
    stamina: number,
    frameDiscount: number,
    rng: Rng,
  ): Selection | null {
    const options: OptionTrace[] = [];
    for (const cand of candidates) {
      const prior = POLICY_PRIORS[context][cand.strategy];
      if (Number.isNaN(prior)) continue;
      const q = this.q[context][cand.strategy];
      const uses = this.uses[context][cand.strategy];
      const isRest = cand.strategy === 'rest';
      const exploreBonus = isRest ? 0 : POLICY.explore / Math.sqrt(1 + uses);
      const motorCost = MOTOR.costWeight * cand.motorCost * (2 - stamina);
      const habit = isRest ? 0 : POLICY.habitPenalty * this.habit[cand.strategy];
      const discount = isRest ? 0 : frameDiscount;
      options.push({
        strategy: cand.strategy,
        available: cand.available,
        unavailableBecause: cand.unavailableBecause,
        q,
        uses,
        exploreBonus,
        motorCost,
        habit,
        frameDiscount: discount,
        utility: q + exploreBonus - motorCost - habit - discount,
        probability: 0,
        ...(cand.available && cand.detail !== undefined ? { detail: cand.detail, sites: cand.sites ?? [] } : {}),
      });
    }
    const live = options.filter((o) => o.available);
    if (live.length === 0) return null;
    const maxU = Math.max(...live.map((o) => o.utility));
    const weights = live.map((o) => Math.exp((o.utility - maxU) / POLICY.temperature));
    const total = weights.reduce((a, b) => a + b, 0);
    live.forEach((o, i) => (o.probability = (weights[i] as number) / total));
    const { index, draw } = rng.weighted(weights);
    const chosen = (live[index] as OptionTrace).strategy;
    for (const s of STRATEGY_NAMES) this.habit[s] *= POLICY.habitDecay;
    this.habit[chosen] += 1;
    if (!this.hold.uses) this.uses[context][chosen] += 1;
    return { options, chosen, draw };
  }

  /** Move a learned value toward an observed reward. `rest` has no outcome and is never learned. */
  learn(context: ContextName, strategy: StrategyName, reward: number): { before: number; after: number } {
    const before = this.q[context][strategy];
    if (strategy === 'rest' || Number.isNaN(before) || this.hold.values) return { before, after: before };
    const after = before + POLICY.learningRate * (reward - before);
    this.q[context][strategy] = after;
    return { before, after };
  }

  /** Slow relaxation of every learned value toward its prior. */
  relax(dtTicks: number): void {
    const keep = Math.pow(0.5, dtTicks / POLICY.relaxHalfLife);
    for (const c of CONTEXT_NAMES) {
      for (const s of STRATEGY_NAMES) {
        const prior = POLICY_PRIORS[c][s];
        if (Number.isNaN(prior)) continue;
        this.q[c][s] = prior + (this.q[c][s] - prior) * keep;
      }
    }
  }
}

/** Reward for a reply of a given surprise: an inverted-U around the preferred amount of novelty. */
export function replyReward(surprise: number): number {
  const z = (surprise - POLICY.preferredSurprise) / POLICY.surpriseTolerance;
  return POLICY.replyBase + POLICY.replyNoveltyBonus * Math.exp(-z * z);
}
