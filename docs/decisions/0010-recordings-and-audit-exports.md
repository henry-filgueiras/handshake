# 0010 — Two exports: a compact recording and an explicit audit

_2026-12-19._

**Audit of what existed.** The previous round gave three ways out of a
session: the recording (causes only), the evaluator's `Report` (a window's
transcript, statistics and decisions), and `snap`'s `report.json` (boot
report plus step results). None could be handed to someone with no context:
the recording needs the right code to mean anything, and the reports are
windows, not sessions, with no identity or verification.

**Decision.** Keep the recording as the one authoritative format and extend
it (identity, marks). Add one derived format, the **audit export**, which
*contains* the recording rather than paralleling it, and is produced by an
explicit action (`export audit`, `handshake.exportRecording({audit: true})`,
`npm run verify -- … --audit`). `Report` and `snap` are unchanged.

**Trust levels are part of the format.** Every section is labelled
*authoritative* (what was recorded), *regenerated* (replayed by the exporting
build — the original's behaviour only if the digest matched) or *derived*
(computed by the exporter's metrics). The verification result is near the
top and the regenerated section restates it in words, because an auditor
reading a decision trace must know whether it describes the encounter or a
re-run of its inputs. Trace records are never covered by the digest and the
format says so.

**Efficient to inspect.** Guide and summaries first, bulk last; bulk lists
one item per line. Default trace level omits percepts and 4 Hz state samples
(counts given); `all` restores them. About 2 kB/min for a recording, 100–250
kB/min for an audit.

**Import.** Either file imports; an audit's recording is extracted.
Re-exporting a reviewed recording returns it exactly as recorded plus current
marks — its schema version and provenance are not rewritten to the reviewing
build's, which would be a false statement.

**Validation.** `parseRecording` previously checked four fields and cast the
rest. An unknown mapping silently became `scatter`, an unknown counterpart
crashed later, an `endTick` of 10¹² hung the tab. It now validates everything
the simulation relies on, with limits, and rebuilds the object from known
fields.

**No persistence, no telemetry.** Exports are downloads. Nothing is stored
in the browser or sent anywhere.
