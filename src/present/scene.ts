/**
 * The scene: a time-indexed projection of simulation events into the facts a
 * renderer may draw. It is the boundary between the simulation and every
 * visual treatment (docs/afterimage.md, ADR 0015).
 *
 * Four kinds of fact, kept apart here and never merged downstream:
 *
 *   happened     notes: impulses that reached the substrate (either party)
 *   committed    commitments: motor commands — issued, irrevocable, not yet due
 *   intended     intentions: a plan the organism holds and may still abandon,
 *                with the tick at which each note was committed or dropped
 *   considered   alternatives: what the other strategies proposed at a decision
 *                (sites only; the organism never timed them)
 *   anticipated  expectations: the window in which the organism expects a reply
 *
 * Everything is stored with the tick at which it became true, so a renderer
 * asked to draw tick t shows exactly what was knowable at t: a scene fed
 * events ahead of the presentation clock, or rebuilt after a seek, cannot
 * leak a later moment into an earlier picture. Nothing here is predicted from
 * a recording: an intention exists only from the tick of the decision trace
 * that declared it.
 *
 * POLICY. `theatrical` reads the organism's traces (intentions, alternatives,
 * expectations, recall). `experimental` reads impulses and commands only —
 * the events every counterpart produces alike — so a blind session cannot be
 * unmasked by what is on screen (ADR 0006 still holds there). The policy is
 * applied at ingestion: under `experimental` the trace-derived lists stay
 * empty, whatever a renderer might ask for.
 *
 * Pure: no DOM, no clock, no randomness. It never writes to the simulation.
 */
