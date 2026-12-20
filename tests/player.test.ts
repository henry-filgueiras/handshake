/**
 * The Ghost player against a mock sink with a hand-driven clock.
 * Acceptance 8: repeated seeking, looping and switching leave nothing stale
 * and touch no simulation.
 */
import { describe, expect, it } from 'vitest';
import { VARIANTS } from '../src/agents/interventions';
import { parseRecording } from '../src/core/recording';
import { matchNotes, runTwins, type Note } from '../src/eval/twins';
import { GhostPlayer, LOOKAHEAD_SECONDS, START_DELAY_SECONDS, type GhostSink, type Lane, type Mix } from '../src/ghost/player';
import { readFileSync } from 'node:fs';

interface Sent {
  who: 'human' | number;
  lane: Lane;
  note: Note;
  when: number;
  generation: number;
}

class MockSink implements GhostSink {
  clock = 0;
  hushes = 0;
  /** Everything handed over and not hushed since. */
  live: Sent[] = [];
  all: Sent[] = [];
  mixes: Mix[] = [];
  now(): number {
    return this.clock;
  }
  human(note: Note, when: number): void {
    this.push({ who: 'human', lane: 'common', note, when, generation: this.hushes });
  }
  twin(track: number, lane: Lane, note: Note, when: number): void {
    this.push({ who: track, lane, note, when, generation: this.hushes });
  }
  private push(s: Sent): void {
    this.live.push(s);
    this.all.push(s);
  }
  hush(): void {
    this.hushes++;
    this.live = [];
  }
  mix(mix: Mix): void {
    this.mixes.push(mix);
  }
}

const note = (tick: number, reed = 3, holdTicks = 20): Note => ({ tick, reed, site: reed, energy: 0.5, holdTicks });
const every = (step: number, until: number, reed = 3): Note[] => Array.from({ length: Math.floor(until / step) }, (_, i) => note(i * step, reed));

function rig(end = 3000): { sink: MockSink; player: GhostPlayer; run: (seconds: number) => void; human: Note[]; a: Note[]; b: Note[] } {
  const sink = new MockSink();
  const human = every(100, end, 1);
  const a = every(50, end, 5);
  const b = every(70, end, 9);
  const player = new GhostPlayer(sink, human, [a, b], end);
  const run = (seconds: number): void => {
    for (let t = 0; t < seconds; t += 0.01) {
      sink.clock += 0.01;
      player.pump();
    }
  };
  return { sink, player, run, human, a, b };
}

