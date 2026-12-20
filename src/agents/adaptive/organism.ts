/**
 * The adaptive counterpart.
 *
 * A handful of interacting mechanisms, each small:
 *
 *   perception  → noisy, attention-limited, loudness-adapting percepts
 *   phrasing    → percepts grouped into phrases by silence
 *   memory      → phrases folded into a small store of motifs and conventions
 *   frames      → a belief over what kind of interaction this is
 *   expectation → after acting, a prediction of when/what the other will do
 *   policy      → values of response strategies, learned from how expectations fare
 *   motor       → preparation time, commitment, stamina
 *   initiative  → a hazard of acting unprompted that grows with silence
 *
 * Nothing here knows about apologies, feelings, the human, the screen or the
 * sound. Whatever relationship appears is a consequence of these parts.
 */
import type { Rng } from '../../core/rng';
import type { Tick } from '../../core/time';
import { TICK_HZ } from '../../core/time';
import type {
  ContextName,
  FrameName,
  PhraseNote,
  PlannedNote,
  StrategyName,
  TraceRecord,
} from '../trace';
import { STRATEGY_NAMES } from '../trace';
import { normaliseInterventions, type Interventions } from '../interventions';
import {
  MOTOR_LEAD_TICKS,
  SelfMonitor,
  type Counterpart,
  type MotorCommand,
  type Observation,
  type StepResult,
} from '../types';
import { FrameBeliefs } from './frames';
import { MotifMemory, type MotifOrigin } from './memory';
import {
  ACCOMPANY,
  FRAMES,
  INITIATIVE,
  MEMORY,
  MOTOR,
  PERCEPTION,
  PHRASING,
  POLICY,
  SIMILARITY,
  STATE_TRACE_EVERY_TICKS,
  TIMING,
} from './params';
import { Perception } from './perception';
import { Policy, replyReward, type Candidate } from './policy';
import { encodeShape, medianIoi, shapeSimilarity, type Shape } from './shape';
import { proposeAll, type Proposal, type RelNote } from './strategies';

interface OpenPhrase {
  id: number;
  notes: PhraseNote[];
  /** Onset tick of notes still sounding, by site. */
  held: Map<number, { index: number; since: Tick }>;
  /** Interaction frame sampled when the phrase began; governs whether to play along. */
  frame: FrameName;
  accompanied: number;
  accompanyHits: number;
  pendingAccompanyTick: Tick | null;
}

interface Plan {
  decisionId: number;
  notes: PlannedNote[];
  /** Index of the first note not yet committed to the substrate. */
  next: number;
  parents: number[];
  origin: MotifOrigin;
  isResponse: boolean;
}

/** A decision whose consequences are still being watched. */
interface Awaiting {
  decisionId: number;
  strategy: StrategyName;
  context: ContextName;
  actingFrame: FrameName;
  cueMotifId: number | null;
  ownMotifId: number | null;
  ownShape: Shape | null;
  ownEndTick: Tick;
  windowClose: Tick;
  predictedMotifId: number | null;
  overlapped: boolean;
  replyStart: Tick | null;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

export class AdaptiveOrganism implements Counterpart {
  readonly kind = 'adaptive' as const;

  /** Mechanisms held at their starting state (agents/interventions.ts). Empty for the ordinary organism. */
  readonly interventions: Readonly<Interventions>;
  private readonly perception: Perception;
  private readonly memory = new MotifMemory();
  private readonly frames: FrameBeliefs;
  private readonly policy: Policy;
  private readonly monitor = new SelfMonitor();
  private readonly perceptionRng: Rng;
  private readonly encodeRng: Rng;
  private readonly frameRng: Rng;
  private readonly policyRng: Rng;
  private readonly strategyRng: Rng;
  private readonly motorRng: Rng;
  private readonly initiativeRng: Rng;

  private stamina = 1;
  private latencyMean: number = TIMING.latencyMean;
  private latencySd: number = TIMING.latencySd;
  private beat: number = MOTOR.defaultBeat;
  private loudness = 0.45;
  private accompanyIndex = 0;
  private callValue: number = INITIATIVE.callValueInitial;

