# 0015 — Two visual policies: what the picture may know

_2026-12-19._

**Problem.** ADR 0006 held that nothing on the instrument reports the
organism's internal state, so that a participant can only learn about the
counterpart by playing with it, and so that a blind session looks the same
whatever the counterpart is. Afterimage (0.4) exists to show preparation: the
notes the organism intends, the ones it has committed to, and the ones it
gives up. That is internal state, on the instrument.

**Decision.** The picture reads a *scene* (`src/present/scene.ts`) built under
one of two policies, and the policy is applied where the scene is built, not
where it is drawn:

- **experimental** — the scene is built from impulses and motor commands
  only: events that are in the behaviour digest and that any counterpart
  produces in the same form. Trace events are not read. Intentions,
  alternatives, expectations, recognition and ancestry are not withheld from
  the renderer; they do not exist in the scene.
- **theatrical** — the scene also reads the adaptive organism's traces.

A blind session forces `experimental`, regardless of the stored setting, the
address (`?visual=theatrical`) or the interface. When a blind is lifted (the
session is ended) the scene is rebuilt under the chosen policy.

Outside blind sessions the default is `theatrical`.

**What this supersedes.** ADR 0006's rule now holds for blind sessions and
for `?visual=experimental`, not for the default open session. ADR 0005
(every visual element corresponds to something causal) stands, with one
addition: embellishment that corresponds to nothing (trail, bloom, grain) is
allowed and is listed as such in the legend and in `docs/afterimage.md`.

**Why not keep the old rule everywhere.** Because the commission is to make
preparation and abandonment legible, and they cannot be made legible from
actions alone: an abandoned note is, by definition, an action that did not
happen.

**Why a committed note is allowed in the experimental picture.** A motor
command is issued ≥ 120 ms before it sounds and is in the digest. Every
counterpart that acts issues them in the same way (echo, yoked and adaptive
alike), so a bead appearing 120 ms early says "a note is about to sound here"
and nothing about what kind of thing decided it.

**Consequences.**

- An open session is no longer evidence about what a person can infer from
  sound and reeds alone. Evidence needs a blind session or the experimental
  policy. `docs/limitations.md` says so.
- The Picture tab (legend, census, plans) is part of the Observatory and is
  sealed with it during a blind session.
- Checked: `tests/present.test.ts` (an experimental scene equals one built
  from a log with every trace removed; no trace-derived primitive is ever
  tallied) and the browser checks (six blind sessions over four hidden
  conditions, with the settings asking for theatrical: the policy in force is
  experimental and nothing trace-derived is drawn).
- A residual difference remains and is inherent: counterparts *behave*
  differently, so their pictures differ as their sounds do. The policy removes
  privileged information, not behaviour.
