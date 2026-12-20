/**
 * Composition root: builds the page, wires input → controller → renderer /
 * audio / observatory, and owns the page lifecycle (begin, resize, tab
 * suspension, end, again).
 */
import './style.css';
import type { CounterpartSpec } from '../agents/factory';
import type { CounterpartKind } from '../agents/types';
import { AudioEngine, type VoiceHandle } from '../audio/engine';
import { MAPPING_NAMES, type MappingName } from '../core/mapping';
import { assess } from '../core/provenance';
import { behaviourDigest, parseRecording, recordingOf, replay } from '../core/recording';
import { Rng } from '../core/rng';
import { commandsOf, type SimConfig, type SimEvent } from '../core/simulation';
import { TICK_HZ } from '../core/time';
import { createEvalApi, type Condition } from '../eval/api';
import { EvalOverlay } from '../eval/overlay';
import { EngineSink } from '../ghost/engineSink';
import { GhostPlayer, SilentSink } from '../ghost/player';
import { VARIANTS } from '../agents/interventions';
import { runComparison, verifyComparison } from '../eval/comparison';
import { keyCap, Keylight } from '../keys/keylight';
import { KeylightOverlay } from '../keys/overlay';
import { DEMOS, Observatory } from '../observatory/observatory';
import { latencyOf, PresentationClock } from '../present/clock';
import type { VisualPolicy } from '../present/scene';
import { PointerInput } from '../view/pointer';
import { loadSettings, Stage } from '../view/stage';
import { activeContexts, buildCommands, contextTitle, type CommandHost } from './commands';
import { SessionController } from './controller';
import { Transport } from './transport';
import yokeSource from '../../fixtures/convention-change.json?raw';

const REED_COUNT = 21;
const WAKE_SECONDS = 3;
const BLIND_CONDITIONS: readonly CounterpartKind[] = ['passive', 'echo', 'adaptive', 'yoked'];

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const beginButton = $<HTMLButtonElement>('begin');
const menuDot = $<HTMLButtonElement>('menu-dot');
const menu = $<HTMLDivElement>('menu');

// ---------------------------------------------------------------- setup ---

export interface SessionRequest {
  condition: CounterpartKind | 'blind';
  seed: number;
  mapping: MappingName;
}

function randomSeed(): number {
  // The seed is chosen outside the simulation and recorded in its config.
  return crypto.getRandomValues(new Uint32Array(1))[0] as number;
}

function requestFromUrl(): SessionRequest {
  const q = new URLSearchParams(location.search);
  const condition = q.get('condition');
  const mapping = q.get('mapping') as MappingName | null;
  const seed = Number(q.get('seed'));
  return {
    condition:
      condition === 'blind' || BLIND_CONDITIONS.includes(condition as CounterpartKind)
        ? (condition as SessionRequest['condition'])
        : 'adaptive',
    seed: Number.isFinite(seed) && q.has('seed') ? seed >>> 0 : randomSeed(),
    mapping: mapping && MAPPING_NAMES.includes(mapping) ? mapping : 'identity',
  };
}

let yokeScript: ReturnType<typeof commandsOf> | null = null;
function specFor(kind: CounterpartKind): CounterpartSpec {
  if (kind !== 'yoked') return { kind };
  yokeScript ??= commandsOf(replay(parseRecording(yokeSource)).log);
  return { kind: 'yoked', script: yokeScript };
}

function configFor(request: SessionRequest): { config: SimConfig; blind: boolean } {
  const blind = request.condition === 'blind';
  const kind = blind
    ? new Rng(request.seed).fork('blind-assignment').pick(BLIND_CONDITIONS)
    : (request.condition as CounterpartKind);
  return {
    config: { seed: request.seed, siteCount: REED_COUNT, mapping: request.mapping, counterpart: specFor(kind) },
    blind,
  };
}