  private open: OpenPhrase | null = null;
  private plan: Plan | null = null;
  private awaiting: Awaiting | null = null;
  private lastOwn: RelNote[] | null = null;
  private speakingUntil: Tick = -1;
  private lastEventTick: Tick = 0;
  private nextPhraseId = 1;
  private nextDecisionId = 1;

  private traces: TraceRecord[] = [];
  private commands: MotorCommand[] = [];

  constructor(
    private readonly siteCount: number,
    rng: Rng,
    interventions?: Interventions,
  ) {
    const held = (this.interventions = Object.freeze(normaliseInterventions(interventions) ?? {}));
    this.frames = new FrameBeliefs(held.freezeFrames === true);
    this.policy = new Policy({ values: held.freezePolicyValues === true, uses: held.freezeUseCounts === true });
    // `redraw` re-seeds every stream but the one that makes the innate motifs
    // (forking reads the parent's state without advancing it, so with no
    // redraw these are exactly the streams they always were).
    const dice = held.redraw ? rng.fork(`redraw:${held.redraw}`) : rng;
    this.perception = new Perception(siteCount, (this.perceptionRng = dice.fork('perception')));
    this.encodeRng = dice.fork('encode');
    this.frameRng = dice.fork('frame');
    this.policyRng = dice.fork('policy');
    this.strategyRng = dice.fork('strategy');
    this.motorRng = dice.fork('motor');
    this.initiativeRng = dice.fork('initiative');
    this.seedInnateMotifs(rng.fork('innate'));
    this.memory.readOnly = held.freezeMotifs === true;
  }

  /** How many numbers each random stream has produced so far (diagnostic; see TraceDecision.rng). */
  private rngPositions(): Record<string, number> {
    return {
      perception: this.perceptionRng.draws,
      encode: this.encodeRng.draws,
      frame: this.frameRng.draws,
      policy: this.policyRng.draws,
      strategy: this.strategyRng.draws,
      motor: this.motorRng.draws,
      initiative: this.initiativeRng.draws,
    };
  }

  /** Two short figures the organism is born with: its own voice, before it has heard anything. */
  private seedInnateMotifs(rng: Rng): void {
    const mid = (this.siteCount - 1) / 2;
    for (let k = 0; k < 2; k++) {
      const length = rng.int(2, 3);
      const intervals: number[] = [];
      const rhythm: number[] = [];
      for (let i = 1; i < length; i++) {
        intervals.push(rng.pick([-3, -2, -1, 1, 2, 3]));
        rhythm.push(rng.pick([0.67, 1, 1, 1.33]));
      }
      const longs = new Array<boolean>(length).fill(false);
      longs[length - 1] = rng.chance(0.5);
      const anchor = Math.round(mid + rng.int(-4, 4));
      this.memory.seedInnate({ intervals, rhythm, longs, anchor }, 0);
    }
  }

  // ---------------------------------------------------------------- step ---

  step(observation: Observation): StepResult {
    const tick = observation.tick;
    this.traces = [];
    this.commands = [];
    this.perception.tick();

    for (const impulse of observation.impulses) {
      if (this.monitor.claims(tick, impulse)) {
        if (impulse.kind === 'onset') this.perception.noteOwnAction(impulse.site);
        continue;
      }
      if (impulse.kind === 'release') {
        this.onOtherRelease(impulse.site, tick);
        continue;
      }
      const percept = this.perception.perceive(impulse);
      this.traces.push(percept);
      if (percept.perceivedSite !== null) this.onOtherOnset(percept.perceivedSite, impulse.energy, tick);
    }

    this.closePhraseIfDue(tick);
    this.expireSilence(tick);
    this.runMotor(tick);
    this.considerInitiative(tick);
    this.housekeeping(tick);

    return { commands: this.commands, traces: this.traces };
  }

  // ----------------------------------------------------------- listening ---

