# Handshake

An experiment in first contact through shared consequences: a browser
instrument inhabited by a small computational organism. The two of you share
no language — only a substrate you can both disturb and both perceive.

## If you are going to play it, read only this section

```sh
npm install
npm run dev        # then open http://localhost:5173
```

- Use headphones or decent speakers, in a quiet room. Give it ten minutes.
- Mouse, trackpad or touch. Desktop Chrome or Safari; an iPhone works too
  (`npm run dev` prints a network URL you can open on a phone on the same Wi-Fi).
- There are no instructions inside, and nothing to win. Stop when you want to.
- When you have finished, the small dot in the bottom-left corner lets you end
  the session.

Please do not read further, open the `docs/` folder, or press keys at random
until after your first session. Everything below is a spoiler.

---
---

## Spoilers from here on

### What it is

A ring of 21 reeds tuned to a just-intoned five-note scale. You pluck, hold and
glide across them. An organism at the centre senses the same reeds as an
unlabelled stream of impulses on an abstract line of sites, and can pluck them
too. It groups what it hears into phrases, remembers recurring motifs, holds
competing beliefs about what kind of interaction this is (turn-taking, playing
together, or nobody addressing it), predicts when and what you will play next,
and learns which kinds of reply work. See [docs/organism.md](docs/organism.md).

### Commands

| | |
|---|---|
| `npm run dev` | run locally |
| `npm run build` / `npm run preview` | type-check, production build, serve it |
| `npm test` | 62 unit and behavioural tests (Vitest, Node) |
| `npm run experiments` | the multi-seed behavioural report |
| `npm run test:browser` | 53 headless browser checks (needs `npm run dev` running and a local Chrome) |
| `npm run snap -- …` | snap to a state, perturb, save screenshot + spectrogram + report (same requirements) |
| `npm run signatures` | each counterpart's observable signature across seeds |
| `npm run check:audio` | offline render of worst-case passages; reports peak/RMS |
| `npm run fixtures` | regenerate the bundled recordings after an intentional behaviour change |

### The observatory

Press **`O`** (or **`` ` ``**) during a session, or choose *observatory* from the
corner dot. `Space` pauses, `Esc` closes.

- **Timeline** — the human frame (reeds) and the organism frame (sites, with
  mislocated and unheard impulses marked) side by side; decisions joined to
  their outcomes; the belief over interaction frames; stamina and threshold.
  Click to inspect the nearest decision, double-click to seek, drag to pan,
  scroll to zoom. The strip beneath is the whole session.
- **Inspect** — for one decision: what happened, what the organism observed,
  what it expected, what alternatives it had (with every term of their
  utilities), why this one was chosen (including the random draws), and what
  it then learned. All read from records the organism emitted at the time.
- **Motifs / Conventions / Policy / Frames & timing** — internal state at the
  cursor. **Log** — every trace record.
- **Transport** — pause, step by tick, seek anywhere, replay at ¼×–4×.
  **Branch from here** (or simply touch the instrument while a recording
  plays) leaves the recording at that tick and continues live: what would have
  happened had you behaved differently.
- **Session** — export/import recordings (JSON), verify that a replay
  reproduces the recorded behaviour, load bundled recordings, start a new
  session with a chosen counterpart, seed and frame mapping.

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

For a blind first session send someone `http://localhost:5173/?condition=blind`.

### Evaluating it with an AI or a script

`?eval=1` starts a session on a **manual clock** with an evaluation overlay,
and `window.handshake` lets a browser-driving agent play exact phrases, let
time pass, get a compact report of what changed, run counterfactuals on a
clone of the present moment, bookmark and return, and "see" the audio as
numbers and a spectrogram. `npm run snap` does the same from the shell and
writes a screenshot plus a JSON report. See
[docs/evaluating.md](docs/evaluating.md).

```sh
npm run snap -- --out /tmp/s1 --seed 3 --play "8 10 12" --listen 6 --hear 8
```

### Layout

```
src/core/         deterministic simulation: clock, rng, substrate, mapping, session, recordings
src/agents/       the counterpart contract and its four implementations
src/agents/adaptive/   the organism: perception, shape, memory, frames, policy, strategies, params
src/audio/        tuning and the Web Audio engine
src/view/         geometry, canvas renderer, pointer gestures
src/app/          composition root, session controller, transport
src/observatory/  log index, timeline, inspector, panels
src/eval/         evaluator API (window.handshake), overlay, observable metrics, audio probe, scripted participants
experiments/      scenario harness, multi-seed report, signatures, fixture generator
tests/            unit + behavioural tests
tools/            headless browser checks, snap, audio level check, screenshot helpers
fixtures/         bundled recordings (regression fixtures, demos, yoke source)
docs/             vision, architecture, organism, experiments, observations, limitations, decisions
CHECKPOINT.md     current status and how to resume work
```

Start with [docs/architecture.md](docs/architecture.md); the honest account of
what was and was not established is in
[docs/observations.md](docs/observations.md) and
[docs/limitations.md](docs/limitations.md).

No data leaves the machine. There is no telemetry and no network dependency at
run time.
