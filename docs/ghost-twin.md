# Ghost Twin

*One recorded human performance, played to several differently built
counterparts — to hear and to measure what the encounter had made of the
organism.*

Open the Observatory (`O`), press `G`. This document says what the comparison
is, exactly what each counterpart variant changes, what the measurements mean,
what was found across many synthetic encounters, and what must not be
concluded. Everything in it can be reproduced with the commands at the end.

It is about a simulation. Nothing here is evidence about what a person
perceived, intended or felt.

![The Ghost comparison](images/ghost-twin.png)

## The idea

A session's recording holds its causes: the seed, the configuration and the
participant's timestamped touches (`docs/recordings.md`). Replaying those
touches to the unchanged organism reproduces the encounter exactly. Replaying
them to an organism in which one adaptive mechanism is held at its starting
state gives a **twin**: the same body, the same starting memory, the same
dice, the same touches — minus one way of being changed by them.

Where the Original and a twin stop playing the same thing, the held mechanism
had come to matter. Where they never do, it had not.

## Two questions, kept apart

| | **Alternate history** (the lanes, the sound) | **Local counterfactual** ("One decision") |
|---|---|---|
| What is done | The recorded touches are replayed from tick 0 to each twin; each lives the whole session | One recorded decision is recomputed with one component replaced |
| Held equal | Seed, initial state, every touch and its timing | The observation, the candidate actions and what each proposed, the sampled frame, the random draw |
| Answers | How would this counterpart have behaved *given exactly these touches*? | Did *this* choice depend on that component? |
| Does not answer | What the participant would have done. After a twin's first different note, the touches it receives were answers to someone else | What would have followed. It is one choice, not a future |
| Code | `src/eval/twins.ts` | `src/eval/counterfactual.ts` |

The two agree where they should: in all 88 synthetic sessions and fixtures in
which either found one, the first decision that the local counterfactual says
would change (strategy values → priors) is the first decision at which the
*Frozen policy values* twin chose differently (`tests/ghost.test.ts`,
`npm run ghost:experiments`).

## The variants

Each is the adaptive organism with switches set (`src/agents/interventions.ts`).
A switch is one guard at the place a mechanism writes its state; nothing is
re-tuned or duplicated. With no switch set the organism runs the code it ran
before switches existed: behaviour version 1, fingerprint `3b79dfeb` and the
three fixture digests are unchanged.

No variant is "no learning". Each line says what is held and what still adapts.

| Variant (`id`) | Held still | Still adapting | Follows from it without being switched |
|---|---|---|---|
| **Original** (`original`) | nothing | everything | — |
| **Frozen policy values** (`frozen-policy`) | `Policy.learn` writes nothing: every (context, strategy) value stays at its prior | use counts and the exploration bonus that shrinks with them; call value; motif memory and habituation; conventions; frame beliefs; timing | Rewards are still computed and traced (value before = after). Choices still change over a session through use counts, habituation and frames |
| **No convention learning** (`no-conventions`) | no cue→response association is ever stored | strategy values, use counts, call value, motif memory, frames, timing | The organism always expects the other to repeat their last phrase, which changes the surprise and so the reward that strategy values learn from. `answer` is never a candidate, which changes every choice probability where it would have been |
| **Innate repertoire only** (`innate-repertoire`) | the motif store is read-only: the two innate motifs, never reinforced or habituated | strategy values, use counts, call value, frames, timing | A phrase is "familiar" only if it resembles an innate motif and never "saturated". Conventions can only form between innate motifs. Most rewards use the neutral surprise |
| **Fixed frame belief** (`fixed-frames`) | the belief over alternate / together / absent stays at its prior (0.50 / 0.12 / 0.38) | strategy values, use counts, call value, motifs, conventions, timing | A frame is still *sampled* at every decision — from the prior. Yielding, playing along and initiative no longer follow the exchange |
| **Perpetual stranger** (`stranger`) | all of the above, plus use counts, call value and timing expectations | only what lives within an exchange: perception (threshold, attention), phrasing, stamina, the recent-use penalty | Everything above, together |
| **Same organism, new dice** (`redraw`) | nothing | everything | A **control**, not an ablation: same mechanisms and innate motifs, every other random stream re-seeded. Shows how different two performances become from chance alone |