  private onOtherOnset(site: number, energy: number, tick: Tick): void {
    this.lastEventTick = tick;
    if (!this.interventions.freezeTiming) this.loudness += TIMING.loudnessLearningRate * (energy - this.loudness);

    // Did the other come in on top of the phrase whose reply I am waiting for?
    // (Notes I add while playing along are not a phrase of mine to be cut across.)
    const a = this.awaiting;
    if (a && !a.overlapped && (this.plan !== null || tick <= a.ownEndTick + MOTOR.speakingGrace)) {
      a.overlapped = true;
      this.traces.push(this.frames.update('overlap'));
    }
    if (this.plan && this.plan.next < this.plan.notes.length) {
      // The other has started while I still have notes to play. Whether to give
      // way depends on which kind of interaction I currently take this to be.
      const { frame, draw } = this.frames.sample(this.frameRng);
      const yielded = frame !== 'together';
      this.traces.push({
        kind: 'yield',
        decisionId: this.plan.decisionId,
        droppedNotes: yielded ? this.plan.notes.length - this.plan.next : 0,
        actingFrame: frame,
        frameDraw: draw,
        yielded,
      });
      if (yielded) this.finishPlan(tick, 'yielded');
    }

    if (!this.open) {
      const { frame } = this.frames.sample(this.frameRng);
      this.open = {
        id: this.nextPhraseId++,
        notes: [],
        held: new Map(),
        frame,
        accompanied: 0,
        accompanyHits: 0,
        pendingAccompanyTick: null,
      };
      if (this.awaiting && this.awaiting.replyStart === null) this.awaiting.replyStart = tick;
    }
    const phrase = this.open;
    if (phrase.pendingAccompanyTick !== null) {
      const ioi = tick - (phrase.notes[phrase.notes.length - 1] as PhraseNote).tick;
      if (Math.abs(tick - phrase.pendingAccompanyTick) <= Math.max(6, ACCOMPANY.steadiness * ioi)) {
        phrase.accompanyHits++;
        if (phrase.accompanyHits === 2) this.traces.push(this.frames.update('joined-through'));
      }
      phrase.pendingAccompanyTick = null;
    }
    phrase.held.set(site, { index: phrase.notes.length, since: tick });
    phrase.notes.push({ tick, site, energy, long: false });
    if (phrase.frame === 'together') this.maybeAccompany(phrase, tick);
  }

  private onOtherRelease(site: number, tick: Tick): void {
    const held = this.open?.held.get(site);
    if (!this.open || !held) return;
    const note = this.open.notes[held.index];
    if (note && tick - held.since >= PERCEPTION.longNoteTicks) note.long = true;
    this.open.held.delete(site);
  }

  /** Under the `together` frame: predict the other's next onset and sound with it. */
  private maybeAccompany(phrase: OpenPhrase, tick: Tick): void {
    const n = phrase.notes.length;
    if (n < 2 || this.plan) return;
    const last = phrase.notes[n - 1] as PhraseNote;
    const ioi = last.tick - (phrase.notes[n - 2] as PhraseNote).tick;
    if (n >= 3) {
      const prevIoi = (phrase.notes[n - 2] as PhraseNote).tick - (phrase.notes[n - 3] as PhraseNote).tick;
      if (Math.abs(ioi - prevIoi) > ACCOMPANY.steadiness * prevIoi) return;
    }
    if (ioi < MOTOR_LEAD_TICKS + 2 || ioi > MOTOR.maxBeat * 1.5) return;
    const energy = clamp(last.energy * ACCOMPANY.energyFactor, MOTOR.minEnergy, MOTOR.maxEnergy);
    const cost = MOTOR.noteCostBase + MOTOR.noteCostPerEnergy * energy;
    if (this.stamina < cost) return;
    const offset = ACCOMPANY.offsets[this.accompanyIndex % ACCOMPANY.offsets.length] as number;
    let site = last.site + offset;
    if (site < 0 || site >= this.siteCount) site = last.site - offset;
    site = clamp(site, 0, this.siteCount - 1);
    const predictedTick = tick + ioi;
    this.emit({ atTick: predictedTick, site, energy, holdTicks: 0 });
    this.stamina -= cost;
    phrase.accompanied++;
    phrase.pendingAccompanyTick = predictedTick;
    this.speakingUntil = Math.max(this.speakingUntil, predictedTick + MOTOR.speakingGrace);
    this.traces.push({ kind: 'accompany', predictedTick, basedOnIoi: ioi, site, offset });
  }

