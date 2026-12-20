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

// Tileable Voronoi cells on the unit square: distance to the nearest and second nearest
// feature point plus the id of the nearest cell (for per-slab tint and height).
function tileCells(seed, P, Q = P) {
  const r = mulberry32(seed), pts = new Float32Array(P * Q * 2);
  for (let i = 0; i < pts.length; i++) pts[i] = r();
  return (u, v) => {
    const x = u * P, y = v * Q, ci = Math.floor(x), cj = Math.floor(y);
    let f1 = 9, f2 = 9, id = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ci + di, j = cj + dj, wi = ((i % P) + P) % P, wj = ((j % Q) + Q) % Q, k = (wj * P + wi) * 2;
      const dx = i + pts[k] - x, dy = j + pts[k + 1] - y, d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) { f2 = f1; f1 = d; id = wj * P + wi; } else if (d < f2) f2 = d;
    }
    return [f1, f2, id];
  };
}

// Fractured rock: slabs separated by cracks, finer fissures, faint strata, mineral grain
// and (outside the desert) a little lichen. Returns colour + a normal map from the same heights.
function rockTextures(G, rockN) {
  const S = QUALITY.level >= 2 ? 512 : 256;
  // slabs are wider than tall (bedding planes); only some cell borders become open cracks
  const big = tileCells(131, 4, 7), small = tileCells(137, 11, 16);
  const r = mulberry32(141), slab = Float32Array.from({ length: 28 }, () => r()), chip = Float32Array.from({ length: 176 }, () => r());
  const H = new Float32Array(S * S), A = new Float32Array(S * S), L = new Float32Array(S * S);
  const lichen = G.grass.blades ? 1 : G.grass.sparkle ? 0.4 : 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = fbm(rockN, x, y, S);
    const wu = (rockN[1].sample(u * 8, v * 8) - 0.5) * 0.09 + (rockN[3].sample(u * 32, v * 32) - 0.5) * 0.012;
    const wv = (rockN[2].sample(u * 16 + 5, v * 16) - 0.5) * 0.07 + (rockN[4].sample(u * 64, v * 64 + 9) - 0.5) * 0.008;
    const [b1, b2, bid] = big(u + wu, v + wv);
    const [s1, s2, sid] = small(u + wu * 1.4, v + wv);
    const open = smoothstep01((rockN[1].sample(u * 8 + 3, v * 8 + 1) - 0.38) / 0.12); // which borders are open cracks
    const width = 0.025 + rockN[3].sample(u * 32, v * 32) * 0.05;
    const crack = 1 - (1 - smoothstep01((b2 - b1) / width)) * open;      // 0 inside a crack
    const fissure = 1 - (1 - smoothstep01((s2 - s1) / 0.02)) * smoothstep01((rockN[2].sample(u * 16, v * 16 + 3) - 0.45) / 0.1) * 0.6;
    const strata = Math.sin((v * 26 + n * 4 + wu * 20) * Math.PI) * 0.5 + 0.5;
    const grain = r();
    // height: slightly tilted slabs, rounded towards their borders, cut by cracks and fissures
    const ku = (bid % 3) - 1, kv = ((bid >> 2) % 3) - 1; // each slab tilts its own way (tileable)
    const slabH = 0.55 + slab[bid] * 0.25 + Math.sin(2 * Math.PI * (u * ku + v * kv) + slab[bid] * 6) * 0.08;
    const edge = 0.5 + 0.5 * smoothstep01((b2 - b1) / 0.12);
    H[i] = (slabH * (open * edge + (1 - open)) + n * 0.7) * (0.25 + 0.75 * crack) * (0.8 + 0.2 * fissure) + grain * 0.03 + strata * 0.05;
    // albedo brightness 0..1
    let a = 0.4 + (n - 0.5) * 0.55 + (slab[bid] - 0.5) * 0.12 + (chip[sid] - 0.5) * 0.05 + (strata - 0.5) * 0.07;
    a *= 0.35 + 0.65 * crack;                                  // dark cracks
    a *= 0.6 + 0.4 * fissure;
    if (grain > 0.985) a += 0.2; else if (grain < 0.02) a -= 0.1; // quartz / dark mineral grains
    A[i] = a;
    const lp = rockN[3].sample(u * 32, v * 32) * 0.45 + rockN[1].sample(u * 8, v * 8) * 0.55;
    L[i] = lichen * smoothstep01((lp - 0.66) / 0.06) * crack * (0.5 + 0.5 * rockN[5].sample(u * 128, v * 128));
  }
  const rock = canvasTexture(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const a = Math.max(0.05, A[i]) * 255 * 0.92, k = i * 4, l = L[i];
      // lichen: pale yellow-green crust in Grünland, grey-blue in Winter
      const lc = G.grass.sparkle ? [170, 180, 182] : [128, 132, 86];
      for (let c = 0; c < 3; c++) d[k + c] = Math.min(255, a * G.rock[c] * (1 - l) + lc[c] * (0.55 + A[i] * 0.5) * l);
      d[k + 3] = 255;
    }
  });
  const rockNormal = canvasTexture(S, (d, s) => {
    const h = (x, y) => H[((y + s) % s) * s + ((x + s) % s)], strength = s / 64;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1), k = (y * s + x) * 4;
      d[k] = (-dx / l * 0.5 + 0.5) * 255; d[k + 1] = (dy / l * 0.5 + 0.5) * 255; d[k + 2] = (1 / l * 0.5 + 0.5) * 255; d[k + 3] = 255;
    }
  }, { srgb: false });
  return { rock, rockNormal };
}