describe('ghost player: transport', () => {
  it('hands over every note exactly once, at its own time, only a lookahead ahead', () => {
    const { sink, player, run, human, a, b } = rig(1000);
    player.play();
    const t0 = START_DELAY_SECONDS;
    run(12);
    expect(player.playing).toBe(false);
    expect(player.tickNow()).toBe(1000);
    expect(sink.all.length).toBe(human.length + a.length + b.length);
    for (const s of sink.all) expect(s.when).toBeCloseTo(t0 + s.note.tick / 100, 6);
    expect(new Set(sink.all.map((s) => `${s.who}:${s.note.tick}`)).size).toBe(sink.all.length);
  });

  it('never schedules further ahead than the lookahead', () => {
    const { sink, player } = rig();
    player.play();
    let worst = 0;
    for (let i = 0; i < 500; i++) {
      sink.clock += 0.01;
      const before = sink.all.length;
      player.pump();
      for (const s of sink.all.slice(before)) worst = Math.max(worst, s.when - sink.clock);
    }
    expect(worst).toBeLessThanOrEqual(LOOKAHEAD_SECONDS + 1e-9);
  });

  it('reports a position that follows the clock, and holds it when paused', () => {
    const { sink, player, run } = rig();
    player.play();
    run(2);
    expect(player.tickNow()).toBeCloseTo((2 - START_DELAY_SECONDS) * 100, 0);
    player.pause();
    const at = player.tickNow();
    run(1);
    expect(player.tickNow()).toBe(at);
    expect(sink.live.length).toBe(0);
  });

  it('a seek silences everything scheduled before it and resumes from the new position', () => {
    const { sink, player, run } = rig();
    player.play();
    run(1);
    player.seek(2000);
    expect(sink.live.every((s) => s.note.tick >= 2000)).toBe(true);
    run(0.5);
    expect(sink.live.every((s) => s.note.tick >= 2000 && s.note.tick < 2100)).toBe(true);
    expect(player.tickNow()).toBeGreaterThan(2040);
  });

  it('a hundred seeks, switches, loops and pauses leave nothing stale behind (acceptance 8)', () => {
    const { sink, player, run } = rig(6000);
    let seed = 7;
    const rnd = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    player.play();
    for (let i = 0; i < 400; i++) {
      const r = rnd();
      if (r < 0.3) player.seek(Math.floor(rnd() * 6000));
      else if (r < 0.45) player.setMode((['solo', 'split', 'difference'] as const)[Math.floor(rnd() * 3)]!);
      else if (r < 0.6) player.setPair(i % 2, (i + 1) % 2, [], []);
      else if (r < 0.7) player.setLoop(rnd() < 0.3 ? null : { from: Math.floor(rnd() * 5000), to: Math.floor(rnd() * 6000) });
      else if (r < 0.8) player.toggle();
      else if (r < 0.85) player.setHumanMuted(rnd() < 0.5);
      run(rnd() * 0.4);
      // Invariant: everything live was handed over for the present position, and no note twice per pass.
      const now = sink.clock;
      const tick = player.tickNow();
      for (const s of sink.live) {
        if (s.when < now - 1e-6) continue; // already sounded
        expect(s.when - now).toBeLessThanOrEqual(LOOKAHEAD_SECONDS + START_DELAY_SECONDS + 1e-6);
        if (!player.loop) expect(s.note.tick).toBeGreaterThanOrEqual(Math.floor(tick) - 1);
      }
      const pending = sink.live.filter((s) => s.when >= now - 1e-6).map((s) => `${s.who}:${s.note.tick}:${s.when.toFixed(4)}`);
      expect(new Set(pending).size).toBe(pending.length);
      if (!player.playing) expect(sink.live.filter((s) => s.when > now + START_DELAY_SECONDS).length).toBe(0);
      if (player.loop && player.playing) expect(tick).toBeGreaterThanOrEqual(player.loop.from - 1);
      if (player.loop) expect(tick).toBeLessThanOrEqual(player.loop.to + 1);
    }
    // And after all that, playing through from a known place is exactly what a fresh player does.
    player.pause();
    player.setLoop(null);
    player.setMode('solo');
    player.seek(1000);
    const before = sink.all.length;
    player.play();
    const t0 = sink.clock + START_DELAY_SECONDS;
    run(3);
    const got = sink.all.slice(before).map((s) => `${s.who}:${s.note.tick}:${(s.when - t0).toFixed(4)}`);
    const fresh = rig(6000);
    fresh.player.seek(1000);
    fresh.player.play();
    fresh.run(3);
    expect(got).toEqual(fresh.sink.all.map((s) => `${s.who}:${s.note.tick}:${(s.when - START_DELAY_SECONDS).toFixed(4)}`));
  });
});

describe('ghost player: looping', () => {
  it('repeats the passage seamlessly: no hush at the boundary, each pass identical, evenly spaced', () => {
    const { sink, player, run } = rig();
    player.setLoop({ from: 1000, to: 1400 });
    player.play();
    const hushes = sink.hushes;
    run(13);
    expect(sink.hushes).toBe(hushes);
    const ofA = sink.all.filter((s) => s.who === 0);
    expect(ofA.every((s) => s.note.tick >= 1000 && s.note.tick < 1400)).toBe(true);
    const firsts = ofA.filter((s) => s.note.tick === 1000).map((s) => s.when);
    expect(firsts.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < firsts.length; i++) expect(firsts[i]! - firsts[i - 1]!).toBeCloseTo(4, 6);
    expect(player.tickNow()).toBeGreaterThanOrEqual(1000);
    expect(player.tickNow()).toBeLessThanOrEqual(1400);
  });

  it('clearing the loop lets playback continue past its end without a jump', () => {
    const { sink, player, run } = rig();
    player.setLoop({ from: 1000, to: 1400 });
    player.play();
    run(1);
    const hushes = sink.hushes;
    player.setLoop(null);
    expect(sink.hushes).toBe(hushes);
    run(5);
    expect(player.tickNow()).toBeGreaterThan(1500);
  });

  it('clearing the loop after the next pass was already scheduled takes that pass back', () => {
    const { sink, player, run } = rig();
    player.setLoop({ from: 1000, to: 1400 });
    player.play();
    run(3.95);
    player.setLoop(null);
    run(1);
    expect(player.tickNow()).toBeGreaterThan(1400);
    expect(sink.live.every((s) => s.note.tick >= 1380)).toBe(true);
  });

  it('refuses a degenerate loop by widening it, and orders its ends', () => {
    const { player } = rig();
    player.setLoop({ from: 500, to: 500 });
    expect(player.loop!.to - player.loop!.from).toBeGreaterThanOrEqual(50);
    player.setLoop({ from: 900, to: 300 });
    expect(player.loop).toEqual({ from: 300, to: 900 });
  });
});