  private closePhraseIfDue(tick: Tick): void {
    const phrase = this.open;
    if (!phrase) return;
    const last = phrase.notes[phrase.notes.length - 1] as PhraseNote;
    const silence = tick - last.tick;
    const median = medianIoi(phrase.notes);
    const gap =
      median === null
        ? PHRASING.singleNoteGap
        : clamp(Math.round(PHRASING.gapFactor * median), PHRASING.minGap, PHRASING.maxGap);
    if (phrase.notes.length >= PHRASING.maxNotes) return this.onOtherPhrase(phrase, 'capacity', gap, tick);
    const stillHeld = phrase.held.size > 0 && silence < PHRASING.maxHoldWait;
    if (silence >= gap && !stillHeld) {
      for (const h of phrase.held.values()) {
        const note = phrase.notes[h.index];
        if (note) note.long = true;
      }
      this.onOtherPhrase(phrase, 'gap', gap, tick);
    }
  }

  // ------------------------------------------------------- interpretation ---

  private onOtherPhrase(phrase: OpenPhrase, closedBy: 'gap' | 'capacity', gapTicks: number, tick: Tick): void {
    this.open = null;
    this.traces.push({
      kind: 'phrase',
      phraseId: phrase.id,
      who: 'other',
      notes: phrase.notes.map((n) => ({ ...n })),
      closedBy,
      gapTicks,
    });
    const shape = encodeShape(phrase.notes, () => this.encodeRng.normal() * PERCEPTION.timingWeber);

    // Everything that compares against memory is computed before memory changes.
    const before = this.memory.candidates(shape);
    const best = before[0];
    const bestMotif = best ? this.memory.get(best.motifId) : undefined;
    const context: ContextName =
      !best || best.similarity < SIMILARITY.matchThreshold
        ? 'novel'
        : (bestMotif?.habituation ?? 0) > MEMORY.saturatedAbove
          ? 'saturated'
          : 'familiar';
    const pending = this.awaiting && this.awaiting.replyStart !== null ? this.awaiting : null;
    if (pending && this.plan) this.finishPlan(tick, 'yielded');
    const predicted = pending ? this.memory.get(pending.predictedMotifId) : undefined;
    const simToPrediction = predicted ? shapeSimilarity(shape, predicted.shape) : null;
    const simToOwn = pending?.ownShape ? shapeSimilarity(shape, pending.ownShape) : null;

    const assimilation = this.memory.assimilate(shape, tick, 'other', 'other');
    this.traces.push({
      kind: 'interpret',
      phraseId: phrase.id,
      candidates: before,
      matchThreshold: SIMILARITY.matchThreshold,
      context,
      motifId: assimilation.motifId,
      created: assimilation.created,
      evictedMotifId: assimilation.evictedMotifId,
    });

    const median = medianIoi(phrase.notes);
    if (median !== null && !this.interventions.freezeTiming) {
      this.beat = clamp(this.beat + TIMING.beatLearningRate * (median - this.beat), MOTOR.minBeat, MOTOR.maxBeat);
    }
    if (phrase.accompanied > 0 && phrase.accompanyHits === 0) {
      // I joined in and the other stopped: evidence against `together`, and a
      // reason to try a different accompaniment next time.
      this.traces.push(this.frames.update('stopped-on-join'));
      this.accompanyIndex++;
    }
    if (pending) this.resolveReply(pending, phrase.id, assimilation.motifId, simToOwn, simToPrediction, tick);

    if (this.plan) return; // Still mid-phrase myself (did not yield): no new response.
    this.decide(tick, context, phrase, assimilation.motifId);
  }

  // ------------------------------------------------------------- learning ---

