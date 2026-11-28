// Procedural graphics: textures, sky + image-based lighting, terrain splat shader,
// instanced grass with wind, water. Everything is generated at load time (no asset files).
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mulberry32 } from './util.js';

export const QUALITY = (() => {
  const mobile = matchMedia('(pointer: coarse)').matches;
  const q = new URLSearchParams(location.search).get('q');
  const level = q ? Number(q) : mobile ? 1 : 2;
  return {
    level,
    mobile,
    // starting resolution; the game lowers/raises it automatically to hold the frame rate
    pixelRatio: Math.min(devicePixelRatio, level >= 2 ? 1.5 : level === 1 ? 1.25 : 1),
    maxPixelRatio: Math.min(devicePixelRatio, level >= 2 ? 2 : 1.5),
    grass: level >= 2 ? 45000 : level === 1 ? 20000 : 0,
    grassRange: level >= 2 ? 55 : 38,
    shadowSize: level >= 2 ? 2048 : 1024,
    shadows: level >= 1,
    antialias: level >= 2,
  };
})();

// ---------- tileable noise for textures ----------
class TileNoise {
  constructor(seed, period) {
    const r = mulberry32(seed);
    this.P = period;
    this.v = new Float32Array(period * period).map(() => r());
  }
  at(i, j) { const P = this.P; return this.v[((i % P + P) % P) * P + ((j % P + P) % P)]; }
  sample(x, y) {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
    const a = this.at(j, i), b = this.at(j, i + 1), c = this.at(j + 1, i), d = this.at(j + 1, i + 1);
    return (a * (1 - u) + b * u) * (1 - w) + (c * (1 - u) + d * u) * w;
  }
}
function fbm(noises, x, y, size) {
  let s = 0, amp = 0.5, norm = 0;
  for (const n of noises) { s += n.sample((x / size) * n.P, (y / size) * n.P) * amp; norm += amp; amp *= 0.55; }
  return s / norm;
}

function canvasTexture(size, paint, { srgb = true, repeat = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  paint(img.data, size, ctx);
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function smoothstep01(t) { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); }
function octaves(seed, periods) { return periods.map((p, k) => new TileNoise(seed + k * 17, p)); }

export function makeTextures() {
  const S = 256;
  const grassN = octaves(11, [4, 8, 16, 32, 64]);
  const rockN = octaves(23, [4, 8, 16, 32, 64, 128]);
  const dirtN = octaves(37, [8, 16, 32, 64, 128]);
  const sandN = octaves(51, [8, 32, 128]);
  const rnd = mulberry32(99);

  const grass = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = fbm(grassN, x, y, s), k = (y * s + x) * 4;
      const fine = grassN[4].sample(x / s * 64, y / s * 64);
      d[k] = 58 + n * 50 + fine * 25; d[k + 1] = 82 + n * 55 + fine * 30; d[k + 2] = 34 + n * 20; d[k + 3] = 255;
    }
    // blade strokes
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * s, y = rnd() * s, l = 2 + rnd() * 5, a = -Math.PI / 2 + (rnd() - 0.5) * 0.9;
      const br = 0.75 + rnd() * 0.6;
      for (let t = 0; t < l; t++) {
        const px = Math.floor(x + Math.cos(a) * t + s) % s, py = Math.floor(y + Math.sin(a) * t + s) % s, k = (py * s + px) * 4;
        d[k] = Math.min(255, d[k] * br); d[k + 1] = Math.min(255, d[k + 1] * br * 1.05); d[k + 2] = Math.min(255, d[k + 2] * br);
      }
    }
  });

  const rock = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = fbm(rockN, x, y, s), k = (y * s + x) * 4;
      const ridge = 1 - Math.abs(rockN[2].sample(x / s * 16, y / s * 16) * 2 - 1);
      const crack = 1 - smoothstep01((ridge - 0.9) / 0.08) * 0.35;
      const v = (62 + n * 80) * crack;
      d[k] = v * 1.05; d[k + 1] = v * 0.99; d[k + 2] = v * 0.9; d[k + 3] = 255;
    }
  });

  const dirt = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = fbm(dirtN, x, y, s), k = (y * s + x) * 4;
      d[k] = 92 + n * 70; d[k + 1] = 74 + n * 55; d[k + 2] = 52 + n * 38; d[k + 3] = 255;
    }
    for (let i = 0; i < 500; i++) { // pebbles
      const x = Math.floor(rnd() * s), y = Math.floor(rnd() * s), r = 1 + rnd() * 2, g = 120 + rnd() * 70;
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (a * a + b * b <= r * r) {
        const k = (((y + b + s) % s) * s + ((x + a + s) % s)) * 4; d[k] = g; d[k + 1] = g * 0.95; d[k + 2] = g * 0.88;
      }
    }
  });

  const sand = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = fbm(sandN, x, y, s), k = (y * s + x) * 4, g = rnd() * 18;
      d[k] = 170 + n * 50 + g; d[k + 1] = 150 + n * 45 + g; d[k + 2] = 110 + n * 35 + g; d[k + 3] = 255;
    }
  });

  const wood = canvasTexture(128, (d, s) => {
    const n = octaves(61, [4, 16, 64]);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, grain = Math.sin((x + n[1].sample(x / s * 16, y / s * 16) * 12) * 0.9) * 0.5 + 0.5;
      const plank = (y % 32) < 2 || (x % 64) < 2 ? 0.45 : 1;
      const v = (0.65 + grain * 0.25 + fbm(n, x, y, s) * 0.2) * plank;
      d[k] = 128 * v; d[k + 1] = 96 * v; d[k + 2] = 60 * v; d[k + 3] = 255;
    }
  });

  const concrete = canvasTexture(128, (d, s) => {
    const n = octaves(71, [8, 32, 64, 128]);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, v = 105 + fbm(n, x, y, s) * 55 - (x % 64 < 1 ? 40 : 0) - (rnd() < 0.03 ? 30 : 0) - (y > s * 0.85 ? 18 : 0);
      d[k] = v; d[k + 1] = v * 0.98; d[k + 2] = v * 0.94; d[k + 3] = 255;
    }
  });

  const bark = canvasTexture(64, (d, s) => {
    const n = octaves(81, [4, 16, 32]);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, v = 0.5 + 0.5 * Math.sin(x * 0.8 + n[1].sample(x / s * 16, y / s * 16) * 6) * fbm(n, x, y, s);
      d[k] = 90 * v; d[k + 1] = 66 * v; d[k + 2] = 46 * v; d[k + 3] = 255;
    }
  });

  // water normal map (tileable)
  const waterN = octaves(91, [8, 16, 32]);
  const waterNormal = canvasTexture(256, (d, s) => {
    const h = (x, y) => fbm(waterN, x, y, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4;
      const dx = (h(x + 1, y) - h(x - 1 + s, y)) * 6, dy = (h(x, y + 1) - h(x, y - 1 + s)) * 6;
      const l = Math.hypot(dx, dy, 1);
      d[k] = (-dx / l * 0.5 + 0.5) * 255; d[k + 1] = (-dy / l * 0.5 + 0.5) * 255; d[k + 2] = (1 / l * 0.5 + 0.5) * 255; d[k + 3] = 255;
    }
  }, { srgb: false });

  return { grass, rock, dirt, sand, wood, concrete, bark, waterNormal };
}

