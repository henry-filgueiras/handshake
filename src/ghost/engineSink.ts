/**
 * The Ghost player's sound: the ordinary instrument voices, routed through
 * one bus for the shared human performance and two per twin (notes with a
 * partner in the compared twin / notes without). What is heard is set only by
 * bus levels and positions, which the engine ramps.
 */
import type { AudioEngine, Bus } from '../audio/engine';
import type { Note } from '../eval/twins';
import type { GhostSink, Lane, Mix } from './player';

/** Room for every twin to keep sounding silently while one is heard. */
const GHOST_VOICE_LIMIT = 96;

export class EngineSink implements GhostSink {
  private readonly humanBus: Bus;
  private readonly twins: { common: Bus; own: Bus }[] = [];
  private readonly previousLimit: number;

  constructor(
    private readonly engine: AudioEngine,
    tracks: number,
  ) {
    this.humanBus = engine.createBus();
    for (let i = 0; i < tracks; i++) {
      const pair = { common: engine.createBus(), own: engine.createBus() };
      // Silent until the first mix arrives: nothing is ever heard at a level nobody chose.
      pair.common.setLevel(0);
      pair.own.setLevel(0);
      this.twins.push(pair);
    }
    this.previousLimit = engine.voiceLimit;
    engine.voiceLimit = Math.max(engine.voiceLimit, GHOST_VOICE_LIMIT);
  }

  now(): number {
    return this.engine.now;
  }

  human(note: Note, when: number, heldSeconds: number): void {
    this.engine.humanNote(note.reed, note.energy, when, this.humanBus).release(when + Math.max(0.05, heldSeconds));
  }

  twin(track: number, lane: Lane, note: Note, when: number, heldSeconds: number): void {
    const buses = this.twins[track];
    if (buses) this.engine.organismNote(note.reed, note.energy, when, heldSeconds, buses[lane]);
  }

  hush(): void {
    this.engine.hush();
  }

  mix(mix: Mix): void {
    this.humanBus.setLevel(mix.human);
    mix.tracks.forEach((t, i) => {
      const buses = this.twins[i];
      if (!buses) return;
      buses.common.setLevel(t.common);
      buses.own.setLevel(t.own);
      buses.common.setPan(t.pan);
      buses.own.setPan(t.pan);
    });
  }

  dispose(): void {
    this.engine.hush();
    this.humanBus.dispose();
    for (const t of this.twins) {
      t.common.dispose();
      t.own.dispose();
    }
    this.engine.voiceLimit = this.previousLimit;
  }
}
