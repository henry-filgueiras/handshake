/**
 * Afterimage: the WebGL2 treatment.
 *
 * Per frame:
 *   1. field     the chamber and the wave field of everything sounding   (reduced resolution)
 *   2. geometry  the display list — reeds, marks, the future — additively (full resolution)
 *   3. trail     feedback: last frame's geometry, drifted outward and dimmed, or this frame's if brighter
 *   4. bloom     a small blur pyramid of geometry + trail
 *   5. composite field + geometry + trail + bloom → tone curve, vignette, grain → the canvas
 *
 * Only the trail is accumulated state. It is cleared whenever the scene's
 * generation changes (a seek, a new session, a change of policy) and whenever
 * presentation time jumps, so it can never show light from another history;
 * it refills within a second. Everything else is a function of the scene at
 * one tick.
 *
 * The renderer holds no simulation reference and uses no simulation
 * randomness (the grain is a hash of the pixel).
 */
import { TICK_HZ } from '../../core/time';
import { computeLayout, type Layout } from '../geometry';
import type { FrameInput, QualityName, Treatment, TreatmentStats } from '../treatment';
import { DisplayList, SEGMENT_FLOATS, SPRITE_FLOATS } from './display';
import { COMPOSITE_FS, DOWN_FS, FIELD_FS, FULLSCREEN_VS, MAX_SOURCES, SEGMENT_FS, SEGMENT_VS, SPRITE_FS, SPRITE_VS, TRAIL_FS, UP_FS } from './shaders';

interface Tier {
  /** Cap on device pixels per CSS pixel. */
  dprCap: number;
  /** Field resolution as a fraction of the canvas. */
  fieldScale: number;
  bloomLevels: number;
  trail: boolean;
}
export const TIERS: Record<QualityName, Tier> = {
  high: { dprCap: 2, fieldScale: 0.5, bloomLevels: 5, trail: true },
  medium: { dprCap: 1.5, fieldScale: 0.5, bloomLevels: 4, trail: true },
  low: { dprCap: 1, fieldScale: 0.34, bloomLevels: 3, trail: false },
};

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

interface Program {
  program: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

/** Trail half-life in seconds, and how far it drifts outward per second (fraction of distance from the centre). */
const TRAIL_HALF_LIFE = 0.42;
const TRAIL_DRIFT_PER_SECOND = 0.055;

export class AfterimageRenderer implements Treatment {
  readonly name = 'afterimage' as const;
  layout: Layout;
  quality: QualityName;
  private gl: WebGL2RenderingContext;
  private dpr = 1;
  private hdr = false;
  private backend = 'WebGL2';
  /** True when the browser says WebGL is drawn by a software rasteriser (no GPU, or acceleration switched off). */
  software = false;
  private readonly list = new DisplayList();
  private programs!: { segment: Program; sprite: Program; field: Program; trail: Program; down: Program; up: Program; composite: Program };
  private segmentVao!: WebGLVertexArrayObject;
  private spriteVao!: WebGLVertexArrayObject;
  private emptyVao!: WebGLVertexArrayObject;
  private segmentBuffer!: WebGLBuffer;
  private spriteBuffer!: WebGLBuffer;
  private field: Target | null = null;
  private geom: Target | null = null;
  private trails: [Target, Target] | null = null;
  private bloom: Target[] = [];
  private trailFlip = 0;
  private trailValid = false;
  private lastGeneration = -1;
  private lastTick = 0;
  private dock = 0;
  private lost = false;
  private losses = 0;
  private cpuMs = 0;
  private frames = 0;
  private readonly onLost = (event: Event): void => {
    event.preventDefault();
    this.lost = true;
    this.losses++;
  };
  private readonly onRestored = (): void => {
    this.lost = false;
    this.init();
    this.allocate();
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reedCount: number,
    quality: QualityName,
  ) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.quality = quality;
    this.layout = computeLayout(1, 1, reedCount);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.init();
    this.resize(0);
  }

  get pixelRatio(): number {
    return this.dpr;
  }

  // ------------------------------------------------------------- set-up ---

