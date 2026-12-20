# Observations

A running record. Each entry is marked **Observed** (seen in a run, a trace or
a measurement), **Inferred** (an explanation consistent with what was seen but
not separately verified) or **Speculative**.

Everything "observed" here was observed in simulation with synthetic
participants, or in a headless browser. No person has played the instrument,
and nobody has listened to it.

## Changes made after watching the running system

1. **A belief could freeze.** *Observed:* in the interruption scenario one
   seed ended with `together` at 0.96 and stayed there indefinitely.
   *Cause (verified in the trace):* once the organism had played along with a
   phrase twice it skipped its post-phrase response; with no response there
   was no expectation, no outcome, and so no further evidence of any kind.
   *Change:* it now still decides on a response after playing along. Beliefs
   also gained a 2 % floor so no frame becomes unrecoverable.

2. **Playing along was mistaken for being interrupted.** *Observed:* when the
   organism placed an accompanying note on the participant's predicted onset,
   that same onset was logged as the participant "cutting across" the phrase
   the organism was awaiting a reply to. *Change:* overlap is now judged only
   against the awaited phrase itself.

3. **The convention store ignored its capacity.** *Observed:* a one-hour run
   ended with 60 conventions against a capacity of 24 (caught by the long-run
   test). The newest convention was always the weakest, so the eviction rule
   never removed anything. Fixed.

4. **It did not quieten when left alone.** *Observed:* per-minute counts of
   self-started phrases were flat over ten minutes. The hazard used the best
   learned value among silence strategies, and the best of three rotating
   options decays slowly. *Change:* a running estimate of how worthwhile
   calling out has recently been. Now the first minute after a participant
   leaves is the busiest in aggregate and the rate settles at roughly one to
   two soft phrases a minute. *Note:* that floor may still be too chatty or
   too quiet for a real room; untested with people.

5. **Menu hidden behind the observatory; observatory unusable on a phone;
   Session tab not refreshing after "end".** Found by the headless tour. Fixed.

6. **Phone reeds too close together.** *Observed:* 23 px between reeds at
   mid-length on a 390 px-wide screen. The layout now sizes by width in
   portrait: 36 px.

4. **A phrase that was never played can be scored as answered.** *Observed
   (2026-12-19, during the engineering review):* outcome records with
   `latencyTicks: -Infinity` and no matching expectation — 5 of 972 outcomes
   over 24 sessions with interrupting or wandering participants.
   *Cause (read in the code, consistent with the traces):* a stale reference
   to the awaited reply survives the abandonment of an unstarted plan.
   *Not changed:* the fix alters behaviour and belongs with a behaviour
   version bump. ADR 0012.

## Behaviours that emerged

**A mutual mistiming cascade from one low-probability act.** *Observed*
(seed 4, interruption scenario, before fix 2; ticks 17947–18811): after many
clean exchanges, with `together` believed at 2 %, the organism happened to
sample it and played along with the participant's phrase. Its last
accompanying note sounded after the participant had stopped. The scripted
participant took that note as the organism's reply, waited its usual pause,
and began again — exactly as the organism's actual reply started. Each
overlap raised `together`; within four exchanges it was at 0.94 and both were
talking over each other on every turn. *Inferred:* this is the shape of the
"representative interaction" in the brief, produced by the frame belief
rather than written down anywhere. *Caveat:* the participant was a script with
one fixed rule; a person might resolve it in one turn or not notice it.

**Giving way.** *Observed:* under the interrupting participant the organism
dropped the rest of its phrase 0–4 times per run; against the Wanderer 8–21
times. Whether it yields is a draw from the frame belief at that instant, so
after sustained overlap it stops yielding.

**Tiring.** *Observed* (seed 1, repeated motif): a spell in which `together`
was believed, the organism played along with every phrase and also replied,
stamina fell from 1.0 to 0.04 in about 100 s, and for four turns every
strategy but `rest` was unavailable. It then recovered. *Speculative:* to a
person this may read as the organism going quiet after a busy passage for no
visible reason — or as sulking. It is neither designed nor prevented.

**Imitation first, then departure.** *Observed:* with new material `mirror`
is the commonest reply; after about four hearings of the same motif it is
rare, and replies are variations, extensions, truncations, recalled motifs
and learned answers.

**Leaving a phrase unfinished.** *Observed:* `truncate` is chosen regularly
once a motif is familiar. *Speculative:* a person may hear an invitation to
complete it. If they do, the organism's prediction ("they will repeat the
motif") is met and the strategy is rewarded; nothing detects completion as
such.

**Recall after absence.** *Observed:* in the minutes after a participant
leaves, 4–6 of the organism's self-started phrases per run recall or reprise
earlier material, including motifs first heard from the participant, placed in
the register where they were learned. Consolidated motifs keep most of their
strength over five simulated minutes.

