# Limitations, and interpretations to avoid

## What has not been evaluated

- **No human has played this.** Every behavioural claim comes from synthetic
  participants following fixed rules. The research question — whether a
  person will spontaneously try to repair a misunderstanding — is entirely
  open. The tests show that misalignment and realignment *occur in the
  organism's dynamics*; they say nothing about whether a person notices,
  cares, or acts.
- **Nobody has listened to it.** The sound was designed from first principles
  (tuning, envelopes, partials, reverb) and measured for level and headroom.
  Whether it is beautiful, bland or irritating is unknown. The previous
  prototype's "utensils on plates" problem may or may not be solved; the
  attack transient and the inharmonic shimmer of the human voice are the
  first things to check by ear.
- **Not tested on a physical iPhone.** Touch was exercised in emulation
  (390×844, synthetic touch events). Real-device audio unlocking, latency and
  multi-touch are untested. Safari and Firefox were not run at all; only
  Chrome.
- **Visual judgement is from still screenshots**, not motion.

## Interpretations to avoid

- *"The organism wants / likes / is hurt by…"* It has values for response
  strategies and a threshold that rises after loud input. The observatory
  shows these as numbers; resist narrating them.
- *"It learned my motif."* It stored a shape that matched what it perceived,
  to within a tolerance generous enough that different phrases can merge.
- *"It decided to interrupt me."* It sampled a frame in which overlapping is
  normal. With 2 % probability it does that even when it believes otherwise.
- *"Reward"* is a learning signal inside the organism. It is never shown to
  the participant and is not a score of the session.
- The behavioural tests passing does **not** demonstrate emotional
  engagement, perceived agency, or musical quality.

## Known weaknesses

- **Strategy values barely differentiate against a participant who always
  answers.** Reward depends on how surprising the reply is relative to the
  prediction; a participant who replies identically to everything rewards
  every strategy equally (~0.6). Differentiation needs a partner who responds
  differently to different things — i.e. a person. Unverified that it then
  learns anything a person would recognise.
- **Similarity is lenient.** Three-note phrases differing in one interval are
  the same motif. This is deliberate coarseness but may make the organism
  seem inattentive to changes a person considers significant.
- **Single notes are all one motif.** Sparse one-note play gives the organism
  little to work with.
- **The frame likelihoods are hand-set.** They produce plausible dynamics;
  they are not fitted to anything.
- **Passive condition is detectable** in blind mode simply because nothing
  ever answers. That is the condition, but it means "blind" is really a
  three-way question plus a null.
- **Yoked condition uses one bundled recording**, so its opening is the same
  every time; a repeat participant could recognise it.
- **The human voice's simultaneous same-site impulse is invisible to the
  organism** while it plays that site (efference copy). Rare; documented in
  `SelfMonitor`.
- **Behavioural determinism holds per engine.** Replays are bit-identical in
  the same JavaScript engine; floating-point transcendental functions
  (`exp`, `log`, `pow`) are not guaranteed identical across engines, so a
  recording made in Chrome might in principle diverge in Safari. The digest
  check in the Session tab will say so if it does.
- **Recordings do not pin code version.** A recording replays against the
  current organism. After a behaviour change old recordings replay
  differently (and their digests fail, which is how you know).
- **Log growth.** State traces are kept at 4 Hz for the whole session; an
  hour is a few tens of megabytes of objects. No pruning.
- **Audio is not deterministic or recorded.** Reverb and noise textures use
  `Math.random`; only behaviour is reproducible.
- **Accessibility**: the primary experience is pointer-only and wordless by
  design; there is no keyboard way to play and no screen-reader experience.
