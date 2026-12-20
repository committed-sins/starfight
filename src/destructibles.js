// Destructible boxes: wooden crates, steel crates, explosive barrels and supply crates.
// Every device keeps the same box state: the device whose bullet or grenade did the damage
// applies it and broadcasts it ('box'), everyone else applies the same amount.
// Barrel blasts are deterministic, so every device handles them on its own without messages.
import * as THREE from 'three';

export const BOX_TYPES = {
  wood: { name: 'Holzkiste', hp: 60, r: 0.95, h: 1.45, sound: 'wood', debris: 'plank' },
  metal: { name: 'Stahlkiste', hp: 240, r: 0.95, h: 1.45, sound: 'metal', debris: 'plate' },
  barrel: { name: 'Fass', hp: 30, r: 0.5, h: 1.2, sound: 'metal', debris: 'plate', blast: { radius: 6, damage: 90 } },
  supply: { name: 'Versorgungskiste', hp: 45, r: 0.7, h: 0.85, sound: 'wood', debris: 'plank', drop: true },
};
const PICKUP = { heal: 50, radius: 1.4 };
const DEBRIS_CAP = 48;

export class Destructibles {
  constructor(game, parent, terrain, tex, spots) {
    this.g = game; this.t = terrain; this.parent = parent;
    this.boxes = [];
    this.pending = []; // barrels about to explode (short delay makes chain reactions readable)
    const m4 = new THREE.Matrix4();
    const mats = {
      wood: new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.8 }),
      metal: new THREE.MeshStandardMaterial({ map: tex.metal, roughness: 0.45, metalness: 0.55 }),
      barrel: new THREE.MeshStandardMaterial({ map: tex.barrel, roughness: 0.4, metalness: 0.4 }),
      supply: new THREE.MeshStandardMaterial({ map: tex.supply, roughness: 0.75 }),
    };
    this.mats = mats;
    const geos = {
      wood: new THREE.BoxGeometry(1.6, 1.5, 1.6).translate(0, 0.7, 0),
      metal: new THREE.BoxGeometry(1.6, 1.5, 1.6).translate(0, 0.7, 0),
      barrel: new THREE.CylinderGeometry(0.42, 0.42, 1.2, 16).translate(0, 0.58, 0),
      supply: new THREE.BoxGeometry(1.2, 0.85, 1.2).translate(0, 0.4, 0),
    };
    this.meshes = {};
    for (const type of Object.keys(BOX_TYPES)) {
      const list = spots.filter((s) => s.type === type);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geos[type], mats[type], list.length);
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      list.forEach((s, slot) => {
        const box = { i: this.boxes.length, type, def: BOX_TYPES[type], x: s.x, y: s.y, z: s.z, a: s.a, slot, mesh: im, hp: 0, alive: false, flash: 0 };
        this.boxes.push(box);
        im.setColorAt(slot, new THREE.Color(1, 1, 1));
        im.setMatrixAt(slot, m4.identity());
      });
      this.meshes[type] = im;
      parent.add(im);
    }

    // flying debris, one instanced mesh per material
    const plank = new THREE.BoxGeometry(0.75, 0.07, 0.22), plate = new THREE.BoxGeometry(0.5, 0.04, 0.42);
    this.debris = {};
    for (const type of Object.keys(BOX_TYPES)) {
      const im = new THREE.InstancedMesh(BOX_TYPES[type].debris === 'plank' ? plank : plate, mats[type], DEBRIS_CAP);
      im.castShadow = true; im.frustumCulled = false;
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let k = 0; k < DEBRIS_CAP; k++) im.setMatrixAt(k, zero);
      this.debris[type] = { im, items: [], next: 0, dirty: false };
      parent.add(im);
    }

    // supply pickups: small medic case with a glowing ring
    this.pickups = [];
    const caseGeo = new THREE.BoxGeometry(0.5, 0.32, 0.36);
    const caseMat = new THREE.MeshStandardMaterial({ map: tex.supply, roughness: 0.6, emissive: 0x30401c, emissiveIntensity: 0.6 });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
    for (const b of this.boxes) if (b.def.drop) {
      const grp = new THREE.Group();
      const c = new THREE.Mesh(caseGeo, caseMat); c.castShadow = true;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.55, 28), ringMat); ring.rotation.x = -Math.PI / 2;
      grp.add(c, ring); grp.visible = false; grp.userData.case = c; grp.userData.ring = ring;
      grp.position.set(b.x, b.y, b.z);
      parent.add(grp);
      b.pickup = { mesh: grp, active: false };
      this.pickups.push(b);
    }
    this.reset();
  }

  // restore every box for a new match
  reset() {
    this.pending.length = 0;
    for (const b of this.boxes) {
      if (!b.alive) {
        b.col = this.t.addCollider(b.x, b.z, b.def.r, b.def.h, b);
        if (this.g.nav) this.g.nav.refreshArea(b.x, b.z, b.def.r);
      }
      b.alive = true; b.hp = b.def.hp; b.flash = 0; b.lastFrom = null;
      this.writeMatrix(b, 0);
      b.mesh.setColorAt(b.slot, new THREE.Color(1, 1, 1));
      if (b.pickup) { b.pickup.active = false; b.pickup.mesh.visible = false; }
    }
    for (const im of Object.values(this.meshes)) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
    for (const d of Object.values(this.debris)) {
      for (const it of d.items) it.life = 0;
      d.dirty = true;
    }
  }

  writeMatrix(b, jitter) {
    const m = new THREE.Matrix4();
    if (!b.alive) m.makeScale(0, 0, 0);
    else {
      const j = jitter ? (Math.random() - 0.5) * jitter : 0;
      m.compose(new THREE.Vector3(b.x + j, b.y + Math.abs(j) * 0.3, b.z - j),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(j * 0.6, b.a, -j * 0.6)), new THREE.Vector3(1, 1, 1));
    }
    b.mesh.setMatrixAt(b.slot, m);
    b.mesh.instanceMatrix.needsUpdate = true;
  }

  // a local bullet or blast hit the collider of a box
  hit(col, dmg, from, point) {
    const b = col.box;
    if (!b || !b.alive) return;
    if (this.g.net) this.g.net.send({ t: 'box', i: b.i, d: Math.round(dmg * 10) / 10, id: from?.id });
    this.apply(b, dmg, from, point);
  }

  // message from another device
  remoteHit(i, dmg, from) {
    const b = this.boxes[i];
    if (b && b.alive) this.apply(b, dmg, from, null);
  }

  apply(b, dmg, from, point) {
    b.hp -= dmg;
    b.lastFrom = from || b.lastFrom;
    b.flash = 0.12;
    const p = point || new THREE.Vector3(b.x, b.y + b.def.h * 0.6, b.z);
    this.g.audio?.impact(b.def.sound, p);
    if (b.hp <= 0) this.destroy(b);
    else {
      const k = 1 - 0.5 * (1 - b.hp / b.def.hp); // darker the more damaged
      b.mesh.setColorAt(b.slot, new THREE.Color(k * 1.5, k * 1.4, k * 1.3));
      b.mesh.instanceColor.needsUpdate = true;
    }
  }

  destroy(b) {
    b.alive = false;
    this.t.removeCollider(b.col);
    this.g.nav?.refreshArea(b.x, b.z, b.def.r);
    this.writeMatrix(b, 0);
    const center = new THREE.Vector3(b.x, b.y + b.def.h * 0.5, b.z);
    const n = b.type === 'barrel' ? 7 : b.type === 'supply' ? 6 : 10;
    for (let k = 0; k < n; k++) this.spawnDebris(b.type, center, b.type === 'barrel' ? 11 : 5);
    const c = this.g.combat;
    for (let k = 0; k < 5; k++) {
      const q = center.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.2, Math.random() * 0.8, (Math.random() - 0.5) * 1.2));
      c.spawnFx(q, c.dustMat, 0.5, 0.9 + Math.random() * 0.5, 3, new THREE.Vector3(0, 0.6, 0));
    }
    if (b.def.blast) this.pending.push({ b, t: 0.12 });
    else this.g.audio?.boxBreak(b.def.sound, center);
    if (b.pickup) { b.pickup.active = true; b.pickup.mesh.visible = true; this.g.audio?.pickupSpawn(center); }
  }

  spawnDebris(type, center, power) {
    const d = this.debris[type];
    const it = d.items[d.next] || (d.items[d.next] = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), life: 0 });
    d.next = (d.next + 1) % DEBRIS_CAP;
    it.pos.copy(center).add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.3) * 0.6, (Math.random() - 0.5) * 0.8));
    const a = Math.random() * Math.PI * 2, sp = power * (0.4 + Math.random() * 0.6);
    it.vel.set(Math.cos(a) * sp, power * (0.5 + Math.random() * 0.6), Math.sin(a) * sp);
    it.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    it.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
    it.life = 4 + Math.random() * 2;
    it.rest = false;
    d.dirty = true;
  }

  // explosion damage to boxes (grenades of local throwers, barrels everywhere)
  damageArea(p, radius, dmg, from, broadcast) {
    for (const b of this.boxes) {
      if (!b.alive) continue;
      const d = Math.hypot(b.x - p.x, b.y + b.def.h * 0.5 - p.y, b.z - p.z);
      if (d > radius + b.def.r) continue;
      const amount = dmg * Math.max(0.15, 1 - Math.max(0, d - b.def.r) / radius);
      if (broadcast) this.hit(b.col, amount, from, null); else this.apply(b, amount, from, null);
    }
  }

  update(dt, fighters) {
    // queued barrel explosions
    for (let k = this.pending.length - 1; k >= 0; k--) {
      const e = this.pending[k];
      e.t -= dt;
      if (e.t > 0) continue;
      this.pending.splice(k, 1);
      const b = e.b, p = new THREE.Vector3(b.x, b.y + 0.6, b.z);
      this.g.combat.blast(p, b.def.blast.radius, b.def.blast.damage, b.lastFrom, 'barrel');
      this.damageArea(p, b.def.blast.radius, b.def.blast.damage * 1.4, b.lastFrom, false);
    }

    // hit flashes and wobble
    for (const b of this.boxes) {
      if (!b.alive || b.flash <= 0) continue;
      b.flash -= dt;
      this.writeMatrix(b, b.flash > 0 ? b.flash * 0.35 : 0);
    }

    // debris physics
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    for (const d of Object.values(this.debris)) {
      if (!d.dirty) continue;
      let any = false;
      d.items.forEach((it, k) => {
        if (it.life <= 0) { if (!it.hidden) { d.im.setMatrixAt(k, m.makeScale(0, 0, 0)); it.hidden = true; } return; }
        any = true; it.hidden = false;
        it.life -= dt;
        if (!it.rest) {
          it.vel.y -= 14 * dt;
          it.pos.addScaledVector(it.vel, dt);
          it.rot.x += it.spin.x * dt; it.rot.y += it.spin.y * dt; it.rot.z += it.spin.z * dt;
          const gnd = this.t.heightAt(it.pos.x, it.pos.z) + 0.04;
          if (it.pos.y < gnd) {
            it.pos.y = gnd;
            if (Math.abs(it.vel.y) < 1.5) { it.rest = true; it.rot.x = Math.round(it.rot.x / Math.PI) * Math.PI; it.rot.z = Math.round(it.rot.z / Math.PI) * Math.PI; }
            it.vel.y *= -0.3; it.vel.x *= 0.5; it.vel.z *= 0.5; it.spin.multiplyScalar(0.4);
          }
        }
        const s = Math.min(1, it.life / 0.6); // shrink away at the end
        d.im.setMatrixAt(k, m.compose(it.pos, q.setFromEuler(it.rot), one.set(s, s, s)));
      });
      d.im.instanceMatrix.needsUpdate = true;
      d.dirty = any;
    }

    // pickups: bob, spin, collect
    const t = this.g.time;
    for (const b of this.pickups) {
      const pk = b.pickup;
      if (!pk.active) continue;
      pk.mesh.userData.case.position.y = 0.45 + Math.sin(t * 2.5) * 0.08;
      pk.mesh.userData.case.rotation.y = t * 1.4;
      pk.mesh.userData.ring.material.opacity = 0.4 + Math.sin(t * 4) * 0.2;
      for (const f of fighters) {
        if (!f.alive || !this.g.isLocal(f)) continue;
        if ((f.pos.x - b.x) ** 2 + (f.pos.z - b.z) ** 2 > PICKUP.radius ** 2 || Math.abs(f.pos.y - b.y) > 1.5) continue;
        this.collect(b, f);
        this.g.net?.send({ t: 'pick', i: b.i });
        break;
      }
    }
  }

  collect(b, f) {
    b.pickup.active = false; b.pickup.mesh.visible = false;
    if (!f) return;
    f.hp = Math.min(f.maxHp, f.hp + PICKUP.heal);
    f.ammo = f.weapon.magazine; f.reloadTimer = 0;
    f.grenadeCooldown = 0;
    if (f.isPlayer) { this.g.audio?.pickup(); this.g.hud.toast('+50 Leben · Munition voll · Granate bereit'); }
  }

  remotePick(i) { const b = this.boxes[i]; if (b?.pickup?.active) this.collect(b, null); }

  dispose() {
    for (const b of this.boxes) if (b.alive) this.t.removeCollider(b.col);
  }
}
