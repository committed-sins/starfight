// Bot brain: perception, tactical positioning (high ground, cover), aiming with
// reaction time and error, reloading and grenades over cover.
import * as THREE from 'three';
import { GRENADE } from './combat.js';
import { NUKE } from './nuke.js';
import { angleDiff } from './util.js';
import { PLAY_LIMIT } from './terrain.js';

export class BotBrain {
  constructor(fighter, game, diff) {
    this.f = fighter; this.game = game;
    this.setDifficulty(diff);
    this.path = []; this.goal = null; this.repathIn = 0;
    this.thinkIn = Math.random() * 0.3;
    this.target = null; this.lastSeen = null; this.lastSeenAt = -99;
    this.reaction = 0; this.aimErr = 0; this.burstLeft = 4; this.burstPause = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1; this.strafeIn = 1;
    this.stuckT = 0; this.lastPos = new THREE.Vector3();
    this.mode = 'advance';
  }

  setDifficulty(diff) {
    this.diff = diff; this.skill = diff.skill;
    this.f.spreadMul = diff.spreadMul; // bots scatter more than the player
  }

  reset() { this.path = []; this.goal = null; this.target = null; this.lastSeen = null; this.mode = 'advance'; this.search = -1; }

  update(dt, time) {
    const f = this.f, g = this.game;
    if (!f.alive) return;
    this.thinkIn -= dt; this.repathIn -= dt; this.strafeIn -= dt;

    if (this.thinkIn <= 0) {
      this.thinkIn = 0.25;
      this.think(time);
    }

    // movement along path
    let mx = 0, mz = 0;
    while (this.path.length && Math.hypot(this.path[0].x - f.pos.x, this.path[0].z - f.pos.z) < 1.3) this.path.shift();
    if (this.path.length) {
      const p = this.path[0];
      const dx = p.x - f.pos.x, dz = p.z - f.pos.z, d = Math.hypot(dx, dz) || 1;
      mx = dx / d; mz = dz / d;
    }
    if (this.target && this.mode === 'fight') {
      // strafe perpendicular to target while fighting
      if (this.strafeIn <= 0) { this.strafe = -this.strafe; this.strafeIn = 0.8 + Math.random() * 1.4; }
      const tx = this.target.pos.x - f.pos.x, tz = this.target.pos.z - f.pos.z, td = Math.hypot(tx, tz) || 1;
      mx = mx * 0.6 + (-tz / td) * this.strafe * 0.6;
      mz = mz * 0.6 + (tx / td) * this.strafe * 0.6;
    }
    f.move({ x: mx, z: mz }, dt, g.terrain, g.fighters);

    // stuck detection
    if (this.path.length && f.pos.distanceTo(this.lastPos) < 0.6 * dt) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt);
    this.lastPos.copy(f.pos);
    if (this.stuckT > 1.2) { this.stuckT = 0; f.jump(); this.setGoal(this.randomNear(f.pos.x, f.pos.z, 8)); this.repathIn = 1.5; }

