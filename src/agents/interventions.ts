/**
 * Interventions: explicit switches that hold one adaptive mechanism of the
 * organism at its starting state, so that a counterpart with the mechanism
 * and one without can be given the same input and compared (Ghost Twin,
 * ADR 0013; semantics in docs/ghost-twin.md).
 *
 * RULES
 *  - Each switch is one small guard at the place the mechanism writes its
 *    state. Nothing else about the organism is duplicated or re-tuned.
 *  - With no switch set, the organism executes exactly the code it executed
 *    before switches existed (the behaviour fingerprint is the proof).
 *  - A switch never removes a random draw from a stream by itself: the
 *    guarded writes draw nothing. What *does* shift later draws is the
 *    behaviour that follows from the changed state (see `rng` in a decision
 *    trace, and docs/ghost-twin.md § Randomness).
 *  - Labels say what is held, not "no learning": every variant below keeps
 *    several adaptive mechanisms, listed in `retains`.
 */

export interface Interventions {
  /** `Policy.learn` leaves every strategy value where it is: values stay at `POLICY_PRIORS`. */
  freezePolicyValues?: true;
  /** Per-context use counts are not incremented: the exploration bonus stays at its initial size. */
  freezeUseCounts?: true;
  /** The running worth of calling out (`callValue`) is not updated by answered or unanswered calls. */
  freezeCallValue?: true;
  /** `reinforceConvention` is never called: no cue→response association is ever stored. */
  noConventions?: true;
  /** The motif store is read-only: phrases are compared with it but never stored, reinforced or habituated. */
  freezeMotifs?: true;
  /** `FrameBeliefs.update` changes nothing: the belief over interaction frames stays at its prior. */
  freezeFrames?: true;
  /** Reply-latency expectation, pulse (`beat`) and loudness model keep their initial values. */
  freezeTiming?: true;
  /**
   * Not an ablation. Every stochastic stream except the one that makes the
   * innate motifs is re-seeded with this salt: the same organism, the same
   * mechanisms, different dice. The control against which the size of any
   * other variant's divergence should be read.
   */
  redraw?: number;
}

export const INTERVENTION_FLAGS = [
  'freezePolicyValues',
  'freezeUseCounts',
  'freezeCallValue',
  'noConventions',
  'freezeMotifs',
  'freezeFrames',
  'freezeTiming',
] as const;
export type InterventionFlag = (typeof INTERVENTION_FLAGS)[number];

/** What each switch does, in the words shown to people and written into exports. */
export const FLAG_SEMANTICS: Record<InterventionFlag | 'redraw', string> = {
  freezePolicyValues:
    'Strategy values are never updated from outcomes: every (context, strategy) value stays at its prior for the whole encounter.',
  freezeUseCounts: 'Use counts are never incremented: the exploration bonus of every strategy stays at its initial size.',
  freezeCallValue: 'The learned worth of calling out stays at its initial value: unanswered calls do not make it call less.',
  noConventions:
    'No cue→response convention is ever stored: no learned prediction of the reply, and the `answer` strategy never becomes available.',
  freezeMotifs:
    'The motif store stays as it was at the start (the two innate motifs): nothing heard or played is stored, reinforced or habituated.',
  freezeFrames: 'The belief over interaction frames (alternate / together / absent) stays at its prior; evidence is recorded but not applied.',
  freezeTiming: 'Expected reply latency, pulse and loudness model keep their initial values.',
  redraw: 'Same mechanisms and same innate motifs; every other random stream is re-seeded. A control, not an ablation.',
};

/** The canonical form: only switches that are on, in declaration order. `undefined` when none is. */
export function normaliseInterventions(value: Interventions | undefined | null): Interventions | undefined {
  if (!value) return undefined;
  const out: Interventions = {};
  let any = false;
  for (const flag of INTERVENTION_FLAGS) {
    if (value[flag] === true) {
      out[flag] = true;
      any = true;
    }
  }
  if (typeof value.redraw === 'number' && Number.isInteger(value.redraw) && value.redraw > 0) {
    out.redraw = value.redraw;
    any = true;
  }
  return any ? out : undefined;
}

export const hasInterventions = (value: Interventions | undefined | null): boolean => normaliseInterventions(value) !== undefined;

export interface Variant {
  /** Stable id, used in recipes, URLs and the evaluator API. */
  id: string;
  /** Short name for a chip or a column heading. */
  label: string;
  interventions: Interventions;
  /** One sentence: what is different about this counterpart. */
  changes: string;
  /** Adaptive mechanisms that remain active (so the label cannot be read as "no learning"). */
  retains: string;
  /** Consequences that follow from the switch without being switched themselves. */
  coupled: string;
  /** 'ablation' holds a mechanism; 'control' changes only the dice; 'reference' changes nothing. */
  role: 'reference' | 'ablation' | 'control';
}

const ALWAYS = 'perception (threshold adaptation, attention), phrasing, stamina, recent-use penalty, accompaniment offset';

/**
 * The variants offered for comparison. An arbitrary combination of switches
 * is also legal (`variantOf`); these are the ones with a name.
 */