  private resolveReply(
    a: Awaiting,
    replyPhraseId: number,
    replyMotifId: number | null,
    simToOwn: number | null,
    simToPrediction: number | null,
    tick: Tick,
  ): void {
    const surprise = simToPrediction !== null ? 1 - simToPrediction : POLICY.neutralSurprise;
    let reward = replyReward(surprise);
    if (a.overlapped && a.actingFrame !== 'together') reward *= POLICY.overlapPenalty;
    const { before, after } = this.policy.learn(a.context, a.strategy, reward);
    if (a.context === 'silence' && !this.interventions.freezeCallValue) {
      this.callValue += INITIATIVE.callValueLearningRate * (reward - this.callValue);
    }

    const latency = (a.replyStart as Tick) - a.ownEndTick;
    let latencyZ: number | null = null;
    if (!a.overlapped && latency >= 0) {
      latencyZ = (latency - this.latencyMean) / Math.max(1, this.latencySd);
      if (!this.interventions.freezeTiming) {
        const err = latency - this.latencyMean;
        this.latencyMean += TIMING.learningRate * err;
        this.latencySd += TIMING.learningRate * (Math.abs(err) - this.latencySd);
        this.latencySd = Math.max(15, this.latencySd);
      }
      this.traces.push(this.frames.update('reply'));
    }
    const related = Math.max(simToOwn ?? 0, simToPrediction ?? 0) >= SIMILARITY.relatedThreshold;
    this.traces.push(this.frames.update(related ? 'related' : 'unrelated'));

    const conventionNotes: string[] = [];
    if (
      !this.interventions.noConventions &&
      a.ownMotifId !== null &&
      replyMotifId !== null &&
      this.memory.get(a.ownMotifId) &&
      this.memory.get(replyMotifId)
    ) {
      const c = this.memory.reinforceConvention('i-then-they', a.ownMotifId, replyMotifId, reward, tick);
      conventionNotes.push(`when I play #${c.cue} they play #${c.response} (strength ${c.strength.toFixed(2)})`);
    }
    this.learnAnswer(a, reward, tick, conventionNotes);

    this.traces.push({
      kind: 'outcome',
      decisionId: a.decisionId,
      strategy: a.strategy,
      context: a.context,
      replied: true,
      overlapped: a.overlapped,
      replyPhraseId,
      latencyTicks: latency,
      latencyZ,
      similarityToOwn: simToOwn,
      similarityToPrediction: simToPrediction,
      surprise,
      reward,
      qBefore: before,
      qAfter: after,
      conventionNotes,
    });
    this.awaiting = null;
  }

  private learnAnswer(a: Awaiting, reward: number, tick: Tick, notes: string[]): void {
    if (this.interventions.noConventions || a.cueMotifId === null || a.ownMotifId === null) return;
    if (!this.memory.get(a.cueMotifId) || !this.memory.get(a.ownMotifId)) return;
    const c = this.memory.reinforceConvention('they-then-i', a.cueMotifId, a.ownMotifId, reward, tick);
    notes.push(`answering #${c.cue} with #${c.response} is worth ${c.value.toFixed(2)}`);
  }

  private expireSilence(tick: Tick): void {
    const a = this.awaiting;
    if (!a || a.replyStart !== null || this.plan || this.open || tick <= a.windowClose) return;
    const { before, after } = this.policy.learn(a.context, a.strategy, 0);
    if (a.context === 'silence' && !this.interventions.freezeCallValue) {
      this.callValue += INITIATIVE.callValueLearningRate * (0 - this.callValue);
    }
    this.traces.push(this.frames.update('silence'));
    const conventionNotes: string[] = [];
    this.learnAnswer(a, 0, tick, conventionNotes);
    this.traces.push({
      kind: 'outcome',
      decisionId: a.decisionId,
      strategy: a.strategy,
      context: a.context,
      replied: false,
      overlapped: false,
      replyPhraseId: null,
      latencyTicks: null,
      latencyZ: null,
      similarityToOwn: null,
      similarityToPrediction: null,
      surprise: 1,
      reward: 0,
      qBefore: before,
      qAfter: after,
      conventionNotes,
    });
    this.awaiting = null;
  }

  // ------------------------------------------------------------- deciding ---

  private planCost(notes: readonly RelNote[], energy: number): number {
    return notes.length * (MOTOR.noteCostBase + MOTOR.noteCostPerEnergy * energy);
  }

