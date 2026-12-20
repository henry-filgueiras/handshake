/**
 * Local decision counterfactuals (Ghost Twin, mode A).
 *
 * One recorded decision, recomputed with one component of the selection
 * replaced and *everything else as it was*: the same heard phrase, the same
 * candidate proposals, the same sampled frame, the same stamina, and the same
 * random draw. The question answered is narrow:
 *
 *   "At this moment, with this roll of the dice, would a different strategy
 *    have been selected if <component> had been different?"
 *
 * It does NOT reconstruct an alternative history. The replaced component is
 * changed for this one selection only; the organism that arrived at this
 * moment — its memory, its beliefs, what the human had just played in reply
 * to it — is the recorded one. (An organism that had *always* lacked the
 * component would have arrived somewhere else: that is mode B, eval/twins.ts.)
 *
 * Everything needed is in the decision's own trace record: each option's
 * value, use count, exploration bonus, motor cost, recent-use penalty, frame
 * discount and availability, and the draw. The calculation below repeats
 * `Policy.select` on those numbers; `selfCheck` confirms that repeating it
 * with nothing replaced gives the recorded choice.
 */
import { POLICY, POLICY_PRIORS } from '../agents/adaptive/params';
import type { OptionTrace, StrategyName, TraceDecision } from '../agents/trace';
import type { SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';

export type Replacement =
  /** Each strategy's learned value → its prior for this context (what experience taught about strategies is removed). */
  | 'values-at-priors'
  /** Each use count → 0 (the exploration bonus is as large as on first meeting). */
  | 'uses-at-zero'
  /** Recent-use penalty → 0. */
  | 'habit-at-zero'
  /** The `answer` strategy is not a candidate (as if no convention had been learned for this motif). */
  | 'without-answer';

export const REPLACEMENTS: readonly Replacement[] = ['values-at-priors', 'uses-at-zero', 'habit-at-zero', 'without-answer'];

export const REPLACEMENT_TEXT: Record<Replacement, string> = {
  'values-at-priors': 'strategy values at their priors',
  'uses-at-zero': 'no record of which strategies had been tried',
  'habit-at-zero': 'no penalty for recently used strategies',
  'without-answer': 'no learned answer available',
};

export interface OptionShift {
  strategy: StrategyName;
  available: { recorded: boolean; counterfactual: boolean };
  value: { recorded: number; counterfactual: number };
  utility: { recorded: number; counterfactual: number };
  probability: { recorded: number; counterfactual: number };
}

export interface Selected {
  strategy: StrategyName;
  probability: number;
  /** The generator's own description of what it proposed; null if the trace does not record it. */
  detail: string | null;
  sites: number[] | null;
}

export type LocalCounterfactual =
  | { computable: false; reason: string }
  | {
      computable: true;
      scope: string;
      decisionId: number;
      context: string;
      replaced: Replacement[];
      /** The recorded draw, reused unchanged. */
      draw: number;
      recorded: Selected;
      counterfactual: Selected;
      changed: boolean;
      /** Total variation distance between the recorded and counterfactual choice distributions (0 = identical, 1 = disjoint). */
      shift: number;
      options: OptionShift[];
      /** Recomputing with nothing replaced gives the recorded choice (it should; if not, the trace is not this build's). */
      selfCheck: boolean;
      /** One sentence a person can read. */
      why: string;
      /** What this calculation cannot say. */
      limits: string[];
    };

/** `Policy.select`'s sampling, on trace numbers: softmax over the available options, indexed by `draw`. */
export function selectFrom(options: readonly OptionTrace[], draw: number): { chosen: StrategyName; probabilities: Map<StrategyName, number> } | null {
  const live = options.filter((o) => o.available);
  if (live.length === 0) return null;
  const maxU = Math.max(...live.map((o) => o.utility));
  const weights = live.map((o) => Math.exp((o.utility - maxU) / POLICY.temperature));
  const total = weights.reduce((a, b) => a + b, 0);
  const probabilities = new Map<StrategyName, number>();
  live.forEach((o, i) => probabilities.set(o.strategy, (weights[i] as number) / total));
  let index = live.length - 1;
  if (total > 0) {
    let acc = 0;
    for (let i = 0; i < live.length; i++) {
      acc += (weights[i] as number) / total;
      if (draw < acc) {
        index = i;
        break;
      }
    }
  } else index = 0;
  return { chosen: (live[index] as OptionTrace).strategy, probabilities };
}

/** The option's utility as `Policy.select` computes it, from its recorded components. */
const utilityOf = (o: OptionTrace): number => o.q + o.exploreBonus - o.motorCost - o.habit - o.frameDiscount;

export function replaceIn(decision: TraceDecision, replaced: readonly Replacement[]): OptionTrace[] {
  return decision.options.map((o) => {
    const next: OptionTrace = { ...o };
    const isRest = o.strategy === 'rest';
    if (replaced.includes('values-at-priors')) next.q = POLICY_PRIORS[decision.context][o.strategy];
    if (replaced.includes('uses-at-zero')) {
      next.uses = 0;
      next.exploreBonus = isRest ? 0 : POLICY.explore / Math.sqrt(1 + 0);
    }
    if (replaced.includes('habit-at-zero')) next.habit = 0;
    if (replaced.includes('without-answer') && o.strategy === 'answer') next.available = false;
    next.utility = utilityOf(next);
    return next;
  });
}

const selected = (options: readonly OptionTrace[], strategy: StrategyName, p: number): Selected => {
  const o = options.find((x) => x.strategy === strategy);
  return { strategy, probability: p, detail: o?.detail ?? null, sites: o?.sites ?? null };
};

const pct = (p: number): string => `${(p * 100).toFixed(0)}%`;

export function localCounterfactual(decision: TraceDecision, replaced: readonly Replacement[] = ['values-at-priors']): LocalCounterfactual {
  if (!Array.isArray(decision.options) || decision.options.length === 0 || typeof decision.draw !== 'number') {
    return { computable: false, reason: 'This decision record does not carry its options and draw, so the selection cannot be recomputed.' };
  }
  const base = selectFrom(decision.options.map((o) => ({ ...o, utility: utilityOf(o) })), decision.draw);
  const altered = replaceIn(decision, replaced);
  const result = selectFrom(altered, decision.draw);
  if (!base || !result) return { computable: false, reason: 'No strategy would have been available, so nothing would have been selected.' };
  const recordedP = (s: StrategyName): number => base.probabilities.get(s) ?? 0;
  const counterP = (s: StrategyName): number => result.probabilities.get(s) ?? 0;
  const options: OptionShift[] = decision.options.map((o, i) => {
    const alt = altered[i] as OptionTrace;
    return {
      strategy: o.strategy,
      available: { recorded: o.available, counterfactual: alt.available },
      value: { recorded: o.q, counterfactual: alt.q },
      utility: { recorded: utilityOf(o), counterfactual: alt.utility },
      probability: { recorded: recordedP(o.strategy), counterfactual: counterP(o.strategy) },
    };
  });
  const shift = options.reduce((sum, o) => sum + Math.abs(o.probability.recorded - o.probability.counterfactual), 0) / 2;
  const changed = result.chosen !== decision.chosen;
  const what = replaced.map((r) => REPLACEMENT_TEXT[r]).join(' and ');
  let why: string;
  if (changed) {
    const from = options.find((o) => o.strategy === decision.chosen) as OptionShift;
    const to = options.find((o) => o.strategy === result.chosen) as OptionShift;
    why =
      `With ${what}, the same draw (${decision.draw.toFixed(3)}) selects ${result.chosen} instead of ${decision.chosen}: ` +
      `${decision.chosen} goes from ${pct(from.probability.recorded)} to ${pct(from.probability.counterfactual)} of the probability, ` +
      `${result.chosen} from ${pct(to.probability.recorded)} to ${pct(to.probability.counterfactual)}.`;
  } else if (shift < 1e-12) {
    why = `With ${what}, nothing about this choice changes: the replaced numbers were already the same.`;
  } else {
    why = `With ${what}, the same draw (${decision.draw.toFixed(3)}) still selects ${decision.chosen}; the probabilities move by ${pct(shift)} in total, not enough to cross this draw.`;
  }
  const chosenAlt = selected(altered, result.chosen, counterP(result.chosen));
  const limits = [
    'Local: only this selection is recomputed. The organism\'s memory, beliefs and everything the participant had played up to this moment are the recorded ones.',
    'It says what would have been selected, not what the encounter would then have become.',
  ];
  if (changed && chosenAlt.sites === null) limits.push('The trace does not record what the other strategy had proposed, so its notes are unknown.');
  else if (changed) limits.push('The alternative\'s notes are its recorded proposal; when and how loudly it would have been played was only ever computed for the option actually chosen.');
  return {
    computable: true,
    scope: 'local decision counterfactual — same observation, same candidates, same frame, same draw',
    decisionId: decision.decisionId,
    context: decision.context,
    replaced: [...replaced],
    draw: decision.draw,
    recorded: selected(decision.options, decision.chosen, recordedP(decision.chosen)),
    counterfactual: chosenAlt,
    changed,
    shift,
    options,
    selfCheck: base.chosen === decision.chosen,
    why,
    limits,
  };
}

export interface SensitivityPoint {
  tick: Tick;
  decisionId: number;
  context: string;
  chosen: StrategyName;
  wouldChoose: StrategyName;
  changed: boolean;
  shift: number;
}

export interface Sensitivity {
  replaced: Replacement[];
  decisions: number;
  /** Decisions whose selection changes under the replacement, with the recorded draw. */
  changed: number;
  changedRate: number | null;
  /** Mean total-variation shift of the choice distribution per decision. */
  meanShift: number | null;
  /** The same, for each third of the session's decisions: does the influence grow? */
  thirds: { decisions: number; changedRate: number | null; meanShift: number | null }[];
  firstChangedAtSeconds: number | null;
  points: SensitivityPoint[];
  note: string;
}

/**
 * The local counterfactual applied to every decision of a session. This is a
 * randomness-free measure of how much a component shaped the recorded
 * choices: each decision is recomputed with its own recorded draw, so no
 * difference can come from the dice. It is still local — a count of
 * selections that would individually have gone otherwise, not a simulation
 * of what would then have followed.
 */
export function sensitivity(log: readonly SimEvent[], replaced: readonly Replacement[] = ['values-at-priors']): Sensitivity {
  const points: SensitivityPoint[] = [];
  for (const e of log) {
    if (e.type !== 'trace' || e.trace.kind !== 'decision') continue;
    const r = localCounterfactual(e.trace, replaced);
    if (!r.computable) continue;
    points.push({ tick: e.tick, decisionId: e.trace.decisionId, context: e.trace.context, chosen: e.trace.chosen, wouldChoose: r.counterfactual.strategy, changed: r.changed, shift: r.shift });
  }
  const summarise = (part: readonly SensitivityPoint[]): { decisions: number; changedRate: number | null; meanShift: number | null } => ({
    decisions: part.length,
    changedRate: part.length ? part.filter((p) => p.changed).length / part.length : null,
    meanShift: part.length ? part.reduce((s, p) => s + p.shift, 0) / part.length : null,
  });
  const n = points.length;
  const all = summarise(points);
  const first = points.find((p) => p.changed);
  return {
    replaced: [...replaced],
    decisions: n,
    changed: points.filter((p) => p.changed).length,
    changedRate: all.changedRate,
    meanShift: all.meanShift,
    thirds: [0, 1, 2].map((k) => summarise(points.slice(Math.floor((k * n) / 3), Math.floor(((k + 1) * n) / 3)))),
    firstChangedAtSeconds: first ? first.tick / TICK_HZ : null,
    points,
    note: 'Each decision recomputed with its own recorded draw: differences cannot come from randomness. Local to each decision; not a simulated alternative history.',
  };
}
