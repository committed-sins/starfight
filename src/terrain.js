// Terrain: heightmap with hills, valleys, a river trench, ridges and boundary cliffs.
// The map is point-symmetric around the origin so both teams get the same layout.
import * as THREE from 'three';
import { mulberry32, smoothstep, ValueNoise } from './util.js';

export const HALF = 70;              // world spans -HALF..HALF on x and z
export const RES = HALF * 2 + 1;     // 1 m grid spacing
export const PLAY_LIMIT = 62;        // fighters are clamped inside this square
export const WATER_LEVEL = -2.2;
export const MAX_GRADE = 1.0;        // rise/run; steeper ground cannot be climbed (45°)

export class Terrain {
  constructor(seed = 7) {
    this.seed = seed;
    this.noise = new ValueNoise(seed);
    this.heights = new Float32Array(RES * RES);
    for (let i = 0; i < RES; i++) {
      for (let j = 0; j < RES; j++) {
        const x = j - HALF, z = i - HALF;
        this.heights[i * RES + j] = this.shape(x, z);
      }
    }
    this.colliders = [];
    this.hash = new Map();
  }

  // Analytic height function, symmetric under (x,z) -> (-x,-z).
  shape(x, z) {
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

  isWater(x, z) { return this.heightAt(x, z) < WATER_LEVEL - 0.15; }

  buildMesh() {
    const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, RES - 1, RES - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const grass = new THREE.Color(0x5b7a3a), dry = new THREE.Color(0x8a8a4e), rock = new THREE.Color(0x7a746c);
    const dark = new THREE.Color(0x4a4640), sand = new THREE.Color(0xb5a273), mud = new THREE.Color(0x5e5240);
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), z = pos.getZ(k);
      const h = this.heightAt(x, z);
      pos.setY(k, h);
      const slope = this.slopeAt(x, z);
      const v = this.noise.noise(x * 0.3, z * 0.3);
      c.copy(grass).lerp(dry, THREE.MathUtils.clamp((h - 3) / 7 + v * 0.3, 0, 1));
      if (h < WATER_LEVEL + 0.8) c.lerp(sand, smoothstep(WATER_LEVEL + 0.8, WATER_LEVEL + 0.1, h));
      if (h < WATER_LEVEL - 0.3) c.copy(mud);
      c.lerp(rock, smoothstep(0.55, 0.95, slope));
      if (slope > 1.1) c.lerp(dark, 0.25);
      c.multiplyScalar(0.9 + v * 0.2);
      colors.set([c.r, c.g, c.b], k * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  buildWater() {
    const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshPhongMaterial({ color: 0x2f6f8f, transparent: true, opacity: 0.72, shininess: 90, specular: 0x99bbcc });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = WATER_LEVEL;
    mesh.receiveShadow = true;
    return mesh;
  }

  // ---- Colliders (rocks, crates, walls, tree trunks) ----
  addCollider(x, z, r, h) {
    const col = { x, z, r, base: this.heightAt(x, z) - 0.3, top: this.heightAt(x, z) + h };
    this.colliders.push(col);
    const minI = Math.floor((x - r) / 4), maxI = Math.floor((x + r) / 4);
    const minJ = Math.floor((z - r) / 4), maxJ = Math.floor((z + r) / 4);
    for (let i = minI; i <= maxI; i++) for (let j = minJ; j <= maxJ; j++) {
      const key = i * 1000 + j;
      if (!this.hash.has(key)) this.hash.set(key, []);
      this.hash.get(key).push(col);
    }
    return col;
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
    return false;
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
  populate(scene) {
    const rnd = mulberry32(this.seed * 31 + 5);
    const group = new THREE.Group();
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x8b857c, flatShading: true });
    const crateMat = new THREE.MeshLambertMaterial({ color: 0x7d6a48 });
    const wallMat = new THREE.MeshLambertMaterial({ color: 0x9b978f });
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5a4330 });
    const leafMat = new THREE.MeshLambertMaterial({ color: 0x2f5a2a, flatShading: true });
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const crateGeo = new THREE.BoxGeometry(1.6, 1.5, 1.6);
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.3, 2.2, 6);
    const leafGeo = new THREE.ConeGeometry(1.7, 4.2, 7);

    const blocked = (x, z) => {
      if (Math.max(Math.abs(x), Math.abs(z)) > PLAY_LIMIT - 2) return true;
      if (Math.hypot(x, Math.abs(z) - 55) < 6) return true; // keep spawns clear
      if (Math.hypot(x, z) < 13) return true;              // hill top stays open (hand-placed cover only)
      for (const c of this.colliders) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + 2.2) ** 2) return true;
      return false;
    };

    const place = (x, z, kind, rot, scale) => {
      for (const s of [1, -1]) {
        const px = x * s, pz = z * s;
        const y = this.heightAt(px, pz);
        if (kind === 'rock') {
          const m = new THREE.Mesh(rockGeo, rockMat);
          m.scale.set(scale * 1.2, scale * 1.1, scale);
          m.rotation.set(rot, rot * 2, rot * 0.5);
          m.position.set(px, y + scale * 0.45, pz);
          m.castShadow = m.receiveShadow = true;
          group.add(m);
          this.addCollider(px, pz, scale * 1.05, scale * 1.4);
        } else if (kind === 'crate') {
          const m = new THREE.Mesh(crateGeo, crateMat);
          m.position.set(px, y + 0.7, pz);
          m.rotation.y = rot;
          m.castShadow = m.receiveShadow = true;
          group.add(m);
          this.addCollider(px, pz, 0.95, 1.45);
        } else if (kind === 'wall') {
          const len = 4.5;
          const m = new THREE.Mesh(new THREE.BoxGeometry(len, 2.1, 0.55), wallMat);
          const a = rot + (s < 0 ? Math.PI : 0);
          m.position.set(px, y + 0.9, pz);
          m.rotation.y = -a;
          m.castShadow = m.receiveShadow = true;
          group.add(m);
          for (let t = -len / 2 + 0.3; t <= len / 2 - 0.3; t += 0.55) {
            this.addCollider(px + Math.cos(a) * t, pz + Math.sin(a) * t, 0.38, 2.0);
          }
        } else if (kind === 'tree') {
          const t = new THREE.Mesh(trunkGeo, trunkMat);
          t.position.set(px, y + 1.1, pz);
          const l = new THREE.Mesh(leafGeo, leafMat);
          l.position.set(px, y + 4.0, pz);
          l.scale.setScalar(scale);
          t.castShadow = l.castShadow = true;
          group.add(t, l);
          this.addCollider(px, pz, 0.4, 7);
        }
      }
    };

    // Hand-placed cover on the central hill and at the fords
    place(4.5, 2.5, 'crate', 0.3, 1);
    place(-5, 1.5, 'wall', 0.4, 1);
    place(8.5, -3, 'rock', 0.7, 1.2);
    place(-18, 28, 'wall', 0.1, 1);
    place(22, 27, 'crate', 0.5, 1);
    place(10, 45, 'wall', 0, 1);
    place(-10, 47, 'crate', 0.2, 1);
    place(0, 40, 'rock', 1.2, 1.3);

    let tries = 0, placed = 0;
    while (placed < 70 && tries++ < 4000) {
      const x = (rnd() * 2 - 1) * (PLAY_LIMIT - 3);
      const z = rnd() * (PLAY_LIMIT - 3);
      if (blocked(x, z)) continue;
      const h = this.heightAt(x, z), slope = this.slopeAt(x, z);
      if (h < WATER_LEVEL + 0.3) continue;
      let kind;
      if (slope > 0.45) kind = 'rock';
      else if (h > 2 && h < 7 && rnd() < 0.55) kind = 'tree';
      else kind = rnd() < 0.5 ? 'rock' : (rnd() < 0.6 ? 'crate' : 'wall');
      place(x, z, kind, rnd() * Math.PI, 0.7 + rnd() * 0.9);
      placed++;
    }
    scene.add(group);
  }
}

const EMPTY = [];
