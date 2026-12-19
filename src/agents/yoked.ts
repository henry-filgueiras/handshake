import { MOTOR_LEAD_TICKS, type Counterpart, type MotorCommand, type Observation, type StepResult } from './types';

/**
 * Control condition: replays the motor commands of an earlier session at their
 * original ticks, regardless of what is happening now. It has the adaptive
 * organism's surface behaviour with none of its contingency.
 */
export class YokedCounterpart implements Counterpart {
  readonly kind = 'yoked' as const;
  private readonly script: MotorCommand[];
  private cursor = 0;

  constructor(script: readonly MotorCommand[]) {
    this.script = [...script].sort((a, b) => a.atTick - b.atTick);
  }

  step(observation: Observation): StepResult {
    const commands: MotorCommand[] = [];
    const horizon = observation.tick + MOTOR_LEAD_TICKS;
    while (this.cursor < this.script.length) {
      const next = this.script[this.cursor] as MotorCommand;
      if (next.atTick > horizon) break;
      if (next.atTick === horizon) commands.push({ ...next });
      this.cursor++;
    }
    return { commands, traces: [] };
  }

  snapshot(): unknown {
    return { kind: this.kind, scriptLength: this.script.length, cursor: this.cursor };
  }
}