Always active in every variant: perception with its adapting threshold and
attention, phrase segmentation, stamina, the penalty for recently used
strategies. `npm run ghost -- --list` prints the same table from the code, and
`handshake.variants()` returns it. Arbitrary combinations of switches are
legal in a recording's config and from the command line and API; the named
ones are those offered in the interface.

### Why these

*Frozen policy values* is the commission's required variant. The second
targeted ablation was chosen from what the architecture actually has: the
organism's memory of *this participant's material* lives in two places —
conventions (what follows what) and the motif store (what has been heard).
Both are offered, because they answer differently (below). *Fixed frame
belief* and *Perpetual stranger* were cheap once the switches existed and
bound the question from the other side: how much of the behaviour is carried
by anything learned at all. The dice control exists because without it no
difference has a scale.

## Reading a comparison

### Landmarks

For a pair of twins the comparison reports the **first** time each kind of
difference appears (`LandmarkKind` in `twins.ts`). In causal order:

| | First time that… |
|---|---|
| `perception` | the same sounded note was perceived differently (or by only one) |
| `interpretation` | the same phrase was taken as a different context or filed differently in memory |
| `belief` | the frame belief differs after the same evidence (or the evidence differs) |
| `weighing` | at the same decision, the options carried different utilities |
| `candidates` | at the same decision, different strategies were available |
| `dice` | a random stream is at a different position: from here the twins no longer roll the same dice |
| `selection` | a different strategy was chosen, or only one twin decided |
| `plan` | the same strategy was chosen and produced different notes |
| `note` | the first note not identical in tick, reed, length and loudness |
| `audible` | the first note with no partner on the same reed within 150 ms |

Decisions are aligned between twins by `(tick, trigger)`, which survives
divergence where per-instance decision ids do not.

**"Meaningful divergence" is defined as: an `audible` landmark exists.**
Differences that never reach a note a listener could tell apart are reported
as internal.

### Attribution, and its limit

At the first different selection the comparison checks whether both twins
used the **same random draw**. If so, the choice differs because the options
did, and each differing component (strategy values, use counts, motor cost,
habit penalty, frame discount, availability) is transplanted alone from one
twin into the other's options to see whether it suffices. If the draws
differ, nothing is attributed.

That is as far as attribution goes. After the first divergence the twins
remember different things, tire differently and consume different numbers of
random values; later differences compound. "56 % of notes shared after they
part" describes how unlike two performances became. It is not a measure of
how much the held mechanism "caused".

### Randomness

Each subsystem of the organism has its own forked random stream (perception,
encoding, frame sampling, policy, strategy generators, motor, initiative,
innate motifs). The switches themselves remove no draws: the guarded writes
draw nothing. But a twin that *behaves* differently draws differently — a
different strategy asks its generator for different numbers, a different plan
draws different motor jitter — and from that point the same seed no longer
gives it the same dice in that stream.

- Every decision trace now records the position of every stream when the
  decision began (`TraceDecision.rng`), so "same seed" is never assumed to
  mean "same dice": it is checked.
- The `dice` landmark is where a stream first falls out of step. Differences
  before it follow from the intervention alone. Differences after it are a
  mixture that these files cannot separate.
- The policy stream draws once per decision, so it stays in step for as long
  as the twins make the same number of decisions: in the turn-taking
  scenarios, the median share of later same-tick decisions still made with
  the same policy draw is 1.00. The stream that falls out of step first is
  almost always `motor` (table below).
- No random-number redesign was made. Keying draws by decision instead of
  drawing in sequence would keep more streams in step after divergence, but
  would change baseline behaviour (a behaviour-version bump and regenerated
  fixtures) for a gain in attribution that the `dice` landmark and the dice
  control already bound. See ADR 0013.

### Matching notes

Two notes are partners if they are on the same reed with onsets within 150 ms
(`MATCH_TOLERANCE_TICKS`); identical instants are paired first, then the
earliest free near neighbour; each note has at most one partner. **Exact**
means literal identity of reed and tick. **Agreement** is
2·partnered / (notes in A + notes in B).

This is a rule, not a judgement of musical likeness. Partners may differ in
length and loudness; two unpartnered notes may be the same gesture a third of
a second apart. *Differences only* listening plays the unpartnered notes of
the two compared twins, left and right. It points the ear; it is not an exact
subtraction, and the interface says so.

