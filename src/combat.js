// Ballistics: bullets with gravity, bouncing grenades, impacts and explosions.
import * as THREE from 'three';
import { WEAPON, CHEST, RADIUS } from './fighter.js';

const G = 9.81;
export const GRENADE = { fuse: 2.2, radius: 5.5, damage: 95, cooldown: 9, maxThrow: 20 };

export class Combat {
  constructor(scene, terrain, game) {
    this.scene = scene; this.t = terrain; this.game = game;
    this.bullets = [];
    this.grenades = [];
    this.fx = [];
    this.tracerGeo = new THREE.BoxGeometry(1, 0.035, 0.035);
    this.tracerGeo.translate(-0.5, 0, 0);
    this.tracerMats = [
      new THREE.MeshBasicMaterial({ color: 0xbfe0ff, transparent: true, opacity: 0.9 }),
      new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.9 }),
    ];
    this.puffGeo = new THREE.SphereGeometry(0.18, 6, 4);
    this.puffMat = new THREE.MeshBasicMaterial({ color: 0xc8b89a, transparent: true, opacity: 0.8 });
    this.bloodMat = new THREE.MeshBasicMaterial({ color: 0x9a1a14, transparent: true, opacity: 0.85 });
    this.flashMat = new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 1 });
    this.boomMat = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9 });
    this.smokeMat = new THREE.MeshLambertMaterial({ color: 0x555555, transparent: true, opacity: 0.6 });
    this.grenadeGeo = new THREE.SphereGeometry(0.11, 8, 6);
    this.grenadeMat = new THREE.MeshLambertMaterial({ color: 0x3a4a2a });

    // Trajectory preview for the player's grenade
    const pts = new Float32Array(60 * 3);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    this.preview = new THREE.Line(pg, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.4, gapSize: 0.25, transparent: true, opacity: 0.85 }));
    this.preview.visible = false;
    this.preview.frustumCulled = false;
    const mk = new THREE.Mesh(new THREE.RingGeometry(GRENADE.radius - 0.15, GRENADE.radius, 40),
      new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: false }));
    mk.rotation.x = -Math.PI / 2;
    mk.renderOrder = 5;
    this.previewMarker = mk; mk.visible = false;
    scene.add(this.preview, mk);
  }

  // Fire a bullet from shooter toward a 3D aim point.
  fire(shooter, aim, time) {
    if (!shooter.canFire()) return false;
    const muzzleY = shooter.pos.y + 1.32;
    const start = new THREE.Vector3(
      shooter.pos.x + Math.cos(shooter.facing) * 0.75, muzzleY, shooter.pos.z + Math.sin(shooter.facing) * 0.75);
    const dir = new THREE.Vector3().subVectors(aim, start);
    const dist = dir.length();
    // compensate for bullet drop
    const tFlight = dist / WEAPON.bulletSpeed;
    dir.y += 0.5 * G * tFlight * tFlight;
    dir.normalize();
    // spread
    const s = shooter.currentSpread();
    const yaw = Math.atan2(dir.z, dir.x) + (Math.random() - 0.5) * 2 * s;
    const pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) + (Math.random() - 0.5) * s;
    dir.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
    shooter.aimPitch = pitch;

    const mesh = new THREE.Mesh(this.tracerGeo, this.tracerMats[shooter.team]);
    this.scene.add(mesh);
    this.bullets.push({ pos: start, vel: dir.multiplyScalar(WEAPON.bulletSpeed), owner: shooter, travelled: 0, mesh });
    shooter.ammo--;
    shooter.fireCooldown = WEAPON.fireInterval;
    shooter.recoil = Math.min(0.06, shooter.recoil + WEAPON.recoil);
    shooter.revealedUntil = time + 1.2;
    if (shooter.ammo === 0) shooter.startReload();
    this.spawnFx(start.clone(), this.flashMat, 0.06, 0.25, 2.5);
    this.game.onShot?.(shooter);
    return true;
  }

  throwGrenade(thrower, tx, tz) {
    if (!thrower.alive || thrower.grenadeCooldown > 0) return false;
    const v0 = this.throwVelocity(thrower, tx, tz);
    const mesh = new THREE.Mesh(this.grenadeGeo, this.grenadeMat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    const pos = new THREE.Vector3(thrower.pos.x, thrower.pos.y + 1.6, thrower.pos.z);
    this.grenades.push({ pos, vel: v0, fuse: GRENADE.fuse, owner: thrower, mesh });
    thrower.grenadeCooldown = GRENADE.cooldown;
    return true;
  }

  // 45°-ish lob; accounts for height difference to the target.
  throwVelocity(thrower, tx, tz) {
    const dx = tx - thrower.pos.x, dz = tz - thrower.pos.z;
    const d = Math.max(1, Math.min(GRENADE.maxThrow, Math.hypot(dx, dz)));
    const dh = this.t.heightAt(tx, tz) - (thrower.pos.y + 1.6);
    const ang = Math.PI / 4;
    const c = Math.cos(ang), tn = Math.tan(ang);
    const denom = 2 * c * c * (d * tn - dh);
    const v = denom > 0.1 ? Math.sqrt((G * d * d) / denom) : 16;
    const vh = Math.min(17, v) * c, vy = Math.min(17, v) * Math.sin(ang);
    const n = Math.hypot(dx, dz) || 1;
    return new THREE.Vector3(dx / n * vh, vy, dz / n * vh);
  }

  showPreview(thrower, tx, tz) {
    const v = this.throwVelocity(thrower, tx, tz);
    const p = new THREE.Vector3(thrower.pos.x, thrower.pos.y + 1.6, thrower.pos.z);
    const arr = this.preview.geometry.attributes.position.array;
    let n = 0;
    for (; n < 60; n++) {
      arr[n * 3] = p.x; arr[n * 3 + 1] = p.y; arr[n * 3 + 2] = p.z;
      if (this.t.solidAt(p.x, p.y, p.z) && n > 2) break;
      for (let s = 0; s < 3; s++) { v.y -= G * 0.02; p.addScaledVector(v, 0.02); }
    }
    const count = Math.min(60, n + 1);
    this.preview.geometry.setDrawRange(0, count);
    this.preview.geometry.attributes.position.needsUpdate = true;
    this.preview.computeLineDistances();
    this.preview.visible = true;
    this.previewMarker.visible = true;
    this.previewMarker.position.set(p.x, this.t.heightAt(p.x, p.z) + 0.15, p.z);
  }
  hidePreview() { this.preview.visible = false; this.previewMarker.visible = false; }

  spawnFx(pos, mat, size, life, grow = 1, vel = null) {
    const m = new THREE.Mesh(this.puffGeo, mat.clone());
    m.position.copy(pos);
    m.scale.setScalar(size / 0.18);
    this.scene.add(m);
    this.fx.push({ m, life, max: life, grow, vel });
  }

  update(dt, time, fighters) {
    // bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      let done = false;
      const sub = Math.ceil((WEAPON.bulletSpeed * dt) / 0.4);
      const h = dt / sub;
      for (let s = 0; s < sub && !done; s++) {
        b.vel.y -= G * h;
        b.pos.addScaledVector(b.vel, h);
        b.travelled += WEAPON.bulletSpeed * h;
        if (b.travelled > WEAPON.maxRange) { done = true; break; }
        // fighters
        for (const f of fighters) {
          if (!f.alive || f.team === b.owner.team) continue;
          const dx = b.pos.x - f.pos.x, dz = b.pos.z - f.pos.z;
          const ry = b.pos.y - f.pos.y;
          if (dx * dx + dz * dz < RADIUS * RADIUS && ry > 0 && ry < 1.8) {
            const head = ry > 1.47;
            let dmg = WEAPON.damage * (head ? WEAPON.headMultiplier : 1);
            dmg *= 1 - Math.min(0.4, b.travelled / WEAPON.maxRange * 0.5); // falloff
            if (b.owner.pos.y - f.pos.y > 2) dmg *= 1.15;                // high ground
            this.game.damage(f, dmg, b.owner, head, time);
            this.spawnFx(b.pos.clone(), this.bloodMat, 0.12, 0.35, 2);
            done = true; break;
          }
        }
        if (!done && this.t.solidAt(b.pos.x, b.pos.y, b.pos.z)) {
          this.spawnFx(b.pos.clone(), this.puffMat, 0.14, 0.5, 2.5, new THREE.Vector3(0, 0.8, 0));
          done = true;
        }
      }
      if (done) { this.scene.remove(b.mesh); this.bullets.splice(i, 1); continue; }
      b.mesh.position.copy(b.pos);
      const l = Math.min(4, b.travelled);
      b.mesh.scale.set(l, 1, 1);
      b.mesh.rotation.set(0, -Math.atan2(b.vel.z, b.vel.x), Math.atan2(b.vel.y, Math.hypot(b.vel.x, b.vel.z)), 'YZX');
    }

    // grenades
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.fuse -= dt;
      const sub = 4, h = dt / sub;
      for (let s = 0; s < sub; s++) {
        g.vel.y -= G * h;
        const nx = g.pos.x + g.vel.x * h, ny = g.pos.y + g.vel.y * h, nz = g.pos.z + g.vel.z * h;
        if (this.t.solidAt(nx, ny, nz)) {
          // bounce: reflect against approximate terrain normal
          const e = 0.5;
          const n = new THREE.Vector3(
            this.t.heightAt(nx - e, nz) - this.t.heightAt(nx + e, nz), 2 * e,
            this.t.heightAt(nx, nz - e) - this.t.heightAt(nx, nz + e)).normalize();
          const vn = g.vel.dot(n);
          if (vn < 0) g.vel.addScaledVector(n, -1.4 * vn);
          g.vel.multiplyScalar(0.45);
          if (ny < this.t.heightAt(nx, nz)) g.pos.y = this.t.heightAt(g.pos.x, g.pos.z) + 0.11;
        } else {
          g.pos.set(nx, ny, nz);
        }
      }
      g.mesh.position.copy(g.pos);
      if (g.fuse <= 0) {
        this.explode(g, fighters, time);
        this.scene.remove(g.mesh);
        this.grenades.splice(i, 1);
      }
    }

    // effects
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      const k = 1 - f.life / f.max;
      f.m.material.opacity = Math.max(0, 1 - k) * (f.m.material.userData.baseOpacity ?? 0.85);
      f.m.scale.multiplyScalar(1 + (f.grow - 1) * dt / f.max);
      if (f.vel) f.m.position.addScaledVector(f.vel, dt);
      if (f.life <= 0) { this.scene.remove(f.m); f.m.material.dispose(); this.fx.splice(i, 1); }
    }
  }

  explode(g, fighters, time) {
    const p = g.pos.clone();
    p.y = Math.max(p.y, this.t.heightAt(p.x, p.z) + 0.2);
    this.spawnFx(p.clone(), this.boomMat, 1.2, 0.35, 4);
    for (let k = 0; k < 7; k++) {
      const q = p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.2, (Math.random() - 0.5) * 2));
      this.spawnFx(q, this.smokeMat, 0.7, 1.6 + Math.random(), 3, new THREE.Vector3(0, 0.9, 0));
    }
    for (const f of fighters) {
      if (!f.alive) continue;
      const d = Math.hypot(f.pos.x - p.x, f.pos.y + CHEST - p.y, f.pos.z - p.z);
      if (d > GRENADE.radius) continue;
      // cover protects: need LOS from blast to body
      if (!this.t.lineOfSight(p.x, p.y + 0.3, p.z, f.pos.x, f.pos.y + CHEST, f.pos.z)) continue;
      const dmg = GRENADE.damage * (1 - d / GRENADE.radius) ** 0.7;
      if (f.team === g.owner.team && f !== g.owner) continue; // no friendly fire except self
      this.game.damage(f, dmg, g.owner, false, time);
    }
    this.game.onExplosion?.(p);
  }
}
