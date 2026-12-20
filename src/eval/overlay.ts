/**
 * The evaluation overlay: what an evaluator's screenshot should contain.
 *
 *   on the canvas  — reed numbers, and a score of the last 30 s (time →,
 *                    reed ↑, amber = participant, teal = counterpart), which
 *                    survives after the instrument's own transients have faded
 *   in the panel   — a text readout (state, observable statistics, transcript)
 *                    that is also plain page text, plus labelled buttons so an
 *                    agent that can only click can still play with exact timing
 *
 * Off by default. It is furniture, and the primary experience has none.
 */
import type { SessionController } from '../app/controller';
import { TICK_HZ } from '../core/time';
import { reedAngle, reedOuterRadius, type Layout } from '../view/geometry';
import type { EvalApi } from './api';
import { internals, observe, transcript } from './metrics';

const PANEL_WIDTH = 372;
const SCORE_SECONDS = 30;
const SCORE_ROW = 4;
const AMBER = 'rgb(246,178,102)';
const TEAL = 'rgb(104,226,200)';
const INK = 'rgba(214,224,230,0.85)';
const FAINT = 'rgba(214,224,230,0.28)';
const REFRESH_MS = 250;
const ADVANCE_STEPS = [0.25, 1, 5, 30];

const f2 = (x: number | null): string => (x === null ? '—' : x.toFixed(2));

