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

  // Soldier built from simple shapes, then baked into one mesh per animated pivot.
  // Realistic proportions and kit (plate carrier, helmet, headset, gloves, boots, rifle),
  // but deliberately no wounds or gore: the game targets an age rating of 12.
  buildModel() {
    const g = new THREE.Group();
    const t = this.team;
    const P = {
      uniform: { c: t === 0 ? 0x46525e : 0x8c7a58, p: 1 },
      gear: { c: t === 0 ? 0x313a44 : 0x6c5e45, p: 3 },
      strap: { c: t === 0 ? 0x272e36 : 0x564b37, p: 3 },
      scarf: { c: t === 0 ? 0x3d4650 : 0x7d6e52, p: 3 },
      band: { c: TEAM_COLORS[t], p: 4 },
      skin: { c: SKIN_TONES[nameHash(this.name) % SKIN_TONES.length], p: 0 },
      glove: { c: 0x2b2a28, p: 3 },
      boot: { c: t === 0 ? 0x26231f : 0x5c4b37, p: 3 },
      sole: { c: 0x171615, p: 3 },
      metal: { c: 0x1e1f21, p: 2 },
      polymer: { c: 0x2b2c2e, p: 3 },
      lens: { c: 0x10171c, p: 2 },
    };
    const add = (parent, geo, paint, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, PART_MAT);
      m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
      m.userData.paint = paint; parent.add(m); return m;
    };
    const ball = (parent, paint, x, y, z, rx, ry, rz, seg = 12) => add(parent, new THREE.SphereGeometry(1, seg, Math.max(6, seg - 4)), paint, x, y, z, 0, 0, 0, rx, ry, rz);
    const box = (parent, paint, w, h, d, x, y, z, rz = 0, ry = 0) => add(parent, new THREE.BoxGeometry(w, h, d), paint, x, y, z, 0, ry, rz);
    // tapered limb segment from a to b, with a joint ball at b
    const seg = (parent, a, b, r1, r2, paint, joint = true) => {
      const d = b.clone().sub(a), len = d.length();
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, 10, 1, true), PART_MAT);
      m.position.copy(a).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(UP, d.normalize());
      m.userData.paint = paint; parent.add(m);
      if (joint) ball(parent, paint, b.x, b.y, b.z, r2, r2, r2, 10);
    };
    const rod = (parent, paint, r, len, x, y, z) => add(parent, new THREE.CylinderGeometry(r, r, len, 8), paint, x, y, z, 0, 0, Math.PI / 2);
    const V = (x, y, z) => new THREE.Vector3(x, y, z);

    // hips pivot so crouching can lower the upper body
    const hips = new THREE.Group(); hips.position.y = 0.92; g.add(hips);
    this.hips = hips;
    ball(hips, P.uniform, 0, 0.03, 0, 0.13, 0.12, 0.19, 14);                          // pelvis
    add(hips, new THREE.CylinderGeometry(1, 1, 0.055, 18), P.strap, 0, 0.09, 0, 0, 0, 0, 0.14, 1, 0.2); // belt
    box(hips, P.metal, 0.02, 0.04, 0.05, 0.14, 0.09, 0);                                 // buckle
    box(hips, P.gear, 0.06, 0.1, 0.05, -0.03, 0.0, 0.21);                               // dump pouch
    const legs = [];
    for (const side of [1, -1]) {
      const upper = new THREE.Group(); upper.position.set(0, 0, side * 0.1); hips.add(upper);
      ball(upper, P.uniform, 0, 0, 0, 0.095, 0.095, 0.095, 10);
      seg(upper, V(0, 0, 0), V(0.01, -0.44, 0), 0.096, 0.068, P.uniform, false);
      box(upper, P.uniform, 0.12, 0.13, 0.035, 0.0, -0.2, side * 0.085);                 // cargo pocket
      const knee = new THREE.Group(); knee.position.set(0.01, -0.44, 0); upper.add(knee);
      ball(knee, P.uniform, 0, 0, 0, 0.068, 0.068, 0.068, 10);
      ball(knee, P.gear, 0.055, -0.01, 0, 0.035, 0.065, 0.06, 10);                       // knee pad
      seg(knee, V(0, 0, 0), V(0, -0.36, 0), 0.066, 0.05, P.uniform, false);
      add(knee, new THREE.CylinderGeometry(0.058, 0.063, 0.13, 10), P.boot, 0, -0.39, 0); // boot shaft
      box(knee, P.boot, 0.22, 0.08, 0.1, 0.05, -0.445, 0);                               // foot
      ball(knee, P.boot, 0.16, -0.44, 0, 0.065, 0.045, 0.052, 10);                        // toe cap
      box(knee, P.sole, 0.27, 0.025, 0.108, 0.06, -0.485, 0);                            // sole
      legs.push({ upper, knee });
    }
    this.legs = legs;

    const torso = new THREE.Group(); torso.position.y = 0.05; hips.add(torso);
    this.torso = torso;
    add(torso, new THREE.CylinderGeometry(0.14, 0.13, 0.24, 14), P.uniform, 0, 0.12, 0, 0, 0, 0, 0.85, 1, 1.2); // abdomen
    ball(torso, P.uniform, 0, 0.35, 0, 0.13, 0.19, 0.2, 14);                             // chest
    for (const side of [1, -1]) ball(torso, P.uniform, 0, 0.47, side * 0.19, 0.072, 0.072, 0.072, 10); // shoulders
    // plate carrier with pouches, straps and a radio
    box(torso, P.gear, 0.06, 0.3, 0.31, 0.115, 0.34, 0);
    box(torso, P.gear, 0.05, 0.3, 0.31, -0.115, 0.36, 0);
    add(torso, new THREE.CylinderGeometry(1, 1, 0.13, 18, 1, true), P.gear, 0, 0.24, 0, 0, 0, 0, 0.135, 1, 0.195); // cummerbund
    for (const side of [1, -1]) box(torso, P.strap, 0.25, 0.03, 0.05, 0, 0.5, side * 0.11);
    for (const z of [-0.08, 0, 0.08]) box(torso, P.gear, 0.045, 0.11, 0.07, 0.165, 0.26, z);
    box(torso, P.band, 0.006, 0.045, 0.075, 0.147, 0.44, -0.075);                        // team patch
    box(torso, P.gear, 0.07, 0.28, 0.2, -0.17, 0.37, 0);                                 // hydration pack
    box(torso, P.polymer, 0.05, 0.12, 0.06, -0.21, 0.42, -0.1);                          // radio
    add(torso, new THREE.CylinderGeometry(0.004, 0.006, 0.3, 4), P.metal, -0.22, 0.62, -0.1); // antenna
    // neck, face and head
    add(torso, new THREE.CylinderGeometry(0.05, 0.056, 0.1, 10), P.skin, 0.005, 0.6, 0);
    add(torso, new THREE.CylinderGeometry(0.074, 0.08, 0.1, 14), P.scarf, 0.015, 0.645, 0, 0, 0, 0.12); // neck gaiter
    ball(torso, P.skin, 0.01, 0.735, 0, 0.1, 0.118, 0.086, 14);                          // head
    ball(torso, P.skin, 0.1, 0.718, 0, 0.022, 0.03, 0.018, 8);                           // nose
    box(torso, P.lens, 0.025, 0.034, 0.165, 0.094, 0.752, 0);                            // glasses
    box(torso, P.metal, 0.06, 0.008, 0.008, 0.06, 0.752, 0.084);                         // glasses arms
    box(torso, P.metal, 0.06, 0.008, 0.008, 0.06, 0.752, -0.084);
    add(torso, new THREE.SphereGeometry(0.136, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), P.gear, 0, 0.77, 0, 0, 0, 0, 1.05, 0.95, 1.0); // helmet
    add(torso, new THREE.TorusGeometry(0.14, 0.012, 6, 24), P.band, 0.0, 0.775, 0, Math.PI / 2, 0, 0, 1.05, 1, 1); // team helmet band
    box(torso, P.metal, 0.03, 0.045, 0.05, 0.142, 0.82, 0);                              // NVG mount
    for (const side of [1, -1]) {
      box(torso, P.polymer, 0.1, 0.016, 0.012, 0.01, 0.79, side * 0.14);                 // helmet rails
      add(torso, new THREE.CylinderGeometry(0.042, 0.042, 0.035, 12), P.polymer, 0, 0.725, side * 0.097, Math.PI / 2); // headset cups
    }
    add(torso, new THREE.TorusGeometry(0.13, 0.008, 4, 16, Math.PI), P.polymer, 0, 0.725, 0, 0, Math.PI / 2, 0, 1, 1.05, 1); // headset band

    // arms + rifle pivot at shoulder height, pitched with the aim
    const arms = new THREE.Group(); arms.position.set(0, 0.47, 0); torso.add(arms);
    const sR = V(0, 0, 0.19), eR = V(0.03, -0.25, 0.23), hR = V(0.2, -0.045, 0.085);
    const sL = V(0, 0, -0.19), eL = V(0.24, -0.2, -0.1), hL = V(0.42, -0.02, 0.07);
    seg(arms, sR, eR, 0.058, 0.047, P.uniform); seg(arms, eR, hR, 0.046, 0.036, P.uniform, false);
    seg(arms, sL, eL, 0.058, 0.047, P.uniform); seg(arms, eL, hL, 0.046, 0.036, P.uniform, false);
    seg(arms, sR.clone().lerp(eR, 0.3), sR.clone().lerp(eR, 0.5), 0.06, 0.058, P.band, false); // armband
    ball(arms, P.glove, hR.x, hR.y, hR.z, 0.05, 0.04, 0.042, 10);
    ball(arms, P.glove, hL.x, hL.y, hL.z, 0.055, 0.038, 0.045, 10);
    const y = 0.03, z = 0.08; // rifle axis
    box(arms, P.polymer, 0.02, 0.11, 0.045, -0.035, y - 0.015, z);                     // butt pad
    box(arms, P.polymer, 0.14, 0.06, 0.04, 0.04, y - 0.005, z);                          // stock
    rod(arms, P.metal, 0.016, 0.12, 0.15, y, z);                                         // buffer tube
    box(arms, P.metal, 0.22, 0.065, 0.045, 0.26, y, z);                                  // receiver
    box(arms, P.polymer, 0.034, 0.09, 0.03, 0.2, y - 0.07, z, -0.3);                     // pistol grip
    box(arms, P.metal, 0.045, 0.13, 0.028, 0.3, y - 0.085, z, -0.18);                    // magazine
    box(arms, P.metal, 0.25, 0.055, 0.05, 0.49, y + 0.005, z);                           // handguard
    box(arms, P.metal, 0.46, 0.012, 0.022, 0.37, y + 0.038, z);                          // top rail
    rod(arms, P.metal, 0.011, 0.16, 0.69, y + 0.01, z);                                  // barrel
    rod(arms, P.metal, 0.017, 0.05, 0.785, y + 0.01, z);                                 // muzzle device
    box(arms, P.metal, 0.06, 0.03, 0.026, 0.27, y + 0.058, z);                           // optic mount
    rod(arms, P.metal, 0.022, 0.11, 0.27, y + 0.09, z);                                  // optic
    ball(arms, P.lens, 0.326, y + 0.09, z, 0.004, 0.019, 0.019, 8);
    this.gun = arms;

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
    this.emblem = lo.emblem || null;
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
        if (terrain.slabBlocks(tx, tz, feet)) return false; // side of a staircase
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
        if (this.pos.y > c.top - 0.05 || this.pos.y + 1.5 < c.base) continue; // on top of it, or it is overhead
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
    let h = Math.max(terrain.heightAt(this.pos.x, this.pos.z), terrain.surfaceAt(this.pos.x, this.pos.z, this.pos.y));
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

