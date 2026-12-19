import type { Counterpart, StepResult } from './types';

const NOTHING: StepResult = { commands: [], traces: [] };

/** Control condition: the substrate alone. Nobody is home. */
export class PassiveCounterpart implements Counterpart {
  readonly kind = 'passive' as const;
  step(): StepResult {
    return NOTHING;
  }
  snapshot(): unknown {
    return { kind: this.kind };
  }
}