  private init(): void {
    const gl = this.gl;
    // Floating-point colour gives headroom above white; without it additive light clips, which still looks acceptable.
    this.hdr = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    this.backend = `WebGL2 · ${name}`;
    this.software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(name));
    this.programs = {
      segment: this.program(SEGMENT_VS, SEGMENT_FS, ['uRes']),
      sprite: this.program(SPRITE_VS, SPRITE_FS, ['uRes']),
      field: this.program(FULLSCREEN_VS, FIELD_FS, ['uRes', 'uCentre', 'uInner', 'uTime', 'uSpeed', 'uWake', 'uAir', 'uBreath', 'uCount', 'uSource', 'uWho']),
      trail: this.program(FULLSCREEN_VS, TRAIL_FS, ['uPrev', 'uNow', 'uCentreUv', 'uKeep', 'uZoom']),
      down: this.program(FULLSCREEN_VS, DOWN_FS, ['uTex', 'uAdd', 'uAddGain', 'uTexel']),
      up: this.program(FULLSCREEN_VS, UP_FS, ['uTex', 'uTexel', 'uGain']),
      composite: this.program(FULLSCREEN_VS, COMPOSITE_FS, ['uField', 'uGeom', 'uTrail', 'uBloom', 'uRes', 'uCentre', 'uTrailGain', 'uBloomGain', 'uGrain', 'uSeed']),
    };
    this.emptyVao = gl.createVertexArray() as WebGLVertexArrayObject;

    this.segmentBuffer = gl.createBuffer() as WebGLBuffer;
    this.segmentVao = gl.createVertexArray() as WebGLVertexArrayObject;
    gl.bindVertexArray(this.segmentVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segmentBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.list.segments.byteLength, gl.DYNAMIC_DRAW);
    this.attribute(0, 4, SEGMENT_FLOATS, 0);
    this.attribute(1, 3, SEGMENT_FLOATS, 4);
    this.attribute(2, 4, SEGMENT_FLOATS, 7);

