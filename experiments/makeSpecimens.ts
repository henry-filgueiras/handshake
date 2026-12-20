/**
 * Writes the recordings in specimens/: sessions bundled for the Ghost
 * comparison as examples of an intervention having little or no effect.
 * (The three in fixtures/ all show clear effects; a reader should be able to
 * see the other outcome too.)
 *
 * They are ordinary schema-2 recordings made by this build. They are not
 * regression fixtures and are not pinned in the manifest; tests/ghost.test.ts
 * checks that they still replay and still show what their labels say.
 *
 * How they were chosen is part of the record:
 *   alone      nobody plays, seed 1 — the first seed, not searched for.
 *   wanderer   random notes from a participant deaf to the organism. Of seeds
 *              1–16 at three minutes, seed 2 is the one in which holding
 *              convention learning changed nothing at all (it changed
 *              something in the other fifteen: `npm run ghost:experiments`).
 *              It is here because it is the exception.
 */
import { writeFileSync } from 'node:fs';
import { recordingOf } from '../src/core/recording';
import { identifyBuild } from '../tools/lib/build';
import { config, runSession, SITES } from './harness';
import { Nobody, Wanderer } from './humans';

identifyBuild();

const specimens = [
  { file: 'alone.json', label: 'Nobody plays: the organism alone for three minutes', run: () => runSession(config(1), new Nobody(), 18000) },
  { file: 'wanderer.json', label: 'A participant plays random notes and does not listen (3 min)', run: () => runSession(config(2), new Wanderer(SITES, 2), 18000) },
];

for (const s of specimens) {
  const recording = recordingOf(s.run(), { label: s.label });
  writeFileSync(new URL(`../specimens/${s.file}`, import.meta.url), JSON.stringify(recording));
  console.log(`${s.file}: ${recording.inputs.length} inputs, digest ${recording.digest}, schema ${recording.version}`);
}
