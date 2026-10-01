import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
window.__lumenLoaded = true;

/* =====================================================================
   0. Grundlagen: Zufall, Rauschen, Helfer
   ===================================================================== */
const hashParams = new URLSearchParams(location.hash.slice(1));
const SEED = hashParams.get('seed') ? (parseInt(hashParams.get('seed'), 10) >>> 0) : ((Math.random() * 1e9) >>> 0);
const DEBUG_FINALE = hashParams.has('finale');

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rand = mulberry32(SEED);
const fxRand = Math.random; // Zufall für Effekte (nicht weltbestimmend)

function makeSimplex(r) {
  const p = new Uint8Array(256), perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const GX = [1, -1, 1, -1, 1, -1, 0, 0], GY = [1, 1, -1, -1, 0, 0, 1, -1];
  const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
  return function (x, y) {
    const s = (x + y) * F2, i = Math.floor(x + s), j = Math.floor(y + s);
    const t = (i + j) * G2, x0 = x - (i - t), y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0, tt;
    tt = 0.5 - x0 * x0 - y0 * y0; if (tt > 0) { const g = perm[ii + perm[jj]] & 7; tt *= tt; n += tt * tt * (GX[g] * x0 + GY[g] * y0); }
    tt = 0.5 - x1 * x1 - y1 * y1; if (tt > 0) { const g = perm[ii + i1 + perm[jj + j1]] & 7; tt *= tt; n += tt * tt * (GX[g] * x1 + GY[g] * y1); }
    tt = 0.5 - x2 * x2 - y2 * y2; if (tt > 0) { const g = perm[ii + 1 + perm[jj + 1]] & 7; tt *= tt; n += tt * tt * (GX[g] * x2 + GY[g] * y2); }
    return 70 * n;
  };
}
const N1 = makeSimplex(rand), N2 = makeSimplex(rand), N3 = makeSimplex(rand), N4 = makeSimplex(rand);
function fbm(n, x, y, o) { let s = 0, a = 1, f = 1, w = 0; for (let i = 0; i < o; i++) { s += a * n(x * f, y * f); w += a; a *= 0.5; f *= 2.03; } return s / w; }
function ridged(n, x, y, o) { let s = 0, a = 1, f = 1, w = 0; for (let i = 0; i < o; i++) { let v = 1 - Math.abs(n(x * f, y * f)); v *= v; s += a * v; w += a; a *= 0.5; f *= 2.1; } return s / w; }
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
function ss(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const easeOut3 = t => 1 - Math.pow(1 - t, 3);
const V3 = THREE.Vector3;

/* =====================================================================
   1. Welt erzeugen (Höhenfeld, Farben, Platzierung)
   ===================================================================== */
const WORLD = 700;              // halbe Kantenlänge der Welt
const HN = 385;                 // Gitterpunkte pro Seite
const CELL = (WORLD * 2) / (HN - 1);
const PLAY_R = 470;             // spielbarer Radius
const KMAX = Math.PI / WORLD;   // Krümmung, bei der sich die Welt zur Kugel schließt

function genHeight(x, z) {
  const wx = x + 55 * N1(x * 0.0025, z * 0.0025);
  const wz = z + 55 * N1(x * 0.0025 + 31.7, z * 0.0025 - 12.3);
  const r = Math.hypot(wx, wz), ang = Math.atan2(wz, wx);
  const coast = 350 + 85 * N2(Math.cos(ang) * 1.2 + 5, Math.sin(ang) * 1.2 + 5) + 35 * N2(Math.cos(ang) * 3 + 9, Math.sin(ang) * 3);
  let land = ss(coast + 70, coast - 110, r);
  const isl = ss(0.2, 0.6, N2(x * 0.006 + 40, z * 0.006 - 17)) * ss(650, 540, r) * ss(coast - 20, coast + 60, r);
  land = Math.max(land, isl * 0.85);
  let h = fbm(N1, wx * 0.0045, wz * 0.0045, 5) * 24 + 15;
  const mm = ss(0.0, 0.6, N3(wx * 0.0016 + 7, wz * 0.0016 - 3)) * ss(60, 160, Math.hypot(x - 0, z - 0) + 40 * N4(x * 0.01, z * 0.01));
  const rg = ridged(N3, wx * 0.0024, wz * 0.0024, 5);
  h += Math.pow(rg, 2.4) * 125 * mm;
  return h * land + (1 - land) * (-26 + fbm(N4, x * 0.01, z * 0.01, 2) * 6);
}

const heights = new Float32Array(HN * HN);
const t0gen = performance.now();
for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) heights[j * HN + i] = genHeight(-WORLD + i * CELL, -WORLD + j * CELL);

function heightAt(x, z) {
  const fx = clamp((x + WORLD) / CELL, 0, HN - 1.001), fz = clamp((z + WORLD) / CELL, 0, HN - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const a = heights[j * HN + i], b = heights[j * HN + i + 1], c = heights[(j + 1) * HN + i], d = heights[(j + 1) * HN + i + 1];
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function slopeAt(x, z) {
  const e = 2;
  const dx = heightAt(x + e, z) - heightAt(x - e, z), dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

// Weich gezeichnetes Höhenfeld für Ambient-Occlusion
const blurH = new Float32Array(HN * HN);
{
  const tmp = new Float32Array(HN * HN), R = 5;
  for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) { let s = 0, c = 0; for (let k = -R; k <= R; k++) { const ii = i + k; if (ii < 0 || ii >= HN) continue; s += heights[j * HN + ii]; c++; } tmp[j * HN + i] = s / c; }
  for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) { let s = 0, c = 0; for (let k = -R; k <= R; k++) { const jj = j + k; if (jj < 0 || jj >= HN) continue; s += tmp[jj * HN + i]; c++; } blurH[j * HN + i] = s / c; }
}

const lin = (r, g, b) => [Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2)];
const COL = {
  sand: lin(.84, .74, .58), grassA: lin(.22, .44, .24), grassB: lin(.34, .50, .20), teal: lin(.12, .40, .36), meadow: lin(.46, .32, .54),
  rock: lin(.52, .49, .55), rock2: lin(.42, .39, .46), snow: lin(.93, .96, 1.0), seabed: lin(.26, .38, .36), dirt: lin(.40, .31, .22)
};
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// Geometrie, Farben, AO und Gras-Maske des Geländes
const terrainGeo = new THREE.BufferGeometry();
const grassMask = new Float32Array(HN * HN);
{
  const pos = new Float32Array(HN * HN * 3), nor = new Float32Array(HN * HN * 3), col = new Float32Array(HN * HN * 3), ao = new Float32Array(HN * HN);
  for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) {
    const k = j * HN + i, x = -WORLD + i * CELL, z = -WORLD + j * CELL, h = heights[k];
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
    const hl = heights[j * HN + Math.max(i - 1, 0)], hr = heights[j * HN + Math.min(i + 1, HN - 1)];
    const hd = heights[Math.max(j - 1, 0) * HN + i], hu = heights[Math.min(j + 1, HN - 1) * HN + i];
    let nx = (hl - hr) / (2 * CELL), nz = (hd - hu) / (2 * CELL), ny = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
    nor[k * 3] = nx; nor[k * 3 + 1] = ny; nor[k * 3 + 2] = nz;
    const slope = 1 - ny;
    const moist = N4(x * 0.006, z * 0.006), patch = N2(x * 0.03 + 100, z * 0.03);
    let c;
    if (h < -1) c = mix3(COL.seabed, COL.sand, ss(-12, -1, h));
    else if (h < 2.5) c = COL.sand;
    else {
      let g = mix3(COL.grassA, COL.grassB, ss(-0.4, 0.5, moist));
      g = mix3(g, COL.teal, ss(0.2, 0.7, -moist) * 0.8);
      g = mix3(g, COL.meadow, ss(0.45, 0.85, patch) * ss(60, 20, h) * 0.85);
      c = mix3(COL.sand, g, ss(2.5, 5.5, h));
      c = mix3(c, COL.dirt, ss(0.2, 0.35, slope) * 0.6);
      const rk = mix3(COL.rock, COL.rock2, ss(-0.3, 0.4, patch));
      c = mix3(c, rk, ss(0.28, 0.45, slope) + ss(85, 120, h) * 0.6);
      c = mix3(c, COL.snow, ss(118, 140, h + moist * 10) * ss(0.55, 0.35, slope));
    }
    col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2];
    ao[k] = clamp(1 + (h - blurH[k]) * 0.045, 0.35, 1.15);
    grassMask[k] = ss(2.5, 5, h) * ss(80, 55, h) * ss(0.3, 0.16, slope) * ss(-0.35, 0.1, N3(x * 0.02, z * 0.02 + 50));
  }
  const idx = new Uint32Array((HN - 1) * (HN - 1) * 6); let n = 0;
  for (let j = 0; j < HN - 1; j++) for (let i = 0; i < HN - 1; i++) {
    const a = j * HN + i, b = a + 1, c = a + HN, d = c + 1;
    idx[n++] = a; idx[n++] = c; idx[n++] = b; idx[n++] = b; idx[n++] = c; idx[n++] = d;
  }
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  terrainGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  terrainGeo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  terrainGeo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  terrainGeo.setIndex(new THREE.BufferAttribute(idx, 1));
}

// Höhentextur für GPU (Wasser-Schaum, Gras, Glühwürmchen)
const heightTex = (() => {
  const data = new Uint16Array(HN * HN * 4);
  const toH = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < HN * HN; k++) { data[k * 4] = toH(heights[k]); data[k * 4 + 1] = toH(grassMask[k]); data[k * 4 + 2] = toH(0); data[k * 4 + 3] = toH(1); }
  const t = new THREE.DataTexture(data, HN, HN, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true; return t;
})();

// Startpunkt: nahe der Mitte, auf festem Boden
const START = new V3();
{
  let best = null;
  for (let r = 0; r < 300 && !best; r += 6) for (let a = 0; a < 24; a++) {
    const x = Math.cos(a / 24 * Math.PI * 2 + r) * r, z = Math.sin(a / 24 * Math.PI * 2 + r) * r, h = heightAt(x, z);
    if (h > 4 && h < 35 && slopeAt(x, z) < 0.35) { best = [x, z]; break; }
  }
  if (!best) best = [0, 0];
  START.set(best[0], Math.max(heightAt(best[0], best[1]), 0) + 6, best[1]);
}

// Sieben Klangsteine
const STONE_DEF = [
  { name: 'ATEM', col: [0.25, 0.9, 1.0], note: 38 }, { name: 'ECHO', col: [1.0, 0.3, 0.85], note: 45 },
  { name: 'GLUT', col: [1.0, 0.62, 0.18], note: 42 }, { name: 'WEITE', col: [0.55, 0.4, 1.0], note: 40 },
  { name: 'FLUT', col: [0.3, 1.0, 0.5], note: 47 }, { name: 'STILLE', col: [1.0, 0.42, 0.35], note: 49 },
  { name: 'HERZ', col: [0.85, 0.92, 1.0], note: 50 }
];
const stonePos = [];
{
  let minD = 150, minH = 4;
  for (let tries = 0; stonePos.length < 7 && tries < 40000; tries++) {
    if (tries > 0 && tries % 6000 === 0) { minD *= 0.82; minH = 1.5; }
    const a = rand() * Math.PI * 2, r = 70 + Math.sqrt(rand()) * 360;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(x, z);
    if (h < minH || h > 95 || slopeAt(x, z) > 0.5) continue;
    if (Math.hypot(x - START.x, z - START.z) < 80) continue;
    if (stonePos.some(p => Math.hypot(p.x - x, p.z - z) < minD)) continue;
    stonePos.push(new V3(x, h - 0.8, z));
  }
  while (stonePos.length < 7) { const a = stonePos.length; stonePos.push(new V3(Math.cos(a) * 120, Math.max(heightAt(Math.cos(a) * 120, Math.sin(a) * 120), 0), Math.sin(a) * 120)); }
}
console.log('Welt erzeugt in', Math.round(performance.now() - t0gen), 'ms, Seed', SEED);

/* =====================================================================
   2. Renderer, Szene, Kamera, Postprocessing
   ===================================================================== */
const isTouch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
if (isTouch) document.body.classList.add('touch');
const QUALITY = {
  grass: isTouch ? 18000 : 52000, flowers: isTouch ? 6000 : 14000, pines: isTouch ? 1500 : 2800, round: isTouch ? 700 : 1300,
  fireflies: isTouch ? 1200 : 2600, rain: isTouch ? 2500 : 5000, maxPR: isTouch ? 1.25 : 1.5
};

const canvas = document.getElementById('c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  const f = document.getElementById('fail'); f.style.display = 'flex';
  f.textContent = 'Dein Browser unterstützt leider kein WebGL. Versuche es mit einem aktuellen Chrome, Edge, Firefox oder Safari.';
  throw e;
}
let PR = Math.min(window.devicePixelRatio || 1, 1.25);
renderer.setPixelRatio(PR);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.3, 5000);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.7, 0.5, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const finalPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uWhite: { value: 0 }, uFade: { value: 0 }, uBars: { value: 0 }, uAberr: { value: 0.0025 }, uRes: { value: new THREE.Vector2(1, 1) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uWhite, uFade, uBars, uAberr; uniform vec2 uRes; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      float ab = uAberr * dot(d,d) * 4.0;
      vec3 c = vec3(texture2D(tDiffuse, vUv + d*ab).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - d*ab).b);
      c = mix(c, c*c*(3.0 - 2.0*c), 0.3);
      float lum = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(vec3(lum), c, 1.1);
      c *= 1.0 - dot(d,d)*0.75;
      c += (h(vUv*uRes + fract(uTime)*100.0) - 0.5) * 0.028;
      c = mix(c, vec3(1.0), uWhite);
      c *= 1.0 - uFade;
      float bar = step(abs(d.y), 0.5 - uBars*0.1);
      gl_FragColor = vec4(c*bar, 1.0);
    }`
});
composer.addPass(finalPass);

/* =====================================================================
   3. Gemeinsame Uniforms + GLSL-Bibliothek
   ===================================================================== */
const U = {
  uTime: { value: 0 },
  uSunDir: { value: new V3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uMoonDir: { value: new V3(0, -1, 0) }, uMoonCol: { value: new THREE.Color() },
  uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSkyAmb: { value: new THREE.Color() }, uGroundAmb: { value: new THREE.Color() }, uSunGlow: { value: new THREE.Color() },
  uFogDensity: { value: 0.0035 }, uFogHeight: { value: 0.011 }, uFogAmt: { value: 1 },
  uFoldK: { value: 0 }, uFoldC: { value: new THREE.Vector2(0, 0) }, uShift: { value: new V3() },
  uPlayer: { value: new V3() }, uPlayerCol: { value: new THREE.Color(0.55, 0.9, 1.0) }, uPlayerLight: { value: 1 },
  uPulse: { value: [new THREE.Vector4(0, 0, 0, -1), new THREE.Vector4(0, 0, 0, -1)] },
  uPulseCol: { value: [new THREE.Vector4(0.4, 0.9, 1, 0), new THREE.Vector4(1, 1, 1, 0)] },
  uRevealR: { value: 0 }, uRevealC: { value: new THREE.Vector2(START.x, START.z) },
  uNight: { value: 1 }, uFlash: { value: 0 }, uCloud: { value: 0.1 }, uRain: { value: 0 }, uWind: { value: 0.2 }, uAurora: { value: 0.8 }, uSpace: { value: 0 }, uAwake: { value: 0 },
  uStoneL: { value: Array.from({ length: 7 }, () => new THREE.Vector4(0, -1000, 0, 0)) },
  uStoneC: { value: STONE_DEF.map(s => new THREE.Color(...s.col)) },
  uHeight: { value: heightTex },
  uTrail: { value: Array.from({ length: 24 }, () => new THREE.Vector4(0, -1000, 0, -100)) },
  uPx: { value: 500 }
};

const GLSL = /* glsl */`
#define WORLD ${WORLD.toFixed(1)}
#define HM_N ${HN.toFixed(1)}
#define HM_CELL ${CELL.toFixed(6)}
uniform float uTime;
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uMoonDir; uniform vec3 uMoonCol;
uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSkyAmb; uniform vec3 uGroundAmb; uniform vec3 uSunGlow;
uniform float uFogDensity; uniform float uFogHeight; uniform float uFogAmt;
uniform float uFoldK; uniform vec2 uFoldC; uniform vec3 uShift;
uniform vec3 uPlayer; uniform vec3 uPlayerCol; uniform float uPlayerLight;
uniform vec4 uPulse[2]; uniform vec4 uPulseCol[2];
uniform float uRevealR; uniform vec2 uRevealC;
uniform float uNight; uniform float uFlash; uniform float uCloud; uniform float uRain; uniform float uWind; uniform float uAurora; uniform float uSpace; uniform float uAwake;
uniform vec4 uStoneL[7]; uniform vec3 uStoneC[7];
uniform sampler2D uHeight;
uniform float uPx;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float hash13(vec3 p3){ p3 = fract(p3*.1031); p3 += dot(p3, p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y); }
float vnoise3(vec3 p){ vec3 i = floor(p), f = fract(p); vec3 u = f*f*(3.0-2.0*f);
  float a = mix(mix(hash13(i), hash13(i+vec3(1,0,0)), u.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), u.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), u.x), u.y);
  return mix(a, b, u.z); }
