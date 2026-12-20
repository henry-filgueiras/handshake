# 0003 — Recordings store causes; behaviour is regenerated

**Decision.** A recording is `{config, seed, human inputs with ticks, end
tick, behaviour digest}`. The event log and all organism traces are rebuilt by
replay. Seeking and branching are replays to a tick.

**Why.** Small files; no risk of a stored trace disagreeing with the code
that claims to explain it; branching is free; and the digest turns every
recording into a regression test.

**Cost.** A recording is only meaningful against the organism code that made
it. After a behaviour change, old recordings replay differently and their
digests fail. That is acceptable for an instrument under development and is
the mechanism by which `fixtures/` detects unintended behaviour changes. If
long-term archives matter, either pin recordings to a commit hash (add it to
`meta`) or export the full event log alongside.

**Not chosen.** Snapshot/restore of organism state for O(1) seeking: replay is
~0.3 µs per tick, so a one-hour session rebuilds in about a tenth of a second.

---

_Added 2026-12-19._ The "Cost" above was the state of things at 0.1.0. Since
0.2.0 recordings carry the identity of the simulation and build that made
them, importing says whether a replay reproduces the original and why not,
and an audit export carries the regenerated event log alongside. See
[0009](0009-simulation-identity-and-compatibility.md) and
[0010](0010-recordings-and-audit-exports.md). The decision itself — store
causes, regenerate behaviour — stands.
