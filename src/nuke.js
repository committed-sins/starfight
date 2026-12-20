// Atombombe: a special weapon from the shop. It charges like an "ultimate" (kills, hits, holding the hill),
// can be thrown once per match, explodes with a mushroom cloud and leaves a radiation zone that hurts
// everyone inside in intervals and decays after a while. Render-independent: all logic runs in update(dt).
import * as THREE from 'three';
import { PLAY_LIMIT } from './terrain.js';

export const NUKE = {
  fuse: 4,                 // seconds from throw to detonation (time to run)
  radius: 14, damage: 180, // blast: lethal near the centre, falls off to the edge
  coverFactor: 0.35,       // behind cover you still take this share of the blast
  throwSpeed: 17, maxThrow: 28,
  zoneRadius: 12, zoneTime: 35, fadeTime: 10, zoneDelay: 1.2,
  tick: 1, tickDamage: 9,  // radiation: damage every second while inside
  chargeKill: 0.25, chargeDamage: 0.0012, chargeZone: 0.006, // per kill, per HP dealt, per second holding the hill
};

const MAX_ZONES = 4, CLOUD_PER_ZONE = 26, SIGNS_PER_ZONE = 7, MAX_SMOKE = 160, MAX_FIRE = 64;

// soft puff for the cloud
function cloudTexture() {
  const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d');
  for (let k = 0; k < 9; k++) {
    const px = s / 2 + (Math.random() - 0.5) * s * 0.3, py = s / 2 + (Math.random() - 0.5) * s * 0.3, r = s * (0.2 + Math.random() * 0.17);
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, s, s);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// radiation warning sign: yellow disc with a black rim and trefoil
function signTexture() {
  const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d'), m = s / 2;
  x.fillStyle = '#111'; x.beginPath(); x.arc(m, m, m - 2, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ffd21f'; x.beginPath(); x.arc(m, m, m - 9, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#111';
  for (let k = 0; k < 3; k++) {
    const a = -Math.PI / 2 + k * Math.PI * 2 / 3;
    x.beginPath(); x.arc(m, m, m * 0.74, a - Math.PI / 6, a + Math.PI / 6); x.arc(m, m, m * 0.22, a + Math.PI / 6, a - Math.PI / 6, true); x.fill();
  }
  x.beginPath(); x.arc(m, m, m * 0.13, 0, Math.PI * 2); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Camera-facing quads, all instances in one draw call. instanceMatrix carries position and size,
// aFade carries opacity and spin per instance.
const BILLBOARD_VS = /* glsl */`
  #include <common>
  #include <fog_pars_vertex>
  attribute vec3 aFade;
  varying vec2 vUv; varying float vFade; varying float vHeat;
  void main() {
    vUv = uv; vFade = aFade.x; vHeat = aFade.z;
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float s = length(instanceMatrix[0].xyz);
    float c = cos(aFade.y), n = sin(aFade.y);
    mvPosition.xy += mat2(c, n, -n, c) * position.xy * s;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const BILLBOARD_FS = /* glsl */`
  #include <common>
  #include <fog_pars_fragment>
  uniform sampler2D map; uniform vec3 color; uniform vec3 heatColor; uniform float opacity;
  varying vec2 vUv; varying float vFade; varying float vHeat;
  void main() {
    vec4 t = texture2D(map, vUv);
    gl_FragColor = vec4(mix(color, heatColor, vHeat) * t.rgb, t.a * opacity * vFade);
    if (gl_FragColor.a < 0.004) discard;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

function makeBillboards(map, color, opacity, count, { heat = 0xffffff, additive = false } = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, color: { value: new THREE.Color() }, heatColor: { value: new THREE.Color() }, opacity: { value: 1 } }]),
    vertexShader: BILLBOARD_VS, fragmentShader: BILLBOARD_FS,
    transparent: true, depthWrite: false, fog: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.uniforms.map.value = map; mat.uniforms.color.value.set(color); mat.uniforms.heatColor.value.set(heat); mat.uniforms.opacity.value = opacity;
  mat.userData.keep = true;
  const geo = new THREE.PlaneGeometry(1, 1);
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  fade.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFade', fade);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.renderOrder = 3;
  return mesh;
}

export class Nukes {
  constructor(game) {
    this.g = game;
    const scene = game.scene;
    this.bombs = [];
    this.zones = [];
    this.flash = 0;          // white screen flash for the HUD (0..1)
    this.light = 0;          // extra scene brightness right after a blast
    this.exposure = 0;       // how strongly the player stands in radiation (0..1)
    this.near = 0;           // how close the player is to radiation (for the Geiger counter)
    this.warn = null;        // armed bomb the player should run from

    // bomb: a stubby yellow canister with a black band and a blinking light
    const body = new THREE.CylinderGeometry(0.17, 0.17, 0.5, 12); body.rotateZ(Math.PI / 2);
    this.bombGeo = body;
    this.bombMat = new THREE.MeshStandardMaterial({ color: 0xe8c21a, roughness: 0.45, metalness: 0.3 });
    this.bandGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.12, 12); this.bandGeo.rotateZ(Math.PI / 2);
    this.bandMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 });
    this.blinkGeo = new THREE.SphereGeometry(0.06, 8, 6);
    this.blinkMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });

    // warning ring on the ground (blast radius) and the expanding shock wave
    this.dangerRings = [];
    for (let k = 0; k < 3; k++) {
      const r = new THREE.Mesh(new THREE.RingGeometry(NUKE.radius - 0.35, NUKE.radius, 72),
        new THREE.MeshBasicMaterial({ color: 0xff3a20, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
      r.rotation.x = -Math.PI / 2; r.renderOrder = 4; r.visible = false;
      this.dangerRings.push(r); scene.add(r);
    }
    this.shockRings = [];
    for (let k = 0; k < 2; k++) {
      const r = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 72),
        new THREE.MeshBasicMaterial({ color: 0xfff2d0, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      r.rotation.x = -Math.PI / 2; r.visible = false; r.userData.t = 1;
      this.shockRings.push(r); scene.add(r);
    }

    // explosion particles (fireball, mushroom cloud, dust) and the radiation zones:
    // four instanced draw calls in total, no matter how much is going on
    const puff = cloudTexture();
    this.particles = [];
    this.smoke = makeBillboards(puff, 0x6e6258, 1, MAX_SMOKE, { heat: 0xff6a18 });
    this.fire = makeBillboards(puff, 0xffb050, 1, MAX_FIRE, { heat: 0xffffff, additive: true });
    this.cloud = makeBillboards(puff, 0xc8e85a, 0.55, MAX_ZONES * CLOUD_PER_ZONE);
    this.signs = makeBillboards(signTexture(), 0xffffff, 1, MAX_ZONES * SIGNS_PER_ZONE);
    this.signs.renderOrder = 4; this.fire.renderOrder = 4;
    scene.add(this.smoke, this.fire, this.cloud, this.signs);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3();
  }

  get t() { return this.g.terrain; }

  reset() {
    for (const b of this.bombs) this.g.scene.remove(b.mesh);
    this.bombs.length = 0; this.zones.length = 0; this.particles.length = 0;
    for (const r of this.dangerRings) r.visible = false;
    for (const r of this.shockRings) r.visible = false;
    this.cloud.count = this.signs.count = this.smoke.count = this.fire.count = 0;
    this.flash = this.light = this.exposure = this.near = 0; this.warn = null;
  }

  // ---------------- charge and rules ----------------
  has(f) { return !!f.gear?.has('nuke') || this.cheat(f); }

  // test mode (?test, only alone against bots): the player's nuke is always ready and unlimited
  cheat(f) { return !!(f?.isPlayer && this.g.testMode && !this.g.net); }

  addCharge(f, amount) {
    if (!f || !this.has(f) || f.nukeUsed || f.nukeCharge >= 1) return;
    f.nukeCharge = Math.min(1, (f.nukeCharge || 0) + amount);
    if (f.nukeCharge >= 1 && f.isPlayer) { this.g.hud.toast('☢ Atombombe bereit!'); this.g.audio.nukeReady(); }
  }

  // only one bomb or radiation zone per team at a time
  teamActive(team) { return this.bombs.some((b) => b.team === team) || this.zones.some((z) => z.team === team); }

  canThrow(f) { if (this.cheat(f)) return f.alive; return f.alive && this.has(f) && !f.nukeUsed && f.nukeCharge >= 1 && !this.teamActive(f.team); }

  // why the player can't throw right now (for a short message)
  blockedReason(f) {
    if (!this.has(f)) return null;
    if (f.nukeUsed) return 'Atombombe schon eingesetzt (1× pro Match)';
    if (f.nukeCharge < 1) return `Atombombe lädt noch: ${Math.floor(f.nukeCharge * 100)} %`;
    if (this.teamActive(f.team)) return 'Dein Team hat schon eine Atombombe aktiv';
    return null;
  }

  throw(f, vel) {
    if (!this.canThrow(f)) return false;
    const pos = new THREE.Vector3(f.pos.x, f.pos.y + 1.6, f.pos.z);
    this.spawnBomb(f, pos, vel);
    if (this.g.net && this.g.isLocal(f)) {
      const r = (v) => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
      this.g.net.send({ t: 'nuke', id: f.id, p: r(pos), v: r(vel) });
    }
    this.g.audio.throw();
    return true;
  }

  throwAt(f, tx, tz) {
    return this.throw(f, this.g.combat.throwVelocity(f, tx, tz, NUKE.maxThrow, NUKE.throwSpeed + 1));
  }

  // a bomb thrown on this or another device (message 'nuke')
  spawnBomb(owner, pos, vel) {
    if (!this.cheat(owner)) { owner.nukeUsed = true; owner.nukeCharge = 0; }
    const mesh = new THREE.Group();
    const body = new THREE.Mesh(this.bombGeo, this.bombMat); body.castShadow = true;
    const band = new THREE.Mesh(this.bandGeo, this.bandMat);
    const blink = new THREE.Mesh(this.blinkGeo, this.blinkMat); blink.position.y = 0.18;
    mesh.add(body, band, blink);
    mesh.position.copy(pos);
    this.g.scene.add(mesh);
    this.bombs.push({ pos: pos.clone(), vel: vel.clone(), fuse: NUKE.fuse, owner, team: owner.team, mesh, blink, beepT: 0, ring: null });
  }

  // ---------------- per frame ----------------
  update(dt, time) {
    const g = this.g;
    // bombs: fly, settle, blink and beep faster and faster, then detonate
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.fuse -= dt;
      if (!b.rest) g.combat.stepProjectile(b, dt);
      b.mesh.position.copy(b.pos);
      if (!b.rest) b.mesh.rotation.y += dt * 4;
      const rate = 0.12 + 0.5 * Math.max(0, b.fuse / NUKE.fuse);
      b.beepT -= dt;
      if (b.beepT <= 0) { b.beepT = rate; g.audio.nukeBeep(b.pos); }
      b.blink.visible = b.beepT > rate * 0.5;
      if (!b.ring) b.ring = this.dangerRings.find((r) => !r.visible) || null;
      if (b.ring) {
        b.ring.visible = true;
        b.ring.position.set(b.pos.x, this.t.heightAt(b.pos.x, b.pos.z) + 0.25, b.pos.z);
        b.ring.material.opacity = 0.35 + 0.35 * (b.blink.visible ? 1 : 0);
      }
      if (b.fuse <= 0) {
        if (b.ring) b.ring.visible = false;
        g.scene.remove(b.mesh);
        this.bombs.splice(i, 1);
        this.detonate(b, time);
      }
    }

    // radiation zones
    const p = g.player;
    if (this.cheat(p)) { p.nukeCharge = 1; p.nukeUsed = false; }
    let exposure = 0, near = 0;
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.t += dt;
      if (z.t >= NUKE.zoneTime) { this.zones.splice(i, 1); continue; }
      const s = this.strength(z);
      if (s <= 0) continue;
      const r = this.zoneRadius(z);
      z.tickT -= dt;
      if (z.tickT <= 0) {
        z.tickT += NUKE.tick;
        // every device applies radiation to the fighters it simulates
        for (const f of g.fighters) {
          if (!f.alive || !g.isLocal(f)) continue;
          const d = Math.hypot(f.pos.x - z.x, f.pos.z - z.z);
          if (d > r || Math.abs(f.pos.y - z.y) > 12) continue;
          const from = z.owner && z.owner.team !== f.team ? z.owner : null; // kills only count against enemies
          g.damage(f, NUKE.tickDamage * (0.5 + 0.5 * s), from, false, time);
        }
      }
      if (p?.alive) {
        const d = Math.hypot(p.pos.x - z.x, p.pos.z - z.z);
        if (d < r) exposure = Math.max(exposure, s * (0.55 + 0.45 * (1 - d / r)));
        near = Math.max(near, s * Math.max(0, 1 - Math.max(0, d - r) / 10));
      }
    }
    this.exposure = exposure; this.near = near;
    if (near > 0 && g.state === 'play' && Math.random() < dt * (3 + 45 * Math.max(exposure, near * 0.3))) g.audio.geiger(0.3 + exposure * 0.7);

    // the nearest armed bomb the player should run from
    this.warn = null;
    if (p?.alive) for (const b of this.bombs) {
      const d = Math.hypot(p.pos.x - b.pos.x, p.pos.z - b.pos.z);
      if (d < NUKE.radius + 8 && (!this.warn || b.fuse < this.warn.fuse)) this.warn = b;
    }

    // flash and shock wave
    this.flash = Math.max(0, this.flash - dt * 0.7);
    this.light = Math.max(0, this.light - dt * 0.35);
    for (const r of this.shockRings) {
      if (!r.visible) continue;
      r.userData.t += dt;
      const k = r.userData.t / 1.4;
      if (k >= 1) { r.visible = false; continue; }
      r.scale.setScalar(2 + k * 50);
      r.material.opacity = 0.8 * (1 - k);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const q = this.particles[i];
      q.life -= dt;
      if (q.life <= 0) { this.particles.splice(i, 1); continue; }
      if (q.drag) { const k = Math.max(0, 1 - q.drag * dt); q.vx *= k; q.vz *= k; }
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      q.vy *= Math.max(0, 1 - q.lift * dt);
    }
    this.updateVisuals(time);
  }

  // 0 before the cloud forms, 1 while it lingers, fading to 0 at the end
  strength(z) {
    if (z.t < NUKE.zoneDelay) return 0;
    const fadeIn = Math.min(1, (z.t - NUKE.zoneDelay) / 1.5);
    const fadeOut = Math.min(1, (NUKE.zoneTime - z.t) / NUKE.fadeTime);
    return Math.max(0, Math.min(fadeIn, fadeOut));
  }

  zoneRadius(z) { return NUKE.zoneRadius * (0.7 + 0.3 * Math.min(1, (NUKE.zoneTime - z.t) / NUKE.fadeTime)); }

  detonate(b, time) {
    const g = this.g, t = this.t;
    const p = b.pos.clone();
    p.y = Math.max(p.y, t.heightAt(p.x, p.z) + 0.3);
    const rnd = (s) => (Math.random() - 0.5) * s;

    // flash, fireball, rising fire column, mushroom stem and glowing cap, ground dust
    const P = (fire, x, y, z, vx, vy, vz, size, grow, life, heat = 0, drag = 0, hot = 2.5, lift = 0.05) =>
      this.particles.push({ fire, x, y, z, vx, vy, vz, size, grow, life, max: life, heat, drag, hot, lift, spin: Math.random() * 6.28, sv: rnd(0.6) });
    P(true, p.x, p.y + 5, p.z, 0, 0, 0, 48, 1.5, 0.7);                                                   // flash
    P(true, p.x, p.y + 3, p.z, 0, 0, 0, 26, 1.8, 1.2);
    for (let k = 0; k < 16; k++) P(true, p.x + rnd(7), p.y + 2 + Math.random() * 6, p.z + rnd(7), rnd(3), 4 + Math.random() * 3, rnd(3), 9, 2.2, 2 + Math.random());   // fireball
    for (let k = 0; k < 12; k++) P(true, p.x + rnd(2), p.y + k * 1.4, p.z + rnd(2), 0, 6.5, 0, 5, 1.6, 2.6 + k * 0.12, 0, 0, 0, 0.35);  // fire column
    for (let k = 0; k < 16; k++) P(false, p.x + rnd(3), p.y + k * 1.1, p.z + rnd(3), rnd(0.4), 3 + k * 0.08, rnd(0.4), 5.5, 1.9, 13 + Math.random() * 3, 1, 0, 4, 0.12); // stem
    for (let k = 0; k < 36; k++) {                                                                       // cap: a rolling torus
      const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 5, h = Math.random() * 4;
      P(false, p.x + Math.cos(a) * r, p.y + 13 + h, p.z + Math.sin(a) * r, Math.cos(a) * 2.8, 4 + h * 0.2, Math.sin(a) * 2.8,
        10 + Math.random() * 3, 2.5, 14 + Math.random() * 4, 1, 0.12, 5 + Math.random() * 2, 0.12);
    }
    for (let k = 0; k < 14; k++) {                                                                       // glowing core of the cap
      const a = Math.random() * Math.PI * 2, r = Math.random() * 5;
      P(true, p.x + Math.cos(a) * r, p.y + 14 + Math.random() * 3, p.z + Math.sin(a) * r, Math.cos(a) * 2, 4, Math.sin(a) * 2, 10, 1.8, 4.5 + Math.random() * 1.5, 0, 0.12, 0, 0.12);
    }
    for (let k = 0; k < 26; k++) {                                                                       // ground dust ring
      const a = k / 26 * Math.PI * 2;
      P(false, p.x + Math.cos(a) * 3, p.y + 0.8, p.z + Math.sin(a) * 3, Math.cos(a) * 22, 1, Math.sin(a) * 22, 4.5, 3, 5 + Math.random() * 1.5, 0.3, 1.2, 1);
    }
    const ring = this.shockRings.find((r) => !r.visible) || this.shockRings[0];
    ring.visible = true; ring.userData.t = 0; ring.position.set(p.x, p.y + 0.4, p.z);

    g.audio.nuke(p);
    const dp = g.player ? p.distanceTo(g.player.pos) : 999;
    this.flash = Math.max(this.flash, Math.max(0, 1 - dp / 110));
    this.light = 1;
    g.shake = Math.max(g.shake, Math.max(0.25, 1.3 - dp / 50));

    // blast damage: each device applies it to the fighters it simulates. Cover only softens it.
    for (const f of g.fighters) {
      if (!f.alive || !g.isLocal(f)) continue;
      const d = Math.hypot(f.pos.x - p.x, f.pos.y + f.chestH - p.y, f.pos.z - p.z);
      if (d > NUKE.radius) continue;
      const friendly = f.team === b.owner.team && f !== b.owner;
      if (friendly) continue; // like grenades: no friendly fire, but the thrower can hurt himself
      let dmg = NUKE.damage * (1 - d / NUKE.radius) ** 0.7;
      if (!t.lineOfSight(p.x, p.y + 0.5, p.z, f.pos.x, f.pos.y + f.chestH, f.pos.z)) dmg *= NUKE.coverFactor;
      g.damage(f, dmg, f === b.owner ? null : b.owner, false, time);
    }
    // the thrower's device decides box damage and tells the others
    if (g.isLocal(b.owner)) g.boxes?.damageArea(p, NUKE.radius, 400, b.owner, true);

    this.zones.push({ x: p.x, y: p.y, z: p.z, t: 0, tickT: NUKE.zoneDelay + 0.2, owner: b.owner, team: b.team, seed: this.layout() });
  }

  // random but fixed positions of the cloud puffs and warning signs of one zone
  layout() {
    const puffs = [], signs = [];
    for (let k = 0; k < CLOUD_PER_ZONE; k++) {
      const rim = k < 10;                          // a ring of puffs marks the edge
      const a = rim ? k / 10 * Math.PI * 2 + Math.random() * 0.3 : Math.random() * Math.PI * 2;
      const r = rim ? 0.92 : Math.sqrt(Math.random()) * 0.85;
      puffs.push({ a, r, h: 0.6 + Math.random() * 2.8, size: 4.5 + Math.random() * 3.5, ph: Math.random() * 6.28, spin: (Math.random() - 0.5) * 0.3 });
    }
    for (let k = 0; k < SIGNS_PER_ZONE; k++) {
      const a = k === 0 ? 0 : (k - 1) / (SIGNS_PER_ZONE - 1) * Math.PI * 2 + 0.4;
      signs.push({ a, r: k === 0 ? 0 : 0.62, ph: Math.random() * 6.28 });
    }
    return { puffs, signs };
  }

  updateVisuals(time) {
    const g = this.g, m = this._m, q = this._q, s = this._s, pos = this._p, t = this.t;
    let nc = 0, ns = 0;
    const cf = this.cloud.geometry.attributes.aFade, sf = this.signs.geometry.attributes.aFade;
    for (const z of this.zones.slice(-MAX_ZONES)) {
      const st = this.strength(z);
      if (st <= 0) continue;
      const R = this.zoneRadius(z);
      for (const pf of z.seed.puffs) {
        const a = pf.a + Math.sin(time * 0.15 + pf.ph) * 0.08;
        const x = z.x + Math.cos(a) * pf.r * R, zz = z.z + Math.sin(a) * pf.r * R;
        pos.set(x + Math.sin(time * 0.3 + pf.ph) * 0.6, t.heightAt(x, zz) + pf.h + Math.sin(time * 0.5 + pf.ph) * 0.3, zz);
        s.setScalar(pf.size * (0.85 + 0.15 * st));
        m.compose(pos, q, s);
        this.cloud.setMatrixAt(nc, m);
        cf.setXYZ(nc, st * (0.75 + 0.25 * Math.sin(time * 0.7 + pf.ph)), pf.ph + time * pf.spin, 0);
        nc++;
      }
      for (const sg of z.seed.signs) {
        const x = z.x + Math.cos(sg.a) * sg.r * R, zz = z.z + Math.sin(sg.a) * sg.r * R;
        pos.set(x, t.heightAt(x, zz) + 2.4 + Math.sin(time * 1.3 + sg.ph) * 0.25, zz);
        s.setScalar(1.6);
        m.compose(pos, q, s);
        this.signs.setMatrixAt(ns, m);
        sf.setXYZ(ns, Math.min(1, st * 1.4) * (0.8 + 0.2 * Math.sin(time * 3 + sg.ph)), Math.sin(time * 0.8 + sg.ph) * 0.15, 0);
        ns++;
      }
    }
    let nsm = 0, nf = 0;
    const smf = this.smoke.geometry.attributes.aFade, ff = this.fire.geometry.attributes.aFade;
    for (const pt of this.particles) {
      const age = pt.max - pt.life, k = age / pt.max;
      const alpha = Math.min(1, age / 0.12) * (pt.fire ? 1 - k : Math.min(1, (1 - k) * 2.2)) * (pt.fire ? 0.95 : 0.92);
      pos.set(pt.x, pt.y, pt.z);
      s.setScalar(pt.size * (1 + (pt.grow - 1) * Math.sqrt(k)));
      m.compose(pos, q, s);
      const heat = pt.fire ? Math.max(0, 1 - k * 3) : pt.heat * Math.max(0, 1 - age / pt.hot);
      if (pt.fire) { if (nf >= MAX_FIRE) continue; this.fire.setMatrixAt(nf, m); ff.setXYZ(nf, alpha, pt.spin + age * pt.sv, heat); nf++; }
      else { if (nsm >= MAX_SMOKE) continue; this.smoke.setMatrixAt(nsm, m); smf.setXYZ(nsm, alpha, pt.spin + age * pt.sv, heat); nsm++; }
    }
    this.smoke.count = nsm; this.fire.count = nf;
    if (nsm) { this.smoke.instanceMatrix.needsUpdate = true; smf.needsUpdate = true; }
    if (nf) { this.fire.instanceMatrix.needsUpdate = true; ff.needsUpdate = true; }
    this.cloud.count = nc; this.signs.count = ns;
    if (nc) { this.cloud.instanceMatrix.needsUpdate = true; cf.needsUpdate = true; }
    if (ns) { this.signs.instanceMatrix.needsUpdate = true; sf.needsUpdate = true; }

    // brief brightening of the whole scene after a blast (no new lights: no shader recompiles)
    const W = g.world;
    g.hemi.intensity = W.hemi[2] + this.light * 2.2;
    g.renderer.toneMappingExposure = W.exposure * (1 + this.light * 0.6);
  }

  // ---------------- for bots ----------------
  // the radiation zone or armed bomb covering (x, z), if any
  dangerAt(x, z, margin = 2) {
    for (const zo of this.zones) if (Math.hypot(x - zo.x, z - zo.z) < this.zoneRadius(zo) + margin && zo.t < NUKE.zoneTime - 2) return { x: zo.x, z: zo.z, r: this.zoneRadius(zo) };
    for (const b of this.bombs) if (Math.hypot(x - b.pos.x, z - b.pos.z) < NUKE.radius + margin) return { x: b.pos.x, z: b.pos.z, r: NUKE.radius };
    return null;
  }

  // move a goal out of any danger, onto the far side of the rim
  safeGoal(goal, from) {
    const d = this.dangerAt(goal.x, goal.z, 2);
    if (!d) return goal;
    let dx = (from?.x ?? goal.x) - d.x, dz = (from?.z ?? goal.z) - d.z;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    if (l < 0.01) { dx = 1; dz = 0; }
    const lim = PLAY_LIMIT - 2;
    return { x: THREE.MathUtils.clamp(d.x + dx * (d.r + 5), -lim, lim), z: THREE.MathUtils.clamp(d.z + dz * (d.r + 5), -lim, lim) };
  }
}