let audio: AudioEngine | null = null;
const transport = new Transport(() => (audio ? audio.now : performance.now() / 1000));
const initial = configFor(requestFromUrl());
const controller = new SessionController(transport, initial.config);
const visual = loadSettings(location.search);
/** The instrument's picture: scene + treatments (view/stage.ts). It only ever reads. */
const stage = new Stage(canvas, $<HTMLCanvasElement>('stage-gl'), REED_COUNT, visual.settings, visual.pinned);
/** Which tick the picture shows: the audio clock moved back by the output's delay (present/clock.ts). */
const presentation = new PresentationClock();
/** A blind session shows only what every counterpart produces alike, whatever the preference. */
const visualPolicy = (): VisualPolicy => (controller.blind ? 'experimental' : stage.settings.policy);
const humanVoices = new Map<number, VoiceHandle>();
let hoverReed: number | null = null;
let beganAtWall: number | null = null;

const evalOverlay = new EvalOverlay($('eval'), controller, canvas);
/** Space the instrument leaves free on the right for whichever panel is open. */
const dock = (): number => {
  const width = Math.max(observatory.dockWidth(), evalOverlay.dockWidth());
  document.documentElement.style.setProperty('--dock', `${width}px`);
  return width;
};

const observatory: Observatory = new Observatory($('observatory'), controller, () => stage.resize(dock()), {
  begin: (request: SessionRequest) => startSession(request),
  blindConditions: BLIND_CONDITIONS,
  makeSink: (tracks) => (audio ? new EngineSink(audio, tracks) : new SilentSink()),
  invoke: (id) => {
    const result = keys.invoke(id);
    if (result.handled && !result.ran) keyOverlay.say(result.reason);
  },
  cap: (id) => {
    const key = keys.resolve().find((c) => c.id === id)?.keys[0];
    return key ? keyCap(key) : '';
  },
  toggleKeys: () => keyOverlay.toggle(),
  restoreStage: () => {
    audio?.hush();
    restoreStage();
  },
  visual: {
    report: () => visualReport(),
    set: (key, value) => {
      stage.set(key, value);
      if (key === 'policy' && stage.scene.policy !== visualPolicy()) restoreStage();
    },
  },
});

// ----------------------------------------------------------------- keys ---

const commandHost: CommandHost = {
  controller,
  observatory,
  placeMark: () => placeMark(),
  toggleKeys: () => keyOverlay.toggle(),
  keysPinned: () => keyOverlay.pinned,
  treatment: () => stage.treatment,
  toggleTreatment: () => void stage.toggleTreatment(),
  somethingToDismiss: () => !menu.hidden || observatory.open || keyOverlay.pinned,
  dismiss() {
    if (!menu.hidden) menu.hidden = true;
    else if (observatory.open) observatory.toggle();
    else if (keyOverlay.pinned) keyOverlay.toggle();
    else return false;
    return true;
  },
};
/** One registry answers what a key does, what the overlay shows and what an evaluator reads (keys/keylight.ts). */
const keys = new Keylight(() => activeContexts(commandHost));
keys.register(buildCommands(commandHost));
const keyOverlay = new KeylightOverlay($('keylight'), keys, () => contextTitle(commandHost));

// ---------------------------------------------------------------- input ---

const pointer = new PointerInput(canvas, () => stage.layout, {
  down(touch, reed, energy) {
    if (!controller.down(touch, reed, energy)) {
      // On an evaluator's manual clock a click is a note followed by a step of time.
      if (evaluator.engaged && evaluator.clock === 'manual') evaluator.tap(reed, energy);
      return;
    }
    if (audio) humanVoices.set(touch, audio.humanNote(reed, energy));
    // The contact itself is shown at once; what it causes is shown when it is heard.
    stage.touchDown(touch, reed, alongOf(energy));
  },
  up(touch) {
    stage.touchUp(touch);
    controller.up(touch);
    humanVoices.get(touch)?.release();
    humanVoices.delete(touch);
  },
  hover(hit) {
    hoverReed = hit ? hit.reed : null;
  },
});

// ------------------------------------------------------------ listeners ---

/**
 * Scheduling integrity: every organism note is handed to the audio clock
 * ahead of its time. `slack` is how far ahead; a note scheduled with none
 * left would sound late. Counted here, shown in the Observatory.
 */
const scheduling = { notes: 0, late: 0, minSlackMs: Infinity, lastSlackMs: 0 };

