/**
 * A comparison as a thing that can be kept, sent and re-made.
 *
 * `runComparison` is what the Ghost surface, the evaluator API, the command
 * line and the experiments all call: twins, pairwise comparisons against a
 * reference, and the local sensitivity of the reference's own decisions.
 *
 * `exportComparison` writes a *recipe*: which recording (by digest), which
 * counterpart configurations, which matching rule — and what this build
 * found when it followed the recipe, in three labelled parts:
 *
 *   observations   what each twin did (digests, counts): regenerated facts
 *   derived        comparisons, landmarks, attributions: computed from them
 *   caveats        what none of it can show
 *
 * The recording itself is not copied unless asked (`embed`): a recording plus
 * this recipe is enough to re-make every number (`verifyComparison`), and the
 * participant's inputs then exist in one file, not two.
 */
import { variantOf, type Interventions, type Variant } from '../agents/interventions';
import { buildIdentity, hashText, SIM_IDENTITY, type BuildIdentity, type SimIdentity } from '../core/identity';
import type { Mark } from '../core/marks';
import type { Recording } from '../core/recording';
import type { HumanInput } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';
import { sensitivity, type Sensitivity } from './counterfactual';
import { transcript } from './metrics';
import {
  compareRuns,
  GhostError,
  LANDMARK_TEXT,
  MATCH_TOLERANCE_TICKS,
  PASSAGE_GAP_TICKS,
  runTwins,
  type BehaviourSummary,
  type Comparison,
  type Landmark,
  type TwinRun,
  type TwinSet,
} from './twins';

export const COMPARISON_FORMAT = 'handshake-comparison';
export const COMPARISON_VERSION = 1;

export interface GhostResult {
  set: TwinSet;
  /** The twin the others are compared with (the first variant given). */
  reference: TwinRun;
  /** Reference against each other twin, in order. */
  pairs: Comparison[];
  /** Local counterfactual (strategy values at priors) over every decision of the reference. */
  sensitivity: Sensitivity;
}

/** Run the twins and compare each with the first. */
export function runComparison(source: Recording, variants: readonly Variant[]): GhostResult {
  if (variants.length < 2) throw new GhostError('too-few-variants', 'A comparison needs at least two counterpart variants.');
  const ids = new Set(variants.map((v) => v.id));
  if (ids.size !== variants.length) throw new GhostError('too-few-variants', 'The same variant was given twice.');
  const set = runTwins(source, variants);
  const reference = set.runs[0] as TwinRun;
  return { set, reference, pairs: set.runs.slice(1).map((run) => compareRuns(reference, run)), sensitivity: sensitivity(reference.log) };
}

/**
 * "Meaningful divergence", as reported everywhere: at least one note of
 * either twin has no partner on the same reed within the matching tolerance.
 * A difference of timing inside the tolerance, or of loudness, is a
 * divergence (`identical` is false) but not a meaningful one by this rule.
 */
export const isMeaningful = (c: Comparison): boolean => c.landmarks.some((l) => l.kind === 'audible');

/** FNV-1a over the inputs: identifies the participant's performance without replaying it. */
export function inputsDigest(inputs: readonly HumanInput[]): string {
  return hashText(inputs.map((i) => `${i.tick}${i.kind === 'down' ? 'd' : 'u'}${i.touch}:${i.reed}:${Math.round(i.energy * 1e6)}`).join(','));
}

const sec = (tick: Tick): number => Math.round((tick / TICK_HZ) * 100) / 100;
const round = (x: number | null, digits = 4): number | null => (x === null ? null : Math.round(x * 10 ** digits) / 10 ** digits);

export interface ExportedTwin {
  id: string;
  label: string;
  role: Variant['role'];
  interventions: Interventions;
  changes: string;
  retains: string;
  coupled: string;
}

export interface ExportedPair {
  a: string;
  b: string;
  identical: boolean;
  meaningfulDivergence: boolean;
  notes: { exact: number; near: number; onlyA: number; onlyB: number; agreement: number | null; exactAgreement: number | null };
  agreementBeforeFirstDifferentNote: number | null;
  agreementAfterFirstDifferentNote: number | null;
  landmarks: Landmark[];
  attribution: Comparison['attribution'];
  passages: { fromSeconds: number; toSeconds: number; onlyA: number; onlyB: number }[];
}

