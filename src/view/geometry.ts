/**
 * Layout of the instrument in the human's frame, and hit-testing.
 *
 * The reeds fan around an open arc; low reeds are long, high reeds short, so
 * the silhouette spirals like a shell. The gap at the bottom is negative
 * space. The centre belongs to the counterpart.
 */
export interface Layout {
  width: number;
  height: number;
  cx: number;
  cy: number;
  /** Outer radius of the longest reed. */
  radius: number;
  innerRadius: number;
  reedCount: number;
}

const ARC_START = (-235 * Math.PI) / 180;
const ARC_SPAN = (290 * Math.PI) / 180;
const INNER_FRACTION = 0.27;
const SHORTEST_FRACTION = 0.56;

/**
 * The shell is lopsided: long reeds reach a full radius to the left, short
 * ones ~0.62 of it to the right. On wide screens the core sits at the centre
 * and height limits the size. On narrow (portrait) screens width limits it, so
 * the shell's bounding box is centred instead and the reeds get as large as
 * the width allows — fingertips need the room.
 */
const HEIGHT_FRACTION = 0.37;
const WIDTH_FRACTION = 0.58;
const LOPSIDED_SHIFT = 0.17;

export function computeLayout(width: number, height: number, reedCount: number, dockRight = 0): Layout {
  const usable = width - dockRight;
  const byHeight = height * HEIGHT_FRACTION;
  const byWidth = usable * WIDTH_FRACTION;
  const widthLimited = byWidth < byHeight;
  const radius = Math.min(byHeight, byWidth);
  return {
    width,
    height,
    cx: usable / 2 + (widthLimited ? radius * LOPSIDED_SHIFT : 0),
    cy: height * 0.5 - radius * 0.04,
    radius,
    innerRadius: radius * INNER_FRACTION,
    reedCount,
  };
}

export function reedAngle(layout: Layout, reed: number): number {
  return ARC_START + (reed / (layout.reedCount - 1)) * ARC_SPAN;
}

export function reedOuterRadius(layout: Layout, reed: number): number {
  const t = reed / (layout.reedCount - 1);
  return layout.radius * (1 - (1 - SHORTEST_FRACTION) * Math.pow(t, 0.85));
}

/** Point at fraction `s` (0 = base, 1 = tip) along a reed. */
export function reedPoint(layout: Layout, reed: number, s: number): { x: number; y: number } {
  const a = reedAngle(layout, reed);
  const r = layout.innerRadius + (reedOuterRadius(layout, reed) - layout.innerRadius) * s;
  return { x: layout.cx + Math.cos(a) * r, y: layout.cy + Math.sin(a) * r };
}

export interface ReedHit {
  reed: number;
  /** 0 at the base (inner end), 1 at the tip. */
  along: number;
}

/** Which reed, if any, a point touches. Generous angular tolerance; strict about the centre. */
export function hitTest(layout: Layout, x: number, y: number): ReedHit | null {
  const dx = x - layout.cx;
  const dy = y - layout.cy;
  const r = Math.hypot(dx, dy);
  if (r < layout.innerRadius * 0.72) return null;
  let angle = Math.atan2(dy, dx);
  while (angle < ARC_START - Math.PI + ARC_SPAN / 2) angle += Math.PI * 2;
  while (angle > ARC_START + Math.PI + ARC_SPAN / 2) angle -= Math.PI * 2;
  const spacing = ARC_SPAN / (layout.reedCount - 1);
  const index = (angle - ARC_START) / spacing;
  const reed = Math.round(index);
  if (reed < 0 || reed >= layout.reedCount) {
    if (index < -0.6 || index > layout.reedCount - 0.4) return null;
  }
  const clamped = Math.min(layout.reedCount - 1, Math.max(0, reed));
  const outer = reedOuterRadius(layout, clamped);
  const margin = Math.max(18, layout.radius * 0.07);
  if (r > outer + margin) return null;
  const along = Math.min(1, Math.max(0, (r - layout.innerRadius) / (outer - layout.innerRadius)));
  return { reed: clamped, along };
}

/** Touch position along the reed → excitation energy: gentle at the tip, strong at the base. */
export function energyAt(along: number): number {
  return 0.22 + 0.7 * (1 - along);
}
