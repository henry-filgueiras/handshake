/**
 * The compatibility contract: what a recording says about its origin, what a
 * replay can and cannot establish, and the guard against behaviour drifting
 * without anyone saying so.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as PARAMS from '../src/agents/adaptive/params';
import { behaviourFingerprint } from '../src/core/fingerprint';
import { buildIdentity, canonical, paramsFingerprint, SIM_BEHAVIOUR_VERSION, SIM_IDENTITY } from '../src/core/identity';
import { SIM_MANIFEST } from '../src/core/manifest';
import { assess } from '../src/core/provenance';
import { behaviourDigest, LIMITS, parseRecording, recordingOf, RecordingError, RECORDING_VERSION, replay, SUPPORTED_RECORDING_VERSIONS, type Recording } from '../src/core/recording';
import { DEFAULT_SUBSTRATE } from '../src/core/substrate';
import { config, runSession } from '../experiments/harness';
import { TurnTaker } from '../experiments/humans';

const motif = { reeds: [8, 10, 12], ioi: 30, energy: 0.5 };
const fresh = (seed = 6, ticks = 4000): Recording => recordingOf(runSession(config(seed), new TurnTaker({ phrase: () => motif, seed }), ticks));
const roundTrip = (r: unknown): Recording => parseRecording(JSON.stringify(r));
const code = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return error instanceof RecordingError ? error.code : `unexpected ${String(error)}`;
  }
  return 'accepted';
};

describe('simulation identity', () => {
  const HOW = `
  The simulation no longer behaves as the manifest says behaviour ${SIM_BEHAVIOUR_VERSION} does.
  If that was not intended, the change you made altered behaviour: undo it.
  If it was intended: bump SIM_BEHAVIOUR_VERSION (src/core/identity.ts), add a manifest entry
  (src/core/manifest.ts; \`npm run sim:identity\` prints the values), regenerate fixtures
  (\`npm run fixtures\`) and record why in CHANGELOG.md and docs/observations.md.
  Do NOT edit the existing manifest entry: recordings in the world refer to it.`;

  it('has a manifest entry for the current behaviour version', () => {
    expect(SIM_MANIFEST[SIM_BEHAVIOUR_VERSION], HOW).toBeDefined();
  });

  it('behaves as the manifest says the current version behaves (fingerprint)', () => {
    const measured = behaviourFingerprint();
    expect(measured.fingerprint, HOW + '\n  per-session digests: ' + JSON.stringify(measured.runs)).toBe(SIM_MANIFEST[SIM_BEHAVIOUR_VERSION]?.fingerprint);
  });

  it('has the tuning parameters the manifest says the current version has', () => {
    expect(SIM_IDENTITY.params, HOW).toBe(SIM_MANIFEST[SIM_BEHAVIOUR_VERSION]?.params);
  });

  it('keeps the entries of earlier behaviour versions', () => {
    // Behaviour 1 is what every schema-1 recording and the first public build ran.
    expect(SIM_MANIFEST[1]).toMatchObject({ params: 'f8e371ce', fingerprint: '3b79dfeb' });
    for (let v = 1; v <= SIM_BEHAVIOUR_VERSION; v++) expect(SIM_MANIFEST[v], `manifest entry for behaviour ${v}`).toBeDefined();
  });

  it('pins the digest of every bundled fixture, so none can be regenerated quietly', () => {
    const dir = new URL('../fixtures/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    const pinned = Object.assign({}, ...Object.values(SIM_MANIFEST).map((e) => e.fixtures)) as Record<string, string>;
    expect(Object.keys(pinned).sort()).toEqual(files);
    for (const file of files) {
      const recording = parseRecording(readFileSync(new URL(file, dir), 'utf8'));
      expect(recording.digest, `${file}: stored digest differs from the manifest`).toBe(pinned[file]);
      expect(assess(recording).exploratory, `${file} no longer reproduces`).toBe(false);
    }
  });

  it('fingerprints parameters by value, tolerant of last-bit float differences, sensitive to real ones', () => {
    expect(paramsFingerprint()).toBe(paramsFingerprint());
    expect(canonical({ b: 1, a: [0.1 + 0.2, Number.NaN] })).toBe(canonical({ a: [0.3, Number.NaN], b: 1 }));
    expect(canonical({ a: 0.3 })).not.toBe(canonical({ a: 0.3001 }));
    expect(canonical(Number.NaN)).not.toBe(canonical(null));
  });

  it('cannot have its tuning changed at run time', () => {
    expect(Object.isFrozen(PARAMS.MOTOR)).toBe(true);
    expect(Object.isFrozen(PARAMS.FRAMES.likelihood.reply)).toBe(true);
    expect(Object.isFrozen(PARAMS.POLICY_PRIORS.novel)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SUBSTRATE)).toBe(true);
  });
});

describe('recording provenance', () => {
  it('a new recording states its schema, its simulation and its build', () => {
    const r = fresh();
    expect(r.version).toBe(RECORDING_VERSION);
    expect(r.sim).toEqual(SIM_IDENTITY);
    expect(r.build).toEqual(buildIdentity());
    expect(r.build?.commit).toMatch(/^[0-9a-f]{40}$|^unknown$/);
  });

  it('compatible and reproduced', () => {
    const a = assess(roundTrip(fresh()));
    expect(a).toMatchObject({ status: 'reproduced', identity: 'match', exploratory: false });
    expect(a.digest.match).toBe(true);
  });

  it('compatible metadata but behavioural digest mismatch (edited inputs, or a wrong digest)', () => {
    const r = fresh();
    const edited = roundTrip({ ...r, inputs: r.inputs.map((i, n) => (n === 4 ? { ...i, reed: (i.reed + 5) % 21 } : i)) });
    expect(assess(edited)).toMatchObject({ status: 'digest-mismatch', identity: 'match', exploratory: true });
    expect(assess(roundTrip({ ...r, digest: '00000000' }))).toMatchObject({ status: 'digest-mismatch', exploratory: true });
    expect(assess(roundTrip({ ...r, config: { ...r.config, seed: r.config.seed + 1 } })).status).toBe('digest-mismatch');
    expect(assess(roundTrip({ ...r, endTick: r.endTick + 3000 })).status).toBe('digest-mismatch');
  });

  it('older recording with incomplete provenance', () => {
    const { sim: _sim, build: _build, ...rest } = fresh();
    const legacy = roundTrip({ ...rest, version: 1 });
    expect(legacy.sim).toBeUndefined();
    expect(assess(legacy)).toMatchObject({ status: 'legacy-reproduced', identity: 'absent', exploratory: false });
    expect(assess(roundTrip({ ...rest, version: 1, digest: 'deadbeef' }))).toMatchObject({ status: 'legacy-diverged', identity: 'absent', exploratory: true });
  });

  it('known simulation behaviour mismatch, with and without the same resulting behaviour', () => {
    const r = fresh();
    const other = { ...r, sim: { ...SIM_IDENTITY, behaviour: SIM_IDENTITY.behaviour + 1 }, build: { app: '9.9.9', commit: 'a'.repeat(40) } };
    const same = assess(roundTrip(other));
    expect(same).toMatchObject({ status: 'sim-mismatch-reproduced', identity: 'mismatch', exploratory: false });
    const differs = assess(roundTrip({ ...other, digest: '12345678' }));
    expect(differs).toMatchObject({ status: 'sim-mismatch', identity: 'mismatch', exploratory: true });
    expect(differs.detail.join(' ')).toContain('a'.repeat(40));
    expect(assess(roundTrip({ ...r, sim: { ...SIM_IDENTITY, params: 'ffffffff' }, digest: '12345678' })).status).toBe('sim-mismatch');
  });

  it('unsupported recording schema is refused, not guessed at', () => {
    const r = fresh();
    expect(code(() => roundTrip({ ...r, version: Math.max(...SUPPORTED_RECORDING_VERSIONS) + 1 }))).toBe('unsupported-schema');
    expect(code(() => roundTrip({ ...r, version: 0 }))).toBe('unsupported-schema');
    expect(code(() => roundTrip({ ...r, format: 'something-else' }))).toBe('not-a-recording');
    expect(code(() => parseRecording('not json {'))).toBe('not-json');
    expect(code(() => parseRecording('[1,2,3]'))).toBe('not-a-recording');
  });

  it('every exploratory assessment says so in words', () => {
    const r = fresh();
    for (const altered of [{ ...r, digest: '00000000' }, { ...r, version: 1, sim: undefined, digest: '00000000' }, { ...r, sim: { ...SIM_IDENTITY, behaviour: 7 }, digest: '00000000' }]) {
      const a = assess(roundTrip(altered));
      expect(a.exploratory).toBe(true);
      expect(a.detail.join(' ')).toMatch(/exploratory replay/);
    }
  });
});

describe('recording import validation', () => {
  const r = fresh(6, 1500);
  const bad = (change: (copy: Recording) => void): string => {
    const copy = JSON.parse(JSON.stringify(r)) as Recording;
    change(copy);
    return code(() => roundTrip(copy));
  };

  it('accepts what it wrote', () => {
    expect(roundTrip(r)).toEqual(r);
  });

  it.each<[string, (c: Recording) => void]>([
    ['an end tick that would hang the page', (c) => void (c.endTick = LIMITS.maxEndTick + 1)],
    ['a fractional end tick', (c) => void (c.endTick = 10.5)],
    ['an unknown counterpart', (c) => void ((c.config.counterpart as { kind: string }).kind = 'oracle')],
    ['an unknown frame mapping', (c) => void ((c.config as { mapping: string }).mapping = 'shuffle')],
    ['an absurd site count', (c) => void (c.config.siteCount = 1e9)],
    ['a seed that is not an integer', (c) => void (c.config.seed = 1.5)],
    ['a reed that does not exist', (c) => void ((c.inputs[0] as { reed: number }).reed = 21)],
    ['an energy beyond full scale', (c) => void ((c.inputs[0] as { energy: number }).energy = 40)],
    ['an input after the end', (c) => void ((c.inputs[c.inputs.length - 1] as { tick: number }).tick = c.endTick + 1)],
    ['inputs out of order', (c) => void c.inputs.reverse()],
    ['an input of no kind', (c) => void ((c.inputs[0] as { kind: string }).kind = 'smash')],
    ['a malformed digest', (c) => void (c.digest = 'xyz')],
    ['a malformed simulation identity', (c) => void ((c as { sim: unknown }).sim = { behaviour: 'one' })],
    ['a mark outside the session', (c) => void (c.annotations = { next: 2, marks: [{ id: 'm1', tick: c.endTick + 5 }] })],
    ['a duplicated mark id', (c) => void (c.annotations = { next: 2, marks: [{ id: 'm1', tick: 1 }, { id: 'm1', tick: 2 }] })],
    ['a mark id of the wrong form', (c) => void (c.annotations = { next: 2, marks: [{ id: '<script>', tick: 1 }] })],
  ])('refuses %s', (_name, change) => {
    expect(bad(change)).toBe('invalid');
  });

  it('refuses a yoked script the simulation could not have produced', () => {
    const yoked = { ...r, config: { ...r.config, counterpart: { kind: 'yoked', script: [{ atTick: 50, site: 99, energy: 0.5, holdTicks: 0 }] } } };
    expect(code(() => roundTrip(yoked))).toBe('invalid');
    expect(code(() => roundTrip({ ...r, config: { ...r.config, counterpart: { kind: 'yoked' } } }))).toBe('invalid');
  });

  it('drops fields it does not know rather than carrying them into the application', () => {
    const parsed = roundTrip({ ...r, surprise: { nested: true }, config: { ...r.config, extra: 1 }, meta: { ...r.meta, label: 'kept', other: 'dropped' } });
    expect(Object.keys(parsed)).not.toContain('surprise');
    expect(Object.keys(parsed.config)).not.toContain('extra');
    expect(parsed.meta).toEqual({ label: 'kept' });
  });

  it('never needs to replay in order to refuse', () => {
    // A file claiming six hours is accepted for parsing but one claiming more is refused instantly.
    const started = performance.now();
    expect(bad((c) => void (c.endTick = Number.MAX_SAFE_INTEGER))).toBe('invalid');
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('replays a parsed recording to the same behaviour as the original object', () => {
    expect(behaviourDigest(replay(roundTrip(r)).log)).toBe(r.digest);
  });
});