export function makeTextures(world) {
  const S = 256;
  const G = world.ground;
  const grassN = octaves(11, [4, 8, 16, 32, 64]);
  const rockN = octaves(23, [4, 8, 16, 32, 64, 128]);
  const dirtN = octaves(37, [8, 16, 32, 64, 128]);
  const sandN = octaves(51, [8, 32, 128]);
  const rnd = mulberry32(99);

  // "grass" is the main ground layer: meadow, dunes or snow depending on the world
  const grass = canvasTexture(S, (d, s) => {
    const g = G.grass;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = fbm(grassN, x, y, s), k = (y * s + x) * 4;
      const fine = grassN[4].sample(x / s * 64, y / s * 64);
      let r = 1;
      if (g.ripples) r = 0.9 + 0.1 * Math.sin((y + grassN[1].sample(x / s * 8, y / s * 8) * 40) * 0.39); // wind ripples in sand
      for (let c = 0; c < 3; c++) d[k + c] = (g.base[c] + n * g.n[c] + fine * g.fine[c]) * r;
      if (g.sparkle && rnd() < 0.004) d[k] = d[k + 1] = d[k + 2] = 255;
      d[k + 3] = 255;
    }
    if (g.blades) for (let i = 0; i < 2600; i++) {
      const x = rnd() * s, y = rnd() * s, l = 2 + rnd() * 5, a = -Math.PI / 2 + (rnd() - 0.5) * 0.9;
      const br = 0.75 + rnd() * 0.6;
      for (let t = 0; t < l; t++) {
        const px = Math.floor(x + Math.cos(a) * t + s) % s, py = Math.floor(y + Math.sin(a) * t + s) % s, k = (py * s + px) * 4;
        d[k] = Math.min(255, d[k] * br); d[k + 1] = Math.min(255, d[k + 1] * br * 1.05); d[k + 2] = Math.min(255, d[k + 2] * br);
      }
    }
  });

  const { rock, rockNormal } = rockTextures(world.ground, rockN);

  const dirt = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const n = fbm(dirtN, x, y, s), k = (y * s + x) * 4;
      const g = G.dirt;
      let m = 1;
      if (g.cracks) { const c = 1 - Math.abs(dirtN[3].sample(x / s * 64, y / s * 64) * 2 - 1); if (c > 0.95) m = 0.72; } // dried mud
      for (let c = 0; c < 3; c++) d[k + c] = (g.base[c] + n * g.n[c]) * m;
      if (g.snowy && dirtN[2].sample(x / s * 32, y / s * 32) > 0.42) { d[k] = 214 + n * 30; d[k + 1] = 220 + n * 30; d[k + 2] = 230 + n * 25; }
      d[k + 3] = 255;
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
      for (let c = 0; c < 3; c++) d[k + c] = G.sand.base[c] + n * G.sand.n[c] + g;
      if (G.sand.asphalt) {
        // old asphalt: light aggregate grains, dark tar cracks
        if (rnd() < 0.05) for (let c = 0; c < 3; c++) d[k + c] += 35;
        const cr = 1 - Math.abs(sandN[1].sample(x / s * 32, y / s * 32) * 2 - 1);
        if (cr > 0.965) for (let c = 0; c < 3; c++) d[k + c] *= 0.55;
      }
      d[k + 3] = 255;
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

  // painted steel crate with ribs and scratches
  const metal = canvasTexture(128, (d, s) => {
    const n = octaves(101, [8, 32, 128]);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, rib = (x % 32) < 3 ? 0.7 : (x % 32) < 5 ? 1.15 : 1;
      const edge = x < 6 || y < 6 || x > s - 7 || y > s - 7 ? 0.75 : 1;
      const scratch = rnd() < 0.01 ? 1.6 : 1, rust = n[1].sample(x / s * 32, y / s * 32) > 0.72 ? 1 : 0;
      const v = (0.8 + fbm(n, x, y, s) * 0.3) * rib * edge * scratch;
      d[k] = (rust ? 110 : 62) * v; d[k + 1] = (rust ? 64 : 76) * v; d[k + 2] = (rust ? 36 : 58) * v; d[k + 3] = 255;
    }
  });

  // red fuel barrel with hazard band
  const barrel = canvasTexture(128, (d, s) => {
    const n = octaves(111, [8, 32]);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, v = 0.8 + fbm(n, x, y, s) * 0.3;
      const ring = Math.abs(y - s * 0.3) < 3 || Math.abs(y - s * 0.7) < 3;
      const band = y > s * 0.42 && y < s * 0.58;
      const stripe = ((x + y) % 24) < 12;
      let c = [150, 28, 20];
      if (band) c = stripe ? [220, 180, 30] : [30, 28, 26];
      if (ring) c = [90, 20, 16];
      d[k] = c[0] * v; d[k + 1] = c[1] * v; d[k + 2] = c[2] * v; d[k + 3] = 255;
    }
  });

  // olive supply crate with a white cross
  const supply = canvasTexture(128, (d, s) => {
    const n = octaves(121, [8, 32, 64]);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, v = 0.8 + fbm(n, x, y, s) * 0.3;
      const cx = Math.abs(x - s / 2), cy = Math.abs(y - s / 2);
      const cross = (cx < 9 && cy < 30) || (cy < 9 && cx < 30);
      const frame = x < 8 || y < 8 || x > s - 9 || y > s - 9;
      const c = cross ? [225, 225, 215] : frame ? [52, 60, 36] : [78, 90, 52];
      d[k] = c[0] * v; d[k + 1] = c[1] * v; d[k + 2] = c[2] * v; d[k + 3] = 255;
    }
  });

  const out = { snowCaps: !!G.grass.sparkle, grass, rock, rockNormal, dirt, sand, wood, concrete, bark, waterNormal, metal, barrel, supply };
  if (world.layout === 'city') Object.assign(out, cityTextures());
  return out;
}

