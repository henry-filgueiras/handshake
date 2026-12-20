# Evaluating Handshake without a human in the chair

For an AI agent (or a script) driving the page through a browser tool or the
shell. Spoilers throughout; a first-time human participant should not read this.

An evaluator of this kind has three handicaps the instrument was not designed
for, and the tooling here exists to remove them:

| Handicap | What removes it |
|---|---|
| Each action takes seconds, so a phrase cannot be *played* — the organism hears isolated notes | **Manual clock**: time passes only when you say so; notes land on exact ticks |
| A screenshot catches one instant; the instrument's transients fade in under a second | **Overlay**: a 30-second score, reed numbers and a text readout in every frame |
| It cannot hear | **`hear`**: the audio re-rendered offline as levels, spectrum and a spectrogram |

Automated tabs are also often in the background, where animation frames stop.
The manual clock does not depend on them: every call simulates and redraws
synchronously.

## Three ways in

**1. One URL, one screenshot.** `?eval=1` starts a session with no gesture, on
the manual clock, overlay on. Add any of:

```
&seed=3  &condition=adaptive|echo|passive|yoked|blind  &mapping=identity|mirror|scatter
&fixture=interruption-and-repair&t=120     open a bundled recording at 120 s
&play=8,10,12&listen=6                     then play a phrase and let 6 s pass
&hear=10                                   then render the last 10 s of audio
```

Wait for `window.handshakeReady === true`; the report is in `window.handshakeBoot`.

**2. JavaScript, from a browser tool.** `window.handshake` — everything returns
plain JSON, and `handshake.help()` prints the list.

```js
handshake.start({ seed: 3 })                                // manual clock by default
await handshake.perturb([8, 10, 12], { listen: 6 })         // play, wait, report
handshake.probe({ up: [8,10,12], down: [12,10,8] })         // counterfactuals, session untouched
handshake.bookmark('a'); /* …try something… */ handshake.goto('a')
await handshake.hear({ last: 10 })                          // what did that sound like
```

**On the deployed site.** All of this works at
`https://henry-filgueiras.github.io/handshake/?eval=1` exactly as it does
locally; nothing evaluative is visible without `?eval=1` or a key press.
`handshake.identity()` says which build you are talking to.

**3. The shell.** After `npm run build` (and once, `npm run browser:install`):

```sh
npm run snap -- --out /tmp/s1 --seed 3 --play "8 10 12" --listen 6 --hear 8
npm run snap -- --out /tmp/s2 --seed 11 --script steps.json
```

writes `screen.png`, `spectrogram.png` and `report.json`. A script is a JSON
array of steps: `{"perturb":[8,10,12],"listen":6}`, `{"advance":10}`,
`{"bookmark":"a"}`, `{"goto":"a"}`, `{"probe":{…}}`, `{"hear":8}`,
`{"shot":"name"}`, `{"ensemble":{…}}`, `{"end":true}`.

**Clicking only?** The overlay panel has a labelled button per reed
(`play reed 7`), buttons that let time pass (`advance 5 seconds`), bookmark,
back, hear and end. On the manual clock each reed click is a note followed by
0.25 s, so three clicks then `+5s` is a phrase and a wait, however long you
took between clicks. Clicking the canvas itself works the same way;
`handshake.layout()` gives each reed's viewport coordinates.

## The API

Reeds are numbered 0 (lowest, longest, bottom-left) to 20 (highest, shortest).
Times are seconds. `null` in a phrase is a rest.

