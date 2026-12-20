// Terrain: heightmap with hills, valleys, a river trench, ridges and boundary cliffs.
// The map is point-symmetric around the origin so both teams get the same layout.
// Worlds with layout 'city' (Geisterstadt) use a CityPlan instead: flat streets, ruins and rubble.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { QUALITY, rockMaterial, makeFires } from './gfx.js';
import { mulberry32, smoothstep, ValueNoise } from './util.js';
import { CityPlan, boxGeometry } from './city.js';

export const HALF = 70;              // world spans -HALF..HALF on x and z
export const RES = HALF * 2 + 1;     // 1 m grid spacing
export const PLAY_LIMIT = 62;        // fighters are clamped inside this square
export const WATER_LEVEL = -2.2;
export const MAX_GRADE = 1.0;        // rise/run; steeper ground cannot be climbed (45°)

export class Terrain {
  constructor(world) {
    this.world = world;
    this.seed = world.seed;
    this.water = world.water;           // 'water' | 'ice' | 'none'
    this.noise = new ValueNoise(this.seed);
    this.city = world.layout === 'city' ? new CityPlan(this.seed) : null;
    this.spawns = this.city ? this.city.spawns : null; // null: the classic mirrored spawns
    this.heights = new Float32Array(RES * RES);
    for (let i = 0; i < RES; i++) {
      for (let j = 0; j < RES; j++) {
        const x = j - HALF, z = i - HALF;
        let h = this.shape(x, z);
        if (this.water === 'ice') h = Math.max(h, WATER_LEVEL - 0.04); // frozen river: flat walkable floor
        this.heights[i * RES + j] = h;
      }
    }
    this.colliders = [];
    this.hash = new Map();
    this.slabHash = new Map(); // walkable floors, roofs and stairs (Geisterstadt)
  }

  // Analytic height function, symmetric under (x,z) -> (-x,-z).
  shape(x, z) {
    if (this.city) return this.city.height(x, z, this.noise);
    const s = z < 0 ? -1 : 1;
    const xs = x * s, zs = z * s; // fold into the "south" half; zs >= 0
    const n = this.noise;
    const fbm = (a, b) => n.fbm(a * 0.035, b * 0.035, 4);
    let h = (fbm(x, z) + fbm(-x, -z)) * 3.2;
    h += (n.fbm(x * 0.12, z * 0.12, 2) + n.fbm(-x * 0.12, -z * 0.12, 2)) * 0.35;

    // Central plateau (the contested hill)
    const r = Math.hypot(x, z);
    // steep faces on two sides, gentle ramps on the others
    const th = Math.atan2(z, x);
    h += 8.5 * smoothstep(23 + 7 * Math.cos(2 * th), 8, r);
    // two flanking knolls
    h += 5.5 * smoothstep(9, 2.5, Math.hypot(xs - 30, zs - 8));
    h += 4.0 * smoothstep(7, 2, Math.hypot(xs + 24, zs - 14));

    // River trench between hill and each base, with two shallow fords
    const tc = 31 + 4.5 * Math.sin(xs * 0.075);
    let depth = 6.2 * smoothstep(7.5, 1.5, Math.abs(zs - tc));
    depth *= 1 - 0.75 * Math.exp(-((xs + 18) ** 2) / 30) - 0.7 * Math.exp(-((xs - 22) ** 2) / 24);
    h -= depth;

    // Ridges on the flanks with a gap in the middle
    const ridgeD = Math.abs(Math.abs(xs) - 46);
    const ridge = 6.5 * smoothstep(5, 1.5, ridgeD) * smoothstep(54, 40, zs) * (1 - Math.exp(-((zs - 20) ** 2) / 20));
    h += ridge;

    // Flat base area near each spawn
    const bd = Math.hypot(xs, zs - 55);
    const baseBlend = smoothstep(14, 7, bd);
    h = h * (1 - baseBlend) + 1.0 * baseBlend;

    // Boundary cliffs
    const edge = Math.max(Math.abs(x), Math.abs(z));
    h += 16 * smoothstep(61, 67, edge);
    return h;
  }