export class EvalOverlay {
  on = false;
  private readonly readout: HTMLPreElement;
  private readonly figure: HTMLElement;
  private lastRefresh = 0;
  private lastKey = '';
  private api: EvalApi | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly controller: SessionController,
    private readonly canvas: HTMLCanvasElement,
  ) {
    const reeds = Array.from(
      { length: controller.sim.config.siteCount },
      (_, reed) => `<button data-reed="${reed}" aria-label="play reed ${reed}" title="play reed ${reed}">${reed}</button>`,
    ).join('');
    const steps = ADVANCE_STEPS.map(
      (s) => `<button data-advance="${s}" aria-label="advance ${s} seconds" title="let ${s} s pass">+${s}s</button>`,
    ).join('');
    root.innerHTML = `
      <h2>evaluation</h2>
      <pre id="eval-readout"></pre>
      <div class="eval-label">play a reed (low → high)</div>
      <div class="eval-row" id="eval-reeds">${reeds}</div>
      <div class="eval-label">let time pass (manual clock)</div>
      <div class="eval-row">${steps}</div>
      <div class="eval-row">
        <button data-do="clock" aria-label="toggle clock mode"></button>
        <button data-do="mark" aria-label="bookmark this moment">mark</button>
        <button data-do="back" aria-label="return to the bookmark">back to mark</button>
        <button data-do="hear" aria-label="render the last ten seconds of audio">hear 10s</button>
        <button data-do="end" aria-label="end the session">end</button>
      </div>
      <figure id="eval-audio" hidden><img alt="spectrogram of the rendered audio"><figcaption></figcaption></figure>`;
    this.readout = root.querySelector('#eval-readout') as HTMLPreElement;
    this.figure = root.querySelector('#eval-audio') as HTMLElement;
    root.addEventListener('click', (event) => this.click(event.target as HTMLElement));
  }

  attach(api: EvalApi): void {
    this.api = api;
  }

  setOn(on: boolean): void {
    this.on = on;
    this.root.hidden = !on;
    this.lastKey = '';
  }

  /** Width the instrument should leave free on the right. */
  dockWidth(): number {
    return this.on && window.innerWidth >= 900 ? PANEL_WIDTH : 0;
  }

  showSpectrogram(dataUrl: string, caption: string): void {
    (this.figure.querySelector('img') as HTMLImageElement).src = dataUrl;
    (this.figure.querySelector('figcaption') as HTMLElement).textContent = `${caption} · 60 Hz–12 kHz log ↑, time →`;
    this.figure.hidden = false;
  }

  private click(target: HTMLElement): void {
    const api = this.api;
    if (!api || !(target instanceof HTMLButtonElement)) return;
    const run = (work: () => unknown): void => {
      try {
        const result = work();
        if (result instanceof Promise) result.catch((error: unknown) => this.fail(error));
      } catch (error) {
        this.fail(error);
      }
    };
    if (target.dataset.reed !== undefined) run(() => api.play([Number(target.dataset.reed)]));
    else if (target.dataset.advance !== undefined) run(() => api.advance(Number(target.dataset.advance)));
    else if (target.dataset.do === 'clock') run(() => api.setClock(api.clock === 'manual' ? 'realtime' : 'manual'));
    else if (target.dataset.do === 'mark') run(() => api.bookmark());
    else if (target.dataset.do === 'back') run(() => api.goto());
    else if (target.dataset.do === 'hear') run(() => api.hear({ last: 10 }));
    else if (target.dataset.do === 'end') run(() => api.end());
    this.lastKey = '';
  }

  private fail(error: unknown): void {
    this.readout.textContent = `! ${error instanceof Error ? error.message : String(error)}\n\n${this.readout.textContent ?? ''}`;
  }

  /** Update the text panel. Cheap to call every frame. */
  refresh(nowMs: number): void {
    if (!this.on || nowMs - this.lastRefresh < REFRESH_MS) return;
    this.lastRefresh = nowMs;
    const c = this.controller;
    const key = `${c.sim.tick}|${c.mode}|${c.blind}|${c.ended}|${this.api?.clock}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.readout.textContent = this.text();
    const clockButton = this.root.querySelector('[data-do="clock"]') as HTMLButtonElement;
    clockButton.textContent = `clock: ${this.api?.clock ?? 'manual'}`;
  }

  private text(): string {
    const c = this.controller;
    const sim = c.sim;
    if (c.mode === 'idle') return 'no session yet — handshake.start() or the reed buttons after starting';
    const o = observe(sim.log, 0, sim.tick);
    const lines = [
      `t ${(sim.tick / TICK_HZ).toFixed(2)}s · ${this.api?.clock ?? 'manual'} clock · ${c.ended ? 'ended' : c.mode}`,
      c.blind
        ? `BLIND · counterpart sealed · mapping ${sim.config.mapping}`
        : `${sim.config.counterpart.kind} · seed ${sim.config.seed} · mapping ${sim.config.mapping}`,
      '',
      `you    ${o.you.notes} notes / ${o.you.phrases} phrases`,
      `other  ${o.other.notes} notes / ${o.other.phrases} phrases (${o.other.unpromptedPhrases} unprompted, ${o.other.distinctPhrases} distinct)`,
      `answered ${f2(o.responseRate)} · contingency ${f2(o.contingency)} · latency ${o.latency ? `${o.latency.meanSeconds.toFixed(2)}±${o.latency.sdSeconds.toFixed(2)}s` : '—'}`,
      `exact copy ${f2(o.echoRate)} · transposed ${f2(o.transposedCopyRate)} · related ${f2(o.relatedRate)}`,
      `novelty ${f2(o.meanNovelty)} · overlap ${f2(o.overlapRate)} · tempo ×${f2(o.tempoRatio)} · entropy ${o.other.reedEntropyBits.toFixed(2)}b`,
    ];
    if (!c.blind) {
      const i = internals(sim.log, 0, sim.tick);
      if (i.frames) {
        lines.push(
          '',
          `believes: alternate ${f2(i.frames.alternate)} together ${f2(i.frames.together)} absent ${f2(i.frames.absent)}`,
          `stamina ${f2(i.stamina)} · hearing threshold ${f2(i.threshold)} · heard ${i.percepts.clear} clear / ${i.percepts.blurred} blurred / ${i.percepts.missed} missed`,
        );
        let last = '';
        for (let k = sim.log.length - 1; k >= 0 && !last; k--) {
          const e = sim.log[k];
          if (e && e.type === 'trace' && e.trace.kind === 'decision') {
            const t = e.trace;
            const p = t.options.find((x) => x.strategy === t.chosen)?.probability ?? 0;
            last = `last decision ${(e.tick / TICK_HZ).toFixed(1)}s: ${t.context} → ${t.chosen} (p ${p.toFixed(2)}, acting as ${t.actingFrame}) ${t.detail}`;
          }
        }
        if (last) lines.push(last);
      }
    }
    lines.push('', 'time     who    reeds', transcript(sim.log, 0, sim.tick, 10) || '  (nothing played yet)');
    return lines.join('\n');
  }

  /** Draw on top of the instrument. Call after the renderer has drawn. */
  draw(layout: Layout, dpr: number): void {
    if (!this.on) return;
    const ctx = this.canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    for (let reed = 0; reed < layout.reedCount; reed++) {
      const a = reedAngle(layout, reed);
      const r = reedOuterRadius(layout, reed) + 24;
      ctx.fillText(String(reed), layout.cx + Math.cos(a) * r, layout.cy + Math.sin(a) * r);
    }
    this.drawScore(ctx, layout);
    ctx.restore();
  }

  private drawScore(ctx: CanvasRenderingContext2D, layout: Layout): void {
    const sim = this.controller.sim;
    const usable = layout.width - this.dockWidth();
    const height = layout.reedCount * SCORE_ROW;
    const x0 = 104;
    const x1 = usable - 20;
    const y1 = layout.height - 26;
    const y0 = y1 - height;
    if (x1 - x0 < 120) return;
    const now = sim.tick;
    const span = SCORE_SECONDS * TICK_HZ;
    const xOf = (tick: number): number => x1 - ((now - tick) / span) * (x1 - x0);
    const yOf = (reed: number): number => y1 - (reed + 1) * SCORE_ROW;

    ctx.fillStyle = 'rgba(5,7,10,0.82)';
    ctx.fillRect(x0 - 34, y0 - 16, x1 - x0 + 44, height + 34);
    ctx.strokeStyle = FAINT;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, height);
    ctx.fillStyle = FAINT;
    ctx.textAlign = 'center';
    for (let s = 0; s <= SCORE_SECONDS; s += 5) {
      const x = Math.round(x1 - (s / SCORE_SECONDS) * (x1 - x0)) + 0.5;
      ctx.fillRect(x, y0, 1, height);
      ctx.fillText(s === 0 ? 'now' : `−${s}s`, x, y1 + 9);
    }
    ctx.textAlign = 'right';
    ctx.fillText('20', x0 - 6, yOf(20) + 2);
    ctx.fillText('reed 0', x0 - 6, yOf(0) + 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = AMBER;
    ctx.fillText('■ you', x0, y0 - 8);
    ctx.fillStyle = TEAL;
    ctx.fillText('■ other', x0 + 48, y0 - 8);

    // Notes: onset → release (or now, if still held).
    const open = new Map<string, { tick: number; reed: number; human: boolean }>();
    const bar = (tick: number, until: number, reed: number, human: boolean): void => {
      if (until < now - span) return;
      const xa = Math.max(x0, xOf(tick));
      const xb = Math.max(xa + 3, Math.min(x1, xOf(until)));
      ctx.fillStyle = human ? AMBER : TEAL;
      ctx.fillRect(xa, yOf(reed), xb - xa, SCORE_ROW - 1);
    };
    for (let k = sim.log.length - 1, seen = 0; k >= 0 && seen < 4000; k--, seen++) {
      const e = sim.log[k];
      if (!e || e.tick < now - span - 600) break;
      if (e.type !== 'impulse') continue;
      const key = `${e.source}:${e.ref}`;
      if (e.kind === 'release') open.set(key, { tick: e.tick, reed: e.reed, human: e.source === 'human' });
      else {
        const released = open.get(key);
        bar(e.tick, released ? released.tick : e.tick + 4, e.reed, e.source === 'human');
        open.delete(key);
      }
    }
  }
}