function sound(events: readonly SimEvent[]): void {
  // Fast-forwarded time (an evaluator's manual clock) is not heard.
  if (!audio || controller.fastForward) return;
  const rate = transport.speed;
  for (const e of events) {
    if (e.type === 'command') {
      const when = transport.timeOf(e.atTick);
      const slack = (when - audio.now) * 1000;
      scheduling.notes++;
      scheduling.lastSlackMs = slack;
      if (slack < scheduling.minSlackMs) scheduling.minSlackMs = slack;
      if (slack < 0) scheduling.late++;
      audio.organismNote(e.reed, e.energy, when, e.holdTicks / TICK_HZ / rate);
    } else if (e.type === 'impulse' && e.source === 'human') {
      // Live presses were already sounded at the moment of touch; these are replayed ones.
      if (e.kind === 'onset' && !humanVoices.has(e.ref)) {
        humanVoices.set(-e.ref - 1, audio.humanNote(e.reed, e.energy));
      } else if (e.kind === 'release') {
        humanVoices.get(-e.ref - 1)?.release();
        humanVoices.delete(-e.ref - 1);
      }
    }
  }
}

/** Draw the instrument as the session has it now: the last minute of marks, so a moment looks as it did. */
function restoreStage(): void {
  const sim = controller.sim;
  stage.restore(
    sim.log,
    sim.tick,
    visualPolicy(),
    (reed) => sim.mapping.toSite(reed),
    (site) => sim.mapping.toReed(site),
  );
  presentation.reset();
}

/** Where along a reed a touch of this energy landed (the inverse of view/geometry.ts energyAt). */
const alongOf = (energy: number): number => Math.min(1, Math.max(0, 1 - (energy - 0.22) / 0.7));

controller.listen({
  events(events) {
    stage.ingest(events);
    sound(events);
  },
  reset(c) {
    audio?.hush();
    humanVoices.clear();
    pointer.releaseAll();
    restoreStage();
    let maxTouch = 0;
    for (const i of c.sim.inputs) maxTouch = Math.max(maxTouch, i.touch);
    pointer.reserveTouchIdsAbove(maxTouch);
  },
  mode(mode) {
    if (mode === 'paused') {
      audio?.hush();
      humanVoices.clear();
      stage.releaseTouches();
    }
    // Ending a blind session lifts the blind: the picture may now show what it withheld.
    if (stage.scene.policy !== visualPolicy()) restoreStage();
    syncMenu();
  },
});

// ------------------------------------------------------------ lifecycle ---

function startSession(request: SessionRequest): void {
  const { config, blind } = configFor(request);
  controller.begin(config, { blind });
  beganAtWall ??= performance.now() / 1000;
}

/** Begin without the "touch" gate: no user gesture, so no audio, and no waking animation. */
function startUngated(request: SessionRequest): void {
  beginButton.hidden = true;
  menuDot.hidden = false;
  beganAtWall = performance.now() / 1000 - WAKE_SECONDS;
  startSession(request);
}

/**
 * A session begun without a gesture is silent. The first real touch may
 * create the audio engine; the transport is then re-anchored because its
 * clock has just changed from the page clock to the audio clock.
 */
let audioPending = false;
async function ensureAudio(): Promise<void> {
  if (audio || audioPending || controller.mode === 'idle') return;
  audioPending = true;
  try {
    const engine = new AudioEngine(REED_COUNT);
    await engine.resume();
    audio = engine;
    controller.setRate(transport.speed);
    observatory.ghost.audioChanged();
  } catch (error) {
    console.warn('Audio unavailable; continuing silently.', error);
  } finally {
    audioPending = false;
  }
}

async function begin(): Promise<void> {
  if (!audio) {
    try {
      audio = new AudioEngine(REED_COUNT);
      await audio.resume();
    } catch (error) {
      console.warn('Audio unavailable; continuing silently.', error);
      audio = null;
    }
  }
  beginButton.classList.add('gone');
  menuDot.hidden = false;
  controller.begin(initial.config, { blind: initial.blind });
  beganAtWall = performance.now() / 1000;
  void playDemonstration();
}

