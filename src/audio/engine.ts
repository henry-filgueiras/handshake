/**
 * Sound. Two voices share one tuning and one room:
 *
 *  - the human's: a struck/bowed glass reed — fast attack, inharmonic shimmer
 *    that dies quickly, a pure tone that sustains while the reed is held;
 *  - the counterpart's: a breath-like tone — slow attack, two slightly detuned
 *    partials that beat, a puff of pitched noise.
 *
 * Same pitches, different bodies: an imitation is audibly the same notes and
 * audibly someone else. Everything passes through one generated reverb and a
 * limiter; a very quiet drone follows the substrate's accumulated warmth.
 *
 * The engine owns its AudioContext and every node it creates. It knows nothing
 * about the simulation; callers hand it reeds, energies and audio-clock times.
 */
import { ROOT_HZ, reedFrequency } from './scale';

const MAX_VOICES = 28;
/** Time constant of a bus level change: about 50 ms to settle — quick, and too slow to click. */
const BUS_RAMP_SECONDS = 0.016;
const MASTER_GAIN = 0.85;
const HUMAN_PEAK = 0.21;
const ORGANISM_PEAK = 0.2;
const REVERB_SECONDS = 3.4;

export interface VoiceHandle {
  /** Let the note go at audio time `when` (default: now). */
  release(when?: number): void;
}

/**
 * A group of voices with one level and one stereo position, between the
 * voices and the room. Used when several performances play at once and are
 * switched between (the Ghost comparison): changing a bus is a short ramp, so
 * switching never cuts a note off or lets one jump in.
 */
export interface Bus {
  /** Ramp to `level` (0…1). */
  setLevel(level: number): void;
  /** −1 (left) … 1 (right), applied on top of each voice's own position. */
  setPan(pan: number): void;
  readonly level: number;
  readonly pan: number;
  /** Fade out and detach. Voices still sounding on it are silenced. */
  dispose(): void;
}

interface BusNodes extends Bus {
  dry: GainNode;
  send: GainNode;
}

interface ActiveVoice {
  /** Already being faded out to make room; not to be chosen again. */
  stolen: boolean;
  kill: () => void;
}

/**
 * Noise for audio texture (the breath in a note, the reverb's tail). Seeded,
 * so the room is the same room on every load and an offline render measures
 * the same signal twice. Nothing to do with the simulation's randomness.
 */