// Geisterstadt walls. facade: 4 x 4 m of weathered plaster that has fallen off in patches and shows the
// brickwork, with rain streaks; tinted per building by vertex colour. facadeWin: 8 x 6.8 m of a far-away
// block with four empty or boarded-up windows, for the skyline.
function cityTextures() {
  const S = 256, r = mulberry32(171), n = octaves(173, [4, 8, 16, 32, 64]);
  const brick = (x, y) => {                       // 64 px per metre: bricks 0.25 x 0.07 m
    const row = Math.floor(y / 4.5), bx = x + (row % 2) * 8;
    const mortar = y % 4.5 < 1 || bx % 16 < 1;
    const id = Math.floor(bx / 16) * 31 + row * 17, v = 0.85 + (Math.sin(id * 12.9) * 0.5 + 0.5) * 0.3;
    return mortar ? [150, 144, 132] : [148 * v, 78 * v, 58 * v];
  };
  const streaks = Float32Array.from({ length: S }, () => r());
  const facade = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, f = fbm(n, x, y, s), yy = s - 1 - y; // canvas y runs down, v runs up
      const patch = n[1].sample(x / s * 8, y / s * 8) * 0.7 + n[3].sample(x / s * 32, y / s * 32) * 0.3;
      let c;
      if (patch > 0.67) c = brick(x, yy);
      else {
        const v = 172 + (f - 0.5) * 70;
        c = [v, v * 0.97, v * 0.9];
        if (patch > 0.63) c = c.map((q) => q * 0.78); // broken plaster edge
      }
      const streak = streaks[x] > 0.86 ? 1 - 0.22 * n[2].sample(x / s * 16, y / s * 16) * (yy / s) : 1; // rain runs down
      const dirt = 0.72 + f * 0.35;
      for (let q = 0; q < 3; q++) d[k + q] = Math.min(255, c[q] * streak * dirt);
      d[k + 3] = 255;
    }
  });
  const facadeWin = canvasTexture(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const k = (y * s + x) * 4, f = fbm(n, x, y, s);
      const cx = x % 128, cy = y % 128, win = Math.floor(x / 128) + Math.floor(y / 128) * 2;
      let v = 165 + (f - 0.5) * 70, c = [v, v * 0.97, v * 0.92];
      if (cx > 34 && cx < 94 && cy > 30 && cy < 100) {
        c = win === 1 ? [92 + f * 30, 70 + f * 20, 48] : [22 + f * 20, 22 + f * 20, 24 + f * 20]; // boarded up or empty
        if (win === 1 && (cy - 30) % 14 < 2) c = c.map((q) => q * 0.6);
      } else if (cy >= 100 && cy < 106 && cx > 28 && cx < 100) c = c.map((q) => q * 0.75); // sill
      for (let q = 0; q < 3; q++) d[k + q] = c[q];
      d[k + 3] = 255;
    }
  });
  return { facade, facadeWin };
}