/**
 * `?demo=afterimage`: after the opening touch, replay a bundled demonstration
 * instead of starting empty. Only when asked for by the address — a visitor
 * who arrives without it gets the instrument, not a film. Touching a reed at
 * any moment takes over from the recording (it branches, as any replay does).
 */
async function playDemonstration(): Promise<void> {
  const name = new URLSearchParams(location.search).get('demo');
  const entry = name ? Object.entries(DEMOS).find(([path]) => path.endsWith(`/${name}.json`)) : undefined;
  if (!entry) return;
  try {
    controller.load(parseRecording(await entry[1]()));
    controller.play();
  } catch (error) {
    console.warn('Could not open the demonstration.', error);
  }
}

beginButton.addEventListener('click', () => void begin(), { once: true });
// A button clicked with a pointer does not keep the keyboard: otherwise Space and Enter would press it again
// instead of doing what the overlay says they do. Buttons reached with Tab keep their focus and their keys.
document.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement | null)?.closest?.('button');
  if (button && event.detail > 0) button.blur();
});

function syncMenu(): void {
  const q = (action: string): HTMLButtonElement => menu.querySelector(`[data-action="${action}"]`) as HTMLButtonElement;
  q('mark').hidden = controller.mode === 'idle';
  q('end').hidden = controller.ended || controller.mode === 'idle';
  q('observatory').hidden = controller.blind;
  q('again').hidden = !controller.ended;
}

/**
 * Mark the present moment (core/marks.ts). Deliberately quiet: no text, no
 * panel; the corner dot answers once. Works in a blind session too, since a
 * mark records only that the participant noticed something, and when.
 */
function placeMark(): void {
  // In the Ghost comparison "now" is its playhead, not the paused session's.
  const ghost = observatory.ghost;
  if (!(ghost.active && ghost.ready().ok ? controller.mark(undefined, Math.round(ghost.tick())) : controller.mark())) return;
  menuDot.classList.remove('marked');
  void menuDot.offsetWidth; // restart the animation if marks come in quick succession
  menuDot.classList.add('marked');
}

menuDot.addEventListener('click', () => {
  menu.hidden = !menu.hidden;
  syncMenu();
});

menu.addEventListener('click', (event) => {
  const action = (event.target as HTMLElement).dataset.action;
  if (action === 'mark') placeMark();
  else if (action === 'end') {
    controller.end();
    if (!observatory.open) observatory.toggle();
  } else if (action === 'observatory') observatory.toggle();
  else if (action === 'again') {
    if (observatory.open) observatory.toggle();
    startSession({ ...requestFromUrl(), seed: randomSeed() });
  }
  menu.hidden = true;
});

/**
 * Keys. ⌘ / Ctrl / Alt combinations are never ours. Typing in a field is
 * never ours. Space and Enter on a focused button belong to that button.
 * Everything else is looked up in the Keylight registry, which also decides
 * whether a held key repeats.
 */
