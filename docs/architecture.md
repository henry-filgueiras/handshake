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

- **Renderer** — Canvas 2D with additive blending. Keeps only presentation
  state derived from events. See the header of `src/view/renderer.ts` for what
  each visual element means; each one corresponds to something causal.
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

## Adding another counterpart

Implement `Counterpart` (`src/agents/types.ts`): `step(observation)` returning
motor commands and trace records, and `snapshot()`. Register it in
`src/agents/factory.ts` and `CounterpartSpec`. Nothing else needs to know. A
remote or learned model would fit behind the same interface provided it
answers within a tick or buffers its commands; determinism would then depend
on recording its outputs (the yoked counterpart is the template for that).

## Dependencies

Runtime: none. Development: TypeScript, Vite, Vitest, tsx, playwright-core
(drives a locally installed Chrome for browser checks). No framework: the UI
is one canvas and one diagnostic panel, and a framework would have been the
largest thing in the project.