// ---------- sky + lighting ----------
export function setupSky(scene, renderer, sunDir, opts = { turbidity: 2.5, rayleigh: 2.2 }) {
  if (opts.night) return nightSky(scene, renderer, sunDir);
  const sky = new Sky();
  sky.scale.setScalar(900);
  const u = sky.material.uniforms;
  u.turbidity.value = opts.turbidity;
  u.rayleigh.value = opts.rayleigh;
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
  pmrem.dispose();
  sky2.material.dispose(); sky2.geometry.dispose();
  return { sky, env };
}

// Night sky: dark gradient with a hazy horizon glow, stars that twinkle a little, and the moon in the
// direction of the (moon)light. The same dome, rendered once, also gives the image-based light.
const NIGHT_SKY = {
  vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
  fragmentShader: `
    uniform vec3 uMoon; uniform float uTime; varying vec3 vDir;
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    void main() {
      vec3 d = normalize(vDir);
      float h = max(d.y, 0.0);
      vec3 col = mix(vec3(0.075, 0.085, 0.11), vec3(0.008, 0.012, 0.03), pow(h, 0.45)); // horizon haze to deep blue
      vec3 cell = floor(d * 260.0);
      float st = hash(cell);
      if (st > 0.9965 && d.y > 0.05) {
        vec3 c = (cell + 0.5) / 260.0;
        float k = smoothstep(0.0025, 0.0, length(d - normalize(c)));
        col += vec3(0.85, 0.88, 1.0) * k * (0.6 + 0.4 * sin(uTime * 2.0 + st * 400.0)) * smoothstep(0.05, 0.3, d.y);
      }
      float m = dot(d, normalize(uMoon));
      col += vec3(0.9, 0.92, 1.0) * smoothstep(0.99955, 0.99975, m) * 1.6;  // the disc
      col += vec3(0.25, 0.3, 0.42) * pow(max(m, 0.0), 120.0) * 0.6;         // halo
      gl_FragColor = vec4(col, 1.0);
    }`,
};
function nightSky(scene, renderer, moonDir) {
  const make = () => new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
    ...NIGHT_SKY, side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uMoon: { value: moonDir.clone() }, uTime: { value: 0 } },
  }));
  const sky = make();
  sky.frustumCulled = false;
  sky.userData.uniforms = sky.material.uniforms;
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene(), sky2 = make();
  envScene.add(sky2);
  const env = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
  pmrem.dispose(); sky2.material.dispose(); sky2.geometry.dispose();
  return { sky, env };
}