const typingIn = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};
let shiftTimer = 0;
const releaseShift = (): void => {
  window.clearTimeout(shiftTimer);
  keyOverlay.setShift(false, false);
};
window.addEventListener('keydown', (event) => {
  // Text being composed (an IME, a dead key waiting for its letter) is not a command.
  if (event.isComposing || event.key === 'Process' || event.key === 'Dead' || event.keyCode === 229) return;
  if (typingIn(event.target)) return;
  // AltGr (and Option on a Mac) is how many layouts reach punctuation: `[` is AltGr+8 on a German keyboard.
  // Windows reports AltGr as Ctrl+Alt, so it has to be recognised before those are refused.
  const altGraph = event.getModifierState('AltGraph');
  const optionOnly = event.altKey && !event.ctrlKey && !event.metaKey;
  if (event.metaKey || ((event.ctrlKey || event.altKey) && !altGraph && !optionOnly)) {
    // ⌘ / Ctrl / Alt combinations belong to the browser and the system.
    releaseShift();
    return;
  }
  if ((altGraph || optionOnly) && !keys.bindsCharacter(event.key)) {
    // …and so do these, unless what they produced is a character some command is bound to.
    releaseShift();
    return;
  }
  if (event.key === 'Shift') {
    // Holding Shift alone for a moment shows what Shift leads to. Only once the Observatory is in use:
    // the first-contact experience stays wordless.
    if (!event.repeat) {
      window.clearTimeout(shiftTimer);
      shiftTimer = window.setTimeout(() => keyOverlay.setShift(true, observatory.open || keyOverlay.pinned), 350);
    }
    return;
  }
  // A Shift released while the page was not looking never sends its key-up: believe the event.
  if (!event.shiftKey) releaseShift();
  const onButton = (event.target as HTMLElement | null)?.tagName === 'BUTTON';
  if (onButton && (event.key === ' ' || event.key === 'Enter')) return;
  const result = keys.press({ key: event.key, shift: event.shiftKey, repeat: event.repeat, code: event.code });
  if (!result.handled) return;
  event.preventDefault();
  if (!result.ran && !event.repeat) keyOverlay.say(result.reason);
});
window.addEventListener('keyup', (event) => {
  if (event.key === 'Shift') releaseShift();
  // Space on keyup would otherwise still scroll or click in some browsers.
  else if (event.key === ' ' && !typingIn(event.target) && (event.target as HTMLElement | null)?.tagName !== 'BUTTON' && keys.commandFor('Space')) event.preventDefault();
});
// Where the browser can describe the keyboard (Chromium), learn which characters sit on its unshifted layer.
// Elsewhere the registry learns from the keys actually pressed, and until then says it is assuming a US layout.
{
  const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Iterable<[string, string]>> } }).keyboard;
  void keyboard
    ?.getLayoutMap?.()
    .then((map) => keys.layout.setBaseLayer(Array.from(map, ([, character]) => character)))
    .catch(() => undefined);
}
// A modifier released while the window was elsewhere is never reported: forget it on the way out.
window.addEventListener('blur', releaseShift);

window.addEventListener('resize', () => stage.resize(dock()));

// Tab suspension: stop the clock and the sound; pick up where we left off.
let pausedByVisibility = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseShift();
    if (observatory.ghost.playing) observatory.ghost.toggle();
    pointer.releaseAll();
    if (controller.mode === 'live' || controller.mode === 'replay') {
      pausedByVisibility = true;
      controller.pause();
    }
    void audio?.suspend();
  } else {
    // Resume the clock whether or not there is audio to resume (a session
    // begun without a gesture has none), and even if resuming audio fails.
    void Promise.resolve(audio?.resume())
      .catch(() => undefined)
      .then(() => {
        if (pausedByVisibility && !document.hidden) {
          pausedByVisibility = false;
          controller.play();
        }
      });
  }
});
// iOS may suspend audio on interruption; any touch brings it back.
window.addEventListener(
  'pointerdown',
  (event) => {
    if (audio) void audio.resume();
    else if (event.isTrusted) void ensureAudio();
  },
  { passive: true },
);

// ----------------------------------------------------------------- loop ---

let lastFrame = performance.now();
let fps = 60;
let frameCount = 0;

/** Refs for the notes the Ghost comparison lends to the stage, so a release can find its onset. */
const ghostRefs = new WeakMap<object, number>();
let ghostRef = 0;
/** Measured output level, smoothed for the eye. Null without audio. */
let airLevel: number | null = null;

function paint(nowMs: number, simTick: number, tick: number, counted: boolean): void {
  const wall = nowMs / 1000;
  const wake = beganAtWall === null ? 0 : Math.min(1, (wall - beganAtWall) / WAKE_SECONDS);
  // The Ghost comparison borrows the instrument: it shows the notes being heard, at the comparison's playhead.
  const ghost = observatory.ghost.stageFrame();
  if (ghost) {
    if (ghost.reset) stage.clear();
    stage.ingest(
      ghost.events.map((e) => {
        let ref = ghostRefs.get(e.note);
        if (ref === undefined) ghostRefs.set(e.note, (ref = --ghostRef));
        const on = e.kind === 'on';
        return { type: 'impulse' as const, tick: e.tick, kind: on ? ('onset' as const) : ('release' as const), site: e.note.site, reed: e.note.reed, energy: on ? e.note.energy : 0, source: e.who === 'human' ? ('human' as const) : ('organism' as const), ref };
      }),
    );
    simTick = tick = ghost.tick;
  }
  const sim = controller.sim;
  stage.draw(
    {
      substrate: sim.substrate,
      tick,
      simTick,
      wake: wake * wake * (3 - 2 * wake),
      wallSeconds: wall,
      hoverReed,
      attentionReed: observatory.open && !ghost ? observatory.attentionReed() : null,
      level: airLevel,
      siteOfReed: (reed) => sim.mapping.toSite(reed),
    },
    nowMs,
    counted,
  );
  evalOverlay.draw(stage.layout, stage.pixelRatio);
}

