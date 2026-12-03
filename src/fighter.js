// A fighter: model, movement over terrain (walk, sprint, crouch, jump), health and weapon state.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PLAY_LIMIT, MAX_GRADE } from './terrain.js';

export const TEAM_COLORS = [0x3d7bff, 0xff5a3c];
import { WEAPONS } from './loadout.js';
export const WEAPON = WEAPONS.rifle; // default weapon (kept for older imports)
export const RADIUS = 0.4;
const SPEED = 4.6, SPRINT = 1.45, CROUCH_SPEED = 0.5, GRAVITY = 18, JUMP_V = 6.2;

export class Fighter {
  constructor(name, team, isPlayer = false) {
    this.name = name;
    this.team = team;
    this.isPlayer = isPlayer;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.facing = 0;          // yaw angle, 0 = +x
    this.aimPitch = 0;
    this.maxHp = 100;
    this.hp = 100;
    this.alive = true;
    this.respawnTimer = 0;
    this.weapon = WEAPONS.rifle;
    this.gear = new Set();
    this.spreadMul = 1;
    this.ammo = this.weapon.magazine;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.burstLeft = 0;   // shots still due in the current burst (burst weapons)
    this.recoil = 0;
    this.grenadeCooldown = 0;
    this.lastDamageAt = -99;
    this.revealedUntil = 0;   // briefly visible to enemies after firing
    this.kills = 0;
    this.deaths = 0;
    this.walkPhase = 0;
    this.moving = 0;
    this.crouch = false;
    this.crouchAmt = 0;       // smoothed 0..1
    this.sprinting = false;
    this.airborne = false;
    this.vy = 0;
    this.deathT = 0;
    this.buildModel();
  }

  get eyeH() { return 1.62 - this.crouchAmt * 0.5; }
  get bodyH() { return 1.8 - this.crouchAmt * 0.55; }
  get chestH() { return 1.25 - this.crouchAmt * 0.4; }
  get eyeY() { return this.pos.y + this.eyeH; }