  private decide(tick: Tick, context: ContextName, phrase: OpenPhrase | null, heardMotifId: number | null): void {
    const rng = this.rngPositions();
    const { frame: actingFrame, draw: frameDraw } = this.frames.sample(this.frameRng);
    const heard = phrase ? phrase.notes : null;
    const proposals = proposeAll({
      heard,
      heardMotifId,
      lastOwn: this.lastOwn,
      memory: this.memory,
      beat: Math.round(this.beat),
      siteCount: this.siteCount,
      rng: this.strategyRng,
    });

    let level = heard ? heard.reduce((s, n) => s + n.energy, 0) / heard.length : this.loudness;
    level *= heard ? 0.9 : 0.8;
    if (!heard && actingFrame === 'absent') level *= INITIATIVE.absentEnergyFactor;
    level = clamp(level, MOTOR.minEnergy, MOTOR.maxEnergy);

    const candidates: Candidate[] = STRATEGY_NAMES.map((strategy) => {
      const p: Proposal = proposals[strategy];
      if (!p.available) return { strategy, available: false, unavailableBecause: p.reason, motorCost: 0 };
      const motorCost = this.planCost(p.notes, level);
      if (motorCost > this.stamina) {
        return { strategy, available: false, unavailableBecause: 'not enough stamina', motorCost };
      }
      return { strategy, available: true, motorCost, detail: p.detail, sites: p.notes.map((n) => n.site) };
    });
    const discount = actingFrame === 'absent' ? FRAMES.absentDiscount : 0;
    const selection = this.policy.select(context, candidates, this.stamina, discount, this.policyRng);
    if (!selection) return;

    const chosen = proposals[selection.chosen];
    const decisionId = this.nextDecisionId++;
    const rel = chosen.available ? chosen.notes : [];
    const plan = rel.length > 0 ? this.schedule(tick, rel, level, context, heard) : [];
    this.traces.push({
      kind: 'decision',
      decisionId,
      trigger: heard ? 'phrase' : 'initiative',
      phraseId: phrase?.id ?? null,
      context,
      frameBelief: { ...this.frames.belief },
      actingFrame,
      frameDraw,
      options: selection.options,
      chosen: selection.chosen,
      draw: selection.draw,
      detail: chosen.available ? chosen.detail : '',
      plan: plan.map((n) => ({ ...n })),
      stamina: this.stamina,
      rng,
    });
    if (plan.length === 0 || !chosen.available) return;

    this.plan = { decisionId, notes: plan, next: 0, parents: chosen.parents, origin: chosen.origin, isResponse: !!heard };
    this.awaiting = {
      decisionId,
      strategy: selection.chosen,
      context,
      actingFrame,
      cueMotifId: heardMotifId,
      ownMotifId: null,
      ownShape: null,
      ownEndTick: Infinity,
      windowClose: Infinity,
      predictedMotifId: null,
      overlapped: false,
      replyStart: null,
    };
  }

  /** Place a plan in time: prepared, entering on the other's pulse, with execution noise. */
  private schedule(
    tick: Tick,
    rel: readonly RelNote[],
    level: number,
    context: ContextName,
    heard: readonly PhraseNote[] | null,
  ): PlannedNote[] {
    let prep = MOTOR.prepBase + MOTOR.prepPerNote * rel.length;
    if (context === 'familiar' || context === 'saturated') prep *= MOTOR.familiarPrepFactor;
    const earliest = tick + Math.max(Math.round(prep), MOTOR_LEAD_TICKS + 1);
    let start = earliest;
    if (heard && heard.length > 0) {
      const lastOnset = (heard[heard.length - 1] as PhraseNote).tick;
      const pulse = medianIoi(heard) ?? Math.round(this.beat);
      const beats = Math.max(MOTOR.minBeatsBeforeEntry, Math.ceil((earliest - lastOnset) / pulse));
      start = lastOnset + beats * pulse;
    }
    const notes: PlannedNote[] = [];
    let previous = -Infinity;
    rel.forEach((n, i) => {
      const jitter = i === 0 ? 0 : Math.round(this.motorRng.normal() * MOTOR.timingJitterTicks);
      const atTick = Math.max(start + n.offset + jitter, previous + 5);
      previous = atTick;
      const accent = i === 0 ? 1.08 : i === rel.length - 1 ? 0.92 : 1;
      const energy = clamp(
        level * accent + this.motorRng.normal() * MOTOR.energyJitter,
        MOTOR.minEnergy,
        MOTOR.maxEnergy,
      );
      const nextOffset = rel[i + 1]?.offset;
      const room = nextOffset !== undefined ? Math.round((nextOffset - n.offset) * 0.9) : MOTOR.longHoldMax;
      const holdTicks = n.long ? clamp(room, PERCEPTION.longNoteTicks + 5, MOTOR.longHoldMax) : 0;
      notes.push({ atTick, site: n.site, energy, holdTicks });
    });
    return notes;
  }

