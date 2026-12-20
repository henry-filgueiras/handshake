/**
 * The behaviour fingerprint: a fixed battery of short sessions whose
 * behavioural digests are combined into one value.
 *
 * It answers "does this code, in this JavaScript engine, behave like the
 * reference?" without needing any recording:
 *
 *  - in the test suite it is compared with `SIM_MANIFEST`, so behaviour cannot
 *    drift without `SIM_BEHAVIOUR_VERSION` being bumped;
 *  - in a browser (`handshake.selfCheck()`, observatory → Session) it detects
 *    an engine whose floating-point library makes the organism decide
 *    differently, which would make every recording replay differently there.
 *
 * The battery must never change for an existing behaviour version: its
 * inputs are generated from fixed seeds by the code below and nothing else.
 */
import type { CounterpartSpec } from '../agents/factory';
import type { MappingName } from './mapping';
import { hashText } from './identity';
import { behaviourDigest } from './recording';
import { Rng } from './rng';
import { commandsOf, Simulation, type HumanInput } from './simulation';

const SITES = 21;

/** An open-loop participant: phrases, held notes, pauses and one long absence, from a seed. */
function script(seed: number, ticks: number): HumanInput[] {
  const rng = new Rng(seed).fork('fingerprint-script');
  const inputs: HumanInput[] = [];
  let tick = 60;
  let touch = 1;
  while (tick < ticks - 400) {
    const notes = rng.int(1, 5);
    const interval = rng.int(14, 60);
    let reed = rng.int(0, SITES - 1);
    const energy = rng.range(0.25, 0.9);
    for (let n = 0; n < notes; n++) {
      const hold = rng.chance(0.2) ? rng.int(30, 90) : rng.int(4, 12);
      inputs.push({ tick, kind: 'down', touch, reed, energy });
      inputs.push({ tick: tick + hold, kind: 'up', touch, reed: 0, energy: 0 });
      touch++;
      tick += interval;
      reed = Math.min(SITES - 1, Math.max(0, reed + rng.int(-4, 4)));
    }
    tick += rng.chance(0.12) ? rng.int(900, 1500) : rng.int(80, 420);
  }
  return inputs.sort((a, b) => a.tick - b.tick);
}

function run(seed: number, mapping: MappingName, counterpart: CounterpartSpec, ticks: number): Simulation {
  const sim = new Simulation({ seed, siteCount: SITES, mapping, counterpart });
  const inputs = script(seed, ticks);
  let cursor = 0;
  while (sim.tick < ticks) {
    while (cursor < inputs.length && (inputs[cursor] as HumanInput).tick <= sim.tick) sim.enqueue(inputs[cursor++] as HumanInput);
    sim.step();
  }
  return sim;
}

export interface Fingerprint {
  fingerprint: string;
  /** Per-session digests, so a divergence can be located. */
  runs: { name: string; digest: string }[];
}

export function behaviourFingerprint(): Fingerprint {
  const runs: Fingerprint['runs'] = [];
  const add = (name: string, sim: Simulation): Simulation => {
    runs.push({ name, digest: behaviourDigest(sim.log) });
    return sim;
  };
  const first = add('adaptive seed 1 identity 180s', run(1, 'identity', { kind: 'adaptive' }, 18000));
  add('adaptive seed 2 mirror 120s', run(2, 'mirror', { kind: 'adaptive' }, 12000));
  add('adaptive seed 3 scatter 120s', run(3, 'scatter', { kind: 'adaptive' }, 12000));
  add('adaptive seed 4 identity 300s', run(4, 'identity', { kind: 'adaptive' }, 30000));
  add('echo seed 5 identity 60s', run(5, 'identity', { kind: 'echo' }, 6000));
  add('passive seed 6 identity 30s', run(6, 'identity', { kind: 'passive' }, 3000));
  add('yoked seed 7 identity 60s', run(7, 'identity', { kind: 'yoked', script: commandsOf(first.log) }, 6000));
  return { fingerprint: hashText(runs.map((r) => r.digest).join(' ')), runs };
}
