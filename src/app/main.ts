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
import { Observatory } from '../observatory/observatory';
import { PointerInput } from '../view/pointer';
import { Renderer } from '../view/renderer';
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
const renderer = new Renderer(canvas, REED_COUNT);
const humanVoices = new Map<number, VoiceHandle>();
let hoverReed: number | null = null;
let beganAtWall: number | null = null;

const evalOverlay = new EvalOverlay($('eval'), controller, canvas);
/** Space the instrument leaves free on the right for whichever panel is open. */
const dock = (): number => Math.max(observatory.dockWidth(), evalOverlay.dockWidth());

const observatory: Observatory = new Observatory($('observatory'), controller, () => renderer.resize(dock()), {
  begin: (request: SessionRequest) => startSession(request),
  blindConditions: BLIND_CONDITIONS,
});

// ---------------------------------------------------------------- input ---

const pointer = new PointerInput(canvas, () => renderer.layout, {
  down(touch, reed, energy) {
    if (!controller.down(touch, reed, energy)) {
      // On an evaluator's manual clock a click is a note followed by a step of time.
      if (evaluator.engaged && evaluator.clock === 'manual') evaluator.tap(reed, energy);
      return;
    }
    if (audio) humanVoices.set(touch, audio.humanNote(reed, energy));
  },
  up(touch) {
    controller.up(touch);
    humanVoices.get(touch)?.release();
    humanVoices.delete(touch);
  },
  hover(hit) {
    hoverReed = hit ? hit.reed : null;
  },
});

// ------------------------------------------------------------ listeners ---

function sound(events: readonly SimEvent[]): void {
  // Fast-forwarded time (an evaluator's manual clock) is not heard.
  if (!audio || controller.fastForward) return;
  const rate = transport.speed;
  for (const e of events) {
    if (e.type === 'command') {
      audio.organismNote(e.reed, e.energy, transport.timeOf(e.atTick), e.holdTicks / TICK_HZ / rate);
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

controller.listen({
  events(events) {
    renderer.ingest(events);
    sound(events);
  },
  reset(c) {
    audio?.hush();
    humanVoices.clear();
    pointer.releaseAll();
    renderer.reset();
    renderer.siteOfReed = (reed) => c.sim.mapping.toSite(reed);
    // Restore the last minute of marks so a sought-to moment looks as it did.
    const from = c.sim.tick - 60 * TICK_HZ;
    renderer.ingest(
      c.sim.log.filter((e) => e.tick >= from && e.type === 'impulse'),
      true,
    );
    let maxTouch = 0;
    for (const i of c.sim.inputs) maxTouch = Math.max(maxTouch, i.touch);
    pointer.reserveTouchIdsAbove(maxTouch);
  },
  mode(mode) {
    if (mode === 'paused') {
      audio?.hush();
      humanVoices.clear();
    }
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
}

beginButton.addEventListener('click', () => void begin(), { once: true });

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
  if (!controller.mark()) return;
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

window.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return;
  if (event.key === 'm' || event.key === 'M') {
    if (!event.repeat) placeMark();
  } else if (event.key === 'o' || event.key === 'O' || event.key === '`') {
    if (controller.mode === 'idle') return;
    observatory.toggle();
  } else if (event.key === ' ' && observatory.open) {
    event.preventDefault();
    if (controller.mode === 'paused') controller.play();
    else controller.pause();
  } else if (event.key === 'Escape') {
    menu.hidden = true;
    if (observatory.open) observatory.toggle();
  }
});

window.addEventListener('resize', () => renderer.resize(dock()));

// Tab suspension: stop the clock and the sound; pick up where we left off.
let pausedByVisibility = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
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

function paint(nowMs: number, tick: number): void {
  const wall = nowMs / 1000;
  const wake = beganAtWall === null ? 0 : Math.min(1, (wall - beganAtWall) / WAKE_SECONDS);
  renderer.draw(controller.sim.substrate, tick, {
    wake: wake * wake * (3 - 2 * wake),
    wallSeconds: wall,
    hoverReed,
    attentionReed: observatory.open ? observatory.attentionReed() : null,
  });
  evalOverlay.draw(renderer.layout, renderer.pixelRatio);
}

function frame(nowMs: number): void {
  const dt = nowMs - lastFrame;
  lastFrame = nowMs;
  if (dt > 0) fps += 0.05 * (1000 / dt - fps);
  paint(nowMs, controller.frame());
  if (audio && frameCount % 12 === 0) audio.setWarmth(controller.mode === 'idle' ? 0 : controller.sim.substrate.totalWarmth());
  observatory.frame(fps, audio?.voiceCount ?? 0);
  evalOverlay.refresh(nowMs);
  frameCount++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ------------------------------------------------------------ evaluator ---

/**
 * `window.handshake`: the interface for scripted and AI evaluators (see
 * docs/evaluating.md). It draws synchronously on request, because a tab driven
 * by automation is often in the background, where animation frames stop.
 */
const evaluator = createEvalApi({
  controller,
  canvas,
  layout: () => renderer.layout,
  start: (request) => startUngated(request),
  configFor: (request) => configFor(request),
  randomSeed,
  redraw() {
    paint(performance.now(), controller.sim.tick);
    evalOverlay.refresh(Infinity);
  },
  setOverlay(on) {
    evalOverlay.setOn(on);
    renderer.resize(dock());
  },
  showSpectrogram: (dataUrl, caption) => evalOverlay.showSpectrogram(dataUrl, caption),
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
const lab = { Rng, AudioEngine, replay, parseRecording, recordingOf, behaviourDigest, assess };
Object.assign(window, { __handshake: { controller, renderer, observatory, lab } });
