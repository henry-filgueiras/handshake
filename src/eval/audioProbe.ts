/**
 * "Seeing" the sound. Re-renders a stretch of the session's audible events
 * through the real AudioEngine in an OfflineAudioContext, then measures the
 * result and draws a spectrogram. For evaluators that cannot listen.
 *
 * These numbers describe level, register and density. They do not say whether
 * it sounds good.
 */
import { AudioEngine } from '../audio/engine';
import type { SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';

const SAMPLE_RATE = 44100;
const FFT_SIZE = 2048;
const HOP = 1024;
const TAIL_SECONDS = 2.5;

export interface AudioReport {
  seconds: number;
  notes: { you: number; other: number };
  peak: number;
  peakDbfs: number;
  rmsDbfs: number;
  crestDb: number;
  clippedSamples: number;
  /** RMS level in dBFS per half second. */
  envelopeDbfs: number[];
  /** Energy-weighted mean frequency: a rough "brightness". */
  spectralCentroidHz: number;
  /** Share of energy in each band. `above4kHz` high → risk of harshness; `below120Hz` high → mud. */
  bands: { below120Hz: number; from120to500Hz: number; from500to2kHz: number; from2kTo4kHz: number; above4kHz: number };
  /** Fraction of half-second frames quieter than −60 dBFS. */
  silenceFraction: number;
  /** PNG data URL: time → right, frequency (60 Hz–12 kHz, log) ↑, brightness = level. */
  spectrogram: string;
}

/** In-place radix-2 FFT. */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = (re[b] as number) * cr - (im[b] as number) * ci;
        const xi = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const db = (x: number): number => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const round = (x: number, p = 1): number => (Number.isFinite(x) ? Math.round(x * 10 ** p) / 10 ** p : -120);

export async function renderAudio(
  log: readonly SimEvent[],
  fromTick: Tick,
  toTick: Tick,
  reedCount: number,
  warmth: number,
): Promise<AudioReport> {
  const seconds = Math.max(0.5, (toTick - fromTick) / TICK_HZ) + TAIL_SECONDS;
  const ctx = new OfflineAudioContext(2, Math.ceil(SAMPLE_RATE * seconds), SAMPLE_RATE);
  const engine = new AudioEngine(reedCount, ctx);
  engine.setWarmth(warmth);
  const at = (tick: Tick): number => 0.05 + (tick - fromTick) / TICK_HZ;
  const notes = { you: 0, other: 0 };
  const held = new Map<number, { release: (when?: number) => void }>();
  for (const e of log) {
    if (e.tick < fromTick || e.tick >= toTick) continue;
    if (e.type === 'impulse' && e.source === 'human') {
      if (e.kind === 'onset') {
        held.set(e.ref, engine.humanNote(e.reed, e.energy, at(e.tick)));
        notes.you++;
      } else {
        held.get(e.ref)?.release(at(e.tick));
        held.delete(e.ref);
      }
    } else if (e.type === 'impulse' && e.source === 'organism' && e.kind === 'onset') {
      const command = log.find((c) => c.type === 'command' && c.id === e.ref);
      const hold = command && command.type === 'command' ? command.holdTicks / TICK_HZ : 0;
      engine.organismNote(e.reed, e.energy, at(e.tick), hold);
      notes.other++;
    }
  }
  for (const h of held.values()) h.release(at(toTick));
  const buffer = await ctx.startRendering();
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const n = left.length;

  let peak = 0;
  let sum = 0;
  let clipped = 0;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = left[i] as number;
    const r = right[i] as number;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
    sum += (l * l + r * r) / 2;
    mono[i] = (l + r) / 2;
  }
  const rms = Math.sqrt(sum / n);

  const half = Math.floor(SAMPLE_RATE / 2);
  const envelope: number[] = [];
  for (let i = 0; i + half <= n; i += half) {
    let s = 0;
    for (let k = i; k < i + half; k++) s += (mono[k] as number) ** 2;
    envelope.push(round(db(Math.sqrt(s / half))));
  }

  // Spectrogram + band energies.
  const frames = Math.max(1, Math.floor((n - FFT_SIZE) / HOP));
  const height = 160;
  const width = Math.min(900, frames);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  const image = g.createImageData(width, height);
  const window = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const binHz = SAMPLE_RATE / FFT_SIZE;
  const fLo = 60;
  const fHi = 12000;
  const columns = new Float32Array(width * height).fill(-120);
  const bandEdges = [120, 500, 2000, 4000];
  const band = [0, 0, 0, 0, 0];
  const bandOf = (hz: number): number => {
    const k = bandEdges.findIndex((edge) => hz < edge);
    return k === -1 ? bandEdges.length : k;
  };
  // Each image row samples the spectrum at its own frequency (interpolating
  // between bins), so the log axis has no gaps at the low end.
  const rowBin = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    rowBin[y] = (fLo * Math.pow(fHi / fLo, (height - 1 - y) / (height - 1))) / binHz;
  }
  const power = new Float32Array(FFT_SIZE / 2 + 1);
  let weighted = 0;
  let total = 0;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = (mono[f * HOP + i] as number) * (window[i] as number);
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < FFT_SIZE / 2; k++) {
      const p = (re[k] as number) ** 2 + (im[k] as number) ** 2;
      power[k] = p;
      const hz = k * binHz;
      total += p;
      weighted += p * hz;
      band[bandOf(hz)]! += p;
    }
    const x = Math.min(width - 1, Math.floor((f * width) / frames));
    for (let y = 0; y < height; y++) {
      const b = rowBin[y] as number;
      const lo = Math.floor(b);
      const p = (power[lo] as number) * (1 - (b - lo)) + (power[lo + 1] as number) * (b - lo);
      const level = 10 * Math.log10(p / (FFT_SIZE * FFT_SIZE) + 1e-12);
      const idx = y * width + x;
      if (level > (columns[idx] as number)) columns[idx] = level;
    }
  }
  for (let i = 0; i < width * height; i++) {
    const v = Math.max(0, Math.min(1, ((columns[i] as number) + 95) / 70));
    image.data[i * 4] = Math.round(255 * Math.min(1, v * 1.6));
    image.data[i * 4 + 1] = Math.round(255 * v * v);
    image.data[i * 4 + 2] = Math.round(120 * Math.sqrt(v) + 20);
    image.data[i * 4 + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  const share = (x: number): number => round(total > 0 ? x / total : 0, 3);

  return {
    seconds: round(seconds, 2),
    notes,
    peak: round(peak, 3),
    peakDbfs: round(db(peak)),
    rmsDbfs: round(db(rms)),
    crestDb: round(db(peak) - db(rms)),
    clippedSamples: clipped,
    envelopeDbfs: envelope,
    spectralCentroidHz: Math.round(total > 0 ? weighted / total : 0),
    bands: {
      below120Hz: share(band[0] as number),
      from120to500Hz: share(band[1] as number),
      from500to2kHz: share(band[2] as number),
      from2kTo4kHz: share(band[3] as number),
      above4kHz: share(band[4] as number),
    },
    silenceFraction: round(envelope.filter((e) => e < -60).length / Math.max(1, envelope.length), 2),
    spectrogram: canvas.toDataURL('image/png'),
  };
}