## What was found

`npm run ghost:experiments` — six kinds of synthetic participant × 16 seeds ×
6 variants, three simulated minutes each, plus the three bundled recordings:
594 comparisons. The participants are closed-loop while recording (they hear
and answer the Original) and are then replayed open-loop to each twin. Nothing
was selected: every seed is in every figure. Output of
`Ghost Twin experiments · 0.3.0 0701cdf+ · behaviour 1 params f8e371ce`:

```
one-motif — turn-taker repeats one three-note motif
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy        16/16    16/16      10.4s   38.4s   39.0s  16/16     0.77   0.67   1.00
  no-conventions       16/16    16/16      12.1s    8.8s    9.8s  16/16     0.63   0.62   1.00
  innate-repertoire    16/16    16/16       5.8s    6.0s    6.5s  16/16     0.38   0.36   1.00
  fixed-frames         16/16    16/16       9.7s   26.6s   12.3s  16/16     0.67   0.65   1.00
  stranger             16/16    16/16       5.8s    5.9s    6.5s  16/16     0.34   0.33   1.00
  redraw               16/16    16/16       2.3s    2.3s    2.9s      —     0.35   0.35   0.00

two-motifs — motif A for ten turns, then motif B
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy        16/16    16/16      10.4s   37.9s   38.5s  16/16     0.76   0.69   1.00
  no-conventions       16/16    16/16      12.1s    8.8s    9.8s  16/16     0.60   0.59   1.00
  innate-repertoire    16/16    16/16       5.8s    6.0s    6.5s  16/16     0.19   0.17   1.00
  fixed-frames         16/16    16/16       9.7s   26.6s   12.3s  16/16     0.69   0.67   1.00
  stranger             16/16    16/16       5.8s    5.9s    6.5s  16/16     0.16   0.14   1.00
  redraw               16/16    16/16       2.3s    2.3s    2.9s      —     0.37   0.37   0.00

new-each-turn — a new random phrase every turn
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy        16/16    16/16      12.1s   35.9s   38.2s  16/16     0.38   0.30   0.65
  no-conventions       15/16    15/16      68.4s  106.8s  117.1s  15/15     0.75   0.44   1.00
  innate-repertoire    16/16    16/16      11.7s   26.7s   26.7s  16/16     0.34   0.27   0.58
  fixed-frames         16/16    16/16      19.7s   21.5s   17.1s  14/14     0.22   0.17   0.45
  stranger             16/16    16/16      11.7s   23.9s   17.1s  15/15     0.20   0.16   0.48
  redraw               16/16    16/16       6.8s    4.5s    4.7s      —     0.11   0.11   0.00

interrupting — turn-taking; interrupts on turns 8–13
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy        16/16    16/16      10.4s   37.6s   38.7s  16/16     0.70   0.60   1.00
  no-conventions       16/16    16/16      12.1s    8.8s    9.8s  16/16     0.52   0.51   1.00
  innate-repertoire    16/16    16/16       5.8s    6.0s    6.5s  16/16     0.33   0.32   1.00
  fixed-frames         16/16    16/16       9.7s   26.6s   12.3s  16/16     0.56   0.54   1.00
  stranger             16/16    16/16       5.8s    5.9s    6.5s  16/16     0.34   0.32   1.00
  redraw               16/16    16/16       2.3s    2.3s    2.9s      —     0.31   0.31   0.00

wanderer — random notes, deaf to the organism
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy        16/16    16/16       8.9s   25.2s   29.1s  16/16     0.39   0.33   0.81
  no-conventions       15/16    15/16      51.6s   62.8s   63.4s  15/15     0.58   0.34   0.71
  innate-repertoire    16/16    16/16       6.4s   19.5s   18.9s  16/16     0.25   0.20   0.73
  fixed-frames         16/16    16/16      10.3s   17.5s    6.8s  14/14     0.12   0.11   0.29
  stranger             16/16    16/16       5.8s   12.0s    6.7s  14/14     0.11   0.10   0.42
  redraw               16/16    16/16       5.5s    2.9s    3.7s      —     0.08   0.08   0.00

nobody — no participant at all
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy         5/16     5/16      42.8s   73.8s   74.2s    5/5     1.00   0.09   1.00
  no-conventions        0/16     0/16         —       —       —       —     1.00    —      —  
  innate-repertoire     6/16     6/16     100.3s  130.2s  122.9s      —     1.00   0.00    —  
  fixed-frames         16/16    16/16         —    26.6s   27.0s      —     0.15   0.00    —  
  stranger             16/16    16/16      18.3s   22.2s   22.6s      —     0.10   0.00    —  
  redraw               16/16    16/16         —     4.9s    5.4s      —     0.00   0.00    —  

fixture — the three bundled recordings
  variant             differs  meaningful  weighed   chose   heard  attrib.   agree  after  dice kept
  frozen-policy         3/3     3/3       9.2s   41.8s   42.7s    3/3     0.68   0.56   1.00
  no-conventions        3/3     3/3      13.1s    9.5s   10.1s    3/3     0.49   0.48   1.00
  innate-repertoire     3/3     3/3       5.7s    5.7s    6.2s    3/3     0.23   0.21   1.00
  fixed-frames          3/3     3/3       9.5s   35.0s   10.1s    3/3     0.59   0.55   1.00
  stranger              3/3     3/3       5.7s    5.9s    6.2s    3/3     0.22   0.20   1.00
  redraw                3/3     3/3       2.3s    2.2s    2.9s      —     0.32   0.32   0.00
```

