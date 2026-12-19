/**
 * Pointer → gesture. Translates mouse/touch/pen activity on the canvas into
 * presses and releases of reeds. Dragging across reeds releases one and
 * presses the next (a glide). Each press gets a fresh touch id.
 */
import { energyAt, hitTest, type Layout, type ReedHit } from './geometry';

export interface GestureSink {
  down(touch: number, reed: number, energy: number): void;
  up(touch: number): void;
  hover(hit: ReedHit | null): void;
}

/** Glides are a little softer than deliberate presses. */
const GLIDE_ENERGY_FACTOR = 0.85;

export class PointerInput {
  private readonly active = new Map<number, { touch: number; reed: number } | null>();
  private nextTouch = 1;
  enabled = true;

  constructor(
    private readonly element: HTMLElement,
    private readonly layout: () => Layout,
    private readonly sink: GestureSink,
  ) {
    element.addEventListener('pointerdown', this.onDown);
    element.addEventListener('pointermove', this.onMove);
    element.addEventListener('pointerup', this.onUp);
    element.addEventListener('pointercancel', this.onUp);
    element.addEventListener('pointerleave', this.onLeave);
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => this.releaseAll());
  }

  /** Continue touch ids after those already present in a recording (branching). */
  reserveTouchIdsAbove(maxUsed: number): void {
    this.nextTouch = Math.max(this.nextTouch, maxUsed + 1);
  }

  releaseAll(): void {
    for (const entry of this.active.values()) if (entry) this.sink.up(entry.touch);
    this.active.clear();
  }

  private locate(e: PointerEvent): ReedHit | null {
    const rect = this.element.getBoundingClientRect();
    return hitTest(this.layout(), e.clientX - rect.left, e.clientY - rect.top);
  }

  private press(pointerId: number, hit: ReedHit, factor: number): void {
    const touch = this.nextTouch++;
    this.active.set(pointerId, { touch, reed: hit.reed });
    this.sink.down(touch, hit.reed, energyAt(hit.along) * factor);
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (!this.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try {
      this.element.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events have no capturable pointer */
    }
    const hit = this.locate(e);
    if (hit) this.press(e.pointerId, hit, 1);
    else this.active.set(e.pointerId, null);
  };

  private readonly onMove = (e: PointerEvent): void => {
    const hit = this.locate(e);
    if (!this.active.has(e.pointerId)) {
      if (e.pointerType === 'mouse') this.sink.hover(hit);
      return;
    }
    if (!this.enabled) return;
    const current = this.active.get(e.pointerId) ?? null;
    if (hit && current && hit.reed === current.reed) return;
    if (current) this.sink.up(current.touch);
    if (hit) this.press(e.pointerId, hit, GLIDE_ENERGY_FACTOR);
    else this.active.set(e.pointerId, null);
  };

  private readonly onUp = (e: PointerEvent): void => {
    const current = this.active.get(e.pointerId);
    if (current) this.sink.up(current.touch);
    this.active.delete(e.pointerId);
  };

  private readonly onLeave = (e: PointerEvent): void => {
    if (!this.active.has(e.pointerId)) this.sink.hover(null);
  };
}