float fbm4(vec2 p){ float s = 0.0, a = 0.5; for(int i=0;i<4;i++){ s += a*vnoise(p); p = p*2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }

vec2 hmUV(vec2 xz){ return ((xz + WORLD)/HM_CELL + 0.5)/HM_N; }
float revealF(vec2 xz){ float d = distance(xz, uRevealC); return 1.0 - smoothstep(uRevealR - 70.0, uRevealR, d); }
float revealRing(vec2 xz){ float d = distance(xz, uRevealC); float x = (d - uRevealR)/7.0; return exp(-x*x); }

// Die Welt kann sich zu einer Kugel krümmen (k = Krümmung)
vec3 foldP(vec3 p){
  vec2 d = p.xz - uFoldC; float r = length(d); float a = r*uFoldK;
  if(a < 1e-5) return p + uShift;
  vec2 dir = d/r; float sa = sin(a), ca = cos(a), sh = sin(a*0.5);
  float horiz = r*(sa/a) + sa*p.y;
  float y = p.y*ca - r*(2.0*sh*sh)/a;
  return vec3(uFoldC.x + dir.x*horiz, y, uFoldC.y + dir.y*horiz) + uShift;
}
vec3 foldN(vec3 p, vec3 n){
  vec2 d = p.xz - uFoldC; float r = length(d); float a = r*uFoldK;
  if(a < 1e-5) return n;
  vec2 dir = d/r; float nh = dot(n.xz, dir); vec2 perp = n.xz - dir*nh;
  float c = cos(a), s = sin(a);
  float nh2 = nh*c + n.y*s, ny2 = -nh*s + n.y*c;
  return vec3(perp.x + dir.x*nh2, ny2, perp.y + dir.y*nh2);
}

vec3 skyBase(vec3 d){
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uHorizon, uZenith, pow(h, 0.45));
  c = mix(c, uHorizon*0.55, sqrt(clamp(-d.y, 0.0, 1.0)));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunGlow*(pow(s, 5.0)*0.45 + pow(s, 48.0)*0.7);
  float m = max(dot(d, uMoonDir), 0.0);
  c += uMoonCol*pow(m, 24.0)*0.5;
  return c + uFlash*vec3(0.45, 0.5, 0.65);
}
vec3 stars(vec3 d){
  vec3 c = vec3(0.0);
  for(int l=0;l<2;l++){
    float sc = l==0 ? 160.0 : 330.0;
    vec3 p = d*sc; vec3 id = floor(p); vec3 f = fract(p) - 0.5;
    float h = hash13(id + float(l)*17.0);
    if(h > 0.9){
      vec3 o = vec3(hash13(id+1.7), hash13(id+3.1), hash13(id+5.3)) - 0.5;
      float dd = length(f - o*0.5);
      float b = (1.0 - smoothstep(0.0, 0.2, dd)) * (h - 0.9)*10.0;
      float tw = 0.65 + 0.35*sin(uTime*(1.5 + h*6.0) + h*100.0);
      c += mix(vec3(0.7,0.8,1.0), vec3(1.0,0.85,0.7), fract(h*31.0)) * b*b*tw*(l==0 ? 3.0 : 1.4);
    }
  }
  return c;
}
vec3 aurora(vec3 d, int steps){
  if(d.y < 0.02) return vec3(0.0);
  vec3 acc = vec3(0.0);
  for(int i=0;i<12;i++){
    if(i >= steps) break;
    float fi = float(i)/float(steps);
    vec2 uv = d.xz/d.y*(1.0 + fi*0.9)*0.55;
    float band = uv.y + 0.9*sin(uv.x*0.42 + uTime*0.05) + 0.7*vnoise(uv*0.5 + vec2(uTime*0.03, 0.0)) - 1.4;
    float curtain = exp(-band*band*5.0);
    float rays = 0.35 + 0.65*vnoise(vec2(uv.x*5.0 + uTime*0.25, fi*2.0));
    vec3 c = mix(vec3(0.1, 1.0, 0.55), vec3(0.8, 0.25, 1.0), clamp(fi*1.2, 0.0, 1.0));
    acc += c*curtain*rays*(1.0 - fi);
  }
  return acc*smoothstep(0.02, 0.25, d.y)*2.2/float(steps);
}
vec3 applyFog(vec3 col, vec3 wp){
  vec3 ro = cameraPosition; vec3 rd = wp - ro; float dist = length(rd); rd /= max(dist, 1e-4);
  float b = uFogHeight; float k = rd.y*b;
  float integ = abs(k) < 1e-4 ? dist : (1.0 - exp(-dist*k))/k;
  float fa = 1.0 - exp(-uFogDensity*exp(-max(ro.y, -10.0)*b)*integ);
  fa = clamp(fa, 0.0, 1.0)*uFogAmt;
  return mix(col, skyBase(rd), fa);
}
vec3 shade(vec3 alb, vec3 N, vec3 wp, float ao){
  float sd = max(dot(N, uSunDir), 0.0), md = max(dot(N, uMoonDir), 0.0);
  vec3 amb = mix(uGroundAmb, uSkyAmb, N.y*0.5 + 0.5)*ao;
  vec3 c = alb*(amb + uSunCol*sd*(0.55 + 0.45*ao) + uMoonCol*md);
  vec3 L = uPlayer - wp; float d2 = dot(L, L);
  c += alb*uPlayerCol*uPlayerLight*(max(dot(N, L*inversesqrt(d2 + 1e-4)), 0.0)*0.8 + 0.2)*3.2/(1.0 + d2*0.055);
  for(int i=0;i<7;i++){
    vec4 s = uStoneL[i]; if(s.w <= 0.001) continue;
    vec3 Ls = s.xyz - wp; float dd = dot(Ls, Ls);
    c += alb*uStoneC[i]*s.w*(max(dot(N, Ls*inversesqrt(dd + 1e-4)), 0.0)*0.7 + 0.3)*500.0/(60.0 + dd);
  }
  return c;
}
vec3 pulseGlow(vec2 xz, float y){
  vec3 c = vec3(0.0);
  for(int i=0;i<2;i++){
    float r = uPulse[i].w; if(r < 0.0) continue;
    float d = distance(xz, uPulse[i].xz);
    float x = (d - r)/4.5; float ring = exp(-x*x);
    float f = fract(y*0.25); float line = 1.0 - smoothstep(0.0, 0.07, min(f, 1.0 - f));
    float behind = step(d, r)*exp(-(r - d)/50.0);
    c += uPulseCol[i].rgb*uPulseCol[i].a*(ring*2.2 + line*behind*1.4);
  }
  return c;
}
`;

function mat(vs, fs, extra = {}, opts = {}) {
  return new THREE.ShaderMaterial(Object.assign({ uniforms: Object.assign({}, U, extra), vertexShader: GLSL + vs, fragmentShader: GLSL + fs }, opts));
}

/* =====================================================================
   4. Himmel (Vollbild-Dreieck hinter allem)
   ===================================================================== */
const skyMat = mat(`
  varying vec2 vNdc;
  void main(){ vNdc = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }`, `
  uniform mat4 uInvVP; varying vec2 vNdc;
  void main(){
    vec4 p = uInvVP*vec4(vNdc, 1.0, 1.0); vec3 d = normalize(p.xyz/p.w - cameraPosition);
    vec3 col = skyBase(d);
    float sd = dot(d, uSunDir);
    col += uSunCol*2.2*smoothstep(0.9993, 0.9997, sd)*(1.0 - uCloud*0.95);
    float md = dot(d, uMoonDir);
    col += vec3(1.1, 1.15, 1.3)*smoothstep(0.9987, 0.9991, md)*uNight*(1.0 - uCloud);
    vec3 st = stars(d);
    float vis = clamp(uNight*(1.0 - uCloud*1.1), 0.0, 1.0);
    col += st*vis*(1.0 - uSpace);
    if(uAurora > 0.01) col += aurora(d, 10)*uAurora*(1.0 - uCloud*0.8)*(1.0 - uSpace);
    if(d.y > 0.0){
      vec2 uv = d.xz/(d.y + 0.12);
      uv += uTime*vec2(0.012, 0.004)*(1.0 + uWind*3.0);
      float n = fbm4(uv*1.3);
      float cov = smoothstep(0.62 - uCloud*0.45, 0.95 - uCloud*0.38, n)*smoothstep(0.0, 0.14, d.y);
      vec3 cc = uSkyAmb*1.5 + uSunCol*0.22*(0.5 + 0.5*n) + uSunGlow*pow(max(sd, 0.0), 4.0)*0.9 + uMoonCol*0.6;
      cc = mix(cc, cc*0.35, uRain);
      cc += uFlash*vec3(1.6, 1.7, 2.0)*n;
      col = mix(col, cc, cov*0.92*(1.0 - uSpace));
    }
    if(uSpace > 0.0){
      float band = exp(-abs(dot(d, normalize(vec3(0.3, 0.8, 0.5))))*5.0);
      float neb = vnoise3(d*3.0)*0.6 + vnoise3(d*7.0)*0.4;
      vec3 sp = vec3(0.22, 0.08, 0.38)*neb*band*0.6 + vec3(0.03, 0.08, 0.2)*vnoise3(d*2.0 + 4.0)*0.5;
      sp += st*1.6 + stars(d.zxy)*0.8;
      col = mix(col, sp, uSpace);
    }
    gl_FragColor = vec4(col, 1.0);
  }`, { uInvVP: { value: new THREE.Matrix4() } }, { depthWrite: false, depthTest: true });
{
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const sky = new THREE.Mesh(g, skyMat); sky.frustumCulled = false; sky.renderOrder = 10; scene.add(sky);
}

/* =====================================================================
   5. Gelände & Wasser
   ===================================================================== */
const terrainMat = mat(`
  attribute vec3 aCol; attribute float aAO;
  varying vec3 vCol; varying float vAO; varying vec3 vFlat; varying vec3 vW; varying vec3 vN;
  void main(){
    vec3 p = position;
    float rv = revealF(p.xz);
    p.y = mix(-3.0, p.y, rv);
    vFlat = p; vec3 w = foldP(p); vW = w;
    vN = foldN(p, normal); vCol = aCol; vAO = aAO;
    gl_Position = projectionMatrix*viewMatrix*vec4(w, 1.0);
  }`, `
  varying vec3 vCol; varying float vAO; varying vec3 vFlat; varying vec3 vW; varying vec3 vN;
  void main(){
    if(uFoldK > 0.0 && length(vFlat.xz) > WORLD) discard;
    vec3 N = normalize(vN);
    vec2 nq = vFlat.xz + vec2(vFlat.y*0.7, -vFlat.y*0.5);
    float dn = vnoise(nq*0.35)*0.55 + vnoise(nq*1.9)*0.45;
    vec3 alb = vCol*(0.8 + 0.4*dn);
    vec3 col = shade(alb, N, vW, vAO);
    col += pulseGlow(vFlat.xz, vFlat.y);
    col += vec3(0.35, 0.9, 1.0)*revealRing(vFlat.xz)*5.0;
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`);
const terrain = new THREE.Mesh(terrainGeo, terrainMat); terrain.frustumCulled = false; scene.add(terrain);

const waterMat = mat(`
  varying vec3 vFlat; varying vec3 vW;
  void main(){ vec3 p = (modelMatrix*vec4(position, 1.0)).xyz; vFlat = p; vec3 w = foldP(p); vW = w; gl_Position = projectionMatrix*viewMatrix*vec4(w, 1.0); }`, `
  varying vec3 vFlat; varying vec3 vW;
  vec2 waveGrad(vec2 p, float t){
    vec2 g = vec2(0.0);
    g += 0.042*cos(dot(vec2(0.8, 0.6), p)*0.12 + t*1.1)*vec2(0.8, 0.6);
    g += 0.046*cos(dot(vec2(-0.5, 0.85), p)*0.23 + t*1.6)*vec2(-0.5, 0.85);
    g += 0.048*cos(dot(vec2(0.95, -0.3), p)*0.6 + t*2.4)*vec2(0.95, -0.3);
    g += 0.05*cos(dot(vec2(-0.7, -0.7), p)*1.3 + t*3.1)*vec2(-0.7, -0.7);
    vec2 q = p*0.9 + t*0.35; float n0 = vnoise(q);
    g += vec2(vnoise(q + vec2(0.3, 0.0)) - n0, vnoise(q + vec2(0.0, 0.3)) - n0)*0.35;
    q = p*3.0 - t*0.8; n0 = vnoise(q);
    g += vec2(vnoise(q + vec2(0.3, 0.0)) - n0, vnoise(q + vec2(0.0, 0.3)) - n0)*(0.12 + uRain*0.5);
    return g*(0.8 + uWind*1.4);
  }
  void main(){
    if(uFoldK > 0.0 && length(vFlat.xz) > WORLD) discard;
    vec2 p = vFlat.xz;
    vec2 g = waveGrad(p, uTime);
    vec3 N = foldN(vFlat, normalize(vec3(-g.x, 1.0, -g.y)));
    vec3 V = normalize(cameraPosition - vW);
    vec3 R = reflect(-V, N);
    float fres = 0.02 + 0.98*pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 Rr = R; Rr.y = abs(Rr.y);
    vec3 refl = skyBase(Rr) + stars(Rr)*uNight*(1.0 - uCloud)*0.7 + aurora(Rr, 5)*uAurora*0.9;
    float th = texture2D(uHeight, hmUV(p)).r;
    th = mix(-3.0, th, revealF(p));
    float depth = max(-th, 0.0);
    vec3 deep = vec3(0.004, 0.025, 0.045), shallow = vec3(0.03, 0.25, 0.24);
    vec3 body = mix(shallow, deep, smoothstep(0.0, 14.0, depth))*(uSkyAmb*1.2 + uSunCol*0.35*max(uSunDir.y, 0.0) + 0.02);
    vec3 col = mix(body, refl, fres);
    col += uSunCol*pow(max(dot(R, uSunDir), 0.0), 350.0)*3.5*(1.0 - uCloud*0.8);
    col += uMoonCol*pow(max(dot(R, uMoonDir), 0.0), 200.0)*10.0;
    float foam = (1.0 - smoothstep(0.0, 1.4, depth))*step(0.05, revealF(p))*(0.55 + 0.45*sin(depth*7.0 - uTime*2.2 + vnoise(p*0.3)*5.0));
    col += foam*(uSkyAmb*1.5 + uSunCol*0.35 + 0.02);
    vec3 L = uPlayer - vW; float d2 = dot(L, L);
    vec3 H = normalize(L*inversesqrt(d2) + V);
    col += uPlayerCol*uPlayerLight*(pow(max(dot(N, H), 0.0), 90.0)*30.0/(1.0 + d2*0.004) + 1.2/(1.0 + d2*0.05));
    for(int i=0;i<7;i++){
      vec4 s = uStoneL[i]; if(s.w <= 0.001) continue;
      vec3 Ls = s.xyz + vec3(0.0, 40.0, 0.0) - vW; float dd = dot(Ls, Ls);
      vec3 Hs = normalize(Ls*inversesqrt(dd) + V);
      col += uStoneC[i]*s.w*pow(max(dot(N, Hs), 0.0), 60.0)*1.4;
    }
    col += pulseGlow(p, -100.0)*0.8;
    col += vec3(0.35, 0.9, 1.0)*revealRing(p)*4.0;
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`);
{
  const g = new THREE.PlaneGeometry(WORLD * 2 + 2600, WORLD * 2 + 2600, 220, 220); g.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(g, waterMat); water.frustumCulled = false; scene.add(water);
}

/* =====================================================================
   6. Vegetation: Bäume, Leuchtblumen, Gras
   ===================================================================== */
function mergeGeos(list) { // [{geo, color:[r,g,b], part}]
  let n = 0; const parts = list.map(o => { const g = o.geo.index ? o.geo.toNonIndexed() : o.geo; n += g.attributes.position.count; return { g, o }; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), prt = new Float32Array(n);
  let off = 0;
  for (const { g, o } of parts) {
    const c = g.attributes.position.count; pos.set(g.attributes.position.array, off * 3); nor.set(g.attributes.normal.array, off * 3);
    for (let i = 0; i < c; i++) { col[(off + i) * 3] = o.color[0]; col[(off + i) * 3 + 1] = o.color[1]; col[(off + i) * 3 + 2] = o.color[2]; prt[off + i] = o.part || 0; }
    off += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('aCol', new THREE.BufferAttribute(col, 3)); out.setAttribute('aPart', new THREE.BufferAttribute(prt, 1));
  return out;
}
const treeMat = mat(`
  attribute vec3 aCol; attribute float aPart; attribute vec3 aPos; attribute vec4 aPrm;
  varying vec3 vCol; varying vec3 vN; varying vec3 vW; varying vec3 vFlat; varying vec3 vLoc; varying float vPart; varying float vH;
  void main(){
    float rv = revealF(aPos.xz);
    float grow = smoothstep(0.0, 1.0, rv);
    grow = grow*(1.0 + 0.25*sin(clamp(rv, 0.0, 1.0)*3.14159));
    float s = aPrm.x*grow; float c = cos(aPrm.y), sn = sin(aPrm.y);
    vec3 p = position*s; p.xz = mat2(c, -sn, sn, c)*p.xz;
    float sway = (sin(uTime*1.3 + aPos.x*0.05 + aPos.z*0.03) + 0.5*sin(uTime*2.3 + aPos.z*0.07))*(0.03 + uWind*0.07);
    p.x += sway*p.y*p.y*0.06; p.z += sway*p.y*p.y*0.04;
    vec3 n = normal; n.xz = mat2(c, -sn, sn, c)*n.xz;
    vec3 w = aPos + p;
    vFlat = w; vLoc = position; vPart = aPart; vH = position.y;
    vCol = aCol*(0.85 + 0.3*aPrm.z);
    vec3 f = foldP(w); vW = f; vN = foldN(w, n);
    gl_Position = projectionMatrix*viewMatrix*vec4(f, 1.0);
  }`, `
  varying vec3 vCol; varying vec3 vN; varying vec3 vW; varying vec3 vFlat; varying vec3 vLoc; varying float vPart; varying float vH;
  void main(){
    if(length(vW - cameraPosition) < 4.0 + hash12(gl_FragCoord.xy)*4.0) discard;
    vec3 N = normalize(vN);
    float ao = clamp(0.45 + vH*0.08, 0.45, 1.1);
    vec3 col = shade(vCol, N, vW, ao);
    if(vPart > 0.5){
      float sp = step(0.8, vnoise3(vLoc*3.2 + vFlat*0.05));
      vec3 gc = mix(vec3(0.3, 0.9, 1.0), vec3(1.0, 0.45, 0.9), vnoise(vFlat.xz*0.01));
      col += gc*sp*(0.15 + uNight*1.6)*(0.7 + 0.3*sin(uTime*2.0 + vFlat.x));
    }
    col += pulseGlow(vFlat.xz, vFlat.y)*0.6;
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`);
function scatterTrees(geo, count, test) {
  const P = [], R = [];
  for (let t = 0; t < count * 25 && P.length < count * 3; t++) {
    const x = (rand() * 2 - 1) * 520, z = (rand() * 2 - 1) * 520, h = heightAt(x, z);
    if (!test(x, z, h)) continue;
    if (Math.hypot(x - START.x, z - START.z) < 12) continue;
    if (stonePos.some(s => Math.hypot(s.x - x, s.z - z) < 22)) continue;
    P.push(x, h - 0.4, z); R.push(0.8 + rand() * 0.7, rand() * 6.28, rand(), 0);
    if (P.length / 3 >= count) break;
  }
  const ig = new THREE.InstancedBufferGeometry().copy(geo);
  ig.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(P), 3));
  ig.setAttribute('aPrm', new THREE.InstancedBufferAttribute(new Float32Array(R), 4));
  ig.instanceCount = P.length / 3;
  const m = new THREE.Mesh(ig, treeMat); m.frustumCulled = false; scene.add(m); return m;
}
{
  const dark = lin(.10, .30, .26), dark2 = lin(.13, .36, .24), trunk = lin(.25, .17, .12);
  const c1 = new THREE.ConeGeometry(2.6, 5, 7); c1.translate(0, 5.5, 0);
  const c2 = new THREE.ConeGeometry(2.0, 4.2, 7); c2.translate(0, 8.2, 0);
  const c3 = new THREE.ConeGeometry(1.3, 3.4, 7); c3.translate(0, 10.6, 0);
  const tr = new THREE.CylinderGeometry(0.25, 0.4, 4, 5); tr.translate(0, 2, 0);
  const pine = mergeGeos([{ geo: c1, color: dark }, { geo: c2, color: dark2 }, { geo: c3, color: dark }, { geo: tr, color: trunk }]);
  const forest = (x, z) => N3(x * 0.006 + 200, z * 0.006) > -0.05;
  scatterTrees(pine, QUALITY.pines, (x, z, h) => h > 4 && h < 95 && slopeAt(x, z) < 0.6 && forest(x, z));
  const cr = new THREE.IcosahedronGeometry(3.2, 1); cr.scale(1, 0.8, 1); cr.translate(0, 6.2, 0);
  const cr2 = new THREE.IcosahedronGeometry(2.0, 1); cr2.translate(1.6, 8, 0.6);
  const tr2 = new THREE.CylinderGeometry(0.3, 0.5, 5, 5); tr2.translate(0, 2.5, 0);
  const round = mergeGeos([{ geo: cr, color: lin(.32, .22, .45), part: 1 }, { geo: cr2, color: lin(.22, .36, .48), part: 1 }, { geo: tr2, color: trunk }]);
  scatterTrees(round, QUALITY.round, (x, z, h) => h > 3.5 && h < 60 && slopeAt(x, z) < 0.4 && N2(x * 0.01 - 50, z * 0.01) > 0.1);
}

// Leuchtblumen: reagieren auf Nähe, auf die eigene Flugspur und auf Lichtpulse
const flowerMat = mat(`
  attribute float aPart; attribute vec3 aCol; attribute vec3 aPos; attribute vec4 aPrm; attribute vec3 aFCol;
  uniform vec4 uTrail[24];
  varying vec3 vC; varying float vGlow; varying float vPart; varying vec3 vW; varying vec3 vN;
  void main(){
    float rv = revealF(aPos.xz);
    float dP = distance(aPos, uPlayer);
    float glow = 0.12 + uNight*0.7 + uAwake*0.3;
    glow += (1.0 - smoothstep(2.0, 16.0, dP))*2.5;
    for(int i=0;i<24;i++){
      vec4 t = uTrail[i];
      float age = uTime - t.w;
      glow += (1.0 - smoothstep(0.0, 9.0, distance(aPos.xz, t.xz)))*exp(-age*0.35)*1.4*step(abs(aPos.y - t.y), 14.0);
    }
    for(int i=0;i<2;i++){
      if(uPulse[i].w < 0.0) continue;
      float d = distance(aPos.xz, uPulse[i].xz);
      float x = (d - uPulse[i].w)/8.0;
      glow += exp(-x*x)*4.0*uPulseCol[i].a;
    }
    glow += revealRing(aPos.xz)*3.0;
    float s = aPrm.x*smoothstep(0.3, 1.0, rv)*(1.0 + min(glow, 3.0)*0.15*aPart);
    vec3 p = position*s;
    float bob = sin(uTime*1.6 + aPrm.z*30.0)*0.12*aPart;
    p.x += sin(uTime*1.2 + aPos.x)*0.08*position.y*(0.3 + uWind);
    p.y += bob;
    vec3 w = aPos + p;
    vec3 f = foldP(w); vW = f; vN = foldN(w, normal);
    vC = mix(aCol, aFCol, aPart); vGlow = glow*aPart; vPart = aPart;
    gl_Position = projectionMatrix*viewMatrix*vec4(f, 1.0);
  }`, `
  varying vec3 vC; varying float vGlow; varying float vPart; varying vec3 vW; varying vec3 vN;
  void main(){
    vec3 col;
    if(vPart > 0.5) col = vC*(0.25 + vGlow*1.6) + vec3(1.0)*max(vGlow - 1.5, 0.0)*0.3;
    else col = shade(vC, normalize(vN), vW, 0.8);
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`, { uTrail: U.uTrail });
{
  const stem = new THREE.CylinderGeometry(0.035, 0.05, 1.1, 4, 1); stem.translate(0, 0.55, 0);
  const bulb = new THREE.OctahedronGeometry(0.26, 0); bulb.scale(1, 1.5, 1); bulb.translate(0, 1.25, 0);
  const base = mergeGeos([{ geo: stem, color: lin(.12, .3, .16), part: 0 }, { geo: bulb, color: [1, 1, 1], part: 1 }]);
  const P = [], R = [], C = [];
  const pal = [[0.2, 0.85, 1.0], [1.0, 0.3, 0.85], [0.6, 0.4, 1.0], [1.0, 0.75, 0.25], [0.35, 1.0, 0.6]];
  for (let t = 0; t < QUALITY.flowers * 30 && P.length / 3 < QUALITY.flowers; t++) {
    const x = (rand() * 2 - 1) * 500, z = (rand() * 2 - 1) * 500;
    const cl = N4(x * 0.02 + 70, z * 0.02 - 30); if (cl < 0.15) continue;
    const h = heightAt(x, z); if (h < 2.5 || h > 75 || slopeAt(x, z) > 0.45) continue;
    P.push(x, h - 0.1, z); R.push(0.7 + rand() * 0.9, 0, rand(), 0);
    const hue = Math.floor(((N1(x * 0.004, z * 0.004) + 1) * 0.5 * pal.length + rand() * 0.8)) % pal.length; C.push(...pal[hue]);
  }
  const ig = new THREE.InstancedBufferGeometry().copy(base);
  ig.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(P), 3));
  ig.setAttribute('aPrm', new THREE.InstancedBufferAttribute(new Float32Array(R), 4));
  ig.setAttribute('aFCol', new THREE.InstancedBufferAttribute(new Float32Array(C), 3));
  ig.instanceCount = P.length / 3;
  const m = new THREE.Mesh(ig, flowerMat); m.frustumCulled = false; scene.add(m);
}

// Gras, das sich im Wind wiegt und dem Lichtgeist ausweicht
const GRASS_SIZE = 90;
const grassMat = mat(`
  attribute vec4 aG;
  uniform vec2 uGrassC; uniform float uGrassOn;
  varying vec3 vC; varying vec3 vW; varying float vY; varying vec3 vFlat;
  void main(){
    vec2 wp = uGrassC + (fract(aG.xy - uGrassC/${GRASS_SIZE.toFixed(1)}) - 0.5)*${GRASS_SIZE.toFixed(1)};
    vec4 hm = texture2D(uHeight, hmUV(wp));
    float h = hm.r, mask = hm.g;
    float dc = distance(wp, uGrassC);
    float fade = 1.0 - smoothstep(${(GRASS_SIZE * 0.3).toFixed(1)}, ${(GRASS_SIZE * 0.5).toFixed(1)}, dc);
    float rv = revealF(wp);
    float on = step(aG.z, mask)*fade*smoothstep(0.5, 1.0, rv)*(1.0 - smoothstep(18.0, 40.0, cameraPosition.y - h))*uGrassOn;
    float height = (0.5 + aG.w*0.9)*on;
    float ang = aG.z*43.0;
    vec2 side = vec2(cos(ang), sin(ang));
    float y = position.y;
    vec3 p = vec3(wp.x + side.x*position.x*0.085, h + y*height, wp.y + side.y*position.x*0.085);
    float w = sin(uTime*1.8 + wp.x*0.13 + wp.y*0.09)*0.5 + (vnoise(wp*0.04 + uTime*0.25) - 0.5)*1.6;
    vec2 bend = normalize(vec2(1.0, 0.4))*(w*0.35 + uWind*0.7);
    vec2 away = wp - uPlayer.xz; float pd = length(away);
    float push = (1.0 - smoothstep(0.0, 5.0, pd))*(1.0 - smoothstep(1.0, 9.0, uPlayer.y - h));
    bend += away/(pd + 0.01)*push*2.0;
    for(int i=0;i<2;i++){ if(uPulse[i].w < 0.0) continue; vec2 dv = wp - uPulse[i].xz; float x = (length(dv) - uPulse[i].w)/6.0; bend += normalize(dv + 0.001)*exp(-x*x)*1.5*uPulseCol[i].a; }
    p.xz += bend*y*y*height*0.8;
    p.y -= min(length(bend), 1.2)*y*y*height*0.35;
    vY = y; vFlat = p;
    float v = vnoise(wp*0.05);
    vC = mix(vec3(0.03, 0.12, 0.03), vec3(0.09, 0.22, 0.04), v)*(0.35 + 0.8*y);
    vC = mix(vC, vec3(0.03, 0.13, 0.11)*(0.35 + 0.8*y), smoothstep(0.55, 0.8, vnoise(wp*0.02 + 9.0)));
    vec3 f = foldP(p); vW = f;
    gl_Position = projectionMatrix*viewMatrix*vec4(f, 1.0);
  }`, `
  varying vec3 vC; varying vec3 vW; varying float vY; varying vec3 vFlat;
  void main(){
    vec3 N = vec3(0.0, 1.0, 0.0);
    vec3 col = shade(vC, N, vW, 0.6 + 0.5*vY);
    vec3 V = normalize(cameraPosition - vW);
    col += vC*uSunCol*pow(max(dot(-V, uSunDir), 0.0), 6.0)*vY*1.2;
    col += pulseGlow(vFlat.xz, 0.5)*0.7*vY;
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`, { uGrassC: { value: new THREE.Vector2() }, uGrassOn: { value: 1 } }, { side: THREE.DoubleSide });
{
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -0.7, 0.5, 0, 0.7, 0.5, 0, 0, 1, 0]), 3));
  blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
  const ig = new THREE.InstancedBufferGeometry(); ig.index = blade.index; ig.setAttribute('position', blade.attributes.position);
  const n = QUALITY.grass, a = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) a[i] = fxRand();
  ig.setAttribute('aG', new THREE.InstancedBufferAttribute(a, 4)); ig.instanceCount = n;
  const m = new THREE.Mesh(ig, grassMat); m.frustumCulled = false; scene.add(m);
}

/* =====================================================================
   7. Partikel: Funken, Glühwürmchen, Regen
   ===================================================================== */
class Sparks {
  constructor(n) {
    this.n = n; this.i = 0; this.min = Infinity; this.max = -1; this.wrapped = false;
    const g = new THREE.BufferGeometry();
    this.a = { position: new Float32Array(n * 3), aVel: new Float32Array(n * 3), aDat: new Float32Array(n * 4), aCol: new Float32Array(n * 4) };
    for (let k = 0; k < n; k++) { this.a.aDat[k * 4] = -1e4; this.a.aDat[k * 4 + 1] = 1; this.a.aDat[k * 4 + 3] = 1; }
    this.attrs = {};
    for (const [k, arr] of Object.entries(this.a)) { const at = new THREE.BufferAttribute(arr, k === 'aDat' || k === 'aCol' ? 4 : 3); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, at); this.attrs[k] = at; }
    const m = mat(`
      attribute vec3 aVel; attribute vec4 aDat; attribute vec4 aCol;
      varying vec3 vC; varying float vA;
      void main(){
        float t = uTime - aDat.x, life = aDat.y;
        if(t < 0.0 || t > life){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        float dr = max(aDat.w, 0.01);
        vec3 p = position + aVel*(1.0 - exp(-dr*t))/dr - vec3(0.0, aCol.w*t*t*0.5, 0.0);
        vec4 mv = viewMatrix*vec4(foldP(p), 1.0);
        gl_Position = projectionMatrix*mv;
        float x = t/life;
        vA = (1.0 - x)*(1.0 - x)*smoothstep(0.0, 0.04, x)*smoothstep(1.5, 7.0, -mv.z);
        gl_PointSize = clamp(aDat.z*uPx/max(-mv.z, 0.1), 0.0, 36.0);
        vC = aCol.rgb;
      }`, `
      varying vec3 vC; varying float vA;
      void main(){ vec2 c = gl_PointCoord - 0.5; float r = dot(c, c)*4.0; if(r > 1.0) discard;
        float a = exp(-r*3.5)*vA; gl_FragColor = vec4(vC*a, 1.0); }`, {}, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false; this.points.renderOrder = 20; scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, life, size, r, g, b, drag = 1.5, grav = 0) {
    const k = this.i; this.i++; if (this.i >= this.n) { this.i = 0; this.wrapped = true; }
    const A = this.a;
    A.position[k * 3] = x; A.position[k * 3 + 1] = y; A.position[k * 3 + 2] = z;
    A.aVel[k * 3] = vx; A.aVel[k * 3 + 1] = vy; A.aVel[k * 3 + 2] = vz;
    A.aDat[k * 4] = U.uTime.value; A.aDat[k * 4 + 1] = life; A.aDat[k * 4 + 2] = size; A.aDat[k * 4 + 3] = drag;
    A.aCol[k * 4] = r; A.aCol[k * 4 + 1] = g; A.aCol[k * 4 + 2] = b; A.aCol[k * 4 + 3] = grav;
    if (k < this.min) this.min = k; if (k > this.max) this.max = k;
  }
  burst(p, n, speed, life, size, col, opts = {}) {
    for (let i = 0; i < n; i++) {
      const u = fxRand() * 2 - 1, th = fxRand() * Math.PI * 2, s = Math.sqrt(1 - u * u), sp = speed * (0.3 + fxRand() * 0.7);
      let vx = s * Math.cos(th) * sp, vy = u * sp, vz = s * Math.sin(th) * sp;
      if (opts.flat) vy *= 0.15;
      if (opts.up) vy = Math.abs(vy) * opts.up;
      const c = Array.isArray(col[0]) ? col[(fxRand() * col.length) | 0] : col;
      const v = 0.6 + fxRand() * 0.8;
      this.emit(p.x, p.y, p.z, vx, vy, vz, life * (0.5 + fxRand() * 0.8), size * (0.5 + fxRand()), c[0] * v, c[1] * v, c[2] * v, opts.drag || 1.6, opts.grav || 0);
    }
  }
  flush() {
    if (this.max < 0 && !this.wrapped) return;
    for (const [k, at] of Object.entries(this.attrs)) {
      at.clearUpdateRanges();
      if (this.wrapped) { /* volle Aktualisierung */ } else { const s = at.itemSize; at.addUpdateRange(this.min * s, (this.max - this.min + 1) * s); }
      at.needsUpdate = true;
    }
    this.min = Infinity; this.max = -1; this.wrapped = false;
  }
}
const sparks = new Sparks(isTouch ? 6000 : 12000);

// Glühwürmchen (nachts) / Pollen (tagsüber)
const fireflyMat = mat(`
  attribute vec4 aF;
  uniform float uFF;
  varying vec3 vC; varying float vA;
  void main(){
    vec2 xz = cameraPosition.xz + (fract(aF.xy - cameraPosition.xz/150.0) - 0.5)*150.0;
    xz += vec2(sin(uTime*0.3 + aF.z*20.0), cos(uTime*0.27 + aF.w*17.0))*3.0;
    float h = max(texture2D(uHeight, hmUV(xz)).r, 0.0);
    float y = h + 0.6 + aF.z*aF.z*14.0 + sin(uTime*0.6 + aF.w*30.0)*0.8;
    vec3 p = vec3(xz.x, y, xz.y);
    float rv = revealF(xz);
    vec4 mv = viewMatrix*vec4(foldP(p), 1.0);
    gl_Position = projectionMatrix*mv;
    float blink = pow(0.5 + 0.5*sin(uTime*(1.0 + aF.w*2.5) + aF.z*40.0), 5.0);
    float edge = 1.0 - smoothstep(55.0, 75.0, distance(xz, cameraPosition.xz));
    float night = uNight;
    vA = mix(0.22, blink*1.6, night)*edge*rv*uFF*(1.0 - uRain*0.8);
    float sz = mix(0.12, 0.35, night)*(0.6 + aF.w);
    gl_PointSize = clamp(sz*uPx/max(-mv.z, 0.1), 0.0, 40.0);
    vC = mix(vec3(1.0, 0.85, 0.55), mix(vec3(0.6, 1.0, 0.3), vec3(0.3, 0.9, 1.0), step(0.7, aF.z)), night);
  }`, `
  varying vec3 vC; varying float vA;
  void main(){ vec2 c = gl_PointCoord - 0.5; float r = dot(c, c)*4.0; if(r > 1.0) discard; gl_FragColor = vec4(vC*exp(-r*4.0)*vA*2.0, 1.0); }`,
  { uFF: { value: 1 } }, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
{
  const g = new THREE.BufferGeometry(), n = QUALITY.fireflies, a = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) a[i] = fxRand();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('aF', new THREE.BufferAttribute(a, 4));
  const p = new THREE.Points(g, fireflyMat); p.frustumCulled = false; p.renderOrder = 21; scene.add(p);
}

// Regen
const rainMat = mat(`
  attribute vec4 aR;
  varying float vA;
  void main(){
    vec3 box = vec3(70.0, 45.0, 70.0);
    vec3 base = aR.xyz*box; base.y -= uTime*(38.0 + aR.w*14.0);
    base.x += uTime*uWind*6.0;
    vec3 wp = cameraPosition + (fract((base - cameraPosition)/box) - 0.5)*box;
    vec3 up = normalize(vec3(-uWind*0.25, 1.0, 0.0));
    vec3 toCam = normalize(cameraPosition - wp);
    vec3 side = normalize(cross(up, toCam))*0.022;
    vec3 p = wp + side*position.x + up*position.y*1.6;
    vA = uRain*(1.0 - smoothstep(18.0, 34.0, length(wp - cameraPosition)))*(0.5 + aR.w*0.5);
    gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.0);
  }`, `
  varying float vA;
  void main(){ gl_FragColor = vec4(vec3(0.5, 0.6, 0.75)*vA*(0.35 + uFlash*2.0), 1.0); }`, {}, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
const rainMesh = (() => {
  const q = new THREE.BufferGeometry();
  q.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3)); q.setIndex([0, 1, 2, 1, 3, 2]);
  const ig = new THREE.InstancedBufferGeometry(); ig.index = q.index; ig.setAttribute('position', q.attributes.position);
  const n = QUALITY.rain, a = new Float32Array(n * 4); for (let i = 0; i < n * 4; i++) a[i] = fxRand();
  ig.setAttribute('aR', new THREE.InstancedBufferAttribute(a, 4)); ig.instanceCount = n;
  const m = new THREE.Mesh(ig, rainMat); m.frustumCulled = false; m.renderOrder = 22; m.visible = false; scene.add(m); return m;
})();

/* =====================================================================
   8. Die Klangsteine
   ===================================================================== */
const stoneMatSrc = [`
  varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vFlat; varying vec3 vLoc;
  void main(){ vec3 w = (modelMatrix*vec4(position, 1.0)).xyz; vFlat = w; vLoc = position; vUv = uv;
    vec3 f = foldP(w); vW = f; vN = foldN(w, normalize(mat3(modelMatrix)*normal)); gl_Position = projectionMatrix*viewMatrix*vec4(f, 1.0); }`, `
  uniform vec3 uColor; uniform float uAw; uniform float uCh; uniform float uRv;
  varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vFlat; varying vec3 vLoc;
  float rune(vec2 g){
    vec2 id = floor(g), f = fract(g) - 0.5; float h = hash12(id); float d = 1.0;
    if(fract(h*2.0) > 0.5) d = min(d, abs(f.x));
    if(fract(h*4.0) > 0.5) d = min(d, abs(f.y));
    if(fract(h*8.0) > 0.5) d = min(d, abs(f.x - f.y)*0.707);
    if(fract(h*16.0) > 0.5) d = min(d, abs(f.x + f.y)*0.707);
    if(fract(h*32.0) > 0.6) d = min(d, abs(length(f) - 0.25));
    float inside = step(max(abs(f.x), abs(f.y)), 0.36);
    return (1.0 - smoothstep(0.035, 0.07, d))*inside*step(0.62, h);
  }
  void main(){
    vec3 N = normalize(vN);
    vec3 alb = vec3(0.018, 0.018, 0.024)*(0.8 + 0.4*vnoise(vUv*20.0));
    vec3 col = shade(alb, N, vW, 1.0);
    float r = rune(vec2(vUv.x*5.0, vUv.y*9.0));
    float scan = 0.5 + 0.5*sin(vUv.y*20.0 - uTime*(2.0 + uCh*10.0));
    float e = 0.08 + 0.06*sin(uTime*1.5) + uCh*(1.5 + scan) + uAw*(1.2 + 0.5*scan) + uRv*1.5;
    col += uColor*r*e*2.0;
    col += uColor*pow(1.0 - abs(dot(N, normalize(cameraPosition - vW))), 3.0)*(uAw*0.6 + uCh*0.5);
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`];
const glowMatSrc = [stoneMatSrc[0], `
  uniform vec3 uColor; uniform float uAmt;
  varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vFlat; varying vec3 vLoc;
  void main(){
    vec3 N = normalize(vN);
    vec3 col = shade(vec3(0.08, 0.08, 0.1), N, vW, 1.0) + uColor*uAmt*3.0;
    col = applyFog(col, vW);
    gl_FragColor = vec4(col, 1.0);
  }`];
const beamSrc = [`
  varying vec2 vUv; varying vec3 vN; varying vec3 vW;
  void main(){ vec3 w = (modelMatrix*vec4(position, 1.0)).xyz; vUv = uv; vec3 f = foldP(w); vW = f;
    vN = foldN(w, normalize(mat3(modelMatrix)*normal)); gl_Position = projectionMatrix*viewMatrix*vec4(f, 1.0); }`, `
  uniform vec3 uColor; uniform float uBeam;
  varying vec2 vUv; varying vec3 vN; varying vec3 vW;
  void main(){
    float v = vUv.y;
    float n = vnoise(vec2(vUv.x*14.0, v*80.0 - uTime*4.0))*0.6 + vnoise(vec2(vUv.x*5.0, v*25.0 - uTime*1.5))*0.4;
    float core = pow(abs(dot(normalize(vN), normalize(cameraPosition - vW))), 2.5);
    float a = uBeam*core*(0.45 + 0.75*n)*pow(1.0 - v, 1.5)*smoothstep(0.0, 0.004, v)*(0.25 + 0.75*smoothstep(6.0, 45.0, length(vW - cameraPosition)));
    gl_FragColor = vec4(uColor*a*1.5, 1.0);
  }`];
const stones = [];
{
  const obel = new THREE.CylinderGeometry(1.1, 2.1, 16, 5, 1); obel.translate(0, 8, 0);
  const ringG = new THREE.TorusGeometry(4.4, 0.13, 6, 72); ringG.rotateX(Math.PI / 2);
  const ring2G = new THREE.TorusGeometry(6.2, 0.07, 6, 72); ring2G.rotateX(Math.PI / 2);
  const shardG = new THREE.OctahedronGeometry(0.7, 0);
  const rockG = new THREE.DodecahedronGeometry(1.6, 0);
  const beamG = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true); beamG.translate(0, 0.5, 0);
  stonePos.forEach((p, i) => {
    const def = STONE_DEF[i], color = new THREE.Color(...def.col);
    const g = new THREE.Group(); g.position.copy(p); g.rotation.y = rand() * 6.28; scene.add(g);
    const sm = mat(stoneMatSrc[0], stoneMatSrc[1], { uColor: { value: color }, uAw: { value: 0 }, uCh: { value: 0 }, uRv: { value: 0 } });
    const ob = new THREE.Mesh(obel, sm); ob.frustumCulled = false; g.add(ob);
    const gm = mat(glowMatSrc[0], glowMatSrc[1], { uColor: { value: color }, uAmt: { value: 0.05 } });
    const ring = new THREE.Mesh(ringG, gm); ring.position.y = 19; ring.frustumCulled = false; g.add(ring);
    const ring2 = new THREE.Mesh(ring2G, gm); ring2.position.y = 19; ring2.frustumCulled = false; g.add(ring2);
    const shards = [];
    for (let k = 0; k < 5; k++) { const s = new THREE.Mesh(shardG, gm); s.frustumCulled = false; s.scale.setScalar(0.6 + rand() * 0.8); g.add(s); shards.push(s); }
    const rm = mat(glowMatSrc[0], glowMatSrc[1], { uColor: { value: color }, uAmt: { value: 0 } });
    for (let k = 0; k < 5; k++) { const r = new THREE.Mesh(rockG, rm); const a = k / 5 * 6.28 + rand(); r.position.set(Math.cos(a) * 3.6, 0.2, Math.sin(a) * 3.6); r.scale.set(0.7 + rand(), 0.5 + rand() * 0.6, 0.7 + rand()); r.rotation.set(rand() * 3, rand() * 3, 0); r.frustumCulled = false; g.add(r); }
    const bm = mat(beamSrc[0], beamSrc[1], { uColor: { value: color }, uBeam: { value: 0 } }, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(beamG, bm); beam.position.copy(p).add(new V3(0, 15, 0)); beam.scale.set(1.5, 900, 1.5); beam.frustumCulled = false; beam.renderOrder = 15; scene.add(beam);
    stones.push({ i, def, pos: p, color, group: g, sm, gm, ring, ring2, shards, beam, bm, awake: false, aw: 0, charge: 0, reveal: 0, pinged: false, phase: rand() * 6.28 });
  });
}

/* =====================================================================
   9. Der Lichtgeist (Spieler)
   ===================================================================== */
const wisp = new THREE.Group(); scene.add(wisp);
{
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.8, 3.2) }));
  wisp.add(core);
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const cx = cv.getContext('2d'); const gr = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(190,240,255,.65)'); gr.addColorStop(0.45, 'rgba(90,180,255,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(0.45, 0.75, 1.0), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  halo.scale.setScalar(3); halo.renderOrder = 30; wisp.add(halo);
  wisp.userData.halo = halo;
  wisp.userData.motes = [0, 1, 2].map(k => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(...[[3, 5, 6], [6, 2.5, 5], [6, 4.5, 1.5]][k]) })); wisp.add(m); return m; });
}
const P = { pos: START.clone(), vel: new V3(), yaw: 0, pitch: -0.12, speed: 0, look: new V3() };
{ // zum nächsten Stein schauen
  let best = null, bd = 1e9; for (const s of stones) { const d = s.pos.distanceTo(START); if (d < bd) { bd = d; best = s; } }
  if (best) P.yaw = Math.atan2(-(best.pos.x - START.x), -(best.pos.z - START.z));
}

/* =====================================================================
   10. Klang: live erzeugte Musik mit der Web Audio API
   ===================================================================== */
const CHORDS = [[50, 57, 61, 64, 66], [47, 54, 57, 62, 66], [43, 50, 54, 59, 61], [45, 52, 57, 59, 64]];
const SCALES = [[62, 64, 66, 69, 71, 73, 74, 76, 78, 81], [59, 61, 62, 66, 69, 71, 73, 74, 78], [55, 59, 61, 62, 66, 67, 71, 73, 74], [57, 59, 61, 64, 66, 69, 71, 73, 76]];
class Sound {
  constructor() { this.ok = false; this.layers = 0; this.step = 0; this.chord = 0; }
  init() {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC(); if (ctx.state === 'suspended') ctx.resume();
    this.master = ctx.createGain(); this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.3;
    this.master.connect(comp); comp.connect(ctx.destination);
    this.master.gain.setTargetAtTime(0.85, ctx.currentTime, 0.4);
    this.rev = ctx.createConvolver(); this.rev.buffer = this.impulse(5.5, 2.4);
    this.revIn = ctx.createGain(); this.revIn.gain.value = 0.55; this.revIn.connect(this.rev);
    this.revOut = ctx.createGain(); this.revOut.gain.value = 0.75; this.rev.connect(this.revOut); this.revOut.connect(this.master);
    this.dly = ctx.createDelay(2); this.dly.delayTime.value = 0.625;
    const fb = ctx.createGain(); fb.gain.value = 0.36; const df = ctx.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 2600;
    this.dlyIn = ctx.createGain(); this.dlyIn.gain.value = 0.3; this.dlyIn.connect(this.dly); this.dly.connect(df); df.connect(fb); fb.connect(this.dly); df.connect(this.master); df.connect(this.revIn);
    const len = ctx.sampleRate * 3; this.noise = ctx.createBuffer(1, len, ctx.sampleRate); const nd = this.noise.getChannelData(0); for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;
    // Flächenklang
    this.padF = ctx.createBiquadFilter(); this.padF.type = 'lowpass'; this.padF.frequency.value = 400; this.padF.Q.value = 0.7;
    this.padG = ctx.createGain(); this.padG.gain.value = 0; this.padF.connect(this.padG); this.padG.connect(this.master); this.padG.connect(this.revIn);
    this.padG.gain.setTargetAtTime(0.42, ctx.currentTime, 1.5);
    this.voices = CHORDS[0].map(n => {
      const g = ctx.createGain(); g.gain.value = 0.05; g.connect(this.padF);
      const os = [-7, 7].map(det => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(n); o.detune.value = det; o.connect(g); o.start(); return o; });
      return { g, os };
    });
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.06; const lg = ctx.createGain(); lg.gain.value = 180; lfo.connect(lg); lg.connect(this.padF.frequency); lfo.start();
    // Schimmer-Chor (ab Stein 5)
    this.shimG = ctx.createGain(); this.shimG.gain.value = 0; this.shimG.connect(this.revIn); this.shimG.connect(this.master);
    this.shim = [0, 1, 2].map(k => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = mtof(CHORDS[0][k + 2] + 12); const t = ctx.createGain(); t.gain.value = 0.04; const tl = ctx.createOscillator(); tl.frequency.value = 4 + k * 1.3; const tlg = ctx.createGain(); tlg.gain.value = 0.02; tl.connect(tlg); tlg.connect(t.gain); tl.start(); o.connect(t); t.connect(this.shimG); o.start(); return o; });
    // Wind
    const mkNoise = () => { const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; s.start(0, Math.random() * 2); return s; };
    this.windF = ctx.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 400; this.windF.Q.value = 0.9;
    this.windG = ctx.createGain(); this.windG.gain.value = 0; mkNoise().connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.master);
    this.hissF = ctx.createBiquadFilter(); this.hissF.type = 'highpass'; this.hissF.frequency.value = 3500;
    this.hissG = ctx.createGain(); this.hissG.gain.value = 0; mkNoise().connect(this.hissF); this.hissF.connect(this.hissG); this.hissG.connect(this.master);
    // Regen
    const rf = ctx.createBiquadFilter(); rf.type = 'highpass'; rf.frequency.value = 900; const rl = ctx.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 7000;
    this.rainG = ctx.createGain(); this.rainG.gain.value = 0; mkNoise().connect(rf); rf.connect(rl); rl.connect(this.rainG); this.rainG.connect(this.master);
    // Wasser-Gischt
    this.splF = ctx.createBiquadFilter(); this.splF.type = 'bandpass'; this.splF.frequency.value = 1400; this.splF.Q.value = 0.6;
    this.splG = ctx.createGain(); this.splG.gain.value = 0; mkNoise().connect(this.splF); this.splF.connect(this.splG); this.splG.connect(this.master);
    // Steine summen räumlich (HRTF)
    this.hums = stones.map(s => this.makeHum(s));
    this.nextStep = ctx.currentTime + 0.1;
    this.ok = true;
  }
  impulse(sec, decay) {
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
    return b;
  }
  makePanner(p) {
    const pn = this.ctx.createPanner(); pn.panningModel = 'HRTF'; pn.distanceModel = 'inverse'; pn.refDistance = 14; pn.maxDistance = 2000; pn.rolloffFactor = 1.25;
    if (pn.positionX) { pn.positionX.value = p.x; pn.positionY.value = p.y + 8; pn.positionZ.value = p.z; } else pn.setPosition(p.x, p.y + 8, p.z);
    return pn;
  }
  makeHum(s) {
    const ctx = this.ctx, f0 = mtof(s.def.note);
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f0;
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f0 * 1.5;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 2;
    const g = ctx.createGain(); g.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.18 + s.i * 0.04; const lg = ctx.createGain(); lg.gain.value = 0.45; lfo.connect(lg); lg.connect(g.gain);
    const out = ctx.createGain(); out.gain.value = 0;
    const pn = this.makePanner(s.pos);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(pn); pn.connect(out); out.connect(this.master); out.connect(this.revIn);
    o.start(); o2.start(); lfo.start();
    out.gain.setTargetAtTime(0.55, ctx.currentTime + 2, 2);
    return { o, o2, f, out, f0 };
  }
  setCharge(i, c) {
    if (!this.ok) return; const h = this.hums[i], t = this.ctx.currentTime;
    if (h.lastC !== undefined && Math.abs(h.lastC - c) < 0.02 && !(c === 0 && h.lastC !== 0)) return;
    h.lastC = c;
    h.f.frequency.setTargetAtTime(700 + c * 3500, t, 0.1);
    h.o.frequency.setTargetAtTime(h.f0 * (1 + c), t, 0.1); h.o2.frequency.setTargetAtTime(h.f0 * 1.5 * (1 + c), t, 0.1);
    h.out.gain.setTargetAtTime(0.55 + c * 1.1, t, 0.1);
  }
  update(dt, info) {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime;
    // Hörer = Kamera
    const L = ctx.listener, c = camera.position, fw = info.fwd;
    if (L.positionX) {
      L.positionX.setTargetAtTime(c.x, t, 0.03); L.positionY.setTargetAtTime(c.y, t, 0.03); L.positionZ.setTargetAtTime(c.z, t, 0.03);
      L.forwardX.setTargetAtTime(fw.x, t, 0.03); L.forwardY.setTargetAtTime(fw.y, t, 0.03); L.forwardZ.setTargetAtTime(fw.z, t, 0.03);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else { L.setPosition(c.x, c.y, c.z); L.setOrientation(fw.x, fw.y, fw.z, 0, 1, 0); }
    const sp = info.speed;
    this.windF.frequency.setTargetAtTime(220 + sp * 22 + info.alt * 2, t, 0.15);
    this.windG.gain.setTargetAtTime(0.012 + sp * 0.0035 + info.wind * 0.06, t, 0.25);
    this.hissG.gain.setTargetAtTime(Math.max(0, sp - 30) * 0.0016, t, 0.2);
    this.rainG.gain.setTargetAtTime(info.rain * 0.16, t, 0.5);
    this.splG.gain.setTargetAtTime(info.splash * 0.35, t, 0.08);
    this.padF.frequency.setTargetAtTime(info.finale ? 2600 : 320 + sp * 10 + info.alt * 3 + this.layers * 140 + (1 - info.night) * 200, t, 0.6);
    this.shimG.gain.setTargetAtTime(this.layers >= 5 ? 0.5 : 0, t, 2);
    while (this.nextStep < t + 0.25) { this.playStep(this.nextStep, this.step, info); this.nextStep += 0.2083; this.step++; }
  }
  playStep(t, s, info) {
    if (s % 64 === 0) {
      this.chord = (s / 64) % 4; const ch = CHORDS[this.chord];
      this.voices.forEach((v, k) => v.os.forEach(o => o.frequency.setTargetAtTime(mtof(ch[k]), t, 1.2)));
      this.shim.forEach((o, k) => o.frequency.setTargetAtTime(mtof(ch[k + 2] + 12), t, 1.5));
    }
    if (info.quiet) return;
    const n = this.layers, sc = SCALES[this.chord], ch = CHORDS[this.chord];
    const pick = a => a[(Math.random() * a.length) | 0];
    if (n >= 1 && Math.random() < 0.08 + n * 0.035) this.bell(t, mtof(pick(sc) + (Math.random() < 0.3 ? 12 : 0)), 0.05 + Math.random() * 0.05, Math.random() * 1.6 - 0.8);
    if (n >= 2 && s % 8 === 0) this.bass(t, mtof(ch[0] - 12));
    if (n >= 4 && (s % 16 === 0 || s % 16 === 2)) this.kick(t, s % 16 === 0 ? 0.32 : 0.2);
    if (n >= 6 && s % 2 === 0) { const k = (s / 2) % 8; this.bell(t, mtof(ch[k % 5] + 12 + (k >= 5 ? 12 : 0)), 0.03, Math.sin(s * 0.7) * 0.6, 1.2); }
    if (n === 0 && info.night > 0.5 && Math.random() < 0.03) this.bell(t, mtof(pick(sc) + 24), 0.02, Math.random() * 2 - 1, 0.8);
  }
  bell(t, f, vel = 0.1, pan = 0, decay = 2.4, dest = null) {
    const ctx = this.ctx;
    const c = ctx.createOscillator(); c.frequency.value = f;
    const m = ctx.createOscillator(); m.frequency.value = f * 3.5;
    const mg = ctx.createGain(); mg.gain.setValueAtTime(f * 1.8, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + decay * 0.6);
    m.connect(mg); mg.connect(c.frequency);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    c.connect(g);
    let out = g;
    if (dest) { g.connect(dest); }
    else {
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
      out.connect(this.master); out.connect(this.dlyIn); out.connect(this.revIn);
    }
    c.start(t); m.start(t); c.stop(t + decay + 0.05); m.stop(t + decay + 0.05);
  }
  bass(t, f) {
    const ctx = this.ctx, o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f * 2;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
    const g2 = ctx.createGain(); g2.gain.value = 0.15; o2.connect(g2); g2.connect(g);
    o.connect(g); g.connect(this.master); o.start(t); o2.start(t); o.stop(t + 1.7); o2.stop(t + 1.7);
  }
  kick(t, v) {
    const ctx = this.ctx, o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.18);
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.5);
  }
  boom(t, v = 0.7, f0 = 90) {
    const ctx = this.ctx, o = ctx.createOscillator(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(30, t + 1.4);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 2.8);
    o.connect(g); g.connect(this.master); g.connect(this.revIn); o.start(t); o.stop(t + 3);
  }
  whoosh(t, dur, f0, f1, v) {
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); g.connect(this.revIn); s.start(t, Math.random()); s.stop(t + dur + 0.1);
  }
  choir(t, notes, dur, v) {
    const ctx = this.ctx, sum = ctx.createGain(); sum.gain.setValueAtTime(0, t); sum.gain.linearRampToValueAtTime(v, t + dur * 0.3); sum.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const fs = [[600, 6], [1050, 8], [2400, 10]].map(([fr, q]) => { const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = fr; b.Q.value = q; b.connect(sum); return b; });
    notes.forEach(n => [-9, 9].forEach(d => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(n); o.detune.value = d; fs.forEach(b => o.connect(b)); o.start(t); o.stop(t + dur + 0.1); }));
    sum.connect(this.master); sum.connect(this.revIn);
  }
  start() { // Intro-Klang
    if (!this.ok) return; const t = this.ctx.currentTime;
    this.boom(t + 0.02, 0.9, 70);
    this.whoosh(t, 4.5, 150, 5000, 0.18);
    this.choir(t + 0.2, [50, 57, 62, 66, 69], 7, 0.5);
    [62, 66, 69, 73, 74, 78, 81, 86].forEach((n, k) => this.bell(t + 0.6 + k * 0.16, mtof(n), 0.09, Math.sin(k) * 0.7, 3));
  }
  pulse() {
    if (!this.ok) return; const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.7);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    o.connect(g); g.connect(this.master); g.connect(this.revIn); o.start(t); o.stop(t + 1.2);
    this.whoosh(t, 1.4, 4500, 300, 0.12);
    const ch = CHORDS[this.chord]; [0, 1, 2, 3].forEach(k => this.bell(t + k * 0.05, mtof(ch[k + 1] + 24), 0.045, (k - 1.5) * 0.4, 1.8));
  }
  ping(s, delay) { // räumlicher Antwort-Ton eines schlafenden Steins
    if (!this.ok) return; const t = this.ctx.currentTime + delay;
    const pn = this.makePanner(s.pos); const g = this.ctx.createGain(); g.gain.value = 1.4; pn.connect(g); g.connect(this.master); g.connect(this.revIn);
    this.bell(t, mtof(s.def.note + 36), 0.4, 0, 3.0, pn); this.bell(t + 0.12, mtof(s.def.note + 43), 0.25, 0, 3.0, pn);
  }
  awaken(s) {
    if (!this.ok) return; const t = this.ctx.currentTime, n = s.def.note, h = this.hums[s.i];
    h.o.frequency.setTargetAtTime(h.f0 * 2, t, 0.3); h.o2.frequency.setTargetAtTime(h.f0 * 3, t, 0.3); h.f.frequency.setTargetAtTime(1600, t, 0.5); h.out.gain.setTargetAtTime(0.22, t + 1, 1.5);
    this.boom(t, 0.85, 95);
    this.whoosh(t, 3.2, 300, 6000, 0.2);
    this.choir(t, [n + 12, n + 19, n + 24, n + 28], 7, 0.55);
    [24, 31, 36, 40, 43, 48, 52].forEach((d, k) => this.bell(t + 0.1 + k * 0.09, mtof(n + d), 0.1, Math.sin(k * 1.7) * 0.8, 3.5));
    this.layers = Math.min(7, this.layers + 1);
  }
  thunder(delay, power) {
    if (!this.ok) return; const ctx = this.ctx, t = ctx.currentTime + delay;
    const s = ctx.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.45;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(140, t + 3);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(power, t + 0.04); g.gain.exponentialRampToValueAtTime(power * 0.35, t + 0.5);
    g.gain.linearRampToValueAtTime(power * 0.55, t + 1.1); g.gain.exponentialRampToValueAtTime(0.001, t + 6);
    s.connect(f); f.connect(g); g.connect(this.master); g.connect(this.revIn); s.start(t); s.stop(t + 6.2);
  }
  whale(t, base, dur, vol) {
    if (!this.ok) return; const ctx = this.ctx;
    const curve = new Float32Array([1, 1.2, 1.55, 1.5, 1.9, 1.7, 1.25, 0.85].map(v => v * base));
    const sum = ctx.createGain(); sum.gain.setValueAtTime(0, t); sum.gain.linearRampToValueAtTime(vol, t + dur * 0.25); sum.gain.linearRampToValueAtTime(vol * 0.8, t + dur * 0.75); sum.gain.linearRampToValueAtTime(0, t + dur);
    const fs = [[420, 5], [980, 7], [2300, 9]].map(([fr, q]) => { const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = fr; b.Q.value = q; b.connect(sum); return b; });
    const vib = ctx.createOscillator(); vib.frequency.value = 4.2; const vg = ctx.createGain(); vg.gain.value = base * 0.018; vib.connect(vg); vib.start(t); vib.stop(t + dur);
    [0, 6].forEach(det => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.detune.value = det; o.frequency.setValueCurveAtTime(curve, t, dur); vg.connect(o.frequency); fs.forEach(b => o.connect(b)); o.start(t); o.stop(t + dur + 0.1); });
    const sub = ctx.createOscillator(); sub.frequency.setValueCurveAtTime(new Float32Array(Array.from(curve, v => v * 0.5)), t, dur);
    const sg = ctx.createGain(); sg.gain.value = 0.5; sub.connect(sg); sg.connect(sum); sub.start(t); sub.stop(t + dur + 0.1);
    const out = ctx.createGain(); out.gain.value = 0.7; sum.connect(out); out.connect(this.master); sum.connect(this.revIn);
  }
  silenceHums() { if (!this.ok) return; const t = this.ctx.currentTime; this.hums.forEach(h => h.out.gain.setTargetAtTime(0, t, 1.5)); }
  setReverb(v) { if (this.ok) this.revOut.gain.setTargetAtTime(v, this.ctx.currentTime, 2); }
  fadeOut(sec) { if (this.ok) this.master.gain.setTargetAtTime(0.0001, this.ctx.currentTime, sec / 3); }
}
const sound = new Sound();

/* =====================================================================
   11. HUD
   ===================================================================== */
const $ = id => document.getElementById(id);
const hud = $('hud'), msgEl = $('msg'), hintEl = $('hint');
STONE_DEF.forEach(s => { const i = document.createElement('i'); $('stones').appendChild(i); });
const stoneIcons = [...$('stones').children];
const markers = stones.map(s => {
  const m = document.createElement('div'); m.className = 'marker';
  m.innerHTML = '<div class="d"></div><div class="t"></div>'; m.style.color = '#' + s.color.clone().multiplyScalar(0.9).getHexString();
  $('markers').appendChild(m); return m;
});
let msgTimer = 0, hintTimer = 0;
function showMsg(big, small, dur = 4) { msgEl.querySelector('.big').textContent = big; msgEl.querySelector('.sm').textContent = small || ''; msgEl.classList.add('show'); msgTimer = dur; }
function showHint(html, dur = 8) { hintEl.innerHTML = html; hintEl.classList.add('show'); hintTimer = dur; }
$('seedLbl').textContent = 'TRAUM Nr. ' + SEED;

/* =====================================================================
   12. Eingabe: Tastatur, Maus, Touch
   ===================================================================== */
const keys = {};
const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
const looks = new Map();
let mouse = null;
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) triggerPulse(); }
  if ((e.code === 'Enter' || e.code === 'Space') && state === 'title' && ready) startGame();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  canvas.focus();
  if (state !== 'play' && state !== 'intro') return;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { }
  if (e.pointerType === 'touch' || e.pointerType === 'pen') {
    if (e.clientX < innerWidth * 0.45 && joy.id === null) {
      joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0;
      const j = $('joy'); j.style.left = e.clientX + 'px'; j.style.top = e.clientY + 'px'; j.classList.add('on'); $('knob').style.transform = '';
    } else looks.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 });
  } else {
    if (e.button === 2) { triggerPulse(); return; }
    mouse = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
  }
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId === joy.id) {
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy; const l = Math.hypot(dx, dy), mx = 55;
    if (l > mx) { dx *= mx / l; dy *= mx / l; }
    joy.x = dx / mx; joy.y = -dy / mx; $('knob').style.transform = `translate(${dx}px,${dy}px)`;
    return;
  }
  const lk = looks.get(e.pointerId);
  if (lk) { const dx = e.clientX - lk.x, dy = e.clientY - lk.y; lk.x = e.clientX; lk.y = e.clientY; lk.moved += Math.abs(dx) + Math.abs(dy); look(dx, dy, 0.0055); return; }
  if (mouse && (e.buttons & 1)) { const dx = e.clientX - mouse.x, dy = e.clientY - mouse.y; mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved += Math.abs(dx) + Math.abs(dy); look(dx, dy, 0.0033); }
});
const endPtr = e => {
  if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; $('joy').classList.remove('on'); return; }
  const lk = looks.get(e.pointerId);
  if (lk) { if (lk.moved < 12 && performance.now() - lk.t < 300) triggerPulse(); looks.delete(e.pointerId); return; }
  if (mouse && e.pointerType === 'mouse') { if (mouse.moved < 6 && performance.now() - mouse.t < 300) triggerPulse(); mouse = null; }
};
canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
$('bPulse').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); triggerPulse(); });
function look(dx, dy, s) { if (state !== 'play') return; P.yaw -= dx * s; P.pitch = clamp(P.pitch - dy * s, -1.25, 1.2); }

/* =====================================================================
   13. Spielzustand
   ===================================================================== */
let state = 'title', ready = false, T = 0, stateT = 0;
let dayPhase = 0.02, awakeCount = 0, lastPulse = -10, pulseT = -1, shockT = -1, shake = 0, hadPulse = false, lastAwakeT = 0;
let finaleT = -1, nightNotified = false, borderNotified = false;
const trail = []; let trailTimer = 0, trailIdx = 0;
const W = { cloud: 0.12, rain: 0, fog: 0, wind: 0.2, tCloud: 0.12, tRain: 0, tFog: 0, tWind: 0.2, timer: 85, name: 'klar', nextFlash: 3 };
const camPos = new V3(), camLook = new V3();
const fwd = new V3(), right = new V3(), tmpV = new V3(), tmpV2 = new V3();
let fovCur = 70, roll = 0, prevYaw = 0;
const sunTarget = new V3();

function cpuFold(x, y, z, out) {
  const k = U.uFoldK.value, c = U.uFoldC.value, dx = x - c.x, dz = z - c.y, r = Math.hypot(dx, dz), a = r * k;
  if (a < 1e-7) out.set(x, y, z);
  else { const sa = Math.sin(a), ca = Math.cos(a), sh = Math.sin(a / 2); const horiz = r * sa / a + sa * y, yy = y * ca - r * 2 * sh * sh / a; out.set(c.x + dx / r * horiz, yy, c.y + dz / r * horiz); }
  return out.add(U.uShift.value);
}

function triggerPulse() {
  if (state !== 'play') return;
  if (T - lastPulse < 1.4) return;
  lastPulse = T; pulseT = 0; hadPulse = true;
  U.uPulse.value[0].set(P.pos.x, P.pos.y, P.pos.z, 0); U.uPulseCol.value[0].set(0.45, 0.85, 1.0, 1);
  for (const s of stones) s.pinged = false;
  sound.pulse();
  for (let i = 0; i < 160; i++) { const a = i / 160 * Math.PI * 2; const sp = 40 + fxRand() * 20; sparks.emit(P.pos.x, P.pos.y, P.pos.z, Math.cos(a) * sp, (fxRand() - 0.3) * 4, Math.sin(a) * sp, 1.4, 0.5, 0.5, 0.9, 1.3, 1.2); }
  shake = Math.max(shake, 0.25);
}

function startGame() {
  if (state !== 'title') return;
  sound.init(); sound.start();
  state = 'intro'; stateT = 0;
  $('title').classList.add('gone');
  finalPass.uniforms.uWhite.value = 0.9;
  sparks.burst(P.pos, 900, 45, 3.5, 0.9, [[0.5, 0.9, 1.4], [1.3, 0.5, 1.2], [1.4, 1.0, 0.4]], { drag: 1.0 });
  shake = 0.8;
}
$('startBtn').addEventListener('click', () => { if (ready) startGame(); });
$('againBtn').addEventListener('click', () => { location.hash = 'seed=' + ((Math.random() * 1e9) >>> 0); location.reload(); });

function awaken(s) {
  s.awake = true; s.charge = 1; awakeCount++; lastAwakeT = T;
  stoneIcons[s.i].classList.add('on');
  const cs = '#' + s.color.getHexString();
  stoneIcons[s.i].style.background = cs; stoneIcons[s.i].style.boxShadow = `0 0 12px ${cs}, 0 0 24px ${cs}`;
  sound.awaken(s);
  const top = s.pos.clone().add(new V3(0, 16, 0));
  const c = [s.color.r * 1.5, s.color.g * 1.5, s.color.b * 1.5];
  sparks.burst(top, 700, 38, 3.2, 0.8, [c, [1.4, 1.4, 1.4]], { drag: 1.1 });
  sparks.burst(s.pos.clone().add(new V3(0, 2, 0)), 300, 50, 2.0, 0.6, c, { flat: true, drag: 1.4 });
  for (let k = 0; k < 120; k++) sparks.emit(s.pos.x + (fxRand() - 0.5) * 3, s.pos.y + 16, s.pos.z + (fxRand() - 0.5) * 3, (fxRand() - 0.5) * 2, 60 + fxRand() * 90, (fxRand() - 0.5) * 2, 3.5, 1.2, c[0], c[1], c[2], 0.4, 0);
  shockT = 0; U.uPulse.value[1].set(s.pos.x, s.pos.y, s.pos.z, 0); U.uPulseCol.value[1].set(s.color.r, s.color.g, s.color.b, 1.3);
  finalPass.uniforms.uWhite.value = 0.35; shake = 1.0;
  U.uAwake.value = awakeCount / 7;
  if (awakeCount < 7) showMsg(s.def.name, `ist erwacht  ·  ${awakeCount} / 7`, 4.5);
  else { showMsg(s.def.name, 'Alle sieben Steine singen.', 4); finaleT = T + 3.0; }
  if (awakeCount === 1) setTimeout(() => state === 'play' && showHint('Jeder erweckte Stein fügt der Musik eine neue Stimme hinzu.', 6), 5000);
}

/* ---------- Tag, Nacht & Wetter ---------- */
const SKYKEYS = [ // e, zenith, horizon, sunCol, glow, skyAmb
  [-0.4, [0.002, 0.004, 0.018], [0.01, 0.018, 0.05], [0, 0, 0], [0, 0, 0], [0.025, 0.04, 0.1]],
  [-0.1, [0.015, 0.02, 0.08], [0.22, 0.08, 0.2], [0, 0, 0], [0.35, 0.1, 0.18], [0.07, 0.06, 0.14]],
  [0.03, [0.07, 0.13, 0.35], [1.0, 0.4, 0.2], [1.5, 0.6, 0.3], [1.2, 0.45, 0.22], [0.17, 0.15, 0.24]],
  [0.2, [0.05, 0.2, 0.62], [0.52, 0.62, 0.8], [2.2, 1.8, 1.4], [0.6, 0.42, 0.28], [0.34, 0.42, 0.58]],
  [0.8, [0.04, 0.18, 0.66], [0.42, 0.6, 0.9], [2.5, 2.35, 2.1], [0.35, 0.32, 0.28], [0.4, 0.5, 0.66]]
];
function skyKey(e, idx) {
  if (e <= SKYKEYS[0][0]) return SKYKEYS[0][idx];
  for (let i = 0; i < SKYKEYS.length - 1; i++) {
    const a = SKYKEYS[i], b = SKYKEYS[i + 1];
    if (e <= b[0]) { const t = ss(a[0], b[0], e); return [lerp(a[idx][0], b[idx][0], t), lerp(a[idx][1], b[idx][1], t), lerp(a[idx][2], b[idx][2], t)]; }
  }
  return SKYKEYS[SKYKEYS.length - 1][idx];
}
function updateSky(dt) {
  const a = dayPhase * Math.PI * 2;
  const sd = U.uSunDir.value;
  if (finaleT < 0 || T < finaleT + 4) sd.set(Math.sin(a) * 0.8, -Math.cos(a), 0.45).normalize();
  else sd.lerp(sunTarget, 1 - Math.exp(-dt * 0.8)).normalize();
  U.uMoonDir.value.copy(sd).multiplyScalar(-1);
  const e = sd.y;
  const zen = skyKey(e, 1), hor = skyKey(e, 2), sun = skyKey(e, 3), glow = skyKey(e, 4), amb = skyKey(e, 5);
  const cl = W.cloud, gray = (c, f) => { const l = (c[0] + c[1] + c[2]) / 3; return [lerp(c[0], l, f), lerp(c[1], l, f), lerp(c[2], l, f)]; };
  const dark = 1 - cl * 0.55 - W.rain * 0.25;
  const z = gray(zen, cl * 0.8), h = gray(hor, cl * 0.7 + W.fog * 0.4);
  U.uZenith.value.setRGB(z[0] * dark, z[1] * dark, z[2] * dark);
  U.uHorizon.value.setRGB(h[0] * dark + W.fog * 0.05, h[1] * dark + W.fog * 0.05, h[2] * dark + W.fog * 0.06);
  const sk = 1 - cl * 0.7;
  U.uSunCol.value.setRGB(sun[0] * sk, sun[1] * sk, sun[2] * sk);
  U.uSunGlow.value.setRGB(glow[0] * sk, glow[1] * sk, glow[2] * sk);
  U.uSkyAmb.value.setRGB(amb[0], amb[1], amb[2]);
  U.uGroundAmb.value.setRGB(amb[0] * 0.5, amb[1] * 0.52, amb[2] * 0.42);
  const night = ss(0.05, -0.2, e);
  U.uMoonCol.value.setRGB(0.1 * night, 0.14 * night, 0.28 * night);
  U.uNight.value = night;
  U.uCloud.value = cl; U.uRain.value = W.rain; U.uWind.value = W.wind;
  U.uFogDensity.value = 0.0026 + W.fog * 0.014 + W.rain * 0.005;
  U.uAurora.value = night * (0.3 + 0.7 * awakeCount / 7) * (state === 'title' ? 2.2 : 1);
  U.uPlayerLight.value = 0.25 + night * 1.1;
  U.uFlash.value *= Math.exp(-dt * 7);
}
function updateWeather(dt) {
  if (state === 'play' && finaleT < 0) {
    W.timer -= dt;
    if (W.timer <= 0) {
      const r = fxRand(); const prev = W.name;
      if (r < 0.4 || prev !== 'klar') W.name = prev === 'klar' ? (r < 0.2 ? 'nebel' : 'sturm') : 'klar';
      else W.name = r < 0.7 ? 'nebel' : 'sturm';
      if (W.name === 'klar') Object.assign(W, { tCloud: 0.12, tRain: 0, tFog: 0, tWind: 0.2 });
      if (W.name === 'nebel') Object.assign(W, { tCloud: 0.35, tRain: 0, tFog: 1, tWind: 0.08 });
      if (W.name === 'sturm') { Object.assign(W, { tCloud: 0.95, tRain: 1, tFog: 0.25, tWind: 1 }); showMsg('', 'Ein Sturm zieht auf …', 3.5); }
      if (W.name === 'nebel') showMsg('', 'Nebel steigt aus dem Meer …', 3.5);
      W.timer = W.name === 'klar' ? 50 + fxRand() * 40 : 35 + fxRand() * 25;
    }
  }
  if (finaleT >= 0) Object.assign(W, { tCloud: 0, tRain: 0, tFog: 0, tWind: 0.1 });
  const k = 1 - Math.exp(-dt / 7);
  W.cloud += (W.tCloud - W.cloud) * k; W.rain += (W.tRain - W.rain) * k; W.fog += (W.tFog - W.fog) * k; W.wind += (W.tWind - W.wind) * k;
  rainMesh.visible = W.rain > 0.02;
  if (W.rain > 0.6 && state === 'play') {
    W.nextFlash -= dt;
    if (W.nextFlash <= 0) {
      W.nextFlash = 3 + fxRand() * 8;
      U.uFlash.value = 1.4; const dist = 0.4 + fxRand() * 2.2;
      sound.thunder(dist, 0.5 + fxRand() * 0.4);
      setTimeout(() => { U.uFlash.value = Math.max(U.uFlash.value, 0.8); }, 120);
    }
  }
}

/* ---------- Spieler ---------- */
function updatePlayer(dt) {
  const control = state === 'play';
  let f = 0, s = 0, u = 0, turn = 0, boost = false;
  if (control) {
    if (keys.KeyW || keys.ArrowUp) f += 1; if (keys.KeyS || keys.ArrowDown) f -= 1;
    if (keys.KeyD) s += 1; if (keys.KeyA) s -= 1;
    if (keys.ArrowLeft) turn += 1; if (keys.ArrowRight) turn -= 1;
    if (keys.KeyE || keys.PageUp) u += 1; if (keys.KeyQ || keys.PageDown) u -= 1;
    boost = keys.ShiftLeft || keys.ShiftRight;
    if (joy.id !== null) { f += joy.y; turn -= joy.x * 1.1; s += joy.x * 0.25; if (Math.hypot(joy.x, joy.y) > 0.93) boost = true; }
  }
  P.yaw += turn * 1.7 * dt;
  fwd.set(-Math.sin(P.yaw) * Math.cos(P.pitch), Math.sin(P.pitch), -Math.cos(P.yaw) * Math.cos(P.pitch));
  right.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw));
  const acc = 40 * (boost ? 2.7 : 1);
  P.vel.addScaledVector(fwd, f * acc * dt).addScaledVector(right, s * acc * 0.8 * dt);
  P.vel.y += u * acc * 0.7 * dt;
  P.vel.multiplyScalar(Math.exp(-dt * 1.45));
  P.pos.addScaledVector(P.vel, dt);
  const ground = Math.max(heightAt(P.pos.x, P.pos.z), 0);
  const minY = ground + 1.5;
  if (P.pos.y < minY) { P.pos.y += (minY - P.pos.y) * Math.min(1, dt * 14); if (P.vel.y < 0) P.vel.y *= 0.4; }
  if (P.pos.y > 200) P.vel.y -= (P.pos.y - 200) * dt * 3;
  const r = Math.hypot(P.pos.x, P.pos.z);
  if (r > PLAY_R) {
    const k = (r - PLAY_R) * dt * 2.5; P.pos.x -= P.pos.x / r * k; P.pos.z -= P.pos.z / r * k;
    const radial = (P.vel.x * P.pos.x + P.vel.z * P.pos.z) / r; if (radial > 0) { P.vel.x -= P.pos.x / r * radial * dt * 4; P.vel.z -= P.pos.z / r * radial * dt * 4; }
    if (!borderNotified && control) { borderNotified = true; showHint('Dahinter beginnt das endlose Meer – die Steine liegen auf der Insel.', 5); setTimeout(() => borderNotified = false, 15000); }
  }
  P.speed = P.vel.length();
  // Spur für die Leuchtblumen
  trailTimer -= dt;
  if (trailTimer <= 0 && control) { trailTimer = 0.3; U.uTrail.value[trailIdx].set(P.pos.x, P.pos.y, P.pos.z, T); trailIdx = (trailIdx + 1) % 24; }
  // Funkenschweif
  if (state === 'play' || state === 'intro') {
    const n = Math.min(4, Math.floor(dt * (40 + P.speed * 3)) + (fxRand() < 0.5 ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const hue = fxRand(); const c = hue < 0.6 ? [0.4, 0.85, 1.3] : hue < 0.85 ? [1.2, 0.45, 1.1] : [1.3, 1.0, 0.4];
      sparks.emit(P.pos.x + (fxRand() - 0.5) * 0.5, P.pos.y + (fxRand() - 0.5) * 0.5, P.pos.z + (fxRand() - 0.5) * 0.5, (fxRand() - 0.5) * 2 - P.vel.x * 0.1, (fxRand() - 0.3) * 2, (fxRand() - 0.5) * 2 - P.vel.z * 0.1, 1.2 + fxRand() * 1.4, 0.18 + fxRand() * 0.25, c[0], c[1], c[2], 1.0, -0.6);
    }
  }
  // Gischt über dem Wasser
  let splash = 0;
  if (ground <= 0.01 && P.pos.y < 4.2 && P.speed > 8) {
    splash = clamp((4.2 - P.pos.y) / 3, 0, 1) * clamp(P.speed / 40, 0, 1);
    const n = Math.floor(splash * 6);
    for (let i = 0; i < n; i++) sparks.emit(P.pos.x + (fxRand() - 0.5) * 2, 0.2, P.pos.z + (fxRand() - 0.5) * 2, (fxRand() - 0.5) * 6 - P.vel.x * 0.2, 4 + fxRand() * 7, (fxRand() - 0.5) * 6 - P.vel.z * 0.2, 1.0, 0.22, 0.6, 0.8, 1.0, 0.6, 18);
  }
  P.splash = splash;
}

function updateCamera(dt) {
  if (state === 'title') {
    const a = T * 0.04;
    camPos.set(START.x + Math.cos(a) * 70, 14 + Math.sin(T * 0.1) * 3, START.z + Math.sin(a) * 70);
    camera.position.copy(camPos); camLook.set(START.x, 12, START.z); camera.lookAt(camLook); return;
  }
  if (state === 'finale' || state === 'end') return; // eigene Kamerafahrt
  const back = 7.5 + P.speed * 0.05;
  const desired = tmpV.copy(P.pos).addScaledVector(fwd, -back); desired.y += 2.3;
  if (state === 'intro') {
    const t = clamp(stateT / 5.5, 0, 1), e = t * t * (3 - 2 * t);
    const a0 = 0.04 * T;
    const p0 = tmpV2.set(START.x + Math.cos(a0) * 70, 14, START.z + Math.sin(a0) * 70);
    const p1 = new V3(START.x + (p0.x - START.x) * 1.7, START.y + 70, START.z + (p0.z - START.z) * 1.7);
    const q = new V3().copy(p0).multiplyScalar((1 - e) * (1 - e)).addScaledVector(p1, 2 * e * (1 - e)).addScaledVector(desired, e * e);
    camPos.copy(q);
  } else camPos.lerp(desired, 1 - Math.exp(-dt * 5));
  const cg = Math.max(heightAt(camPos.x, camPos.z), 0) + 1.2;
  if (camPos.y < cg) camPos.y = cg;
  camera.position.copy(camPos);
  if (shake > 0) { camera.position.x += (fxRand() - 0.5) * shake; camera.position.y += (fxRand() - 0.5) * shake; camera.position.z += (fxRand() - 0.5) * shake; shake *= Math.exp(-dt * 4); }
  camLook.copy(P.pos).addScaledVector(fwd, 5);
  if (state === 'intro') { const k = ss(0.45, 1.0, stateT / 5.5); camLook.set(lerp(START.x, camLook.x, k), lerp(START.y + 4, camLook.y, k), lerp(START.z, camLook.z, k)); }
  camera.lookAt(camLook);
  const yawVel = (P.yaw - prevYaw) / Math.max(dt, 1e-3); prevYaw = P.yaw;
  roll += (clamp(yawVel * 0.06, -0.25, 0.25) - roll) * (1 - Math.exp(-dt * 4));
  camera.rotateZ(roll);
  const fovT = 68 + Math.min(P.speed, 90) * 0.2;
  fovCur += (fovT - fovCur) * (1 - Math.exp(-dt * 3));
  if (Math.abs(camera.fov - fovCur) > 0.05) { camera.fov = fovCur; camera.updateProjectionMatrix(); updatePx(); }
}

/* ---------- Steine ---------- */
let chargingMsg = false;
function updateStones(dt) {
  let anyCharge = false;
  for (const s of stones) {
    const dx = P.pos.x - s.pos.x, dz = P.pos.z - s.pos.z, dh = Math.hypot(dx, dz), dy = P.pos.y - s.pos.y;
    if (!s.awake && state === 'play') {
      const near = dh < 22 && dy > -5 && dy < 40;
      if (near) { s.charge = Math.min(1, s.charge + dt / 2.2); anyCharge = true; }
      else s.charge = Math.max(0, s.charge - dt * 0.6);
      sound.setCharge(s.i, s.charge);
      if (s.charge > 0.05) {
        const n = Math.floor(s.charge * 5 + fxRand());
        for (let k = 0; k < n; k++) {
          const a = fxRand() * 6.28, r = 10 + fxRand() * 6, y = s.pos.y + 2 + fxRand() * 18;
          const px = s.pos.x + Math.cos(a) * r, pz = s.pos.z + Math.sin(a) * r;
          sparks.emit(px, y, pz, (s.pos.x - px) * 1.6, (s.pos.y + 12 - y) * 1.2, (s.pos.z - pz) * 1.6, 0.6, 0.35, s.color.r * 1.6, s.color.g * 1.6, s.color.b * 1.6, 1.5, 0);
        }
        shake = Math.max(shake, s.charge * 0.12);
      }
      if (s.charge >= 1) awaken(s);
    }
    s.aw += ((s.awake ? 1 : 0) - s.aw) * (1 - Math.exp(-dt * 1.5));
    s.reveal = Math.max(0, s.reveal - dt / 5);
    s.sm.uniforms.uAw.value = s.aw; s.sm.uniforms.uCh.value = s.charge; s.sm.uniforms.uRv.value = s.reveal;
    s.gm.uniforms.uAmt.value = 0.04 + s.charge * 0.8 + s.aw * 1.2 + s.reveal * 0.5;
    const finBoost = finaleT >= 0 && T > finaleT ? 1.3 : 1;
    s.bm.uniforms.uBeam.value = Math.max(s.aw * finBoost, s.reveal * 0.55 * (0.8 + 0.2 * Math.sin(T * 20)));
    const spin = 0.3 + s.charge * 4 + s.aw * 1.2;
    s.ring.rotation.y += dt * spin; s.ring.rotation.x = Math.sin(T * 0.7 + s.phase) * 0.25;
    s.ring2.rotation.y -= dt * spin * 0.6; s.ring2.rotation.z = Math.cos(T * 0.5 + s.phase) * 0.3;
    s.ring2.visible = s.aw > 0.05;
    s.ring.position.y = 19 + Math.sin(T + s.phase) * 0.6 + s.aw * 4;
    s.ring2.position.y = s.ring.position.y;
    s.shards.forEach((m, k) => { const a = T * (0.4 + s.charge * 3 + s.aw) + k / 5 * 6.28 + s.phase; const r = 5 + s.aw * 2.5; m.position.set(Math.cos(a) * r, 9 + k * 2 + Math.sin(T * 1.3 + k) * 1.2 + s.aw * 3, Math.sin(a) * r); m.rotation.x += dt * 2; m.rotation.y += dt * 1.4; });
    // Licht des Steins
    const L = U.uStoneL.value[s.i];
    cpuFold(s.pos.x, s.pos.y + 14, s.pos.z, tmpV2);
    L.set(tmpV2.x, tmpV2.y, tmpV2.z, s.aw * (0.85 + 0.15 * Math.sin(T * 3 + s.phase)) + s.charge * 0.5 + s.reveal * 0.15);
    // Puls-Antwort
    if (pulseT >= 0 && !s.awake && !s.pinged) {
      const d = Math.hypot(s.pos.x - U.uPulse.value[0].x, s.pos.z - U.uPulse.value[0].z);
      if (U.uPulse.value[0].w >= d) { s.pinged = true; s.reveal = 1; sound.ping(s, 0); }
    }
  }
  if (anyCharge && !chargingMsg && state === 'play') { chargingMsg = true; showHint('Bleib in der Nähe … <b>der Stein erwacht</b>', 2.5); }
  if (!anyCharge) chargingMsg = false;
}

function updatePulses(dt) {
  if (pulseT >= 0) {
    pulseT += dt; const r = pulseT * 150; U.uPulse.value[0].w = r; U.uPulseCol.value[0].w = Math.max(0, 1 - r / 900);
    if (r > 900) { pulseT = -1; U.uPulse.value[0].w = -1; }
  }
  if (shockT >= 0) {
    shockT += dt; const r = shockT * 110; U.uPulse.value[1].w = r; U.uPulseCol.value[1].w = Math.max(0, 1.3 * (1 - r / 700));
    if (r > 700) { shockT = -1; U.uPulse.value[1].w = -1; }
  }
}

/* ---------- Bildschirm-Markierungen nach einem Puls ---------- */
const projV = new V3();
function updateMarkers() {
  for (const s of stones) {
    const m = markers[s.i];
    if (state !== 'play' || s.awake || s.reveal <= 0.01) { m.style.opacity = 0; continue; }
    projV.set(s.pos.x, s.pos.y + 20, s.pos.z).project(camera);
    let x = projV.x, y = projV.y; const behind = projV.z > 1;
    if (behind) { x = -x; y = -y; }
    const off = behind || Math.abs(x) > 0.92 || Math.abs(y) > 0.86;
    if (off) { const l = Math.max(Math.abs(x) / 0.92, Math.abs(y) / 0.86); x /= l; y /= l; }
    m.style.transform = `translate(${(x * 0.5 + 0.5) * innerWidth}px, ${(-y * 0.5 + 0.5) * innerHeight}px)`;
    m.style.left = '0px'; m.style.top = '0px';
    m.style.opacity = Math.min(1, s.reveal * 2);
    m.querySelector('.t').textContent = Math.round(s.pos.distanceTo(P.pos)) + ' m';
  }
}

/* =====================================================================
   14. Das Finale (nicht verraten!)
   ===================================================================== */
let whale = null;
function buildWhale() {
  const pts = [], cols = [], dat = [];
  const R = u => 0.115 * Math.pow(Math.max(Math.sin(Math.PI * Math.pow(u, 1.36)), 0), 0.72) + 0.006;
  const push = (x, y, z, c, size, u, part) => { pts.push(x, y, z); cols.push(...c); dat.push(u, fxRand(), size, part); };
  const back = [0.12, 0.3, 0.9], belly = [0.75, 0.95, 1.3], gold = [1.4, 1.0, 0.45], pink = [1.2, 0.5, 1.1];
  const N = isTouch ? 16000 : 30000;
  for (let i = 0; i < N; i++) {
    let u; do { u = fxRand(); } while (fxRand() > R(u) / 0.12);
    const th = fxRand() * Math.PI * 2, r = R(u) * (fxRand() < 0.82 ? 0.97 + fxRand() * 0.06 : fxRand());
    let y = Math.sin(th) * r * 0.85, z = Math.cos(th) * r;
    if (y < 0) y *= 0.85;
    const x = u - 0.5;
    const t = (Math.sin(th) + 1) * 0.5;
    let c = [lerp(belly[0], back[0], t), lerp(belly[1], back[1], t), lerp(belly[2], back[2], t)];
    const rr = fxRand(); if (rr < 0.04) c = gold; else if (rr < 0.06) c = pink;
    push(x, y, z, c, 0.0016 + fxRand() * 0.002, u, 0);
  }
  // Furchen am Bauch
  for (let i = 0; i < 3000; i++) {
    const u = 0.6 + fxRand() * 0.36, line = Math.floor(fxRand() * 14) - 7, th = -Math.PI / 2 + line * 0.07;
    const r = R(u); push(u - 0.5, Math.sin(th) * r * 0.85 * 0.85, Math.cos(th) * r, [1.0, 1.15, 1.5], 0.0018, u, 0);
  }
  // Brustflossen (sehr lang, wie beim Buckelwal)
  for (const side of [-1, 1]) for (let i = 0; i < 3500; i++) {
    const s = fxRand(), w = (0.045 * (1 - s * 0.7)) * (fxRand() - 0.5);
    const root = [0.68 - 0.5, -0.05, side * R(0.68) * 0.8];
    push(root[0] - s * 0.17 + w, root[1] - s * 0.11 + (fxRand() - 0.5) * 0.004, root[2] + side * s * 0.25, s > 0.85 ? [1.3, 1.3, 1.5] : [0.4, 0.7, 1.3], 0.0017, 0.68, 1 * side);
  }
  // Schwanzflosse
  for (const side of [-1, 1]) for (let i = 0; i < 2600; i++) {
    const s = fxRand(), chord = 0.07 * (1 - s * s) + 0.008;
    push(-0.5 - 0.02 - s * 0.05 - fxRand() * chord, (fxRand() - 0.5) * 0.004, side * s * 0.17, s > 0.9 ? [1.3, 1.2, 1.5] : [0.35, 0.6, 1.3], 0.0017, 0.0, 2);
  }
  // Rückenfinne
  for (let i = 0; i < 500; i++) { const s = fxRand(), h = fxRand() * (1 - s); push(0.35 - 0.5 - s * 0.05, R(0.35) * 0.85 + h * 0.03, (fxRand() - 0.5) * 0.004, [0.5, 0.8, 1.4], 0.0016, 0.35, 0); }
  // Augen
  for (const side of [-1, 1]) for (let i = 0; i < 260; i++) {
    const a = fxRand() * 6.28, rr = Math.sqrt(fxRand()) * 0.009;
    push(0.82 - 0.5 + Math.cos(a) * rr, -0.012 + Math.sin(a) * rr * 0.7, side * R(0.82) * 0.92, rr < 0.004 ? [3, 2.4, 1.2] : [1.6, 1.0, 0.5], 0.0019, 0.82, 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
  g.setAttribute('aC', new THREE.BufferAttribute(new Float32Array(cols), 3));
  g.setAttribute('aW', new THREE.BufferAttribute(new Float32Array(dat), 4));
  const m = mat(`
    attribute vec3 aC; attribute vec4 aW;
    uniform float uAlpha; uniform float uScaleW;
    varying vec3 vC; varying float vA;
    void main(){
      vec3 p = position; float u = aW.x;
      float tw = pow(1.0 - u, 2.2);
      float sw = sin(uTime*0.9 - u*4.5);
      p.y += sw*tw*0.06;
      if(abs(aW.w) > 0.5 && abs(aW.w) < 1.5){ p.y += sin(uTime*0.7)*abs(p.z)*0.35; }
      if(aW.w > 1.5 && aW.w < 2.5){ p.y += sin(uTime*0.9 - 0.2)*0.07 + sin(uTime*0.9)*abs(p.x + 0.5)*0.6; }
      vec4 mv = modelViewMatrix*vec4(p, 1.0);
      gl_Position = projectionMatrix*mv;
      float twinkle = 0.65 + 0.35*sin(uTime*(2.0 + aW.y*4.0) + aW.y*60.0);
      gl_PointSize = clamp(aW.z*uScaleW*uPx/max(-mv.z, 0.1), 0.0, 28.0);
      vC = aC*twinkle*(aW.w > 2.5 ? 1.1 + 0.4*sin(uTime*2.0) : 0.42); vA = uAlpha*smoothstep(30.0, 250.0, -mv.z)*clamp(2600.0/max(-mv.z, 1.0), 0.18, 1.0);
    }`, `
    varying vec3 vC; varying float vA;
    void main(){ vec2 c = gl_PointCoord - 0.5; float r = dot(c, c)*4.0; if(r > 1.0) discard; gl_FragColor = vec4(vC*exp(-r*3.0)*vA, 1.0); }`,
    { uAlpha: { value: 0 }, uScaleW: { value: 2600 } }, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts3 = new THREE.Points(g, m); pts3.frustumCulled = false; pts3.renderOrder = 25; pts3.scale.setScalar(2600); pts3.visible = false; scene.add(pts3);
  return pts3;
}
whale = buildWhale();
const F = { started: false, camStart: new V3(), lookStart: new V3(), C: new V3(), C0: new V3(), n: new V3(), right: new V3(), up: new V3(), P0: new V3(), P1: new V3(), P2: new V3(), calls: 0, texts: 0, orbit: new V3() };
function bez(a, b, c, t, out) { const it = 1 - t; return out.copy(a).multiplyScalar(it * it).addScaledVector(b, 2 * it * t).addScaledVector(c, t * t); }
function startFinale() {
  state = 'finale'; stateT = 0; F.started = true;
  F.camStart.copy(camera.position); F.lookStart.copy(camLook);
  sound.silenceHums();
  showHint('', 0.01); hintEl.classList.remove('show');
  $('hud').classList.remove('on'); document.body.classList.remove('playing');
  // Endgültige Lage des Spielers auf der Kugel (zum Ausrichten von Sonne & Wal)
  const r = Math.hypot(P.pos.x, P.pos.z), a = r * KMAX;
  const dir = r > 1e-3 ? new THREE.Vector2(P.pos.x / r, P.pos.z / r) : new THREE.Vector2(1, 0);
  F.n.set(dir.x * Math.sin(a), Math.cos(a), dir.y * Math.sin(a)).normalize();
  const helper = Math.abs(F.n.y) < 0.9 ? new V3(0, 1, 0) : new V3(1, 0, 0);
  F.right.crossVectors(F.n, helper).normalize(); F.up.crossVectors(F.right, F.n).normalize();
  sunTarget.copy(F.n).multiplyScalar(0.25).addScaledVector(F.right, -0.9).addScaledVector(F.up, 0.35).normalize();
}
const story1 = $('s1'), story2 = $('s2');
function updateFinale(dt) {
  const t = stateT;
  const e = ss(4, 17, t);
  U.uFoldK.value = KMAX * e * e * (1.2 - 0.2 * e);
  U.uFogAmt.value = 1 - ss(4, 11, t);
  U.uSpace.value = ss(6, 14, t);
  U.uAurora.value *= 1 - ss(5, 10, t);
  U.uNight.value = Math.max(U.uNight.value, ss(8, 14, t));
  finalPass.uniforms.uBars.value = ss(2, 6, t);
  finalPass.uniforms.uFade.value = ss(54, 58, t);
  if (t < 4.0) finalPass.uniforms.uWhite.value = Math.max(finalPass.uniforms.uWhite.value, ss(2.6, 3.4, t) * (1 - ss(3.4, 4.2, t)) * 0.3);
  const R = U.uFoldK.value > 1e-9 ? 1 / U.uFoldK.value : 1e9;
  F.C0.set(0, -R, 0);
  F.C.copy(F.C0).add(U.uShift.value);
  // Kamera: steigt auf, während sich die Welt zur Kugel krümmt
  const altE = Math.pow(ss(2.5, 19, t), 1.6);
  const alt = lerp(F.camStart.y - P.pos.y + 6, 1150, altE);
  const behind = tmpV.copy(F.camStart).sub(P.pos); behind.y = 0; if (behind.lengthSq() < 1) behind.set(0, 0, 1); behind.normalize().multiplyScalar(lerp(8, 40, altE));
  const camFlat = new V3(P.pos.x + behind.x, P.pos.y + alt, P.pos.z + behind.z);
  const cp = cpuFold(camFlat.x, camFlat.y, camFlat.z, new V3());
  const playerF = cpuFold(P.pos.x, P.pos.y, P.pos.z, new V3());
  // Ab 17 s: langsamer Orbit
  if (t > 17) {
    if (!F.orbitSet) { F.orbitSet = true; F.orbit.copy(cp).sub(F.C0); }
    const ang = (t - 17) * 0.035;
    const off = F.orbit.clone().applyAxisAngle(F.up, ang);
    const pull = 1 + ss(36, 54, t) * 0.3;
    cp.copy(F.C0).addScaledVector(off, pull);
  }
  camera.position.copy(cp);
  const w = ss(6, 15, t);
  const d1 = tmpV.copy(playerF).sub(cp).normalize(), d2 = tmpV2.copy(F.C).sub(cp).normalize();
  const look = new V3().copy(d1).lerp(d2, w).normalize();
  // Wal
  const wt = (t - 20) / 30;
  if (t > 19 && wt < 1.15) {
    if (!F.whaleSet) {
      F.whaleSet = true; whale.visible = true;
      const cd = new V3().copy(camera.position).sub(F.C).normalize();
      const rt = new V3().crossVectors(cd, F.up).normalize(), upv = new V3().crossVectors(rt, cd).normalize();
      F.wr = rt; F.wu = upv; F.wc = cd;
      const D = camera.position.distanceTo(F.C);
      F.P0.copy(F.C).addScaledVector(cd, -3600).addScaledVector(rt, -6800).addScaledVector(upv, -1100);
      const mid = new V3().copy(F.C).addScaledVector(cd, D * 0.4).addScaledVector(upv, D * 0.16).addScaledVector(rt, -350);
      F.P2.copy(F.C).addScaledVector(cd, D * 1.4).addScaledVector(rt, 6800).addScaledVector(upv, 1500);
      F.P1.copy(mid).multiplyScalar(2).addScaledVector(F.P0, -0.5).addScaledVector(F.P2, -0.5);
    }
    const s = clamp(wt, 0, 1.15);
    const wp = bez(F.P0, F.P1, F.P2, s, new V3());
    const tan = bez(F.P0, F.P1, F.P2, Math.min(s + 0.01, 1.2), new V3()).sub(wp).normalize();
    whale.position.copy(wp);
    whale.quaternion.setFromUnitVectors(new V3(1, 0, 0), tan);
    const rollQ = new THREE.Quaternion().setFromAxisAngle(tan, Math.sin(t * 0.3) * 0.15);
    whale.quaternion.premultiply(rollQ);
    whale.material.uniforms.uAlpha.value = ss(19, 24, t) * (1 - ss(46, 52, t));
    // Kamera folgt dem Blick des Wals ein Stück
    const head = new V3(0.35, 0, 0).applyQuaternion(whale.quaternion).multiplyScalar(2600).add(wp);
    const toHead = head.sub(camera.position).normalize();
    look.lerp(toHead, ss(22, 31, t) * 0.42 * (1 - ss(35, 43, t))).normalize();
    // Die Welt folgt dem Wal
    if (t > 37) {
      const tail = bez(F.P0, F.P1, F.P2, clamp(s - 0.18, 0, 1), new V3());
      const k = ss(37, 54, t);
      U.uShift.value.copy(new V3().subVectors(tail, F.C0).multiplyScalar(k * 0.85));
    }
  }
  camera.up.set(0, 1, 0);
  if (t > 6) camera.up.lerp(F.up, ss(6, 14, t)).normalize();
  camera.lookAt(new V3().copy(camera.position).add(look));
  if (camera.fov !== 60) { camera.fov = lerp(camera.fov, 60, 1 - Math.exp(-dt)); camera.updateProjectionMatrix(); updatePx(); }
  camera.far = 40000; camera.near = t > 10 ? 3 : 0.3; camera.updateProjectionMatrix();
  // Sternenregen der Strahlen
  stones.forEach(s => { s.beam.scale.y = lerp(900, 380, ss(6, 16, t)); });
  // Klang-Dramaturgie
  if (sound.ok) {
    if (t > 3 && !F.swell) { F.swell = true; sound.choir(sound.ctx.currentTime, [38, 50, 57, 62, 66, 69, 74], 12, 0.6); sound.boom(sound.ctx.currentTime + 0.5, 0.9, 60); sound.whoosh(sound.ctx.currentTime, 10, 80, 3000, 0.15); sound.setReverb(1.1); }
    if (t > 17 && !F.quiet) { F.quiet = true; sound.layers = 0; }
    if (F.calls === 0 && t > 20) { F.calls++; sound.whale(sound.ctx.currentTime, 110, 6.5, 0.5); }
    if (F.calls === 1 && t > 28) { F.calls++; sound.whale(sound.ctx.currentTime, 82, 8, 0.9); sound.boom(sound.ctx.currentTime, 0.5, 45); }
    if (F.calls === 2 && t > 38) { F.calls++; sound.whale(sound.ctx.currentTime, 130, 7, 0.6); }
    if (F.calls === 3 && t > 46) { F.calls++; [62, 66, 69, 74, 78].forEach((n, k) => sound.bell(sound.ctx.currentTime + k * 0.4, mtof(n), 0.08, 0, 5)); }
    if (t > 53 && !F.fade) { F.fade = true; sound.fadeOut(5); }
  }
  // Text
  if (F.texts === 0 && t > 40) { F.texts++; story1.textContent = 'Du hast eine Welt geweckt.'; story1.classList.add('show'); }
  if (F.texts === 1 && t > 44.5) { F.texts++; story2.textContent = 'Sie war nur ein Funke im Lied eines Wals.'; story2.classList.add('show'); }
  if (F.texts === 2 && t > 52) { F.texts++; story1.classList.remove('show'); story2.classList.remove('show'); }
  if (t > 58 && state === 'finale') { state = 'end'; $('end').classList.add('show'); $('endSeed').textContent = 'Dein Traum: Nr. ' + SEED; }
}

/* =====================================================================
   15. Hauptschleife
   ===================================================================== */
function revealAt(t) { return 1100 * Math.pow(clamp((t - 0.3) / 6.7, 0, 1), 1.25); }
function updatePx() { U.uPx.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)); }
function resize() {
  renderer.setSize(innerWidth, innerHeight); composer.setPixelRatio(PR); composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); updatePx();
  finalPass.uniforms.uRes.value.set(renderer.domElement.width, renderer.domElement.height);
}
addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { if (!sound.ok) return; if (document.hidden) sound.ctx.suspend(); else sound.ctx.resume(); });

let perfAcc = 0, perfN = 0, perfTimer = 0, perfStable = 0;
function adaptQuality(dt) {
  perfAcc += dt; perfN++; perfTimer += dt;
  if (perfTimer < 1.5) return;
  const fps = perfN / perfAcc; perfAcc = 0; perfN = 0; perfTimer = 0;
  if (fps < 48 && PR > 0.55) { PR = Math.max(0.55, PR - 0.15); resize(); perfStable = 0; }
  else if (fps > 58) { perfStable++; if (perfStable > 4 && PR < Math.min(window.devicePixelRatio || 1, QUALITY.maxPR) - 0.01) { PR = Math.min(PR + 0.1, QUALITY.maxPR); resize(); perfStable = 0; } }
  window.__fps = fps;
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05); last = now;
  step(dt);
  composer.render();
  adaptQuality(dt);
}
function step(dt) {
  T += dt; stateT += dt; U.uTime.value = T; finalPass.uniforms.uTime.value = T;
  if (state === 'title') { dayPhase = 0.02; U.uRevealR.value = 0; }
  if (state === 'intro') {
    const t = stateT;
    U.uRevealR.value = revealAt(t);
    dayPhase = lerp(0.02, 0.285, ss(0, 6.5, t));
    if (t > 0.3 && !F.introMsg) { F.introMsg = true; }
    if (t > 3.2 && !F.introMsg2) { F.introMsg2 = true; showMsg('Erwecke die sieben Klangsteine', 'Folge dem Summen. Fliege nah an einen Stein heran.', 5.5); $('hud').classList.add('on'); }
    if (t > 5.5) {
      state = 'play'; stateT = 0; document.body.classList.add('playing');
      showHint(isTouch ? '<b>Linker Daumen</b> fliegen · <b>rechts wischen</b> umsehen · <b>tippen</b> Lichtpuls'
        : '<b>W A S D</b> fliegen · <b>Maus ziehen</b> umsehen · <b>Shift</b> Turbo · <b>Leertaste / Klick</b> Lichtpuls · <b>Q / E</b> runter / hoch', 12);
    }
  }
  if (state === 'play') {
    if (finaleT < 0) dayPhase = (dayPhase + dt / 240) % 1;
    U.uRevealR.value = Math.max(U.uRevealR.value, revealAt(stateT + 5.5));
    if (U.uRevealR.value > 1090) U.uRevealR.value = 1e5;
    if (!hadPulse && awakeCount === 0 && stateT > 40 && hintTimer <= 0 && !F.pulseHint) { F.pulseHint = true; showHint('Tipp: <b>' + (isTouch ? 'Tippe auf den Bildschirm' : 'Drücke die Leertaste') + '</b> für einen Lichtpuls – er verrät dir, wo die Steine schlafen.', 9); }
    if (awakeCount > 0 && awakeCount < 7 && T - lastAwakeT > 75 && hintTimer <= 0) { lastAwakeT = T; showHint('Hörst du das Summen? Mit einem <b>Lichtpuls</b> antworten die schlafenden Steine.', 7); }
    if (U.uNight.value > 0.7 && !nightNotified) { nightNotified = true; showMsg('', 'Die Nacht bricht an – die Welt beginnt zu leuchten.', 4); }
    if (U.uNight.value < 0.2) nightNotified = false;
    if (finaleT >= 0 && T >= finaleT) startFinale();
  }
  updateWeather(dt);
  updatePlayer(dt);
  updateCamera(dt);
  if (state === 'finale' || state === 'end') updateFinale(dt);
  updateSky(dt);
  updateStones(dt);
  updatePulses(dt);
  // Lichtgeist
  const bob = Math.sin(T * 2.2) * 0.15;
  cpuFold(P.pos.x, P.pos.y + bob, P.pos.z, wisp.position);
  wisp.userData.motes.forEach((m, k) => { const a = T * (2.2 + k * 0.6) + k * 2.1; m.position.set(Math.cos(a) * 0.9, Math.sin(a * 1.3) * 0.5, Math.sin(a) * 0.9); });
  wisp.userData.halo.scale.setScalar(2.8 + Math.sin(T * 3) * 0.25);
  U.uPlayer.value.copy(wisp.position);
  U.uPlayerCol.value.setRGB(0.55, 0.88, 1.0);
  grassMat.uniforms.uGrassC.value.set(camera.position.x, camera.position.z);
  fireflyMat.uniforms.uFF.value = state === 'finale' || state === 'end' ? Math.max(0, 1 - stateT / 4) : 1;
  grassMat.uniforms.uGrassOn.value = state === 'finale' || state === 'end' ? Math.max(0, 1 - stateT / 3) : 1;
  sparks.flush();
  // HUD
  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) msgEl.classList.remove('show'); }
  if (hintTimer > 0) { hintTimer -= dt; if (hintTimer <= 0) hintEl.classList.remove('show'); }
  updateMarkers();
  // Post
  const fu = finalPass.uniforms; fu.uWhite.value *= Math.exp(-dt * 2.2);
  fu.uAberr.value = 0.002 + Math.min(P.speed, 80) * 0.00012 + shake * 0.004;
  bloom.strength = 0.7 + (state === 'finale' ? 0.35 * ss(3, 12, stateT) : 0);
  // Himmel-Matrix
  camera.updateMatrixWorld();
  skyMat.uniforms.uInvVP.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
  // Klang
  sound.update(dt, { fwd: camera.getWorldDirection(tmpV), speed: P.speed, alt: Math.max(0, P.pos.y - Math.max(heightAt(P.pos.x, P.pos.z), 0)), wind: W.wind, rain: W.rain, splash: P.splash || 0, night: U.uNight.value, finale: state === 'finale' || state === 'end', quiet: state === 'end' || (state === 'finale' && stateT > 17) });
}

/* ---------- Start vorbereiten ---------- */
resize();
updateSky(0);
updateCamera(0);
camera.updateMatrixWorld();
skyMat.uniforms.uInvVP.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
whale.visible = true; rainMesh.visible = true;
renderer.compile(scene, camera);
whale.visible = false; rainMesh.visible = false;
requestAnimationFrame(frame);
setTimeout(() => { ready = true; window.__lumenReady = true; const b = $('startBtn'); b.disabled = false; b.textContent = 'ERWACHEN'; }, 300);
// Ein Klick/Tipp irgendwo auf den Startbildschirm startet ebenfalls
$('title').addEventListener('pointerup', () => { if (ready) startGame(); });

// Testhilfe: #finale springt direkt zum Ende
if (DEBUG_FINALE) {
  setTimeout(() => { startGame(); setTimeout(() => { state = 'play'; stateT = 10; U.uRevealR.value = 1e5; stones.forEach(s => { if (!s.awake) awaken(s); }); }, 600); }, 500);
}
window.LUMEN = { THREE, U, P, stones, scene, terrain, waterMat, skyMat, sound, get state() { return state; }, set state(v) { state = v; }, get stateT() { return stateT; }, set stateT(v) { stateT = v; }, step, startGame, awaken, triggerPulse, W, renderer, camera, composer, setDay: v => dayPhase = v, get dayPhase() { return dayPhase; }, SEED, START, stonePos, heightAt, get PR() { return PR; } };