const UP = new THREE.Vector3(0, 1, 0);
const SKIN_TONES = [0xa87a5c, 0x93664a, 0x7a5038, 0x5c3a25, 0x45291a];
function nameHash(s) { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; }
const PART_MAT = new THREE.MeshBasicMaterial(); // placeholder until the parts are baked

// One material for every soldier. Each vertex carries a colour and a paint id:
// 0 skin, 1 camouflage fabric, 2 metal/glass, 3 plain fabric/polymer, 4 team colour (slight glow).
// The camouflage and weave are procedural noise in the shader, so there is no texture to load.
const sharedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
sharedMat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float paint;\nvarying float vPaint;\nvarying vec3 vObj;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint;\nvObj = position;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vPaint;
      varying vec3 vObj;
      float sfHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float sfNoise(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(sfHash(i), sfHash(i + vec3(1, 0, 0)), f.x), mix(sfHash(i + vec3(0, 1, 0)), sfHash(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(sfHash(i + vec3(0, 0, 1)), sfHash(i + vec3(1, 0, 1)), f.x), mix(sfHash(i + vec3(0, 1, 1)), sfHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      float pid = floor(vPaint + 0.5);
      float weave = 0.93 + 0.1 * sfNoise(vObj * 140.0);
      if (pid == 1.0) {
        float n1 = sfNoise(vObj * 8.0 + 1.7) * 0.75 + sfNoise(vObj * 23.0) * 0.25;
        float n2 = sfNoise(vObj * 13.0 + 5.3) * 0.7 + sfNoise(vObj * 31.0 + 2.0) * 0.3;
        float dark = smoothstep(0.56, 0.6, n1), light = smoothstep(0.6, 0.64, n2) * (1.0 - dark);
        diffuseColor.rgb *= mix(1.0, 0.62, dark) * mix(1.0, 1.2, light) * weave;
      } else if (pid == 3.0) {
        diffuseColor.rgb *= weave;
      } else if (pid == 0.0) {
        diffuseColor.rgb *= 0.96 + 0.08 * sfNoise(vObj * 60.0);
      }`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      if (pid == 2.0) { metalnessFactor = 0.55; roughnessFactor = 0.38; }
      else if (pid == 0.0) { roughnessFactor = 0.78; }
      else if (pid == 4.0) { roughnessFactor = 0.5; }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (pid == 4.0) totalEmissiveRadiance += diffuseColor.rgb * 0.3;`);
};

// Merge the many small parts of each animated pivot into one mesh (8 draw calls per soldier).
function bakeModel(root) {
  const groups = [];
  root.traverse((o) => { if (o.isGroup || o === root) groups.push(o); });
  for (const grp of groups) {
    const parts = grp.children.filter((c) => c.isMesh && c.userData.paint);
    if (parts.length === 0) continue;
    const c = new THREE.Color();
    const geos = parts.map((m) => {
      m.updateMatrix();
      let geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      geo.applyMatrix4(m.matrix);
      for (const k of Object.keys(geo.attributes)) if (!['position', 'normal'].includes(k)) geo.deleteAttribute(k);
      const { c: hex, p } = m.userData.paint, n = geo.attributes.position.count;
      c.setHex(hex);
      const col = new Float32Array(n * 3), paint = new Float32Array(n).fill(p);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('paint', new THREE.BufferAttribute(paint, 1));
      m.geometry.dispose();
      return geo;
    });
    for (const m of parts) grp.remove(m);
    const merged = new THREE.Mesh(mergeGeometries(geos), sharedMat);
    merged.castShadow = true;
    grp.add(merged);
  }
}