// Fires in barrels (Geisterstadt at night): flickering flames as crossed additive quads, a warm glow on
// the ground, embers rising. All instanced, animated in the shader: three draw calls for every fire.
export function makeFires(spots, heightAt) {
  if (!spots.length) return null;
  const group = new THREE.Group(), uniforms = { uTime: { value: 0 } };
  const m = new THREE.Matrix4();
  const inst = (geo, mat, y, sc) => {
    const im = new THREE.InstancedMesh(geo, mat, spots.length);
    spots.forEach((s, i) => { m.makeScale(sc, sc, sc).setPosition(s.x, heightAt(s.x, s.z) + y, s.z); im.setMatrixAt(i, m); });
    im.frustumCulled = false;
    group.add(im);
    return im;
  };
  const vs = `varying vec2 vUv; varying float vSeed; uniform float uTime;
    void main() { vUv = uv; vSeed = float(gl_InstanceID) * 1.37;
      vec3 p = position; float sway = sin(uTime * 3.1 + vSeed * 5.0 + p.y * 2.0) * 0.08 * uv.y; p.x += sway; p.z += sway * 0.6;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0); }`;
  // flame: two crossed quads, a soft teardrop that flickers
  const q1 = new THREE.PlaneGeometry(0.9, 1.3, 1, 4).translate(0, 0.65, 0).toNonIndexed(), q2 = q1.clone().rotateY(Math.PI / 2);
  const flameGeo = new THREE.BufferGeometry();
  flameGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...q1.attributes.position.array, ...q2.attributes.position.array]), 3));
  flameGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([...q1.attributes.uv.array, ...q2.attributes.uv.array]), 2));
  const flame = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: vs,
    fragmentShader: `varying vec2 vUv; varying float vSeed; uniform float uTime;
      void main() {
        float x = (vUv.x - 0.5) * 2.0, y = vUv.y;
        float f = 0.75 + 0.25 * sin(uTime * 13.0 + vSeed * 3.0) * sin(uTime * 7.3 + y * 6.0);
        float w = (1.0 - y) * (0.55 + 0.45 * sin(y * 9.0 - uTime * 8.0 + vSeed) * 0.3) * f;
        float a = smoothstep(w, w * 0.2, abs(x)) * smoothstep(1.0, 0.25, y) * smoothstep(0.0, 0.08, y);
        vec3 c = mix(vec3(1.0, 0.82, 0.4), vec3(1.0, 0.32, 0.05), y);
        gl_FragColor = vec4(c * a * 1.6, a);
      }`,
  });
  inst(flameGeo, flame, 0.95, 1);
  // glow on the ground and the barrel: a flat disc with a radial falloff
  const disc = new THREE.CircleGeometry(4.5, 24).rotateX(-Math.PI / 2);
  const glow = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 vUv; varying float vSeed; void main() { vUv = uv; vSeed = float(gl_InstanceID); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; varying float vSeed; uniform float uTime;
      void main() { float d = length(vUv - 0.5) * 2.0; float f = 0.85 + 0.15 * sin(uTime * 11.0 + vSeed * 2.0);
        float a = pow(max(0.0, 1.0 - d), 2.2) * 0.55 * f; gl_FragColor = vec4(vec3(1.0, 0.45, 0.12) * a, a); }`,
  });
  inst(disc, glow, 0.04, 1);
  // the barrel itself: dark, glowing rim
  const barrel = new THREE.CylinderGeometry(0.42, 0.42, 1.0, 12, 1, true).translate(0, 0.5, 0);
  inst(barrel, new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.8, metalness: 0.4, emissive: 0x3a1004, side: THREE.DoubleSide }), 0, 1);
  group.userData.uniforms = uniforms;
  return group;
}

// ---------- rock shading (shared by terrain cliffs and boulders) ----------
// World-space triplanar colour + normal map, so rock never stretches on steep faces.
const ROCK_GLSL = `
uniform sampler2D tRock, tRockN;
vec3 rockBlend(vec3 n) { vec3 b = pow(abs(n), vec3(4.0)); return b / (b.x + b.y + b.z); }
vec3 rockTri(vec3 p, vec3 b, float s) {
  return texture2D(tRock, p.zy * s).rgb * b.x + texture2D(tRock, p.xz * s).rgb * b.y + texture2D(tRock, p.xy * s).rgb * b.z;
}
vec3 rockColor(vec3 p, vec3 n, float s) {
  vec3 b = rockBlend(n);
  vec3 c = rockTri(p, b, s);
#ifdef ROCK_HQ
  c = mix(c, rockTri(p + 17.3, b, s * 0.37), 0.35); // second scale hides tiling on big cliffs
#endif
  return c;
}
vec3 rockNormal(vec3 p, vec3 n, float s) {
  vec3 b = rockBlend(n);
  vec3 tx = texture2D(tRockN, p.zy * s).xyz * 2.0 - 1.0;
  vec3 ty = texture2D(tRockN, p.xz * s).xyz * 2.0 - 1.0;
  vec3 tz = texture2D(tRockN, p.xy * s).xyz * 2.0 - 1.0;
  tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x); // whiteout blend per projection
  ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
  tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
  return normalize(tx.zyx * b.x + ty.xzy * b.y + tz.xyz * b.z);
}
// add the world-space detail normal to the view-space shading normal
#define ROCK_BUMP(wn, amount) normal = normalize(normal + (viewMatrix * vec4((rockNormal(vWPos, wn, ROCK_SCALE) - wn) * (amount), 0.0)).xyz);
`;
const rockDefines = (scale) => ({ ROCK_SCALE: scale.toFixed(3), ...(QUALITY.level >= 2 ? { ROCK_HQ: '' } : {}) });

// Boulders: instanced, vertex colours carry baked ambient occlusion.
export function rockMaterial(tex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  mat.defines = rockDefines(0.42);
  if (tex.snowCaps) mat.defines.ROCK_SNOW = '';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tRock: { value: tex.rock }, tRockN: { value: tex.rockNormal } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 rwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        rwp = instanceMatrix * rwp;
        #endif
        vWPos = (modelMatrix * rwp).xyz;
        vWNrm = inverseTransformDirection(transformedNormal, viewMatrix);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;' + ROCK_GLSL)
      .replace('#include <map_fragment>', `vec3 rwn = normalize(vWNrm);
        diffuseColor.rgb *= rockColor(vWPos, rwn, ROCK_SCALE) * 1.15;
        #ifdef ROCK_SNOW
        float snowK = smoothstep(0.5, 0.75, rwn.y + (texture2D(tRock, vWPos.xz * 0.9).g - 0.35) * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), snowK);
        #endif`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nROCK_BUMP(rwn, 1.0)');
  };
  return mat;
}

