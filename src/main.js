// Starfight – game bootstrap, match rules, camera and render loop.
import * as THREE from 'three';
import { Terrain, HALF, WATER_LEVEL } from './terrain.js';
import { NavGrid } from './nav.js';
import { Fighter, CHEST, EYE } from './fighter.js';
import { Combat, GRENADE } from './combat.js';
import { BotBrain } from './bot.js';
import { Input } from './input.js';
import { Hud } from './hud.js';

const MATCH = { duration: 240, winScore: 120, killPoints: 5, respawn: 4, viewRange: 42 };

class Game {
  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    document.getElementById('app').appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9fb8cc);
    this.scene.fog = new THREE.Fog(0x9fb8cc, 45, 110);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 250);

    const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4a4030, 1.1);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = -35; sc.right = 35; sc.top = 35; sc.bottom = -35; sc.near = 1; sc.far = 140;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.04;
    this.sun = sun;
    this.scene.add(hemi, sun, sun.target);

    this.terrain = new Terrain(7);
    this.scene.add(this.terrain.buildMesh(), this.terrain.buildWater());
    this.terrain.populate(this.scene);
    this.nav = new NavGrid(this.terrain);

    // Control zone on the hill top
    this.zone = { x: 0, z: 0, radius: 7, owner: -1, progress: 0 };
    this.buildZoneMesh();

    this.combat = new Combat(this.scene, this.terrain, this);
    // aim laser: shows where bullets go and where terrain blocks them
    const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]);
    this.laser = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.75 }));
    this.laser.frustumCulled = false;
    this.laser.visible = false;
    this.scene.add(this.laser);
    this.input = new Input();
    this.hud = new Hud(this);

    const names = [['Du', 'Falke', 'Kobra'], ['Viper', 'Wolf', 'Luchs']];
    this.fighters = [];
    this.bots = [];
    for (let team = 0; team < 2; team++) for (let k = 0; k < 3; k++) {
      const isPlayer = team === 0 && k === 0;
      const f = new Fighter(names[team][k], team, isPlayer);
      this.fighters.push(f);
      this.scene.add(f.mesh);
      if (isPlayer) this.player = f;
      else this.bots.push(new BotBrain(f, this, 0.6));
    }
    this.visibility = [new Set(), new Set()];
    this.visTimer = 0;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.shake = 0;
    this.raycaster = new THREE.Raycaster();
    this.state = 'menu';
    this.clock = new THREE.Clock();
    this.time = 0;

    addEventListener('resize', () => this.resize());
    this.resize();
    this.resetMatch();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  buildZoneMesh() {
    const z = this.zone;
    const y = this.terrain.heightAt(z.x, z.z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(z.radius - 0.35, z.radius, 64),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(z.x, y + 0.25, z.z);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(z.radius - 0.35, 64),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(z.x, y + 0.22, z.z);
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.5), new THREE.MeshLambertMaterial({ color: 0xdddddd }));
    flagPole.position.set(z.x, y + 2.25, z.z);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.8), new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    flag.position.set(z.x + 0.7, y + 4.0, z.z);
    flagPole.castShadow = true;
    this.zoneMeshes = { ring, disc, flag };
    this.scene.add(ring, disc, flagPole, flag);
  }

  spawnPoint(team) {
    const s = team === 0 ? 1 : -1;
    return { x: (Math.random() - 0.5) * 8, z: s * (55 + (Math.random() - 0.5) * 4) };
  }

  resetMatch() {
    this.score = [0, 0];
    this.timeLeft = MATCH.duration;
    this.zone.owner = -1; this.zone.progress = 0;
    this.zoneTick = 0;
    for (const f of this.fighters) {
      const p = this.spawnPoint(f.team);
      f.spawn(p.x, p.z, this.terrain);
      f.kills = f.deaths = 0;
      f.grenadeCooldown = 3;
    }
    for (const b of this.bots) b.reset();
    this.hud.reset();
  }

  start() {
    this.state = 'play';
    this.resetMatch();
    this.hud.showScreen(null);
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // portrait phones see less width; pull the camera back a bit
    this.camera.fov = w < h ? 58 : 45;
    this.camera.updateProjectionMatrix();
    this.portrait = w < h;
  }

  // ---- rules ----
  canSee(team, f) { return this.visibility[team].has(f); }

  updateVisibility(time) {
    for (let team = 0; team < 2; team++) {
      const set = this.visibility[team];
      set.clear();
      for (const e of this.fighters) {
        if (e.team === team || !e.alive) continue;
        if (time < e.revealedUntil && this.anyNear(team, e, 30)) { set.add(e); continue; }
        for (const o of this.fighters) {
          if (o.team !== team || !o.alive) continue;
          const dh = o.pos.y - e.pos.y;
          const range = MATCH.viewRange + Math.max(0, dh) * 2.5; // height = overview
          const d = o.pos.distanceTo(e.pos);
          if (d > range) continue;
          if (d < 3 || this.terrain.lineOfSight(o.pos.x, o.pos.y + EYE, o.pos.z, e.pos.x, e.pos.y + EYE - 0.1, e.pos.z) ||
              this.terrain.lineOfSight(o.pos.x, o.pos.y + EYE, o.pos.z, e.pos.x, e.pos.y + CHEST, e.pos.z)) { set.add(e); break; }
        }
      }
    }
  }

  anyNear(team, e, r) {
    return this.fighters.some((o) => o.team === team && o.alive && o.pos.distanceTo(e.pos) < r);
  }

  damage(f, amount, from, head, time) {
    if (!f.alive || this.state !== 'play') return;
    if (from && from.team === f.team && from !== f) return;
    f.hp -= amount;
    f.lastDamageAt = time;
    if (f.isPlayer) this.hud.hurt(amount);
    if (from && from.isPlayer && f !== from) this.hud.hitMarker(head);
    if (f.hp <= 0) {
      f.seenAtDeath = f.team === this.player.team || this.canSee(this.player.team, f);
      f.hp = 0; f.alive = false; f.deaths++;
      f.respawnTimer = MATCH.respawn;
      f.mesh.rotation.z = Math.PI / 2;
      if (from && from !== f) { from.kills++; this.score[from.team] += MATCH.killPoints; }
      this.hud.killFeed(from, f, head);
    }
  }

  onExplosion(p) {
    const d = p.distanceTo(this.player.pos);
    this.shake = Math.max(this.shake, Math.max(0, 1 - d / 25) * 0.8);
  }

  updateZone(dt) {
    const z = this.zone;
    const inside = [0, 0];
    for (const f of this.fighters) if (f.alive && Math.hypot(f.pos.x - z.x, f.pos.z - z.z) < z.radius) inside[f.team]++;
    const contested = inside[0] && inside[1];
    const only = inside[0] && !inside[1] ? 0 : inside[1] && !inside[0] ? 1 : -1;
    if (only >= 0) {
      if (z.owner !== only) {
        z.progress += dt * (0.25 + 0.12 * inside[only]);
        if (z.progress >= 1) { z.owner = only; z.progress = 0; }
      } else z.progress = 0;
    } else if (!contested) z.progress = Math.max(0, z.progress - dt * 0.2);
    this.zoneContested = contested;
    this.zoneCapturing = only;
    if (z.owner >= 0 && !contested) {
      this.zoneTick += dt;
      while (this.zoneTick >= 1) { this.zoneTick -= 1; this.score[z.owner] += 1; }
    }
    const col = z.owner === 0 ? 0x4f8fff : z.owner === 1 ? 0xff5f3f : 0xffffff;
    this.zoneMeshes.ring.material.color.setHex(contested ? 0xffd040 : col);
    this.zoneMeshes.disc.material.color.setHex(col);
    this.zoneMeshes.flag.material.color.setHex(col);
  }

  // ---- player control ----
  screenToWorld(dx, dy) {
    // camera has fixed yaw: screen right = +x, screen down = +z
    return { x: dx, z: dy };
  }

  mouseGround() {
    const ndc = new THREE.Vector2(this.input.mouse.x / innerWidth * 2 - 1, -(this.input.mouse.y / innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(this.player.pos.y + 1));
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, p) ? p : null;
  }

  // Auto-pitch: aim at a visible enemy close to the aim line, else level with terrain ahead.
  aimPoint(f, yaw) {
    let best = null, bestScore = Infinity;
    for (const e of this.fighters) {
      if (e.team === f.team || !e.alive || !this.canSee(f.team, e)) continue;
      const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z;
      const d = Math.hypot(dx, dz);
      const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(dz, dx) - yaw), Math.cos(Math.atan2(dz, dx) - yaw)));
      if (ang < 0.16 && d < 60 && ang * d < bestScore) { bestScore = ang * d; best = e; }
    }
    if (best) {
      const d = Math.hypot(best.pos.x - f.pos.x, best.pos.z - f.pos.z);
      return new THREE.Vector3(f.pos.x + Math.cos(yaw) * d, best.pos.y + CHEST, f.pos.z + Math.sin(yaw) * d);
    }
    const d = 25;
    const x = f.pos.x + Math.cos(yaw) * d, z = f.pos.z + Math.sin(yaw) * d;
    return new THREE.Vector3(x, Math.max(this.terrain.heightAt(x, z) + CHEST, f.pos.y + 1.0), z);
  }

  updateLaser(p) {
    const a = this.aimPoint(p, p.facing);
    const s = new THREE.Vector3(p.pos.x + Math.cos(p.facing) * 0.8, p.pos.y + 1.32, p.pos.z + Math.sin(p.facing) * 0.8);
    const dir = a.clone().sub(s).normalize();
    const e = s.clone();
    for (let d = 0; d < 40; d += 0.4) {
      e.copy(s).addScaledVector(dir, d);
      if (this.terrain.solidAt(e.x, e.y, e.z)) break;
    }
    const pos = this.laser.geometry.attributes.position;
    pos.setXYZ(0, s.x, s.y, s.z); pos.setXYZ(1, e.x, e.y, e.z);
    pos.needsUpdate = true;
  }

  nearestVisibleEnemy(f) {
    let best = null, bd = Infinity;
    for (const e of this.fighters) {
      if (e.team === f.team || !e.alive || !this.canSee(f.team, e)) continue;
      const d = e.pos.distanceTo(f.pos);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  updatePlayer(dt, time) {
    const p = this.player, inp = this.input;
    const events = inp.drain();
    if (!p.alive) { this.combat.hidePreview(); this.laser.visible = false; return; }

    const mv = inp.moveVector();
    const w = this.screenToWorld(mv.x, mv.y);
    p.move(w, dt, this.terrain, this.fighters);

    let aimYaw = null;
    if (inp.touchMode) {
      const a = inp.aimVector();
      if (a) aimYaw = Math.atan2(a.y, a.x);
    } else if (inp.mouse.inside) {
      const g = this.mouseGround();
      if (g) aimYaw = Math.atan2(g.z - p.pos.z, g.x - p.pos.x);
    }
    if (aimYaw !== null) p.facing = aimYaw;
    else if (p.vel.lengthSq() > 0.1) p.facing = Math.atan2(p.vel.z, p.vel.x);

    this.laser.visible = aimYaw !== null;
    if (aimYaw !== null) this.updateLaser(p);
    if (inp.firing() && aimYaw !== null) this.combat.fire(p, this.aimPoint(p, p.facing), time);

    // grenade aiming
    const ga = inp.grenadeAiming();
    let gTarget = null;
    if (ga && ga.touch) {
      const w2 = this.screenToWorld(ga.x, ga.y);
      const m = Math.hypot(w2.x, w2.z);
      if (m > 0.25) gTarget = { x: p.pos.x + w2.x / m * m * GRENADE.maxThrow, z: p.pos.z + w2.z / m * m * GRENADE.maxThrow };
    } else if (ga && ga.mouse) {
      const g = this.mouseGround();
      if (g) {
        const dx = g.x - p.pos.x, dz = g.z - p.pos.z, d = Math.hypot(dx, dz) || 1;
        const r = Math.min(d, GRENADE.maxThrow);
        gTarget = { x: p.pos.x + dx / d * r, z: p.pos.z + dz / d * r };
      }
    }
    if (gTarget && p.grenadeCooldown <= 0) { this.combat.showPreview(p, gTarget.x, gTarget.z); this.lastGrenadeTarget = gTarget; }
    else this.combat.hidePreview();

    for (const e of events) {
      if (e.type === 'reload') p.startReload();
      if (e.type === 'grenade') {
        const w2 = this.screenToWorld(e.x, e.y);
        const m = Math.hypot(w2.x, w2.z);
        this.combat.throwGrenade(p, p.pos.x + w2.x / m * Math.min(1, m) * GRENADE.maxThrow, p.pos.z + w2.z / m * Math.min(1, m) * GRENADE.maxThrow);
      }
      if (e.type === 'grenadeMouse' && this.lastGrenadeTarget) {
        this.combat.throwGrenade(p, this.lastGrenadeTarget.x, this.lastGrenadeTarget.z);
        this.lastGrenadeTarget = null;
      }
      if (e.type === 'quickfire') {
        const t = this.nearestVisibleEnemy(p);
        if (t) {
          p.facing = Math.atan2(t.pos.z - p.pos.z, t.pos.x - p.pos.x);
          this.burst = { n: 4, target: t };
        }
      }
    }
    if (this.burst) {
      const t = this.burst.target;
      if (!t.alive || this.burst.n <= 0) this.burst = null;
      else {
        p.facing = Math.atan2(t.pos.z - p.pos.z, t.pos.x - p.pos.x);
        if (this.combat.fire(p, new THREE.Vector3(t.pos.x, t.pos.y + CHEST, t.pos.z), time)) this.burst.n--;
        if (p.ammo === 0) this.burst = null;
      }
    }
  }

  updateCamera(dt) {
    const p = this.player;
    const back = this.portrait ? 15 : 13, up = this.portrait ? 25 : 20;
    const look = new THREE.Vector3(p.pos.x + Math.cos(p.facing) * 3, p.pos.y, p.pos.z + Math.sin(p.facing) * 3);
    const target = new THREE.Vector3(look.x, look.y + up, look.z + back);
    const k = 1 - Math.pow(0.002, dt);
    if (this.camPos.lengthSq() === 0) { this.camPos.copy(target); this.camLook.copy(look); }
    this.camPos.lerp(target, k);
    this.camLook.lerp(look, k);
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.6);
    }
    this.camera.lookAt(this.camLook);
    this.sun.position.set(this.camLook.x + 30, this.camLook.y + 50, this.camLook.z + 20);
    this.sun.target.position.copy(this.camLook);
  }

  frame() {
    this.step(Math.min(0.05, this.clock.getDelta()));
    this.renderer.render(this.scene, this.camera);
  }

  // Debug helper: advance the simulation without rendering (e.g. game.simulate(30)).
  simulate(seconds, dt = 1 / 30) {
    for (let t = 0; t < seconds && this.state === 'play'; t += dt) this.step(dt);
  }

  step(dt) {
    this.time += dt;
    const time = this.time;

    if (this.state === 'play') {
      this.timeLeft -= dt;
      this.visTimer -= dt;
      if (this.visTimer <= 0) { this.visTimer = 0.1; this.updateVisibility(time); }
      this.updatePlayer(dt, time);
      for (const b of this.bots) b.update(dt, time);
      for (const f of this.fighters) {
        f.update(dt, time, this.terrain);
        if (!f.alive) {
          f.respawnTimer -= dt;
          if (f.respawnTimer <= 0) {
            const s = this.spawnPoint(f.team);
            f.spawn(s.x, s.z, this.terrain);
            const b = this.bots.find((b) => b.f === f); if (b) b.reset();
          }
        }
      }
      this.updateZone(dt);
      this.combat.update(dt, time, this.fighters);
      if (this.score[0] >= MATCH.winScore || this.score[1] >= MATCH.winScore || this.timeLeft <= 0) this.endMatch();
    } else {
      // idle camera orbit for menu
      this.combat.update(dt, time, this.fighters);
    }

    // render visibility: enemies only when my team sees them (fog of war)
    for (const f of this.fighters) {
      f.syncMesh(this.camera);
      if (!f.alive) f.mesh.visible = f.seenAtDeath && f.respawnTimer > MATCH.respawn - 2;
      else f.mesh.visible = f.team === this.player.team || this.canSee(this.player.team, f);
    }
    this.updateCamera(dt);
    this.hud.update(dt, time);
  }

  endMatch() {
    this.state = 'over';
    this.combat.hidePreview();
    const won = this.score[0] > this.score[1] ? 0 : this.score[1] > this.score[0] ? 1 : -1;
    this.hud.gameOver(won);
  }
}

window.game = new Game();