function textureNoise(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

export class AudioEngine {
  readonly ctx: BaseAudioContext;
  private readonly dry: GainNode;
  private readonly send: GainNode;
  private readonly droneGain: GainNode;
  private readonly droneFilter: BiquadFilterNode;
  private readonly noise: AudioBuffer;
  private voices: ActiveVoice[] = [];
  private disposed = false;
  private readonly master: GainNode;
  private analyser: AnalyserNode | null = null;
  private meterData: Float32Array<ArrayBuffer> | null = null;
  /**
   * Polyphony cap for real-time playing. Raised by the Ghost comparison,
   * which keeps several complete performances sounding (most of them at zero
   * level) so that switching between them is seamless.
   */
  voiceLimit = MAX_VOICES;

  /**
   * @param context Supply an OfflineAudioContext to render to a buffer (used
   *   by the level checks); by default a live AudioContext is created.
   */
  constructor(
    private readonly reedCount: number,
    context?: BaseAudioContext,
  ) {
    if (context) this.ctx = context;
    else {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    }
    const ctx = this.ctx;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.knee.value = 10;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.22;
    const master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    limiter.connect(master).connect(ctx.destination);
    this.master = master;

    this.dry = ctx.createGain();
    this.dry.connect(limiter);
    this.send = ctx.createGain();
    const reverb = ctx.createConvolver();
    reverb.buffer = this.makeImpulseResponse();
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.send.connect(reverb).connect(wet).connect(limiter);

    this.noise = this.makeNoise();

    // Drone: root an octave down, a fifth, and the octave; level follows warmth.
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 200;
    this.droneFilter.Q.value = 0.6;
    for (const [ratio, level, detune] of [
      [0.5, 0.5, 0],
      [0.5, 0.35, 5],
      [0.75, 0.22, -3],
      [1, 0.16, 2],
      [1.75, 0.05, 0],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = ROOT_HZ * ratio;
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g).connect(this.droneFilter);
      osc.start();
    }
    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.dry);
    this.droneGain.connect(this.send);
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  /**
   * The level of what is being sent to the output right now, as RMS in
   * roughly [0, 1] (0.25 is loud for this instrument). A tap on the master
   * bus: it listens and changes nothing. Created on first use, and only for a
   * live context, so offline renders are exactly what they were. Null where
   * there is nothing to measure.
   */
  level(): number | null {
    if (!(this.ctx instanceof AudioContext) || this.ctx.state !== 'running') return null;
    if (!this.analyser) {
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0;
      this.master.connect(this.analyser);
      this.meterData = new Float32Array(this.analyser.fftSize);
    }
    const data = this.meterData as Float32Array<ArrayBuffer>;
    this.analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += (data[i] as number) * (data[i] as number);
    return Math.sqrt(sum / data.length);
  }

  /** What the context reports about its own delay (present/clock.ts decides how much to believe). */
  get latency(): { baseLatency?: number; outputLatency?: number } {
    const c = this.ctx as AudioContext;
    return { baseLatency: c.baseLatency, outputLatency: c.outputLatency };
  }

  /**
   * Where the output device says it is: the audio-clock time of the sample
   * being played, by the performance clock. Null where the browser does not
   * provide it. Diagnostic only (the figure is noisy on some systems).
   */
  outputLag(): number | null {
    const c = this.ctx as AudioContext;
    if (typeof c.getOutputTimestamp !== 'function') return null;
    const ts = c.getOutputTimestamp();
    if (!ts.contextTime || !ts.performanceTime) return null;
    const audible = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    const lag = c.currentTime - audible;
    return Number.isFinite(lag) ? lag : null;
  }

  get voiceCount(): number {
    return this.voices.length;
  }

  async resume(): Promise<void> {
    if (this.ctx instanceof AudioContext && this.ctx.state !== 'running') await this.ctx.resume();
  }

  async suspend(): Promise<void> {
    if (this.ctx instanceof AudioContext && this.ctx.state === 'running') await this.ctx.suspend();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const v of this.voices) v.kill();
    this.voices = [];
    if (this.ctx instanceof AudioContext) void this.ctx.close();
  }

  /** Total substrate warmth (0…~6) → drone level and brightness. */
  setWarmth(total: number): void {
    const x = Math.min(1, total / 5);
    const t = this.ctx.currentTime;
    this.droneGain.gain.setTargetAtTime(0.008 + 0.05 * x, t, 1.5);
    this.droneFilter.frequency.setTargetAtTime(180 + 700 * x * x, t, 1.5);
  }

  /** Silence everything quickly (pause, seek, restart). */
  hush(): void {
    for (const v of this.voices) v.kill();
    this.voices = [];
  }

  /** A new bus at full level, centred. */
  createBus(): Bus {
    const ctx = this.ctx;
    const dry = ctx.createGain();
    const send = ctx.createGain();
    const dryPan = ctx.createStereoPanner();
    const sendPan = ctx.createStereoPanner();
    dry.connect(dryPan).connect(this.dry);
    send.connect(sendPan).connect(this.send);
    let level = 1;
    let pan = 0;
    const bus: BusNodes = {
      dry,
      send,
      get level() {
        return level;
      },
      get pan() {
        return pan;
      },
      setLevel: (next) => {
        level = Math.min(1, Math.max(0, next));
        const t = ctx.currentTime;
        for (const g of [dry.gain, send.gain]) {
          g.cancelScheduledValues(t);
          g.setTargetAtTime(level, t, BUS_RAMP_SECONDS);
        }
      },
      setPan: (next) => {
        pan = Math.min(1, Math.max(-1, next));
        const t = ctx.currentTime;
        for (const p of [dryPan.pan, sendPan.pan]) {
          p.cancelScheduledValues(t);
          p.setTargetAtTime(pan, t, BUS_RAMP_SECONDS);
        }
      },
      dispose: () => {
        bus.setLevel(0);
        window.setTimeout(() => {
          dryPan.disconnect();
          sendPan.disconnect();
        }, 400);
      },
    };
    return bus;
  }

  private pan(reed: number, width: number): number {
    return ((reed / (this.reedCount - 1)) * 2 - 1) * width;
  }

  /**
   * The human's reed. Sounds at `when`; sustains until the returned handle is released.
   */
  humanNote(reed: number, energy: number, when = this.ctx.currentTime, bus?: Bus): VoiceHandle {
    const ctx = this.ctx;
    const t = Math.max(when, ctx.currentTime);
    const f = reedFrequency(reed);
    const high = reed / (this.reedCount - 1);
    const peak = HUMAN_PEAK * (0.3 + 0.7 * energy) * (1 - 0.35 * high);
    const bright = (0.25 + 0.75 * energy) * (1 - 0.5 * high);
    const releaseTau = 0.35 + 0.75 * (1 - high);

    const out = ctx.createGain();
    out.gain.value = 0;
    const panner = ctx.createStereoPanner();
    panner.pan.value = this.pan(reed, 0.75);
    out.connect(panner);
    panner.connect(bus ? (bus as BusNodes).dry : this.dry);
    const sendGain = ctx.createGain();
    sendGain.gain.value = 0.32;
    panner.connect(sendGain).connect(bus ? (bus as BusNodes).send : this.send);

    // Body: the fundamental, with a slow vibrato that blooms only if the reed is held.
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.value = f;
    const vibrato = ctx.createOscillator();
    vibrato.frequency.value = 4.6;
    const vibratoDepth = ctx.createGain();
    vibratoDepth.gain.value = 0;
    vibratoDepth.gain.setTargetAtTime(f * 0.0035, t + 0.35, 0.6);
    vibrato.connect(vibratoDepth).connect(body.frequency);
    body.connect(out);

    // Shimmer: inharmonic upper partials of a struck bar, gone within a quarter second.
    const shimmer = ctx.createGain();
    shimmer.gain.setValueAtTime(bright * 0.5, t);
    shimmer.gain.setTargetAtTime(0, t, 0.11 + 0.1 * (1 - high));
    shimmer.connect(out);
    const partials: OscillatorNode[] = [];
    for (const [ratio, level] of [
      [2.0, 0.5],
      [2.76, 0.42],
      [5.4, 0.16],
    ] as const) {
      if (f * ratio > 7000) continue;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * ratio;
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g).connect(shimmer);
      partials.push(osc);
    }

    // Contact: a few milliseconds of band-limited noise.
    const click = ctx.createBufferSource();
    click.buffer = this.noise;
    const clickFilter = ctx.createBiquadFilter();
    clickFilter.type = 'bandpass';
    clickFilter.frequency.value = Math.min(5200, f * 3.2);
    clickFilter.Q.value = 1.2;
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.5 * energy, t);
    clickGain.gain.setTargetAtTime(0, t, 0.012);
    click.connect(clickFilter).connect(clickGain).connect(out);

    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(peak, t + 0.004);
    out.gain.setTargetAtTime(peak * 0.5, t + 0.004, 0.3);

    const sources: AudioScheduledSourceNode[] = [body, vibrato, click, ...partials];
    for (const s of sources) s.start(t);
    click.stop(t + 0.08);
    for (const p of partials) p.stop(t + 1.2);

    return this.track(out, panner, [body, vibrato], releaseTau, t);
  }

  /**
   * The counterpart's voice. Scheduled ahead of time at `when`; sustains `holdSeconds`.
   */
  organismNote(reed: number, energy: number, when: number, holdSeconds: number, bus?: Bus): void {
    const ctx = this.ctx;
    const t = Math.max(when, ctx.currentTime);
    const f = reedFrequency(reed);
    const high = reed / (this.reedCount - 1);
    const peak = ORGANISM_PEAK * (0.3 + 0.7 * energy) * (1 - 0.3 * high);
    const attack = 0.028 + 0.03 * (1 - high);

    const out = ctx.createGain();
    out.gain.value = 0;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = Math.min(5200, f * (2.5 + 3 * energy));
    tone.Q.value = 0.5;
    const panner = ctx.createStereoPanner();
    panner.pan.value = this.pan(reed, 0.4);
    out.connect(tone).connect(panner);
    panner.connect(bus ? (bus as BusNodes).dry : this.dry);
    const sendGain = ctx.createGain();
    sendGain.gain.value = 0.55;
    panner.connect(sendGain).connect(bus ? (bus as BusNodes).send : this.send);

    const sources: AudioScheduledSourceNode[] = [];
    for (const [ratio, cents, level, type] of [
      [1, -4, 0.55, 'sine'],
      [1, 5, 0.45, 'sine'],
      [2, 2, 0.16, 'triangle'],
      [3, 0, 0.05, 'sine'],
    ] as const) {
      if (f * ratio > 6000) continue;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = f * ratio;
      osc.detune.value = cents;
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g).connect(out);
      sources.push(osc);
    }
    // Breath: noise blown through a resonance at the note's pitch.
    const breath = ctx.createBufferSource();
    breath.buffer = this.noise;
    breath.loop = true;
    const breathFilter = ctx.createBiquadFilter();
    breathFilter.type = 'bandpass';
    breathFilter.frequency.value = f * 2;
    breathFilter.Q.value = 9;
    const breathGain = ctx.createGain();
    breathGain.gain.setValueAtTime(0, t);
    breathGain.gain.linearRampToValueAtTime(1.6 * (0.4 + energy), t + attack * 0.7);
    breathGain.gain.setTargetAtTime(0.12, t + attack, 0.18);
    breath.connect(breathFilter).connect(breathGain).connect(out);
    sources.push(breath);

    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(peak, t + attack);
    out.gain.setTargetAtTime(peak * 0.6, t + attack, 0.5);
    for (const s of sources) s.start(t);
    const handle = this.track(out, panner, sources, 0.45 + 0.7 * (1 - high), t);
    handle.release(t + Math.max(0.14, holdSeconds));
  }

  /** Common release / cleanup / polyphony bookkeeping for a voice. */
  private track(
    out: GainNode,
    tail: AudioNode,
    sources: AudioScheduledSourceNode[],
    releaseTau: number,
    startedAt: number,
  ): VoiceHandle {
    const ctx = this.ctx;
    let released = false;
    const voice: ActiveVoice = { stolen: false, kill: () => undefined };
    const finish = (at: number, tau: number): void => {
      out.gain.cancelScheduledValues(at);
      out.gain.setTargetAtTime(0, at, tau);
      const end = at + tau * 7;
      for (const s of sources) {
        try {
          s.stop(end);
        } catch {
          /* already stopped */
        }
      }
      window.setTimeout(
        () => {
          tail.disconnect();
          this.voices = this.voices.filter((v) => v !== voice);
        },
        Math.max(0, (end - ctx.currentTime) * 1000 + 50),
      );
    };
    voice.kill = () => {
      if (!released) {
        released = true;
        finish(ctx.currentTime, 0.02);
      } else {
        out.gain.cancelScheduledValues(ctx.currentTime);
        out.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      }
    };
    this.voices.push(voice);
    // Polyphony cap: fade out the oldest voice not already on its way out. Only
    // in real time — an offline render has no such limit, and its clock has
    // not started when notes are scheduled, so stealing there would silence
    // early notes outright.
    if (this.voices.length > this.voiceLimit && ctx instanceof AudioContext) {
      const oldest = this.voices.find((v) => !v.stolen);
      if (oldest) {
        oldest.stolen = true;
        oldest.kill();
      }
    }
    return {
      release: (when = ctx.currentTime) => {
        if (released) return;
        released = true;
        // Never cut the attack short: even the briefest tap gets a moment to speak.
        finish(Math.max(when, startedAt + 0.05, ctx.currentTime), releaseTau);
      },
    };
  }

  private makeNoise(): AudioBuffer {
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const noise = textureNoise(0x5eed);
    for (let i = 0; i < data.length; i++) data[i] = noise();
    return buffer;
  }

  /** A dark, long, slightly uneven room: decaying noise whose high end dies first. */
  private makeImpulseResponse(): AudioBuffer {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * REVERB_SECONDS);
    const buffer = this.ctx.createBuffer(2, length, rate);
    const noise = textureNoise(0xa1b2); // one stream across both channels, so left and right differ
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        const envelope = Math.pow(1 - t / REVERB_SECONDS, 2.2) * Math.exp(-t * 1.1);
        const cutoff = 0.5 * Math.exp(-t * 1.6) + 0.04;
        lp += cutoff * (noise() - lp);
        const onset = Math.min(1, t / 0.012);
        data[i] = lp * envelope * onset * 2.4;
      }
    }
    return buffer;
  }
}
