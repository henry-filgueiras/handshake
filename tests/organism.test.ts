import { describe, expect, it } from 'vitest';
import { MotifMemory } from '../src/agents/adaptive/memory';
import { FrameBeliefs } from '../src/agents/adaptive/frames';
import { MEMORY, SIMILARITY } from '../src/agents/adaptive/params';
import { Perception } from '../src/agents/adaptive/perception';
import { Policy, replyReward } from '../src/agents/adaptive/policy';
import { encodeShape, shapeSimilarity } from '../src/agents/adaptive/shape';
import type { PhraseNote } from '../src/agents/trace';
import { createMapping } from '../src/core/mapping';
import { Rng } from '../src/core/rng';
import { Simulation, type HumanInput } from '../src/core/simulation';
import { config, SITES } from '../experiments/harness';

const phrase = (sites: number[], iois: number[], start = 0): PhraseNote[] => {
  let t = start;
  return sites.map((site, i) => {
    if (i > 0) t += iois[i - 1] as number;
    return { tick: t, site, energy: 0.5, long: false };
  });
};

describe('phrase shape', () => {
  const base = encodeShape(phrase([8, 10, 12, 11], [30, 30, 60]));
  it('is the same figure when moved or played at another speed', () => {
    const moved = encodeShape(phrase([3, 5, 7, 6], [30, 30, 60]));
    const faster = encodeShape(phrase([8, 10, 12, 11], [15, 15, 30]));
    expect(shapeSimilarity(base, faster)).toBeCloseTo(1, 5);
    expect(shapeSimilarity(base, moved)).toBeGreaterThan(SIMILARITY.matchThreshold);
  });
  it('is a different figure when the contour or rhythm changes', () => {
    const inverted = encodeShape(phrase([12, 10, 8, 9], [30, 30, 60]));
    const lopsided = encodeShape(phrase([8, 10, 12, 11], [60, 15, 15]));
    expect(shapeSimilarity(base, inverted)).toBeLessThan(SIMILARITY.matchThreshold);
    expect(shapeSimilarity(base, lopsided)).toBeLessThan(shapeSimilarity(base, base));
  });
});

describe('perception', () => {
  it('misses quiet impulses after a loud one, and recovers', () => {
    const p = new Perception(SITES, new Rng(1));
    expect(p.perceive({ site: 10, energy: 0.3, kind: 'onset' }).quality).not.toBe('missed');
    p.perceive({ site: 10, energy: 0.98, kind: 'onset' });
    expect(p.perceive({ site: 10, energy: 0.3, kind: 'onset' }).quality).toBe('missed');
    for (let t = 0; t < 1500; t++) p.tick();
    expect(p.perceive({ site: 10, energy: 0.3, kind: 'onset' }).quality).not.toBe('missed');
  });

  it('mislocates only impulses far from where attention rests', () => {
    let nearBlur = 0;
    let farBlur = 0;
    for (let seed = 0; seed < 300; seed++) {
      const near = new Perception(SITES, new Rng(seed));
      if (near.perceive({ site: 11, energy: 0.5, kind: 'onset' }).quality === 'blurred') nearBlur++;
      const far = new Perception(SITES, new Rng(seed));
      if (far.perceive({ site: 20, energy: 0.5, kind: 'onset' }).quality === 'blurred') farBlur++;
    }
    expect(nearBlur).toBe(0);
    expect(farBlur).toBeGreaterThan(60);
  });
});