  // ---------------------------------------------------------------- motor ---

  private emit(command: MotorCommand): void {
    this.monitor.expect(command);
    this.commands.push(command);
    this.lastEventTick = Math.max(this.lastEventTick, command.atTick);
  }

  private runMotor(tick: Tick): void {
    const plan = this.plan;
    if (!plan) return;
    while (plan.next < plan.notes.length) {
      const note = plan.notes[plan.next] as PlannedNote;
      if (note.atTick - tick > MOTOR_LEAD_TICKS) break;
      note.atTick = Math.max(note.atTick, tick + MOTOR_LEAD_TICKS);
      this.stamina = Math.max(0, this.stamina - (MOTOR.noteCostBase + MOTOR.noteCostPerEnergy * note.energy));
      this.emit({ ...note });
      plan.next++;
    }
    const last = plan.notes[plan.notes.length - 1] as PlannedNote;
    if (plan.next === plan.notes.length && tick >= last.atTick) this.finishPlan(tick, 'completed');
  }

  /** The organism's own phrase is over (played out, or abandoned): remember it and form an expectation. */
  private finishPlan(tick: Tick, reason: 'completed' | 'yielded'): void {
    const plan = this.plan;
    if (!plan) return;
    this.plan = null;
    const executed = plan.notes.slice(0, plan.next);
    const a = this.awaiting && this.awaiting.decisionId === plan.decisionId ? this.awaiting : null;
    if (executed.length === 0) {
      if (a) this.awaiting = null; // Withdrawn before a sound was made: nothing to learn from.
      return;
    }
    const last = executed[executed.length - 1] as PlannedNote;
    const ownEnd = last.atTick + last.holdTicks;
    this.speakingUntil = Math.max(this.speakingUntil, ownEnd + MOTOR.speakingGrace);
    const notes: PhraseNote[] = executed.map((n) => ({
      tick: n.atTick,
      site: n.site,
      energy: n.energy,
      long: n.holdTicks > 0,
    }));
    const shape = encodeShape(notes);
    const assimilation = this.memory.assimilate(shape, tick, 'self', plan.origin, plan.parents);
    this.traces.push({
      kind: 'phrase',
      phraseId: this.nextPhraseId++,
      who: 'self',
      notes,
      closedBy: reason,
      gapTicks: 0,
    });
    const t0 = (executed[0] as PlannedNote).atTick;
    this.lastOwn = executed.map((n) => ({ offset: n.atTick - t0, site: n.site, long: n.holdTicks > 0 }));
    if (!a) return;

    a.ownMotifId = assimilation.motifId;
    a.ownShape = shape;
    a.ownEndTick = ownEnd;
    const window = clamp(this.latencyMean + TIMING.windowSd * this.latencySd, TIMING.minWindow, TIMING.maxWindow);
    a.windowClose = ownEnd + Math.round(window);
    const convention = assimilation.motifId !== null ? this.memory.predictReply(assimilation.motifId) : undefined;
    let predictionSource: 'convention' | 'repeat-last' | 'none' = 'none';
    if (convention) {
      a.predictedMotifId = convention.response;
      predictionSource = 'convention';
    } else if (a.cueMotifId !== null) {
      a.predictedMotifId = a.cueMotifId;
      predictionSource = 'repeat-last';
    }
    this.traces.push({
      kind: 'expect',
      decisionId: a.decisionId,
      opensAt: ownEnd,
      closesAt: a.windowClose,
      predictedMotifId: a.predictedMotifId,
      predictionSource,
      latencyMean: this.latencyMean,
      latencySd: this.latencySd,
    });
    if (plan.isResponse && reason === 'completed' && !a.overlapped) {
      this.traces.push(this.frames.update('left-room'));
    }
  }

  // ----------------------------------------------------------- initiative ---