Columns: *differs* — any note differs in any way; *meaningful* — an `audible`
landmark exists; *weighed / chose / heard* — median time of the first
different utilities / selection / unpartnered note, among runs where it
happened; *attrib.* — first different selection made with the same draw;
*agree* — median note agreement over the session, *after* — from the first
non-identical note on; *dice kept* — median share of later same-tick decisions
still using the same policy draw.

### Reading it honestly

**1. The effect of learned strategy values is real, attributable, and
modest.** Against any participant who plays, the *Frozen policy values* twin
eventually plays something else in 16 of 16 sessions per scenario (48 of 48
at 48 seeds). The first different choice comes late — a median of 36–38 s
into a turn-taking session, 25 s against a wanderer — and in **every one of
the 88 cases** it was made with the same random number and is reproduced by
transplanting strategy values alone. That is clean computational evidence
that by then the participant's history had changed what the organism chose.

But look at the scale. Against a turn-taker, the frozen twin still shares
**70–77 %** of its notes with the Original over three minutes. The dice
control — the *same* organism, re-rolled — shares only **31–37 %**. Holding
policy learning changes the performance far less than chance does. And in
aggregate behaviour (how often each strategy is used, how many notes, how
often it yields) the frozen twin is within noise of the Original on almost
every measure:

```
  one-motif
                                   notes       decisions    mirror share    answer share      rest share     initiatives        gave way    played along     mean rewardbelief: alternate
    (original mean)               146.75           51.19            0.05            0.17            0.03            0.00            1.00            3.31            0.61            0.96
    frozen-policy            -0.44±1.50      +0.00±0.00      +0.00±0.01      -0.02±0.01      +0.03±0.01*     +0.00±0.00      +0.06±0.11      +0.00±0.32      -0.02±0.00*     -0.00±0.00 
    no-conventions           +0.69±1.98      +0.00±0.00      +0.02±0.00*     -0.17±0.01*     +0.02±0.00*     +0.00±0.00      -0.06±0.17      -0.50±0.62      -0.03±0.00*     -0.00±0.00 
    innate-repertoire        +3.38±1.97      +0.00±0.00      +0.23±0.02*     -0.14±0.02*     -0.01±0.00      +0.00±0.00      +0.13±0.18      -0.06±0.54      +0.15±0.01*     -0.01±0.00 
    fixed-frames             +6.06±2.33      +0.13±0.09      +0.00±0.00      -0.01±0.01      +0.05±0.01*     +0.13±0.09      +0.25±0.21      +9.31±1.60*     -0.03±0.00*     -0.46±0.00*
    stranger                 +0.38±3.05      +0.19±0.10      +0.25±0.02*     -0.17±0.01*     +0.08±0.01*     +0.19±0.10      +0.31±0.22      +9.25±1.52*     +0.16±0.01*     -0.46±0.00*
    redraw                   -0.38±2.51      +0.19±0.10      -0.01±0.01      -0.01±0.01      +0.01±0.01      +0.19±0.10      +0.06±0.17      +0.56±1.23      -0.04±0.01*     -0.01±0.01 
```