// ---------- sky + lighting ----------
export function setupSky(scene, renderer, sunDir) {
  const sky = new Sky();
  sky.scale.setScalar(900);
  const u = sky.material.uniforms;
  u.turbidity.value = 2.5;
  u.rayleigh.value = 2.2;
  u.mieCoefficient.value = 0.005;
  u.mieDirectionalG.value = 0.85;
  u.sunPosition.value.copy(sunDir).multiplyScalar(450);
  scene.add(sky);

  // Image based lighting from the sky
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const sky2 = new Sky();
  sky2.scale.setScalar(900);
  Object.assign(sky2.material.uniforms.sunPosition.value, u.sunPosition.value);
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) sky2.material.uniforms[k].value = u[k].value;
  envScene.add(sky2);
  const env = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
  scene.environment = env;
  pmrem.dispose();
  return { sky, env };
}

// ---------- terrain material ----------
export function terrainMaterial(tex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tGrass: { value: tex.grass }, tRock: { value: tex.rock }, tDirt: { value: tex.dirt }, tSand: { value: tex.sand } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSplat = splat;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tGrass, tRock, tDirt, tSand;\nvarying vec4 vSplat;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <map_fragment>', `
        vec2 uvA = vWPos.xz * 0.28;
        vec2 uvB = vWPos.xz * 0.061 + 0.37;
        float macro = texture2D(tDirt, vWPos.xz * 0.013).r;
        vec3 cg = mix(texture2D(tGrass, uvA).rgb, texture2D(tGrass, uvB).rgb, 0.35);
        vec3 cd = mix(texture2D(tDirt, uvA).rgb, texture2D(tDirt, uvB).rgb, 0.3);
        vec3 cs = texture2D(tSand, uvA * 0.8).rgb;
        vec3 tn = abs(normalize(vWNrm)); tn = pow(tn, vec3(4.0)); tn /= (tn.x + tn.y + tn.z);
        vec3 cr = texture2D(tRock, vWPos.zy * 0.16).rgb * tn.x + texture2D(tRock, vWPos.xz * 0.16).rgb * tn.y + texture2D(tRock, vWPos.xy * 0.16).rgb * tn.z;
        vec4 w = vSplat / max(0.001, vSplat.x + vSplat.y + vSplat.z + vSplat.w);
        vec3 terr = cg * w.x + cd * w.y + cs * w.z + cr * w.w;
        diffuseColor.rgb *= terr * (0.8 + macro * 0.45);
      `);
  };
  return mat;
}

// ---------- grass ----------
export function makeGrass(terrain, count, isGrassAt) {
  if (!count) return null;
  // one clump = 5 curved blades
  const pos = [], col = [], idx = [];
  const r = mulberry32(5);
  for (let b = 0; b < 4; b++) {
    const a = r() * Math.PI, ox = (r() - 0.5) * 0.25, oz = (r() - 0.5) * 0.25;
    const h = 0.2 + r() * 0.25, w = 0.025 + r() * 0.015, lean = (r() - 0.5) * 0.2;
    const base = pos.length / 3;
    const segs = 2;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, ww = w * (1 - t * 0.9);
      const cx = ox + Math.cos(a + 1.57) * lean * t * t, cz = oz + Math.sin(a + 1.57) * lean * t * t;
      pos.push(cx + Math.cos(a) * ww, h * t, cz + Math.sin(a) * ww, cx - Math.cos(a) * ww, h * t, cz - Math.sin(a) * ww);
      const c = 0.35 + t * 0.65;
      col.push(c, c, c, c, c, c);
    }
    for (let s = 0; s < segs; s++) { const k = base + s * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // normals pointing up look better for grass lighting
  const n = geo.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);

  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = instanceMatrix[3].xyz;
        float sway = sin(uTime * 1.7 + ip.x * 0.35 + ip.z * 0.21) * 0.6 + sin(uTime * 3.1 + ip.x * 1.3) * 0.25;
        transformed.x += sway * position.y * position.y * 0.45;
        transformed.z += sway * position.y * position.y * 0.25;`);
    // light grass as if its normal points up, from both sides (avoids black back faces)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      'float faceDirection = 1.0;\nvec3 normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);\nvec3 nonPerturbedNormal = normal;');
  };

  // Split into chunks so off-screen and far-away grass is skipped entirely.
  const CH = 16, N = Math.ceil(128 / CH);
  const buckets = Array.from({ length: N * N }, () => []);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  let placed = 0, tries = 0;
  while (placed < count && tries++ < count * 6) {
    const x = (r() * 2 - 1) * 64, z = (r() * 2 - 1) * 64;
    const g = isGrassAt(x, z);
    if (g < 0.5 || r() > g) continue;
    p.set(x, terrain.heightAt(x, z) - 0.02, z);
    q.setFromAxisAngle(up, r() * Math.PI * 2);
    const sc = 0.6 + r() * 0.6;
    s.set(sc, sc * (0.8 + r() * 0.6), sc);
    c.setRGB(0.32 + r() * 0.12, 0.45 + r() * 0.15, 0.17 + r() * 0.06);
    const bi = Math.min(N - 1, Math.floor((z + 64) / CH)) * N + Math.min(N - 1, Math.floor((x + 64) / CH));
    buckets[bi].push([m.compose(p, q, s).clone(), c.clone()]);
    placed++;
  }
  const group = new THREE.Group();
  group.userData.uniforms = uniforms;
  group.userData.chunks = [];
  buckets.forEach((list, bi) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([mm, cc], i) => { im.setMatrixAt(i, mm); im.setColorAt(i, cc); });
    im.computeBoundingSphere();
    im.boundingSphere.radius += 1;
    im.frustumCulled = true;
    im.receiveShadow = false;
    im.userData.center = new THREE.Vector3(-64 + ((bi % N) + 0.5) * CH, 0, -64 + (Math.floor(bi / N) + 0.5) * CH);
    group.add(im);
    group.userData.chunks.push(im);
  });
  // hide chunks beyond the given range (call every frame with the camera position)
  group.userData.cull = (camPos, range) => {
    const lim = (range + CH * 0.71) ** 2;
    for (const ch of group.userData.chunks) {
      const dx = ch.userData.center.x - camPos.x, dz = ch.userData.center.z - camPos.z;
      ch.visible = dx * dx + dz * dz < lim;
    }
  };
  return group;
}

// ---------- water ----------
export function waterMaterial(tex) {
  tex.waterNormal.repeat.set(10, 10);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d4a5a, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.82,
    normalMap: tex.waterNormal, normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 1.2,
  });
  return mat;
}
