// Starfight – first-person tactical arena: bootstrap, match rules, camera and render loop.
import * as THREE from 'three';
import { Terrain } from './terrain.js';
import { NavGrid } from './nav.js';
import { Fighter, WEAPON } from './fighter.js';
import { Combat, GRENADE } from './combat.js';
import { BotBrain } from './bot.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { ViewModel } from './viewmodel.js';
import { QUALITY, makeTextures, setupSky, terrainMaterial, makeGrass, waterMaterial } from './gfx.js';
import { angleDiff } from './util.js';

const MATCH = { duration: 300, winScore: 150, killPoints: 5, respawn: 4, viewRange: 70, fov: 74, adsFov: 46 };

class Game {
  constructor() {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: QUALITY.antialias, powerPreference: 'high-performance' });
    r.setPixelRatio(QUALITY.pixelRatio);
    r.shadowMap.enabled = QUALITY.shadows;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.72;
    r.autoClear = false;
    r.info.autoReset = false;
    document.getElementById('app').appendChild(r.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(MATCH.fov, 1, 0.08, 1200);
    this.camera.rotation.order = 'YXZ';

    // late-afternoon sun
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 24), THREE.MathUtils.degToRad(215));
    this.sunDir = sunDir;
    const { env } = setupSky(this.scene, r, sunDir);
    this.scene.fog = new THREE.FogExp2(0xa9bccb, 0.0055);
    const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x5a4a32, 0.35);
    const sun = new THREE.DirectionalLight(0xffe2b8, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(QUALITY.shadowSize, QUALITY.shadowSize);
    const sc = sun.shadow.camera; sc.left = -32; sc.right = 32; sc.top = 32; sc.bottom = -32; sc.near = 1; sc.far = 220;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    this.sun = sun;
    this.scene.add(hemi, sun, sun.target);

    this.tex = makeTextures();
    this.terrain = new Terrain(7);
    this.scene.add(this.terrain.buildMesh(terrainMaterial(this.tex)), this.terrain.buildWater(waterMaterial(this.tex)));
    this.waterTex = this.tex.waterNormal;
    this.terrain.populate(this.scene, this.tex);
    this.nav = new NavGrid(this.terrain);
    this.grass = makeGrass(this.terrain, QUALITY.grass, (x, z) => {
      if (this.terrain.collidersNear(x, z).some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + 0.2) ** 2)) return 0;
      return this.terrain.splatAt(x, z)[0];
    });
    if (this.grass) this.scene.add(this.grass);

    // Control zone on the hill top
    this.zone = { x: 0, z: 0, radius: 7, owner: -1, progress: 0 };
    this.buildZoneMesh();

    this.combat = new Combat(this.scene, this.terrain, this);
    this.input = new Input(r.domElement);
    this.viewModel = new ViewModel(env);
    this.muzzleLight = new THREE.PointLight(0xffb060, 0, 8, 2);
    this.scene.add(this.muzzleLight);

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
    this.hud = new Hud(this);
    this.visibility = [new Set(), new Set()];
    this.visTimer = 0;
    this.shake = 0;
    this.camRecoil = 0;
    this.bob = 0;
    this.state = 'menu';
    this.clock = new THREE.Clock();
    this.time = 0;
    this.menuAngle = 0;

    // performance: adaptive resolution + optional FPS display (?debug)
    this.pixelRatio = QUALITY.pixelRatio;
    this.frameTimes = [];
    this.adaptT = 0;
    this.debug = new URLSearchParams(location.search).has('debug');
    if (this.debug) { this.fpsEl = document.createElement('div'); this.fpsEl.id = 'fps'; document.body.appendChild(this.fpsEl); }
    this.combat.prewarm();

    addEventListener('resize', () => this.resize());
    this.resize();
    this.resetMatch();
    // compile all shaders before the first frame so nothing stalls mid-game
    this.renderer.compile(this.scene, this.camera);
    this.renderer.compile(this.viewModel.scene, this.viewModel.camera);
    this.renderer.setAnimationLoop(() => this.frame());
  }

  buildZoneMesh() {
    const z = this.zone;
    const y = this.terrain.heightAt(z.x, z.z);
    // ring of posts and a flag mark the hill top
    const postGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.9, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.6 });
    const n = 20;
    const posts = new THREE.InstancedMesh(postGeo, postMat, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2, x = z.x + Math.cos(a) * z.radius, zz = z.z + Math.sin(a) * z.radius;
      m.makeTranslation(x, this.terrain.heightAt(x, zz) + 0.4, zz);
      posts.setMatrixAt(i, m);
    }
    posts.castShadow = true;
    const ringGeo = new THREE.RingGeometry(z.radius - 0.12, z.radius + 0.12, 96);
    ringGeo.rotateX(-Math.PI / 2);
    const rp = ringGeo.attributes.position;
    for (let i = 0; i < rp.count; i++) rp.setY(i, this.terrain.heightAt(rp.getX(i) + z.x, rp.getZ(i) + z.z) + 0.06);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.position.set(z.x, 0, z.z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 6), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 }));
    pole.position.set(z.x, y + 3, z.z);
    pole.castShadow = true;
    const flagGeo = new THREE.PlaneGeometry(1.6, 1, 12, 4); flagGeo.translate(0.8, 0, 0);
    const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.8 }));
    flag.position.set(z.x + 0.05, y + 5.4, z.z);
    flag.castShadow = true;
    this.flagBase = flagGeo.attributes.position.array.slice();
    this.zoneMeshes = { ring, flag };
    this.scene.add(posts, ring, pole, flag);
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
    this.player.aimPitch = -0.05;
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
    this.camera.updateProjectionMatrix();
    this.portrait = w < h;
  }

  // ---- rules ----
  canSee(team, f) { return this.visibility[team].has(f); }

  // A team spots an enemy if any member has line of sight inside its field of view,
  // hears it nearby, or saw the muzzle flash. Height extends the view range.
  updateVisibility(time) {
    for (let team = 0; team < 2; team++) {
      const set = this.visibility[team];
      set.clear();
      for (const e of this.fighters) {
        if (e.team === team || !e.alive) continue;
        if (time < e.revealedUntil && this.anyNear(team, e, 35)) { set.add(e); continue; }
        for (const o of this.fighters) {
          if (o.team !== team || !o.alive) continue;
          const dh = o.pos.y - e.pos.y;
          const range = MATCH.viewRange * (1 - e.crouchAmt * 0.3) + Math.max(0, dh) * 2.5;
          const d = o.pos.distanceTo(e.pos);
          if (d > range) continue;
          if (d < 5) { set.add(e); break; }
          const ang = Math.abs(angleDiff(o.facing, Math.atan2(e.pos.z - o.pos.z, e.pos.x - o.pos.x)));
          if (ang > 1.0) continue; // ~115° field of view
          if (this.terrain.lineOfSight(o.pos.x, o.eyeY, o.pos.z, e.pos.x, e.pos.y + e.bodyH - 0.12, e.pos.z) ||
              this.terrain.lineOfSight(o.pos.x, o.eyeY, o.pos.z, e.pos.x, e.pos.y + e.chestH, e.pos.z)) { set.add(e); break; }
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
    if (f.isPlayer) {
      const ang = from && from !== f ? Math.atan2(from.pos.z - f.pos.z, from.pos.x - f.pos.x) : null;
      this.hud.hurt(amount, ang);
      this.shake = Math.max(this.shake, 0.15);
    }
    if (from && from.isPlayer && f !== from) this.hud.hitMarker(head, f.hp <= 0);
    // an attacked bot turns towards the shooter
    if (!f.isPlayer && from && from !== f) { f.revealHint = from; }
    if (f.hp <= 0) {
      f.hp = 0; f.alive = false; f.deaths++; f.deathT = 0;
      f.respawnTimer = MATCH.respawn;
      if (from && from !== f) { from.kills++; this.score[from.team] += MATCH.killPoints; }
      this.hud.killFeed(from, f, head);
      if (f.isPlayer) { this.input.releaseAll(); this.killer = from; }
    }
  }

  onShot(f) {
    if (f.isPlayer) {
      this.viewModel.shoot();
      const kick = 0.009 + Math.random() * 0.004;
      this.player.aimPitch = Math.min(1.35, this.player.aimPitch + kick * (this.player.ads ? 0.6 : 1));
      this.camRecoil += kick * 0.7; // part of the kick recovers automatically
      this.player.facing += (Math.random() - 0.5) * 0.006;
      this.muzzleLight.intensity = 25;
    }
  }

  onExplosion(p) {
    const d = p.distanceTo(this.player.pos);
    this.shake = Math.max(this.shake, Math.max(0, 1 - d / 25) * 0.6);
  }

  updateZone(dt, time) {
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
    this.zoneMeshes.flag.material.color.setHex(col);
  }

  waveFlag(time) {
    const a = this.zoneMeshes.flag.geometry.attributes.position, b = this.flagBase;
    for (let i = 0; i < a.count; i++) {
      const x = b[i * 3];
      a.setZ(i, Math.sin(x * 3 - time * 6) * 0.12 * x + Math.sin(time * 2.3) * 0.05 * x);
    }
    a.needsUpdate = true;
  }

  // ---- player control (first person) ----
  updatePlayer(dt, time) {
    const p = this.player, inp = this.input;
    const events = inp.drain();
    const look = inp.takeLook();
    if (!p.alive) { this.combat.hidePreview(); return; }

    // look, with gentle aim friction near spotted enemies on touch
    let sens = p.ads ? 0.55 : 1;
    if (inp.touchMode && this.enemyNearCrosshair(p, 0.06)) sens *= 0.6;
    p.facing += look.dx * sens;
    p.aimPitch = THREE.MathUtils.clamp(p.aimPitch - look.dy * sens, -1.35, 1.35);
    this.viewModel.look(look.dx * sens, look.dy * sens);

    // movement relative to view
    const mv = inp.moveLocal();
    p.sprinting = mv.sprint && !p.crouch && mv.y > 0.5;
    p.ads = inp.ads && !p.sprinting;
    const cf = Math.cos(p.facing), sf = Math.sin(p.facing);
    p.move({ x: cf * mv.y - sf * mv.x, z: sf * mv.y + cf * mv.x }, dt, this.terrain, this.fighters);

    for (const e of events) {
      if (e.type === 'jump') p.jump();
      if (e.type === 'crouch') p.crouch = !p.crouch;
      if (e.type === 'reload') p.startReload();
      if (e.type === 'grenade') this.combat.throwGrenade(p, 0, 0, this.combat.lookThrowVelocity(p));
    }
    if (p.sprinting && p.crouch) p.crouch = false;

    if (inp.fireHeld) {
      if (p.ammo === 0) p.startReload();
      const dir = this.viewDir(p);
      const aim = new THREE.Vector3(p.pos.x, p.eyeY, p.pos.z).addScaledVector(dir, 60);
      // compensate the drop compensation in Combat.fire: aim exactly where the crosshair points
      aim.y -= 0.5 * 9.81 * (60 / WEAPON.bulletSpeed) ** 2;
      this.combat.fire(p, aim, time);
    }

    if (inp.grenadeHeld && p.grenadeCooldown <= 0) this.combat.showPreview(p, 0, 0, this.combat.lookThrowVelocity(p));
    else this.combat.hidePreview();
  }

  viewDir(f) {
    return new THREE.Vector3(Math.cos(f.facing) * Math.cos(f.aimPitch), Math.sin(f.aimPitch), Math.sin(f.facing) * Math.cos(f.aimPitch));
  }

  enemyNearCrosshair(p, tol) {
    const dir = this.viewDir(p);
    for (const e of this.fighters) {
      if (e.team === p.team || !e.alive || !this.canSee(p.team, e)) continue;
      const v = new THREE.Vector3(e.pos.x - p.pos.x, e.pos.y + e.chestH - p.eyeY, e.pos.z - p.pos.z);
      const d = v.length();
      if (d > 2 && v.normalize().dot(dir) > Math.cos(tol + 0.5 / d)) return true;
    }
    return false;
  }

  updateCamera(dt) {
    const p = this.player, cam = this.camera;
    // recoil recovers smoothly once the trigger is released
    if (this.camRecoil > 0 && !this.input.fireHeld) {
      const rec = Math.min(this.camRecoil, dt * 0.12);
      this.camRecoil -= rec; p.aimPitch -= rec;
    }

    if (p.alive) {
      this.bob += dt * (p.sprinting ? 13 : 9) * p.moving * (p.airborne ? 0 : 1);
      const bobA = p.moving * (p.sprinting ? 0.06 : 0.035) * (p.ads ? 0.3 : 1);
      cam.position.set(p.pos.x, p.eyeY + Math.abs(Math.sin(this.bob)) * bobA, p.pos.z);
      cam.rotation.set(p.aimPitch, -p.facing - Math.PI / 2, Math.sin(this.bob * 0.5) * bobA * 0.15);
    } else {
      // death cam: rise above the body and look at the killer
      const k = Math.min(1, p.deathT * 0.8);
      cam.position.set(p.pos.x, p.pos.y + 1.6 + k * 3.5, p.pos.z + k * 2.5);
      const t = this.killer && this.killer.alive ? this.killer.pos : p.pos;
      const m = new THREE.Matrix4().lookAt(cam.position, new THREE.Vector3(t.x, t.y + 1, t.z), new THREE.Vector3(0, 1, 0));
      cam.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(m), Math.min(1, dt * 3));
    }
    if (this.shake > 0) {
      cam.rotation.x += (Math.random() - 0.5) * this.shake * 0.08;
      cam.rotation.y += (Math.random() - 0.5) * this.shake * 0.08;
      this.shake = Math.max(0, this.shake - dt * 1.5);
    }
    const targetFov = (p.ads ? MATCH.adsFov : MATCH.fov) * (p.sprinting ? 1.06 : 1);
    cam.fov += (targetFov - cam.fov) * Math.min(1, dt * 12);
    cam.updateProjectionMatrix();

    // keep the shadow map centred where we look
    const ahead = new THREE.Vector3(p.pos.x + Math.cos(p.facing) * 20, p.pos.y, p.pos.z + Math.sin(p.facing) * 20);
    this.sun.position.copy(ahead).addScaledVector(this.sunDir, 100);
    this.sun.target.position.copy(ahead);

    // muzzle light
    this.muzzleLight.position.set(p.pos.x + Math.cos(p.facing) * 1.2, p.eyeY - 0.1, p.pos.z + Math.sin(p.facing) * 1.2);
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 600);
  }

  updateMenuCamera(dt) {
    this.menuAngle += dt * 0.06;
    const r = 48, cam = this.camera;
    cam.position.set(Math.cos(this.menuAngle) * r, 22, Math.sin(this.menuAngle) * r);
    cam.fov = 60; cam.updateProjectionMatrix();
    cam.lookAt(0, 6, 0);
  }

  // Lower or raise the render resolution to hold ~60 fps.
  adaptResolution(dt) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 90) this.frameTimes.shift();
    this.adaptT += dt;
    if (this.adaptT < 1.5 || this.frameTimes.length < 60) return;
    this.adaptT = 0;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const typical = sorted[Math.floor(sorted.length * 0.5)];
    let pr = this.pixelRatio;
    if (typical > 1 / 50) pr = Math.max(0.6, pr - 0.15);
    else if (typical < 1 / 58 && pr < QUALITY.maxPixelRatio) pr = Math.min(QUALITY.maxPixelRatio, pr + 0.1);
    if (Math.abs(pr - this.pixelRatio) > 0.01) {
      this.pixelRatio = pr;
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(innerWidth, innerHeight);
      this.frameTimes.length = 0;
    }
  }

  frame() {
    const raw = this.clock.getDelta();
    if (this.state === 'play') this.adaptResolution(raw);
    if (this.debug) {
      this.fpsAcc = (this.fpsAcc || 0) + raw; this.fpsN = (this.fpsN || 0) + 1;
      if (this.fpsAcc > 0.5) {
        const info = this.renderer.info.render;
        this.fpsEl.textContent = `${Math.round(this.fpsN / this.fpsAcc)} fps · ${this.pixelRatio.toFixed(2)}x · ${(info.triangles / 1000).toFixed(0)}k tris · ${info.calls} calls`;
        this.fpsAcc = 0; this.fpsN = 0;
      }
    }
    this.step(Math.min(0.05, raw));
    const r = this.renderer;
    r.info.reset();
    r.clear();
    r.render(this.scene, this.camera);
    if (this.state === 'play' && this.player.alive) {
      r.clearDepth();
      r.render(this.viewModel.scene, this.viewModel.camera);
    }
  }

  // Debug helper: advance the simulation without rendering (e.g. game.simulate(30)).
  simulate(seconds, dt = 1 / 30) {
    for (let t = 0; t < seconds && this.state === 'play'; t += dt) this.step(dt);
  }

  step(dt) {
    this.time += dt;
    const time = this.time;
    if (this.grass) { this.grass.userData.uniforms.uTime.value = time; this.grass.userData.cull(this.camera.position, QUALITY.grassRange); }
    this.waterTex.offset.set(time * 0.012, time * 0.007);
    this.waveFlag(time);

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
            if (f.isPlayer) { f.facing = -Math.PI / 2; f.aimPitch = -0.05; }
            const b = this.bots.find((b) => b.f === f); if (b) b.reset();
          }
        }
      }
      this.updateZone(dt, time);
      this.combat.update(dt, time, this.fighters);
      if (this.score[0] >= MATCH.winScore || this.score[1] >= MATCH.winScore || this.timeLeft <= 0) this.endMatch();
      this.updateCamera(dt);
      this.viewModel.update(dt, this.player, this.camera.aspect, 58);
    } else {
      this.combat.update(dt, time, this.fighters);
      this.updateMenuCamera(dt);
    }

    for (const f of this.fighters) {
      f.syncMesh();
      if (f.isPlayer) f.mesh.visible = false;
      else if (!f.alive) f.mesh.visible = f.respawnTimer > MATCH.respawn - 3;
      else f.mesh.visible = true;
    }
    this.hud.update(dt, time);
  }

  endMatch() {
    this.state = 'over';
    this.combat.hidePreview();
    this.input.releaseAll();
    document.exitPointerLock?.();
    const won = this.score[0] > this.score[1] ? 0 : this.score[1] > this.score[0] ? 1 : -1;
    this.hud.gameOver(won);
  }
}

window.game = new Game();
document.body.classList.add('ready');
