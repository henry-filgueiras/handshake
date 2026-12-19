import type { Tick } from '../core/time';
import { SelfMonitor, type Counterpart, type MotorCommand, type Observation, type StepResult } from './types';

/**
 * Control condition: a fixed-rule imitator. After the other has been silent
 * for a fixed time it plays back exactly what it heard, once. It has no
 * memory beyond the current phrase, no expectations, and never initiates.
 *
 * It exists because people readily attribute agency to this much.
 */
const SILENCE_BEFORE_ECHO_TICKS = 80;
const ECHO_DELAY_TICKS = 50;
const ECHO_ENERGY_FACTOR = 0.85;
const MAX_ECHO_NOTES = 12;

interface HeardNote {
  tick: Tick;
  site: number;
  energy: number;
  releaseTick: Tick | null;
}

export class EchoCounterpart implements Counterpart {
  readonly kind = 'echo' as const;
  private readonly monitor = new SelfMonitor();
  private heard: HeardNote[] = [];

  step(observation: Observation): StepResult {
    const tick = observation.tick;
    const commands: MotorCommand[] = [];
    for (const impulse of observation.impulses) {
      if (this.monitor.claims(tick, impulse)) continue;
      if (impulse.kind === 'onset') {
        this.heard.push({ tick, site: impulse.site, energy: impulse.energy, releaseTick: null });
      } else {
        const open = [...this.heard].reverse().find((n) => n.site === impulse.site && n.releaseTick === null);
        if (open) open.releaseTick = tick;
      }
    }
    const last = this.heard[this.heard.length - 1];
    if (last && tick - last.tick >= SILENCE_BEFORE_ECHO_TICKS && this.heard.every((n) => n.releaseTick !== null || tick - n.tick > 400)) {
      const notes = this.heard.slice(-MAX_ECHO_NOTES);
      const t0 = (notes[0] as HeardNote).tick;
      for (const n of notes) {
        const held = n.releaseTick === null ? 0 : n.releaseTick - n.tick;
        const command: MotorCommand = {
          atTick: tick + ECHO_DELAY_TICKS + (n.tick - t0),
          site: n.site,
          energy: n.energy * ECHO_ENERGY_FACTOR,
          holdTicks: held >= 30 ? Math.min(held, 200) : 0,
        };
        this.monitor.expect(command);
        commands.push(command);
      }
      this.heard = [];
    }
    return { commands, traces: [] };
  }

  snapshot(): unknown {
    return { kind: this.kind, notesHeardInOpenPhrase: this.heard.length };
  }
}
