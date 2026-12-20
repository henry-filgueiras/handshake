# 0002 — Misunderstanding comes from a belief over interaction frames

**Decision.** The organism keeps a probability over three readings of the
interaction (`alternate`, `together`, `absent`), updates it from timing and
content evidence with leak, and *samples* from it at each point of action.

**Why.** The brief forbids scripting a misunderstanding and asks that
misunderstandings be intelligible in retrospect from the evidence each side
had. Turn-taking is where human and machine most naturally misread each
other, and a small Bayesian belief with ambiguous evidence produces misreadings
that are (a) not scheduled, (b) repairable by ordinary behaviour — waiting,
leaving room — and (c) displayable as real numbers. Sampling rather than
taking the maximum means it keeps several interpretations alive and
occasionally acts on a minority one, which is where the most interesting
episode so far came from (observations § "mutual mistiming cascade").

**Alternatives.** A state machine over modes (rejected: it *is* a script, and
its transitions would be the designer's story). A single adaptive "turn gap"
parameter (rejected: can be wrong only quantitatively). A learned sequence
model over events (deferred: opaque, and needs data we do not have).

**Risk.** The likelihood table is hand-written. It encodes the designer's
view of what evidence means. It is exposed in the observatory and in
`params.ts` so it can be argued with.
