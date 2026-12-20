/**
 * Writes demos/afterimage.json: a short encounter that shows what the
 * Afterimage treatment is for — preparation, performance, an interrupted
 * future, playing together, and a return to stillness.
 *
 * WHAT IS AUTHORED AND WHAT IS NOT
 *
 *  - Authored: the participant. `SCORE` below is a fixed list of phrases and
 *    the rule for when each begins (after the counterpart has answered and
 *    fallen quiet; or, once, as soon as the counterpart has sounded the first
 *    note of its answer — the interruption).
 *  - Not authored: everything the organism does. The file stores only the
 *    participant's inputs and the seed (docs/recordings.md); replaying it
 *    regenerates every decision, plan, yield and note from the ordinary
 *    simulation. Nothing in the simulation knows this is a demonstration.
 *
 * HOW THE SEED WAS CHOSEN (part of the record)
 *
 *  The same score was run against seeds 1…400. A seed qualifies if, at the
 *  interruption, the organism had planned at least four notes, had sounded at
 *  least one, and gave up at least three (so there is an abandoned future to
 *  see), and if it answered every earlier phrase. The lowest qualifying seed
 *  is used; `npm run demo -- --survey` prints how many qualify, which is the
 *  honest measure of how typical the moment is.
 *
 * The marks are placed by this script at ticks read from the regenerated
 * log, and their notes say what the log says happened there.
 */
import { writeFileSync } from 'node:fs';
import type { TraceDecision } from '../src/agents/trace';
import { addMark, emptyAnnotations } from '../src/core/marks';
import { recordingOf } from '../src/core/recording';
import { Rng } from '../src/core/rng';
import type { HumanInput, SimEvent, Simulation } from '../src/core/simulation';
import type { Tick } from '../src/core/time';
import { identifyBuild } from '../tools/lib/build';
import { config, runSession } from './harness';
import type { PhraseSpec, SyntheticHuman } from './humans';

interface Act {
  name: string;
  phrase: PhraseSpec;
  /** `at`: a fixed tick. `answered`: once the counterpart has answered and been quiet. `interrupt`: just after the counterpart's n-th note. */
  when: { at: Tick } | { answered: number } | { interrupt: number; delay: number };
}

const SCORE: Act[] = [
  { name: 'first touch', phrase: { reeds: [8, 10, 12], ioi: 34, energy: 0.5 }, when: { at: 260 } },
  { name: 'again', phrase: { reeds: [8, 10, 12], ioi: 32, energy: 0.55 }, when: { answered: 110 } },
  { name: 'a longer thought', phrase: { reeds: [6, 8, 10, 12, 14], ioi: [30, 30, 30, 46], energy: 0.6, hold: 14 }, when: { answered: 120 } },
  { name: 'a question', phrase: { reeds: [14, 12, 10, 8, 6, 4], ioi: [28, 28, 28, 28, 42], energy: 0.62, hold: 12 }, when: { answered: 130 } },
  { name: 'the interruption', phrase: { reeds: [15, 17, 16, 18], ioi: [20, 20, 26], energy: 0.72 }, when: { interrupt: 1, delay: 14 } },
  { name: 'making room', phrase: { reeds: [8, 10, 12], ioi: 34, energy: 0.45 }, when: { answered: 170 } },
  { name: 'a pulse', phrase: { reeds: [10, 10, 12, 10, 10, 12, 10, 10], ioi: 36, energy: 0.5 }, when: { answered: 140 } },
  { name: 'a last low note', phrase: { reeds: [3], ioi: 30, energy: 0.4, hold: 160 }, when: { answered: 220 } },
];
const PATIENCE = 620;
const TAIL = 900;

/** Plays `SCORE`. Hears the counterpart only to know when it has answered, and when it has begun. */
class Performer implements SyntheticHuman {
  private queue: HumanInput[] = [];
  private act_ = 0;
  private ownEnd: Tick = -1;
  private lastOrganism: Tick = -1;
  private organismSinceOwn = 0;
  private touch = 1;
  private readonly rng: Rng;
  readonly started: { name: string; tick: Tick; waitedOut: boolean }[] = [];
  finishedAt: Tick | null = null;

