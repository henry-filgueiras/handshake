# Checkpoint

_Last updated 2026-12-19, after Ghost Twin and Keylight (0.3.0). Earlier state
is in git history and CHANGELOG.md._

## Status

- **Published:** <https://henry-filgueiras.github.io/handshake/>, deployed by
  CI from `main` after validation. Settings → Pages → Source is *GitHub
  Actions*.
- **Simulation behaviour is unchanged** (behaviour 1, fingerprint `3b79dfeb`,
  fixtures untouched). Ordinary sessions are still written as recording
  schema 2.
- New in 0.3.0: **Ghost Twin** — interventions on the organism, independent
  twins of a recording, divergence landmarks, the local decision
  counterfactual, an audible and visual comparison in the Observatory (`G`),
  comparison export; **Keylight** — one registry of keyboard commands behind
  dispatch, an overlay (`?`) and `handshake.commands()`.
  Read `docs/ghost-twin.md` first: it has the semantics, the results and the
  limits.
- 178 Vitest tests, 120 headless browser checks (against the production build
  under `/handshake/`, and against the live site), audio check including the
  Ghost modes: all passing locally and in CI.
- **Still not done: any session with a human participant, and any
  listening** — and so no Ghost comparison of a person's recording, which is
  what the feature is for. Also untested: Safari, Firefox, a physical phone.
  See `docs/limitations.md`.

## Launch

```sh
npm ci && npm run dev           # http://localhost:5173
npm run validate                # what CI runs (needs `npm run browser:install` once)
npm run verify -- file.json     # is this recording reproduced by this checkout?
npm run experiments             # multi-seed behavioural report
npm run ghost -- file.json      # Ghost Twin on a recording: every variant, as text (--list, --out, --verify)
npm run ghost:experiments       # the Ghost Twin acceptance report (594 comparisons, ~5 s)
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
(Schema 3 exists only for a counterpart with interventions and is written
only then; do not make ordinary sessions schema 3.)

## If you add an intervention or a keyboard command

- **Intervention:** a flag in `Interventions` with its sentence in
  `FLAG_SEMANTICS`, one guard where the mechanism writes its state, and a
  case in `tests/ghost.test.ts` § acceptance 4 showing it holds that state
  and nothing else. The fingerprint test must still pass untouched: with no
  flag set, nothing may change. If it should be offered in the interface, add
  a `Variant` with `changes` / `retains` / `coupled` and a colour in
  `GHOST_COLOURS`.
- **Command:** one entry in `src/app/commands.ts`. It then appears in the
  overlay and `handshake.commands()` and is covered by the agreement checks.
  Do not add a `keydown` listener anywhere else. Nothing in the `play`
  context may read the counterpart (blind sessions).

## Next things worth doing, in order

1. **Play it, then open Ghost twin on your own session and listen.** This is
   now the first thing twice over: nobody has heard the instrument, and
   nobody has heard a twin. Press `M` at moments that felt like something;
   the Marks tab of the Ghost view shows what each twin did around them.
   Export the comparison of anything interesting.
2. Run blind sessions with a few people
   (`…/handshake/?condition=blind`); have them export their recordings; run
   `npm run ghost` on each. A person who responds differently to different
   things should differentiate strategy values far more than the scripted
   participants do — the modest effect measured so far may be a property of
   the scripts.
3. Run *self-check this browser* in Safari and Firefox and on a phone, and
   record the result in `docs/limitations.md`.
4. Fix the known learning bug (ADR 0012) as the first deliberate behaviour
   change. It is in the mechanism Ghost Twin compares, so it now matters
   more; every twin shares it, which is why it was not fixed inside this
   feature.
5. Ideas parked on purpose: `docs/observations.md` § "Left unimplemented".

## Ghost Twin: what exists, what is owed

**Exists and is tested:** `docs/ghost-twin.md`; ADR 0013; ADR 0014.

**Technical debt and known gaps**

- **Twins are recomputed synchronously on the main thread** whenever the
  source or the selection changes (a few milliseconds per twin per simulated
  minute on a laptop). A very long session with four twins will stall a frame or
  several. A worker would fix it; nothing needs it yet.
- **Each twin keeps a full event log** for the Observatory's inspector. Four
  twins of an hour-long session multiply the log-growth limitation.
- **The Ghost view regenerates its HTML wholesale** when something changes
  (as the rest of the Observatory does). Open `<details>` and text selection
  in the body are lost on a re-render.
- **`src/ghost/view.ts` is one 1,200-line file** mixing layout, canvas drawing
  and text. It should be split (lanes canvas / panels) before it grows.
- **Voice count.** Every twin sounds all the time, mostly at zero level, so
  that switching is seamless: up to five performances' worth of oscillators.
  Measured safe for level; CPU on a phone is unmeasured. The limit is raised
  to 96 voices while the view is open.
- **Reverb tails survive a seek** (the voices are faded, the room rings on).
  Deliberate, but unjudged by ear.
- **A recording of a twin as a source.** A schema-3 recording (its
  counterpart already intervened) can be loaded and compared; "Original"
  then means "unswitched", not "what was met". The source badge says so, but
  the recorded counterpart itself is not offered as a lane.
- **Only the first divergence is attributed.** Later ones are listed as
  passages, without cause — by design (see the randomness section), but a
  per-decision "same draw?" marker along the lanes would be honest and cheap.
- **Per-instance tuning does not exist.** Interventions hold mechanisms; they
  do not re-tune them. Comparing differently *tuned* organisms still needs
  the parameter object described in earlier checkpoints.
- **Keylight has no persistence and no rebinding**, on purpose (ADR 0014).
  The pinned state is forgotten on reload.
- **Mobile layout of the Ghost view** is the Observatory's small-screen sheet
  with the lanes inside it. It works in emulation; nobody has used it.
- `specimens/` are not in `npm run verify:fixtures`; `tests/ghost.test.ts`
  replays them instead.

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
- Ghost Twin's two answers must stay separate in code and on screen:
  alternate histories (`eval/twins.ts`) and the local decision counterfactual
  (`eval/counterfactual.ts`). Neither says what the participant would have
  done.
- Never compare a twin's reward, reply rate or "success" with the
  original's: the dice-only control shows an open-loop artefact as large as
  the effect of freezing the policy (`docs/ghost-twin.md`, finding 4).
- The Ghost player holds finished note lists and no simulation. Keep it so.
- `bookmark`/`goto` (evaluator, in-memory state) and `mark`/`gotoMark`
  (persistent annotations) are different things on purpose (ADR 0011).
- The fixtures are schema 1 on purpose: they are the living test of the
  legacy path. Do not "upgrade" them.
- A digest that reproduces proves the notes; it does not prove the traces.
