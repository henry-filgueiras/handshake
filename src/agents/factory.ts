import type { Rng } from '../core/rng';
import { AdaptiveOrganism } from './adaptive/organism';
import { EchoCounterpart } from './echo';
import { PassiveCounterpart } from './passive';
import type { Interventions } from './interventions';
import type { Counterpart, CounterpartKind, MotorCommand } from './types';
import { YokedCounterpart } from './yoked';

/**
 * Which counterpart inhabits a session. `yoked` carries its own script so a
 * recording remains self-contained.
 */
export type CounterpartSpec =
  | { kind: 'passive' }
  | { kind: 'echo' }
  /** `interventions` is absent for the ordinary organism; see agents/interventions.ts. */
  | { kind: 'adaptive'; interventions?: Interventions }
  | { kind: 'yoked'; script: MotorCommand[] };

export function createCounterpart(spec: CounterpartSpec, siteCount: number, rng: Rng): Counterpart {
  switch (spec.kind) {
    case 'passive':
      return new PassiveCounterpart();
    case 'echo':
      return new EchoCounterpart();
    case 'adaptive':
      return new AdaptiveOrganism(siteCount, rng, spec.interventions);
    case 'yoked':
      return new YokedCounterpart(spec.script);
  }
}

export const specOf = (kind: Exclude<CounterpartKind, 'yoked'>): CounterpartSpec => ({ kind });
