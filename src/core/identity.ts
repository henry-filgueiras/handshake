/**
 * Who made a recording, in the four senses that matter and must not be confused:
 *
 *   recording schema   `RECORDING_VERSION` (recording.ts) — can the file be parsed?
 *   simulation         `SimIdentity` — would the same causes produce the same behaviour?
 *   application        `BuildIdentity.app` — which release was running (cosmetic changes included)
 *   source revision    `BuildIdentity.commit` — exactly which code, for recovery
 *
 * Only the simulation identity bears on behavioural compatibility. A change
 * to the renderer, the audio or the observatory changes the application
 * version and the commit and nothing else.
 */
import * as ORGANISM_PARAMS from '../agents/adaptive/params';
import { MOTOR_LEAD_TICKS } from '../agents/types';
import { DEFAULT_SUBSTRATE } from './substrate';
import { TICK_HZ } from './time';

/**
 * The behavioural semantics of the simulation. Bump it — and add the new
 * entry to `SIM_MANIFEST` (manifest.ts) — whenever a change makes the same
 * config, seed and inputs produce different impulses or commands. Nothing
 * else should bump it. `tests/identity.test.ts` fails if behaviour changes
 * without it.
 */
export const SIM_BEHAVIOUR_VERSION = 1;

export interface SimIdentity {
  /** `SIM_BEHAVIOUR_VERSION` of the code that ran. */
  behaviour: number;
  /** Fingerprint of every declared tuning constant (organism, substrate, clock, motor lead). */
  params: string;
  tickHz: number;
}

export interface BuildIdentity {
  /** Release version (package.json). */
  app: string;
  /** Full source revision, or `'unknown'` outside a git checkout. */
  commit: string;
  /** True when the working tree had uncommitted changes: the commit does not fully identify the code. */
  dirty?: boolean;
}

/** FNV-1a over a string, as eight hex digits. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Canonical text of a parameter table: keys sorted, numbers at 12 significant
 * digits (so that the last bit of a `Math.pow` result, which may differ
 * between JavaScript engines, does not), non-finite numbers by name.
 */
export function canonical(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(Number(value.toPrecision(12))) : String(value);
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${key}:${canonical(record[key])}`)
    .join(',')}}`;
}

export function paramsFingerprint(): string {
  return hashText(
    canonical({
      organism: { ...ORGANISM_PARAMS },
      substrate: DEFAULT_SUBSTRATE,
      tickHz: TICK_HZ,
      motorLeadTicks: MOTOR_LEAD_TICKS,
    }),
  );
}

export const SIM_IDENTITY: SimIdentity = Object.freeze({
  behaviour: SIM_BEHAVIOUR_VERSION,
  params: paramsFingerprint(),
  tickHz: TICK_HZ,
});

declare const __HANDSHAKE_BUILD__: BuildIdentity | undefined;

/**
 * The build that is running. Injected by Vite (`define` in vite.config.ts) for
 * the app and for tests; scripts run through tsx have no injection and may
 * call `setBuildIdentity` (see tools/lib/build.ts).
 */
let build: BuildIdentity =
  typeof __HANDSHAKE_BUILD__ !== 'undefined' && __HANDSHAKE_BUILD__ ? __HANDSHAKE_BUILD__ : { app: 'unknown', commit: 'unknown' };

export const buildIdentity = (): BuildIdentity => build;
export function setBuildIdentity(identity: BuildIdentity): void {
  build = identity;
}

export const sameSim = (a: SimIdentity, b: SimIdentity): boolean =>
  a.behaviour === b.behaviour && a.params === b.params && a.tickHz === b.tickHz;

export const describeSim = (s: SimIdentity): string => `behaviour ${s.behaviour} · params ${s.params} · ${s.tickHz} ticks/s`;
export const describeBuild = (b: BuildIdentity): string =>
  `${b.app === 'unknown' ? 'unversioned' : 'v' + b.app} · ${b.commit === 'unknown' ? 'unknown revision' : b.commit.slice(0, 7)}${b.dirty ? ' + uncommitted changes' : ''}`;
