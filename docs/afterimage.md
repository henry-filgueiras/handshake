# Afterimage

The picture of the instrument since 0.4. This document says what it shows,
where each thing it shows comes from, what it is not allowed to know, how it
is kept in time with the sound, and what was and was not measured.

Nothing in the simulation changed to make it: behaviour 1, fingerprint
`3b79dfeb`, every fixture untouched.

![The demonstration, just after the interruption](images/afterimage.jpg)

## The idea: radius is time

The instrument was already a ring of reeds. Afterimage gives the ring's radius
a meaning:

| where | when | what is there |
|---|---|---|
| inside the ring | **the future** | what the counterpart intends and has committed to; when it expects you |
| the reeds | **the present** | what is sounding, and the waves it makes |
| beyond the tips | **the past** | what was played, for a minute, drifting outward |

A moment τ seconds ahead sits at `innerRadius · 0.92 · e^(−τ/2.3)`
(`futureFraction` in `src/view/afterimage/display.ts`), so the future is
compressed toward the centre and everything in it travels outward, arriving at
the base of its reed exactly when it becomes now. The thin inner circle is
"one second from now". A note therefore makes one journey:

**intended** (hollow ring, inside) → **committed** (solid, tethered to its
reed) → **sounding** (the reed moves) → **remembered** (a mark, drifting out).

An intention that is given up leaves that journey: it stops where it was.

## Vocabulary

Colour is *who*: amber is you, teal is the counterpart, pale is both at once,
violet-grey is something prepared and given up. Form is *what*:

| you see | it is | source |
|---|---|---|
| a reed moving and glowing | a note sounding on it | `impulse` events + the envelope model |
| rings spreading from a reed | waves from that note | the same |
| fringes in the waves | both performers sounding at once | *nothing draws these* — see below |
| a dot drifting outward, joined to its neighbours | a played note; a phrase | `impulse` events; phrases by proximity in time |
| a ring round a mark | a phrase the organism recognised, or recalled from memory | `interpret` / `decision` traces ◦ |
| a thread arcing between phrases | this answer was derived from that phrase | `decision` trace ◦ |
| hollow teal ring inside | a note the organism intends | `decision` trace's plan ◦ |
| solid bead tethered to a reed | a committed note | `command` events |
| faint dots near the centre, briefly | what the unchosen strategies proposed | `decision` trace's options ◦ |
| dashed amber ring inside | the end of the window in which it expects your reply | `expect` trace ◦ |
| a ring that stops, frays and sheds | an intention given up | `yield` trace, or inferred (below) ◦ |
| glow at a reed's base | accumulated warmth | substrate state |
| light under the finger | your touch, now | the pointer, directly |

◦ = **theatrical policy only**. These come from the organism's decision
traces. They are never shown in a blind session (ADR 0015).

The Observatory's **Picture** tab carries the same legend, and counts what is
on screen in each category at this moment.

### Four kinds of thing, kept apart

1. **Happened** — impulses and motor commands. These are in the behaviour
   digest. Marks, reeds, waves, committed beads.
2. **Committed** — a motor command issued for a tick still to come. The
   simulation issues each one at least 12 ticks (120 ms) ahead and cannot
   recall it. Solid beads. Every one of them will sound.
3. **Intended, considered, expected** — the organism's own account, from its
   traces: a plan it may still abandon, proposals it did not choose, a window
   it is waiting in. Hollow rings, faint dots, the dashed ring. Shown at the
   tick the trace was emitted and never before.
4. **Embellishment** — the trail behind moving things, bloom, grain,
   vignette, the room breathing before a session, a slight brightening with
   the measured output level. These carry no simulation property and the
   legend says so.

### The interrupted future

When you play across the organism's answer and it yields, the notes it had
intended and not yet committed are abandoned. Each one:

- stops where it was (it will never reach the ring),
- turns violet-grey and loses its thread to its neighbours,
- sheds `5 + round(14 · energy)` fragments that drift and fade,