/** Seconds between the audio clock and the ear, as far as it can be known, plus the person's own correction. */
function outputDelay(): number {
  return latencyOf(audio ? audio.latency : null).seconds + stage.settings.calibrationMs / 1000;
}

function presentTick(nowMs: number): number {
  const running = controller.mode === 'live' || controller.mode === 'replay';
  return presentation.update({ running, transportTick: transport.tickNow(), simTick: controller.sim.tick, rate: transport.speed, delaySeconds: audio ? outputDelay() : 0, nowMs });
}

function frame(nowMs: number): void {
  const dt = nowMs - lastFrame;
  lastFrame = nowMs;
  if (dt > 0) fps += 0.05 * (1000 / dt - fps);
  const simTick = controller.frame();
  const raw = audio ? audio.level() : null;
  airLevel = raw === null ? null : (airLevel ?? 0) + 0.35 * (Math.min(1, raw * 3.2) - (airLevel ?? 0));
  paint(nowMs, simTick, presentTick(nowMs), true);
  if (audio && frameCount % 12 === 0) audio.setWarmth(controller.mode === 'idle' ? 0 : controller.sim.substrate.totalWarmth());
  observatory.frame(fps, audio?.voiceCount ?? 0);
  keyOverlay.refresh();
  evalOverlay.refresh(nowMs);
  frameCount++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/**
 * The audio scheduler does not wait for the picture. The simulation is also
 * advanced from a timer, so the organism's notes reach the audio clock on
 * time even if a frame is slow or skipped; `controller.frame()` only ever
 * simulates the ticks that are due, so being called from two places is safe.
 * (A hidden tab is paused outright; see the visibility handler.)
 */
window.setInterval(() => {
  if (!document.hidden && (controller.mode === 'live' || controller.mode === 'replay')) controller.frame();
}, 25);

/** Everything about the picture that can be stated as fact, for the Observatory and `handshake.visual()`. */
function visualReport(): Record<string, unknown> {
  const latency = latencyOf(audio ? audio.latency : null);
  const lag = audio?.outputLag() ?? null;
  const round = (x: number, digits = 2): number => Number(x.toFixed(digits));
  const stats = stage.stats();
  return {
    ...stats,
    renderer: { ...stats.renderer, cpuMs: round(stats.renderer.cpuMs) },
    frames: { ...stats.frames, meanMs: round(stats.frames.meanMs), p95Ms: round(stats.frames.p95Ms), maxMs: round(stats.frames.maxMs), fps: round(stats.frames.fps, 1) },
    clock: {
      presentationTick: round(presentation.tick),
      simulationTick: controller.sim.tick,
      /** How far the picture runs behind the audio clock, so that it meets the sound at the ear. */
      behindAudioClockMs: round(presentation.lagTicks * (1000 / TICK_HZ) / Math.max(0.01, transport.speed), 1),
      resyncs: presentation.snaps,
      audio: audio ? (audio.ctx as AudioContext).state : 'none',
      latency: { baseMs: latency.base === null ? null : round(latency.base * 1000, 1), outputMs: latency.output === null ? null : round(latency.output * 1000, 1), usedMs: round(latency.seconds * 1000, 1), quality: latency.quality },
      /** The browser's own estimate from getOutputTimestamp, where it has one. Shown for comparison; not used. */
      outputTimestampLagMs: lag === null ? null : round(lag * 1000, 1),
      calibrationMs: stage.settings.calibrationMs,
      rate: transport.speed,
    },
    scheduling: { notes: scheduling.notes, late: scheduling.late, minSlackMs: Number.isFinite(scheduling.minSlackMs) ? round(scheduling.minSlackMs, 1) : null, lastSlackMs: round(scheduling.lastSlackMs, 1) },
    census: stage.census(presentation.tick),
  };
}

// ------------------------------------------------------------ evaluator ---

/**
 * `window.handshake`: the interface for scripted and AI evaluators (see
 * docs/evaluating.md). It draws synchronously on request, because a tab driven
 * by automation is often in the background, where animation frames stop.
 */
const evaluator = createEvalApi({
  controller,
  canvas,
  layout: () => stage.layout,
  start: (request) => startUngated(request),
  configFor: (request) => configFor(request),
  randomSeed,
  redraw() {
    paint(performance.now(), controller.sim.tick, presentTick(performance.now()), false);
    evalOverlay.refresh(Infinity);
  },
  setOverlay(on) {
    evalOverlay.setOn(on);
    stage.resize(dock());
  },
  snapshot: (maxWidth) => stage.snapshot(maxWidth),
  visual: () => visualReport(),
  showSpectrogram: (dataUrl, caption) => evalOverlay.showSpectrogram(dataUrl, caption),
  commands: () => keys.resolve(),
  ghostView: () => observatory.ghost.describe(),
});
evalOverlay.attach(evaluator);

/**
 * `?eval=1` snaps straight to a state with the overlay on, so one navigation
 * is enough for one screenshot:
 *   &fixture=<name>&t=<seconds>   open a bundled recording at a moment
 *   &play=3,5,7&listen=6          then play a phrase and let time pass
 *   &hear=10                      then render the last seconds of audio
 *   &clock=realtime               (default is the manual clock)
 * `window.handshakeReady` becomes true, and `window.handshakeBoot` holds the report.
 */
async function bootEvaluation(q: URLSearchParams): Promise<void> {
  const boot: Record<string, unknown> = {};
  try {
    evaluator.overlay(true);
    const fixture = q.get('fixture');
    if (fixture) {
      boot.state = await evaluator.load(fixture, q.has('t') ? Number(q.get('t')) : undefined);
    } else {
      const request = requestFromUrl();
      boot.state = evaluator.start({
        condition: request.condition as Condition,
        seed: q.has('seed') ? request.seed : 1,
        mapping: request.mapping,
        clock: q.get('clock') === 'realtime' ? 'realtime' : 'manual',
      });
    }
    const play = q.get('play');
    const listen = q.has('listen') ? Number(q.get('listen')) : undefined;
    if (play) {
      const reeds = play.split(/[\s,]+/).filter(Boolean).map((token) => (token === '-' ? null : Number(token)));
      boot.report = await evaluator.perturb(reeds, { listen });
    } else if (listen) {
      boot.report = await evaluator.advance(listen);
    }
    if (q.has('hear')) boot.audio = await evaluator.hear({ last: Number(q.get('hear')) || 10 });
  } catch (error) {
    boot.error = error instanceof Error ? error.message : String(error);
    console.error(error);
  }
  Object.assign(window, { handshakeBoot: boot, handshakeReady: true });
  document.documentElement.dataset.evalReady = 'true';
}

Object.assign(window, { handshake: evaluator });
{
  const q = new URLSearchParams(location.search);
  if (q.has('eval')) void bootEvaluation(q);
}

// Raw handles, for debugging. Evaluators should use `handshake`; reading these in a blind session unblinds it.
// `lab` carries the pure pieces the headless checks need, so they can run against a production build.
const lab = { Rng, AudioEngine, replay, parseRecording, recordingOf, behaviourDigest, assess, ghost: { EngineSink, GhostPlayer, runComparison, verifyComparison, VARIANTS } };
// `renderer` is the stage: the tools read its `layout`, whichever treatment is drawing.
Object.assign(window, { __handshake: { redraw: () => paint(performance.now(), controller.sim.tick, presentTick(performance.now()), false), controller, renderer: stage, stage, presentation, observatory, keys, keyOverlay, lab, voices: () => audio?.voiceCount ?? null } });
