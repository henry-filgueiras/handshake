# 0009 — Schema version, simulation identity and build identity are different things

_2026-12-19. Extends 0003; replaces its "Cost" paragraph._

**Problem.** ADR 0003 made a recording a set of causes plus a digest, and
noted that `RECORDING_VERSION` describes only the file layout. So a file
could parse perfectly and replay to something that never happened, with the
digest check as the only (after-the-fact, unexplained) signal — and after any
behaviour change every earlier recording would simply "fail" with no way of
knowing which code would have passed.

**Decision.** A recording carries three separate identities:

| | Field | Maintained by | Changes when |
|---|---|---|---|
| File schema | `version` | hand | the JSON layout changes |
| Simulation | `sim.behaviour` | hand (`SIM_BEHAVIOUR_VERSION`) | same causes would give different behaviour |
| | `sim.params` | automatic | any declared tuning constant changes |
| | `sim.tickHz` | automatic | the logical clock rate changes |
| Build | `build.app`, `build.commit`, `build.dirty` | automatic | every release / commit |

Compatibility is decided by the **simulation** identity and confirmed by the
**digest**; never by the schema version and never by the build. A renderer,
audio or observatory change therefore invalidates nothing.

**Why a hand-maintained behaviour version at all**, when a hash of the source
would be automatic? Because most source changes are not behaviour changes
(comments, traces, refactors), and a hash would declare every one of them
incompatible — the opposite failure. The version is a human claim; the
manifest makes the claim checkable:

`src/core/manifest.ts` records, per behaviour version, the parameter
fingerprint and a **behaviour fingerprint** — the combined digest of a fixed
battery of seven short sessions (`src/core/fingerprint.ts`: four adaptive
runs across seeds and mappings, echo, passive, yoked; ~50 ms). A test
requires the code to match the entry for its own version and forbids editing
earlier entries. Behaviour cannot drift without the test failing, and the
only way to make it pass again is to bump the version and add an entry. The
manifest also pins each fixture's digest, so fixtures cannot be quietly
regenerated either.

The same battery runs in the browser (`handshake.selfCheck()`, Session tab).
That turns a documented theoretical limitation — transcendental functions
may round differently between JavaScript engines — into something a person
can test on the machine in front of them.

**Assessment.** `assess()` (`src/core/provenance.ts`) crosses stated identity
(match / absent / mismatch) with the digest (reproduced / not), giving six
statuses (docs/recordings.md). The rule for presentation: **whenever the
digest does not reproduce, the session may still be opened, and is labelled
an exploratory replay everywhere it is shown.** A schema that cannot be read
is refused outright (`RecordingError`).

**Existing recordings.** Schema 1 files load unchanged and assess as
`legacy-reproduced` or `legacy-diverged`. The bundled fixtures were *not*
re-stamped: they remain schema 1 with their original digests, which keeps the
legacy path exercised by real files and makes no claim about their origin
that was not recorded at the time.

**Not built.** A registry of historical simulations inside the application.
Recovery is by checking out `build.commit` and running `npm run verify`
(docs/recordings.md). A registry becomes worth having when several behaviour
versions must be compared in one process — which is the Ghost Twins problem,
and should be designed with it.

**Costs.** One more thing to bump by hand, guarded by a test. The behaviour
fingerprint is a sample, not a proof: a change that affects none of seven
sessions over 15 simulated minutes would pass (the fixture digests and the
behavioural tests are further nets). The digest remains 32-bit FNV-1a and
still does not cover traces; changing it would orphan every existing
recording, and it is a regression alarm, not a security boundary.
