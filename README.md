# Handshake

[![CI](https://github.com/henry-filgueiras/handshake/actions/workflows/ci.yml/badge.svg)](https://github.com/henry-filgueiras/handshake/actions/workflows/ci.yml)

An instrument with someone in it.

You share no language with what lives there — only a thing you can both
disturb, and both perceive.

## [▶ Play Handshake](https://henry-filgueiras.github.io/handshake/)

**<https://henry-filgueiras.github.io/handshake/>**

[![The instrument, mid-session](docs/images/afterimage.jpg)](https://henry-filgueiras.github.io/handshake/)

For a first session:

- **Headphones**, or decent speakers, in a quiet room.
- **Ten minutes** with nothing else to do. There is nothing to win and no
  right way to play. Stop when you want to.
- A mouse, trackpad or touch screen. Desktop Chrome is the tested path; a
  phone works.
- There are no instructions inside. That is deliberate.
- The small dot in the bottom-left corner ends the session when you are done.
- If something happens that you want to remember, press **M**. Nothing will
  appear; the moment is kept.

Nothing you do leaves your machine: no accounts, no telemetry, no network
after the page has loaded.

**Please do not read further, open `docs/`, or press other keys until after
your first session.** Everything below explains what you were playing with,
and you can only meet it for the first time once.

<br><br><br>

---
---

## Spoilers from here on

<br>

### What it is

A ring of 21 reeds tuned to a just-intoned five-note scale. You pluck, hold and
glide across them. An organism at the centre senses the same reeds as an
unlabelled stream of impulses on an abstract line of sites, and can pluck them
too. It groups what it hears into phrases, remembers recurring motifs, holds
competing beliefs about what kind of interaction this is (turn-taking, playing
together, or nobody addressing it), predicts when and what you will play next,
and learns which kinds of reply work. See [docs/organism.md](docs/organism.md).

It is a research instrument for one question: will a person spontaneously try
to repair a misunderstanding with it? Nobody knows yet —
[docs/limitations.md](docs/limitations.md) is candid about what has and has
not been established.

### Run it locally

Node 22 or newer (CI uses the version in `.nvmrc`).

```sh
git clone https://github.com/henry-filgueiras/handshake.git
cd handshake
npm ci
npm run dev            # http://localhost:5173  (also prints a LAN URL for a phone)
```

| | |
|---|---|
| `npm run dev` | run locally |
| `npm run validate` | everything CI runs: type check, tests, fixtures, build, browser checks, audio check |
| `npm run build` / `npm run preview` | production build in `dist/`, and serve it |
| `npm run typecheck` · `npm test` | TypeScript · 206 unit and behavioural tests (Vitest, Node) |
| `npm run test:browser` | 143 headless browser checks against the build, served under `/handshake/` |
| `npm run shots -- --out dir` · `npm run perf` | pictures of the demonstration at its marks, with what each contains · frame timing on this machine |
| `npm run demo` | regenerate the demonstration recording (`-- --survey`: how often the encounter occurs across seeds) |
| `npm run browser:install` | once: download the Chromium the browser tools drive |
| `npm run verify -- file.json` | verify a recording; `--audit out.json` writes an audit export |
| `npm run sim:identity` | this checkout's simulation identity and behaviour fingerprint |
| `npm run experiments` · `npm run signatures` | the multi-seed behavioural report · each counterpart's observable signature |
| `npm run snap -- …` | snap to a state, perturb, save screenshot + spectrogram + report |
| `npm run check:audio` | offline render of worst-case passages; fails on clipping |
| `npm run fixtures` | regenerate bundled recordings — only with a behaviour-version bump ([recordings.md](docs/recordings.md)) |

`npm run test:browser`, `check:audio` and `snap` need `npm run build` first.

### The picture

Inside the ring is the future, the reeds are the present, beyond their tips is
the past; everything moves outward. A note the organism intends is a hollow
ring inside; once it is committed it is solid and tethered to its reed; then
the reed sounds; then a mark drifts away for a minute. If you play across an
answer and the organism gives way, what it had prepared stops where it was and
comes apart — as much as there was of it.

| prepared | its first note | interrupted | together |
|---|---|---|---|
| ![](docs/images/afterimage-1-prepared.jpg) | ![](docs/images/afterimage-2-first-note.jpg) | ![](docs/images/afterimage-3-interrupted.jpg) | ![](docs/images/afterimage-4-together.jpg) |

Those four frames span 1.3 s of
[a 45-second demonstration](https://henry-filgueiras.github.io/handshake/?demo=afterimage)
(touch once to start it; touch a reed to take over). Only the participant in
it is authored. The fringes in the last two frames are not drawn by anything:
they are what two performers' waves do when they overlap.
[docs/afterimage.md](docs/afterimage.md) has the whole vocabulary, how the
picture is kept in time with the sound, and what was and was not measured.
**V** switches to the earlier Canvas picture; the Observatory's *Picture* tab
has the legend and the settings. In a blind session the picture shows actions
only.

### The observatory

Press **`O`** (or **`` ` ``**) during a session, or choose *observatory* from the
corner dot. `Space` pauses, `Esc` closes, `M` marks the current moment, `?`
lists every key.

- **Timeline** — the human frame (reeds) and the organism frame (sites, with
  mislocated and unheard impulses marked) side by side; decisions joined to
  their outcomes; the belief over interaction frames; stamina and threshold;
  your marks. Click to inspect the nearest decision, double-click to seek,
  drag to pan, scroll to zoom. The strip beneath is the whole session.
- **Inspect** — for one decision: what happened, what the organism observed,
  what it expected, what alternatives it had (with every term of their
  utilities), why this one was chosen (including the random draws), and what
  it then learned. All read from records the organism emitted at the time.
- **Motifs / Conventions / Policy / Frames & timing** — internal state at the
  cursor. **Log** — every trace record.
- **Marks** — the moments you flagged, as `@m1`, `@m2`, …: add a note, jump
  back to one, remove one.
- **Transport** — pause, step by tick, seek anywhere, replay at ¼×–4×.
  **Branch from here** (or simply touch the instrument while a recording
  plays) leaves the recording at that tick and continues live: what would have
  happened had you behaved differently.
- **Session** — export a recording or an audit, import either, verify that a
  replay reproduces the recorded behaviour, see where a recording came from,
  load bundled recordings, start a new session with a chosen counterpart,
  seed and frame mapping. At the bottom: **which build this is** (version,
  commit, simulation identity) and a self-check for your browser.
- **`?`** shows what the keyboard can do from wherever you are.

### Ghost twin

![The Ghost comparison: the participant's notes above three twins of the organism, at the moment two of them part](docs/images/ghost-twin.png)

Press **`G`** in the observatory. Your performance — exactly the touches you
made — is replayed to other versions of the organism, each with one way of
being changed by you held still: one that never learned which kinds of reply
worked, one that never learned what follows what, one that remembers nothing
it heard. You see them side by side and hear them through the instrument,
switching between them in mid-phrase (`X`), one in each ear (`S`), or only
where they differ (`U`). `D` jumps to where they part; `Enter` shows the
decision that parted them, with the numbers.

Where a twin plays something else, the encounter had left a trace in the
organism. Where it does not, it had not — and that happens too.

It is an alternate history, not a prediction: the twins hear what you played
to the original, and you never heard them. The quickest way to see one:
`O`, `G`, click **turn-taking**, `Space`.
[docs/ghost-twin.md](docs/ghost-twin.md) says exactly what each variant
changes, what was measured across several hundred synthetic encounters (the
effect of learned strategy values is real, attributable and small), and what
must not be concluded.

### Keeping and sharing a session

*Export recording* saves a small file: the seed, the configuration, what you
played, and your marks. Everything the organism did is regenerated from it.
*Export audit* saves a much larger, self-explaining file — the recording plus
every note, the organism's decision traces, summaries, and a verdict on
whether it all reproduces — for handing to someone (or some AI) who was not
there. Both import back. When a file does not reproduce the session it
claims to record, it still opens, clearly labelled as an exploratory replay.
[docs/recordings.md](docs/recordings.md) has the formats, the compatibility
rules and how to recover an old recording.

### Conditions and blind mode

`?condition=adaptive|echo|passive|yoked|blind`, `?seed=N`,
`?mapping=identity|mirror|scatter`.

- `adaptive` (default) — the organism.
- `echo` — fixed-rule imitator: repeats each phrase after a fixed silence.
- `passive` — nobody: only the substrate's own physics.
- `yoked` — replays the organism's actions from an earlier session regardless
  of what you do.
- `blind` — one of the four, drawn from the seed. The observatory is sealed
  and nothing on screen names the condition until you end the session.

For a blind first session, send someone
<https://henry-filgueiras.github.io/handshake/?condition=blind>.

### Evaluating it with an AI or a script

`?eval=1` — locally or on the deployed site — starts a session on a **manual
clock** with an evaluation overlay, and `window.handshake` lets a
browser-driving agent play exact phrases, let time pass, get a compact report
of what changed, run counterfactuals on a clone of the present moment, mark
and annotate moments, export an audit, and "see" the audio as numbers and a
spectrogram. `npm run snap` does the same from the shell.
See [docs/evaluating.md](docs/evaluating.md).

```sh
npm run build && npm run snap -- --out /tmp/s1 --seed 3 --play "8 10 12" --listen 6 --hear 8
```

### Where to read

| | |
|---|---|
| [docs/vision.md](docs/vision.md) | what this is for |
| [docs/architecture.md](docs/architecture.md) | how it is put together; the invariants |
| [docs/organism.md](docs/organism.md) | the organism's mechanisms |
| [docs/ghost-twin.md](docs/ghost-twin.md) | Ghost Twin: the variants, what the comparison means, results, limits |
| [docs/evaluating.md](docs/evaluating.md) | the evaluator API, overlay and protocols |
| [docs/recordings.md](docs/recordings.md) | recording and audit formats, compatibility, recovery |
| [docs/experiments.md](docs/experiments.md) · [observations.md](docs/observations.md) · [limitations.md](docs/limitations.md) | what was tested, what was seen, what is not known |
| [docs/decisions/](docs/decisions/) | why things are the way they are |
| [CHANGELOG.md](CHANGELOG.md) · [CHECKPOINT.md](CHECKPOINT.md) | release history · current status and how to resume work |

### Layout

```
src/core/         deterministic simulation: clock, rng, substrate, mapping, simulation,
                  recordings, identity, fingerprint + manifest, provenance, marks
src/agents/       the counterpart contract and its four implementations; interventions (Ghost Twin variants)
src/agents/adaptive/   the organism: perception, shape, memory, frames, policy, strategies, params
src/audio/        tuning and the Web Audio engine
src/view/         geometry, canvas renderer, pointer gestures
src/app/          composition root, session controller, transport
src/observatory/  log index, timeline, inspector, panels
src/ghost/        the Ghost comparison: synchronized player, audio sink, view
src/keys/         Keylight: keyboard command registry and overlay
src/eval/         evaluator API (window.handshake), overlay, observable metrics, audit export, audio probe, scripted participants,
                  twins, local counterfactual, comparison export
experiments/      scenario harness, multi-seed report, signatures, fixture generator, Ghost Twin experiments, specimens
tests/            unit + behavioural tests
tools/            headless browser checks, recording verifier, snap, audio level check, screenshot helpers
fixtures/         bundled recordings (regression fixtures, demos, yoke source)
specimens/        bundled recordings in which an intervention changes little or nothing
docs/             vision, architecture, organism, evaluating, recordings, experiments, observations, limitations, decisions
.github/workflows/ci.yml   validate everything; deploy main to GitHub Pages
```