    this.spriteBuffer = gl.createBuffer() as WebGLBuffer;
    this.spriteVao = gl.createVertexArray() as WebGLVertexArrayObject;
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.list.sprites.byteLength, gl.DYNAMIC_DRAW);
    this.attribute(0, 4, SPRITE_FLOATS, 0);
    this.attribute(1, 4, SPRITE_FLOATS, 4);
    this.attribute(2, 1, SPRITE_FLOATS, 8);
    gl.bindVertexArray(null);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.field = this.geom = this.trails = null;
    this.bloom = [];
    this.trailValid = false;
  }

  private attribute(location: number, size: number, stride: number, offset: number): void {
    const gl = this.gl;
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
    gl.vertexAttribDivisor(location, 1);
  }

  private program(vs: string, fs: string, uniforms: string[]): Program {
    const gl = this.gl;
    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type) as WebGLShader;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`shader: ${gl.getShaderInfoLog(shader) ?? 'failed to compile'}`);
      return shader;
    };
    const program = gl.createProgram() as WebGLProgram;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`program: ${gl.getProgramInfoLog(program) ?? 'failed to link'}`);
    const u: Program['u'] = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(program, name);
    return { program, u };
  }

  private target(w: number, h: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture() as WebGLTexture;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer() as WebGLFramebuffer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      if (this.hdr) {
        // Claimed but not renderable here: fall back to 8-bit once and rebuild.
        this.hdr = false;
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return this.target(w, h);
      }
      throw new Error('framebuffer incomplete');
    }
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { fbo, tex, w, h };
  }

  private free(t: Target | null): void {
    if (!t) return;
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  private allocate(): void {
    const tier = TIERS[this.quality];
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.free(this.field);
    this.free(this.geom);
    if (this.trails) this.trails.forEach((t) => this.free(t));
    this.bloom.forEach((t) => this.free(t));
    const hw = Math.max(2, Math.round(w / 2));
    const hh = Math.max(2, Math.round(h / 2));
    this.field = this.target(Math.max(2, Math.round(w * tier.fieldScale)), Math.max(2, Math.round(h * tier.fieldScale)));
    this.geom = this.target(w, h);
    this.trails = tier.trail ? [this.target(hw, hh), this.target(hw, hh)] : null;
    this.bloom = [];
    let bw = hw;
    let bh = hh;
    for (let i = 0; i < tier.bloomLevels; i++) {
      this.bloom.push(this.target(bw, bh));
      bw = Math.max(2, Math.round(bw / 2));
      bh = Math.max(2, Math.round(bh / 2));
    }
    this.trailValid = false;
  }

  setQuality(quality: QualityName): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.resize(this.dock);
  }

  resize(dockRight: number): void {
    this.dock = dockRight;
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.dpr = Math.min(TIERS[this.quality].dprCap, window.devicePixelRatio || 1);
    const w = Math.max(2, Math.round(width * this.dpr));
    const h = Math.max(2, Math.round(height * this.dpr));
    this.layout = computeLayout(width, height, this.reedCount, dockRight);
    if (this.canvas.width !== w || this.canvas.height !== h || !this.geom || this.geom.w !== w) {
      this.canvas.width = w;
      this.canvas.height = h;
      if (!this.lost) this.allocate();
    }
  }

  // --------------------------------------------------------------- draw ---

  private fullscreen(p: Program, target: Target | null): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
    gl.useProgram(p.program);
    gl.bindVertexArray(this.emptyVao);
  }

  private bind(unit: number, tex: WebGLTexture, location: WebGLUniformLocation | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(location, unit);
  }

  draw(frame: FrameInput): void {
    if (this.lost || !this.geom || !this.field) return;
    const started = performance.now();
    const gl = this.gl;
    const L = this.layout;
    const list = this.list;
    list.build(frame, L);

    const seconds = frame.tick / TICK_HZ;
    const dt = Math.abs(frame.tick - this.lastTick) / TICK_HZ;
    this.lastTick = frame.tick;
    const generation = frame.scene.generation;
    // Accumulated light belongs to one history: drop it when the history is replaced or time jumps.
    if (generation !== this.lastGeneration || dt > 0.5) this.trailValid = false;
    this.lastGeneration = generation;
    const air = frame.level ?? list.modelledLevel;

    // 1. Field.
    gl.disable(gl.BLEND);
    const f = this.programs.field;
    this.fullscreen(f, this.field);
    gl.uniform2f(f.u.uRes as WebGLUniformLocation, L.width, L.height);
    gl.uniform3f(f.u.uCentre as WebGLUniformLocation, L.cx, L.cy, L.radius);
    gl.uniform1f(f.u.uInner as WebGLUniformLocation, L.innerRadius);
    gl.uniform1f(f.u.uTime as WebGLUniformLocation, frame.reducedMotion ? 0 : seconds);
    gl.uniform1f(f.u.uSpeed as WebGLUniformLocation, L.radius * 0.2);
    gl.uniform1f(f.u.uWake as WebGLUniformLocation, frame.wake);
    gl.uniform1f(f.u.uAir as WebGLUniformLocation, air);
    gl.uniform1f(f.u.uBreath as WebGLUniformLocation, 0.5 + 0.5 * Math.sin(frame.wallSeconds * 0.55));
    gl.uniform1i(f.u.uCount as WebGLUniformLocation, Math.min(MAX_SOURCES, list.sourceCount));
    gl.uniform4fv(f.u.uSource as WebGLUniformLocation, list.sources);
    gl.uniform1fv(f.u.uWho as WebGLUniformLocation, list.sourceWho);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Geometry, additive.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.geom.fbo);
    gl.viewport(0, 0, this.geom.w, this.geom.h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (list.segmentCount > 0) {
      gl.useProgram(this.programs.segment.program);
      gl.uniform2f(this.programs.segment.u.uRes as WebGLUniformLocation, L.width, L.height);
      gl.bindVertexArray(this.segmentVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.segmentBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, list.segments, 0, list.segmentCount * SEGMENT_FLOATS);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.segmentCount);
    }
    if (list.spriteCount > 0) {
      gl.useProgram(this.programs.sprite.program);
      gl.uniform2f(this.programs.sprite.u.uRes as WebGLUniformLocation, L.width, L.height);
      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, list.sprites, 0, list.spriteCount * SPRITE_FLOATS);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.spriteCount);
    }
    gl.disable(gl.BLEND);

    // 3. Trail.
    let trail: Target | null = null;
    if (this.trails) {
      const prev = this.trails[this.trailFlip] as Target;
      const next = this.trails[1 - this.trailFlip] as Target;
      const p = this.programs.trail;
      this.fullscreen(p, next);
      this.bind(0, prev.tex, p.u.uPrev as WebGLUniformLocation);
      this.bind(1, this.geom.tex, p.u.uNow as WebGLUniformLocation);
      gl.uniform2f(p.u.uCentreUv as WebGLUniformLocation, L.cx / L.width, 1 - L.cy / L.height);
      gl.uniform1f(p.u.uKeep as WebGLUniformLocation, this.trailValid ? Math.pow(0.5, dt / TRAIL_HALF_LIFE) : 0);
      gl.uniform1f(p.u.uZoom as WebGLUniformLocation, frame.reducedMotion ? 1 : 1 - TRAIL_DRIFT_PER_SECOND * dt);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.trailFlip = 1 - this.trailFlip;
      this.trailValid = true;
      trail = next;
    }

    // 4. Bloom: down the pyramid (the first step folds the trail in), then back up, adding.
    const down = this.programs.down;
    let source: Target = this.geom;
    for (let i = 0; i < this.bloom.length; i++) {
      const level = this.bloom[i] as Target;
      this.fullscreen(down, level);
      this.bind(0, source.tex, down.u.uTex as WebGLUniformLocation);
      this.bind(1, (trail ?? source).tex, down.u.uAdd as WebGLUniformLocation);
      gl.uniform1f(down.u.uAddGain as WebGLUniformLocation, i === 0 && trail ? 0.6 : 0);
      gl.uniform2f(down.u.uTexel as WebGLUniformLocation, 1 / source.w, 1 / source.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      source = level;
    }
    const up = this.programs.up;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      const from = this.bloom[i] as Target;
      const to = this.bloom[i - 1] as Target;
      this.fullscreen(up, to);
      this.bind(0, from.tex, up.u.uTex as WebGLUniformLocation);
      gl.uniform2f(up.u.uTexel as WebGLUniformLocation, 1 / from.w, 1 / from.h);
      gl.uniform1f(up.u.uGain as WebGLUniformLocation, 0.85);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);

    // 5. Composite.
    const c = this.programs.composite;
    this.fullscreen(c, null);
    this.bind(0, this.field.tex, c.u.uField as WebGLUniformLocation);
    this.bind(1, this.geom.tex, c.u.uGeom as WebGLUniformLocation);
    this.bind(2, (trail ?? this.geom).tex, c.u.uTrail as WebGLUniformLocation);
    this.bind(3, (this.bloom[0] ?? this.geom).tex, c.u.uBloom as WebGLUniformLocation);
    gl.uniform2f(c.u.uRes as WebGLUniformLocation, L.width, L.height);
    gl.uniform3f(c.u.uCentre as WebGLUniformLocation, L.cx, L.cy, L.radius);
    gl.uniform1f(c.u.uTrailGain as WebGLUniformLocation, trail ? 0.55 : 0);
    gl.uniform1f(c.u.uBloomGain as WebGLUniformLocation, this.bloom.length > 0 ? 0.16 : 0);
    gl.uniform1f(c.u.uGrain as WebGLUniformLocation, frame.reducedMotion ? 0 : 1);
    // The grain moves with presentation time, so a paused picture is a still picture.
    gl.uniform1f(c.u.uSeed as WebGLUniformLocation, frame.reducedMotion ? 0 : Math.floor(frame.tick * 0.6) % 977);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    this.frames++;
    this.cpuMs += 0.08 * (performance.now() - started - this.cpuMs);
  }

  /** What the last frame drew, by meaning (display.ts). */
  tally(): DisplayList['tally'] {
    return { ...this.list.tally };
  }

  stats(): TreatmentStats {
    return {
      name: this.name,
      backend: this.backend,
      quality: this.quality,
      pixelRatio: this.dpr,
      width: this.canvas.width,
      height: this.canvas.height,
      hdr: this.hdr,
      cpuMs: this.cpuMs,
      segments: this.list.segmentCount,
      sprites: this.list.spriteCount,
      sources: this.list.sourceCount,
      contextLosses: this.losses,
    };
  }

  /** Is the context usable right now? */
  get ready(): boolean {
    return !this.lost;
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    // The context itself stays with the canvas (a canvas keeps its first context for life); the resources go.
    if (!this.lost) {
      this.free(this.field);
      this.free(this.geom);
      if (this.trails) this.trails.forEach((t) => this.free(t));
      this.bloom.forEach((t) => this.free(t));
    }
    this.field = this.geom = this.trails = null;
    this.bloom = [];
  }
}
