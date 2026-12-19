/**
 * Tuning. Reeds ascend through a just-intoned five-note scale built from the
 * 8th–14th harmonics of one fundamental (8:9:10:12:14). Any combination of
 * reeds is consonant, so nothing a newcomer plays is "wrong", while the
 * septimal seventh (7/4) keeps a little unresolved tension in the scale.
 */
const DEGREES = [1, 9 / 8, 5 / 4, 3 / 2, 7 / 4] as const;
export const ROOT_HZ = 110;

export function reedFrequency(reed: number): number {
  const octave = Math.floor(reed / DEGREES.length);
  const degree = DEGREES[reed % DEGREES.length] as number;
  return ROOT_HZ * Math.pow(2, octave) * degree;
}
