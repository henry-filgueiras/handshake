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
  Chrome/Chromium. This now matters more: the instrument is public, and the
  first visitors on iOS will be the first test.
- **The deployed site has been exercised only by automation** (the same
  headless checks as the local build, run against the live URL).
- **Visual judgement is from still screenshots**, not motion. This now
  matters much more: Afterimage (0.4) is a picture *of* motion — things
  travelling outward, trails, fringes that stand or drift — and nobody has
  watched it. Trail length, fringe speed, fade times and overall brightness
  were chosen from stills.
- **Afterimage's performance was measured on one machine, headlessly** (Apple
  M5 Pro, Chromium through Metal: `docs/afterimage.md` § Measured). Not
  measured: a headed browser on a display, Safari, Firefox, any phone, heat or
  battery over a long session. Its fallbacks (no WebGL2, software WebGL, a
  lost context, reduced motion) were exercised by automation only.
- **Whether the picture agrees with the sound at the ear is unverified.** The
  design subtracts the latency the browser reports; nobody has looked and
  listened at once, on wired or wireless output.

- **Ghost Twin has been compared only on synthetic sessions.** No recording
  of a person has been put through it. Its sound was verified by measurement
  (levels, balance, click-free switching and seeking), not by listening:
  whether two twins are audibly different to a person, whether left | right
  is comfortable and whether "differences only" is intelligible are unknown.
  Its full list of confounds is in `docs/ghost-twin.md` § Limits.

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
- *"This is what it would have played if it hadn't learned from me."* A twin
  is the organism given your recorded touches with one mechanism held still.
  You were answering the original; after the twin's first different note it
  is answering someone who is not answering it. And "held still" means held
  at a hand-set starting value, not absent.
- *"The twin did worse."* Every twin earns less of the organism's internal
  reward than the original — including the control that changes only the
  dice — because the recorded replies were timed for another performance.
  Twins are not scored, and should not be.
- *"They agree 70 %, so learning accounts for 30 % of the behaviour."* The
  same organism with different dice agrees about 35 %. Agreement after
  divergence describes two diverged histories; it apportions nothing.

## Known weaknesses

- **An open session now shows what the counterpart is about to do.** The
  theatrical picture draws its intentions and what it gives up (ADR 0015). A
  participant who can see an answer coming is in a different experiment from
  one who can only hear it. Anything meant as evidence about what people infer
  must be run blind (which forces the actions-only picture) or with
  `?visual=experimental`. Sessions from 0.4 and from 0.3 are not comparable
  on this point unless that was done.
- **The picture's glow is a model, not the sound.** Brightness follows
  closed-form envelopes written to match the audio engine's; if the engine's
  envelopes change, `src/present/envelope.ts` has to change with them, and
  nothing checks that they agree.
- **Keylight guesses the keyboard until it has seen it.** Which characters
  need Shift is assumed (US layout) until observed or reported by the browser
  (ADR 0014, revision). The guess affects only what Shift lights, never what a
  key does.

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
  (`exp`, `log`, `pow`, `cos`) are not guaranteed identical across engines,
  so a recording made in Chrome might in principle diverge in Safari.
  *Since 0.2.0* this can be tested rather than feared: *self-check this
  browser* (Session tab) or `handshake.selfCheck()` runs a reference battery
  and compares it with the manifest, and recordings name the engine that
  made them. Verified equal: Chromium on macOS and on Linux, Node 26.
  **Safari and Firefox have still not been run.**
- **An old recording needs old code.** *Was (0.1.0):* recordings did not pin
  a code version; after a behaviour change they replayed differently with no
  explanation. *Now:* a recording states its simulation and commit, import
  says exactly what does not match, and docs/recordings.md gives the
  recovery procedure. What remains true: the application runs one simulation
  — its own — so a recording from another behaviour version opens here only
  as an exploratory replay.
- **The digest covers behaviour, not explanation.** It hashes impulses and
  commands. Trace records (the organism's account of why) are regenerated by
  whichever build replays; an identical digest does not prove identical
  traces. Recordings made before 0.2.0 carry no identity at all.
- **The behaviour fingerprint is a sample.** Seven sessions, fifteen
  simulated minutes. A behaviour change that touches none of them would not
  trip the manifest test (fixture digests and behavioural tests are further
  nets, not a proof).
- **A known learning bug** (found 2026-12-19, not fixed because fixing it
  changes behaviour): when the organism abandons a phrase it had planned but
  not yet begun because the other party started playing, it can still score
  that phrase as "replied to" and learn from it. About 0.5 % of outcomes
  against interrupting participants; none in the bundled recordings. Such
  outcome traces have `latencyTicks: -Infinity`. ADR 0012.
- **Log growth.** State traces are kept at 4 Hz for the whole session; an
  hour is a few tens of megabytes of objects. No pruning. The evaluation
  overlay rescans the whole log while it is on.
- **Audio is not recorded.** Only behaviour is reproducible; sound is
  re-synthesised. *Since 0.2.0* the reverb and noise textures are seeded, so
  an offline render is repeatable.
- **Marks are bookmarks, not measurements.** A mark records that someone
  pressed a key at a tick, and what they later wrote. Reaction time, and the
  gap between noticing and pressing, are not modelled.
- **The observatory on a phone** is usable but cramped; it is a desk tool.
- **Accessibility**: the primary experience is pointer-only and wordless by
  design; there is no keyboard way to play and no screen-reader experience.