export const VARIANTS: readonly Variant[] = [
  {
    id: 'original',
    label: 'Original',
    interventions: {},
    changes: 'Nothing. The adaptive organism exactly as it runs in a session.',
    retains: 'everything',
    coupled: 'none',
    role: 'reference',
  },
  {
    id: 'frozen-policy',
    label: 'Frozen policy values',
    interventions: { freezePolicyValues: true },
    changes: FLAG_SEMANTICS.freezePolicyValues,
    retains: `use counts and the exploration bonus that shrinks with them, call value, motif memory and habituation, conventions, frame beliefs, timing; ${ALWAYS}`,
    coupled:
      'Rewards are still computed and traced (outcome records show value before = after). Conventions still record each reward. Choices still change over the encounter through use counts, habituation (which changes the context a phrase is heard in) and frames.',
    role: 'ablation',
  },
  {
    id: 'no-conventions',
    label: 'No convention learning',
    interventions: { noConventions: true },
    changes: FLAG_SEMANTICS.noConventions,
    retains: `strategy values, use counts, call value, motif memory and habituation, frame beliefs, timing; ${ALWAYS}`,
    coupled:
      'Without learned predictions the organism always expects the other to repeat what they last played, which changes the surprise, and so the reward, that strategy values learn from. The `answer` strategy is never a candidate, which changes every choice probability in familiar and saturated contexts where it would have been.',
    role: 'ablation',
  },
  {
    id: 'innate-repertoire',
    label: 'Innate repertoire only',
    interventions: { freezeMotifs: true },
    changes: FLAG_SEMANTICS.freezeMotifs,
    retains: `strategy values, use counts, call value, frame beliefs, timing; ${ALWAYS}`,
    coupled:
      'A phrase is "familiar" only if it resembles an innate motif, and never "saturated" (no habituation). Conventions can form only between the two innate motifs. `offer` can only recall or recombine innate motifs. Predictions of the reply are usually unavailable, so most rewards use the neutral surprise.',
    role: 'ablation',
  },
  {
    id: 'fixed-frames',
    label: 'Fixed frame belief',
    interventions: { freezeFrames: true },
    changes: FLAG_SEMANTICS.freezeFrames,
    retains: `strategy values, use counts, call value, motif memory, conventions, timing; ${ALWAYS}`,
    coupled:
      'Frames are still sampled at every decision, from the prior (alternate 0.50, together 0.12, absent 0.38): yielding, playing along, the absent discount and the initiative rate no longer follow the history of the exchange.',
    role: 'ablation',
  },
  {
    id: 'stranger',
    label: 'Perpetual stranger',
    interventions: {
      freezePolicyValues: true,
      freezeUseCounts: true,
      freezeCallValue: true,
      noConventions: true,
      freezeMotifs: true,
      freezeFrames: true,
      freezeTiming: true,
    },
    changes:
      'Every state the organism carries from one exchange to the next is held at its starting value: strategy values, use counts, call value, conventions, motif store, frame belief, timing expectations.',
    retains: `only what lives within an exchange or a few seconds: ${ALWAYS}`,
    coupled:
      'All the consequences listed for the single switches, together. It still hears, phrases, tires and avoids immediate repetition, so it is not a fixed function of the last phrase.',
    role: 'ablation',
  },
  {
    id: 'redraw',
    label: 'Same organism, new dice',
    interventions: { redraw: 1 },
    changes: FLAG_SEMANTICS.redraw,
    retains: 'everything',
    coupled:
      'Shows how far two runs of the unmodified organism drift apart on the same input by chance alone. A variant that differs from Original no more than this one does has shown no effect of its switch.',
    role: 'control',
  },
];

export const variantById = (id: string): Variant | undefined => VARIANTS.find((v) => v.id === id);

const sameInterventions = (a: Interventions | undefined, b: Interventions | undefined): boolean =>
  JSON.stringify(normaliseInterventions(a) ?? {}) === JSON.stringify(normaliseInterventions(b) ?? {});

/** The named variant with exactly these switches, or an ad-hoc description of the combination. */
export function variantOf(interventions: Interventions | undefined): Variant {
  const named = VARIANTS.find((v) => sameInterventions(v.interventions, interventions));
  if (named) return named;
  const norm = normaliseInterventions(interventions) ?? {};
  const flags = INTERVENTION_FLAGS.filter((f) => norm[f]);
  const parts: string[] = flags.map((f) => FLAG_SEMANTICS[f]);
  if (norm.redraw) parts.push(FLAG_SEMANTICS.redraw);
  return {
    id: `custom:${[...flags, ...(norm.redraw ? [`redraw${norm.redraw}`] : [])].join('+')}`,
    label: `Custom (${flags.length + (norm.redraw ? 1 : 0)} switches)`,
    interventions: norm,
    changes: parts.join(' '),
    retains: 'every mechanism not named',
    coupled: 'see the named variants for the consequences of each switch',
    role: flags.length ? 'ablation' : 'control',
  };
}