  constructor(seed: number) {
    // The participant's own small unevenness of timing. Its own stream; nothing to do with the simulation's.
    this.rng = new Rng(seed).fork('afterimage-performer');
  }

  act(tick: Tick, heard: readonly SimEvent[]): HumanInput[] {
    for (const e of heard) {
      if (e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset' && tick > this.ownEnd) {
        this.lastOrganism = tick;
        this.organismSinceOwn++;
      }
    }
    const act = SCORE[this.act_];
    if (act && this.queue.length === 0 && tick > this.ownEnd) {
      const w = act.when;
      let go = false;
      let waitedOut = false;
      if ('at' in w) go = tick >= w.at;
      else if ('answered' in w) {
        if (this.organismSinceOwn > 0 && tick - this.lastOrganism >= w.answered) go = true;
        else if (this.organismSinceOwn === 0 && tick - this.ownEnd >= PATIENCE) go = waitedOut = true;
      } else if (this.organismSinceOwn >= w.interrupt && tick - this.lastOrganism >= w.delay) go = true;
      else if (this.organismSinceOwn === 0 && tick - this.ownEnd >= PATIENCE) go = waitedOut = true;
      if (go) {
        this.started.push({ name: act.name, tick, waitedOut });
        this.schedule(act.phrase, tick);
        this.act_++;
      }
    } else if (!act && this.finishedAt === null && tick > this.ownEnd) this.finishedAt = tick;
    const out: HumanInput[] = [];
    while (this.queue.length > 0 && (this.queue[0] as HumanInput).tick <= tick) out.push(this.queue.shift() as HumanInput);
    return out;
  }

  private schedule(spec: PhraseSpec, tick: Tick): void {
    let t = tick;
    const hold = spec.hold ?? 8;
    const events: HumanInput[] = [];
    spec.reeds.forEach((reed, i) => {
      if (i > 0) t += Math.max(8, Math.round((Array.isArray(spec.ioi) ? (spec.ioi[i - 1] as number) : spec.ioi) + this.rng.normal() * 1.4));
      const touch = this.touch++;
      const energy = Math.min(0.9, Math.max(0.25, spec.energy + this.rng.normal() * 0.03));
      events.push({ tick: t, kind: 'down', touch, reed, energy });
      events.push({ tick: t + hold, kind: 'up', touch, reed, energy: 0 });
    });
    events.sort((a, b) => a.tick - b.tick);
    this.queue = events;
    this.ownEnd = t + hold;
    this.organismSinceOwn = 0;
  }
}

interface Attempt {
  seed: number;
  sim: Simulation;
  performer: Performer;
  endTick: Tick;
  /** The interruption, as the log has it. */
  moment: { decisionTick: Tick; decision: TraceDecision; firstNoteTick: Tick; yieldTick: Tick; planned: number; sounded: number; dropped: number } | null;
  answeredAll: boolean;
  accompanied: number;
}

function attempt(seed: number): Attempt {
  const performer = new Performer(seed);
  // Long enough for any seed; the recording is cut after the last phrase has died away.
  const full = runSession(config(seed), performer, 14000);
  const endTick = Math.min(14000, (performer.finishedAt ?? 14000 - TAIL) + TAIL);
  const interruption = performer.started.find((s) => s.name === 'the interruption');
  let moment: Attempt['moment'] = null;
  if (interruption && !interruption.waitedOut) {
    let decision: { tick: Tick; trace: TraceDecision } | null = null;
    for (const e of full.log) {
      if (e.tick > interruption.tick + 60) break;
      if (e.type === 'trace' && e.trace.kind === 'decision' && e.tick < interruption.tick) decision = { tick: e.tick, trace: e.trace };
      if (decision && e.type === 'trace' && e.trace.kind === 'yield' && e.trace.yielded && e.trace.decisionId === decision.trace.decisionId) {
        const planned = decision.trace.plan.length;
        moment = { decisionTick: decision.tick, decision: decision.trace, firstNoteTick: (decision.trace.plan[0] as { atTick: Tick }).atTick, yieldTick: e.tick, planned, sounded: planned - e.trace.droppedNotes, dropped: e.trace.droppedNotes };
        break;
      }
    }
  }
  const before = performer.started.filter((s) => s.tick <= (interruption?.tick ?? 0));
  const accompanied = full.log.filter((e) => e.type === 'trace' && e.trace.kind === 'accompany' && e.tick < endTick).length;
  return { seed, sim: full, performer, endTick, moment, answeredAll: before.every((s) => !s.waitedOut), accompanied };
}

