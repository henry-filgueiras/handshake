/**
 * Regenerates the bundled recordings in fixtures/. They serve three purposes:
 * regression fixtures (their stored digests must keep reproducing), demo
 * sessions loadable from the observatory, and the script for the yoked control.
 *
 * Run only after an intentional change to simulation behaviour, together with
 * a bump of SIM_BEHAVIOUR_VERSION and a new entry in src/core/manifest.ts
 * (which pins each fixture's digest, so a quiet regeneration fails the tests).
 */
import { writeFileSync } from 'node:fs';
import { recordingOf } from '../src/core/recording';
import { identifyBuild } from '../tools/lib/build';
import { config, runSession } from './harness';
import { TurnTaker, type PhraseSpec } from './humans';

// Fixtures state which build generated them.
identifyBuild();

const A: PhraseSpec = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const B: PhraseSpec = { reeds: [14, 11, 11, 9], ioi: [22, 44, 22], energy: 0.55 };

const fixtures = [
  {
    file: 'turn-taking.json',
    label: 'Synthetic participant repeats one three-note motif and waits for answers (2 min)',
    run: () => runSession(config(11), new TurnTaker({ phrase: () => A, jitter: 1.5, seed: 11 }), 12000),
  },
  {
    file: 'interruption-and-repair.json',
    label: 'Turn-taking; the participant interrupts for six turns, then returns to waiting (4 min)',
    run: () =>
      runSession(
        config(5),
        new TurnTaker({ phrase: () => A, interruptFromTurn: 8, interruptUntilTurn: 14, jitter: 1.5, seed: 5 }),
        24000,
      ),
  },
  {
    file: 'convention-change.json',
    label: 'Motif A for ten turns, then motif B; then the participant leaves (5 min)',
    run: () =>
      runSession(
        config(3),
        new TurnTaker({ phrase: (t) => (t < 10 ? A : t < 24 ? B : null), jitter: 1.5, seed: 3 }),
        30000,
      ),
  },
];

for (const f of fixtures) {
  const sim = f.run();
  const recording = recordingOf(sim, { label: f.label });
  writeFileSync(new URL(`../fixtures/${f.file}`, import.meta.url), JSON.stringify(recording));
  console.log(`${f.file}: ${recording.inputs.length} inputs, digest ${recording.digest}`);
}
