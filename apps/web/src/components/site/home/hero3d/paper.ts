import {
  Color,
  DataTexture,
  DoubleSide,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  type Texture,
  Vector3,
} from "three";

/**
 * Paper, as a material: soft wrapped light (paper never goes black on its shaded side), a little
 * light passing through when lit from behind, a faint fibre grain, a shadow that gathers in each
 * crease, and (for the spirits) the face drawn right on the paper, so it folds with it and stays
 * crisp at any size. One small shader for every paper thing in the scene.
 */

const vertex = /* glsl */ `
#ifdef CREASE
attribute float crease;
varying float vCrease;
#endif
varying vec2 vUv;
varying vec3 vN;
varying vec3 vView;
varying vec3 vTint;
void main() {
  vUv = uv;
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
  n = mat3(instanceMatrix) * n;
#endif
  vTint = vec3(1.0);
#ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
#endif
#ifdef CREASE
  vCrease = crease;
#endif
  vec4 wp = modelMatrix * p;
  vN = normalize(mat3(modelMatrix) * n);
  vView = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const fragment = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uFold;
uniform vec3 uBack;
uniform vec3 uInk;
uniform float uSpec;
uniform float uBlink;
uniform float uHappy;
uniform float uGrainScale;
uniform sampler2D uGrain;
uniform sampler2D uMap;
uniform vec3 uKey;
uniform vec3 uSky;
uniform vec3 uGround;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vView;
varying vec3 vTint;
#ifdef CREASE
varying float vCrease;
#endif

// A round-capped arc of circle (c, r) on the side of y where sgn*(p.y - cut) > 0.
float arc(vec2 p, vec2 c, float r, float cut, float sgn, vec2 a, vec2 b) {
  return sgn * (p.y - cut) >= 0.0 ? abs(length(p - c) - r) : min(length(p - a), length(p - b));
}

// The spirit's face on its 64-unit drawing grid: two dot eyes (that blink, or smile) and a smile.
float faceInk(vec2 p) {
  float aa = max(fwidth(p.x), 0.02) * 0.9;
  float sy = max(uBlink, 0.1);
  vec2 e1 = vec2(21.5, 30.0);
  vec2 e2 = vec2(34.5, 30.0);
  float dots = min(length((p - e1) * vec2(1.0, 1.0 / sy)), length((p - e2) * vec2(1.0, 1.0 / sy))) - 3.5;
  vec2 o = vec2(3.0, 0.0);
  float hap = min(
    arc(p, e1 + vec2(0.0, 1.8), 3.0, 31.8, -1.0, e1 - o + vec2(0.0, 1.8), e1 + o + vec2(0.0, 1.8)),
    arc(p, e2 + vec2(0.0, 1.8), 3.0, 31.8, -1.0, e2 - o + vec2(0.0, 1.8), e2 + o + vec2(0.0, 1.8))
  ) - 1.3;
  float eyes = mix(dots, hap, step(0.5, uHappy));
  float mouth = arc(p, vec2(28.0, 34.375), 4.375, 37.0, 1.0, vec2(24.5, 37.0), vec2(31.5, 37.0)) - 1.3;
  return 1.0 - smoothstep(-aa, aa, min(eyes, mouth));
}

void main() {
  vec3 n = normalize(vN);
  bool front = gl_FrontFacing;
  if (!front) n = -n;
  vec3 base = uColor * vTint;
#ifdef FACE
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * 64.0;
  base = mix(base, uFold, step(28.0, p.x) * 0.4);
#endif
#ifdef MAP
  vec4 m = texture2D(uMap, vUv);
  base = mix(base, m.rgb, m.a);
#endif
  if (!front) base = uBack * vTint;
  base *= 0.965 + 0.07 * texture2D(uGrain, vUv * uGrainScale).r;

  float ndl = dot(n, uKey);
  float wrap = clamp((ndl + 0.35) / 1.35, 0.0, 1.0);
  float through = clamp(-ndl, 0.0, 1.0) * 0.18;
  vec3 hemi = mix(uGround, uSky, n.y * 0.5 + 0.5);
  vec3 col = base * (hemi + wrap * 0.42 + through);
  vec3 h = normalize(uKey + normalize(vView));
  col += uSpec * pow(max(dot(n, h), 0.0), 36.0);
#ifdef CREASE
  col *= mix(0.86, 1.0, smoothstep(0.0, 0.1, vCrease));
#endif
#ifdef FACE
  if (front) col = mix(col, uInk, faceInk(p));
#endif
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/** A faint paper grain: soft noise with a few long fibres, tiled. */
export function makeGrain(): DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size);
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < data.length; i++) data[i] = 110 + rnd() * 40;
  for (let f = 0; f < 90; f++) {
    let x = rnd() * size;
    let y = rnd() * size;
    const a = rnd() * Math.PI * 2;
    const len = 6 + rnd() * 18;
    const lift = rnd() > 0.5 ? 60 : -45;
    for (let s = 0; s < len; s++) {
      x += Math.cos(a);
      y += Math.sin(a);
      const i = (Math.floor(y + size) % size) * size + (Math.floor(x + size) % size);
      data[i] = Math.max(0, Math.min(255, (data[i] ?? 128) + lift));
    }
  }
  const tex = new DataTexture(data, size, size, RedFormat);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** The light every paper thing shares: one soft key from the upper left, a pale sky, a warm floor. */
export function makeLight(grain: Texture) {
  return {
    uKey: { value: new Vector3(-0.55, 0.75, 0.62).normalize() },
    uSky: { value: new Color("#e6e2f2") },
    uGround: { value: new Color("#cfc6bb") },
    uGrain: { value: grain },
  };
}

export type Light = ReturnType<typeof makeLight>;

export interface PaperOptions {
  color: string;
  back?: string;
  fold?: string;
  face?: boolean;
  map?: Texture;
  crease?: boolean;
  spec?: number;
  grainScale?: number;
}

/** One paper material. Face values (blink, happy) live on its uniforms for the scene to animate. */
export function paperMaterial(light: Light, o: PaperOptions) {
  const defines: Record<string, string> = {};
  if (o.face) defines.FACE = "";
  if (o.map) defines.MAP = "";
  if (o.crease) defines.CREASE = "";
  return new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    side: DoubleSide,
    defines,
    uniforms: {
      ...light,
      uColor: { value: new Color(o.color) },
      uFold: { value: new Color(o.fold ?? o.color) },
      uBack: { value: new Color(o.back ?? "#fbfaf7") },
      uInk: { value: new Color("#1a1433") },
      uSpec: { value: o.spec ?? 0.03 },
      uBlink: { value: 1 },
      uHappy: { value: 0 },
      uGrainScale: { value: o.grainScale ?? 2.5 },
      uMap: { value: o.map ?? null },
    },
  });
}
