/** Colours, materials and shader code of the 3D hive. The stage is always night, in both themes. */
import {
  AdditiveBlending, CanvasTexture, Color, type DataTexture, DoubleSide, type Material, MeshBasicMaterial,
  MeshLambertMaterial, MeshStandardMaterial, PointsMaterial, RawShaderMaterial, ShaderMaterial, SRGBColorSpace,
  type Texture,
} from 'three'

export const NIGHT = {
  top: '#1c2866', mid: '#0c1238', low: '#070c29',
  rim: '#d99a3c', line: '#ff9e0d', light: '#ffe3ae', deep: '#a83a00', sun: '#c9d4ff',
  conflict: '#db4c52',
} as const

/** Width of the position texture; rows keep it within the size limits of every GPU. */
export const TEXTURE_WIDTH = 256

export interface Clock { value: number }

/* ---- cells ---- */

const CELL_VERTEX = `
attribute float aLevel, aHot, aFill;
varying float vLevel, vHot, vFill, vPhase;
varying vec3 vAt;`
const CELL_VERTEX_BODY = `
vLevel = aLevel; vHot = aHot; vFill = aFill; vAt = position; vPhase = float(gl_InstanceID);`
const CELL_FRAGMENT = `
uniform float uTime;
uniform vec3 uDeep, uLight;
varying float vLevel, vHot, vFill, vPhase;
varying vec3 vAt;`

const RIM = `
float height = clamp(vAt.y * .5 + .5, 0., 1.);
float fresnel = pow(1. - abs(dot(normalize(vViewPosition), normal)), 2.);
diffuseColor.rgb *= mix(.45, 1.25, height) * mix(.25, 1., vLevel);
totalEmissiveRadiance += vColor.rgb * (fresnel * .35 * vLevel + vHot * .45);`

/** Twelve dashes: a cell that is only here as a guest. */
const DASHES = `
if (fract(atan(vAt.y, vAt.x) * 12. / 6.2831853) < .36) discard;`

const LID = `
float breath = .9 + .1 * sin(uTime * .9 + vPhase * 1.7);
float ramp = clamp((vAt.x * .45 + vAt.y * .9) / 1.5 + .5 + .06 * sin(uTime * .7 + vPhase), 0., 1.);
vec3 low = mix(vColor.rgb * .16, uDeep * .55, .55), high = mix(vColor.rgb, uLight, .3);
vec3 tone = ramp < .55 ? mix(low, vColor.rgb, smoothstep(0., .55, ramp)) : mix(vColor.rgb, high, smoothstep(.55, 1., ramp));
float edge = smoothstep(.45, .8, length(vAt.xy));
diffuseColor.rgb = tone * .3 * mix(.2, 1., vLevel);
totalEmissiveRadiance += tone * (vLevel * vLevel * mix(.45, .8, vFill) * breath + vHot * .75)
  + uLight * edge * ramp * .16 * vLevel + vColor.rgb * .07 * vLevel * vLevel;`