    // aiming and firing
    const vis = this.target && g.canSee(f.team, this.target);
    if (vis) {
      const t = this.target;
      const dist = f.pos.distanceTo(t.pos);
      const lead = dist / f.weapon.bulletSpeed;
      const ax = t.pos.x + t.vel.x * lead, az = t.pos.z + t.vel.z * lead;
      const want = Math.atan2(az - f.pos.z, ax - f.pos.x);
      this.aimErr += (Math.random() - 0.5) * dt * 0.8;
      this.aimErr *= Math.pow(0.15 + (1 - this.skill) * 0.4, dt);
      const turnRate = 5 + this.skill * 5;
      const d = angleDiff(f.facing, want + this.aimErr);
      f.facing += Math.sign(d) * Math.min(Math.abs(d), turnRate * dt);
      this.reaction -= dt;
      f.aimPitch = Math.atan2(t.pos.y + t.chestH - (f.pos.y + f.chestH), dist);
      const aligned = Math.abs(angleDiff(f.facing, want)) < 0.12;
      // fire in short bursts with pauses, like a person controlling recoil
      this.burstPause -= dt;
      if (this.reaction <= 0 && aligned && dist < f.weapon.maxRange * 0.75 && f.canFire() && this.burstPause <= 0) {
        const miss = this.diff.aimErr * (0.3 + dist / 40);          // metres of aim error, grows with distance
        const aim = new THREE.Vector3(
          ax + (Math.random() - 0.5) * miss,
          t.pos.y + t.chestH + (Math.random() < this.skill * 0.15 ? t.bodyH - t.chestH - 0.15 : 0) + (Math.random() - 0.5) * miss,
          az + (Math.random() - 0.5) * miss);
        if (g.combat.fire(f, aim, time) && --this.burstLeft <= 0) {
          this.burstLeft = 3 + Math.floor(Math.random() * 4);
          this.burstPause = 0.35 + Math.random() * 0.6 + (1 - this.skill) * 0.4;
        }
      }
    } else if (f.vel.lengthSq() > 0.1) {
      const want = Math.atan2(f.vel.z, f.vel.x);
      const d = angleDiff(f.facing, want);
      f.facing += Math.sign(d) * Math.min(Math.abs(d), 6 * dt);
    }
  }

  think(time) {
    const f = this.f, g = this.game;
    // choose target: nearest enemy my team can see
    let best = null, bestD = Infinity;
    for (const e of g.fighters) {
      if (e.team === f.team || !e.alive || !g.canSee(f.team, e)) continue;
      const d = e.pos.distanceTo(f.pos);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best && best !== this.target) { this.reaction = this.diff.reaction + Math.random() * 0.3; this.aimErr = (Math.random() - 0.5) * this.diff.aimErr * 1.5; }
    this.target = best;
    // got shot by someone we could not see: turn around and investigate
    if (!best && f.revealHint) {
      const h = f.revealHint; f.revealHint = null;
      if (h.alive) { this.lastSeen = h.pos.clone(); this.lastSeenAt = time; f.facing = Math.atan2(h.pos.z - f.pos.z, h.pos.x - f.pos.x); }
    } else f.revealHint = null;
    if (best) { this.lastSeen = best.pos.clone(); this.lastSeenAt = time; }

    // reload when safe-ish
    if (!best && f.ammo < f.weapon.magazine * 0.5) f.startReload();

    // grenade over cover at last known position
    if (!best && this.lastSeen && time - this.lastSeenAt < 3.5 && f.grenadeCooldown <= 0) {
      const d = Math.hypot(this.lastSeen.x - f.pos.x, this.lastSeen.z - f.pos.z);
      if (d > 7 && d < GRENADE.maxThrow && Math.random() < 0.35) {
        g.combat.throwGrenade(f, this.lastSeen.x + (Math.random() - 0.5) * 2, this.lastSeen.z + (Math.random() - 0.5) * 2);
      }
    }

    // nuke: throw it at a visible enemy far enough away not to catch ourselves, or at the hill if the enemy holds it
    const nk = g.nukes;
    if (nk.canThrow(f) && Math.random() < 0.4) {
      const z = g.zone;
      const dz = Math.hypot(z.x - f.pos.x, z.z - f.pos.z);
      if (best && bestD > NUKE.radius + 4 && bestD < NUKE.maxThrow) nk.throwAt(f, best.pos.x, best.pos.z);
      else if (z.owner >= 0 && z.owner !== f.team && dz > NUKE.radius + 4 && dz < NUKE.maxThrow) nk.throwAt(f, z.x, z.z);
      else if (!best && this.lastSeen && time - this.lastSeenAt < 3) {
        const dl = Math.hypot(this.lastSeen.x - f.pos.x, this.lastSeen.z - f.pos.z);
        if (dl > NUKE.radius + 4 && dl < NUKE.maxThrow) nk.throwAt(f, this.lastSeen.x, this.lastSeen.z);
      }
    }

    // get out of radiation and away from armed bombs, shooting on the way
    const danger = nk.dangerAt(f.pos.x, f.pos.z, 3);
    if (danger) {
      if (this.mode !== 'flee') this.repathIn = 0;
      this.mode = 'flee';
      f.crouch = false;
      f.sprinting = !best;
      if (this.repathIn <= 0) { this.repathIn = 1; this.setGoal(nk.safeGoal({ x: f.pos.x, z: f.pos.z }, f.pos)); }
      return;
    }

    // pick mode
    const prevMode = this.mode;
    // hidden flag: enemies far away down a street are shot at on the move, but do not stop the search
    const hiddenFlag = g.zone.spot >= 0, roam = hiddenFlag && best && bestD > 22;
    if (f.hp < 35 && best && !roam) this.mode = 'retreat';
    else if (best && !roam) this.mode = 'fight';
    else if (this.lastSeen && time - this.lastSeenAt < 5 && (!hiddenFlag || this.lastSeen.distanceTo(f.pos) < 20)) this.mode = 'hunt';
    else this.mode = 'advance';

    if (this.mode !== prevMode) { this.repathIn = 0; f.crouch = this.mode === 'fight' && bestD > 18 && Math.random() < 0.4; }
    f.sprinting = this.mode === 'advance' && this.path.length > 6;
    if (this.repathIn > 0) return;
    this.repathIn = this.mode === 'fight' ? 1.6 : 2.5;

    let goal;
    if (this.mode === 'retreat') goal = this.findCover(best);
    else if (this.mode === 'fight') goal = this.findFightSpot(best);
    else if (this.mode === 'hunt') goal = this.lastSeen;
    else goal = this.objective();
    this.setGoal(goal);
  }

  setGoal(goal) {
    goal = this.game.nukes.safeGoal(goal, this.f.pos); // never walk into radiation
    this.goal = goal;
    const p = this.game.nav.findPath(this.f.pos.x, this.f.pos.z, goal.x, goal.z);
    this.path = p || [];
  }

  objective() {
    const g = this.game, z = g.zone;
    if (z.spot >= 0) {
      // hidden flag: search the possible spots until the team has seen it, then fight for it
      if (!z.found[this.f.team]) return this.searchGoal();
      if (Math.random() < 0.25) { const a = Math.random() * Math.PI * 2, r = z.radius + 3 + Math.random() * 6; return { x: z.x + Math.cos(a) * r, z: z.z + Math.sin(a) * r }; }
      const a = Math.random() * Math.PI * 2, r = Math.random() * z.radius * 0.6;
      return { x: z.x + Math.cos(a) * r, z: z.z + Math.sin(a) * r };
    }
    // mostly contest the hill; sometimes flank via the fords
    if (Math.random() < 0.25) {
      const side = Math.random() < 0.5 ? -1 : 1;
      return { x: side * (18 + Math.random() * 8), z: (this.f.team === 0 ? 1 : -1) * (5 + Math.random() * 10) };
    }
    const a = Math.random() * Math.PI * 2, r = Math.random() * z.radius * 0.8;
    return { x: z.x + Math.cos(a) * r, z: z.z + Math.sin(a) * r };
  }

  // Next spot to search: the nearest one nobody of the team has checked, avoiding the ones teammates head for.
  searchGoal() {
    const g = this.game, f = this.f, done = g.zone.searched[f.team], spots = g.flagSpots;
    if (this.search >= 0 && !done.has(this.search)) return spots[this.search];
    const taken = new Set(g.bots.filter((b) => b !== this && b.f.team === f.team).map((b) => b.search));
    let best = -1, bd = Infinity;
    spots.forEach((s, i) => {
      if (done.has(i)) return;
      const d = Math.hypot(s.x - f.pos.x, s.z - f.pos.z) * (0.75 + Math.random() * 0.5) * (taken.has(i) ? 1.8 : 1);
      if (d < bd) { bd = d; best = i; }
    });
    this.search = best;
    return best >= 0 ? spots[best] : this.randomNear(f.pos.x, f.pos.z, 20);
  }

  // Sample nearby spots, prefer higher ground and a good firing distance with LOS.
  findFightSpot(enemy) {
    const f = this.f, t = this.game.terrain;
    let best = { x: f.pos.x, z: f.pos.z }, bestS = -Infinity;
    const want = f.weapon.pellets ? 7 : 18; // preferred distance: shotguns close in
    // hidden flag (Geisterstadt): fights happen anywhere in the streets, so drift towards the flag (or the
    // spot being searched) while fighting instead of holding position forever
    const z = this.game.zone, anchor = z.spot < 0 ? null : z.found[f.team] ? z : this.search >= 0 ? this.game.flagSpots[this.search] : null;
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 6;
      const x = THREE.MathUtils.clamp(f.pos.x + Math.cos(a) * r, -PLAY_LIMIT + 2, PLAY_LIMIT - 2);
      const z = THREE.MathUtils.clamp(f.pos.z + Math.sin(a) * r, -PLAY_LIMIT + 2, PLAY_LIMIT - 2);
      const h = t.heightAt(x, z);
      const d = Math.hypot(enemy.pos.x - x, enemy.pos.z - z);
      let s = (h - enemy.pos.y) * 0.8 - Math.abs(d - want) * 0.15 - (t.isWater(x, z) ? 5 : 0);
      if (anchor) s -= Math.hypot(anchor.x - x, anchor.z - z) * 0.25;
      if (t.lineOfSight(x, h + 1.6, z, enemy.pos.x, enemy.pos.y + enemy.chestH, enemy.pos.z)) s += 3;
      if (s > bestS) { bestS = s; best = { x, z }; }
    }
    return best;
  }

  // Find a spot where the threat has no line of sight.
  findCover(enemy) {
    const f = this.f, t = this.game.terrain;
    for (let k = 0; k < 14; k++) {
      const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 9;
      const x = f.pos.x + Math.cos(a) * r, z = f.pos.z + Math.sin(a) * r;
      if (Math.abs(x) > PLAY_LIMIT - 2 || Math.abs(z) > PLAY_LIMIT - 2) continue;
      const h = t.heightAt(x, z);
      if (!t.lineOfSight(enemy.pos.x, enemy.pos.y + 1.6, enemy.pos.z, x, h + 1.2, z)) return { x, z };
    }
    const home = this.game.spawnPoint(f.team);
    return { x: home.x, z: home.z };
  }

  randomNear(x, z, r) {
    return { x: THREE.MathUtils.clamp(x + (Math.random() - 0.5) * 2 * r, -PLAY_LIMIT + 2, PLAY_LIMIT - 2),
             z: THREE.MathUtils.clamp(z + (Math.random() - 0.5) * 2 * r, -PLAY_LIMIT + 2, PLAY_LIMIT - 2) };
  }
}
