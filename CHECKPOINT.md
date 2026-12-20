# Checkpoint

_Last updated 2026-12-19, after Afterimage (0.4.0). Earlier state is in git
history and CHANGELOG.md._

## Status

- **Published:** <https://henry-filgueiras.github.io/handshake/>, deployed by
  CI from `main` after validation. Settings → Pages → Source is *GitHub
  Actions*.
- **Simulation behaviour is unchanged** (behaviour 1, fingerprint `3b79dfeb`,
  fixtures untouched). Ordinary sessions are still written as recording
  schema 2.
- New in 0.4.0: **Afterimage** — a WebGL2 picture in which radius is time
  (future inside the ring, present on the reeds, past beyond), fed by a
  presentation layer that knows only what had happened by the tick it draws;
  a presentation clock that follows the sound to the ear; the classic picture
  kept as fallback; an Observatory **Picture** tab with the legend and
  measurements; a demonstration (`?demo=afterimage`); **Keylight** corrected
  for characters reached with Shift. Read `docs/afterimage.md` first.
- 0.3.0's Ghost Twin and Keylight are as they were (`docs/ghost-twin.md`).
- 206 Vitest tests, 143 headless browser checks (against the production build
  under `/handshake/`, with a GPU and with software WebGL as on CI), audio
  check: all passing locally.
- **Still not done: any session with a human participant, any listening, and
  now any watching** — the picture has been judged from still frames only.
  Also untested: Safari, Firefox, a physical phone, a headed browser on a
  display. See `docs/limitations.md`.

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

0. **Watch the demonstration with sound** (`…/handshake/?demo=afterimage`),
   then play. Things only an eye can settle: whether the trail (half-life
   0.42 s) smears or sings; whether the fringes are legible or busy; whether
   the picture and the sound meet (Picture tab → *picture later by*); whether
   seeing an answer coming spoils the encounter (if so, the default policy
   should become `experimental` — one line in `DEFAULT_SETTINGS`). Then open
   the Picture tab on a phone and in Safari and write down what it reports.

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

## If you change the picture

- A renderer reads the `Scene` and nothing else. Do not hand it the
  controller, the counterpart or the log.
- Anything derived from a trace must be dropped in `Scene.ingest` under the
  `experimental` policy, not hidden at draw time. `tests/present.test.ts`
  ("the experimental policy") and the blind browser check guard it.
- A new fact needs the tick it became true. If a frame at *t* would differ
  depending on events after *t*, the prefix test fails — that is the test
  doing its job.
- Visual variation comes from `vhash(ids…)`. Never `Math.random`, never a
  simulation stream (tested).
- If the audio envelopes change, change `src/present/envelope.ts` to match:
  nothing checks that they agree.
- A new mapping goes in three places: `display.ts`, the legend in
  `src/observatory/picture.ts`, and the table in `docs/afterimage.md`. If it
  corresponds to nothing, list it under embellishment.
- Software WebGL makes the default picture *classic*; tests that need
  Afterimage ask for it by address (`?renderer=afterimage&quality=low`).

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
