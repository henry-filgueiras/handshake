# 0011 — Marks: bookmarks with notes, outside the simulation

_2026-12-19._

**Decision.** A mark is `{id, tick, note?, createdAt?}`. Marks live in
`SessionController.annotations` and in `Recording.annotations` — beside the
simulation, never in it.

- **Not an input.** `Simulation` has no knowledge of marks; they are not in
  `inputs` and not in the digest. Tests place, edit and remove marks during a
  session and require byte-identical logs and digests.
- **No inferred meaning.** The note is whatever the person typed. The audit
  export adds *context* next to a mark (the transcript around it, the nearest
  decision) and labels it derived. Nothing generates or suggests a note.
- **Stable short ids.** `m1`, `m2`, … in order of creation, cited `@m17`.
  `annotations.next` only grows, so removing a mark never frees its number.
- **Logical time.** A mark names a tick. `createdAt` is wall-clock metadata
  for the reader, like a recording's.
- **Quiet during performance.** `M` (or *mark* in the corner menu, for touch)
  places one; the corner dot pulses once. No text appears and time does not
  stop. It works in a blind session: a mark reveals nothing about the
  counterpart.
- **Branches.** A branch keeps marks at or before the branch point; later
  ones name moments that no longer exist in it. Numbering continues.

**Naming.** The evaluator API already had `bookmark(name)` / `goto(name)`,
which save and restore the *whole session state* in memory for
counterfactual work. Those keep their names and meaning. The new, persistent,
annotatable thing is called a **mark** everywhere (`mark`, `marks`,
`annotate`, `unmark`, `gotoMark`) so the two are not confused. `gotoMark`
seeks inside the record; `goto` rewinds and branches.

**Not chosen.** Marking ranges; marks attached to decisions rather than
ticks (a person marks a moment, not a mechanism); free-text ids; storing
marks in `localStorage` (an exported file is the archive).
