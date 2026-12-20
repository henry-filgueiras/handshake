# Checkpoint

_Last updated 2026-12-19, after the publication and foundations pass (0.2.0).
Earlier state is in git history and CHANGELOG.md._

## Status

- **Published:** <https://henry-filgueiras.github.io/handshake/>, deployed by
  CI from `main` after validation. Settings → Pages → Source is *GitHub
  Actions*.
- Instrument, four counterparts, adaptive organism, observatory, evaluator
  tooling: as at 0.1.0. **Simulation behaviour is unchanged** (behaviour 1,
  fingerprint `3b79dfeb`, fixtures untouched).
- New in 0.2.0: CI + Pages; simulation/build identity in recordings and a
  compatibility assessment on import; marks; audit export; strict import
  validation; isolation and observer tests; `npm run verify`.
- 120 Vitest tests, 78 headless browser checks (against the production build
  under `/handshake/`, and against the live site), audio headroom check: all
  passing locally and in CI.
- **Still not done: any session with a human participant, and any
  listening.** Also untested: Safari, Firefox, a physical phone. See
  `docs/limitations.md`.

## Launch

```sh
npm ci && npm run dev           # http://localhost:5173
npm run validate                # what CI runs (needs `npm run browser:install` once)
npm run verify -- file.json     # is this recording reproduced by this checkout?
npm run experiments             # multi-seed behavioural report
```

## If you change simulation behaviour

`npm test` will fail in `tests/identity.test.ts` — that is the alarm, and it
tells you what to do. In short:

1. If you did not mean to change behaviour, undo the change.
2. If you did: bump `SIM_BEHAVIOUR_VERSION` (`src/core/identity.ts`); add a
   **new** entry to `src/core/manifest.ts` with the values from
   `npm run sim:identity`; `npm run fixtures` and put the new fixture digests
   in that entry; write what changed and why in `CHANGELOG.md` and
   `docs/observations.md`. Never edit an existing manifest entry.
3. Recordings made before the bump then import as `sim-mismatch` and are
   recovered from their commit (`docs/recordings.md`).

Changing tuning in `params.ts` is a behaviour change (the parameter
fingerprint moves by itself; the version must still be bumped). Changing the
renderer, audio, observatory or tools is not, and needs none of this.

## If you change the recording file layout

Bump `RECORDING_VERSION`, keep reading the old versions
(`SUPPORTED_RECORDING_VERSIONS`), extend `parseRecording`'s validation, and
update `docs/recordings.md`. This is independent of the behaviour version.

## Next things worth doing, in order

1. **Play it and listen to it.** Still the first thing. Use `M` and export an
   audit of anything interesting; that file is now enough to investigate a
   session later without this conversation.
2. Run blind sessions with a few people
   (`…/handshake/?condition=blind`); have them export their recordings.
3. Run *self-check this browser* in Safari and Firefox and on a phone, and
   record the result in `docs/limitations.md`.
4. The next commission (Ghost Twins) — see readiness below.
5. Fix the known learning bug (ADR 0012) as the first deliberate behaviour
   change: it is a small, well-understood rehearsal of the version-bump
   procedure.
6. Ideas parked on purpose: `docs/observations.md` § "Left unimplemented".

## Readiness for counterfactual twins

*Running several versions of the organism against the same recorded
participant input, with independently controlled learning mechanisms and
comparable decision traces.*

**In place and tested**

- Simulations are independent: own frozen config, own substrate, own forked
  RNG streams, no module-level mutable state. Six simulations stepped
  tick-by-tick on one input stream each match their solo run; two same-seed
  simulations interleaved unevenly are byte-identical.
- Observation is side-effect free, including careless consumers of
  `snapshot()`.
- Marks and annotations are outside the simulation.
- An input stream is already a first-class object (`Recording.inputs`), and
  `replay`/`runProbe` already drive throwaway simulations from one.
- Identity exists to *name* a variant: a twin's results can state exactly
  which behaviour and parameters produced them.