(Mean paired difference from the Original ± standard error over 16 seeds;
`*` = more than three standard errors from zero, uncorrected.)

So: strategy-value learning leaves a fingerprint on *which* reply is chosen at
particular moments. It does not, in these encounters, change the character of
the performance. This matches a weakness already recorded in
`docs/limitations.md`: against a partner who always answers, every strategy
is rewarded about equally, and the values barely differentiate.

**2. What the organism remembers of the participant's material matters much
more.** *Innate repertoire only* parts from the Original at the first
recognised phrase (median 6 s) and shares 19–38 % of notes over the session —
dice-control territory — with large, consistent shifts in character: mirroring
rises by about 20 points of all decisions and `answer` all but disappears.
*No convention learning* is in between (52–63 % shared against a turn-taker),
and its first different choice is explained by availability in 65 of 81 cases:
`answer` simply was not on the table.

**3. Nulls are common and are shown.**

- With **nobody playing**, holding strategy values changes no note in 11 of
  16 sessions, holding conventions changes nothing at all in 16 of 16, and
  holding the motif store changes no note in 10 of 16. There was no one to be
  influenced by. (`specimens/alone.json`)
- Against a participant who **never repeats a phrase**, convention learning
  first matters at a median of 107 s, and in 1 of 16 sessions never does.
  Against a **wanderer**, likewise 1 of 16 (`specimens/wanderer.json`: 101
  identical notes over three minutes).
- At 48 seeds the picture is the same (frozen policy: 48/48 against any
  playing participant, 12/48 with nobody; conventions with nobody: 0/48).

**4. A surprise: the open-loop cost is measurable, and it is as large as the
effect of freezing the policy.** The dice control changes nothing about the
organism, so on average it should earn what the Original earns. It does not:
its mean reward is lower by 0.04–0.06 in every turn-taking scenario, at more
than three standard errors. The reason is the confound this whole method
carries: the participant was answering the Original. A twin that plays
something else is "answered" by replies timed and shaped for another
performance, and its learning signal says so. *Frozen policy values* shows a
reward difference of −0.01 to −0.04 — inside that artefact. **No reward or
"success" comparison between a twin and the Original can be read as an effect
of the intervention.** This is why the interface reports when and how twins
part, and does not score them.

**5. Fixed frames is mostly a different animal.** With the frame belief held
at its prior the organism acts as if absent 38 % of the time for the whole
session: against a wanderer it plays 82 fewer notes; alone, it calls out
three more times. Its first different note often precedes any different
*decision* (median 12 s against 27 s), because accompaniment is governed by
the sampled frame directly. It is a useful bound, not a subtle probe.

### Which dice go first

```
WHICH RANDOM STREAM STOPS BEING SHARED FIRST (count of runs; a run can name several)
  frozen-policy       motor 80 · frame 19 · initiative 13 · (a decision only one twin made) 4 · perception 2 · never 13
  no-conventions      motor 71 · frame 19 · perception 5 · initiative 3 · strategy 3 · (a decision only one twin made) 3 · never 22
  innate-repertoire   motor 79 · frame 13 · initiative 8 · (a decision only one twin made) 4 · perception 1 · never 14
  fixed-frames        motor 46 · frame 37 · initiative 19 · (a decision only one twin made) 18 · perception 3
  stranger            motor 54 · frame 30 · (a decision only one twin made) 17 · initiative 12 · strategy 6 · perception 3
  redraw              (different dice from the start, by construction) 99

WHAT ALONE WOULD HAVE PRODUCED THE ORIGINAL'S CHOICE AT THE FIRST DIFFERENT SELECTION (attributable runs only)
  frozen-policy       of 88: strategy values 88
  no-conventions      of 81: availability 65 · (no single component) 8 · strategy values 7 · frame discount (sampled frame) 1
  innate-repertoire   of 83: (no single component) 58 · strategy values 21 · motor cost (stamina or the proposed notes) 4 · frame discount (sampled frame) 1
  fixed-frames        of 79: frame discount (sampled frame) 67 · motor cost (stamina or the proposed notes) 4 · (no single component) 4 · strategy values 4
  stranger            of 80: (no single component) 57 · frame discount (sampled frame) 11 · strategy values 8 · use counts (exploration bonus) 7 · availability 3
  redraw              of 0: —
```