export interface ComparisonExport {
  format: typeof COMPARISON_FORMAT;
  version: number;
  guide: string[];
  provenance: Record<string, string>;
  exportedAt: string;
  exportedBy: { sim: SimIdentity; build: BuildIdentity; engine: string | null };
  source: {
    digest: string;
    inputsDigest: string;
    inputs: number;
    endTick: Tick;
    durationSeconds: number;
    seed: number;
    mapping: string;
    siteCount: number;
    recordedBy: { sim: SimIdentity | null; build: BuildIdentity | null; schema: number };
    label: string | null;
    /** Replaying the source with its own counterpart in the exporting build gives its recorded digest. */
    reproduced: boolean;
    replayedDigest: string;
    marks: Mark[];
    /** Present only when exported with `embed`. */
    recording?: Recording;
  };
  recipe: {
    reference: string;
    twins: ExportedTwin[];
    initialConditions: string;
    matching: { toleranceTicks: number; passageGapTicks: number; rule: string };
    definitions: Record<string, string>;
  };
  observations: {
    basis: string;
    twins: { id: string; digest: string; summary: BehaviourSummary }[];
  };
  derived: {
    pairs: ExportedPair[];
    localSensitivity: (Omit<Sensitivity, 'points'> & { of: string; changedDecisions: { atSeconds: number; decisionId: number; context: string; chose: string; wouldChoose: string }[] }) | null;
    marks: { id: string; atSeconds: number; note: string | null; around: Record<string, string> }[];
  };
  caveats: string[];
}

export interface ComparisonExportOptions {
  /** Copy the recording into the file, making it self-contained (and as large as the recording). */
  embed?: boolean;
  exportedAt?: string;
  engine?: string;
  markContextSeconds?: number;
}

const exportedTwin = (v: Variant): ExportedTwin => ({ id: v.id, label: v.label, role: v.role, interventions: v.interventions, changes: v.changes, retains: v.retains, coupled: v.coupled });

export const CAVEATS: readonly string[] = [
  'Open loop: every twin is given the participant\'s recorded inputs. The participant was answering the original organism. After a twin\'s first different note, the person it hears is not answering it; nothing here shows what that person would have done with a different counterpart.',
  'Randomness: the twins share a seed, but share dice only while their random streams are at the same positions. The `dice` landmark is where that stops. A difference before it follows from the intervention; after it, differences are a mixture of the intervention and chance that these files cannot separate. Compare any variant with the `redraw` control (same organism, different dice) before reading a size into it.',
  'Sensitive dependence: one different selection changes what the organism remembers and expects, so later behaviour differs for compounding reasons. "After divergence" figures describe how unlike the two performances became, not how much of that the held mechanism "caused".',
  'Matching is a rule (same reed, onsets within the tolerance), not a judgement of musical similarity. "Exact" is literal identity; "near" and agreement figures are approximate.',
  'Local sensitivity counts individual selections that would have gone otherwise with the same draw. It is not a simulation of what would then have followed.',
  'This is computational evidence about a simulation. It is not evidence about what the participant perceived, intended or felt.',
];