| Call | Does |
|---|---|
| `start({condition, seed, mapping, clock})` | New session. `clock: 'manual'` (default) or `'realtime'`. |
| `state()` | Time, mode, counterpart (reads `sealed` while blind), note counts, bookmarks. |
| `layout()` | Viewport coordinates of every reed: mid-reed, a soft point, a hard point. |
| `perturb(reeds, {listen, interval, energy, hold})` | Play, let `listen` seconds pass (default 6), return a **Report** for that window. |
| `play(reeds, opts)` · `advance(seconds)` | The halves of `perturb`. `advance` also returns a Report. |
| `probe({name: reeds, …}, opts)` | Runs each phrase, and silence, on a clone of this moment. Returns each future and the **causal sensitivity** of the other party. |
| `bookmark(name)` · `goto(name)` | Save a moment's whole state (in memory); return to it and continue differently. |
| `mark(note, atSeconds)` · `marks()` | Flag a moment (default: now) as `@m1`, `@m2`, …; list them. Persistent: marks travel in exports. |
| `annotate(id, note)` · `unmark(id)` | Write or replace a mark's note; remove a mark. Never affects the simulation or the digest. |
| `gotoMark(id)` | Seek to a mark inside the record (paused). `advance` then follows the record; `play`/`perturb` branch. |
| `exportRecording({audit, traces, text})` | The session as a recording (causes, identity, marks); with `audit: true`, the audit export. `text: true` returns the file text. Sealed while blind. |
| `importRecording(json)` | Open a recording or audit export (text or object). Returns the state and a compatibility `assessment`. |
| `verify()` | Replay the current record and report whether it reproduces. |
| `identity()` · `selfCheck()` | Build, simulation and schema identity; whether this browser reproduces the reference behaviour. |
| `stats({last})` | Observable statistics (below), with each call-and-response pair. |
| `internals({last})` | The organism's own tallies; `'sealed'` while blind. |
| `transcript({last})` | Who played what, one phrase per line. |
| `hear({last, image})` | Offline render: peak/RMS/crest, half-second envelope, spectral centroid, band shares, silence fraction; the spectrogram appears in the panel (`image: true` also returns it). |
| `ensemble({seeds, condition, participant, seconds})` | A scripted participant across seeds, in the page, statistics only. Participants: `{kind:'turn-taker', phrases:[[…],…]}`, `{kind:'wanderer'}`, `{kind:'nobody'}`. |
| `fixtures()` · `load(name, atSeconds)` | Bundled recordings. After `load`, `advance` follows the recording and `play`/`perturb` branch from it. |
| `overlay(on)` · `capture({maxWidth})` | Toggle the overlay; PNG data URL of the picture as composed on screen (the WebGL layer and the 2D layer together), redrawn first. |
| `visual()` | The picture as facts, not pixels: treatment and backend (the GPU the browser names), quality in use and any automatic changes, fallback reason, frame-interval statistics, the presentation clock against the simulation and audio clocks, reported latency and its quality, audio scheduling slack, and a **census** of what is represented at this tick — sounding, past, committed, intended, given up (with energy), considered, awaited, and each plan with its cause of ending. `tally` counts drawn primitives by meaning. In a blind session the policy is `experimental` and the trace-derived counts are structurally zero. Measurement only: it says nothing about whether the picture is good. |
| `variants()` | The Ghost Twin counterpart variants and exactly what each holds still, keeps and entails. |
| `ghost({variants, embed})` | Ghost Twin on the session so far: replays its inputs to each variant (default `['original', 'frozen-policy']`; ids or explicit switch objects) and returns the comparison recipe — twins, behavioural digests, landmarks, attribution, note matching, caveats. `embed: true` includes the recording. Sealed while blind. See `docs/ghost-twin.md`. |
| `counterfactual({atSeconds, replace})` | Local decision counterfactual: the decision at or last before `atSeconds` (default: now) recomputed with the same candidates, frame and draw and `replace` swapped in (`'values-at-priors'` (default), `'uses-at-zero'`, `'habit-at-zero'`, `'without-answer'`). Sealed while blind. |
| `commands()` | What the keyboard can do right now: every present command with its keys, label, availability and reason. Read-only, and the same answer the keys and the overlay use (ADR 0014). Identical under every condition of a blind session. |
| `ghostView()` | The Ghost comparison surface as it stands: variants, what is being heard, mode, position, loop, mix. Read-only; `{sealed: true}` while blind. |
| `end()` | Ends the session, lifts a blind, says what the counterpart was. |

### A Report

```jsonc
{
  "window": { "fromSeconds": 0, "toSeconds": 6.75 },
  "transcript": "   0.00s  you    8 10 12\n   1.50s  other  12 14 16",
  "response": { "latencySeconds": 1, "reeds": [12, 14, 16] },   // first phrase of theirs after your last note
  "observable": { "responseRate": 1, "echoRate": 0, "transposedCopyRate": 1, "meanNovelty": 0.67, … },
  "internal": {                       // "sealed" while blind; null for counterparts with no internals
    "decisions": [{ "atSeconds": 1.05, "heardAs": "novel", "actingFrame": "absent",
                    "chose": "shift", "detail": "transposed +4", "probability": 0.15,
                    "runnersUp": "mirror 0.53, vary 0.10, rest 0.10" }],
    "frames": { "before": …, "after": { "alternate": 0.35, "together": 0.03, "absent": 0.61 } },
    "stamina": …, "hearingThreshold": …, "perceived": { "clear": 3, "blurred": 0, "missed": 0 },
    "yielded": 0, "playedAlong": 0, "outcomes": [ … ]
  }
}
```

