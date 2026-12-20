# Changelog

Three numbers move independently (ADR 0009):

- **application** — this file's headings; every release, cosmetic or not
- **simulation behaviour** — bumped only when the same seed and inputs would
  produce different behaviour; decides whether old recordings still replay
- **recording schema** — bumped only when the file layout changes

## 0.3.0 — 2026-12-19

Simulation behaviour **1** (unchanged; fingerprint `3b79dfeb`, fixtures
untouched) · recording schema **2** for ordinary sessions, **3** only for a
counterpart with interventions (reads 1, 2 and 3) · comparison export
`handshake-comparison` **1** (new)

**Ghost Twin** — replay one recorded performance to differently built
counterparts, and listen. `docs/ghost-twin.md`, ADR 0013.

**Added**
- Interventions: switches that hold one adaptive mechanism of the organism at
  its starting state (strategy values, use counts, call value, conventions,
  motif store, frame belief, timing), and a dice-only control. Named variants:
  Original, Frozen policy values, No convention learning, Innate repertoire
  only, Fixed frame belief, Perpetual stranger, Same organism new dice.
- Independent twins of a recording (`src/eval/twins.ts`): landmarks for the
  first occurrence of each kind of difference, note matching, attribution of
  the first different choice, and the position of every random stream at
  every decision.
- Local decision counterfactual (`src/eval/counterfactual.ts`): one recorded
  decision recomputed with the same candidates, frame and draw.
- The Ghost comparison in the Observatory (`G`): aligned lanes, synchronized
  playback, one-at-a-time / left | right / differences-only listening, mute
  the participant, loop, jump between divergences and marks, decision
  evidence side by side, export of the comparison as a recipe.
- Keylight (`?`, ADR 0014): one registry of keyboard commands shared by
  dispatch, an on-screen overlay and `handshake.commands()`.
- Evaluator API: `variants`, `ghost`, `counterfactual`, `commands`,
  `ghostView`.
- `npm run ghost -- recording.json [--variants …] [--out …] [--verify …]`,
  `npm run ghost:experiments`, `npm run specimens`; `specimens/` (two bundled
  examples of an intervention changing nothing).
- Session view keys: `←` `→` `,` `.` `⇧←` `[` `]` `B` `F` `−` `=`.

**Changed**
- Decision traces record what every available option proposed (`detail`,
  `sites`) and the random-stream positions (`rng`). Traces are not part of
  the behavioural digest; no recording's meaning changes.
- `Rng` counts its draws. `AudioEngine` gains buses and a settable voice
  limit; the ordinary session's sound path is unchanged.
- A button clicked with a pointer no longer keeps keyboard focus (Space after
  the opening touch used to press the faded button again).
- `handshake.identity().recordingSchema` adds `writesWithInterventions`.

**Unchanged on purpose**
- The known learning bug (ADR 0012) is still present, in the Original and in
  every twin alike.

## 0.2.0 — 2026-12-19

Simulation behaviour **1** (unchanged) · recording schema **2** (reads 1 and 2)

Published at <https://henry-filgueiras.github.io/handshake/>.

**Added**
- GitHub Pages deployment and continuous integration: every push and pull
  request is type-checked, tested, built and exercised in a headless browser
  under `/handshake/`; `main` is deployed from the build that passed.
  `npm run validate` does the same locally.
- Recordings state the simulation (`sim`) and the build (`build`) that made
  them. Importing reports one of six compatibility statuses; a recording that
  does not reproduce still opens, labelled an exploratory replay.
- Behaviour fingerprint and release manifest (`src/core/manifest.ts`);
  `handshake.selfCheck()` and *self-check this browser*.
- Marks: `M` (or *mark* in the corner menu) bookmarks a moment; notes, seek,
  export and import; cited as `@m1`, `@m2`, ….
- Audit export: recording + verification + regenerated events and decision
  traces + summaries, each labelled authoritative / regenerated / derived.
- `npm run verify -- file.json [--audit out.json]`.
- Evaluator API: `mark`, `marks`, `annotate`, `unmark`, `gotoMark`,
  `exportRecording`, `importRecording`, `verify`, `identity`, `selfCheck`.
- Build identity in the observatory's Session tab.

**Changed**
- Recording schema 2 (adds `sim`, `build`, `annotations`, `meta.engine`).
  Schema 1 files load unchanged. Builds before 0.2.0 refuse schema 2 files.
- Import validates recordings strictly; malformed files are refused with a
  reason instead of misbehaving later.
- Browser checks and the audio check run against the production build with
  Playwright's Chromium; no dev server or installed Chrome needed.
- `npm run build` no longer type-checks (use `npm run typecheck` or
  `npm run validate`).
- Audio texture noise (reverb tail, breath) is seeded: the room is the same
  on every load. Levels unchanged; not separately auditioned.

**Fixed**
- A session without audio stayed paused after the tab was hidden and shown.
- The polyphony cap did not take effect in a burst of notes; offline renders
  (`hear`, audio check) silenced early notes after the 28th.
- See ADR 0012 for the full list.

**Behaviour**
- None. Behaviour fingerprint `3b79dfeb`, parameters `f8e371ce`; the three
  fixtures keep their digests and were not regenerated.

## 0.1.0 — 2026-12-19

Simulation behaviour **1** · recording schema **1**

The instrument, four counterparts, the adaptive organism, the observatory,
recordings with replay/seek/branch, behavioural experiments, evaluator
tooling. Not published. Commits `3b08b44`…`7acbe4b`; behaviour as of
`e897e7a`.
