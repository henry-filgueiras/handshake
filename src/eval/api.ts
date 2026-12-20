/**
 * The evaluator's interface: `window.handshake`.
 *
 * Written for an AI (or script) driving the page through a browser tool,
 * whose own latency is seconds per action. Three ideas:
 *
 *   1. A manual clock. Time advances only when the evaluator says so, so a
 *      phrase can be played with exact timing and the reply awaited without
 *      sleeping. "Perturb → listen N seconds → look" is one call.
 *   2. Reports made of what a participant could perceive (who played which
 *      reed when), so they remain legitimate in a blind session; the
 *      organism's internals are added only when the session is not sealed.
 *   3. Counterfactuals. `probe` runs alternative inputs on clones of the
 *      present moment without disturbing it; `bookmark`/`goto` return to it.
 *
 * Nothing here adds behaviour to the simulation: inputs enter through the
 * same queue as a pointer's, and are recorded like any other.
 */
import type { CounterpartKind } from '../agents/types';
import { VARIANTS, type Interventions, type Variant } from '../agents/interventions';
import type { TraceDecision } from '../agents/trace';
import type { CommandView } from '../keys/keylight';
import { exportComparison, runComparison, type ComparisonExport } from './comparison';
import { localCounterfactual, type Replacement } from './counterfactual';
import { canCompare, resolveVariants } from './twins';
import type { SessionController } from '../app/controller';
import type { MappingName } from '../core/mapping';
import { behaviourFingerprint } from '../core/fingerprint';
import { buildIdentity, SIM_IDENTITY } from '../core/identity';
import { SIM_MANIFEST } from '../core/manifest';
import type { Mark } from '../core/marks';
import { assess, type Assessment } from '../core/provenance';
import { INTERVENTION_RECORDING_VERSION, parseRecording, recordingOf, replay, RECORDING_VERSION, SUPPORTED_RECORDING_VERSIONS, type Recording } from '../core/recording';
import { Simulation, type HumanInput, type SimConfig, type SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';
import { energyAt, reedPoint, type Layout } from '../view/geometry';
import { buildAudit, stringifyAudit, stringifyRecording, type Audit, type TraceLevel } from './audit';
import { renderAudio, type AudioReport } from './audioProbe';
import { internals, observe, observedPhrases, transcript, type InternalStats, type ObservableStats } from './metrics';
import { Nobody, TurnTaker, Wanderer, type SyntheticHuman } from './participants';

const FIXTURES = import.meta.glob('../../fixtures/*.json', { query: '?raw', import: 'default' }) as Record<
  string,
  () => Promise<string>
>;
/** Demonstration encounters (demos/): loadable by name like a fixture, but not regression fixtures. */
const DEMOS = import.meta.glob('../../demos/*.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

/** Injected touches are numbered from here so they never collide with pointer ids. */
const INJECTED_TOUCH_BASE = 1_000_000;
const DEFAULT_INTERVAL_SECONDS = 0.25;
const DEFAULT_HOLD_SECONDS = 0.1;
const DEFAULT_ENERGY = 0.55;
const DEFAULT_LISTEN_SECONDS = 6;

export type Condition = CounterpartKind | 'blind';
export type ClockMode = 'manual' | 'realtime';

export interface StartOptions {
  condition?: Condition;
  seed?: number;
  mapping?: MappingName;
  clock?: ClockMode;
}

export interface PlayOptions {
  /** Seconds between note onsets. */
  interval?: number;
  /** Seconds each note is held. */
  hold?: number;
  /** 0.22 (soft) … 0.92 (hard). */
  energy?: number;
}

export interface PerturbOptions extends PlayOptions {
  /** Seconds to let pass after the last note before reporting. */
  listen?: number;
}

/** What the page must provide. Keeps this module free of DOM wiring. */
export interface EvalHost {
  controller: SessionController;
  layout(): Layout;
  canvas: HTMLCanvasElement;
  /** Begin a session without the "touch" gate (and so without audio). */
  start(request: { condition: Condition; seed: number; mapping: MappingName }): void;
  configFor(request: { condition: Condition; seed: number; mapping: MappingName }): { config: SimConfig; blind: boolean };
  randomSeed(): number;
  /** Draw one frame now (so a capture reflects the current tick). */
  redraw(): void;
  /** The picture as shown (every layer), no wider than `maxWidth` device pixels. Only valid straight after `redraw()`. */
  snapshot?(maxWidth: number): HTMLCanvasElement;
  /** Facts about the picture: treatment, quality, clocks, what is represented. */
  visual?(): Record<string, unknown>;
  setOverlay(on: boolean): void;
  showSpectrogram(dataUrl: string, caption: string): void;
  /** Keylight's answer to "what can be done from here": read-only. */
  commands?(): CommandView[];
  /** The Ghost comparison surface as it stands: read-only. */
  ghostView?(): Record<string, unknown>;
}

export interface Report {
  window: { fromSeconds: number; toSeconds: number };
  /** One line per phrase: time, who, reeds (0 = lowest … 20 = highest). */
  transcript: string;
  /** The other's first phrase after your last note in the window, if any. */
  response: { latencySeconds: number; reeds: number[] } | null;
  observable: Omit<ObservableStats, 'pairs' | 'window'>;
  /** The organism's own account. `'sealed'` while the session is blind; `null` for counterparts with no internals. */
  internal: 'sealed' | null | InternalDelta;
}

export interface InternalDelta {
  decisions: { atSeconds: number; trigger: string; heardAs: string; actingFrame: string; chose: string; detail: string; probability: number; runnersUp: string }[];
  frames: { before: InternalStats['frames']; after: InternalStats['frames'] };
  stamina: { before: number | null; after: number | null };
  hearingThreshold: { before: number | null; after: number | null };
  perceived: InternalStats['percepts'];
  yielded: number;
  playedAlong: number;
  outcomes: { atSeconds: number; replied: boolean; reward: number }[];
}

const seconds = (tick: Tick): number => Math.round((tick / TICK_HZ) * 100) / 100;
const ticksOf = (s: number): number => Math.max(0, Math.round(s * TICK_HZ));

function internalDelta(log: readonly SimEvent[], from: Tick, to: Tick): InternalDelta | null {
  const before = internals(log, 0, from);
  const during = internals(log, from, to);
  const after = internals(log, 0, to);
  if (after.frames === null && after.decisions === 0) return null;
  const decisions: InternalDelta['decisions'] = [];
  const outcomes: InternalDelta['outcomes'] = [];
  for (const e of log) {
    if (e.type !== 'trace' || e.tick < from || e.tick >= to) continue;
    const t = e.trace;
    if (t.kind === 'decision') {
      const ranked = t.options.filter((o) => o.available).sort((a, b) => b.probability - a.probability);
      decisions.push({
        atSeconds: seconds(e.tick),
        trigger: t.trigger,
        heardAs: t.context,
        actingFrame: t.actingFrame,
        chose: t.chosen,
        detail: t.detail,
        probability: Math.round((ranked.find((o) => o.strategy === t.chosen)?.probability ?? 0) * 100) / 100,
        runnersUp: ranked
          .filter((o) => o.strategy !== t.chosen)
          .slice(0, 3)
          .map((o) => `${o.strategy} ${o.probability.toFixed(2)}`)
          .join(', '),
      });
    } else if (t.kind === 'outcome') {
      outcomes.push({ atSeconds: seconds(e.tick), replied: t.replied, reward: Math.round(t.reward * 100) / 100 });
    }
  }
  return {
    decisions,
    frames: { before: before.frames, after: after.frames },
    stamina: { before: before.stamina, after: after.stamina },
    hearingThreshold: { before: before.threshold, after: after.threshold },
    perceived: during.percepts,
    yielded: during.yields,
    playedAlong: during.playedAlong,
    outcomes,
  };
}

export function buildReport(log: readonly SimEvent[], from: Tick, to: Tick, sealed: boolean): Report {
  const { pairs: _pairs, window: _window, ...observable } = observe(log, from, to);
  const phrases = observedPhrases(log, from, to);
  const myLast = [...phrases].reverse().find((p) => p.who === 'you');
  const reply = myLast ? phrases.find((p) => p.who === 'other' && p.startTick > myLast.endTick) : undefined;
  return {
    window: { fromSeconds: seconds(from), toSeconds: seconds(to) },
    transcript: transcript(log, from, to),
    response: myLast && reply ? { latencySeconds: seconds(reply.startTick - myLast.endTick), reeds: reply.reeds } : null,
    observable,
    internal: sealed ? 'sealed' : internalDelta(log, from, to),
  };
}

/** Timestamped inputs for a phrase starting at `at`. `null` entries are rests. */
export function phraseInputs(
  reeds: readonly (number | null)[],
  at: Tick,
  firstTouch: number,
  reedCount: number,
  options: PlayOptions = {},
): { inputs: HumanInput[]; endTick: Tick } {
  const interval = Math.max(1, ticksOf(options.interval ?? DEFAULT_INTERVAL_SECONDS));
  const hold = Math.max(1, ticksOf(options.hold ?? DEFAULT_HOLD_SECONDS));
  const energy = Math.min(0.92, Math.max(0.22, options.energy ?? DEFAULT_ENERGY));
  const inputs: HumanInput[] = [];
  reeds.forEach((reed, i) => {
    if (reed === null) return;
    if (!Number.isInteger(reed) || reed < 0 || reed >= reedCount) throw new Error(`reed ${reed} is outside 0…${reedCount - 1}`);
    const tick = at + i * interval;
    inputs.push({ tick, kind: 'down', touch: firstTouch + i, reed, energy });
    inputs.push({ tick: tick + hold, kind: 'up', touch: firstTouch + i, reed: 0, energy: 0 });
  });
  return { inputs: inputs.sort((a, b) => a.tick - b.tick), endTick: at + reeds.length * interval };
}

export interface ProbeResult {
  atSeconds: number;
  note: string;
  /** One line per variant: what was played → the other's first reply. */
  replies: string[];
  /**
   * Causal sensitivity, established by intervention rather than correlation:
   *   toPlaying — fraction of variants after which the other behaved differently than after silence
   *   toContent — fraction of variant pairs after which the other behaved differently from each other
   * A replay or an empty room scores 0 on both, however well-timed it looks.
   */
  sensitivity: { toPlaying: number; toContent: number | null };
  results: Record<string, Report & { played: readonly (number | null)[] }>;
}

/**
 * Run each variant (and silence) on a clone of the session at `now`, and
 * compare what the other party then does. Pure: the recording is not touched.
 */
export function runProbe(
  base: Recording,
  now: Tick,
  variants: Record<string, readonly (number | null)[]>,
  options: PerturbOptions = {},
  sealed = false,
): ProbeResult {
  const listen = ticksOf(options.listen ?? DEFAULT_LISTEN_SECONDS);
  const interval = Math.max(1, ticksOf(options.interval ?? DEFAULT_INTERVAL_SECONDS));
  const longest = Math.max(0, ...Object.values(variants).map((v) => v.length));
  const until = now + longest * interval + listen;
  const all: Record<string, readonly (number | null)[]> = { '(silence)': [], ...variants };
  const results: ProbeResult['results'] = {};
  const behaviour: Record<string, string> = {};
  let touch = INJECTED_TOUCH_BASE;
  for (const i of base.inputs) if (i.touch >= touch) touch = i.touch + 1;
  for (const [name, reeds] of Object.entries(all)) {
    const clone = replay(base, now);
    for (const held of clone.heldTouches()) clone.enqueue({ tick: now, kind: 'up', touch: held, reed: 0, energy: 0 });
    for (const input of phraseInputs(reeds, now, touch, base.config.siteCount, options).inputs) clone.enqueue(input);
    // Every variant is observed over the same span, so their futures are comparable.
    clone.runTo(until);
    results[name] = { played: reeds, ...buildReport(clone.log, now, until, sealed) };
    behaviour[name] = clone.log
      .filter((e) => e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset' && e.tick >= now)
      .map((e) => (e.type === 'impulse' ? `${e.tick - now}:${e.reed}` : ''))
      .join(' ');
  }
  const names = Object.keys(variants);
  const differing = names.filter((n) => behaviour[n] !== behaviour['(silence)']).length;
  let pairs = 0;
  let distinctPairs = 0;
  for (let a = 0; a < names.length; a++) {
    for (let b = a + 1; b < names.length; b++) {
      pairs++;
      if (behaviour[names[a] as string] !== behaviour[names[b] as string]) distinctPairs++;
    }
  }
  return {
    atSeconds: seconds(now),
    note: 'Each variant ran on a clone of this moment; the session itself has not moved.',
    replies: Object.entries(results).map(([name, r]) => `${name}: ${r.played.join(' ') || '—'} → ${r.response ? r.response.reeds.join(' ') : '—'}`),
    sensitivity: {
      toPlaying: names.length ? Math.round((differing / names.length) * 100) / 100 : 0,
      toContent: pairs ? Math.round((distinctPairs / pairs) * 100) / 100 : null,
    },
    results,
  };
}

const HELP = `handshake — evaluator API (all times in seconds; reeds are 0 = lowest/longest … 20 = highest/shortest)

  start({condition, seed, mapping, clock})  begin a session. condition: adaptive | echo | passive | yoked | blind.
                                            clock: 'manual' (default; time moves only when you advance) | 'realtime'.
  state()                                   where things stand (condition and seed read 'sealed' while blind).
  layout()                                  viewport coordinates of every reed, for clicking the canvas yourself.
  perturb(reeds, {listen, interval, energy, hold})
                                            play a phrase, let \`listen\` seconds pass, return a Report of that window.
  play(reeds, opts) / advance(seconds)      the two halves of perturb.
  probe({name: reeds, …}, opts)             counterfactual: run each phrase (plus silence) on a clone of this moment and
                                            compare what the other then does. Reports causal sensitivity to whether and
                                            to what you play. Does not disturb the session. (No participant could do this.)
  bookmark(name) / goto(name)               save this moment's whole state / return to it and continue differently.
  mark(note, atSeconds) / marks()           flag a moment for later (default: now) as @m1, @m2, …; list them with their notes.
  annotate(id, note) / unmark(id)           write or replace a mark's note / remove it. Marks never affect the simulation.
  gotoMark(id)                              seek to a mark inside the record (paused; advance() follows the record from there).
  exportRecording({audit, traces, text})    the session as a recording (compact: causes only), or with audit: true the audit
                                            export: recording + verification + regenerated events and traces + summaries.
  importRecording(json)                     open a recording or audit export; returns its compatibility assessment.
  verify()                                  replay the current record and say whether it reproduces what was recorded.
  identity() / selfCheck()                  this build's simulation and build identity / does this engine behave like the reference?
  stats({last}) / internals({last})         observable statistics / the organism's own (sealed while blind).
  transcript({last})                        who played what, as text.
  hear({last})                              re-render the last seconds of audio offline: levels, spectrum, spectrogram.
  ensemble({seeds, condition, participant, seconds})
                                            run a scripted participant over many seeds in the background; statistics only.
  fixtures() / load(name, atSeconds)        bundled recordings; snap to a moment in one.
  overlay(on) / capture({maxWidth})         evaluation overlay; PNG data URL of the canvas with it.
  variants()                                the counterpart variants Ghost Twin can run, and exactly what each holds still.
  ghost({variants, embed})                  Ghost Twin on the session so far: replay its inputs to each variant (default
                                            original + frozen-policy) and return the comparison recipe: twins, behavioural
                                            digests, divergence landmarks, note matching, caveats. Sealed while blind.
  counterfactual({atSeconds, replace})      local decision counterfactual: recompute the decision at (or last before) a
                                            moment with the same candidates, frame and draw, and \`replace\` (default
                                            ['values-at-priors']) swapped in. Says whether the choice changes. Sealed while blind.
  commands()                                what the keyboard can do right now: every present command, its keys, whether
                                            it is available and why not. Read-only; the same answer the keys and overlay use.
  ghostView()                               the Ghost comparison surface as it stands (what is heard, where, loop). Read-only.
  visual()                                  the picture as facts: treatment, backend, quality, frame times, presentation vs audio
                                            clock, and a census of what is drawn (sounding, committed, intended, abandoned…).
  end()                                     end the session (lifts a blind and returns what the counterpart was).

Every call returns plain JSON. See docs/evaluating.md.`;

export interface EvalApi {
  help(): string;
  start(options?: StartOptions): unknown;
  state(): unknown;
  layout(): unknown;
  play(reeds: readonly (number | null)[], options?: PlayOptions): Promise<{ endsAtSeconds: number }>;
  advance(secondsToPass: number): Promise<Report>;
  perturb(reeds: readonly (number | null)[], options?: PerturbOptions): Promise<Report>;
  probe(variants: Record<string, readonly (number | null)[]>, options?: PerturbOptions): ProbeResult;
  bookmark(name?: string): unknown;
  goto(name?: string): unknown;
  mark(note?: string, atSeconds?: number): MarkView;
  marks(): MarkView[];
  annotate(id: string | number, note: string): MarkView;
  unmark(id: string | number): { removed: boolean };
  gotoMark(id: string | number): unknown;
  exportRecording(options?: { audit?: boolean; traces?: TraceLevel; text?: boolean }): Recording | Audit | string;
  importRecording(source: string | object): unknown;
  verify(): Assessment;
  identity(): unknown;
  selfCheck(): unknown;
  stats(options?: { last?: number }): ObservableStats;
  internals(options?: { last?: number }): InternalStats | 'sealed';
  transcript(options?: { last?: number }): string;
  hear(options?: { last?: number; image?: boolean }): Promise<Omit<AudioReport, 'spectrogram'> & { spectrogram?: string }>;
  ensemble(options?: EnsembleOptions): unknown;
  fixtures(): string[];
  load(name: string, atSeconds?: number): Promise<unknown>;
  overlay(on?: boolean): boolean;
  capture(options?: { maxWidth?: number }): string;
  variants(): Variant[];
  ghost(options?: { variants?: (string | Interventions)[]; embed?: boolean }): ComparisonExport;
  counterfactual(options?: { atSeconds?: number; replace?: Replacement[] }): unknown;
  commands(): CommandView[];
  ghostView(): Record<string, unknown>;
  /** The picture, as facts: treatment and backend, quality, frame statistics, the clocks, and what is represented. */
  visual(): Record<string, unknown>;
  end(): unknown;
  /** Manual-clock tap from the page's own controls (reed buttons, canvas clicks). */
  tap(reed: number, energy?: number): void;
  readonly clock: ClockMode;
  /** True once the evaluator has taken charge of the session's clock. */
  readonly engaged: boolean;
  setClock(mode: ClockMode): void;
}

export interface MarkView extends Mark {
  /** How to cite it. */
  ref: string;
  atSeconds: number;
}

export interface EnsembleOptions {
  seeds?: number[];
  condition?: CounterpartKind;
  mapping?: MappingName;
  seconds?: number;
  participant?:
    | { kind: 'turn-taker'; phrases: number[][]; interval?: number; energy?: number; replyDelay?: number; patience?: number }
    | { kind: 'wanderer'; meanGap?: number }
    | { kind: 'nobody' };
}

export function createEvalApi(host: EvalHost): EvalApi {
  const { controller } = host;
  let clock: ClockMode = 'manual';
  let overlayOn = false;
  let engaged = false;
  const bookmarks = new Map<string, Recording>();
  const sealed = (): boolean => controller.blind;
  const reedCount = (): number => controller.sim.config.siteCount;

  const nextTouch = (): number => {
    let max = INJECTED_TOUCH_BASE;
    for (const i of controller.sim.inputs) if (i.touch >= max) max = i.touch + 1;
    return max;
  };

  const requireSession = (): void => {
    if (controller.mode === 'idle') throw new Error('no session: call handshake.start() first');
  };

  const applyClock = (): void => {
    engaged = true;
    if (controller.mode === 'idle' || controller.ended) return;
    if (clock === 'manual') controller.pause();
    else controller.play();
  };

  const waitForTick = (target: Tick): Promise<void> =>
    new Promise((resolve) => {
      const check = (): void => {
        if (controller.sim.tick >= target || controller.mode === 'paused' || controller.mode === 'idle') resolve();
        else setTimeout(check, 30);
      };
      check();
    });

  const pass = async (ticks: number): Promise<void> => {
    if (clock === 'manual') {
      if (controller.mode !== 'paused') controller.pause();
      controller.advanceManual(ticks);
      host.redraw();
    } else {
      await waitForTick(controller.sim.tick + ticks);
    }
  };

  const view = (m: Mark): MarkView => ({ ref: `@${m.id}`, ...m, atSeconds: seconds(m.tick) });
  const requireOpen = (what: string): void => {
    if (sealed()) throw new Error(`${what} is sealed while the session is blind: it would reveal the counterpart. end() first.`);
  };

  const windowFrom = (last: number | undefined): Tick => (last === undefined ? 0 : Math.max(0, controller.sim.tick - ticksOf(last)));

  const api: EvalApi = {
    help: () => HELP,

    get clock() {
      return clock;
    },

    get engaged() {
      return engaged;
    },

    setClock(mode) {
      clock = mode;
      applyClock();
    },

    start(options = {}) {
      clock = options.clock ?? 'manual';
      host.start({
        condition: options.condition ?? 'adaptive',
        seed: options.seed ?? host.randomSeed(),
        mapping: options.mapping ?? 'identity',
      });
      applyClock();
      host.redraw();
      return api.state();
    },

    state() {
      const sim = controller.sim;
      let you = 0;
      let other = 0;
      for (const e of sim.log) {
        if (e.type === 'impulse' && e.kind === 'onset') {
          if (e.source === 'human') you++;
          else other++;
        }
      }
      return {
        seconds: seconds(sim.tick),
        mode: controller.mode,
        clock,
        ended: controller.ended,
        blind: sealed(),
        condition: sealed() ? 'sealed' : sim.config.counterpart.kind,
        seed: sealed() ? 'sealed' : sim.config.seed,
        mapping: sim.config.mapping,
        notes: { you, other },
        bookmarks: [...bookmarks.keys()],
        marks: controller.annotations.marks.map((m) => `@${m.id}`),
        // Present only for a record opened from outside: does this replay reproduce it?
        ...(controller.provenance && !sealed() ? { compatibility: controller.provenance.status, exploratory: controller.provenance.exploratory } : {}),
      };
    },

    layout() {
      const L = host.layout();
      const rect = host.canvas.getBoundingClientRect();
      const at = (reed: number, along: number): { x: number; y: number } => {
        const p = reedPoint(L, reed, along);
        return { x: Math.round(rect.left + p.x), y: Math.round(rect.top + p.y) };
      };
      return {
        note: 'Viewport CSS pixels. Click nearer the centre for a harder pluck, nearer the tip for a softer one. The centre itself is not playable.',
        centre: { x: Math.round(rect.left + L.cx), y: Math.round(rect.top + L.cy) },
        reeds: Array.from({ length: L.reedCount }, (_, reed) => ({
          reed,
          ...at(reed, 0.5),
          energy: Math.round(energyAt(0.5) * 100) / 100,
          soft: at(reed, 0.9),
          hard: at(reed, 0.15),
        })),
      };
    },

    async play(reeds, options = {}) {
      requireSession();
      const { inputs, endTick } = phraseInputs(reeds, controller.sim.tick, nextTouch(), reedCount(), options);
      if (!controller.inject(inputs)) throw new Error('the session has ended: start() or goto() first');
      applyClock();
      await pass(endTick - controller.sim.tick);
      return { endsAtSeconds: seconds(endTick) };
    },

    async advance(secondsToPass) {
      requireSession();
      const from = controller.sim.tick;
      await pass(ticksOf(secondsToPass));
      return buildReport(controller.sim.log, from, controller.sim.tick, sealed());
    },

    async perturb(reeds, options = {}) {
      requireSession();
      const from = controller.sim.tick;
      await api.play(reeds, options);
      await pass(ticksOf(options.listen ?? DEFAULT_LISTEN_SECONDS));
      return buildReport(controller.sim.log, from, controller.sim.tick, sealed());
    },

    probe(variants, options = {}) {
      requireSession();
      return runProbe(recordingOf(controller.sim), controller.sim.tick, variants, options, sealed());
    },

    bookmark(name = 'default') {
      requireSession();
      bookmarks.set(name, recordingOf(controller.sim));
      return { bookmark: name, atSeconds: seconds(controller.sim.tick) };
    },

    goto(name = 'default') {
      const recording = bookmarks.get(name);
      if (!recording) throw new Error(`no bookmark "${name}" (have: ${[...bookmarks.keys()].join(', ') || 'none'})`);
      controller.source = recording;
      controller.seek(recording.endTick);
      controller.branch();
      applyClock();
      host.redraw();
      return api.state();
    },

    mark(note, atSeconds) {
      requireSession();
      const mark = controller.mark(note, atSeconds === undefined ? undefined : ticksOf(atSeconds));
      if (!mark) throw new Error('could not place a mark');
      return view(mark);
    },

    marks: () => controller.annotations.marks.map(view),

    annotate(id, note) {
      const mark = controller.annotate(id, note);
      if (!mark) throw new Error(`no mark "${id}" (have: ${controller.annotations.marks.map((m) => '@' + m.id).join(', ') || 'none'})`);
      return view(mark);
    },

    unmark: (id) => ({ removed: controller.unmark(id) }),

    gotoMark(id) {
      const mark = controller.seekMark(id);
      if (!mark) throw new Error(`no mark "${id}" (have: ${controller.annotations.marks.map((m) => '@' + m.id).join(', ') || 'none'})`);
      clock = 'manual';
      engaged = true;
      host.redraw();
      return { ...(api.state() as object), at: view(mark), note: 'Paused at the mark inside the record. advance() follows the record; play()/perturb() branch from here.' };
    },

    exportRecording(options = {}) {
      requireSession();
      requireOpen('The recording');
      const recording = controller.recording();
      if (!options.audit) return options.text ? stringifyRecording(recording) : recording;
      const audit = buildAudit(recording, { traces: options.traces, engine: typeof navigator === 'undefined' ? undefined : navigator.userAgent });
      return options.text ? stringifyAudit(audit) : audit;
    },

    importRecording(source) {
      const recording = parseRecording(typeof source === 'string' ? source : JSON.stringify(source));
      host.start({ condition: recording.config.counterpart.kind, seed: recording.config.seed, mapping: recording.config.mapping });
      const assessment = controller.load(recording);
      clock = 'manual';
      engaged = true;
      host.redraw();
      return { ...(api.state() as object), assessment, note: 'Paused at the start of the record. advance() follows it; gotoMark() seeks; play()/perturb() branch.' };
    },

    verify() {
      requireSession();
      requireOpen('Verification');
      return assess(controller.recording());
    },

    identity() {
      return {
        sim: { ...SIM_IDENTITY },
        build: { ...buildIdentity() },
        recordingSchema: { writes: RECORDING_VERSION, writesWithInterventions: INTERVENTION_RECORDING_VERSION, reads: [...SUPPORTED_RECORDING_VERSIONS] },
        reference: SIM_MANIFEST[SIM_IDENTITY.behaviour] ?? null,
      };
    },

    selfCheck() {
      const reference = SIM_MANIFEST[SIM_IDENTITY.behaviour];
      const measured = behaviourFingerprint();
      const ok = !!reference && reference.fingerprint === measured.fingerprint && reference.params === SIM_IDENTITY.params;
      return {
        ok,
        verdict: ok
          ? 'This engine reproduces the reference behaviour: recordings made by this simulation will replay identically here.'
          : 'This engine does NOT reproduce the reference behaviour: recordings made elsewhere may replay differently here, and recordings made here may not replay elsewhere.',
        expected: reference ? { fingerprint: reference.fingerprint, params: reference.params } : null,
        measured: { fingerprint: measured.fingerprint, params: SIM_IDENTITY.params },
        runs: measured.runs,
        engine: typeof navigator === 'undefined' ? null : navigator.userAgent,
      };
    },

    stats(options = {}) {
      return observe(controller.sim.log, windowFrom(options.last), controller.sim.tick);
    },

    internals(options = {}) {
      if (sealed()) return 'sealed';
      return internals(controller.sim.log, windowFrom(options.last), controller.sim.tick);
    },

    transcript(options = {}) {
      return transcript(controller.sim.log, windowFrom(options.last), controller.sim.tick, 60);
    },

    async hear(options = {}) {
      requireSession();
      const to = controller.sim.tick;
      const from = Math.max(0, to - ticksOf(options.last ?? 10));
      const report = await renderAudio(controller.sim.log, from, to, reedCount(), controller.sim.substrate.totalWarmth());
      host.showSpectrogram(report.spectrogram, `audio ${seconds(from)}–${seconds(to)}s · peak ${report.peakDbfs} dBFS · centroid ${report.spectralCentroidHz} Hz`);
      if (options.image) return report;
      const { spectrogram: _omitted, ...numbers } = report;
      return numbers;
    },

    ensemble(options = {}) {
      const seeds = options.seeds ?? [1, 2, 3, 4, 5, 6, 7, 8];
      const condition = options.condition ?? 'adaptive';
      const total = ticksOf(options.seconds ?? 120);
      const spec = options.participant ?? { kind: 'turn-taker', phrases: [[8, 10, 12]] };
      const runs = seeds.map((seed) => {
        const { config } = host.configFor({ condition, seed, mapping: options.mapping ?? 'identity' });
        let human: SyntheticHuman;
        if (spec.kind === 'turn-taker') {
          const phrases = spec.phrases;
          human = new TurnTaker({
            phrase: (turn) => ({
              reeds: phrases[turn % phrases.length] as number[],
              ioi: ticksOf(spec.interval ?? DEFAULT_INTERVAL_SECONDS),
              energy: spec.energy ?? DEFAULT_ENERGY,
            }),
            replyDelay: spec.replyDelay === undefined ? undefined : ticksOf(spec.replyDelay),
            patience: spec.patience === undefined ? undefined : ticksOf(spec.patience),
            seed,
          });
        } else if (spec.kind === 'wanderer') {
          human = new Wanderer(config.siteCount, seed, spec.meanGap === undefined ? undefined : ticksOf(spec.meanGap));
        } else {
          human = new Nobody();
        }
        const sim = new Simulation(config);
        let heard: SimEvent[] = [];
        while (sim.tick < total) {
          for (const input of human.act(sim.tick, heard)) sim.enqueue(input);
          heard = sim.step();
        }
        const { pairs: _pairs, window: _window, ...o } = observe(sim.log, 0, total);
        return { seed, ...o };
      });
      const keys = ['responseRate', 'contingency', 'overlapRate', 'echoRate', 'transposedCopyRate', 'relatedRate', 'meanSimilarity', 'meanNovelty', 'tempoRatio'] as const;
      const aggregate: Record<string, { mean: number; min: number; max: number } | null> = {};
      for (const key of keys) {
        const values = runs.map((r) => r[key]).filter((v): v is number => v !== null);
        aggregate[key] = values.length
          ? {
              mean: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000,
              min: Math.min(...values),
              max: Math.max(...values),
            }
          : null;
      }
      const count = (pick: (r: (typeof runs)[number]) => number): { mean: number; min: number; max: number } => {
        const values = runs.map(pick);
        return { mean: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10, min: Math.min(...values), max: Math.max(...values) };
      };
      aggregate.otherNotes = count((r) => r.other.notes);
      aggregate.otherDistinctPhrases = count((r) => r.other.distinctPhrases);
      aggregate.otherUnpromptedPhrases = count((r) => r.other.unpromptedPhrases);
      return { condition, seconds: seconds(total), participant: spec, seeds, aggregate, runs };
    },

    fixtures: () => Object.keys(FIXTURES).map((path) => (path.split('/').pop() as string).replace('.json', '')),

    async load(name, atSeconds) {
      const entry = Object.entries({ ...FIXTURES, ...DEMOS }).find(([path]) => path.endsWith(`/${name}.json`));
      if (!entry) throw new Error(`no fixture "${name}" (have: ${api.fixtures().join(', ')})`);
      const recording = parseRecording(await entry[1]());
      host.start({ condition: recording.config.counterpart.kind, seed: recording.config.seed, mapping: recording.config.mapping });
      const assessment = controller.load(recording);
      controller.seek(atSeconds === undefined ? recording.endTick : ticksOf(atSeconds));
      clock = 'manual';
      engaged = true;
      host.redraw();
      return { ...(api.state() as object), compatibility: assessment.status, note: 'Paused inside a recording. advance() follows it; play()/perturb() branch from here.' };
    },

    overlay(on) {
      overlayOn = on ?? !overlayOn;
      host.setOverlay(overlayOn);
      host.redraw();
      return overlayOn;
    },

    capture(options = {}) {
      host.redraw();
      if (host.snapshot) return host.snapshot(options.maxWidth ?? 1200).toDataURL('image/png');
      const source = host.canvas;
      const scale = Math.min(1, (options.maxWidth ?? 1200) / source.width);
      const out = document.createElement('canvas');
      out.width = Math.round(source.width * scale);
      out.height = Math.round(source.height * scale);
      (out.getContext('2d') as CanvasRenderingContext2D).drawImage(source, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    },

    variants: () => VARIANTS.map((v) => ({ ...v })),

    ghost(options = {}) {
      requireSession();
      requireOpen('ghost()');
      const source = controller.recording();
      const can = canCompare(source);
      if (!can.ok) throw new Error(can.reason);
      const variants = resolveVariants(options.variants ?? ['original', 'frozen-policy'], VARIANTS);
      return exportComparison(runComparison(source, variants), { embed: options.embed === true, engine: navigator.userAgent });
    },

    counterfactual(options = {}) {
      requireSession();
      requireOpen('counterfactual()');
      const at = options.atSeconds === undefined ? controller.sim.tick : ticksOf(options.atSeconds);
      let found: { tick: Tick; trace: TraceDecision } | null = null;
      for (const e of controller.sim.log) {
        if (e.tick > at) break;
        if (e.type === 'trace' && e.trace.kind === 'decision') found = { tick: e.tick, trace: e.trace };
      }
      if (!found) return { computable: false, reason: `no decision at or before ${seconds(at)} s in the session as it stands (seek or advance past one first)` };
      return { atSeconds: seconds(found.tick), ...localCounterfactual(found.trace, options.replace ?? ['values-at-priors']) };
    },

    // The same list under every condition of a blind session: commands.ts makes nothing in it depend on the counterpart.
    commands: () => host.commands?.() ?? [],

    ghostView: () => (sealed() ? { sealed: true } : (host.ghostView?.() ?? {})),

    // Safe in a blind session: under the experimental policy the scene holds nothing a trace would have told it.
    visual: () => host.visual?.() ?? {},

    end() {
      requireSession();
      const wasBlind = sealed();
      controller.end();
      return { ended: true, wasBlind, counterpart: controller.sim.config.counterpart.kind, ...(api.state() as object) };
    },

    tap(reed, energy = DEFAULT_ENERGY) {
      if (controller.mode === 'idle' || clock !== 'manual') return;
      void api.play([reed], { energy });
    },
  };
  return api;
}
