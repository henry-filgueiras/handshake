# 0013 — Ghost Twin: interventions as guards, twins as replays, two kinds of counterfactual

_2026-12-19._ Semantics and results: `docs/ghost-twin.md`.

**Decision.** A counterpart variant is the adaptive organism plus a small set
of named boolean switches (`Interventions`, `src/agents/interventions.ts`),
carried in the counterpart's config and therefore in a recording. Each switch
is a guard at the one place a mechanism writes its state. A comparison is a
set of ordinary, independent `Simulation`s given one recording's inputs.

## Why guards, not parameters or a second organism

CHECKPOINT (0.2.0) expected this commission to need a per-instance parameter
object threaded through the organism. It did not. The question asked is
"what if this mechanism had not been changed by the encounter", and that is
answered by *not writing* — `Policy.learn` returns early, the motif store is
read-only, a frame update records its evidence and keeps the prior. A
handful of guards in four files. The tuning constants are untouched, `sim.params`
stays per-build, and the unswitched organism executes the same code as
before: behaviour version 1, fingerprint `3b79dfeb`, fixture digests
unchanged. A parameter object remains the right design for *differently
tuned* organisms; that is a different experiment and still unbuilt.

Rejected: a subclass or copy per variant (drifts from the original, and "the
same organism minus one thing" stops being true by construction).

## Labels

A variant is named for what is held (*Frozen policy values*), never for a
judgement (*no learning*): every single-switch variant keeps most adaptive
mechanisms. Each variant carries three sentences — what changes, what stays
active, what follows from the switch without being switched — and the
interface, the CLI and the export all print them from that one place.

## Recording schema 3, written only when needed

A counterpart with switches cannot be described by a schema-2 file, and a
schema-2 reader that ignored the field would silently replay the wrong
organism. So `counterpart.interventions` is schema **3**, written only for
such a counterpart. An ordinary session is still written as schema 2 and is
byte-compatible with 0.2.0 builds. Unknown switches are refused on import,
not dropped. Readers accept 1, 2 and 3.

## Two counterfactuals, never blended

- **Alternate history** (`eval/twins.ts`): whole-session open-loop replays.
- **Local decision counterfactual** (`eval/counterfactual.ts`): one recorded
  decision recomputed from its own trace with the same candidates, frame and
  draw, and a component replaced.

They are separate modules, separate places in the interface, and are
described side by side wherever either appears, because each is routinely
mistaken for the other. They are also each other's check: for *Frozen policy
values* the first locally flipped decision must be the twin's first different
selection, and is, in every session tested.

To make the local form possible the trace was extended: every available
option now records what its generator proposed (`detail`, `sites`), so "what
would it have played instead" is read, not re-simulated. Where a trace lacks
this (recordings regenerate traces on replay, so in practice only foreign
logs), the counterfactual says it cannot be computed rather than guessing.

## Randomness: measure, do not redesign

Streams are forked per subsystem, and the guards consume no draws. Divergent
*behaviour* still shifts later draws. Options considered:

1. *Key every draw by (stream, decision)* so streams stay aligned after
   divergence. Cleaner attribution, but it changes what the baseline organism
   draws: a behaviour-version bump, regenerated fixtures and every existing
   recording reclassified `sim-mismatch`, for a property that matters only
   after the first divergence — where open-loop replay is already unsound for
   a deeper reason.
2. *Burn compensating draws in the twin.* Fragile, and it would make the twin
   a different program from the original.
3. **Record stream positions and report where they part.** Chosen. `Rng`
   counts its draws (a counter; no behavioural effect), every decision trace
   records every stream's position, the comparison emits a `dice` landmark,
   attribution is claimed only for a selection made with the same draw, and a
   `redraw` control (same organism, other dice) gives every difference a
   scale.

## Alignment across twins

Decision, phrase and motif ids are per-instance counters and stop
corresponding after divergence. Decisions are aligned by `(tick, trigger)`;
notes by the matching rule (same reed, onsets within 150 ms, one partner
each). Both keys are stated in the export.

## What "meaningful" means

A divergence is called meaningful when at least one note has no partner under
the matching rule. Earlier, finer landmarks (utilities, beliefs, dice) are
reported as internal. The definition is mechanical so that the frequency of
meaningful divergence can be counted without judgement — and it is coarse:
see the limits in `docs/ghost-twin.md`.

## A comparison is a recipe

The export names its source by digest and carries switches, rule and
definitions; observations, derived results and caveats are separate sections.
`verifyComparison` follows the recipe again. The recording is embedded only
on request. Nothing is uploaded anywhere.

## Consequences

- `Assimilation.motifId` and `TraceInterpret.motifId` may be `null` (a phrase
  compared with a read-only store and matching nothing). Never in an ordinary
  session.
- The audible comparison plays precomputed notes and holds no simulation, so
  transport bugs cannot become simulation bugs (`ghost/player.ts`).
- Not done: twins of the echo, passive or yoked counterparts (nothing to
  hold); per-instance tuning; any closed-loop twin (it would need a model of
  the participant, which is exactly what this project declines to invent).