  heightAt(x, z) {
    const fx = THREE.MathUtils.clamp(x + HALF, 0, RES - 1.001);
    const fz = THREE.MathUtils.clamp(z + HALF, 0, RES - 1.001);
    const j = Math.floor(fx), i = Math.floor(fz);
    const tx = fx - j, tz = fz - i;
    const H = this.heights;
    const a = H[i * RES + j], b = H[i * RES + j + 1];
    const c = H[(i + 1) * RES + j], d = H[(i + 1) * RES + j + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }

  slopeAt(x, z) {
    const e = 0.75;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  isWater(x, z) { return this.water === 'water' && this.heightAt(x, z) < WATER_LEVEL - 0.15; }

  // weights for grass, dirt, sand, rock at a point (0..1 each)
  splatAt(x, z) {
    if (this.city) return this.city.splat(x, z, this.slopeAt(x, z), this.noise);
    const h = this.heightAt(x, z), slope = this.slopeAt(x, z);
    const v = this.noise.fbm(x * 0.08, z * 0.08, 3);
    const rock = smoothstep(0.5, 0.85, slope);
    const sand = (1 - rock) * smoothstep(WATER_LEVEL + 1.0, WATER_LEVEL + 0.2, h);
    const dirtBase = THREE.MathUtils.clamp(smoothstep(0.05, 0.35, v) * 0.8 + smoothstep(0.3, 0.5, slope) * 0.6, 0, 1);
    const nearBase = smoothstep(10, 5, Math.hypot(x, Math.abs(z) - 55));
    const dirt = (1 - rock) * (1 - sand) * Math.max(dirtBase, nearBase);
    const grass = Math.max(0, 1 - rock - sand - dirt);
    return [grass, dirt, sand, rock];
  }

  buildMesh(material) {
    const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, RES - 1, RES - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const splat = new Float32Array(pos.count * 4);
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), z = pos.getZ(k);
      pos.setY(k, this.heightAt(x, z));
      splat.set(this.splatAt(x, z), k * 4);
      const v = this.noise.noise(x * 0.21, z * 0.21) * 0.12;
      const wet = smoothstep(WATER_LEVEL + 0.4, WATER_LEVEL - 0.3, this.heightAt(x, z)) * 0.35; // damp ground near water
      const t = this.city ? this.city.tint(x, z) : 1;
      colors.set([(1 + v - wet) * t, (1 + v - wet) * t, (1 + v * 0.5 - wet) * t], k * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    return mesh;
  }

  buildWater(material) {
    if (this.water === 'none') return null;
    const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.y = WATER_LEVEL + (this.water === 'ice' ? 0.005 : 0);
    mesh.receiveShadow = true;
    return mesh;
  }

  // ---- Colliders (rocks, crates, walls, tree trunks) ----
  // Vertical cylinders from base to top. bottom > 0 makes a raised collider (lintel above a door or window):
  // bullets and sight stop there, but fighters and the nav grid walk underneath.
  addCollider(x, z, r, h, box = null, bottom = 0) {
    const g = this.heightAt(x, z);
    const col = { x, z, r, base: bottom > 0 ? g + bottom : g - 0.3, top: g + h, box, raised: bottom > 0 };
    this.colliders.push(col);
    this.forCells(col, (key) => {
      if (!this.hash.has(key)) this.hash.set(key, []);
      this.hash.get(key).push(col);
    });
    return col;
  }

  forCells(col, fn) {
    const minI = Math.floor((col.x - col.r) / 4), maxI = Math.floor((col.x + col.r) / 4);
    const minJ = Math.floor((col.z - col.r) / 4), maxJ = Math.floor((col.z + col.r) / 4);
    for (let i = minI; i <= maxI; i++) for (let j = minJ; j <= maxJ; j++) fn(i * 1000 + j);
  }

  removeCollider(col) {
    const drop = (arr) => { const i = arr?.indexOf(col) ?? -1; if (i >= 0) arr.splice(i, 1); };
    drop(this.colliders);
    this.forCells(col, (key) => drop(this.hash.get(key)));
  }

  // ---- Slabs: axis-aligned floors, roofs and ramps (stairs) you can stand on, walk under and shoot at ----
  addSlab(s) {
    const g = this.heightAt((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2);
    const slab = { x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1, axis: s.ya === s.yb ? null : s.axis, A: g + s.ya, B: g + s.yb, lo: g + s.bottom };
    for (let i = Math.floor(slab.x0 / 4); i <= Math.floor(slab.x1 / 4); i++) for (let j = Math.floor(slab.z0 / 4); j <= Math.floor(slab.z1 / 4); j++) {
      const key = i * 1000 + j;
      if (!this.slabHash.has(key)) this.slabHash.set(key, []);
      this.slabHash.get(key).push(slab);
    }
    return slab;
  }

  slabsNear(x, z) { return this.slabHash.get(Math.floor(x / 4) * 1000 + Math.floor(z / 4)) || EMPTY; }

  slabTop(s, x, z) {
    if (!s.axis) return s.A;
    const t = s.axis === 'x' ? (x - s.x0) / (s.x1 - s.x0) : (z - s.z0) / (s.z1 - s.z0);
    return s.A + (s.B - s.A) * Math.min(1, Math.max(0, t));
  }

  // highest floor under (x, z) that someone at height y can stand on (steps up to 0.35 m); -Infinity if none
  surfaceAt(x, z, y) {
    let best = -Infinity;
    for (const s of this.slabsNear(x, z)) {
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      const t = this.slabTop(s, x, z);
      if (t <= y + 0.35 && t > best) best = t;
    }
    return best;
  }

  // does a slab block a body (pad = its radius) whose feet are at y? (walking into stairs from the side)
  slabBlocks(x, z, y, pad = 0.3) {
    for (const s of this.slabsNear(x, z)) {
      if (x < s.x0 - pad || x > s.x1 + pad || z < s.z0 - pad || z > s.z1 + pad) continue;
      if (this.slabTop(s, x, z) > y + 0.35 && s.lo < y + 1.5) return true;
    }
    return false;
  }

  slabAt(x, y, z) {
    for (const s of this.slabsNear(x, z)) {
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      if (y > s.lo && y < this.slabTop(s, x, z)) return s;
    }
    return null;
  }

  // colliders that may overlap a circle of radius r around (x, z) (r up to 4 m)
  collidersAround(x, z, out = []) {
    out.length = 0;
    const stamp = this.stamp = (this.stamp || 0) + 1; // a collider spanning several cells is listed once
    const ci = Math.floor(x / 4), cj = Math.floor(z / 4);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const arr = this.hash.get(i * 1000 + j);
      if (arr) for (const c of arr) if (c.stamp !== stamp) { c.stamp = stamp; out.push(c); }
    }
    return out;
  }

  // the obstacle containing a 3D point (null for open air or bare ground)
  colliderAt(x, y, z) {
    for (const c of this.collidersNear(x, z)) {
      if (y < c.top && y > c.base && (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return c;
    }
    return null;
  }

  collidersNear(x, z) {
    return this.hash.get(Math.floor(x / 4) * 1000 + Math.floor(z / 4)) || EMPTY;
  }

  // Is the 3D point inside solid ground or an obstacle?
  solidAt(x, y, z) {
    if (y < this.heightAt(x, z)) return true;
    for (const c of this.collidersNear(x, z)) {
      if (y < c.top && y > c.base && (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return true;
    }
    return this.slabHash.size > 0 && !!this.slabAt(x, y, z);
  }

  // Line of sight between two 3D points.
  lineOfSight(ax, ay, az, bx, by, bz, step = 0.45) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    const n = Math.ceil(len / step);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (this.solidAt(ax + dx * t, ay + dy * t, az + dz * t)) return false;
    }
    return true;
  }

  // Place obstacles deterministically and mirror them for fairness.
  // All props are instanced so the whole map costs only a handful of draw calls.
  // Returns the crate spots; they become destructible boxes (see destructibles.js).
  populate(scene, tex) {
    if (this.city) return this.populateCity(scene, tex);
    const rnd = mulberry32(this.seed * 31 + 5);
    const typeRnd = mulberry32(this.seed * 7 + 3);
    const items = { rock: [], crate: [], wall: [], tree: [] };

    const blocked = (x, z) => {
      if (Math.max(Math.abs(x), Math.abs(z)) > PLAY_LIMIT - 2) return true;
      if (Math.hypot(x, Math.abs(z) - 55) < 6) return true; // keep spawns clear
      if (Math.hypot(x, z) < 13) return true;              // hill top stays open (hand-placed cover only)
      for (const c of this.colliders) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + 2.2) ** 2) return true;
      return false;
    };

    const place = (x, z, kind, rot, scale, type = null) => {
      // mirrored pairs share the box type so both sides stay fair
      if (kind === 'crate' && !type) { const t = typeRnd(); type = t < 0.42 ? 'wood' : t < 0.62 ? 'metal' : t < 0.86 ? 'barrel' : 'supply'; }
      for (const s of [1, -1]) {
        const px = x * s, pz = z * s;
        const y = this.heightAt(px, pz);
        const a = rot + (s < 0 ? Math.PI : 0);
        items[kind].push({ x: px, y, z: pz, a, scale, v: Math.floor(rnd() * 3), type });
        if (kind === 'rock') this.addCollider(px, pz, scale * 1.05, scale * 1.4);
        else if (kind === 'tree') this.addCollider(px, pz, 0.4, this.world.tree === 'cactus' ? 3.6 * scale : 9);
        else if (kind === 'wall') {
          for (let t = -2.25 + 0.3; t <= 2.25 - 0.3; t += 0.55) this.addCollider(px + Math.cos(a) * t, pz + Math.sin(a) * t, 0.38, 2.0);
        }
      }
    };

    // Hand-placed cover on the central hill and at the fords
    place(4.5, 2.5, 'crate', 0.3, 1, 'wood');
    place(2.5, -5.5, 'crate', 0.9, 1, 'barrel');
    place(-5, 1.5, 'wall', 0.4, 1);
    place(8.5, -3, 'rock', 0.7, 1.2);
    place(-18, 28, 'wall', 0.1, 1);
    place(22, 27, 'crate', 0.5, 1, 'metal');
    place(10, 45, 'wall', 0, 1);
    place(-10, 47, 'crate', 0.2, 1, 'supply');
    place(0, 40, 'rock', 1.2, 1.3);

    let tries = 0, placed = 0;
    while (placed < 80 && tries++ < 4000) {
      const x = (rnd() * 2 - 1) * (PLAY_LIMIT - 3);
      const z = rnd() * (PLAY_LIMIT - 3);
      if (blocked(x, z)) continue;
      const h = this.heightAt(x, z), slope = this.slopeAt(x, z);
      if (h < WATER_LEVEL + 0.3) continue;
      let kind;
      if (slope > 0.45) kind = 'rock';
      else if (h > 1.5 && h < 8 && rnd() < 0.55) kind = 'tree';
      else kind = rnd() < 0.5 ? 'rock' : (rnd() < 0.6 ? 'crate' : 'wall');
      place(x, z, kind, rnd() * Math.PI, 0.7 + rnd() * 0.9);
      placed++;
    }
    // decorative boulders on the boundary cliffs (no colliders needed)
    for (let k = 0; k < 40; k++) {
      const t = rnd() * 4, u = (rnd() * 2 - 1) * 62, d = 63 + rnd() * 4;
      const [x, z] = t < 1 ? [u, d] : t < 2 ? [u, -d] : t < 3 ? [d, u] : [-d, u];
      const sc = 1.5 + rnd() * 2.5;
      items.rock.push({ x, y: this.heightAt(x, z) - sc * 0.5, z, a: rnd() * 6, scale: sc, v: k % 3 });
    }

    this.buildProps(scene, items, tex);
    return items.crate;
  }

  // Geisterstadt: ruins, rubble, wrecks and the skyline around the map, from the CityPlan.
  populateCity(scene, tex) {
    const C = this.city, rnd = mulberry32(this.seed * 31 + 5);
    const items = { rock: [], crate: [], wall: [], tree: [] };
    for (const c of C.colliders) this.addCollider(c.x, c.z, c.r, c.top, null, c.bottom);
    for (const s of C.slabs) this.addSlab(s);
    for (const p of C.pillars) {
      this.addCollider(p.x, p.z, 0.5, p.h);
      C.piece(p.x - 0.35, p.x + 0.35, -0.3, p.h, p.z - 0.35, p.z + 0.35, [0.8, 0.8, 0.78], p.h, 0.3);
    }
    for (const b of C.barriers) {
      items.wall.push({ x: b.x, y: this.heightAt(b.x, b.z), z: b.z, a: b.a });
      for (let t = -2.25 + 0.3; t <= 2.25 - 0.3; t += 0.55) this.addCollider(b.x + Math.cos(b.a) * t, b.z + Math.sin(b.a) * t, 0.38, 2.0);
    }
    for (const r of C.rocks) {
      items.rock.push({ x: r.x, y: this.heightAt(r.x, r.z) - r.s * 0.2, z: r.z, a: r.a, scale: r.s, v: Math.floor(rnd() * 3) });
      if (r.solid) this.addCollider(r.x, r.z, r.s * 1.05, r.s * 1.2);
    }

    // walls, columns and garden walls: one merged mesh with world-space UVs
    const hash = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
    for (const w of C.walls) {
      const g = this.heightAt((w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2);
      w.under = w.y0 > 0; w.g = g; w.y0 += g; w.y1 += g; w.k = 0.88 + hash(w.x0, w.z0) * 0.2;
    }
    const wallGeo = boxGeometry(C.walls, [0.25, 0.25], (p, n, w) => {
      const ao = 0.5 + 0.5 * smoothstep(w.g - 0.3, w.g + 2.2, p[1]);
      const soot = 1 - 0.5 * w.dmg * smoothstep(w.g + w.top - 1.6, w.g + w.top, p[1]);
      const k = ao * soot * w.k;
      return [w.tint[0] * k, w.tint[1] * k, w.tint[2] * k];
    });
    const walls = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({ map: tex.facade, vertexColors: true, roughness: 0.95 }));
    walls.castShadow = walls.receiveShadow = true;
    scene.add(walls);

    // burnt-out cars and dead street lamps share one metal mesh
    const metal = [];
    const box = (x0, x1, y0, y1, z0, z1, col) => {
      const g = this.heightAt((x0 + x1) / 2, (z0 + z1) / 2);
      metal.push({ x0, x1, y0: y0 + g, y1: y1 + g, z0, z1, col, under: y0 > 0 });
    };
    for (const c of C.cars) {
      const ax = c.along === 'x', L = c.len / 2, o = (rnd() - 0.5) * 0.4;
      const rust = [0.32, 0.2, 0.14], paint = c.tint.map((v) => v * 0.45);
      const B = (u0, u1, y0, y1, v0, v1, col) => (ax ? box(c.x + u0, c.x + u1, y0, y1, c.z + v0, c.z + v1, col) : box(c.x + v0, c.x + v1, y0, y1, c.z + u0, c.z + u1, col));
      B(-L, L, 0.32, 0.95, -0.9, 0.9, rnd() < 0.5 ? rust : paint);
      B(-1.1 + o, 0.9 + o, 0.95, 1.45, -0.8, 0.8, rust);
      for (const [u, v] of [[-1.35, -0.8], [1.35, -0.8], [-1.35, 0.8], [1.35, 0.8]]) B(u - 0.3, u + 0.3, 0, 0.42, v - 0.14, v + 0.14, [0.08, 0.08, 0.08]);
      for (const u of [-1.3, 0, 1.3]) this.addCollider(ax ? c.x + u : c.x, ax ? c.z : c.z + u, 0.95, 1.45);
    }
    for (const l of C.lamps) {
      const dx = Math.round(Math.cos(l.a)), dz = Math.round(Math.sin(l.a)), grey = [0.35, 0.36, 0.36];
      box(l.x - 0.08, l.x + 0.08, 0, 5.4, l.z - 0.08, l.z + 0.08, grey);
      box(Math.min(l.x, l.x + dx * 1.4) - 0.05, Math.max(l.x, l.x + dx * 1.4) + 0.05, 5.25, 5.38, Math.min(l.z, l.z + dz * 1.4) - 0.05, Math.max(l.z, l.z + dz * 1.4) + 0.05, grey);
      box(l.x + dx * 1.4 - 0.22, l.x + dx * 1.4 + 0.22, 5.1, 5.3, l.z + dz * 1.4 - 0.22, l.z + dz * 1.4 + 0.22, [0.2, 0.2, 0.2]);
      this.addCollider(l.x, l.z, 0.2, 5.4);
    }
    if (metal.length) {
      const m = new THREE.Mesh(boxGeometry(metal, [0.6, 0.6], (p, n, b) => b.col),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.3 }));
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
    }

    // crates and fire barrels: keep doors, walls and spawns clear
    const near = [];
    this.fires = [];
    if (this.world.night) {
      for (const f of C.fires) {
        if (C.doors.some((d) => Math.hypot(d.x - f.x, d.z - f.z) < 2.5)) continue;
        if (this.collidersAround(f.x, f.z, near).some((o) => !o.raised && Math.hypot(o.x - f.x, o.z - f.z) < o.r + 1.2)) continue;
        if (this.slabsNear(f.x, f.z).some((s) => f.x > s.x0 - 1 && f.x < s.x1 + 1 && f.z > s.z0 - 1 && f.z < s.z1 + 1 && s.axis)) continue;
        this.fires.push(f);
        this.addCollider(f.x, f.z, 0.45, 1.0);
      }
      this.fx = makeFires(this.fires, (x, z) => this.heightAt(x, z));
      if (this.fx) scene.add(this.fx);
    }
    for (const c of C.crates) {
      if (C.doors.some((d) => Math.hypot(d.x - c.x, d.z - c.z) < 3.2)) continue;
      if (C.spawns.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 6)) continue;
      if (this.collidersAround(c.x, c.z, near).some((o) => !o.raised && Math.hypot(o.x - c.x, o.z - c.z) < o.r + 1.6)) continue;
      items.crate.push({ x: c.x, y: this.heightAt(c.x, c.z), z: c.z, a: c.a, scale: 1, v: 0, type: c.type });
    }

