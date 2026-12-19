/**
 * Imperfect perception with limited attention.
 *
 *  - Loudness adaptation: a loud impulse raises the detection threshold, which
 *    then recovers over seconds. Quiet gestures after loud ones are missed.
 *  - Attention: a moving centre on the substrate. Impulses far from it may be
 *    mislocated by one site.
 */
import type { Rng } from '../../core/rng';
import type { TracePercept } from '../trace';
import type { SensedImpulse } from '../types';
import { PERCEPTION } from './params';

export class Perception {
  attention: number;
  adaptation = 0;

  constructor(
    private readonly siteCount: number,
    private readonly rng: Rng,
  ) {
    this.attention = (siteCount - 1) / 2;
  }

  threshold(): number {
    return PERCEPTION.baseThreshold + PERCEPTION.adaptationRange * this.adaptation;
  }

  tick(): void {
    this.adaptation *= PERCEPTION.adaptationDecayPerTick;
  }

  noteOwnAction(site: number): void {
    this.attention += PERCEPTION.attentionPullSelf * (site - this.attention);
  }

  perceive(impulse: SensedImpulse): TracePercept {
    const threshold = this.threshold();
    const attention = this.attention;
    // Adaptation responds to the stimulus whether or not it was consciously perceived.
    this.adaptation = Math.max(this.adaptation, impulse.energy * impulse.energy);
    const base = { kind: 'percept' as const, sensedSite: impulse.site, sensedEnergy: impulse.energy, threshold, attention };
    if (impulse.energy < threshold) return { ...base, perceivedSite: null, quality: 'missed' };
    const distance = Math.abs(impulse.site - attention);
    const blurP = Math.min(
      PERCEPTION.maxBlurProbability,
      Math.max(0, distance - PERCEPTION.focusRadius) * PERCEPTION.blurPerSiteBeyondFocus,
    );
    let perceivedSite = impulse.site;
    let quality: TracePercept['quality'] = 'clear';
    if (this.rng.chance(blurP)) {
      perceivedSite = Math.min(this.siteCount - 1, Math.max(0, impulse.site + (this.rng.chance(0.5) ? 1 : -1)));
      quality = 'blurred';
    }
    this.attention += PERCEPTION.attentionPullOther * (perceivedSite - this.attention);
    return { ...base, perceivedSite, quality };
  }
}