### Decision by decision

The local counterfactual applied to every decision the Original made, each
with its own recorded draw — no dice are involved, so this measure has no
randomness confound at all:

```
LOCAL SENSITIVITY OF THE ORIGINAL'S OWN DECISIONS (strategy values → priors, each with its own recorded draw; no dice involved)
  scenario         decisions  would change   mean shift   by thirds of the session   first change (median)
  one-motif            819      157 (19%)   0.096        0.053 → 0.105 → 0.129       38.4s  (0/16 never)
  two-motifs           793      152 (19%)   0.112        0.045 → 0.130 → 0.158       37.9s  (0/16 never)
  new-each-turn        623      162 (26%)   0.143        0.074 → 0.161 → 0.189       35.9s  (0/16 never)
  interrupting         869      159 (18%)   0.102        0.050 → 0.117 → 0.137       37.6s  (0/16 never)
  wanderer             918      270 (29%)   0.150        0.085 → 0.152 → 0.211       25.2s  (0/16 never)
  nobody                88         6 (7%)   0.048        0.007 → 0.068 → 0.054       73.8s  (11/16 never)
  fixture              140       23 (16%)   0.085        0.042 → 0.101 → 0.110       41.8s  (0/3 never)
```

Against a participant who plays, 18–29 % of the organism's choices would
individually have come out differently with its strategy values at their
priors, and the per-decision shift in its choice distribution grows two- to
three-and-a-half-fold from the first third of a session to the last. This is the
cleanest evidence here that the influence *accumulates*. It is still local:
a count of choices that would each have gone otherwise, not a simulation of
what would then have followed.

## Specimens

**A decision that turned on what had been learned** — bundled recording
`turn-taking` (seed 11, digest `37d6c9ed`), reproducible in the browser in
under a minute:

1. Open <https://henry-filgueiras.github.io/handshake/>, touch once, press
   `O`, then `G`, and click **turn-taking** beside *open:*.
2. The playhead is at 0:41.2, just before the twins part. Press `Space`. At
   0:42.70 the Original plays reed 10 — it has **extended** the participant's
   motif by one note. Press `D` to go back and `2` to hear the other twin:
   with frozen policy values it **bends** the motif's second note instead.
   `X` flips between them as they play.
3. Press `Enter`. Both made this decision at 0:41.79, in the same context
   (*saturated*: this motif had been heard many times), acting on the same
   sampled frame, **with the same random draw, 0.6981**. Their options
   differed only in strategy values: forty seconds of this participant's
   replies had raised five of them above their priors (most of all `truncate`,
   0.40 → 0.50, and `offer`, 0.50 → 0.56). That shifted every choice
   probability by a few points — enough for the same draw to land on `extend`
   in one and `vary` in the other. The local counterfactual beneath arrives at
   the same answer independently.
4. `S` puts one on each side; `U` leaves only what differs; `L` loops it.

From the shell: `npm run ghost -- fixtures/turn-taking.json --variants original,frozen-policy`.

It is a small thing: one note, chosen because the odds had moved by a few
percentage points. That is the honest size of the effect.

**Nothing to be influenced by** — `specimens/alone.json` (seed 1, nobody
plays). *Frozen policy values*, *No convention learning* and *Innate
repertoire only* all play the Original's fifteen notes exactly. The dice
control plays thirty-three, of which one falls near one of the Original's.

**An intervention with no effect on a real exchange** —
`specimens/wanderer.json` (seed 2): *No convention learning* is
note-for-note identical for three minutes, while *Frozen policy values*
shares only 35 %. It is the one seed in sixteen where this happened and is
bundled *because* it is the exception; `experiments/makeSpecimens.ts` records
how it was chosen.

## Limits and confounds

1. **Open loop.** Stated above and in the interface. It is the yoked control,
   inverted: from a twin's first different note it is in conversation with a
   recording. Divergence time and the first different decision are sound;
   everything downstream describes a counterpart talking past its partner.
2. **Shared seed is not shared dice** after the `dice` landmark.
3. **Sensitive dependence.** One different choice changes memory, stamina and
   expectation. Agreement after divergence is a description, not an effect
   size.