import type { StrategyName } from '../agents/trace';
import { MOTOR_LEAD_TICKS } from '../agents/types';
import type { SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';

export type VisualPolicy = 'theatrical' | 'experimental';
export type Performer = 'human' | 'organism';

/** How long the past stays in view, in ticks. */
export const HISTORY_TICKS = 60 * TICK_HZ;
/** Two notes of one performer closer than this belong to one visible phrase. */
export const PHRASE_LINK_TICKS = 170;
const MAX_NOTES = 720;
const MAX_INTENTIONS = 48;
const MAX_LIST = 96;

export interface SceneNote {
  serial: number;
  who: Performer;
  reed: number;
  onTick: Tick;
  /** Release tick; equal to `onTick` for a pluck; null while still held. */
  offTick: Tick | null;
  energy: number;
  /** Where along the reed it was struck (0 base … 1 tip). The human's is recovered from energy; the organism strikes at the base. */
  along: number;
  /** Serial of the previous note of the same visible phrase, or -1. */
  linkedTo: number;
  /** Theatrical: tick at which the organism recognised this note's phrase as a motif it already held; null if it did not. */
  recalledAt: Tick | null;
  /** Theatrical: the decision whose plan this note executes. */
  decisionId: number | null;
  /** Event ref (touch or command id), to pair a release with its onset. */
  ref: number;
}

export interface Commitment {
  id: number;
  commitTick: Tick;
  atTick: Tick;
  reed: number;
  energy: number;
  holdTicks: number;
  /** Theatrical: the plan this command belongs to, if any. */
  decisionId: number | null;
}

export type AbandonCause = 'yielded' | 'superseded' | 'lapsed';

export interface IntendedNote {
  atTick: Tick;
  reed: number;
  energy: number;
  holdTicks: number;
  /** Tick at which the motor command for it was issued; null if it never was. */
  commitTick: Tick | null;
  /** Tick at which it was dropped uncommitted; null if it was not. */
  abandonTick: Tick | null;
}

export interface Intention {
  decisionId: number;
  decidedTick: Tick;
  strategy: StrategyName;
  /** What the response was made from: the phrase just heard, memory, or neither. */
  derived: 'heard' | 'memory' | 'new';
  /** Serial of the last note of the phrase this answers, or -1. */
  cueNote: number;
  notes: IntendedNote[];
  /** Index of the first note not yet committed. */
  next: number;
  abandonedTick: Tick | null;
  cause: AbandonCause | null;
  /** Number of notes dropped, and the sum of their energies: the size of what was given up. */
  dropped: number;
  droppedEnergy: number;
}

export interface Alternative {
  decisionId: number;
  tick: Tick;
  strategy: StrategyName;
  reeds: number[];
  probability: number;
}

export interface Expectation {
  decisionId: number;
  /** Tick at which the organism formed it. */
  tick: Tick;
  opensAt: Tick;
  closesAt: Tick;
  /** Tick at which it was resolved (a reply, or the window closing); null while open. */
  endTick: Tick | null;
  replied: boolean;
}

const DERIVED: Record<StrategyName, Intention['derived']> = {
  mirror: 'heard',
  shift: 'heard',
  answer: 'memory',
  vary: 'heard',
  extend: 'heard',
  truncate: 'heard',
  offer: 'new',
  reprise: 'memory',
  rest: 'new',
};

export class Scene {
  notes: SceneNote[] = [];
  commitments: Commitment[] = [];
  intentions: Intention[] = [];
  alternatives: Alternative[] = [];
  expectations: Expectation[] = [];
  /** Substrate site → reed on screen. Set by the app when the mapping changes. */
  toReed: (site: number) => number = (site) => site;
  /** Bumped on reset, so a renderer can drop accumulated pixels (feedback) that belong to another history. */
  generation = 0;
  /** Latest tick seen. */
  horizon: Tick = 0;

  private serial = 0;
  private lastNote: Record<Performer, number> = { human: -1, organism: -1 };
  private open: Intention | null = null;
  /** Theatrical: phrase id → serial of its last note, so a decision can point at what it answers. */
  private phraseEnds = new Map<number, number>();

  constructor(public policy: VisualPolicy = 'theatrical') {}

  /** Forget everything (new session, seek, change of policy). */
  reset(policy: VisualPolicy = this.policy): void {
    this.policy = policy;
    this.notes = [];
    this.commitments = [];
    this.intentions = [];
    this.alternatives = [];
    this.expectations = [];
    this.lastNote = { human: -1, organism: -1 };
    this.open = null;
    this.phraseEnds.clear();
    this.horizon = 0;
    this.generation++;
  }

  /** Rebuild from a log as it stood at `tick` (a seek): only what the last minute left behind matters. */
  rebuild(log: readonly SimEvent[], tick: Tick, policy: VisualPolicy = this.policy): void {
    this.reset(policy);
    const from = tick - HISTORY_TICKS - 10 * TICK_HZ;
    let lo = 0;
    let hi = log.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((log[mid] as SimEvent).tick < from) lo = mid + 1;
      else hi = mid;
    }
    this.ingest(lo === 0 ? log : log.slice(lo));
    this.settle(tick);
  }

  ingest(events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.tick > this.horizon) this.horizon = e.tick;
      if (e.type === 'impulse') this.onImpulse(e);
      else if (e.type === 'command') this.onCommand(e);
      else if (this.policy === 'theatrical') this.onTrace(e);
    }
  }

  /**
   * Time has reached `tick` (exclusive: ticks before it are fully simulated).
   * Intended notes whose motor lead has passed without a command were dropped
   * by the organism without a trace of their own; notice it here.
   */
  settle(tick: Tick): void {
    if (tick > this.horizon) this.horizon = tick;
    const plan = this.open;
    if (plan && plan.next < plan.notes.length) {
      const due = (plan.notes[plan.next] as IntendedNote).atTick - MOTOR_LEAD_TICKS;
      if (tick - 1 > due + 1) this.abandon(plan, due + 1, 'lapsed');
    }
    if (this.notes.length > MAX_NOTES) this.notes.splice(0, this.notes.length - MAX_NOTES);
    const old = tick - HISTORY_TICKS;
    if (this.notes.length > 0 && (this.notes[0] as SceneNote).onTick < old - 20 * TICK_HZ) this.notes = this.notes.filter((n) => n.onTick >= old);
    if (this.commitments.length > MAX_LIST) this.commitments.splice(0, this.commitments.length - MAX_LIST);
    if (this.intentions.length > MAX_INTENTIONS) this.intentions.splice(0, this.intentions.length - MAX_INTENTIONS);
    if (this.alternatives.length > MAX_LIST) this.alternatives.splice(0, this.alternatives.length - MAX_LIST);
    if (this.expectations.length > MAX_LIST) this.expectations.splice(0, this.expectations.length - MAX_LIST);
  }

  // ------------------------------------------------------------- events ---

  private onImpulse(e: Extract<SimEvent, { type: 'impulse' }>): void {
    if (e.kind === 'release') {
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const n = this.notes[i] as SceneNote;
        if (n.who === e.source && n.ref === e.ref && n.offTick === null) {
          n.offTick = e.tick;
          break;
        }
      }
      return;
    }
    const who = e.source;
    let held = who === 'human';
    let decisionId: number | null = null;
    if (who === 'organism') {
      const c = this.commitments.find((x) => x.id === e.ref);
      held = c ? c.holdTicks > 0 : false;
      decisionId = c ? c.decisionId : null;
    }
    const prev = this.notes.find((n) => n.serial === this.lastNote[who]);
    const serial = this.serial++;
    this.notes.push({
      serial,
      who,
      reed: e.reed,
      onTick: e.tick,
      offTick: held ? null : e.tick,
      energy: e.energy,
      along: who === 'human' ? Math.min(1, Math.max(0, 1 - (e.energy - 0.22) / 0.7)) : 0.06,
      linkedTo: prev && e.tick - prev.onTick <= PHRASE_LINK_TICKS ? prev.serial : -1,
      recalledAt: null,
      decisionId,
      ref: e.ref,
    });
    this.lastNote[who] = serial;
  }

  private onCommand(e: Extract<SimEvent, { type: 'command' }>): void {
    let decisionId: number | null = null;
    const plan = this.open;
    if (plan && plan.next < plan.notes.length) {
      // While a plan is open the organism issues no other commands, and it issues the plan's in order.
      const note = plan.notes[plan.next] as IntendedNote;
      if (note.reed === e.reed) {
        note.commitTick = e.tick;
        note.atTick = e.atTick;
        plan.next++;
        decisionId = plan.decisionId;
        if (plan.next === plan.notes.length) this.open = null;
      }
    }
    this.commitments.push({ id: e.id, commitTick: e.tick, atTick: e.atTick, reed: e.reed, energy: e.energy, holdTicks: e.holdTicks, decisionId });
  }

  private onTrace(e: Extract<SimEvent, { type: 'trace' }>): void {
    const t = e.trace;
    switch (t.kind) {
      case 'phrase': {
        if (t.who === 'self') {
          if (t.closedBy === 'yielded' && this.open) this.abandon(this.open, e.tick, 'yielded');
          break;
        }
        // The organism's percept may have blurred the site; the tick is exact.
        let last = -1;
        for (const pn of t.notes) {
          const n = this.findNote('human', pn.tick);
          if (n) last = n.serial;
        }
        if (last >= 0) this.phraseEnds.set(t.phraseId, last);
        if (this.phraseEnds.size > 64) this.phraseEnds.delete(this.phraseEnds.keys().next().value as number);
        this.pendingPhrase = { id: t.phraseId, ticks: t.notes.map((n) => n.tick) };
        break;
      }
      case 'interpret': {
        const p = this.pendingPhrase;
        if (p && p.id === t.phraseId && !t.created && t.context !== 'novel') {
          for (const tick of p.ticks) {
            const n = this.findNote('human', tick);
            if (n) n.recalledAt = e.tick;
          }
        }
        break;
      }
      case 'decision': {
        if (this.open) this.abandon(this.open, e.tick, 'superseded');
        for (const o of t.options) {
          if (!o.available || o.strategy === t.chosen || !o.sites || o.sites.length === 0) continue;
          this.alternatives.push({ decisionId: t.decisionId, tick: e.tick, strategy: o.strategy, reeds: o.sites.map((s) => this.toReed(s)), probability: o.probability });
        }
        if (t.plan.length === 0) break;
        const intention: Intention = {
          decisionId: t.decisionId,
          decidedTick: e.tick,
          strategy: t.chosen,
          derived: DERIVED[t.chosen],
          cueNote: t.phraseId !== null ? (this.phraseEnds.get(t.phraseId) ?? -1) : -1,
          notes: t.plan.map((n) => ({ atTick: n.atTick, reed: this.toReed(n.site), energy: n.energy, holdTicks: n.holdTicks, commitTick: null, abandonTick: null })),
          next: 0,
          abandonedTick: null,
          cause: null,
          dropped: 0,
          droppedEnergy: 0,
        };
        this.intentions.push(intention);
        this.open = intention;
        break;
      }
      case 'yield': {
        if (t.yielded && this.open && this.open.decisionId === t.decisionId) this.abandon(this.open, e.tick, 'yielded');
        break;
      }
      case 'expect':
        this.expectations.push({ decisionId: t.decisionId, tick: e.tick, opensAt: t.opensAt, closesAt: t.closesAt, endTick: null, replied: false });
        break;
      case 'outcome': {
        const x = this.expectations.find((v) => v.decisionId === t.decisionId && v.endTick === null);
        if (x) {
          x.endTick = e.tick;
          x.replied = t.replied;
        }
        break;
      }
      default:
        break;
    }
  }

  private pendingPhrase: { id: number; ticks: number[] } | null = null;

  private findNote(who: Performer, tick: Tick): SceneNote | undefined {
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const n = this.notes[i] as SceneNote;
      if (n.onTick < tick) return undefined;
      if (n.who === who && n.onTick === tick) return n;
    }
    return undefined;
  }

  private abandon(plan: Intention, tick: Tick, cause: AbandonCause): void {
    if (this.open === plan) this.open = null;
    if (plan.abandonedTick !== null) return;
    for (let i = plan.next; i < plan.notes.length; i++) {
      const n = plan.notes[i] as IntendedNote;
      n.abandonTick = tick;
      plan.dropped++;
      plan.droppedEnergy += n.energy;
    }
    if (plan.dropped > 0) {
      plan.abandonedTick = tick;
      plan.cause = cause;
    }
  }

  // ------------------------------------------------------------ queries ---

  /**
   * What the scene holds at tick `t`, as plain data for diagnostics
   * (Observatory, `handshake.visual()`). Counts only; the lists themselves
   * are the public fields above.
   */
  census(t: Tick): SceneCensus {
    let sounding = 0;
    let past = 0;
    for (const n of this.notes) {
      if (n.onTick > t) continue;
      if (n.offTick === null || n.offTick > t || t - n.onTick < 60) sounding++;
      else past++;
    }
    let committed = 0;
    for (const c of this.commitments) if (c.commitTick <= t && c.atTick > t) committed++;
    let intended = 0;
    let abandoned = 0;
    let abandonedEnergy = 0;
    const plans: SceneCensus['plans'] = [];
    for (const p of this.intentions) {
      if (p.decidedTick > t) continue;
      let live = 0;
      let dropped = 0;
      for (const n of p.notes) {
        if (n.abandonTick !== null && n.abandonTick <= t) {
          if (t - n.abandonTick < ABANDON_VISIBLE_TICKS) {
            dropped++;
            abandonedEnergy += n.energy;
          }
        } else if (n.atTick > t && (n.commitTick === null || n.commitTick > t)) live++;
      }
      intended += live;
      abandoned += dropped;
      if (live > 0 || dropped > 0) plans.push({ decisionId: p.decisionId, strategy: p.strategy, decidedAtSeconds: p.decidedTick / TICK_HZ, intended: live, abandoned: dropped, cause: dropped > 0 ? p.cause : null });
    }
    let considered = 0;
    for (const a of this.alternatives) if (a.tick <= t && t - a.tick < ALTERNATIVE_VISIBLE_TICKS) considered++;
    let anticipating = 0;
    for (const x of this.expectations) if (x.tick <= t && (x.endTick === null || x.endTick > t) && x.closesAt > t) anticipating++;
    return { policy: this.policy, sounding, past, committed, intended, abandoned, abandonedEnergy, considered, anticipating, plans };
  }
}

/** How long dropped material stays visible after it is abandoned. */
export const ABANDON_VISIBLE_TICKS = 9 * TICK_HZ;
/** How long the unchosen proposals of a decision stay visible. */
export const ALTERNATIVE_VISIBLE_TICKS = 110;

export interface SceneCensus {
  policy: VisualPolicy;
  /** Notes sounding or just struck. */
  sounding: number;
  /** Marks of finished notes still in view. */
  past: number;
  /** Motor commands issued and not yet due. */
  committed: number;
  /** Planned notes not yet committed (theatrical only). */
  intended: number;
  /** Dropped notes still visibly dispersing, and the sum of their energies (theatrical only). */
  abandoned: number;
  abandonedEnergy: number;
  /** Unchosen proposals still visible (theatrical only). */
  considered: number;
  /** Open reply windows (theatrical only). */
  anticipating: number;
  plans: { decisionId: number; strategy: string; decidedAtSeconds: number; intended: number; abandoned: number; cause: AbandonCause | null }[];
}
