/**
 * GLSL for the Afterimage treatment (WebGL2 / GLSL ES 3.00).
 *
 * Nothing here knows about the simulation. The shaders are given positions,
 * colours, and — for the wave field — a short list of point sources; what
 * those mean is decided in display.ts from the scene.
 */

export const FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Soft line segments (capsules or butt-ended pieces of a polyline), one instance each. */
export const SEGMENT_VS = `#version 300 es
layout(location = 0) in vec4 aSeg;
layout(location = 1) in vec3 aShape;
layout(location = 2) in vec4 aColor;
uniform vec2 uRes;
out vec2 vLocal;
out float vHalf;
out vec3 vShape;
out vec4 vColor;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, float((gl_VertexID >> 1) & 1) * 2.0 - 1.0);
  vec2 d = aSeg.zw - aSeg.xy;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float ext = aShape.x + aShape.y * 2.2 + 1.5;
  float along = aShape.z > 0.5 ? len * 0.5 + ext : len * 0.5 + 0.75;
  vec2 local = vec2(c.x * along, c.y * ext);
  vec2 p = (aSeg.xy + aSeg.zw) * 0.5 + dir * local.x + n * local.y;
  vLocal = local;
  vHalf = len * 0.5;
  vShape = aShape;
  vColor = aColor;
  vec2 clip = p / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

export const SEGMENT_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in float vHalf;
in vec3 vShape;
in vec4 vColor;
out vec4 outColor;
void main() {
  float dx = max(abs(vLocal.x) - vHalf, 0.0);
  float dist = vShape.z > 0.5 ? length(vec2(dx, vLocal.y)) : abs(vLocal.y);
  float end = vShape.z > 0.5 ? 1.0 : 1.0 - smoothstep(vHalf - 0.25, vHalf + 0.75, abs(vLocal.x));
  float core = 1.0 - smoothstep(vShape.x - 0.6, vShape.x + 0.6, dist);
  float g = vShape.y;
  float glow = g > 0.0 ? 0.32 * exp(-dist * dist / (g * g)) : 0.0;
  outColor = vec4(vColor.rgb * vColor.a * (core + glow) * end, 1.0);
}`;

/** Sprites: 0 = soft disc, 1 = ring, 2 = hard dot. */
export const SPRITE_VS = `#version 300 es
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in float aParam;
uniform vec2 uRes;
out vec2 vLocal;
out vec3 vShape;
out vec4 vColor;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, float((gl_VertexID >> 1) & 1) * 2.0 - 1.0);
  float ext = aPos.w < 0.5 ? aPos.z * 2.6 + 1.0 : aPos.z + aParam * 3.0 + 3.0;
  vec2 local = c * ext;
  vec2 p = aPos.xy + local;
  vLocal = local;
  vShape = vec3(aPos.z, aPos.w, aParam);
  vColor = aColor;
  vec2 clip = p / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

export const SPRITE_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec3 vShape;
in vec4 vColor;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float r = vShape.x;
  float v;
  if (vShape.y < 0.5) {
    v = exp(-d * d / (r * r * 0.9));
  } else if (vShape.y < 1.5) {
    float e = abs(d - r);
    float th = max(0.35, vShape.z);
    v = (1.0 - smoothstep(th - 0.5, th + 0.6, e)) + 0.22 * exp(-e * e / (th * th * 9.0));
  } else {
    v = 1.0 - smoothstep(r - 0.7, r + 0.7, d);
  }
  outColor = vec4(vColor.rgb * vColor.a * v, 1.0);
}`;

export const MAX_SOURCES = 16;

/**
 * The chamber and its wave field.
 *
 * Every sounding note is a point source of circular waves in one
 * non-dispersive medium (all waves travel at uSpeed; a higher note has a
 * shorter wavelength and so a proportionally higher frequency). H is the sum
 * of the human's waves as a complex amplitude, O the counterpart's.
 *
 *   |H|^2, |O|^2      each performer's own energy (and the interference
 *                     between that performer's simultaneous notes)
 *   2·Re(H·conj(O))   the cross term: non-zero only where both performers
 *                     are sounding at once. Nothing draws these fringes;
 *                     they are what the sum does.
 */