  private considerInitiative(tick: Tick): void {
    if (tick % INITIATIVE.evaluateEveryTicks !== 0) return;
    if (this.open || this.plan || this.awaiting || tick <= this.speakingUntil) return;
    if (this.stamina < INITIATIVE.minStamina) return;
    const silenceSeconds = (tick - this.lastEventTick) / TICK_HZ;
    const boredom =
      1 / (1 + Math.exp(-(silenceSeconds - INITIATIVE.boredomOnsetSeconds) / INITIATIVE.boredomSlopeSeconds));
    const valueFactor = clamp(
      INITIATIVE.valueFloor + INITIATIVE.valueGain * this.callValue,
      INITIATIVE.valueFloor,
      1,
    );
    const absentFactor = this.frames.dominant() === 'absent' ? INITIATIVE.absentRateFactor : 1;
    const perSecond = INITIATIVE.basePerSecond * boredom * valueFactor * this.stamina * absentFactor;
    const p = 1 - Math.exp(-(perSecond * INITIATIVE.evaluateEveryTicks) / TICK_HZ);
    if (!this.initiativeRng.chance(p)) return;
    const before = this.traces.length;
    this.decide(tick, 'silence', null, null);
    const decision = this.traces.slice(before).find((t) => t.kind === 'decision');
    if (decision && decision.kind === 'decision') decision.hazard = { perSecond, silenceSeconds, valueFactor };
  }

  // --------------------------------------------------------- housekeeping ---

  private housekeeping(tick: Tick): void {
    this.stamina = Math.min(1, this.stamina + MOTOR.recoveryPerTick);
    if (tick % TICK_HZ === 0 && tick > 0) {
      this.memory.decay(TICK_HZ);
      this.policy.relax(TICK_HZ);
      const keep = Math.pow(0.5, TICK_HZ / INITIATIVE.callValueRelaxHalfLife);
      this.callValue = INITIATIVE.callValueInitial + (this.callValue - INITIATIVE.callValueInitial) * keep;
    }
    if (tick % STATE_TRACE_EVERY_TICKS === 0) {
      this.traces.push({
        kind: 'state',
        stamina: this.stamina,
        threshold: this.perception.threshold(),
        attention: this.perception.attention,
        loudness: this.loudness,
        beat: this.beat,
        frames: { ...this.frames.belief },
        openPhraseNotes: this.open?.notes.length ?? 0,
        planNotesLeft: this.plan ? this.plan.notes.length - this.plan.next : 0,
        awaitingReply: this.awaiting !== null,
      });
    }
  }

  snapshot(): AdaptiveSnapshot {
    return {
      kind: this.kind,
      stamina: this.stamina,
      threshold: this.perception.threshold(),
      attention: this.perception.attention,
      loudness: this.loudness,
      beat: this.beat,
      latencyMean: this.latencyMean,
      latencySd: this.latencySd,
      frames: { ...this.frames.belief },
      motifs: this.memory.motifs.map((m) => ({
        ...m,
        shape: { ...m.shape, intervals: [...m.shape.intervals], rhythm: [...m.shape.rhythm], longs: [...m.shape.longs] },
        parents: [...m.parents],
      })),
      conventions: this.memory.conventions.map((c) => ({ ...c })),
      q: JSON.parse(JSON.stringify(this.policy.q, (_k, v) => (typeof v === 'number' && Number.isNaN(v) ? null : v))),
      uses: JSON.parse(JSON.stringify(this.policy.uses)),
      habit: { ...this.policy.habit },
      awaiting: this.awaiting ? { ...this.awaiting, ownShape: undefined } : null,
      accompanyOffset: ACCOMPANY.offsets[this.accompanyIndex % ACCOMPANY.offsets.length] as number,
      callValue: this.callValue,
      interventions: { ...this.interventions },
      rng: this.rngPositions(),
    };
  }
}

export interface AdaptiveSnapshot {
  kind: 'adaptive';
  stamina: number;
  threshold: number;
  attention: number;
  loudness: number;
  beat: number;
  latencyMean: number;
  latencySd: number;
  frames: Record<FrameName, number>;
  motifs: import('./memory').Motif[];
  conventions: import('./memory').Convention[];
  q: Record<ContextName, Record<StrategyName, number | null>>;
  uses: Record<ContextName, Record<StrategyName, number>>;
  habit: Record<StrategyName, number>;
  awaiting: unknown;
  accompanyOffset: number;
  callValue: number;
  /** Mechanisms held at their starting state; `{}` for the ordinary organism. */
  interventions: Interventions;
  /** Position of each random stream (numbers drawn so far). */
  rng: Record<string, number>;
}