and one faint ring spreads from the centre, its strength set by the summed
energy of the dropped notes. So the size of the event is the size of what was
given up: one soft note dropped is nearly nothing; five loud ones is not. The
hollow rings linger nine seconds. Notes already committed play on — the
organism cannot recall them, and the picture does not pretend otherwise.

There are three ways a plan ends early, and the Picture tab names which:
`yielded` (the organism's `yield` trace), `superseded` (a later decision
replaced it), `lapsed` (no trace at all: the motor lead of an intended note
passed with no command issued — the organism sometimes drops a plan silently
when it hears a phrase begin; the scene notices at that moment and not
earlier).

Nothing was scripted on the organism's side to produce this. The
demonstration's participant is authored; a survey of seeds 1–400 with the same
score found a qualifying interruption in 321 (`npm run demo -- --survey`).

### Interference: the phenomenon nobody drew

Each sounding note is a point source of circular waves in one shared,
non-dispersive medium: every wave travels at the same speed, so a higher note
has a shorter wavelength. The shader sums your sources into one complex
amplitude **H** and the counterpart's into another, **O**, and adds a term
proportional to `Re(H · conj(O))`.

That product is zero unless both are present. So:

- **Turn-taking leaves the chamber clear.** One performer's waves are plain
  rings.
- **Playing together fills it with fringes.** Two notes of the same pitch
  make fringes that stand still, as hyperbolas between the two reeds;
  different pitches make them travel, faster for wider intervals.

The organism's `accompany` behaviour, an interruption, and a held note under
an answer all become visible as a change in the *texture* of the room, without
any code that knows what accompaniment or interruption is. It falls out of
three real properties — who is sounding, where, at what pitch — and a
multiplication. It is the thing in this release I did not plan and would keep
even if everything else were redone.

Its honest limits: the wavelengths compress four octaves into a range that
fits a screen (intervals are ordered, not to scale); the amplitude follows the
envelope *model*, not the measured sound; and it is a picture of coincidence
in time, not a claim about acoustics.

## What the picture may know

`src/present/scene.ts` is the only thing the renderers read. It is a
projection of the event log with one rule: **every fact carries the tick at
which it became true, and a frame for tick *t* uses only facts with tick ≤
*t*.** A recording being replayed contains its own future; the scene is fed
events as the simulation re-emits them, so an intention appears at the tick of
its `decision` trace in a replay exactly as it did live.

`tests/present.test.ts` checks this directly: the display list at tick *t*
built from the whole recording equals, number for number, the one built from
only the events that existed at *t*; and a scene rebuilt after a seek equals
one that arrived by playing. The browser checks repeat it against the real
page.

**Two policies** (ADR 0015):

- `theatrical` — reads traces. The default outside blind sessions.
- `experimental` — reads impulses and motor commands only: what a second
  human watching the reeds could know. Forced in a blind session whatever the
  settings or the address say; the scene then does not *contain* intentions,
  alternatives, expectations or recall, so no renderer can leak them.

**The picture cannot touch the simulation.** Renderers receive the scene and a
read-only view of substrate warmth. Visual variation comes from `vhash`, an
integer hash of identifiers (note serial, fragment index); neither
`Math.random` nor the simulation's seeded streams are used (tested). Switching
treatment, quality or policy mid-session leaves the session's identity
unchanged (browser-checked).

## Time

Five clocks are involved and they are kept apart:

| clock | owner | role |
|---|---|---|
| simulation tick (100 /s) | `Simulation` | authoritative; what happened and when |
| audio clock | `AudioContext.currentTime` | when each note is scheduled to sound |
| transport | `src/app/transport.ts` | maps audio time ↔ ticks; pause, seek, rate |
| presentation tick | `src/present/clock.ts` | which tick the picture shows |
| animation frame | the browser | only *when* a frame is drawn, never *what* |

