# Architecture

## Shape

```
 pointer ──► PointerInput ──► SessionController ──► Simulation.enqueue()
                                   │  ▲
              Transport (audio     │  │ step() once per logical tick
              clock ↔ ticks)       ▼  │
                               Simulation
                     ┌────────────┼──────────────┐
                 Substrate   FrameMapping    Counterpart  (passive | echo | yoked | adaptive)
                     │                           ▲   │
                     └── Observation (no source) ┘   └─► MotorCommand (≥ 12 ticks ahead)
                                   │
                         SimEvent[]  (impulses, commands, traces)
                    ┌──────────────┼────────────────┐
                Renderer       AudioEngine       Observatory
```

Three layers, with one-way dependencies:

1. **Simulation** (`src/core`, `src/agents`) — pure, deterministic, no DOM, no
   clock, no `Math.random`. Runs identically in Node and the browser.
2. **Session control** (`src/app`) — decides *when* the simulation steps and
   where input comes from (live, a recording, nowhere).
3. **Presentation** (`src/view`, `src/audio`, `src/observatory`) — consumes
   events and substrate fields; writes back only through the controller.

## Invariants

- **Time is ticks.** 100 logical ticks per second. `Simulation.step()` is the
  only thing that advances time. Wall time meets tick time in exactly one
  place, `Transport`, which is driven by the audio clock.
- **Randomness is seeded and forked.** One seed in `SimConfig`; each subsystem
  draws from its own forked stream so changes in one do not shift another.
- **A recording is causes, not effects.** `Recording` = config + seed + the
  human's timestamped inputs + a digest of the behaviour they produced.
  Replaying regenerates every organism decision and trace. The digest lets a
  replay prove it reproduced the original. Branching is replaying to a tick
  and then feeding different inputs.
- **Parsing is not compatibility.** A recording names its file schema, the
  simulation that made it (`sim`: behaviour version + parameter fingerprint)
  and the build (`build`: release + commit). Only the simulation identity and
  the digest bear on whether a replay means what the recording meant
  (`src/core/identity.ts`, `provenance.ts`; ADR 0009).
- **Simulations are isolated.** Each owns a frozen copy of its config, its
  own substrate, counterpart and forked random streams; tuning tables are
  frozen; nothing in `src/core` or `src/agents` is module-level mutable
  state. Any number can run in one process, interleaved, without affecting
  one another (tested).
- **Annotations are not inputs.** Marks are held by the controller and the
  recording, never by the simulation, and are outside the digest.
- **The counterpart sees only the substrate.** `Observation` carries impulses
  as `{site, energy, kind}` with no source, plus the activation and warmth
  fields. Telling its own impulses from the other's is its problem
  (`SelfMonitor`: efference copy). It never receives reeds, pointer positions,
  pitches, UI state or labels.
- **Motor commitment.** A command must be issued ≥ 12 ticks before it takes
  effect and cannot be recalled. This gives the organism a real
  commitment horizon, gives the renderer its anticipatory filament, and lets
  the audio engine schedule the organism's notes on the audio clock instead
  of at frame boundaries.
- **Traces are testimony.** The organism emits a typed `TraceRecord` at the
  moment of each computation (percept, phrase, interpretation, frame update,
  decision with all options, expectation, outcome, yield). The observatory
  renders those records and the event log. It contains no logic that explains
  behaviour after the fact.
- **Tuning lives in one file.** `src/agents/adaptive/params.ts`, each constant
  with its reason.

## The two frames

`FrameMapping` is a bijection between reeds (screen/pitch order) and sites
(substrate adjacency). `HumanInput` is recorded in reeds; `Simulation`
translates to sites on the way in and annotates events with both on the way
out. `identity`, `mirror` and `scatter` are provided. Under `scatter`,
neighbouring reeds are distant sites: the substrate's ripple jumps around the
ring for the human, and a scale run is a jagged figure to the organism —
without either party's machinery changing. A test feeds the same *site*
sequence through two mappings and requires byte-identical organism behaviour.

## Session control

`SessionController` has four modes: `idle`, `live`, `replay`, `paused`.
`seek(tick)` rebuilds the simulation from the source recording (a few
milliseconds per simulated minute). Touching the instrument during `replay`
branches. Ending a session freezes it and lifts the blind. If the page stalls
for more than 30 ticks (tab hidden, long GC), time is dropped rather than
simulated in a burst; hiding the tab pauses explicitly and suspends audio.

Human notes sound at the moment of touch (not when the simulation processes
them) so the instrument feels immediate; the simulation timestamps the input
at the next tick (≤ 10 ms later). Replayed human notes sound when their tick is
simulated.

## Presentation

- **Scene** (`src/present/scene.ts`) — the only thing a picture reads: a
  projection of the event log in which every fact carries the tick it became
  true. A frame for tick *t* uses facts ≤ *t*. Built under a policy
  (`theatrical` reads traces; `experimental` reads impulses and commands
  only, and is forced while blind — ADR 0015).
- **PresentationClock** (`src/present/clock.ts`) — which tick to show: the
  audio clock less the reported output latency and a manual correction while
  time runs; the simulation's tick exactly while it does not.
