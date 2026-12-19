/**
 * The mapping between the two perceptual frames.
 *
 * The human touches *reeds* (ordered by position on screen and by pitch).
 * The organism senses and actuates *sites* of the substrate (ordered by the
 * substrate's own adjacency). A `FrameMapping` is the only thing that relates
 * the two; swapping it changes what each party's gestures look like to the
 * other without touching either party's machinery.
 */
export type MappingName = 'identity' | 'mirror' | 'scatter';

export const MAPPING_NAMES: readonly MappingName[] = ['identity', 'mirror', 'scatter'];

export interface FrameMapping {
  readonly name: MappingName;
  toSite(reed: number): number;
  toReed(site: number): number;
}

/** Stride used by `scatter`; must be coprime with the site count. */
const SCATTER_STRIDE = 8;

export function createMapping(name: MappingName, siteCount: number): FrameMapping {
  const forward = new Array<number>(siteCount);
  for (let reed = 0; reed < siteCount; reed++) {
    forward[reed] =
      name === 'identity' ? reed : name === 'mirror' ? siteCount - 1 - reed : (reed * SCATTER_STRIDE) % siteCount;
  }
  const inverse = new Array<number>(siteCount).fill(-1);
  forward.forEach((site, reed) => (inverse[site] = reed));
  if (inverse.includes(-1)) throw new Error(`mapping ${name} is not a bijection for ${siteCount} sites`);
  return {
    name,
    toSite: (reed) => forward[reed] ?? 0,
    toReed: (site) => inverse[site] ?? 0,
  };
}