- **The scheduler does not depend on frames.** The simulation is pumped from
  a 25 ms timer as well as from animation frames, so a slow or stalled picture
  (a background tab, a software rasteriser) cannot starve audio scheduling.
  Notes are scheduled from motor commands, which exist ≥ 120 ms before they
  sound; the Picture tab reports how many were scheduled, how many late, and
  the least time in hand.
- **The picture runs behind the audio clock on purpose**, by the output
  latency, so that a reed lights when its sound reaches the ear and not when
  it was handed to the audio graph:
  `presentation = audio clock − (baseLatency + outputLatency) − your correction`.
  The follower is a first-order loop steered toward that target, so coarse
  steps in the audio clock do not judder the picture; it snaps on an error
  above 8 ticks (a seek, a resume).
- **Paused, stepping, or under the evaluator's manual clock**, the picture
  shows the simulation's tick exactly.
- **Your own touch is drawn immediately**, not through the clock: the light
  under the finger is feedback for the hand. What the touch *causes* is drawn
  when it is heard.
- **Rate** changes are followed: the lag is a time, converted to ticks at the
  current rate.
- **Latency is believed only as reported**, capped at 0.5 s. Where the browser
  reports only its own buffer (`baseLatency`), the tab says so. Bluetooth
  latency is frequently not reported at all and cannot be inferred; there is a
  manual correction (*picture later by*, −150…400 ms) and nothing automatic.
  `getOutputTimestamp` is shown for comparison and not used.
- **Seeking** rebuilds the scene from the log up to the target (the last 70 s)
  and clears the trail buffers, so nothing of the moment left behind remains;
  a time jump of more than half a second clears them too.

## Architecture

```
Simulation ──events──▶ Scene (present/scene.ts)      facts, indexed by tick; policy applied here
                          │
     PresentationClock ───┤  which tick to show
                          ▼
                     Stage (view/stage.ts)           chooses treatment, quality; owns the canvases
                      │              │
        DisplayList (pure)      classic Renderer     Canvas 2D, as in 0.3: fallback and control
        typed arrays, no GL
                      ▼
            AfterimageRenderer (WebGL2)
```

- `DisplayList` turns a scene and a tick into two typed arrays of instanced
  primitives (segments, sprites) and up to 16 wave sources. It has no GL in it
  and runs in Node, which is how the tests examine the picture. Its `tally`
  counts primitives by meaning.
- `AfterimageRenderer` draws them: a half-resolution wave-field pass;
  additive instanced geometry; a feedback trail (half-life 0.42 s, drifting
  outward — the "afterimage"); a bloom pyramid; a composite with a tone curve,
  vignette and grain. Floating-point colour where the device offers it, 8-bit
  otherwise. No simulation logic is in a shader: shaders receive positions,
  colours, phases.
- Capacities are fixed (9000 segments, 6000 sprites, 16 sources); buffers are
  allocated once; a frame allocates nothing.
- **Quality**: high / medium / low change the pixel-ratio cap, bloom levels
  and field resolution. *Automatic* starts high (medium on a small touch
  device) and steps down after a run of slow frames, with the reason recorded;
  it retries upward once.
- **Fallbacks**, each stated in the Picture tab: no WebGL2 → classic; WebGL
  drawn in software → classic, unless Afterimage is chosen by name (then low
  quality); context lost → the picture waits for it (resources are rebuilt when it
  returns); if it has not come back within 2.5 s the classic picture takes
  over (choosing Afterimage again retries). `prefers-reduced-motion` (or *motion: reduced*) makes the
  waves stand instead of travel, stops the trail's drift, the motion of
  debris and fraying, and the animated grain.
- Settings: the Picture tab, or the address: `?renderer=afterimage|classic`,
  `?quality=auto|high|medium|low`, `?visual=theatrical|experimental`,
  `?motion=auto|full|reduced`, `?avsync=<ms>`. **V** switches treatment.

## The demonstration

`demos/afterimage.json` — 44.7 s, seed 1, digest `c5b56dff`. Open
<https://henry-filgueiras.github.io/handshake/?demo=afterimage> and touch
once; or Observatory → Session → Demonstration. Touching a reed at any moment
takes over from the recording.