const qualifies = (a: Attempt): boolean => !!a.moment && a.moment.planned >= 4 && a.moment.sounded >= 1 && a.moment.dropped >= 3 && a.answeredAll && a.endTick <= 9000;

const survey = process.argv.includes('--survey');
const SEEDS = 400;
let chosen: Attempt | null = null;
let count = 0;
const lines: string[] = [];
for (let seed = 1; seed <= SEEDS; seed++) {
  const a = attempt(seed);
  if (!qualifies(a)) continue;
  count++;
  if (survey) lines.push(`seed ${seed}: planned ${a.moment?.planned}, sounded ${a.moment?.sounded}, dropped ${a.moment?.dropped}, ${a.moment?.decision.chosen}, ${(a.endTick / 100).toFixed(0)} s, accompaniments ${a.accompanied}`);
  chosen ??= a;
  if (!survey) break;
}
if (survey) {
  console.log(lines.join('\n'));
  console.log(`${count} of ${SEEDS} seeds qualify`);
}
if (!chosen) throw new Error('no seed qualifies: the score or the criteria need revisiting');

// Re-run to exactly the chosen length, so the recording's digest covers what it contains.
const performer = new Performer(chosen.seed);
const sim = runSession(config(chosen.seed), performer, chosen.endTick);
const m = chosen.moment as NonNullable<Attempt['moment']>;
const annotations = emptyAnnotations();
const stamp = '2026-12-19T00:00:00.000Z';
const firstAnswer = sim.log.find((e) => e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset');
const accompany = sim.log.find((e) => e.type === 'trace' && e.trace.kind === 'accompany');
addMark(annotations, (performer.started[0] as { tick: Tick }).tick - 60, 'stillness, before anything', stamp);
if (firstAnswer) addMark(annotations, firstAnswer.tick - 45, 'the first answer, being prepared', stamp);
addMark(annotations, m.decisionTick + 30, `a ${m.planned}-note answer (${m.decision.chosen}) taking shape`, stamp);
addMark(annotations, m.firstNoteTick + 6, 'its first note sounds; the rest is still to come', stamp);
addMark(annotations, m.yieldTick + 22, `interrupted: it yields, and ${m.dropped} notes it had prepared are never played`, stamp);
if (accompany) addMark(annotations, accompany.tick + 60, 'playing along: both sounding at once', stamp);
addMark(annotations, chosen.endTick - 250, 'returning to stillness', stamp);

if (!survey) {
  identifyBuild();
  const recording = recordingOf(sim, { label: 'Afterimage demonstration: an authored participant; the organism prepares, is interrupted, yields (see experiments/makeDemo.ts)' }, annotations);
  writeFileSync(new URL('../demos/afterimage.json', import.meta.url), JSON.stringify(recording));
  console.log(`demos/afterimage.json: seed ${chosen.seed}, ${recording.inputs.length} inputs, ${(recording.endTick / 100).toFixed(1)} s, digest ${recording.digest}`);
}
console.log(`seed ${chosen.seed}: decision at ${(m.decisionTick / 100).toFixed(2)} s (${m.decision.chosen}, ${m.decision.detail}), first note ${(m.firstNoteTick / 100).toFixed(2)} s, yield ${(m.yieldTick / 100).toFixed(2)} s: planned ${m.planned}, sounded ${m.sounded}, dropped ${m.dropped}`);
for (const mark of annotations.marks) console.log(`  @${mark.id} ${(mark.tick / 100).toFixed(2)} s  ${mark.note}`);
for (const s of performer.started) console.log(`  act "${s.name}" at ${(s.tick / 100).toFixed(2)} s${s.waitedOut ? ' (waited out)' : ''}`);