- **Stage** (`src/view/stage.ts`) — owns the canvases, the settings, the
  choice of treatment and quality, fallbacks, and frame statistics.
- **Afterimage** (`src/view/afterimage/`) — `DisplayList` (pure: scene + tick
  → typed arrays of primitives, testable in Node) and `AfterimageRenderer`
  (WebGL2: wave field, instanced geometry, feedback trail, bloom, composite).
  `docs/afterimage.md` has the vocabulary, the timing and the limits.
- **Renderer** (`src/view/renderer.ts`) — the 0.3 Canvas 2D picture, kept as
  the fallback and as a control: same events, no traces.
- The simulation is pumped from a 25 ms timer as well as from animation
  frames, so the picture can never starve audio scheduling.
- **AudioEngine** — owns its `AudioContext` and every node. Two voices on the
  same just-intoned scale, one generated reverb, one limiter, a drone that
  follows substrate warmth. Accepts an `OfflineAudioContext` for level checks.
- **Observatory** — `LogIndex` (incremental index over the event log),
  `Timeline`, `inspector` (the six questions), panels built from the
  counterpart's `snapshot()`.

## Evaluator tooling

`src/eval/` is a fourth consumer alongside renderer, audio and observatory. It
adds two controller operations — `inject` (timestamped input through the same
queue as the pointer) and `advanceManual` (many ticks at once while paused) —
and otherwise only reads. Observable metrics read impulses only; reports copy
trace records; `probe` replays the current recording into throwaway
simulations. See `docs/evaluating.md`.

## Ghost Twin and Keylight

```
 src/agents/interventions.ts   switches that hold one mechanism still; the named variants
 src/eval/twins.ts             independent replays of one recording; landmarks, matching, attribution   (pure)
 src/eval/counterfactual.ts    one recorded decision recomputed from its trace                          (pure)
 src/eval/comparison.ts        run + export as a recipe + verify                                        (pure)
 src/ghost/player.ts           synchronized playback of precomputed notes; holds no simulation          (pure; mock-clock tested)
 src/ghost/engineSink.ts       the player's sound: the instrument's voices through per-twin buses
 src/ghost/view.ts             the comparison surface, a second view of the Observatory panel
 src/keys/keylight.ts          keyboard command registry: one availability model                        (pure)
 src/keys/overlay.ts           draws what the registry reports
 src/app/commands.ts           the page's commands
```

- A twin is an ordinary `Simulation` whose counterpart config carries
  `interventions`. Twins share nothing; the comparison reads their logs.
- The organism is not duplicated: each switch is a guard where a mechanism
  writes state (ADR 0013). With none set, behaviour is unchanged, and the
  fingerprint test enforces it.
- The player is given finished note lists. Seeking, looping and switching
  cannot reach a simulation, and "what is heard" is bus levels only.
- While the Ghost view is open the session controller is paused and the
  instrument is lent to the comparison (`GhostView.stageFrame()`); leaving
  redraws it from the session's own log without touching the session.
- Keys go through `Keylight.press`; buttons in the Ghost bar go through
  `Keylight.invoke`. Nothing else handles `keydown`.

## Identity, compatibility and archives

```
 src/core/identity.ts     SIM_BEHAVIOUR_VERSION, parameter fingerprint, build identity
 src/core/fingerprint.ts  the reference battery → behaviour fingerprint
 src/core/manifest.ts     per behaviour version: params, fingerprint, fixture digests (test-enforced)
 src/core/recording.ts    schema 2 (3 with interventions), strict import, replay
 src/core/provenance.ts   assess(recording) → reproduced | legacy-… | sim-mismatch… | digest-mismatch
 src/core/marks.ts        bookmarks with notes
 src/eval/audit.ts        the audit export (recording + regenerated + derived)
 tools/verify.ts          the same from the shell
```

`SessionController` holds `annotations` and, for a recording opened from
outside, `provenance` (computed once on load by a full replay). The
observatory and evaluator API display both; neither is visible to the
simulation. Formats and the recovery procedure: `docs/recordings.md`.

## Build and deployment

`npm run validate` = type check → tests → fixture verification → production
build → browser checks against `dist/` served under `/handshake/` → audio
check. CI runs the same and deploys `main` to GitHub Pages from the tested
build (ADR 0008). The build has a relative base and carries its version and
commit (`__HANDSHAKE_BUILD__`).

## Adding another counterpart

Implement `Counterpart` (`src/agents/types.ts`): `step(observation)` returning
motor commands and trace records, and `snapshot()`. Register it in
`src/agents/factory.ts` and `CounterpartSpec`. Nothing else needs to know. A
remote or learned model would fit behind the same interface provided it
answers within a tick or buffers its commands; determinism would then depend
on recording its outputs (the yoked counterpart is the template for that).

## Dependencies

Runtime: none. Development: TypeScript, Vite, Vitest, tsx, playwright-core
(drives its own Chromium for browser checks; `npm run browser:install`). No framework: the UI
is one canvas and one diagnostic panel, and a framework would have been the
largest thing in the project.