| mark | time | |
|---|---|---|
| m1 | 2.00 s | stillness |
| m2 | 4.18 s | the first answer, being prepared |
| m3 | 17.96 s | a seven-note answer taking shape |
| m4 | 18.53 s | its first note sounds; the rest is still to come |
| m5 | 18.84 s | interrupted: it yields; five prepared notes are never played |
| m6 | 19.42 s | playing along: both sounding at once |
| m7 | 42.24 s | returning to stillness |

| prepared | first note | interrupted | together |
|---|---|---|---|
| ![](images/afterimage-1-prepared.jpg) | ![](images/afterimage-2-first-note.jpg) | ![](images/afterimage-3-interrupted.jpg) | ![](images/afterimage-4-together.jpg) |

**Authored**: the participant's 66 inputs, including the decision to play 14
ticks after the organism's first answering note (`experiments/makeDemo.ts`).
**Emergent**: everything the organism does — that it chose a seven-note
answer, that it yielded, that it then played along.

`npm run shots -- --out <dir>` re-creates pictures at every mark (or `--at`
chosen seconds) with a `report.json` of what the scene contained at each.

## Measured, and not

`npm run perf` replays the demonstration under each configuration and prints
what drew it. On the development machine — **Apple M5 Pro, headless Chromium
159 through ANGLE/Metal**, 2026-12-19:

| window | treatment | drawn at | paced (60 Hz timer) | unpaced |
|---|---|---|---|---|
| 1440×900 @2x | Afterimage high | 2880×1800 | 16.7 ms mean, 16.8 worst, 0 of 720 > 33 ms | 1.3 ms/frame |
| | Afterimage medium | 2160×1350 | same | 0.8 |
| | Afterimage low | 1440×900 | same | 0.8 |
| | classic | 2880×1800 | same | 5.9 |
| 1728×1117 @2x | Afterimage high | 3456×2234 | 16.7 ms mean, 16.8 worst, 0 of 721 > 33 ms | 1.5 |
| | classic | 3456×2234 | same | 8.2 |

Script time per Afterimage frame was 0.1–0.3 ms; no note was scheduled late.

What that does and does not establish:

- "Unpaced" forces each frame to finish with a one-pixel read-back. It is an
  estimate of cost with all passes included, and it says there is an order of
  magnitude of headroom on this GPU. It is not a frame rate.
- "Paced" in a headless browser follows a 60 Hz timer, not a display. It shows
  no frame was missed; it cannot show 120 Hz behaviour on a ProMotion panel.
- **Not measured:** any on-screen session in a headed browser; Safari or
  Firefox on any machine; **any iPhone** (the 390×844 runs are a phone-sized
  window on a laptop GPU and say nothing about a phone); thermal behaviour
  over a long session; battery.
- Under a software rasteriser (SwiftShader, as on the CI runner) Afterimage is
  correct and far too slow to play, which is why it is not the default there.

## Limits

- **Nobody has watched it move.** Every visual judgement here was made from
  still frames captured headlessly. Whether the trail length, the fringe
  speed and the fading are right *in motion*, and whether the picture helps or
  distracts a player, are unknown.
- The glow of a note is a model of the audio envelopes
  (`src/present/envelope.ts`), not a measurement; the reverb is not drawn.
- Phrase threads join notes by proximity in time (1.7 s), which is the
  picture's grouping, not the organism's.
- Alternatives have no time (the organism never scheduled them), so they are
  shown without a radius, as dots in bands near the centre. Their brightness
  is the policy's probability for each.
- The theatrical policy shows a participant what the counterpart is about to
  do. That is a different experience from 0.3 and changes what a session can
  be evidence of; anything meant as evidence should be run blind, or with
  `?visual=experimental`.
- The Ghost Twin comparison is unchanged and is not drawn in this style. An
  Afterimage rendering of divergence was left undone rather than done badly.
