// A fighter: model, movement over terrain, health and weapon state.
import * as THREE from 'three';
import { PLAY_LIMIT, MAX_GRADE, WATER_LEVEL } from './terrain.js';

export const TEAM_COLORS = [0x2f6fd6, 0xd6452f];
export const WEAPON = {
  magazine: 24,
  fireInterval: 0.115,
  reloadTime: 2.1,
  bulletSpeed: 95,      // m/s, bullets drop under gravity
  damage: 16,
  headMultiplier: 1.8,
  baseSpread: 0.012,
  moveSpread: 0.035,
  recoil: 0.012,
  maxRange: 70,
};
export const EYE = 1.6, CHEST = 1.2, RADIUS = 0.42;
const SPEED = 5.0;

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
    this.ammo = WEAPON.magazine;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.recoil = 0;
    this.grenadeCooldown = 0;
    this.lastDamageAt = -99;
    this.revealedUntil = 0;   // briefly visible to enemies after firing
    this.kills = 0;
    this.deaths = 0;
    this.walkPhase = 0;
    this.moving = 0;
    this.buildModel();
  }

  buildModel() {
    const g = new THREE.Group();
    const teamMat = new THREE.MeshLambertMaterial({ color: TEAM_COLORS[this.team] });
    const gearMat = new THREE.MeshLambertMaterial({ color: 0x3b3d33 });
    const skinMat = new THREE.MeshLambertMaterial({ color: 0xc9a27e });
    const gunMat = new THREE.MeshLambertMaterial({ color: 0x1e1e1e });
    const legGeo = new THREE.BoxGeometry(0.2, 0.8, 0.22);
    legGeo.translate(0, -0.4, 0);
    this.legL = new THREE.Mesh(legGeo, gearMat); this.legL.position.set(0, 0.85, 0.13);
    this.legR = new THREE.Mesh(legGeo, gearMat); this.legR.position.set(0, 0.85, -0.13);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.62, 0.5), teamMat);
    torso.position.y = 1.16;
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.4, 0.52), gearMat);
    vest.position.set(0.01, 1.2, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), skinMat);
    head.position.y = 1.62;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.175, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), teamMat);
    helmet.position.y = 1.64;
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.09, 0.08), gunMat);
    gun.position.set(0.42, 1.3, -0.16);
    this.gun = gun;
    for (const m of [this.legL, this.legR, torso, vest, head, helmet, gun]) { m.castShadow = true; g.add(m); }

    // Team ring on the ground for readability
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 24),
      new THREE.MeshBasicMaterial({ color: TEAM_COLORS[this.team], transparent: true, opacity: this.isPlayer ? 0.95 : 0.6 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    g.add(ring);

    // Health bar (billboarded each frame)
    const bar = new THREE.Group();
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.12), new THREE.MeshBasicMaterial({ color: 0x111111, depthTest: false }));
    const fgGeo = new THREE.PlaneGeometry(1, 0.12); fgGeo.translate(0.5, 0, 0);
    const fg = new THREE.Mesh(fgGeo, new THREE.MeshBasicMaterial({ color: this.team === 0 ? 0x5fd35f : 0xe04a3a, depthTest: false }));
    fg.position.set(-0.5, 0, 0.001);
    bg.renderOrder = fg.renderOrder = 10;
    bar.add(bg, fg);
    bar.position.y = 2.25;
    this.hpBar = bar; this.hpFill = fg;
    g.add(bar);

    this.mesh = g;
  }

  get eyeY() { return this.pos.y + EYE; }

  spawn(x, z, terrain) {
    this.pos.set(x, terrain.heightAt(x, z), z);
    this.hp = this.maxHp;
    this.alive = true;
    this.ammo = WEAPON.magazine;
    this.reloadTimer = 0;
    this.lastDamageAt = -99;
    this.mesh.visible = true;
    this.mesh.rotation.set(0, 0, 0);
    this.facing = this.team === 0 ? -Math.PI / 2 : Math.PI / 2;
  }

  // dir: {x,z} with length 0..1
  move(dir, dt, terrain, others) {
    const len = Math.hypot(dir.x, dir.z);
    this.moving = Math.min(1, len);
    if (len < 0.05) { this.vel.set(0, 0, 0); return; }
    const nx = dir.x / len, nz = dir.z / len;
    const h0 = this.pos.y;
    // look-ahead sample to compute grade in the direction of travel
    const probe = 0.6;
    const hAhead = terrain.heightAt(this.pos.x + nx * probe, this.pos.z + nz * probe);
    const grade = (hAhead - h0) / probe;
    let speed = SPEED * Math.min(1, len);
    if (grade > 0) speed /= 1 + grade * 1.8;      // uphill is slow
    else speed *= 1 + Math.min(0.5, -grade) * 0.3; // downhill a bit faster
    if (h0 < WATER_LEVEL - 0.15) speed *= 0.5;      // wading
    if (this.reloadTimer > 0) speed *= 0.85;

    const step = speed * dt;
    const tryMove = (mx, mz) => {
      const tx = this.pos.x + mx * step, tz = this.pos.z + mz * step;
      const th = terrain.heightAt(tx, tz);
      const g = (th - h0) / Math.max(1e-4, step);
      if (g > MAX_GRADE && th - h0 > 0.02) return false;
      if (Math.abs(tx) > PLAY_LIMIT || Math.abs(tz) > PLAY_LIMIT) return false;
      this.pos.x = tx; this.pos.z = tz;
      return true;
    };
    if (!tryMove(nx, nz)) {
      // slide along the slope
      if (!tryMove(nx, 0) && !tryMove(0, nz)) { /* blocked */ }
    }
    // obstacle push-out
    for (let pass = 0; pass < 2; pass++) {
      for (const c of terrain.collidersNear(this.pos.x, this.pos.z)) {
        const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
        const d = Math.hypot(dx, dz), min = c.r + RADIUS;
        if (d < min && d > 1e-4) { this.pos.x = c.x + dx / d * min; this.pos.z = c.z + dz / d * min; }
      }
    }
    // separation from other fighters
    for (const o of others) {
      if (o === this || !o.alive) continue;
      const dx = this.pos.x - o.pos.x, dz = this.pos.z - o.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < RADIUS * 2 && d > 1e-4) { this.pos.x += dx / d * (RADIUS * 2 - d) * 0.5; this.pos.z += dz / d * (RADIUS * 2 - d) * 0.5; }
    }
    this.vel.set(nx * speed, 0, nz * speed);
    this.walkPhase += step * 2.6;
  }

  update(dt, time, terrain) {
    if (!this.alive) return;
    this.pos.y = terrain.heightAt(this.pos.x, this.pos.z);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.recoil = Math.max(0, this.recoil - dt * 0.08);
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) { this.reloadTimer = 0; this.ammo = WEAPON.magazine; }
    }
    if (time - this.lastDamageAt > 4.5 && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + 14 * dt);
  }

  startReload() {
    if (this.reloadTimer > 0 || this.ammo === WEAPON.magazine || !this.alive) return;
    this.reloadTimer = WEAPON.reloadTime;
  }

  canFire() { return this.alive && this.fireCooldown <= 0 && this.reloadTimer <= 0 && this.ammo > 0; }

  currentSpread() { return WEAPON.baseSpread + WEAPON.moveSpread * this.moving + this.recoil; }

  syncMesh(camera) {
    const m = this.mesh;
    m.position.copy(this.pos);
    m.rotation.y = -this.facing;
    const swing = Math.sin(this.walkPhase) * 0.6 * this.moving;
    this.legL.rotation.z = swing;
    this.legR.rotation.z = -swing;
    this.gun.rotation.z = this.aimPitch;
    this.hpFill.scale.x = Math.max(0.001, this.hp / this.maxHp);
    this.hpBar.quaternion.copy(m.quaternion).invert().multiply(camera.quaternion);
    this.hpBar.visible = this.alive;
  }
}