About 1.2 kB. `internal` is copied from trace records the organism emitted at
the time; nothing is reconstructed. For the full account of any decision open
the observatory (`O`).

## Preserving an encounter for someone else

```js
handshake.mark('It answered before I had finished.')      // → { ref: '@m1', atSeconds: … }
/* … */
const file = handshake.exportRecording({ audit: true, text: true })   // hand this to the auditor
```

An audit export is one JSON file carrying the recording, a verification
verdict, every impulse and command, the organism's decision traces, summary
statistics, and each mark with the transcript around it — with every section
labelled authoritative, regenerated or derived. Its first lines are a reading
guide. The auditor can read it as text, or `importRecording(file)` on any
build and `gotoMark('m1')`. `state()` then carries `compatibility` and
`exploratory`: if `exploratory` is true the replay is **not** the recorded
behaviour and nothing observed in it is evidence about the original session.
Full reference: [recordings.md](recordings.md).

## What a screenshot shows with the overlay on

- **Numbers at the reed tips** — reed indices, as used everywhere here.
- **Score strip** (bottom): the last 30 s, time → right, reed ↑; amber is the
  participant, teal the counterpart. This is the thing to look at for "what
  just happened".
- **Panel** (right): time and clock; counterpart, seed, mapping (or `BLIND`);
  observable statistics for the whole session; when not blind, the organism's
  frame belief, stamina, hearing threshold, and last decision; the last ten
  phrases; after `hear`, the spectrogram (60 Hz–12 kHz log ↑, time →).
- On the instrument itself: amber/teal marks drifting outward are the last
  minute of notes; linked marks are one phrase. Glowing bases are warmth.

To judge the *look* of the piece, turn the overlay off (`handshake.overlay(false)`)
and use the real-time clock; the overlay is furniture the participant never sees.

## The statistics

`stats()` and the `observable` part of a Report use **only who sounded which
reed when** — never the organism's traces (a test strips the traces and
requires identical numbers). They are therefore legitimate in a blind session
and comparable across counterparts. Phrases are segmented by 0.8 s of silence
per party, independently of the organism's own segmentation.