export const FIELD_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec2 uRes;          // CSS pixels
uniform vec3 uCentre;       // cx, cy, radius (CSS px)
uniform float uInner;
uniform float uTime;        // seconds of presentation time
uniform float uSpeed;       // px per second
uniform float uWake;
uniform float uAir;         // 0..1: measured (or modelled) output level
uniform float uBreath;
uniform int uCount;
uniform vec4 uSource[${MAX_SOURCES}];   // x, y, wavenumber, amplitude
uniform float uWho[${MAX_SOURCES}];     // 0 human, 1 counterpart
const vec3 AMBER = vec3(0.96, 0.66, 0.36);
const vec3 TEAL = vec3(0.36, 0.86, 0.76);
const vec3 PALE = vec3(1.0, 0.93, 0.80);
void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 q = p - uCentre.xy;
  float R = uCentre.z;
  float rr = length(q) / R;

  // The room: a faint body of light around the instrument, a darker pupil inside the ring.
  vec3 col = vec3(0.0086, 0.0125, 0.0165);
  float body = exp(-rr * rr * 0.55);
  col += vec3(0.036, 0.078, 0.094) * body * (0.5 + 0.5 * uWake) * (0.82 + 0.10 * uBreath + 0.6 * uAir);
  col += vec3(0.010, 0.016, 0.026) * exp(-rr * rr * 0.12);
  float pupil = smoothstep(uInner * 1.02 / R, uInner * 0.35 / R, rr);
  col *= 1.0 - 0.72 * pupil;

  vec2 H = vec2(0.0);
  vec2 O = vec2(0.0);
  for (int i = 0; i < ${MAX_SOURCES}; i++) {
    if (i >= uCount) break;
    vec4 s = uSource[i];
    float d = length(p - s.xy);
    float a = s.w * exp(-d / (R * 0.95)) / (1.0 + d / (R * 0.22));
    float ph = s.z * (d - uSpeed * uTime);
    vec2 w = a * vec2(cos(ph), sin(ph));
    if (uWho[i] < 0.5) H += w; else O += w;
  }
  float iH = dot(H, H);
  float iO = dot(O, O);
  float cross = 2.0 * dot(H, O);
  float mH = sqrt(iH);
  float mO = sqrt(iO);
  // Each performer's light, with the travelling crests just visible on it.
  vec3 field = AMBER * (0.9 * iH + 1.1 * mH * max(0.0, H.x)) + TEAL * (0.9 * iO + 1.1 * mO * max(0.0, O.x));
  // Where both sound: the bright lobes of the cross term.
  field += PALE * 1.7 * max(0.0, cross);
  col += field * uWake * (0.85 + 0.5 * uAir);
  outColor = vec4(col, 1.0);
}`;

/** Afterimage: yesterday's light, moved slightly outward and dimmed, or today's if brighter. */
export const TRAIL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uPrev;
uniform sampler2D uNow;
uniform vec2 uCentreUv;
uniform float uKeep;
uniform float uZoom;
void main() {
  vec2 from = uCentreUv + (vUv - uCentreUv) * uZoom;
  vec3 prev = texture(uPrev, from).rgb * uKeep;
  vec3 now = texture(uNow, vUv).rgb;
  outColor = vec4(max(prev - 0.0015, now * 0.9), 1.0);
}`;

export const DOWN_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform sampler2D uAdd;
uniform float uAddGain;
uniform vec2 uTexel;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 4.0;
  c += texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c /= 8.0;
  if (uAddGain > 0.0) c += texture(uAdd, vUv).rgb * uAddGain;
  outColor = vec4(c, 1.0);
}`;

export const UP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uGain;
void main() {
  vec3 c = texture(uTex, vUv + uTexel * vec2(-1.0, 0.0)).rgb + texture(uTex, vUv + uTexel * vec2(1.0, 0.0)).rgb + texture(uTex, vUv + uTexel * vec2(0.0, -1.0)).rgb + texture(uTex, vUv + uTexel * vec2(0.0, 1.0)).rgb;
  c = c * (1.0 / 6.0) * 2.0 * 0.5;
  c += (texture(uTex, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture(uTex, vUv + uTexel * vec2(0.5, -0.5)).rgb + texture(uTex, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture(uTex, vUv + uTexel * vec2(0.5, 0.5)).rgb) * (1.0 / 12.0) * 2.0;
  outColor = vec4(c * uGain, 1.0);
}`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uField;
uniform sampler2D uGeom;
uniform sampler2D uTrail;
uniform sampler2D uBloom;
uniform vec2 uRes;
uniform vec3 uCentre;
uniform float uTrailGain;
uniform float uBloomGain;
uniform float uGrain;
uniform float uSeed;
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 c = texture(uField, vUv).rgb;
  vec3 g = texture(uGeom, vUv).rgb;
  vec3 t = texture(uTrail, vUv).rgb;
  c += g + max(t - g, 0.0) * uTrailGain + texture(uBloom, vUv).rgb * uBloomGain;
  // Filmic shoulder: keeps the mid-tones where they were authored, rolls bright stacks off to white instead of clipping to a flat colour.
  c = c / (1.0 + max(c - 0.6, 0.0) * 0.85);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), smoothstep(0.9, 1.6, max(c.r, max(c.g, c.b))) * 0.35);
  vec2 q = (vec2(vUv.x, 1.0 - vUv.y) * uRes - uCentre.xy) / uCentre.z;
  c *= 1.0 - 0.34 * smoothstep(1.0, 2.6, length(q));
  float n = hash(gl_FragCoord.xy + uSeed);
  c += (n - 0.5) * (uGrain * (0.012 + 0.03 * sqrt(max(c.g, 0.0))) + 1.0 / 255.0);
  outColor = vec4(max(c, 0.0), 1.0);
}`;