// ---------- terrain material ----------
export function terrainMaterial(tex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  mat.defines = rockDefines(0.16);
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tGrass: { value: tex.grass }, tRock: { value: tex.rock }, tRockN: { value: tex.rockNormal }, tDirt: { value: tex.dirt }, tSand: { value: tex.sand } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSplat = splat;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tGrass, tDirt, tSand;\nvarying vec4 vSplat;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;' + ROCK_GLSL)
      .replace('#include <map_fragment>', `
        vec2 uvA = vWPos.xz * 0.28;
        vec2 uvB = vWPos.xz * 0.061 + 0.37;
        float macro = texture2D(tDirt, vWPos.xz * 0.013).r;
        vec3 cg = mix(texture2D(tGrass, uvA).rgb, texture2D(tGrass, uvB).rgb, 0.35);
        vec3 cd = mix(texture2D(tDirt, uvA).rgb, texture2D(tDirt, uvB).rgb, 0.3);
        vec3 cs = texture2D(tSand, uvA * 0.8).rgb;
        vec3 rwn = normalize(vWNrm);
        vec4 w = vSplat / max(0.001, vSplat.x + vSplat.y + vSplat.z + vSplat.w);
        vec3 cr = rockColor(vWPos, rwn, ROCK_SCALE);
        vec3 terr = cg * w.x + cd * w.y + cs * w.z + cr * w.w;
        diffuseColor.rgb *= terr * (0.8 + macro * 0.45);
      `)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nROCK_BUMP(rwn, w.w * 0.9)');
  };
  return mat;
}