| Statistic | Meaning |
|---|---|
| `responseRate` | Share of your phrases followed by one of theirs within 4 s (and before your next). |
| `contingency` | `responseRate` minus the chance one would have started then anyway. **Correlational** — see below. |
| `latency` | Mean ± sd of the gap from your last onset to their first. An sd of exactly 0 is a machine with a fixed delay. |
| `echoRate` · `transposedCopyRate` | Replies that are your reeds exactly · your intervals at another register. |
| `relatedRate` · `meanSimilarity` | Replies resembling your phrase in contour and rhythm (the organism's own similarity measure, applied to reeds). |
| `meanNovelty` | Share of reply reeds you had not just played. |
| `overlapRate` | Share of their notes that began while you were mid-phrase. |
| `tempoRatio` | Their median inter-onset interval ÷ yours. |
| `other.unpromptedPhrases` · `distinctPhrases` · `reedEntropyBits` | Initiative, repertoire, spread. |

### What the conditions look like from outside

Scripted turn-taker cycling three phrases, 180 s, 8 seeds; mean (min–max).
`npm run signatures` regenerates this.

| counterpart | responseRate | contingency | echoRate | transposed | related | novelty | latency sd | distinct phrases |
|---|---|---|---|---|---|---|---|---|
| passive | 0.00 | 0.00 | — | — | — | — | — | 0 |
| echo | 0.98 | 0.98 | 1.00 | 0.00 | 1.00 | 0.00 | 0.00 s | 3 |
| yoked (replay) | 0.61 | **0.61** | 0.04 | 0.04 | 0.56 | 0.59 | 0.37 s | 10 |
| adaptive | 0.84 (0.71–0.89) | 0.71 (0.49–0.81) | 0.18 (0.11–0.30) | 0.10 (0.04–0.23) | 0.85 (0.79–0.93) | 0.35 (0.23–0.49) | 0.12 s | 22–31 |

**Read the yoked row carefully.** A replay that cannot hear anything scores
0.61 on contingency, because the *participant* waits for it and so lines up
with it. Observation cannot tell who is following whom. Against a participant
who ignores the counterpart, the same replay scores 0.28 and the organism 0.31
— indistinguishable.

That is what `probe` is for. It intervenes: same moment, different inputs,
compare the futures.

```jsonc
"sensitivity": { "toPlaying": 1, "toContent": 0.67 }
// toPlaying — share of variants after which the other behaved differently than after silence
// toContent — share of variant pairs after which the other behaved differently from each other
```

Echo and adaptive score 1 on `toPlaying`; replay and passive score exactly 0
on both (tested). No participant could run this experiment — it requires
rewinding time — so treat it as an instrument for *you*, not as evidence of
what a person could perceive.

## Protocols worth running

1. **Perturbation series.** `start` → `perturb` the same phrase five times →
   does the reply change, and how? → change the phrase → does it notice? Read
   `internal.decisions[].heardAs` going `novel → familiar → saturated`.
2. **Misunderstanding and repair.** Play *over* its replies (use
   `play` then `play` again with only a short `advance` between) for several
   turns; watch `frames.together` rise; then leave room again and see whether
   `alternate` recovers, and how many turns it takes. Bookmark before the
   interruptions and `goto` to try a different repair from the same moment.
   `load('interruption-and-repair', 60)` starts from a recorded one.
3. **Counterfactual at a moment of interest.** `probe` with a gentle phrase, a
   loud one (`energy: 0.9`), a familiar one and silence.
4. **Blind discrimination.** `start({condition: 'blind', seed})`, use only
   `perturb`/`advance`/`stats` (not `probe`, not `__handshake`), commit to a
   guess and a reason, then `end()`. Across many seeds this is the first
   question from `docs/vision.md` asked of a machine: can the organism be told
   from the echo, and by what?
5. **Audio sanity.** After a dense passage, `hear({last: 15})`: `clippedSamples`
   must be 0; `bands.above4kHz` high or a centroid far above ~1 kHz suggests
   harshness; `silenceFraction` near 0 for long stretches suggests no air.
6. **Frame mapping.** Repeat protocol 1 with `mapping: 'scatter'`. The organism
   is unchanged; what the participant sees and hears of its replies is not.
7. **Parallel runs.** Evaluators do not share state: one tab or one
   `npm run snap` process each, a different seed each. `ensemble` gives the
   scripted baseline for any condition in one call.

## What this cannot establish

- **You are not the participant the research question is about.** Whether a
  *person* comes to treat the organism as a counterpart, or tries to repair a
  misunderstanding with it, is not something a scripted or AI evaluator's
  session measures. What it can do: find degenerate behaviour, map how the
  organism responds to interventions, check that controls are separable, and
  flag moments worth a human's time.
- **Numbers about sound are not judgements of sound.** `hear` detects clipping,
  mud, harshness and dead air. It does not detect beauty.
- **Your timing is inhuman.** Phrases from `play` are metronomic and identical
  on every repetition; the organism's rhythm encoding and timing predictions
  have an easier time with you than with a hand. Vary `interval` and `energy`
  if that matters to what you are testing.
- **Sessions started without a gesture are silent** (browsers require one for
  audio). `hear` renders offline regardless. A real click on the canvas
  creates the audio engine from then on.
- **`window.__handshake` unblinds.** It exposes the raw controller for
  debugging. In a blind protocol, use only `window.handshake`.
- **The organism does not know you are an evaluator**, and nothing in it
  changes when the overlay or the observatory is on (tested: the same script
  with every diagnostic view open gives identical reports). Evaluator input goes through the same queue
  as a pointer's and is recorded in the same recordings (export from the
  observatory's Session tab; `verify replay` still passes).

## Looking at the picture

- `handshake.load('afterimage', seconds)` opens the demonstration at a moment;
  `handshake.marks()` names its moments; `capture()` returns what is on
  screen there and `visual()` what that picture claims to contain. The two
  can be compared: a frame with `census.abandoned: 5` should show five stalled
  rings.
- `npm run shots -- --out dir` does this for every mark (`--at 18.3,18.9` for
  chosen seconds; `--visual experimental`, `--renderer classic`,
  `--quality low`, `--motion reduced`, `--width 390 --height 844 --scale 3`),
  writing `report.json` beside the pictures. Each picture is reached by
  seeking one second early and advancing, so the trail holds what it would.
- `npm run perf` measures frame timing here and prints which GPU did it.
- Address parameters pin a treatment for one visit without storing it:
  `?renderer=`, `?quality=`, `?visual=`, `?motion=`, `?avsync=<ms>`,
  `?demo=afterimage`.
- A still frame cannot show whether the motion is right. Say so in any
  judgement made from one.
