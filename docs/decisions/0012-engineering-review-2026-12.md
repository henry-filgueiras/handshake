# 0012 — Engineering review before counterfactual work

_2026-12-19. A focused review of the implementation ahead of running several
simulations against one input stream. What was found, what was fixed, what
was left and why. Nothing here changed simulation behaviour: the behaviour
fingerprint and all three fixture digests are as before._

## Verified sound (and now guarded by tests)

- **No shared mutable state between simulations.** No module-level counter,
  cache or id generator exists in `src/core` or `src/agents`; every id is an
  instance field; each `Simulation` builds its own `Rng` from its own seed
  and forks it per subsystem. Tests: two same-seed simulations stepped in
  uneven interleaving are byte-identical to each other and to a solo run; six
  different simulations (seeds, mappings, all four counterparts) fed one
  input stream tick-by-tick each match their solo run.
- **No clock, DOM or `Math.random` in the simulation.** Wall time enters only
  through `Transport`.
- **Observers do not write.** Renderer, timeline, overlay, metrics, reports,
  probes and audits only read. Test: a session during which every one of them
  runs constantly — and the snapshot it is handed is deliberately scribbled
  on — produces a byte-identical log, including traces. Browser check: the
  same evaluator script with the observatory open on every tab gives
  identical reports.
- **Evaluator tools record what they do.** Injected input passes through the
  same queue and the same recording as a pointer's.

## Fixed

| Problem | Fix |
|---|---|
| `Simulation` kept the caller's config object; every replay of one recording shared it (and a yoked script) by reference | private, deep-frozen copy at construction |
| Tuning tables were `as const` only — mutable at run time and shared by every organism in the process | frozen for real (`params.ts`, `DEFAULT_SUBSTRATE`) |
| `parseRecording` checked four fields and cast the rest: unknown mapping → silently `scatter`; unknown counterpart → crash later; huge `endTick` → hung tab | full validation with limits; object rebuilt from known fields (ADR 0010) |
| After the tab was hidden and shown, a session with no audio (begun without a gesture, or audio unavailable) stayed paused forever: `audio?.resume().then(…)` never ran | resume the clock whether or not there is audio, and even if resuming audio fails |
| Polyphony cap did nothing in a burst: the same already-fading voice was "stolen" again for every overflow | steal the oldest voice not already being stolen |
| In an offline render (`hear`, audio check) the cap silenced early notes outright once more than 28 had been scheduled, because the offline clock has not started when notes are queued | no cap offline |
| Reverb and breath noise used `Math.random`: every offline measurement measured a different signal | seeded texture noise (audio only). Two runs of the audio check are now identical |
| `attentionReed()` took a full organism snapshot (copying all memory) every animation frame while the observatory was open | at most one per tick |
| A cancelled touch on the timeline left a drag in progress | `pointercancel` / `lostpointercapture` |
| Recordings of another instrument size would misdraw (renderer, timeline and audio are sized once) | refused on load with a message; still verifiable from the shell |
| Browser checks imported `/src/*.ts` in the page and required installed Chrome and a dev server | ADR 0008 |
| `vite.config.ts` hid a type mismatch behind `as never` | `defineConfig` from `vitest/config` |
| `npm run build` type-checked as well, duplicating CI's type check | `build` only builds; `validate` runs each check once |
| Export revoked its object URL in the same turn as the click | revoked later |
| No reduced-motion handling for the opening affordance; no focus ring on the menu | added |

## Found and deliberately not fixed

**A learning bug in the organism (behavioural — do not fix casually).**
`organism.ts`, in `closeOtherPhrase`: `pending` is captured, then
`finishPlan(tick, 'yielded')` may clear `this.awaiting` when the abandoned
plan had played nothing, but the stale `pending` still reaches
`resolveReply`. The policy is then rewarded for a phrase it never played,
and the outcome trace carries `latencyTicks: -Infinity` with no matching
`expect` record. Reproduced: 5 of 972 outcomes across 24 three-minute
sessions with interrupting or wandering participants; 0 in the three
fixtures. Fixing it changes behaviour, so it needs a behaviour-version bump,
regenerated fixtures and a look at whether the experiments in
docs/experiments.md move. It is recorded in docs/limitations.md; audit
exports write the value as the string `"-Infinity"` rather than `null`.

**Cross-engine determinism rests on `Math` functions.** `Rng.normal` (`log`,
`cos`), similarity (`log2`), frames, policy, memory and motor (`exp`, `pow`)
all feed the digest and are implementation-defined in the last bit. Not
changed: replacing them would itself change behaviour. Instead it is now
*testable* (self-check in any browser) and *diagnosable* (recordings name
their engine). Chromium on macOS and Linux and Node 26 agree; Safari and
Firefox are untested.

**The event log grows without bound** (`sim.log`, `sim.inputs`, `LogIndex`):
roughly 800–900 events per minute, most of them 4 Hz state samples. Fine for
sessions of tens of minutes. A cap would have to decide what a seek, an
audit or the observatory may no longer see; that is a design decision, not a
fix.

**The evaluation overlay rescans the whole log** four times a second
(`observe` is quadratic in phrases). Only when the overlay is on. Left;
would be solved by the same windowing as the log.

**Tuning parameters are module constants.** Every organism in a process has
the same parameters and the same code. Frozen now, so twins cannot interfere
— but they also cannot *differ*. This is the main prerequisite for the next
commission; see "Readiness" in CHECKPOINT.md.

**`Counterpart.snapshot()` returns `unknown`**, so the observatory casts to
`Partial<AdaptiveSnapshot>`. A discriminated union of snapshots would be
better; left because comparable snapshots across twins should shape it.

**A second `down` for a touch id already held** leaves the first site held
(`simulation.ts`). Unreachable from the pointer layer (fresh id per press);
reachable from hand-written input. Changing it changes behaviour for such
input.

**Smaller things left alone.** The reed count 21 is stated in `main.ts`,
`substrate.ts` and the experiment harness; reed geometry is re-derived in
three tool scripts; `renderer.ts` inverts `energyAt` by hand (and is off for
glides); panel breakpoints are 899/900 px in different places; colours are
repeated across renderer, timeline and overlay. The yoke fixture is bundled
twice-referenced, hence a Vite chunking notice at build. `user-scalable=no`
stays: pinch-zoom would fight the instrument.

## Not reviewed

Musical or visual quality; real devices; Safari and Firefox; behaviour under
memory pressure in hour-long sessions.
