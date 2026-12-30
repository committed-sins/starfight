// First-person weapon: rendered in its own pass so it never clips into walls.
import * as THREE from 'three';
import { WEAPONS } from './loadout.js';

export class ViewModel {
  constructor(env) {
    this.scene = new THREE.Scene();
    this.scene.environment = env;
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x4a4030, 0.5));
    this.sun = new THREE.DirectionalLight(0xfff0d8, 1.4);
    this.sun.position.set(1, 2, 1);
    this.scene.add(this.sun);

    const metal = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.35 });
    const polymer = new THREE.MeshStandardMaterial({ color: 0x23221f, roughness: 0.8, metalness: 0.05, envMapIntensity: 0.4 });
    const tan = new THREE.MeshStandardMaterial({ color: 0x5e5442, roughness: 0.85, envMapIntensity: 0.5 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x1f1f1d, roughness: 0.9 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x343a40, roughness: 0.95, envMapIntensity: 0.4 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x88aacc, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.25 });

    this.mats = { metal, polymer, tan };
    const gun = new THREE.Group();
    const add = (geo, mat, x, y, z, parent = gun) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
    // the gun points along -z
    add(new THREE.BoxGeometry(0.055, 0.07, 0.36), metal, 0, 0, -0.05);                  // receiver
    add(new THREE.BoxGeometry(0.065, 0.065, 0.3), tan, 0, 0.003, -0.36);                 // handguard
    for (let i = 0; i < 5; i++) add(new THREE.BoxGeometry(0.07, 0.008, 0.02), polymer, 0, 0.038, -0.24 - i * 0.05); // rail
    // optional parts per weapon, switched on in setLoadout (built once: no geometry or materials change during play)
    const part = () => { const g = new THREE.Group(); gun.add(g); return g; };
    const P = this.parts = { barrel: part(), mag: part(), holo: part(), shotgun: part(), lmg: part(), sniper: part() };
    const cylZ = (r, len, mat, x, y, z, parent, r2 = r) => { const m = add(new THREE.CylinderGeometry(r, r2, len, 12), mat, x, y, z, parent); m.rotation.x = Math.PI / 2; return m; };
    cylZ(0.011, 0.28, metal, 0, 0.005, -0.62, P.barrel);                                  // barrel
    cylZ(0.018, 0.07, metal, 0, 0.005, -0.78, P.barrel);                                  // muzzle brake
    const mag = add(new THREE.BoxGeometry(0.035, 0.16, 0.065), polymer, 0, -0.1, -0.08, P.mag); mag.rotation.x = 0.25;
    this.mag = mag;
    // shotgun: thick barrel, tube magazine and pump grip
    cylZ(0.017, 0.46, metal, 0, 0.008, -0.6, P.shotgun);
    cylZ(0.014, 0.4, metal, 0, -0.026, -0.55, P.shotgun);
    const pump = add(new THREE.BoxGeometry(0.05, 0.045, 0.14), polymer, 0, -0.028, -0.4, P.shotgun);
    this.pump = pump;
    // light machine gun: box magazine, heavy barrel and folded bipod
    const box = add(new THREE.BoxGeometry(0.07, 0.11, 0.11), polymer, 0, -0.09, -0.07, P.lmg);
    add(new THREE.BoxGeometry(0.075, 0.015, 0.115), metal, 0, -0.145, -0.07, P.lmg);
    cylZ(0.015, 0.36, metal, 0, 0.005, -0.66, P.lmg);
    cylZ(0.021, 0.08, metal, 0, 0.005, -0.86, P.lmg, 0.017);
    for (const x of [-0.014, 0.014]) cylZ(0.004, 0.2, metal, x, -0.03, -0.62, P.lmg);
    this.lmgMag = box;
    // sniper rifle: long fluted barrel, short magazine, bolt handle, scope on rings
    cylZ(0.012, 0.44, metal, 0, 0.005, -0.7, P.sniper, 0.01);
    cylZ(0.016, 0.06, metal, 0, 0.005, -0.94, P.sniper);
    const smag = add(new THREE.BoxGeometry(0.035, 0.07, 0.06), polymer, 0, -0.055, -0.08, P.sniper);
    this.sniperMag = smag;
    cylZ(0.019, 0.22, metal, 0, 0.085, -0.06, P.sniper);                                 // scope tube
    cylZ(0.027, 0.06, metal, 0, 0.085, -0.2, P.sniper, 0.019);                           // objective bell
    cylZ(0.022, 0.05, metal, 0, 0.085, 0.07, P.sniper, 0.019);                           // eyepiece
    for (const z of [-0.12, 0.0]) add(new THREE.BoxGeometry(0.02, 0.035, 0.018), metal, 0, 0.062, z, P.sniper);
    const bolt = add(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 8), metal, 0.045, 0.02, 0.03, P.sniper);
    bolt.rotation.z = Math.PI / 2;
    add(new THREE.SphereGeometry(0.011, 10, 8), metal, 0.075, 0.02, 0.03, P.sniper);
    add(new THREE.BoxGeometry(0.04, 0.11, 0.05), polymer, 0, -0.08, 0.07).rotation.x = -0.3; // grip
    add(new THREE.BoxGeometry(0.05, 0.08, 0.2), tan, 0, -0.015, 0.22);                    // stock
    add(new THREE.BoxGeometry(0.045, 0.012, 0.5), metal, 0, 0.042, -0.15);               // top rail
    // holographic sight
    const sightY = 0.085;
    add(new THREE.BoxGeometry(0.05, 0.012, 0.09), metal, 0, 0.054, -0.05, P.holo);
    add(new THREE.BoxGeometry(0.006, 0.05, 0.08), metal, 0.027, sightY, -0.05, P.holo);
    add(new THREE.BoxGeometry(0.006, 0.05, 0.08), metal, -0.027, sightY, -0.05, P.holo);
    add(new THREE.BoxGeometry(0.06, 0.006, 0.08), metal, 0, sightY + 0.027, -0.05, P.holo);
    add(new THREE.PlaneGeometry(0.048, 0.045), glass, 0, sightY, -0.03, P.holo);
    const dot = add(new THREE.CircleGeometry(0.0022, 12), new THREE.MeshBasicMaterial({ color: 0xff2a2a }), 0, sightY, -0.031, P.holo);
    dot.renderOrder = 2;
    this.sightY = sightY;

    // hands and sleeves (forearms run from the hands back towards the screen corners)
    const limb = (from, to, r, mat) => {
      const a = new THREE.Vector3(...from), b2 = new THREE.Vector3(...to);
      const len = a.distanceTo(b2);
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat);
      m.position.copy(a).add(b2).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b2.clone().sub(a).normalize());
      gun.add(m);
    };
    add(new THREE.BoxGeometry(0.06, 0.075, 0.1), glove, 0.012, -0.075, 0.07).rotation.x = -0.3;   // right hand on grip
    limb([0.02, -0.11, 0.12], [0.14, -0.3, 0.42], 0.048, sleeve);
    add(new THREE.BoxGeometry(0.075, 0.06, 0.12), glove, -0.012, -0.04, -0.37);                  // left hand on handguard
    limb([-0.03, -0.07, -0.33], [-0.2, -0.32, 0.02], 0.048, sleeve);

    // muzzle flash
    const flashTex = makeFlashTexture();
    const fm = new THREE.MeshBasicMaterial({ map: flashTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.flash = new THREE.Group();
    for (let k = 0; k < 2; k++) {
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), fm);
      pl.rotation.y = k * Math.PI / 2;
      this.flash.add(pl);
    }
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), fm);
    front.rotation.x = 0; this.flash.add(front);
    this.flash.position.set(0, 0.005, -0.86);
    this.flash.visible = false;
    gun.add(this.flash);

    this.gun = gun;
    this.root = new THREE.Group();
    this.root.add(gun);
    this.camera.add(this.root);
    this.scene.add(this.camera);
    gun.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });

    this.hip = new THREE.Vector3(0.16, -0.19, -0.42);
    this.adsPos = new THREE.Vector3(0, -this.sightY, -0.34);
    this.kick = 0; this.flashT = 0; this.adsAmt = 0; this.swayX = 0; this.swayY = 0; this.bob = 0;
    this.reloadAnim = 0; this.reloadTime = 2.2; this.scoped = false; this.cycleT = 0; this.cycle = null;
    this.activeMag = this.mag; this.magY = this.mag.position.y;
    this.setLoadout('rifle', { colors: [0x1a1b1d, 0x23221f, 0x5e5442] });
  }

  // weapon shape and camo from the loadout
  setLoadout(weaponId, camo) {
    const [a, b, c] = camo.colors;
    this.mats.metal.color.setHex(a); this.mats.polymer.color.setHex(b); this.mats.tan.color.setHex(c);
    // finish and glow only change uniforms, so no shader is recompiled
    for (const m of Object.values(this.mats)) {
      const base = (m.userData.base ||= { metalness: m.metalness, roughness: m.roughness });
      m.metalness = camo.finish?.metalness ?? base.metalness;
      m.roughness = camo.finish?.roughness ?? base.roughness;
    }
    this.mats.tan.emissive.setHex(camo.glow ?? 0);
    const id = weaponId, P = this.parts;
    const len = { smg: 0.78, dmr: 1.18, burst: 0.92, shotgun: 0.95, lmg: 1.1, sniper: 1.15 }[id] ?? 1;
    this.gun.scale.set(1, 1, len);
    P.barrel.visible = P.mag.visible = !['shotgun', 'lmg', 'sniper'].includes(id);
    P.holo.visible = id !== 'sniper';
    P.shotgun.visible = id === 'shotgun'; P.lmg.visible = id === 'lmg'; P.sniper.visible = id === 'sniper';
    this.mag.scale.y = id === 'dmr' ? 0.6 : id === 'smg' ? 1.25 : id === 'burst' ? 0.8 : 1;
    this.activeMag = id === 'lmg' ? this.lmgMag : id === 'sniper' ? this.sniperMag : id === 'shotgun' ? null : this.mag;
    if (this.activeMag) this.magY = this.activeMag.position.y;
    this.scoped = id === 'sniper';
    this.cycle = id === 'shotgun' ? 'pump' : id === 'sniper' ? 'bolt' : null;
    this.reloadTime = WEAPONS[id]?.reloadTime ?? 2.2;
    // muzzle flash sits at the end of the barrel
    this.flash.position.z = id === 'shotgun' ? -0.86 : id === 'lmg' ? -0.93 : id === 'sniper' ? -1.0 : -0.86;
    this.flash.scale.setScalar(id === 'shotgun' ? 1.5 : id === 'sniper' ? 1.3 : 1);
  }

  shoot() {
    this.kick = Math.min(1, this.kick + (this.cycle ? 1 : 0.6)); this.flashT = 0.045; this.flash.rotation.z = Math.random() * Math.PI;
    if (this.cycle) this.cycleT = 0.55; // pump or bolt is worked right after the shot
  }
  look(dx, dy) { this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.6, -0.04, 0.04); this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.6, -0.04, 0.04); }

  update(dt, f, aspect, fov) {
    this.camera.aspect = aspect; this.camera.fov = fov; this.camera.updateProjectionMatrix();
    const ads = f.ads && f.reloadTimer <= 0 && !f.sprinting ? 1 : 0;
    this.adsAmt += (ads - this.adsAmt) * Math.min(1, dt * 12);
    this.kick = Math.max(0, this.kick - dt * 9);
    this.swayX *= Math.pow(0.002, dt); this.swayY *= Math.pow(0.002, dt);
    this.bob += dt * (f.sprinting ? 13 : 9) * f.moving * (f.airborne ? 0 : 1);
    const bobAmt = (1 - this.adsAmt * 0.85) * f.moving * (f.sprinting ? 0.022 : 0.01);
    const p = this.root.position.copy(this.hip).lerp(this.adsPos, this.adsAmt);
    p.x += Math.sin(this.bob) * bobAmt + this.swayX;
    p.y += Math.abs(Math.cos(this.bob)) * bobAmt + this.swayY - (f.airborne ? 0.02 : 0);
    p.z += this.kick * 0.045;
    const r = this.root.rotation;
    r.x = this.kick * 0.05;
    r.z = (f.sprinting ? 0.5 : 0) * (1 - this.adsAmt);
    r.y = (f.sprinting ? 0.5 : 0);
    // reload: tilt the gun and drop the magazine
    const rl = f.reloadTimer > 0 ? Math.sin(Math.min(1, 1 - f.reloadTimer / this.reloadTime) * Math.PI) : 0;
    this.reloadAnim += (rl - this.reloadAnim) * Math.min(1, dt * 10);
    r.z += this.reloadAnim * 0.6; r.x -= this.reloadAnim * 0.3;
    if (this.activeMag) this.activeMag.position.y = this.magY - this.reloadAnim * 0.25;
    // pump-action: slide the fore-end back and forth; bolt-action: roll the rifle slightly
    this.cycleT = Math.max(0, this.cycleT - dt);
    const cyc = this.cycleT > 0 && this.cycleT < 0.4 ? Math.sin((0.4 - this.cycleT) / 0.4 * Math.PI) : 0;
    this.pump.position.z = -0.4 + (this.cycle === 'pump' ? cyc * 0.08 : 0);
    if (this.cycle === 'bolt') r.z -= cyc * 0.12;
    // scoped rifle: the gun disappears behind the scope overlay once it is raised
    this.inScope = this.scoped && this.adsAmt > 0.85;
    this.flashT -= dt;
    this.flash.visible = this.flashT > 0;
    this.root.visible = f.alive && !this.inScope;
  }
}

function makeFlashTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,250,220,1)'); grd.addColorStop(0.25, 'rgba(255,200,90,0.9)'); grd.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grd;
  g.beginPath();
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, r = i % 2 ? 10 : 32; g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); }
  g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
