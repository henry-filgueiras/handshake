/**
 * The release manifest of simulation behaviour: for every behaviour version
 * that has existed, what its parameters and its behaviour fingerprint were.
 *
 * `tests/identity.test.ts` requires the entry for the current
 * `SIM_BEHAVIOUR_VERSION` to match what the code actually does, and requires
 * earlier entries to be left alone. So:
 *
 *  - behaviour or tuning changed by accident → the test fails; fix the change;
 *  - changed on purpose → bump `SIM_BEHAVIOUR_VERSION`, add an entry here
 *    (`npm run sim:identity` prints the values), regenerate the fixtures
 *    (`npm run fixtures`), and say why in CHANGELOG.md and docs/observations.md.
 *
 * `fixtures` pins the digest of each bundled recording made under that
 * version, so a fixture cannot be regenerated silently either.
 */
export interface SimManifestEntry {
  params: string;
  fingerprint: string;
  /** First commit known to have this behaviour; recordings are recovered from here onward. */
  since: string;
  note: string;
  fixtures: Record<string, string>;
}

export const SIM_MANIFEST: Record<number, SimManifestEntry> = {
  1: {
    params: 'f8e371ce',
    fingerprint: '3b79dfeb',
    since: 'e897e7a',
    note: 'The behaviour of the first public build. Recordings and fixtures made before identity was recorded (schema 1) were made under it.',
    fixtures: {
      'convention-change.json': 'cff01891',
      'interruption-and-repair.json': '06179339',
      'turn-taking.json': '37d6c9ed',
    },
  },
};
