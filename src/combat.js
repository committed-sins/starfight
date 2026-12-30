// Ballistics: bullets with gravity, bouncing grenades, impacts and explosions.
import * as THREE from 'three';
import { RADIUS } from './fighter.js';

const G = 9.81;
export const GRENADE = { fuse: 2.2, radius: 5.5, damage: 95, cooldown: 9, maxThrow: 20 };

export class Combat {
  constructor(scene, terrain, game) {
    this.scene = scene; this.t = terrain; this.game = game;
    this.bullets = [];
    this.grenades = [];
    this.fx = [];
    this.tracerGeo = new THREE.BoxGeometry(1, 0.022, 0.022);
    this.tracerGeo.translate(-0.5, 0, 0);
    this.tracerMats = [
      new THREE.MeshBasicMaterial({ color: 0xffe6b0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
      new THREE.MeshBasicMaterial({ color: 0xffc080, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
    ];
    this.puffGeo = new THREE.SphereGeometry(0.18, 6, 4);
    this.puffMat = new THREE.MeshStandardMaterial({ color: 0xb8a88a, transparent: true, opacity: 0.8, roughness: 1, depthWrite: false });
    this.bloodMat = new THREE.MeshBasicMaterial({ color: 0x9a1a14, transparent: true, opacity: 0.85 });
    this.flashMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    this.boomMat = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    this.smokeMat = new THREE.MeshStandardMaterial({ color: 0x6a6660, transparent: true, opacity: 0.6, roughness: 1, depthWrite: false });
    this.dustMat = new THREE.MeshStandardMaterial({ color: 0x9a8a70, transparent: true, opacity: 0.7, roughness: 1, depthWrite: false });
    this.sparkMat = new THREE.MeshBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    this.splinterMat = new THREE.MeshStandardMaterial({ color: 0x8a6a40, transparent: true, opacity: 0.9, roughness: 1, depthWrite: false });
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
    // first-person shots leave from the eye; bots from their muzzle
    const start = shooter.isPlayer
      ? new THREE.Vector3(shooter.pos.x, shooter.eyeY, shooter.pos.z)
      : new THREE.Vector3(shooter.pos.x + Math.cos(shooter.facing) * 0.85, shooter.pos.y + shooter.chestH + 0.1, shooter.pos.z + Math.sin(shooter.facing) * 0.85);
    const dir = new THREE.Vector3().subVectors(aim, start);
    const dist = dir.length();
    // compensate for bullet drop
    const W = shooter.weapon;
    const tFlight = dist / W.bulletSpeed;
    dir.y += 0.5 * G * tFlight * tFlight;
    dir.normalize();
    // spread (shotguns add a fixed pellet cone around the aimed direction)
    const s = shooter.currentSpread();
    const yaw0 = Math.atan2(dir.z, dir.x), pitch0 = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    const pellets = W.pellets || 1;
    const shots = [];
    for (let k = 0; k < pellets; k++) {
      const ra = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * s;
      const pa = Math.random() * Math.PI * 2, pr = pellets > 1 ? Math.sqrt(Math.random()) * W.pelletSpread : 0;
      const yaw = yaw0 + Math.cos(ra) * rr + Math.cos(pa) * pr;
      const pitch = pitch0 + Math.sin(ra) * rr + Math.sin(pa) * pr;
      const d = new THREE.Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
      if (k === 0 && !shooter.isPlayer) shooter.aimPitch = pitch;
      const mesh = new THREE.Mesh(this.tracerGeo, this.tracerMats[shooter.team]);
      this.scene.add(mesh);
      const b = { pos: start.clone(), vel: d.multiplyScalar(W.bulletSpeed), owner: shooter, travelled: 0, mesh, w: W, visual: false };
      this.bullets.push(b); shots.push(b);
    }
    shooter.ammo--;
    // burst weapons: short gaps inside a burst, a longer pause after it
    if (W.burst) {
      if (shooter.burstLeft <= 0) shooter.burstLeft = W.burst;
      shooter.burstLeft--;
      shooter.fireCooldown = shooter.burstLeft > 0 && shooter.ammo > 0 ? W.fireInterval : W.burstDelay;
      if (shooter.ammo === 0) shooter.burstLeft = 0;
    } else shooter.fireCooldown = W.fireInterval;
    shooter.recoil = Math.min(0.06, shooter.recoil + W.recoil);
    shooter.revealedUntil = time + 1.2;
    if (shooter.ammo === 0) shooter.startReload();
    if (!shooter.isPlayer) this.spawnFx(start.clone(), this.flashMat, 0.09, 0.06, 2.5);
    this.game.onShot?.(shooter, shots);
    return true;
  }

  throwGrenade(thrower, tx, tz, v0 = null) {
    if (!thrower.alive || thrower.grenadeCooldown > 0) return false;
    v0 = v0 || this.throwVelocity(thrower, tx, tz);
    const pos = new THREE.Vector3(thrower.pos.x, thrower.pos.y + 1.6, thrower.pos.z);
    this.spawnGrenade(thrower, pos, v0);
    if (this.game.net && this.game.isLocal(thrower)) {
      const r = (v) => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
      this.game.net.send({ t: 'nade', id: thrower.id, p: r(pos), v: r(v0) });
    }
    thrower.grenadeCooldown = GRENADE.cooldown * (thrower.gear?.has('grenadier') ? 0.65 : 1);
    return true;
  }

  spawnGrenade(owner, pos, vel) {
    const mesh = new THREE.Mesh(this.grenadeGeo, this.grenadeMat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.grenades.push({ pos: pos.clone(), vel: vel.clone(), fuse: GRENADE.fuse, owner, mesh });
  }

  // A shot fired on another player's device: only a visual tracer, the shooter's device decides hits.
  // vs: further pellets of a shotgun blast (velocities only, same start)
  visualShot(shooter, p, v, vs) {
    const pos = new THREE.Vector3(...p);
    for (const vel of [v, ...(vs || [])]) {
      const mesh = new THREE.Mesh(this.tracerGeo, this.tracerMats[shooter.team]);
      this.scene.add(mesh);
      this.bullets.push({ pos: pos.clone(), vel: new THREE.Vector3(...vel), owner: shooter, travelled: 0, mesh, w: shooter.weapon, visual: true });
    }
    this.spawnFx(pos, this.flashMat, 0.09, 0.06, 2.5);
    this.game.audio?.shot(shooter.weapon.id, pos, false);
    shooter.revealedUntil = this.game.time + 1.2;
  }

  // 45°-ish lob; accounts for height difference to the target.
  throwVelocity(thrower, tx, tz, maxThrow = GRENADE.maxThrow, vMax = 17) {
    const dx = tx - thrower.pos.x, dz = tz - thrower.pos.z;
    const d = Math.max(1, Math.min(maxThrow, Math.hypot(dx, dz)));
    const dh = this.t.heightAt(tx, tz) - (thrower.pos.y + 1.6);
    const ang = Math.PI / 4;
    const c = Math.cos(ang), tn = Math.tan(ang);
    const denom = 2 * c * c * (d * tn - dh);
    const v = denom > 0.1 ? Math.sqrt((G * d * d) / denom) : 16;
    const vh = Math.min(vMax, v) * c, vy = Math.min(vMax, v) * Math.sin(ang);
    const n = Math.hypot(dx, dz) || 1;
    return new THREE.Vector3(dx / n * vh, vy, dz / n * vh);
  }

  // first-person throw: along the view direction, lobbed slightly upward
  lookThrowVelocity(f, sp = 15) {
    const pitch = Math.min(1.2, f.aimPitch + 0.3);
    return new THREE.Vector3(Math.cos(f.facing) * Math.cos(pitch) * sp, Math.sin(pitch) * sp + 1.5, Math.sin(f.facing) * Math.cos(pitch) * sp);
  }

  showPreview(thrower, tx, tz, vel = null, radius = GRENADE.radius) {
    const v = vel ? vel.clone() : this.throwVelocity(thrower, tx, tz);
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
    this.previewMarker.scale.setScalar(radius / GRENADE.radius);
    this.previewMarker.position.set(p.x, this.t.heightAt(p.x, p.z) + 0.15, p.z);
  }
  hidePreview() { this.preview.visible = false; this.previewMarker.visible = false; }

  // Effects are pooled: materials are created once and never disposed, so no shader
  // has to be recompiled in the middle of a fight (that caused hitches).
  spawnFx(pos, mat, size, life, grow = 1, vel = null) {
    this.fxPool ||= new Map();
    let pool = this.fxPool.get(mat);
    if (!pool) { pool = []; this.fxPool.set(mat, pool); }
    let m = pool.pop();
    if (!m) { m = new THREE.Mesh(this.puffGeo, mat.clone()); m.userData.pool = pool; this.scene.add(m); }
    m.visible = true;
    m.position.copy(pos);
    m.scale.setScalar(size / 0.18);
    this.fx.push({ m, life, max: life, grow, vel: vel ? vel.clone() : null });
  }

  // create every pooled effect once up front (shader warm-up)
  prewarm() {
    for (const mat of [this.puffMat, this.bloodMat, this.flashMat, this.boomMat, this.smokeMat, this.dustMat, this.sparkMat, this.splinterMat]) {
      for (let i = 0; i < 6; i++) this.spawnFx(new THREE.Vector3(0, -50, 0), mat, 0.1, 0.01);
    }
  }

  update(dt, time, fighters) {
    // bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      let done = false;
      const W = b.w;
      const sub = Math.ceil((W.bulletSpeed * dt) / 0.4);
      const h = dt / sub;
      for (let s = 0; s < sub && !done; s++) {
        b.vel.y -= G * h;
        b.pos.addScaledVector(b.vel, h);
        b.travelled += W.bulletSpeed * h;
        if (b.travelled > W.maxRange) { done = true; break; }
        // fighters
        for (const f of fighters) {
          if (!f.alive || f.team === b.owner.team) continue;
          const dx = b.pos.x - f.pos.x, dz = b.pos.z - f.pos.z;
          const ry = b.pos.y - f.pos.y;
          if (dx * dx + dz * dz < RADIUS * RADIUS && ry > 0 && ry < f.bodyH) {
            const head = ry > f.bodyH - 0.3;
            let dmg = W.damage * (head ? W.headMultiplier : 1);
            dmg *= 1 - Math.min(0.4, b.travelled / W.maxRange * 0.5); // falloff
            if (b.owner.pos.y - f.pos.y > 2) dmg *= 1.15;                // high ground
            if (!b.visual) this.game.damage(f, dmg, b.owner, head, time, W.id);
            this.spawnFx(b.pos.clone(), this.bloodMat, 0.12, 0.35, 2);
            this.game.audio?.impact('flesh', b.pos);
            done = true; break;
          }
        }
        if (!done && this.t.solidAt(b.pos.x, b.pos.y, b.pos.z)) {
          const col = this.t.colliderAt(b.pos.x, b.pos.y, b.pos.z);
          const box = col?.box;
          if (box) {
            const metal = box.def.sound === 'metal';
            this.spawnFx(b.pos.clone(), metal ? this.sparkMat : this.splinterMat, metal ? 0.07 : 0.1, metal ? 0.12 : 0.4, 2, new THREE.Vector3(0, metal ? 0 : 1.2, 0));
            let dmg = W.damage * (1 - Math.min(0.4, b.travelled / W.maxRange * 0.5));
            if (!b.visual) this.game.boxes.hit(col, dmg, b.owner, b.pos.clone());
            else this.game.audio?.impact(box.def.sound, b.pos);
          } else {
            this.spawnFx(b.pos.clone(), this.puffMat, 0.14, 0.5, 2.5, new THREE.Vector3(0, 0.8, 0));
            this.game.audio?.impact(col ? 'stone' : 'ground', b.pos);
          }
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
      this.stepProjectile(g, dt);
      g.mesh.position.copy(g.pos);
      if (g.fuse <= 0) {
        this.explode(g);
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
      if (f.life <= 0) { f.m.visible = false; f.m.userData.pool.push(f.m); this.fx.splice(i, 1); }
    }
  }

  // Ballistic flight with bounces off the terrain (grenades and the nuke). Sets g.rest once it lies still.
  stepProjectile(g, dt) {
    const sub = 4, h = dt / sub;
    for (let s = 0; s < sub; s++) {
      g.vel.y -= G * h;
      const nx = g.pos.x + g.vel.x * h, ny = g.pos.y + g.vel.y * h, nz = g.pos.z + g.vel.z * h;
      if (this.t.solidAt(nx, ny, nz)) {
        // bounce: off the side of an obstacle (wall, crate) or against the approximate terrain normal
        const e = 0.5, col = this.t.colliderAt(nx, ny, nz);
        const n = col && ny < col.top - 0.15 && ny > col.base + 0.15
          ? new THREE.Vector3(g.pos.x - col.x, 0, g.pos.z - col.z).normalize()
          : col && ny >= col.top - 0.15 ? new THREE.Vector3(0, 1, 0)
          : col ? new THREE.Vector3(0, -1, 0)
          : this.t.slabAt(nx, ny, nz) ? new THREE.Vector3(0, ny > this.t.slabAt(nx, ny, nz).lo + 0.15 ? 1 : -1, 0)
          : new THREE.Vector3(
            this.t.heightAt(nx - e, nz) - this.t.heightAt(nx + e, nz), 2 * e,
            this.t.heightAt(nx, nz - e) - this.t.heightAt(nx, nz + e)).normalize();
        const vn = g.vel.dot(n);
        if (vn < 0) { g.vel.addScaledVector(n, -1.4 * vn); if (vn < -2) this.game.audio?.bounce(g.pos, -vn); }
        g.vel.multiplyScalar(0.45);
        if (ny < this.t.heightAt(nx, nz)) g.pos.y = this.t.heightAt(g.pos.x, g.pos.z) + 0.11;
        if (g.vel.lengthSq() < 0.5) g.rest = true;
      } else {
        g.pos.set(nx, ny, nz);
      }
    }
  }

  explode(g) {
    const p = g.pos.clone();
    p.y = Math.max(p.y, this.t.heightAt(p.x, p.z) + 0.2);
    this.blast(p, GRENADE.radius, GRENADE.damage, g.owner, 'grenade');
    // the thrower's device decides box damage and tells the others
    if (this.game.isLocal(g.owner)) this.game.boxes?.damageArea(p, GRENADE.radius, GRENADE.damage * 1.3, g.owner, true);
  }

  // Explosion effect + damage to the fighters this device simulates.
  // Grenades spare the thrower's team (except the thrower); barrels hurt everyone.
  blast(p, radius, damage, owner, kind) {
    const big = kind === 'barrel';
    this.spawnFx(p.clone(), this.boomMat, big ? 1.8 : 1.2, big ? 0.45 : 0.35, 4);
    for (let k = 0; k < (big ? 11 : 7); k++) {
      const q = p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.2, (Math.random() - 0.5) * 2));
      this.spawnFx(q, this.smokeMat, big ? 0.9 : 0.7, 1.6 + Math.random() * (big ? 2 : 1), 3, new THREE.Vector3(0, big ? 1.3 : 0.9, 0));
    }
    if (big) for (let k = 0; k < 8; k++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 8, 3 + Math.random() * 5, (Math.random() - 0.5) * 8);
      this.spawnFx(p.clone(), this.sparkMat, 0.08, 0.6, 1, v);
    }
    this.game.audio?.explosion(p, big);
    const time = this.game.time;
    for (const f of this.game.fighters) {
      if (!f.alive || !this.game.isLocal(f)) continue; // each device applies blast damage to its own fighters
      const d = Math.hypot(f.pos.x - p.x, f.pos.y + f.chestH - p.y, f.pos.z - p.z);
      if (d > radius) continue;
      // cover protects: need LOS from blast to body
      if (!this.t.lineOfSight(p.x, p.y + 0.3, p.z, f.pos.x, f.pos.y + f.chestH, f.pos.z)) continue;
      const dmg = damage * (1 - d / radius) ** 0.7;
      const friendly = owner && f.team === owner.team && f !== owner;
      if (kind === 'grenade' && friendly) continue; // no friendly fire except self
      this.game.damage(f, dmg, friendly || f === owner ? null : owner, false, time);
    }
    this.game.onExplosion?.(p);
  }
}