export function exportComparison(result: GhostResult, options: ComparisonExportOptions = {}): ComparisonExport {
  const { set, reference, pairs } = result;
  const source = set.source;
  const context = Math.round((options.markContextSeconds ?? 8) * TICK_HZ);
  const marks = source.annotations?.marks ?? [];
  const { points, ...sens } = result.sensitivity;
  return {
    format: COMPARISON_FORMAT,
    version: COMPARISON_VERSION,
    guide: [
      'Handshake comparison (Ghost Twin). Semantics: docs/ghost-twin.md in the source repository.',
      '`source` identifies a recording by its behavioural digest and a digest of its inputs. With that recording, `recipe` is enough to re-make everything below: `npm run ghost -- recording.json --verify this-file.json`.',
      '`recipe.twins` are the counterparts: the same seed, mapping and instrument as the source, with the listed mechanisms held. `interventions` is the exact configuration; `changes`, `retains` and `coupled` describe it.',
      '`observations` are what each twin did when the exporting build replayed the source\'s inputs against it. `derived` is computed from those logs. `caveats` apply to all of it.',
      'In `derived.pairs`, `a` is always the reference twin. Landmarks are the earliest occurrence of each kind of difference; `headline` states what the two traces show and nothing more.',
      'Times are seconds of simulation time; ticks are 1/' + TICK_HZ + ' s.',
    ],
    provenance: {
      source: 'authoritative (identity of a recording; the recording itself if embedded)',
      recipe: 'authoritative (what was asked)',
      observations: 'regenerated by exportedBy',
      derived: 'derived from the regenerated logs',
      caveats: 'limits of the method',
    },
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    exportedBy: { sim: { ...SIM_IDENTITY }, build: { ...buildIdentity() }, engine: options.engine ?? null },
    source: {
      digest: source.digest,
      inputsDigest: inputsDigest(source.inputs),
      inputs: source.inputs.length,
      endTick: source.endTick,
      durationSeconds: sec(source.endTick),
      seed: source.config.seed,
      mapping: source.config.mapping,
      siteCount: source.config.siteCount,
      recordedBy: { sim: source.sim ?? null, build: source.build ?? null, schema: source.version },
      label: source.meta.label ?? null,
      reproduced: set.sourceCheck.reproduced,
      replayedDigest: set.sourceCheck.replayed,
      marks: marks.map((m) => ({ ...m })),
      ...(options.embed ? { recording: source } : {}),
    },
    recipe: {
      reference: reference.variant.id,
      twins: set.runs.map((r) => exportedTwin(r.variant)),
      initialConditions: 'Each twin is a new simulation with the source\'s seed, frame mapping and site count, and an adaptive counterpart with the listed interventions. All are fed the source\'s inputs at their recorded ticks.',
      matching: {
        toleranceTicks: MATCH_TOLERANCE_TICKS,
        passageGapTicks: PASSAGE_GAP_TICKS,
        rule: 'exact: same reed and tick. near: same reed, onsets within toleranceTicks, each note paired at most once (earliest free partner). agreement = 2 × paired / (notes of a + notes of b).',
      },
      definitions: {
        identical: 'the two behavioural digests are equal and no recorded quantity compared here differs',
        meaningfulDivergence: 'at least one note of either twin has no partner on the same reed within the tolerance (the `audible` landmark exists)',
        ...Object.fromEntries(Object.entries(LANDMARK_TEXT).map(([k, v]) => [`landmark:${k}`, v])),
      },
    },
    observations: {
      basis: set.sourceCheck.reproduced
        ? 'The source replays to its recorded digest in the exporting build: the reference twin\'s notes are the recorded encounter (when the reference is the source\'s own counterpart).'
        : 'The source does NOT replay to its recorded digest in the exporting build. Every twin, the reference included, is this build\'s response to the recorded inputs, not the recorded encounter.',
      twins: set.runs.map((r) => ({ id: r.variant.id, digest: r.digest, summary: r.summary })),
    },
    derived: {
      pairs: pairs.map((c) => ({
        a: c.a,
        b: c.b,
        identical: c.identical,
        meaningfulDivergence: isMeaningful(c),
        notes: { exact: c.match.exact, near: c.match.near, onlyA: c.match.onlyA, onlyB: c.match.onlyB, agreement: round(c.match.agreement), exactAgreement: round(c.match.exactAgreement) },
        agreementBeforeFirstDifferentNote: round(c.phases.before),
        agreementAfterFirstDifferentNote: round(c.phases.after),
        landmarks: c.landmarks,
        attribution: c.attribution,
        passages: c.passages.map((p) => ({ fromSeconds: sec(p.fromTick), toSeconds: sec(p.toTick), onlyA: p.onlyA, onlyB: p.onlyB })),
      })),
      localSensitivity: {
        of: reference.variant.id,
        ...sens,
        changedRate: round(sens.changedRate),
        meanShift: round(sens.meanShift),
        thirds: sens.thirds.map((t) => ({ decisions: t.decisions, changedRate: round(t.changedRate), meanShift: round(t.meanShift) })),
        changedDecisions: points.filter((p) => p.changed).map((p) => ({ atSeconds: sec(p.tick), decisionId: p.decisionId, context: p.context, chose: p.chosen, wouldChoose: p.wouldChoose })),
      },
      marks: marks.map((m) => ({
        id: m.id,
        atSeconds: sec(m.tick),
        note: m.note ?? null,
        around: Object.fromEntries(set.runs.map((r) => [r.variant.id, transcript(r.log, Math.max(0, m.tick - context), m.tick + context, 40)])),
      })),
    },
    caveats: [...CAVEATS],
  };
}