  buildModel() {
    const g = new THREE.Group();
    const uniform = new THREE.MeshStandardMaterial({ color: this.team === 0 ? 0x3c4a5c : 0x8a7a5a, roughness: 0.9 });
    const gear = new THREE.MeshStandardMaterial({ color: this.team === 0 ? 0x2a3138 : 0x5e5440, roughness: 0.85 });
    const band = new THREE.MeshStandardMaterial({ color: TEAM_COLORS[this.team], roughness: 0.5, emissive: TEAM_COLORS[this.team], emissiveIntensity: 0.25 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc69c7a, roughness: 0.7 });
    const boot = new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.8 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.45, metalness: 0.6 });
    const add = (parent, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };

    // hips pivot so crouching can lower the upper body
    const hips = new THREE.Group(); hips.position.y = 0.92; g.add(hips);
    this.hips = hips;
    const legs = [];
    for (const side of [1, -1]) {
      const upper = new THREE.Group(); upper.position.set(0, 0, side * 0.12); hips.add(upper);
      add(upper, new THREE.CapsuleGeometry(0.085, 0.32, 3, 8), uniform, 0, -0.22, 0);
      const knee = new THREE.Group(); knee.position.y = -0.45; upper.add(knee);
      add(knee, new THREE.CapsuleGeometry(0.075, 0.32, 3, 8), uniform, 0, -0.2, 0);
      add(knee, new THREE.BoxGeometry(0.26, 0.12, 0.13), boot, 0.05, -0.43, 0);
      legs.push({ upper, knee });
    }
    this.legs = legs;

    const torso = new THREE.Group(); torso.position.y = 0.05; hips.add(torso);
    this.torso = torso;
    add(torso, new THREE.CapsuleGeometry(0.17, 0.32, 4, 10), uniform, 0, 0.3, 0).scale.set(0.85, 1, 1.15);
    add(torso, new THREE.BoxGeometry(0.3, 0.36, 0.42), gear, 0.02, 0.34, 0);             // plate carrier
    add(torso, new THREE.BoxGeometry(0.1, 0.12, 0.1), gear, 0.18, 0.24, 0.1);            // pouches
    add(torso, new THREE.BoxGeometry(0.1, 0.12, 0.1), gear, 0.18, 0.24, -0.06);
    add(torso, new THREE.BoxGeometry(0.2, 0.34, 0.32), gear, -0.22, 0.36, 0);            // backpack
    add(torso, new THREE.SphereGeometry(0.11, 12, 10), skin, 0.02, 0.74, 0);              // head
    const helmet = add(torso, new THREE.SphereGeometry(0.135, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), gear, 0, 0.77, 0);
    helmet.scale.set(1.05, 0.95, 1);
    add(torso, new THREE.TorusGeometry(0.128, 0.022, 6, 16), band, 0, 0.76, 0).rotation.x = Math.PI / 2; // team helmet band
    add(torso, new THREE.BoxGeometry(0.05, 0.04, 0.16), metal, 0.11, 0.75, 0);            // goggles
    // arms holding the rifle forward
    for (const side of [1, -1]) {
      const sh = new THREE.Group(); sh.position.set(0.02, 0.5, side * 0.2); torso.add(sh);
      const arm = add(sh, new THREE.CapsuleGeometry(0.06, 0.26, 3, 8), uniform, 0.12, -0.08, -side * 0.03);
      arm.rotation.z = Math.PI / 2.6;
      if (side === 1) add(sh, new THREE.BoxGeometry(0.06, 0.08, 0.13), band, 0.04, -0.02, 0.01); // armband
      const fore = add(sh, new THREE.CapsuleGeometry(0.05, 0.24, 3, 8), uniform, 0.36, -0.12, -side * (side === 1 ? 0.12 : 0.02));
      fore.rotation.z = Math.PI / 2;
    }
    // rifle
    const gun = new THREE.Group(); gun.position.set(0.25, 0.4, 0.02); torso.add(gun);
    add(gun, new THREE.BoxGeometry(0.5, 0.08, 0.06), metal, 0.12, 0, 0);
    add(gun, new THREE.CylinderGeometry(0.014, 0.014, 0.36, 6), metal, 0.52, 0.01, 0).rotation.z = Math.PI / 2;
    add(gun, new THREE.BoxGeometry(0.06, 0.16, 0.04), metal, 0.1, -0.1, 0).rotation.z = -0.2;
    add(gun, new THREE.BoxGeometry(0.22, 0.09, 0.05), metal, -0.2, -0.02, 0);
    this.gun = gun;

    // Teammate marker (enemies have no markers; you must spot them)
    if (!this.isPlayer) {
      const mk = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0),
        new THREE.MeshBasicMaterial({ color: TEAM_COLORS[this.team], depthTest: false, transparent: true, opacity: 0.9 }));
      mk.scale.y = 1.5; mk.position.y = 2.25; mk.renderOrder = 20;
      mk.visible = this.team === 0;
      this.marker = mk; g.add(mk);
    }
    bakeModel(g);
    this.mesh = g;
  }

  applyLoadout(lo) {
    this.weapon = WEAPONS[lo.weapon] || WEAPONS.rifle;
    this.gear = new Set(lo.gear || []);
    this.camo = lo.camo || 'black';
    this.maxHp = this.gear.has('vest') ? 125 : 100;
  }

  spawn(x, z, terrain) {
    this.pos.set(x, terrain.heightAt(x, z), z);
    this.hp = this.maxHp;
    this.alive = true;
    this.ammo = this.weapon.magazine;
    this.reloadTimer = 0; this.burstLeft = 0;
    this.lastDamageAt = -99;
    this.crouch = false; this.crouchAmt = 0; this.airborne = false; this.vy = 0;
    this.mesh.visible = !this.isPlayer;
    this.mesh.rotation.set(0, 0, 0);
    this.facing = this.team === 0 ? -Math.PI / 2 : Math.PI / 2;
    this.aimPitch = 0;
  }

  jump() {
    if (!this.alive || this.airborne) return;
    if (this.crouch) { this.crouch = false; return; }
    this.vy = JUMP_V; this.airborne = true;
  }

  // dir: {x,z} with length 0..1 (world space)
  move(dir, dt, terrain, others) {
    const len = Math.hypot(dir.x, dir.z);
    this.moving = Math.min(1, len);
    const ground = terrain.heightAt(this.pos.x, this.pos.z);
    if (len < 0.05) {
      if (!this.airborne) this.vel.set(0, 0, 0);
    } else {
      const nx = dir.x / len, nz = dir.z / len;
      const probe = 0.6;
      const grade = (terrain.heightAt(this.pos.x + nx * probe, this.pos.z + nz * probe) - ground) / probe;
      let speed = SPEED * Math.min(1, len) * (this.gear.has('boots') ? 1.08 : 1) * (this.weapon.moveMul ?? 1);
      if (this.sprinting && !this.crouch) speed *= SPRINT;
      if (this.crouch) speed *= CROUCH_SPEED;
      if (!this.airborne) {
        if (grade > 0) speed /= 1 + grade * 1.8;          // uphill is slow
        else speed *= 1 + Math.min(0.5, -grade) * 0.3;     // downhill a bit faster
        if (terrain.isWater(this.pos.x, this.pos.z)) speed *= 0.5; // wading
      }
      if (this.reloadTimer > 0) speed *= 0.85;
      if (this.airborne) {
        // limited air control: keep momentum, steer a little
        this.vel.x += (nx * speed - this.vel.x) * Math.min(1, dt * 2);
        this.vel.z += (nz * speed - this.vel.z) * Math.min(1, dt * 2);
      } else this.vel.set(nx * speed, 0, nz * speed);
    }
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp > 0.01) {
      const step = sp * dt, nx = this.vel.x / sp, nz = this.vel.z / sp;
      const feet = this.pos.y;
      const tryMove = (mx, mz) => {
        const tx = this.pos.x + mx * step, tz = this.pos.z + mz * step;
        const th = terrain.heightAt(tx, tz);
        if (Math.abs(tx) > PLAY_LIMIT || Math.abs(tz) > PLAY_LIMIT) return false;
        if (this.airborne) { if (th > feet + 0.35) return false; }
        else if ((th - feet) / Math.max(1e-4, step) > MAX_GRADE && th - feet > 0.02) return false;
        this.pos.x = tx; this.pos.z = tz;
        return true;
      };
      if (!tryMove(nx, nz)) { if (!tryMove(nx, 0) && !tryMove(0, nz)) { this.vel.x = this.vel.z = 0; } }
      this.walkPhase += step * 2.6;
    }
    // obstacle push-out (can stand on top of low cover by jumping)
    for (let pass = 0; pass < 2; pass++) {
      for (const c of terrain.collidersNear(this.pos.x, this.pos.z)) {
        if (this.pos.y > c.top - 0.05) continue;
        const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
        const d = Math.hypot(dx, dz), min = c.r + RADIUS;
        if (d < min && d > 1e-4) { this.pos.x = c.x + dx / d * min; this.pos.z = c.z + dz / d * min; }
      }
    }
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const dx = this.pos.x - o.pos.x, dz = this.pos.z - o.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < RADIUS * 2 && d > 1e-4) { this.pos.x += dx / d * (RADIUS * 2 - d) * 0.5; this.pos.z += dz / d * (RADIUS * 2 - d) * 0.5; }
    }
  }

  // ground height including the tops of obstacles we stand on
  supportAt(terrain) {
    let h = terrain.heightAt(this.pos.x, this.pos.z);
    for (const c of terrain.collidersNear(this.pos.x, this.pos.z)) {
      if (c.top < 3 + c.base && (this.pos.x - c.x) ** 2 + (this.pos.z - c.z) ** 2 < c.r * c.r && this.pos.y >= c.top - 0.3) h = Math.max(h, c.top);
    }
    return h;
  }

  update(dt, time, terrain) {
    if (!this.alive) { this.deathT += dt; return; }
    const ground = this.supportAt(terrain);
    if (this.airborne) {
      this.vy -= GRAVITY * dt;
      this.pos.y += this.vy * dt;
      if (this.pos.y <= ground) { this.pos.y = ground; this.airborne = false; this.landSpeed = -this.vy; this.vy = 0; this.landedAt = time; }
    } else if (ground < this.pos.y - 0.4) {
      this.airborne = true; this.vy = 0; // walked off an edge
    } else {
      this.pos.y = ground;
    }
    this.crouchAmt += ((this.crouch ? 1 : 0) - this.crouchAmt) * Math.min(1, dt * 10);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.recoil = Math.max(0, this.recoil - dt * 0.08);
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) { this.reloadTimer = 0; this.ammo = this.weapon.magazine; }
    }
    if (time - this.lastDamageAt > 5 && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + (this.gear.has('medkit') ? 24 : 12) * dt);
  }

  startReload() {
    if (this.reloadTimer > 0 || this.ammo === this.weapon.magazine || !this.alive) return;
    this.reloadTimer = this.weapon.reloadTime;
    this.burstLeft = 0;
  }

  canFire() { return this.alive && this.fireCooldown <= 0 && this.reloadTimer <= 0 && this.ammo > 0 && !this.sprinting; }

  currentSpread() {
    let s = this.weapon.baseSpread + this.weapon.moveSpread * this.moving + this.recoil;
    if (this.airborne) s += this.weapon.airSpread;
    s *= 1 - this.crouchAmt * 0.35;
    if (this.ads) s *= this.weapon.adsSpread ?? 0.35;
    return s * this.spreadMul;
  }

  syncMesh() {
    const m = this.mesh;
    m.position.copy(this.pos);
    if (!this.alive) {
      // fall over
      const k = Math.min(1, this.deathT * 2.5);
      m.rotation.set(0, -this.facing, -k * Math.PI / 2 * 0.95);
      m.position.y = this.pos.y + k * 0.15;
      return;
    }
    m.rotation.set(0, -this.facing, 0);
    const c = this.crouchAmt;
    const swing = Math.sin(this.walkPhase) * (0.65 + (this.sprinting ? 0.25 : 0)) * this.moving * (this.airborne ? 0.2 : 1);
    this.hips.position.y = 0.92 - c * 0.42;
    this.legs[0].upper.rotation.z = swing + c * 1.2;
    this.legs[1].upper.rotation.z = -swing + c * 0.9;
    this.legs[0].knee.rotation.z = -Math.max(0, -swing) * 0.9 - c * 2.0;
    this.legs[1].knee.rotation.z = -Math.max(0, swing) * 0.9 - c * 1.7;
    if (this.airborne) { this.legs[0].knee.rotation.z -= 0.6; this.legs[1].knee.rotation.z -= 0.4; }
    this.torso.rotation.z = (this.sprinting ? -0.15 : 0) - c * 0.15;
    this.gun.rotation.z = this.aimPitch;
  }
}

// Merge the many small parts of each animated pivot into one vertex-coloured mesh.
// Cuts a soldier from ~30 draw calls (x2 with shadows) to 8.
const sharedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.1 });
function bakeModel(root) {
  const groups = [];
  root.traverse((o) => { if (o.isGroup || o === root) groups.push(o); });
  for (const grp of groups) {
    const parts = grp.children.filter((c) => c.isMesh && c.material.isMeshStandardMaterial);
    if (parts.length === 0) continue;
    const geos = parts.map((m) => {
      m.updateMatrix();
      let geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      geo.applyMatrix4(m.matrix);
      for (const k of Object.keys(geo.attributes)) if (!['position', 'normal'].includes(k)) geo.deleteAttribute(k);
      const c = m.material.color, n = geo.attributes.position.count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return geo;
    });
    for (const m of parts) grp.remove(m);
    const merged = new THREE.Mesh(mergeGeometries(geos), sharedMat);
    merged.castShadow = true;
    grp.add(merged);
  }
}