describe('ghost player: what is heard', () => {
  it('solo: the focus alone at full level, centred; everything is still scheduled', () => {
    const { sink, player, run, b } = rig(1000);
    player.setPair(0, 1, [], []);
    expect(player.mix().tracks).toEqual([{ common: 1, own: 1, pan: 0 }, { common: 0, own: 0, pan: 0 }]);
    player.play();
    run(12);
    expect(sink.all.filter((s) => s.who === 1).length).toBe(b.length);
  });

  it('switching changes levels only: nothing is hushed or rescheduled', () => {
    const { sink, player, run } = rig();
    player.play();
    run(1);
    const hushes = sink.hushes;
    const sent = sink.all.length;
    player.setPair(1, 0, [], []);
    player.setMode('split');
    player.setMode('difference');
    player.setHumanMuted(true);
    expect(sink.hushes).toBe(hushes);
    expect(sink.all.length).toBe(sent);
    expect(sink.mixes.at(-1)!.human).toBe(0);
  });

  it('split: one on each side, both turned down so that two are no louder than one', () => {
    const { player } = rig();
    player.setMode('split');
    const m = player.mix().tracks;
    expect(m[0]!.pan).toBeLessThan(0);
    expect(m[1]!.pan).toBeGreaterThan(0);
    expect(m[0]!.common ** 2 + m[1]!.common ** 2).toBeLessThanOrEqual(1.05);
  });

  it('difference: only the notes without a partner, routed by the matching it was given', () => {
    const { sink, player, run, a } = rig(1000);
    const own = a.map((_, i) => i % 4 === 0);
    player.setPair(0, 1, own, []);
    player.setMode('difference');
    expect(player.mix().tracks[0]).toMatchObject({ common: 0 });
    expect(player.mix().tracks[0]!.own).toBeGreaterThan(0);
    player.play();
    run(12);
    const lanes = sink.all.filter((s) => s.who === 0).map((s) => s.lane === 'own');
    expect(lanes).toEqual(own);
  });

  it('with a single track, split and difference fall back to solo instead of silence', () => {
    const sink = new MockSink();
    const player = new GhostPlayer(sink, [], [every(50, 500)], 500);
    player.setMode('difference');
    expect(player.mix().tracks[0]).toEqual({ common: 1, own: 1, pan: 0 });
  });
});

describe('ghost player: real twins', () => {
  it('plays precomputed twins without touching them: logs and digests are the same afterwards', () => {
    const source = parseRecording(readFileSync(new URL('../fixtures/turn-taking.json', import.meta.url), 'utf8'));
    const set = runTwins(source, [VARIANTS[0]!, VARIANTS[1]!]);
    const digests = set.runs.map((r) => r.digest);
    const ticks = set.runs.map((r) => r.sim.tick);
    const lengths = set.runs.map((r) => r.log.length);
    const m = matchNotes(set.runs[0]!.notes, set.runs[1]!.notes);
    const sink = new MockSink();
    const player = new GhostPlayer(sink, set.human, set.runs.map((r) => r.notes), set.endTick);
    player.setPair(0, 1, m.a.map((p) => p.kind === 'none'), m.b.map((p) => p.kind === 'none'));
    player.play();
    for (let i = 0; i < 300; i++) {
      sink.clock += 0.05;
      if (i % 7 === 0) player.seek((i * 131) % set.endTick);
      if (i % 11 === 0) player.setMode(i % 2 ? 'split' : 'difference');
      player.pump();
    }
    expect(set.runs.map((r) => r.digest)).toEqual(digests);
    expect(set.runs.map((r) => r.sim.tick)).toEqual(ticks);
    expect(set.runs.map((r) => r.log.length)).toEqual(lengths);
    // The notes routed to "own" are exactly the unmatched ones.
    const ownSent = new Set(sink.all.filter((s) => s.who === 0 && s.lane === 'own').map((s) => s.note.tick * 100 + s.note.reed));
    const unmatched = new Set(set.runs[0]!.notes.filter((_, i) => m.a[i]!.kind === 'none').map((n) => n.tick * 100 + n.reed));
    for (const k of ownSent) expect(unmatched.has(k)).toBe(true);
  });
});

describe('ghost player: seeking and loops', () => {
  it('seeking outside the loop ends the loop; seeking inside keeps it', () => {
    const { player, run } = rig();
    player.setLoop({ from: 1000, to: 1400 });
    player.play();
    run(0.5);
    player.seek(1200);
    expect(player.loop).toEqual({ from: 1000, to: 1400 });
    player.seek(2000);
    expect(player.loop).toBeNull();
    run(1);
    expect(player.tickNow()).toBeGreaterThan(2050);
  });
});
