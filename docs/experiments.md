# Experiments

How the system was probed, and what the numbers were on 2026-12-19. Reproduce
with `npm run experiments` (report) and `npm test` (assertions).

## Method

Synthetic participants (`experiments/humans.ts`) play against the simulation
in closed loop — they hear the counterpart's impulses and can react:

- **TurnTaker** — plays a phrase, waits until the counterpart has answered and
  been quiet for 0.7 s (or 4.5 s if it never answers), plays again. Can be
  told to interrupt (start as soon as the counterpart starts) for a range of
  turns, change phrase, or stop.
- **Wanderer** — random reeds at random times, deaf to the counterpart.
- **Nobody**.

Eight seeds each. These are instruments for probing dynamics. **They are not
models of people**, and nothing below says how a person would experience the
organism.

## Results

| # | Scenario | Result (8 seeds) |
|---|---|---|
| 1 | Nobody, 5 min | 14–27 organism notes in total; activity in every seed's final minutes over 10 min; belief `absent` 0.96 |
| 2 | One motif repeated, regular timing, 3 min | `alternate` 0.96 in all seeds; the motif is `saturated` after two to four hearings; replies spread over 6–8 strategies; `mirror` under 10 % of decisions; participant answered every organism phrase |
| 3 | A new random phrase every turn | `mirror` is the most frequent strategy in `novel` context in aggregate; mean reward 0.43–0.54 (lower than scenario 2's 0.57–0.60: unpredictable replies) |
| 4 | Wanderer ignoring it, 3 min | 276–310 human notes; 87–148 organism notes; `together` dominant in 8/8 (0.56–0.96); it gave way mid-phrase 8–21 times per run |
| 5 | Turn-taking → 6 interrupting turns → turn-taking | `together` belief rose from ≤ 0.09 to 0.20–0.96 during interruptions (dominant in 6/8); `alternate` recovered to ≥ 0.81 in 8/8 afterwards |
| 6 | 10 turns, then the participant leaves | 6–12 self-started phrases in the following ~4 min, first minute busiest in aggregate; 4–6 of them recalled or reprised earlier material; `absent` ≥ 0.92 |
| 7 | Motif A ×10, then motif B | B is `novel` once, `familiar` once, then `saturated` |
| 8 | Identical participant, three counterparts, 2 min | passive: 0 notes; echo: exactly the participant's notes back (99/99); adaptive: 93–110 notes, different every seed |
| 9 | A very loud six-note burst amid soft playing | 1–3 following soft notes fell below the raised threshold and were never perceived |
| 10 | 30 min of drifting motifs | organism notes: first 5 min 250–260, last 5 min 239–243; no growth, no collapse; ~0.3 µs per tick in Node |

Further assertions in `tests/behaviour.test.ts`:

- **History changes outcomes.** Same seed, same final phrase, two different
  pasts (ten turns of A vs ten of B): the choice probabilities for the final
  response differ in 8/8 seeds.
- **Not a timer.** Mean delay from the participant's last note to the
  organism's entry is more than 1.5× longer when the participant plays at a
  55-tick interval than at 18: it enters on their pulse.
- **Changed by the episode.** After scenario 5 the learned values differ from
  those of an uninterrupted session with the same seed.
- **One simulated hour** stays within every bound (stamina, memory and
  convention capacity, belief normalisation, activity within ±50 %).

Unit-level (`tests/organism.test.ts`, `tests/core.test.ts`): shape invariance
under transposition and tempo; adaptation and recovery of the hearing
threshold; mislocation only away from attention; reinforcement, eviction and
survival of consolidated motifs over a five-minute pause; frame beliefs
turning and turning back; a failing strategy being abandoned and later
forgiven; identical behaviour for identical site-level input under different
frame mappings; determinism; replay; branching; fixture digests.

## Degenerate behaviours looked for

| Looked for | Found? |
|---|---|
| Endless imitation | No. Habituation moves the context to `saturated`, where `mirror` has low value. |
| Permanent withdrawal | No. Initiative has a floor; values relax to priors; beliefs have a floor. |
| Oscillation between incompatible behaviours | Not as a stable cycle. Frame belief can swing within a few exchanges under mixed evidence (scenario 5, some seeds) — intended, but see observations. |
| Uncontrolled activity | No. Stamina bounds it; against the Wanderer it played under half as many notes as the participant. |
| Immediate convergence to a fixed point | No. Consecutive replies to an identical phrase are identical less than half the time (usually far less). |
| Adaptation that is really a timer | No. Entry time scales with the participant's tempo; initiative is a hazard, not a schedule. |
| Responses to unavailable information | Guarded structurally (the `Observation` type) and by the frame-mapping invariance test. |
| A frozen belief | **Yes, once, during development** — see observations § 1. Fixed. |

## Browser and audio checks

`npm run test:browser` — 78 checks in headless Chromium against the
production build served under `/handshake/` (28 at 0.1.0, against a dev
server): tap / hold / glide gestures, centre not playable, the organism
answers, tab suspension, resize, end → review → again, blind mode sealing and
reveal, each control condition, scatter mapping, phone-sized touch play, the
evaluator API; and since 0.2.0 build identity, browser self-check,
observatory-open-versus-closed equivalence, marks, export → import round
trips, altered and incompatible recordings, and that no request leaves the
site's path.

`npm run check:audio` renders through the real engine offline:

| Passage | Peak | RMS |
|---|---|---|
| single soft human tap | −19.0 dBFS | −32.3 |
| single loud human tap | −13.3 | −28.4 |
| single organism note | −15.7 | −32.0 |
| typical exchange | −10.2 | −25.9 |
| 10 loud held notes + 10 organism notes at once, full drone | −3.4 | −14.9 |
| fast loud glissando over all reeds, twice | −3.8 | −19.4 |
| drone alone at full warmth | −16.9 | −26.1 |

No clipped samples in any case. **This establishes headroom, not musical
quality.** (Figures from 0.1.0; since 0.2.0 the check asserts, is repeatable
run to run, and reads within 1 dB of these.)

## Acceptance experiments for 0.2.0 (2026-12-19)

| | Claim | Evidence |
|---|---|---|
| A | A clean checkout installs, validates, builds and serves | CI on a fresh Linux runner: `npm ci` → type check → tests → build → browser checks, no other setup |
| B | The production build works at `/handshake/` | browser checks run against `dist/` mounted there; a request outside the path fails the run; repeated against the live URL |
| C | An existing recording can be inspected with an honest statement of provenance | the schema-1 fixtures load as `legacy-reproduced`: "reproduced, provenance unknown" |
| D | A new recording exports, imports and verifies | browser check: export in one page, import in a fresh one → `reproduced`, same digest |
| E | An annotation survives the round trip without changing the digest | unit and browser tests: marks added, edited, removed; identical log, inputs, digest; ids and notes intact after import |
| F | Altered or incompatible metadata is identified | edited input → `digest-mismatch` + exploratory badge; other behaviour version → `sim-mismatch`; schema 99 → refused; 16 malformed files refused by name |
| G | Independent simulations with identical inputs and seeds agree, also interleaved | `tests/session.test.ts` § isolation |
| H | Diagnostic and evaluator views do not change outcomes | observer test (byte-identical log including traces); browser check with every observatory tab opened |
| I | The deployed version supports the performance surface and the evaluator entry point | the whole browser suite against `https://henry-filgueiras.github.io/handshake/` |
| J | Existing fixtures keep their meaning | not regenerated; digests pinned in the manifest; behaviour fingerprint equal on macOS, Linux and in the browser |

## Acceptance experiments for 0.3.0 — Ghost Twin and Keylight (2026-12-19)

Results, tables and their reading: `docs/ghost-twin.md` § What was found.
`npm run ghost:experiments` regenerates them (594 comparisons in about five
seconds; `-- --seeds 48` for more).

| | Claim | Evidence |
|---|---|---|
| 1 | Two unchanged originals agree completely | `tests/ghost.test.ts` § acceptance 1: identical digests and logs including traces, no landmark of any kind |
| 2 | The original twin reproduces a compatible reference recording | every bundled fixture and both specimens replay to their recorded digest; all 96 experiment sessions; `sourceCheck` is reported in the interface and the export, and a source that does not reproduce is labelled exploratory |
| 3 | Interleaving introduces no cross-contamination | twins stepped in lockstep equal each twin run alone, digests and full traces (§ acceptance 3) |
| 4 | Frozen policy values stay at baseline while other mechanisms function | § acceptance 4: every value equals its prior at every outcome and at the end, while use counts, conventions, motifs and frames all move; the same test per switch, including that each switch holds only its own state |
| 5 | An intervention that changes a decision can be inspected | local counterfactual self-check on every decision; first local flip = the twin's first different selection; browser check: `Enter` opens the decision with both twins' options and the counterfactual |
| 6 | A representative encounter with meaningful divergence | frozen policy against a turn-taker: 16/16 seeds, first choice attributable 16/16; fixture `turn-taking` at 0:41.79 (the specimen) |
| 7 | A representative encounter with little or no effect | nobody playing: conventions 0/16, strategy values 5/16; `specimens/alone.json`, `specimens/wanderer.json`; browser check that the interface says so and that the divergence keys report nowhere to go |
| 8 | Seeking, looping and switching leave no stale audio and no corrupted state | `tests/player.test.ts`: 400 random operations against a mock sink, then playback identical to a fresh player; browser: 160 rapid keys, then 0 voices 2.5 s after pausing, twin digests and session unchanged; `check:audio`: switching between identical twins differs from never switching by −115 dB, a seek fades |
| 9 | Keyboard affordances agree with dispatch | `tests/keylight.test.ts` over every context combination; browser: overlay markup equals `handshake.commands()`, and every listed key changes state exactly when listed as available |
| 10 | Production build and evaluator remain functional | `npm run validate`: 178 unit tests, 120 browser checks against `dist/` under `/handshake/`, audio check; repeated against the live site |

**Meaningful divergence** is counted when at least one note has no partner on
the same reed within 150 ms. Frequencies per scenario and variant, including
every null, are in the table in `docs/ghost-twin.md`.

`npm run check:audio` additions (Ghost comparison, densest part of
`interruption-and-repair`, four twins sounding):

| Passage | Peak | RMS |
|---|---|---|
| one of four twins heard | −8.3 dBFS | −21.0 |
| left \| right | −6.8 | −19.4 |
| differences only | −6.8 | −20.8 |
| participant muted | −11.0 | −24.8 |
| twenty switches between different twins | −8.3 | −21.1 |

No clipped samples. Largest sample-to-sample step at any of twenty switches
0.031, against 0.037 in the same passage without switching. **This establishes
that switching adds no discontinuity and that levels are safe. It does not
establish that the comparison is audible, comfortable or musical.**
