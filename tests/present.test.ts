/**
 * The presentation layer: what the picture is allowed to know, and when.
 *
 * These run without a browser or a GPU: the scene (present/scene.ts) and the
 * display list (view/afterimage/display.ts) are plain arithmetic. What cannot
 * be checked here — that the result is worth looking at — is not claimed.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TraceDecision } from '../src/agents/trace';
import { behaviourDigest, parseRecording, replay } from '../src/core/recording';
import { Simulation, type SimEvent } from '../src/core/simulation';
import { latencyOf, PresentationClock } from '../src/present/clock';
import { noteLevel, soundingUntil } from '../src/present/envelope';
import { Scene, type SceneNote } from '../src/present/scene';
import { DisplayList, futureFraction, SEGMENT_FLOATS, SPRITE_FLOATS, vhash } from '../src/view/afterimage/display';
import { computeLayout } from '../src/view/geometry';
import type { FrameInput } from '../src/view/treatment';

const load = (path: string) => parseRecording(readFileSync(new URL(path, import.meta.url), 'utf8'));
const demo = load('../demos/afterimage.json');
const full = replay(demo);
const log = full.log;
const L = computeLayout(1440, 900, 21);

function frameAt(scene: Scene, tick: number, sim: Simulation = full): FrameInput {
  return { scene, substrate: sim.substrate, tick, wake: 1, wallSeconds: 0, hoverReed: null, attentionReed: null, touches: new Map(), level: null, reducedMotion: false, siteOfReed: (r) => r };
}
function sceneOf(events: readonly SimEvent[], policy: 'theatrical' | 'experimental' = 'theatrical', settleAt?: number): Scene {
  const scene = new Scene(policy);
  scene.ingest(events);
  if (settleAt !== undefined) scene.settle(settleAt);
  return scene;
}
function picture(scene: Scene, tick: number): { segments: number[]; sprites: number[]; sources: number; tally: Record<string, number> } {
  const list = new DisplayList();
  list.build(frameAt(scene, tick), L);
  return { segments: Array.from(list.segments.subarray(0, list.segmentCount * SEGMENT_FLOATS)), sprites: Array.from(list.sprites.subarray(0, list.spriteCount * SPRITE_FLOATS)), sources: list.sourceCount, tally: { ...list.tally } };
}

// The interruption, read from the log itself.
const yieldEvent = log.find((e) => e.type === 'trace' && e.trace.kind === 'yield' && e.trace.yielded && e.trace.droppedNotes >= 3) as Extract<SimEvent, { type: 'trace' }>;
const yieldTrace = yieldEvent.trace as Extract<typeof yieldEvent.trace, { kind: 'yield' }>;
const decisionEvent = log.find((e) => e.type === 'trace' && e.trace.kind === 'decision' && e.trace.decisionId === yieldTrace.decisionId) as Extract<SimEvent, { type: 'trace' }>;
const decision = decisionEvent.trace as TraceDecision;

describe('the demonstration recording', () => {
  it('still reproduces, and still contains an interrupted plan made by the ordinary organism', () => {
    expect(behaviourDigest(log)).toBe(demo.digest);
    expect(demo.config.counterpart).toEqual({ kind: 'adaptive' });
    expect(decision.plan.length).toBeGreaterThanOrEqual(4);
    expect(yieldTrace.droppedNotes).toBeGreaterThanOrEqual(3);
    expect(yieldEvent.tick).toBeGreaterThan(decisionEvent.tick);
    expect(demo.annotations?.marks.length).toBeGreaterThanOrEqual(6);
  });
});

describe('scene: what is known when', () => {
  const scene = sceneOf(log, 'theatrical', full.tick);

  it('an intention exists from the tick of its decision trace and not before', () => {
    expect(scene.intentions.length).toBeGreaterThan(3);
    const decisions = new Map(log.flatMap((e) => (e.type === 'trace' && e.trace.kind === 'decision' ? [[e.trace.decisionId, e.tick] as const] : [])));
    for (const plan of scene.intentions) {
      expect(plan.decidedTick).toBe(decisions.get(plan.decisionId));
      expect(scene.census(plan.decidedTick - 1).plans.some((p) => p.decisionId === plan.decisionId)).toBe(false);
    }
  });

  it('the picture at tick t is the same whether the scene was fed the whole recording or only what had happened by t (no knowledge of the future)', () => {
    const ticks = [150, 400, 437, decisionEvent.tick - 1, decisionEvent.tick, decisionEvent.tick + 20, yieldEvent.tick - 1, yieldEvent.tick, yieldEvent.tick + 30, yieldEvent.tick + 200, 2600, 3000, 4000];
    for (const t of ticks) {
      // Events of tick t are produced when the simulation has finished tick t; the prefix is exactly what existed then.
      const prefix = sceneOf(log.filter((e) => e.tick <= t), 'theatrical', t + 1);
      const a = picture(scene, t);
      const b = picture(prefix, t);
      expect(a.tally, `tally at ${t}`).toEqual(b.tally);
      expect(a.segments.length, `segments at ${t}`).toBe(b.segments.length);
      expect(a.segments).toEqual(b.segments);
      expect(a.sprites).toEqual(b.sprites);
      expect(scene.census(t)).toEqual(prefix.census(t));
    }
  });

  it('a seek rebuilds the same picture: nothing depends on how the scene got there', () => {
    for (const t of [437, decisionEvent.tick + 20, yieldEvent.tick + 30, 2600, 4200]) {
      const sought = new Scene('theatrical');
      const before = sought.generation;
      // First fill it with a different moment, as a seek from elsewhere would find it.
      sought.ingest(log.filter((e) => e.tick > 3000));
      sought.rebuild(log.filter((e) => e.tick <= t), t + 1);
      expect(sought.generation).toBeGreaterThan(before);
      const live = sceneOf(log.filter((e) => e.tick <= t), 'theatrical', t + 1);
      const a = picture(sought, t);
      const b = picture(live, t);
      expect(a.tally).toEqual(b.tally);
      expect(a.segments).toEqual(b.segments);
      expect(a.sprites).toEqual(b.sprites);
    }
  });

  it('every organism note that sounded was first intended or committed; every commitment was issued at least the motor lead ahead', () => {
    for (const c of scene.commitments) expect(c.atTick - c.commitTick).toBeGreaterThanOrEqual(12);
    const organism = scene.notes.filter((n) => n.who === 'organism');
    expect(organism.length).toBeGreaterThan(10);
    for (const n of organism) expect(scene.commitments.some((c) => c.atTick === n.onTick && c.reed === n.reed)).toBe(true);
  });
});

describe('scene: the interrupted plan', () => {
  const scene = sceneOf(log, 'theatrical', full.tick);
  const plan = scene.intentions.find((p) => p.decisionId === yieldTrace.decisionId)!;

  it('records what was given up, when, and why — matching the organism’s own yield trace', () => {
    expect(plan.abandonedTick).toBe(yieldEvent.tick);
    expect(plan.cause).toBe('yielded');
    expect(plan.dropped).toBe(yieldTrace.droppedNotes);
    expect(plan.notes.length).toBe(decision.plan.length);
    const committed = plan.notes.filter((n) => n.commitTick !== null);
    const dropped = plan.notes.filter((n) => n.abandonTick !== null);
    expect(committed.length + dropped.length).toBe(plan.notes.length);
    expect(plan.droppedEnergy).toBeCloseTo(dropped.reduce((s, n) => s + n.energy, 0), 9);
    // A committed note cannot be recalled: each one sounded.
    for (const n of committed) expect(scene.notes.some((x) => x.who === 'organism' && x.onTick === n.atTick && x.reed === n.reed)).toBe(true);
    // A dropped one never did.
    for (const n of dropped) expect(log.some((e) => e.type === 'command' && e.atTick === n.atTick && e.reed === n.reed)).toBe(false);
  });

  it('is drawn as intended before the interruption and as given up after it, in proportion to what was dropped', () => {
    const before = picture(scene, yieldEvent.tick - 1).tally;
    expect(before.intended).toBe(plan.dropped);
    expect(before.abandoned).toBe(0);
    expect(before.debris).toBe(0);
    const after = picture(scene, yieldEvent.tick + 30).tally;
    expect(after.intended).toBe(0);
    expect(after.abandoned).toBe(plan.dropped);
    const dropped = plan.notes.filter((n) => n.abandonTick !== null);
    expect(after.debris).toBe(dropped.reduce((s, n) => s + 5 + Math.round(14 * n.energy), 0));
    // It fades: nothing of it is left once the afterimage has run its course.
    expect(picture(scene, yieldEvent.tick + 1000).tally.abandoned).toBe(0);
  });

  it('a plan the organism drops without saying so is noticed when its motor lead passes with no command', () => {
    const s = new Scene('theatrical');
    const fake: SimEvent = { type: 'trace', tick: 100, trace: { ...decision, decisionId: 999, plan: [{ atTick: 180, site: 5, energy: 0.5, holdTicks: 0 }, { atTick: 220, site: 7, energy: 0.5, holdTicks: 0 }] } };
    s.ingest([fake]);
    s.settle(160);
    expect(s.intentions[0]!.abandonedTick).toBeNull();
    s.settle(175);
    expect(s.intentions[0]!).toMatchObject({ cause: 'lapsed', dropped: 2 });
  });
});

describe('scene: the experimental policy (blind sessions)', () => {
  it('holds nothing a trace would have told it, so the picture cannot show preparation, alternatives, expectation, recall or abandonment', () => {
    const blind = sceneOf(log, 'experimental', full.tick);
    const open = sceneOf(log, 'theatrical', full.tick);
    expect(blind.intentions).toEqual([]);
    expect(blind.alternatives).toEqual([]);
    expect(blind.expectations).toEqual([]);
    expect(blind.notes.every((n) => n.recalledAt === null && n.decisionId === null)).toBe(true);
    expect(blind.commitments.every((c) => c.decisionId === null)).toBe(true);
    // The same notes and the same commitments as the open picture: only the organism's account is withheld.
    expect(blind.notes.map((n) => [n.who, n.reed, n.onTick, n.offTick])).toEqual(open.notes.map((n) => [n.who, n.reed, n.onTick, n.offTick]));
    expect(blind.commitments.length).toBe(open.commitments.length);
    for (const t of [decisionEvent.tick + 20, yieldEvent.tick + 30, 2600]) {
      const tally = picture(blind, t).tally;
      expect([tally.intended, tally.abandoned, tally.debris, tally.alternatives, tally.expectations, tally.recalled, tally.lineage]).toEqual([0, 0, 0, 0, 0, 0, 0]);
    }
  });

  it('is identical for traces present or absent: an event log stripped of every trace draws the same', () => {
    const stripped = sceneOf(log.filter((e) => e.type !== 'trace'), 'experimental', full.tick);
    const blind = sceneOf(log, 'experimental', full.tick);
    for (const t of [437, yieldEvent.tick + 30, 2600]) expect(picture(blind, t)).toEqual(picture(stripped, t));
  });
});

describe('the picture cannot affect the simulation', () => {
  it('draws no numbers from Math.random or from the simulation’s streams, and leaves the log as it found it', () => {
    const sim = replay(demo, yieldEvent.tick + 50);
    const before = JSON.stringify(sim.counterpart.snapshot());
    const frozen = JSON.stringify(sim.log);
    const random = vi.spyOn(Math, 'random');
    const scene = sceneOf(sim.log, 'theatrical', sim.tick);
    const list = new DisplayList();
    for (let t = yieldEvent.tick - 100; t < yieldEvent.tick + 50; t += 3) list.build(frameAt(scene, t, sim), L);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
    expect(JSON.stringify(sim.counterpart.snapshot())).toBe(before);
    expect(JSON.stringify(sim.log)).toBe(frozen);
    // And the session continues exactly as an undisturbed one does.
    const undisturbed = replay(demo);
    const disturbed = replay(demo, yieldEvent.tick + 50);
    for (const input of demo.inputs) if (input.tick >= disturbed.tick) disturbed.enqueue(input);
    disturbed.runTo(demo.endTick);
    expect(behaviourDigest(disturbed.log)).toBe(behaviourDigest(undisturbed.log));
  });

  it('visual randomness is a hash of identifiers: reproducible, and spread', () => {
    expect(vhash(3, 1, 4)).toBe(vhash(3, 1, 4));
    const values = Array.from({ length: 2000 }, (_, i) => vhash(7, i, 100 + (i % 13)));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    const mean = values.reduce((s, x) => s + x, 0) / values.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
  });
});

describe('radius is time', () => {
  it('a future moment lies inside the ring and reaches it exactly when it becomes now', () => {
    expect(futureFraction(0)).toBeCloseTo(0.92, 9);
    let last = futureFraction(0);
    for (let s = 0.1; s < 8; s += 0.1) {
      const f = futureFraction(s);
      expect(f).toBeLessThan(last);
      expect(f).toBeGreaterThan(0);
      last = f;
    }
  });
});

describe('envelope model', () => {
  const note = (over: Partial<SceneNote>): SceneNote => ({ serial: 0, who: 'human', reed: 10, onTick: 100, offTick: 110, energy: 0.6, along: 0.5, linkedTo: -1, recalledAt: null, decisionId: null, ref: 1, ...over });
  it('is silent before the onset, rises, and dies away after the release', () => {
    const n = note({});
    expect(noteLevel(n, 99, 21)).toBe(0);
    expect(noteLevel(n, 101, 21)).toBeGreaterThan(0.3);
    let last = noteLevel(n, 112, 21);
    for (let t = 120; t < 700; t += 20) {
      const v = noteLevel(n, t, 21);
      expect(v).toBeLessThan(last);
      last = v;
    }
    expect(noteLevel(n, soundingUntil(n, 21) + 1, 21)).toBeLessThan(0.006);
  });
  it('a held note keeps sounding; a louder note is louder; the organism’s attack is slower than the human’s', () => {
    expect(noteLevel(note({ offTick: null }), 600, 21)).toBeGreaterThan(0.3);
    expect(soundingUntil(note({ offTick: null }), 21)).toBe(Infinity);
    expect(noteLevel(note({ energy: 0.9 }), 105, 21)).toBeGreaterThan(noteLevel(note({ energy: 0.3 }), 105, 21));
    expect(noteLevel(note({ who: 'organism' }), 101, 21)).toBeLessThan(noteLevel(note({}), 101, 21));
  });
});

describe('presentation clock', () => {
  const base = { rate: 1, delaySeconds: 0.05, simTick: 100000 };
  it('while time stands still the picture is the simulation’s tick exactly', () => {
    const clock = new PresentationClock();
    expect(clock.update({ ...base, running: false, transportTick: 512.7, simTick: 512, nowMs: 0 })).toBe(512);
    expect(clock.lagTicks).toBe(0);
  });
  it('while time runs the picture trails the audio clock by the output delay, in ticks, at any rate', () => {
    for (const rate of [1, 0.5, 2]) {
      const clock = new PresentationClock();
      let value = 0;
      for (let i = 0; i <= 600; i++) value = clock.update({ ...base, rate, running: true, transportTick: 1000 + i * 1.6667 * rate, nowMs: i * 16.667 });
      expect(1000 + 600 * 1.6667 * rate - value).toBeCloseTo(5 * rate, 0);
    }
  });
  it('is smooth and never runs backwards when the audio clock advances in coarse steps', () => {
    const clock = new PresentationClock();
    let last = -Infinity;
    let worst = 0;
    for (let i = 0; i <= 900; i++) {
      // An audio clock that only moves every 10 ms, sampled by frames of uneven length.
      const ms = i * 16.667 + (i % 3) * 2.1;
      const audioTicks = Math.floor(ms / 10) * 1;
      const value = clock.update({ ...base, running: true, transportTick: 2000 + audioTicks, nowMs: ms });
      expect(value).toBeGreaterThanOrEqual(last);
      if (i > 60) worst = Math.max(worst, Math.abs(value - last - (ms - (i - 1) * 16.667 - ((i - 1) % 3) * 2.1) / 10));
      last = value;
    }
    // Step-to-step error far below the 1-tick steps of the clock it follows.
    expect(worst).toBeLessThan(0.25);
  });
  it('never shows a tick the simulation has not computed, and snaps on a seek', () => {
    const clock = new PresentationClock();
    expect(clock.update({ ...base, running: true, transportTick: 300.9, simTick: 300, delaySeconds: -0.1, nowMs: 0 })).toBeLessThanOrEqual(300);
    clock.update({ ...base, running: true, transportTick: 301, nowMs: 16 });
    const snaps = clock.snaps;
    const sought = clock.update({ ...base, running: true, transportTick: 9000, nowMs: 32 });
    expect(sought).toBeCloseTo(8995, 0);
    expect(clock.snaps).toBe(snaps + 1);
  });
  it('believes a reported output latency only within reason, and says how much it knows', () => {
    expect(latencyOf(null)).toMatchObject({ seconds: 0, quality: 'unknown' });
    expect(latencyOf({ baseLatency: 0.005 })).toMatchObject({ seconds: 0.005, quality: 'partial', output: null });
    expect(latencyOf({ baseLatency: 0.005, outputLatency: 0.02 })).toMatchObject({ seconds: 0.025, quality: 'reported' });
    expect(latencyOf({ baseLatency: 0.005, outputLatency: 4 }).seconds).toBe(0.5);
    expect(latencyOf({ outputLatency: Number.NaN }).quality).toBe('unknown');
  });
});