**New motifs of its own.** *Observed:* `extend`, `vary` and recombination
produce shapes stored with origin `invented` and their parent motifs. The
Motifs tab marks any such motif the participant later plays back.
*Not observed:* a participant adopting one — the synthetic participants never
imitate. Whether a jointly owned motif arises is an open question for human
sessions.

**Mis-segmentation by pause.** *Inferred, not verified in a trace:* `vary`
can double one gap in a phrase; a participant who treats that gap as the end
of the organism's turn will come in over the remainder.

**A replay looks responsive to anyone who waits for it.** *Observed*
(`npm run signatures`, 8 seeds): against a scripted turn-taker the yoked
replay — which hears nothing — has 61 % of the participant's phrases followed
by one of its own within four seconds, and 56 % of those "replies" resemble
what the participant played (its source session used similar material).
Against a participant who ignores it, replay and organism are
indistinguishable on timing statistics (0.28 vs 0.31). Only intervention
separates them: the same moment replayed with different inputs changes the
organism's and the echo's behaviour every time and the replay's never.
*Inferred:* a blind human participant who is a polite turn-taker may credit
the replay with listening. This strengthens the case for the yoked control and
for not trusting impressions of responsiveness — the brief's warning about
agency attribution, measured.

## Ghost Twin: what the first comparisons showed (0.3.0)

From `npm run ghost:experiments` (six scripted participants × 16 seeds × 6
variants, three minutes each, plus the fixtures; full account in
`docs/ghost-twin.md`). Recorded here because several were not expected.

- **Strategy-value learning is the smallest of the organism's adaptations by
  its effect on what is played.** Holding it still always eventually changes
  a choice against a playing participant, attributably (same random draw,
  strategy values alone sufficient, 88 of 88), but the resulting performance
  shares 70–77 % of its notes with the original where re-rolling the dice
  shares 31–37 %. The commission's central variant produces the subtlest
  twin.
- **Most of what the encounter leaves in the organism is in its memory of
  material**, not in its policy: the read-only motif store gives a twin as
  unlike the original as different dice do, with a clear change of character
  (mirroring up ~20 points of all decisions, `answer` nearly gone).
- **Open-loop replay has a measurable cost, about as large as the effect of
  freezing the policy.** The dice-only control earns 0.04–0.06 less mean
  reward than the original in every turn-taking scenario although nothing
  about the organism differs. The participant's replies were contingent on
  the original. This quantifies the coupling problem CHECKPOINT predicted and
  rules out any reward comparison between twins.
- **The policy's dice outlast divergence; the motor dice do not.** The policy
  stream draws once per decision and stays in step for as long as twins make
  the same number of decisions (median share of later decisions on the same
  draw: 1.00 in turn-taking). The motor stream is first to fall out of step
  in most runs.
- **A different note can precede any different decision.** With the frame
  belief held, accompaniment (governed directly by the sampled frame)
  differs before any strategy selection does. This is why `belief` is a
  landmark of its own.
- **Alone, most held mechanisms change nothing** (conventions 0 of 16;
  strategy values 5 of 16; motif store 6 of 16), as they should. But not
  never: the organism's own unanswered calls move its strategy values, and
  that occasionally changes a later call.
- **The refactor CHECKPOINT expected was not needed.** Interventions are
  guards at state-write points, not a parameter object (ADR 0013).

## Open questions

- Is the echo control as compelling as the organism in a blind session? This
  is the first thing to find out.
- Does anyone perceive the frame belief at all — the difference between an
  organism that waits and one that plays over them?
- Is the hearing-threshold mechanism noticeable, and is it read as flinching?
- Is one reply strategy per turn, drawn from eight, legible — or does the
  variety read as randomness?
- Does the visible history (drifting marks) help people recognise that a
  reply was related to what they played?

## Left unimplemented, on purpose

- **Attention to warmth.** The organism can read the warmth field but ignores
  it. Biasing where it plays toward (or away from) warm sites would give the
  shared residue a behavioural role.
- **A model of the participant's vocabulary** beyond conventions (e.g. which
  of its own motifs the participant can reproduce), which would let
  `truncate` become a real test with a recorded hypothesis.
- **Learning the frame likelihoods** instead of fixing them.
- **Curiosity as learning progress**, replacing the fixed preferred-surprise
  curve.
- **Remapping mid-session** (the mapping is fixed per session; changing it
  live is a small change to `Simulation` and a large experiment).
- **Persistence across sessions** (motif memory survives pauses within a
  session only; nothing is stored between sessions).
- **A second organism** in place of the human, for studying convention
  formation without us.