describe('motif memory', () => {
  it('recognises repetition, habituates, and forgets the weakest when full', () => {
    const m = new MotifMemory();
    const a = encodeShape(phrase([8, 10, 12], [30, 30]));
    const first = m.assimilate(a, 0, 'other', 'other');
    expect(first.created).toBe(true);
    const second = m.assimilate(a, 100, 'other', 'other');
    expect(second.created).toBe(false);
    expect(m.get(first.motifId)?.habituation).toBeGreaterThan(0);
    // Fill memory with unrelated figures.
    for (let k = 0; k < MEMORY.capacity + 3; k++) {
      const sites = [5, 5 + ((k * 3) % 7) - 3, 5 + ((k * 5) % 9) - 4, 5 - k % 4, 5 + k];
      m.assimilate(encodeShape(phrase(sites.slice(0, 2 + (k % 4)), [20 + k * 7, 50 - k * 3, 15 + k * 5, 33])), 200 + k, 'other', 'other');
    }
    expect(m.motifs.length).toBeLessThanOrEqual(MEMORY.capacity);
    expect(m.get(first.motifId)).toBeDefined(); // the reinforced motif outlived single-exposure ones
  });

  it('keeps consolidated motifs across a long pause', () => {
    const m = new MotifMemory();
    const a = encodeShape(phrase([8, 10, 12], [30, 30]));
    let id: number | null = 0;
    for (let k = 0; k < 8; k++) id = m.assimilate(a, k * 500, 'other', 'other').motifId;
    const weak = m.assimilate(encodeShape(phrase([3, 1], [40])), 4000, 'other', 'other').motifId;
    m.decay(5 * 6000); // five minutes
    expect((m.get(id)?.strength ?? 0) / (m.get(weak)?.strength ?? 1)).toBeGreaterThan(8);
    expect(m.get(id)?.habituation).toBeLessThan(0.01);
  });
});

describe('frame beliefs', () => {
  it('turn with the evidence and can turn back', () => {
    const f = new FrameBeliefs();
    for (let i = 0; i < 4; i++) f.update('reply');
    expect(f.dominant()).toBe('alternate');
    for (let i = 0; i < 4; i++) f.update('overlap');
    expect(f.dominant()).toBe('together');
    for (let i = 0; i < 5; i++) f.update('silence');
    expect(f.dominant()).toBe('absent');
    for (let i = 0; i < 5; i++) f.update('reply');
    expect(f.dominant()).toBe('alternate');
    const total = f.belief.alternate + f.belief.together + f.belief.absent;
    expect(total).toBeCloseTo(1, 9);
  });
});

describe('policy', () => {
  it('prefers moderate surprise to none or to total surprise', () => {
    expect(replyReward(0.3)).toBeGreaterThan(replyReward(0));
    expect(replyReward(0.3)).toBeGreaterThan(replyReward(1));
  });
  it('stops choosing what keeps failing', () => {
    const count = (p: Policy): number => {
      const rng = new Rng(3);
      let mirrors = 0;
      for (let i = 0; i < 400; i++) {
        const copy = Object.assign(new Policy(), { q: structuredClone(p.q) });
        const sel = copy.select(
          'novel',
          (['mirror', 'shift', 'vary', 'rest'] as const).map((strategy) => ({ strategy, available: true, motorCost: 0.1 })),
          1,
          0,
          rng,
        );
        if (sel?.chosen === 'mirror') mirrors++;
      }
      return mirrors;
    };
    const fresh = new Policy();
    const burned = new Policy();
    for (let i = 0; i < 8; i++) burned.learn('novel', 'mirror', 0);
    expect(count(burned)).toBeLessThan(count(fresh) * 0.3);
    burned.relax(24000 * 6);
    expect(count(burned)).toBeGreaterThan(count(fresh) * 0.8); // …but no grudge is permanent
  });
});

describe('independent perceptual frames', () => {
  /**
   * The organism lives in site space. If the same *site* sequence reaches it
   * through two different reed↔site mappings, its behaviour (in sites) must be
   * identical: it has no access to the human's frame.
   */
  it('behaves identically for identical site-level input under different mappings', () => {
    const run = (mapping: 'identity' | 'scatter'): string => {
      const sim = new Simulation({ ...config(12), mapping });
      const map = createMapping(mapping, SITES);
      const inputs: HumanInput[] = [];
      let touch = 1;
      for (let turn = 0; turn < 12; turn++) {
        [8, 10, 12].forEach((site, i) => {
          const tick = 100 + turn * 450 + i * 30;
          inputs.push({ tick, kind: 'down', touch, reed: map.toReed(site), energy: 0.5 });
          inputs.push({ tick: tick + 8, kind: 'up', touch, reed: 0, energy: 0 });
          touch++;
        });
      }
      inputs.sort((a, b) => a.tick - b.tick);
      let i = 0;
      while (sim.tick < 6000) {
        while (i < inputs.length && (inputs[i] as HumanInput).tick <= sim.tick) sim.enqueue(inputs[i++] as HumanInput);
        sim.step();
      }
      return JSON.stringify(sim.log.map((e) => (e.type === 'trace' ? e : { ...e, reed: undefined })));
    };
    expect(run('identity')).toBe(run('scatter'));
  });
});