- Replay is cheap (the seven-session fingerprint battery, 15 simulated
  minutes, takes ~50 ms), so many twins per session is affordable.

**What the next commission must build — none of it exists**

1. **Per-instance parameters and mechanism switches.** The organism reads
   tuning from module constants (`params.ts`), so every organism in a process
   is the same organism. "Independently controlled learning" needs a params
   object (and flags such as *policy learning off*, *no habituation*)
   threaded through `AdaptiveOrganism` and its parts, selected by
   `CounterpartSpec`, and included in the recording's config. This is the
   largest single piece. It must be done without changing default behaviour
   (the fingerprint test will say so), and `sim.params` must become
   per-config rather than per-build.
2. **The coupling problem is conceptual, not technical.** The recorded human
   was responding to the *original* organism. A twin that answers differently
   is hearing a participant who is no longer answering *it* — from the first
   divergent note, the twin's "conversation" is with a recording. Reply
   timing, overlap and frame beliefs in the twin are then about a
   non-contingent partner (this is exactly the yoked control, inverted).
   Decide beforehand which comparisons survive this: divergence time and the
   first differing decision are sound; anything downstream of long divergence
   is not evidence about the participant.
3. **Shared randomness.** Twins should share seeds so that they differ only
   by the manipulated mechanism — but a mechanism that consumes random draws
   shifts every later draw in its stream. Streams are forked per subsystem
   (good); within a subsystem a disabled mechanism must still consume its
   draws, or draws must be keyed by decision rather than drawn in sequence.
4. **Comparable traces.** Decision ids are per-instance counters; phrase and
   motif ids likewise. Aligning twins needs a key that survives divergence
   (tick + triggering phrase) and a defined "first divergence".
   `Counterpart.snapshot()` is `unknown`; a typed, diffable snapshot is
   needed.
5. **A host.** `SessionController` owns exactly one `Simulation`, and the
   observatory, renderer and audio assume it. Twins need a small ensemble
   runner (pure, in `src/core` or `src/eval`) and a decision about which one
   is heard and drawn.
6. **Memory.** Each twin keeps a full event log; N twins of a long session
   multiply the log-growth limitation. Twins probably want the audit's trace
   levels, not full logs.
7. **Fix the learning bug first** (ADR 0012), or every twin comparison
   inherits a known artefact in exactly the mechanism being compared.

**Assessment.** The substrate for the experiment — determinism, isolation,
identity, non-interfering observation, archives — is ready and guarded by
tests. The organism is not yet *parameterisable*, and that refactor (item 1)
plus the methodological decision in item 2 are the real work. Suggested
order: bug fix with a behaviour bump → params injection with behaviour
unchanged → ensemble runner and divergence alignment → presentation.

## Context that is easy to lose

- All organism tuning constants live in `src/agents/adaptive/params.ts`
  (frozen at run time).
- The organism is given impulses without a source; self/other is by efference
  copy (`SelfMonitor`). Keep it that way — `tests/organism.test.ts`
  ("independent perceptual frames") guards it.
- Trace records are emitted at decision time and rendered verbatim. Do not add
  explanation logic to the observatory.
- `window.handshake` is the evaluator API (stable, JSON, respects blind mode);
  `window.__handshake` is raw handles for debugging and unblinds a blind
  session. `__handshake.lab` exists so headless checks can run against a
  production build.
- Observable statistics (`src/eval/metrics.ts`) must never read trace records;
  `tests/eval.test.ts` guards it.
- Observed correlation is not contingency: a replay scores 0.61 against a
  participant who waits for it. Use `probe` (intervention) for cause.
- `bookmark`/`goto` (evaluator, in-memory state) and `mark`/`gotoMark`
  (persistent annotations) are different things on purpose (ADR 0011).
- The fixtures are schema 1 on purpose: they are the living test of the
  legacy path. Do not "upgrade" them.
- A digest that reproduces proves the notes; it does not prove the traces.