    // skyline: ruined blocks along the border and tall towers in the haze; nothing to collide with
    const outer = [];
    const facade = (x0, x1, z0, z1, h) => {
      outer.push({ x0, x1, y0: -1, y1: h, z0, z1 });
      if (rnd() < 0.6) { const c = x1 - x0 > z1 - z0 ? [x0 + (x1 - x0) * rnd() * 0.5, z0] : [x0, z0 + (z1 - z0) * rnd() * 0.5];
        outer.push({ x0: c[0], x1: Math.min(x1, c[0] + (x1 - x0) * 0.5 + 0.01), y0: h - 1, y1: h + 2 + rnd() * 4, z0: c[1], z1: Math.min(z1, c[1] + (z1 - z0) * 0.5 + 0.01) }); }
    };
    for (let s = 0; s < 4; s++) {
      for (let u = -76; u < 76;) {
        const len = 8 + Math.floor(rnd() * 4) * 2, h = 9 + rnd() * 14, d0 = 63.5 + rnd() * 1.5, d1 = 74;
        if (s === 0) facade(u, u + len, d0, d1, h); else if (s === 1) facade(u, u + len, -d1, -d0, h);
        else if (s === 2) facade(d0, d1, u, u + len, h); else facade(-d1, -d0, u, u + len, h);
        u += len;
      }
    }
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + rnd() * 0.3, r = 100 + rnd() * 60, w = 12 + rnd() * 12, h = 22 + rnd() * 38;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      outer.push({ x0: x - w / 2, x1: x + w / 2, y0: 0, y1: h, z0: z - w / 2, z1: z + w / 2 });
      if (rnd() < 0.7) outer.push({ x0: x - w / 2, x1: x, y0: h - 1, y1: h + 3 + rnd() * 8, z0: z - w / 2, z1: z + w * (rnd() - 0.5) });
    }
    const sky = new THREE.Mesh(boxGeometry(outer, [1 / 8, 1 / 6.8], (p) => { const k = 0.55 + 0.45 * smoothstep(0, 14, p[1]); return [k * 0.92, k * 0.9, k * 0.86]; }),
      new THREE.MeshStandardMaterial({ map: tex.facadeWin, vertexColors: true, roughness: 1 }));
    sky.receiveShadow = true;
    scene.add(sky);
    // flat wasteland beyond the map so the menu camera never looks into the void
    const ring = [[-400, 400, 70, 400], [-400, 400, -400, -70], [70, 400, -70, 70], [-400, -70, -70, 70]]
      .map(([x0, x1, z0, z1]) => ({ x0, x1, y0: -1, y1: this.heightAt(69, 0) - 0.3, z0, z1 }));
    scene.add(new THREE.Mesh(boxGeometry(ring, [0.05, 0.05], () => [0.42, 0.42, 0.41]), new THREE.MeshStandardMaterial({ map: tex.dirt, vertexColors: true, roughness: 1 })));

    this.buildProps(scene, items, tex);
    return items.crate;
  }

  buildProps(scene, items, tex) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const inst = (geo, mat, list, fn, shadow = true) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((it, i) => { fn(it); m.compose(p, q.setFromEuler(e), s); im.setMatrixAt(i, m); });
      im.castShadow = shadow; im.receiveShadow = true;
      scene.add(im);
    };

    // rocks: three variants, noise-displaced and chipped flat by random planes like split stone;
    // vertex colours darken crevices and the buried base (baked ambient occlusion)
    const rockMat = rockMaterial(tex);
    const rr = mulberry32(this.seed * 31 + 5);
    for (let v = 0; v < 3; v++) {
      let g = new THREE.IcosahedronGeometry(1, QUALITY.level >= 1 ? 3 : 2);
      g.deleteAttribute('normal'); g.deleteAttribute('uv');
      g = mergeVertices(g);
      const cuts = [];
      for (let c = 0; c < 7; c++) {
        const n = new THREE.Vector3(rr() * 2 - 1, rr() * 1.4 - 0.4, rr() * 2 - 1).normalize();
        cuts.push([n, 0.62 + rr() * 0.22]);
      }
      const pa = g.attributes.position, tmp = new THREE.Vector3(), col = new Float32Array(pa.count * 3);
      for (let i = 0; i < pa.count; i++) {
        tmp.fromBufferAttribute(pa, i);
        const n = this.noise.fbm(tmp.x * 1.3 + v * 7, tmp.z * 1.3 + tmp.y * 0.7 + v * 3, 3);
        const fine = this.noise.fbm(tmp.x * 5.1 + v * 11, tmp.y * 5.3 + tmp.z * 4.7, 2);
        const disp = 0.8 + n * 0.45 + (fine - 0.5) * 0.07;
        tmp.multiplyScalar(disp);
        for (const [cn, cd] of cuts) { const d = tmp.dot(cn); if (d > cd) tmp.addScaledVector(cn, -(d - cd) * 0.92); }
        tmp.y *= 0.75;
        pa.setXYZ(i, tmp.x, tmp.y, tmp.z);
        const ao = Math.min(1, 0.55 + 0.45 * smoothstep(-0.55, 0.2, tmp.y)) * (0.82 + 0.18 * smoothstep(0.75, 1.05, disp));
        col.set([ao, ao, ao], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      inst(g, rockMat, items.rock.filter((r) => r.v === v), (r) => {
        p.set(r.x, r.y + r.scale * 0.15, r.z); e.set(r.a * 0.3, r.a, r.a * 0.2); s.set(r.scale * 1.2, r.scale * 1.25, r.scale);
      });
    }

    // concrete barriers
    const wallGeo = new THREE.BoxGeometry(4.5, 2.1, 0.55);
    const wallMat = new THREE.MeshStandardMaterial({ map: tex.concrete, roughness: 0.9 });
    inst(wallGeo, wallMat, items.wall, (w) => { p.set(w.x, w.y + 0.9, w.z); e.set(0, -w.a, 0); s.set(1, 1, 1); });

    if (this.world.tree === 'none') return;
    if (this.world.tree === 'cactus') {
      // saguaro-like cactus: ribbed trunk with two arms, merged into one geometry
      const parts = [];
      const seg = (r, h, x, y, z, rz = 0) => { const g = new THREE.CylinderGeometry(r * 0.9, r, h, 10, 1); g.rotateZ(rz); g.translate(x, y, z); parts.push(g); };
      seg(0.3, 3.6, 0, 1.8, 0);
      const cap = new THREE.SphereGeometry(0.27, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); cap.translate(0, 3.6, 0); parts.push(cap);
      seg(0.18, 0.7, 0.42, 1.5, 0, Math.PI / 2); seg(0.18, 1.1, 0.75, 2.0, 0);
      seg(0.16, 0.55, -0.36, 2.1, 0, Math.PI / 2); seg(0.16, 0.8, -0.6, 2.45, 0);
      for (const [x, y] of [[0.75, 2.55], [-0.6, 2.85]]) { const c = new THREE.SphereGeometry(0.17, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2); c.translate(x, y, 0); parts.push(c); }
      const geo = mergeGeometries(parts.map((g) => g.toNonIndexed()));
      const pa = geo.attributes.position, tmp = new THREE.Vector3();
      for (let i = 0; i < pa.count; i++) { // ribs
        tmp.fromBufferAttribute(pa, i);
        const a = Math.atan2(tmp.z, tmp.x), k = 1 + Math.cos(a * 10) * 0.05;
        pa.setX(i, tmp.x * (Math.abs(tmp.x) < 0.35 ? k : 1)); pa.setZ(i, tmp.z * k);
      }
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: this.world.leaf, roughness: 0.75, flatShading: true });
      inst(geo, mat, items.tree, (t) => { p.set(t.x, t.y - 0.1, t.z); e.set(0, t.a, 0); s.setScalar(t.scale * 0.9); });
      return;
    }

    // pines: trunk + 4 foliage tiers (snow on the upper side in winter)
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 3.2, 7); trunkGeo.translate(0, 1.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ map: tex.bark, roughness: 1 });
    inst(trunkGeo, trunkMat, items.tree, (t) => { p.set(t.x, t.y, t.z); e.set(0, t.a, 0); s.setScalar(t.scale); });
    const snowy = this.world.snowyLeaves;
    const leafMat = new THREE.MeshStandardMaterial({ color: snowy ? 0xffffff : this.world.leaf, vertexColors: snowy, roughness: 0.9, flatShading: true });
    const leaf = new THREE.Color(this.world.leaf), snow = new THREE.Color(0xeef3f8), tc = new THREE.Color();
    for (let k = 0; k < 4; k++) {
      const r = 2.0 - k * 0.42, h = 2.2 - k * 0.25;
      let g = new THREE.ConeGeometry(r, h, 9, 2);
      const pa = g.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        const y = pa.getY(i);
        if (y < h / 2 - 0.01) { const j = 0.85 + Math.abs(Math.sin(i * 12.9898 + k) * 0.3); pa.setX(i, pa.getX(i) * j); pa.setZ(i, pa.getZ(i) * j); pa.setY(i, y - (y < -h / 2 + 0.01 ? Math.sin(i) * 0.15 : 0)); }
      }
      if (snowy) {
        g = g.toNonIndexed();
        const q = g.attributes.position, col = new Float32Array(q.count * 3);
        for (let i = 0; i < q.count; i++) {
          const y = (q.getY(i) + h / 2) / h, n = Math.abs(Math.sin(i * 7.31 + k * 3.7));
          tc.copy(leaf).lerp(snow, Math.min(1, y > 0.2 ? 0.55 + n * 0.45 : n * 0.2));
          col.set([tc.r, tc.g, tc.b], i * 3);
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
      g.computeVertexNormals();
      g.translate(0, 2.6 + k * 1.15, 0);
      inst(g, leafMat, items.tree, (t) => { p.set(t.x, t.y, t.z); e.set(0, t.a + k, 0); s.setScalar(t.scale); });
    }
  }
}

const EMPTY = [];
