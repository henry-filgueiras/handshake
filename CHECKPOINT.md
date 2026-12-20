# Checkpoint

_Last updated 2026-12-19, after adding evaluator tooling._

## Status

Milestones A–F of the brief are in a runnable state.

- Instrument (canvas + Web Audio), four counterparts, adaptive organism: done.
- Observatory with replay, seek, step, branch, export/import, fixtures: done.
- 62 Vitest tests, 53 headless browser checks, audio level check: all passing.
- Evaluator tooling for AI/scripted testers (`window.handshake`, `?eval=1`,
  `npm run snap`): done. Guide: `docs/evaluating.md`.
- Documentation trail in `docs/`: written.
- **Not done: any session with a human participant, and any listening.** The
  audio has only been measured for level, never heard. See `docs/limitations.md`.

## Launch

```sh
npm install && npm run dev      # http://localhost:5173
npm test                        # unit + behavioural
npm run experiments             # multi-seed report
npm run test:browser            # with dev server running
```

## If you change simulation behaviour

1. `npm test` — the fixture digests will fail; that is the regression alarm.
2. If the change is intended: `npm run fixtures`, re-run tests, note the
   change in `docs/observations.md` (what changed and why).
3. Recordings exported before the change will replay differently. The format
   version (`RECORDING_VERSION`) only covers the file schema, not behaviour;
   see ADR 0003.

## Next things worth doing, in order

1. Listen to it and play it. Tune timbres, levels and the organism's
   parameters (`src/agents/adaptive/params.ts`) from actual experience.
2. Run blind sessions with a few people; export the recordings; read them in
   the observatory. The research question lives here.
3. Ideas parked on purpose: `docs/observations.md` § "Left unimplemented".

## Context that is easy to lose

- All organism tuning constants live in `src/agents/adaptive/params.ts`.
- The organism is given impulses without a source; self/other is by efference
  copy (`SelfMonitor`). Keep it that way — `tests/organism.test.ts`
  ("independent perceptual frames") guards it.
- Trace records are emitted at decision time and rendered verbatim. Do not add
  explanation logic to the observatory.
- `window.handshake` is the evaluator API (stable, JSON, respects blind mode);
  `window.__handshake` is raw handles for debugging and unblinds a blind session.
- Observable statistics (`src/eval/metrics.ts`) must never read trace records;
  `tests/eval.test.ts` guards it.
- Observed correlation is not contingency: a replay scores 0.61 against a
  participant who waits for it. Use `probe` (intervention) for cause.