const safe = (_key: string, value: unknown): unknown => (typeof value === 'number' && !Number.isFinite(value) ? String(value) : value);

export function stringifyComparison(c: ComparisonExport): string {
  const { recording, ...source } = c.source;
  if (!recording) return JSON.stringify(c, safe, 2) + '\n';
  // Keep the embedded recording on one line: it is bulk, and exactly what the application imports.
  const text = JSON.stringify({ ...c, source: { ...source, recording: '@@RECORDING@@' } }, safe, 2);
  return text.replace('"@@RECORDING@@"', JSON.stringify(recording, safe)) + '\n';
}

export interface VerificationCheck {
  name: string;
  ok: boolean;
  detail: string;
}

/**
 * Follow a comparison's recipe again and say whether this build finds what
 * the file says was found. `recording` may be omitted when the file embeds it.
 */
export function verifyComparison(file: unknown, recording?: Recording): { ok: boolean; checks: VerificationCheck[] } {
  const checks: VerificationCheck[] = [];
  const add = (name: string, ok: boolean, detail: string): boolean => {
    checks.push({ name, ok, detail });
    return ok;
  };
  const c = file as Partial<ComparisonExport> | null;
  if (!c || c.format !== COMPARISON_FORMAT || !c.source || !c.recipe || !c.observations || !c.derived) {
    add('is a comparison file', false, 'not a handshake-comparison export');
    return { ok: false, checks };
  }
  if (!add('schema is readable', c.version === COMPARISON_VERSION, `comparison schema ${String(c.version)}; this build reads ${COMPARISON_VERSION}`)) return { ok: false, checks };
  const source = recording ?? c.source.recording;
  if (!source) {
    add('recording supplied', false, `the file does not embed its recording; supply the one with digest ${c.source.digest}`);
    return { ok: false, checks };
  }
  add('recording is the one the recipe names (behavioural digest)', source.digest === c.source.digest, `${source.digest} / ${c.source.digest}`);
  add('recording has the same inputs', inputsDigest(source.inputs) === c.source.inputsDigest, `${inputsDigest(source.inputs)} / ${c.source.inputsDigest}`);
  let result: GhostResult;
  try {
    result = runComparison(source, c.recipe.twins.map((t) => ({ ...variantOf(t.interventions), id: t.id, label: t.label })));
  } catch (error) {
    add('twins can be run', false, (error as Error).message);
    return { ok: false, checks };
  }
  add('source reproduces as recorded', result.set.sourceCheck.reproduced === c.source.reproduced, `now ${result.set.sourceCheck.reproduced ? 'reproduced' : 'not reproduced'} (${result.set.sourceCheck.replayed}); file says ${c.source.reproduced ? 'reproduced' : 'not reproduced'} (${c.source.replayedDigest})`);
  for (const twin of c.observations.twins) {
    const run = result.set.runs.find((r) => r.variant.id === twin.id);
    add(`twin ${twin.id} behaves as recorded`, !!run && run.digest === twin.digest, `${run?.digest ?? 'missing'} / ${twin.digest}`);
  }
  for (const pair of c.derived.pairs) {
    const now = result.pairs.find((p) => p.b === pair.b);
    const then = pair.landmarks.map((l) => `${l.kind}@${l.tick}`).join(' ');
    const again = now ? now.landmarks.map((l) => `${l.kind}@${l.tick}`).join(' ') : 'missing';
    add(`landmarks ${pair.a} / ${pair.b}`, then === again, then === again ? then || 'none' : `now: ${again || 'none'} · file: ${then || 'none'}`);
    add(`note matching ${pair.a} / ${pair.b}`, !!now && now.match.exact === pair.notes.exact && now.match.near === pair.notes.near && now.match.onlyA === pair.notes.onlyA && now.match.onlyB === pair.notes.onlyB, now ? `exact ${now.match.exact}, near ${now.match.near}, only-a ${now.match.onlyA}, only-b ${now.match.onlyB}` : 'missing');
  }
  if (c.derived.localSensitivity) {
    add('local sensitivity', result.sensitivity.changed === c.derived.localSensitivity.changed && result.sensitivity.decisions === c.derived.localSensitivity.decisions, `${result.sensitivity.changed}/${result.sensitivity.decisions} now · ${c.derived.localSensitivity.changed}/${c.derived.localSensitivity.decisions} in the file`);
  }
  return { ok: checks.every((x) => x.ok), checks };
}