/** Adds the glow of a cell to a lit material. */
function glowing<M extends Material>(material: M, clock: Clock, body: string): M {
  const deep = { value: new Color(NIGHT.deep) }
  const light = { value: new Color(NIGHT.light) }
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { uTime: clock, uDeep: deep, uLight: light })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${CELL_VERTEX}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${CELL_VERTEX_BODY}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${CELL_FRAGMENT}`)
      .replace('#include <emissivemap_fragment>', body)
  }
  // Without a key of its own, a material would share the program of another with the same settings.
  material.customProgramCacheKey = () => body
  return material
}

export const rimMaterial = (clock: Clock) =>
  glowing(new MeshStandardMaterial({ metalness: 0.85, roughness: 0.32 }), clock, RIM)

/** Kept apart from the plain rim: `discard` is expensive on phones and tablets. */
export const guestRimMaterial = (clock: Clock) =>
  glowing(new MeshStandardMaterial({ metalness: 0.85, roughness: 0.32 }), clock, DASHES + RIM)

/** The lids fill most of the screen and mirror next to nothing: plain diffuse light is enough. */
export const lidMaterial = (clock: Clock) => glowing(new MeshLambertMaterial(), clock, LID)

/* ---- links ---- */

const LINK_VERTEX = `
attribute vec2 ends, look;
attribute vec3 bend;
uniform sampler2D uPlaces;
uniform float uFocus, uNearness, uPixel;
varying float vAlong, vSide, vHot, vLevel, vDepth, vSeed;
varying vec2 vLook;
vec4 place(float i) {
  int n = int(i + .5);
  return texelFetch(uPlaces, ivec2(n % ${TEXTURE_WIDTH}, n / ${TEXTURE_WIDTH}), 0);
}
void main() {
  float t = position.x;
  vec4 a = place(ends.x), b = place(ends.y);
  vLevel = min(a.w, b.w);
  // Only links to neighbours that are lit, not to those beyond the ring.
  vHot = (abs(ends.x - uFocus) < .5 || abs(ends.y - uFocus) < .5) ? uNearness * smoothstep(.15, .8, vLevel) : 0.;
  vAlong = t; vSide = position.y; vSeed = position.z; vLook = look;
  vec3 c = (a.xyz + b.xyz) * .5 + bend * distance(a.xyz, b.xyz) * (1. - .75 * vHot);
  vec3 p = mix(mix(a.xyz, c, t), mix(c, b.xyz, t), t), d = mix(c - a.xyz, b.xyz - c, t);
  vec4 m = modelViewMatrix * vec4(p, 1.);
  vec3 dv = mat3(modelViewMatrix) * d;
  vec2 n = normalize(vec2(-dv.y, dv.x) + 1e-5);
  m.xy += n * position.y * max(mix(.05, .1, vHot), -m.z * uPixel * mix(1.1, 2., vHot));
  vDepth = -m.z;
  gl_Position = projectionMatrix * m;
}`

const LINK_FRAGMENT = `
uniform float uTime, uPulse, uNear, uFar;
uniform vec3 uLine, uLight, uDeep, uConflict;
varying float vAlong, vSide, vHot, vLevel, vDepth, vSeed;
varying vec2 vLook;
void main() {
  float phase = fract(vAlong - uTime * (.16 + .12 * vSeed) + vSeed * 7.);
  float pulse = uPulse * smoothstep(.86, 1., phase) * step(phase, .999);
  float fade = 1. - smoothstep(uNear, uFar, vDepth);
  float a = (1. - vSide * vSide) * fade
    * (vLevel * vLevel * (.13 + .9 * pulse) * vLook.x + vHot * (.45 + 1.6 * pulse));
  vec3 start = mix(uDeep, uConflict * .7, vLook.y), line = mix(uLine, uConflict, vLook.y);
  vec3 tip = mix(uLight, mix(uConflict, uLight, .35), vLook.y);
  vec3 tone = mix(mix(start, line, smoothstep(0., .6, vAlong)), tip, max(pulse, .35 * smoothstep(.6, 1., vAlong)));
  gl_FragColor = vec4(tone * a * (1. + vLook.y * .8), 1.);
}`

export function linkMaterial(clock: Clock, places: DataTexture) {
  const uniforms = {
    uTime: clock,
    uPlaces: { value: places },
    /** Place of the focused cell, and how far the camera has settled on it. */
    uFocus: { value: -1 },
    uNearness: { value: 0 },
    /** World units per screen pixel at distance 1, so that no link gets thinner than a line. */
    uPixel: { value: 0.001 },
    uPulse: { value: 1 },
    uNear: { value: 0 },
    uFar: { value: 1 },
    uLine: { value: new Color(NIGHT.line) },
    uLight: { value: new Color(NIGHT.light) },
    uDeep: { value: new Color(NIGHT.deep) },
    uConflict: { value: new Color(NIGHT.conflict) },
  }
  const material = new ShaderMaterial({
    uniforms, vertexShader: LINK_VERTEX, fragmentShader: LINK_FRAGMENT,
    transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
  })
  return { material, uniforms }
}

/* ---- bees, dust, sky ---- */

export function beeBodyMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 })
  // A little light of its own, or the bees vanish in the dark.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * .32;')
  }
  material.customProgramCacheKey = () => 'bee'
  return material
}

export function beeWingMaterial(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color: '#fff3d6', transparent: true, opacity: 0.4, side: DoubleSide, depthWrite: false,
  })
  material.forceSinglePass = true
  return material
}

function drawn(size: number, draw: (c: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (context) draw(context)
  return new CanvasTexture(canvas)
}

export function pollenMaterial(): PointsMaterial {
  const dot = drawn(64, c => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, '#fff')
    g.addColorStop(0.3, '#ffffff88')
    g.addColorStop(1, '#fff0')
    c.fillStyle = g
    c.fillRect(0, 0, 64, 64)
  })
  return new PointsMaterial({
    size: 0.45, map: dot, color: NIGHT.light, transparent: true, opacity: 0.22, depthWrite: false, blending: AdditiveBlending,
  })
}

/** Indigo night with a low amber glow. */
export function sky(): CanvasTexture {
  const texture = drawn(512, c => {
    const night = c.createRadialGradient(256, 200, 10, 256, 256, 400)
    night.addColorStop(0, NIGHT.top)
    night.addColorStop(0.45, NIGHT.mid)
    night.addColorStop(1, NIGHT.low)
    c.fillStyle = night
    c.fillRect(0, 0, 512, 512)
    const glow = c.createRadialGradient(400, 520, 10, 400, 520, 330)
    glow.addColorStop(0, `${NIGHT.line}55`)
    glow.addColorStop(1, `${NIGHT.line}00`)
    c.fillStyle = glow
    c.fillRect(0, 0, 512, 512)
  })
  texture.colorSpace = SRGBColorSpace
  return texture
}

/* ---- the last pass ---- */

/** Adds the glow, then tone curve, sRGB, darker corners and grain: all in one pass over the screen. */
export const finalMaterial = (picture: Texture, glow: Texture, clock: Clock) => new RawShaderMaterial({
  uniforms: {
    uPicture: { value: picture }, uGlow: { value: glow }, uTime: clock, toneMappingExposure: { value: 1 },
  },
  depthTest: false,
  depthWrite: false,
  vertexShader: `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
  fragmentShader: `
precision highp float;
uniform sampler2D uPicture, uGlow;
uniform float uTime;
varying vec2 vUv;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
void main() {
  vec3 light = texture2D(uPicture, vUv).rgb + texture2D(uGlow, vUv).rgb;
  vec3 c = sRGBTransferOETF(vec4(ACESFilmicToneMapping(light), 1.)).rgb;
  vec2 d = vUv - .5;
  c *= 1. - dot(d, d) * .7;
  c += (fract(sin(dot(vUv + fract(uTime), vec2(12.9898, 78.233))) * 43758.5453) - .5) * .01;
  gl_FragColor = vec4(c, 1.);
}`,
})