4. **Open-loop reward artefact** (finding 4): comparisons of reward, reply
   rate or anything else that depends on the participant's contingent
   response are confounded for every twin.
5. **Synthetic participants.** Every statistic above comes from scripted
   players. They are closed-loop, but they are not people; a person who
   responds differently to different things would differentiate strategy
   values more than these do. **No human recording has been compared.**
6. **Holding is not removing.** A held mechanism still occupies its place in
   the computation at its initial value (the prior values, the two innate
   motifs, the prior frame belief). A different initial value would give a
   different twin. The priors are hand-set (`params.ts`).
7. **Coupled consequences** are listed per variant. *No convention learning*
   also changes what strategy values learn from; *Innate repertoire only*
   also prevents most conventions. Single-mechanism language would overstate
   how separable these are.
8. **The matching rule** is coarse by design (150 ms, same reed).
9. **A known learning bug remains** (ADR 0012: a reward computed with
   `latencyTicks: -Infinity` when the participant overlaps a reply). The
   Original and its twins share it. It was deliberately not fixed here: the
   fix is a behaviour change and belongs to its own version bump.
10. **Nobody has listened to this.** The comparison player was verified by
    measurement: levels, stereo balance, that switching between identical
    twins is indistinguishable from not switching (−115 dB), that seeking
    fades rather than cuts. Whether two twins *sound* meaningfully different
    to a person, whether left | right is comfortable, and whether
    "differences only" is intelligible are questions for ears.

## Reproducing and challenging a comparison

A comparison is exported as a **recipe**, not a copy
(`handshake-comparison` v1, `src/eval/comparison.ts`): the source recording
by digest, the simulation and build that made the comparison, each twin's
switches, the matching rule and definitions; then **observations** (each
twin's behavioural digest and summary), **derived** results (landmarks,
attribution, matching counts, passages, local sensitivity, what each twin did
around each mark) and **caveats** — kept in separate sections so that what
was observed is never mistaken for what was inferred. It is about 25 kB next
to a recording that may be megabytes; *export with recording* embeds the
recording when a single file is wanted.

```sh
npm run ghost -- recording.json                              # every variant, as text
npm run ghost -- recording.json --variants original,frozen-policy,redraw --out comparison.json
npm run ghost -- recording.json --verify comparison.json     # follow the recipe again; exit 1 if anything differs
npm run ghost -- --list                                      # the variants, from the code
npm run ghost:experiments [-- --seeds 48] [-- --json rows.json]
npm run specimens                                            # regenerate specimens/
```

In the browser: `handshake.ghost({variants})`, `handshake.counterfactual({atSeconds, replace})`,
`handshake.variants()`, `handshake.ghostView()` (`docs/evaluating.md`).

Recordings of twins themselves are legal: a counterpart with switches is
written as recording schema 3 (`counterpart.interventions`). Ordinary sessions
are still written as schema 2, and schemas 1–3 are all read
(`docs/recordings.md`).

Everything stays on the machine it was made on. Comparisons are computed in
the page; exports are files the user saves.

## Using the comparison surface

| | |
|---|---|
| `Space` | play / pause |
| `←` `→` · `⇧←` `⇧→` | ∓1 s · ∓5 s |
| `1`–`4` | hear that twin (and compare it with the first) |
| `X` | switch between the two being compared |
| `S` | left \| right: the first twin on the left, the compared twin on the right |
| `U` | differences only |
| `H` | mute / unmute the participant |
| `D` | to just before where they part |
| `,` `.` | previous / next stretch that differs |
| `[` `]` | previous / next mark |
| `L` | loop the passage here (or drag across the lanes) |
| `Enter` | the evidence for the decision at the playhead |
| `G` | back to the session |
| `?` | show these on screen (Keylight, ADR 0014) |

Lanes: amber is the participant; each twin has one colour everywhere. A note
is dim where it has a partner in the twin it is compared with and bright with
a white edge where it does not. Diamonds under a lane are decisions, filled
white where the choice differed. The white line marked *they part here* is
the first clearly different note. The strip beneath is the whole session:
tinted where the two share notes, white where they do not.

Switching is done with levels, not by restarting anything: every twin is
always playing, silently, so `X` in mid-phrase continues the phrase in the
other voice.