// ---------- grass ----------
export function makeGrass(terrain, count, isGrassAt, color = [0.32, 0.45, 0.17], vari = [0.12, 0.15, 0.06]) {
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
    const cv = r(); c.setRGB(color[0] + cv * vari[0], color[1] + cv * vari[1], color[2] + cv * vari[2]);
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
export function waterMaterial(tex, kind = 'water') {
  tex.waterNormal.repeat.set(10, 10);
  if (kind === 'ice') {
    return new THREE.MeshStandardMaterial({
      color: 0xb8d4e4, roughness: 0.18, metalness: 0.05, normalMap: tex.waterNormal, normalScale: new THREE.Vector2(0.15, 0.15), envMapIntensity: 1.1,
    });
  }
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d4a5a, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.82,
    normalMap: tex.waterNormal, normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 1.2,
  });
  return mat;
}

// ---------- weather particles (snowfall, drifting dust) ----------
// All motion happens in the vertex shader; the box of particles follows the camera.
export function makeParticles(kind) {
  if (!kind) return null;
  const snow = kind === 'snow';
  const count = QUALITY.level >= 2 ? 2600 : QUALITY.level === 1 ? 1500 : 700;
  const BOX = snow ? 44 : 60;
  const r = mulberry32(17);
  const pos = new Float32Array(count * 3), rnd = new Float32Array(count);
  for (let i = 0; i < count; i++) { pos[i * 3] = r() * BOX; pos[i * 3 + 1] = r() * BOX * 0.5; pos[i * 3 + 2] = r() * BOX; rnd[i] = r(); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('rnd', new THREE.BufferAttribute(rnd, 1));
  const uniforms = {
    uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(BOX, BOX * 0.5, BOX) },
    uFall: { value: snow ? 1.3 : 0.15 }, uWind: { value: new THREE.Vector2(snow ? 0.6 : 3.2, snow ? 0.3 : 1.1) },
    uSize: { value: (snow ? 0.06 : 0.04) * innerHeight }, uColor: { value: new THREE.Color(snow ? 0xffffff : 0xe8d2a8) },
    uAlpha: { value: snow ? 0.9 : 0.35 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float uTime, uFall, uSize; uniform vec3 uCam, uBox; uniform vec2 uWind;
      attribute float rnd; varying float vFade;
      void main() {
        vec3 p = position;
        p.y -= uTime * uFall * (0.7 + rnd * 0.6);
        p.x += uTime * uWind.x + sin(uTime * 0.9 + rnd * 40.0) * 0.6;
        p.z += uTime * uWind.y + cos(uTime * 0.7 + rnd * 30.0) * 0.6;
        p = mod(p - uCam + uBox * 0.5, uBox) + uCam - uBox * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        vFade = smoothstep(0.5, 2.0, d) * (1.0 - smoothstep(uBox.x * 0.3, uBox.x * 0.5, d));
        gl_PointSize = uSize * (0.6 + rnd * 0.8) / max(d, 0.5);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uAlpha; varying float vFade;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        if (r > 0.5) discard;
        gl_FragColor = vec4(uColor, uAlpha * vFade * (1.0 - r * 1.6));
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.userData.uniforms = uniforms;
  return pts;
}
