// Highground – first-person tactical arena: bootstrap, match rules, camera and render loop.
import * as THREE from 'three';
import { Terrain } from './terrain.js';
import { NavGrid } from './nav.js';
import { Fighter } from './fighter.js';
import { Combat, GRENADE } from './combat.js';
import { BotBrain } from './bot.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { ViewModel } from './viewmodel.js';
import { QUALITY, makeTextures, setupSky, terrainMaterial, makeGrass, waterMaterial, makeParticles } from './gfx.js';
import { angleDiff } from './util.js';
import { Profile, DIFFICULTY, WEAPONS } from './loadout.js';
import { receiveProgress, moveOnOpen } from './transfer.js';
import { Net } from './net.js';
import { startPresence } from './presence.js';
import { WORLDS } from './worlds.js';
import { Destructibles } from './destructibles.js';
import { GameAudio } from './audio.js';
import { Nukes, NUKE } from './nuke.js';
import { flagSpots } from './city.js';

const BOT_NAMES = [['Falke', 'Kobra', 'Adler'], ['Viper', 'Wolf', 'Luchs']];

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

    const hemi = this.hemi = new THREE.HemisphereLight(0xbfd4ff, 0x5a4a32, 0.35);
    const sun = new THREE.DirectionalLight(0xffe2b8, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(QUALITY.shadowSize, QUALITY.shadowSize);
    const sc = sun.shadow.camera; sc.left = -32; sc.right = 32; sc.top = 32; sc.bottom = -32; sc.near = 1; sc.far = 220;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    this.sun = sun;
    this.sunDir = new THREE.Vector3();
    this.scene.add(hemi, sun, sun.target);
    this.scene.fog = new THREE.FogExp2(0xa9bccb, 0.0055);

    this.profile = new Profile();
    this.arrived = receiveProgress(this.profile); // progress brought along from the old address
    this.audio = new GameAudio();
    this.texCache = {};
    // Control zone: on the hill top, or (Geisterstadt) a hidden flag that moves every match
    this.zone = { x: 0, z: 0, y: 0, radius: 7, owner: -1, progress: 0, spot: -1, found: [true, true], searched: [new Set(), new Set()], held: [0, 0] };
    if (!this.profile.worldAvailable(this.profile.world)) { this.profile.world = 'green'; this.profile.save(); }
    this.loadWorld(this.profile.world);

    this.combat = new Combat(this.scene, this.terrain, this);
    this.nukes = new Nukes(this);
    this.input = new Input(r.domElement);
    this.viewModel = new ViewModel(this.scene.environment);
    this.muzzleLight = new THREE.PointLight(0xffb060, 0, 8, 2);
    this.scene.add(this.muzzleLight);

    this.fighters = [];
    this.bots = [];
    this.byId = new Map();
    this.net = null;
    this.mode = 'solo';
    this.netT = 0; this.gsT = 0;
    this.setupSolo();
    this.hud = new Hud(this);
    this.restoreTestCode();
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
    // test mode needs the weekly test code (checked by the server): everything unlocked, alone vs bots unlimited nuke and no tokens
    this.testMode = false;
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

  // Build (or rebuild) everything that depends on the world: sky, light, terrain, props, boxes, grass, weather.
  loadWorld(id) {
    const W = WORLDS[id] || WORLDS.green;
    if (this.world === W) return;
    if (this.worldGroup) {
      this.scene.remove(this.worldGroup);
      this.worldGroup.traverse((o) => { o.geometry?.dispose(); if (o.material && !o.material.userData.keep) o.material.dispose(); });
      this.scene.environment?.dispose();
    }
    this.world = W;
    const g = this.worldGroup = new THREE.Group();
    this.scene.add(g);

    this.sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - W.sun.elev), THREE.MathUtils.degToRad(W.sun.az));
    const { env, sky } = setupSky(g, this.renderer, this.sunDir, W.sky);
    this.skyMesh = sky;
    this.scene.environment = env;
    if (this.viewModel) this.viewModel.scene.environment = env;
    this.scene.fog.color.setHex(W.fog.color); this.scene.fog.density = W.fog.density;
    this.hemi.color.setHex(W.hemi[0]); this.hemi.groundColor.setHex(W.hemi[1]); this.hemi.intensity = W.hemi[2];
    this.sun.color.setHex(W.sun.color); this.sun.intensity = W.sun.intensity;
    this.renderer.toneMappingExposure = W.exposure;

    const tex = this.tex = this.texCache[W.id] ||= makeTextures(W);
    this.terrain = new Terrain(W);
    g.add(this.terrain.buildMesh(terrainMaterial(tex)));
    const water = this.terrain.buildWater(waterMaterial(tex, W.water));
    if (water) g.add(water);
    this.waterTex = tex.waterNormal;
    const spots = this.terrain.populate(g, tex);
    this.nav = null;
    this.boxes = new Destructibles(this, g, this.terrain, tex, spots);
    this.nav = new NavGrid(this.terrain);
    this.flagSpots = this.terrain.city ? flagSpots(this.terrain, this.nav) : null;
    this.zone.radius = W.zoneRadius || 7;
    this.grass = makeGrass(this.terrain, Math.round(QUALITY.grass * W.grass), (x, z) => {
      if (this.terrain.collidersNear(x, z).some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + 0.2) ** 2)) return 0;
      return this.terrain.splatAt(x, z)[0];
    }, W.grassColor, W.grassVar);
    if (this.grass) g.add(this.grass);
    this.particles = makeParticles(W.particles);
    if (this.particles) g.add(this.particles);
    this.buildZoneMesh(g);
    this.setupNight(g, W);

    if (this.combat) {
      this.combat.t = this.terrain;
      for (const b of this.combat.bullets) this.scene.remove(b.mesh);
      for (const n of this.combat.grenades) this.scene.remove(n.mesh);
      this.combat.bullets.length = 0; this.combat.grenades.length = 0;
    }
    this.nukes?.reset();
    for (const f of this.fighters || []) { const p = this.spawnPoint(f.team); f.spawn(p.x, p.z, this.terrain); }
    for (const b of this.bots || []) b.reset();
    this.hud?.onWorldChange();
    this.audio.setAmbience(W.ambience);
    if (this.camera && this.viewModel) this.renderer.compile(this.scene, this.camera);
  }

  // Night: the player carries a flashlight, a few fires light up their surroundings (more on strong devices).
  // Lights are only added in night worlds, so day worlds keep their cheaper shaders.
  setupNight(parent, W) {
    if (this.flashlight) { this.scene.remove(this.flashlight, this.flashlight.target); this.flashlight.dispose(); this.flashlight = null; }
    this.fireLights = [];
    if (!W.night) return;
    const fl = this.flashlight = new THREE.SpotLight(0xfff1d8, 30, 38, 0.42, 0.55, 1.4);
    this.scene.add(fl, fl.target);
    const fires = this.terrain.fires || [], n = Math.min(fires.length, QUALITY.level >= 2 ? 4 : QUALITY.level === 1 ? 2 : 0);
    // the fires at the spawns and the ones nearest the middle get a real light
    const pick = [...fires].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)).slice(0, Math.max(0, n - 2));
    for (const f of [...fires.slice(0, Math.min(2, n)), ...pick]) {
      const l = new THREE.PointLight(0xff8a3a, 6, 16, 1.6);
      l.position.set(f.x, this.terrain.heightAt(f.x, f.z) + 1.6, f.z);
      l.userData.base = 6; l.userData.seed = Math.random() * 10;
      parent.add(l); this.fireLights.push(l);
    }
  }

  // At night enemies are seen only up close, unless they stand by a fire (or give themselves away by shooting).
  nightRange(e) {
    const W = this.world;
    if (!W.viewMul) return 1;
    for (const f of this.terrain.fires || []) if ((f.x - e.pos.x) ** 2 + (f.z - e.pos.z) ** 2 < 49) return 1;
    return W.viewMul;
  }

  buildZoneMesh(parent) {
    const z = this.zone;
    // ring of posts and a flag mark the zone; placeZone moves them
    const postGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.9, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.6 });
    const posts = new THREE.InstancedMesh(postGeo, postMat, 20);
    posts.castShadow = true; posts.frustumCulled = false;
    const ringGeo = new THREE.RingGeometry(z.radius - 0.12, z.radius + 0.12, 96);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.frustumCulled = false;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 6), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 }));
    pole.castShadow = true;
    const flagGeo = new THREE.PlaneGeometry(1.6, 1, 12, 4); flagGeo.translate(0.8, 0, 0);
    const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.8 }));
    flag.castShadow = true;
    this.flagBase = flagGeo.attributes.position.array.slice();
    this.ringBase = ringGeo.attributes.position.array.slice();
    this.zoneMeshes = { posts, ring, pole, flag };
    parent.add(posts, ring, pole, flag);
    this.placeZone(this.flagSpots ? 0 : -1);
  }

  // Put the zone on the hill top (i = -1) or on hidden flag spot i (Geisterstadt). A hidden flag starts unfound.
  placeZone(i) {
    const z = this.zone, s = this.flagSpots?.[i], t = this.terrain;
    z.spot = s ? i : -1; z.x = s ? s.x : 0; z.z = s ? s.z : 0;
    const y = z.y = t.heightAt(z.x, z.z);
    z.found = [!s, !s]; z.searched = [new Set(), new Set()]; z.held = [0, 0]; z.revealed = false;
    const { posts, ring, pole, flag } = this.zoneMeshes;
    const m = new THREE.Matrix4();
    for (let k = 0; k < 20; k++) {
      const a = k / 20 * Math.PI * 2, x = z.x + Math.cos(a) * z.radius, zz = z.z + Math.sin(a) * z.radius, py = t.heightAt(x, zz);
      // posts that would stand in or behind a wall are left out
      if (s && !t.lineOfSight(z.x, y + 0.6, z.z, x, py + 0.6, zz)) m.makeScale(0, 0, 0); else m.makeTranslation(x, py + 0.4, zz);
      posts.setMatrixAt(k, m);
    }
    posts.instanceMatrix.needsUpdate = true;
    const rp = ring.geometry.attributes.position, b = this.ringBase;
    for (let k = 0; k < rp.count; k++) rp.setY(k, t.heightAt(b[k * 3] + z.x, b[k * 3 + 2] + z.z) + 0.06);
    rp.needsUpdate = true;
    ring.position.set(z.x, 0, z.z);
    pole.position.set(z.x, y + 3, z.z);
    flag.position.set(z.x + 0.05, y + 5.4, z.z);
  }

  // Hidden flag: a team finds it when one of its fighters sees it (or walks close). It is revealed anyway when
  // the other team has held it for 15 s, and for everyone after 100 s, so no match stalls.
  updateFlagSearch(dt) {
    const z = this.zone, t = this.terrain;
    if (z.spot < 0) return;
    if (!z.revealed && MATCH.duration - this.timeLeft > 100) { z.revealed = true; for (let k = 0; k < 2; k++) if (!z.found[k]) this.flagFound(k, 'time'); }
    for (let team = 0; team < 2; team++) {
      if (!z.found[team] && z.owner === 1 - team) { z.held[team] += dt; if (z.held[team] > 15) this.flagFound(team, 'held'); }
      for (const f of this.fighters) {
        if (f.team !== team || !f.alive) continue;
        this.flagSpots.forEach((s, i) => { if (Math.hypot(s.x - f.pos.x, s.z - f.pos.z) < 9) z.searched[team].add(i); });
        if (z.found[team]) continue;
        const d = Math.hypot(f.pos.x - z.x, f.pos.z - z.z);
        // found once someone looks at it (in the field of view up to 30 m, any direction up to 9 m; clear line to the lower pole)
        const ang = Math.abs(angleDiff(f.facing, Math.atan2(z.z - f.pos.z, z.x - f.pos.x)));
        if ((d < 9 || (d < 30 && ang < 0.9)) && t.lineOfSight(f.pos.x, f.eyeY, f.pos.z, z.x, z.y + 2, z.z)) this.flagFound(team, 'seen');
      }
    }
  }

  flagFound(team, why) {
    if (this.zone.found[team]) return;
    this.zone.found[team] = true;
    if (team !== this.player.team || this.state !== 'play') return;
    this.hud.toast(why === 'held' ? 'Der Gegner hält die Flagge – jetzt siehst du, wo!' : why === 'time' ? 'Die Flagge ist jetzt auf der Karte markiert.' : 'Flagge entdeckt!');
    this.audio.zone(true);
  }

  // ---------------- roster (who is in the match, who controls whom) ----------------
  isLocal(f) { return !this.net || f.owner === this.net.id; }
  isAuthority() { return !this.net || this.net.isHost; }

  setRoster(slots) {
    // a roster sent before the host knew about us: wait for the next one
    if (!slots.some((s) => (this.net ? s.id === 'p' + this.net.id : s.id === 'me'))) return;
    const old = new Map(this.fighters.map((f) => [f.id, f]));
    const next = [];
    for (const s of slots) {
      const me = this.net ? s.id === 'p' + this.net.id : s.id === 'me';
      let f = old.get(s.id);
      if (!f || f.team !== s.team || f.isPlayer !== me) {
        if (f) this.scene.remove(f.mesh);
        f = new Fighter(s.name, s.team, me);
        f.id = s.id;
        this.scene.add(f.mesh);
        f.applyLoadout(s.loadout || {});
        const p = this.spawnPoint(f.team); f.spawn(p.x, p.z, this.terrain);
        if (this.net && !me) f.alive = false, f.respawnTimer = 0, f.awaitingState = true;
      }
      old.delete(s.id);
      f.name = s.name; f.owner = s.owner; f.isBot = !!s.bot;
      f.applyLoadout(s.loadout || {});
      f.hp = Math.min(f.hp, f.maxHp);
      next.push(f);
    }
    for (const f of old.values()) this.scene.remove(f.mesh);
    this.fighters = next;
    this.byId = new Map(next.map((f) => [f.id, f]));
    this.player = next.find((f) => f.isPlayer);
    const diff = DIFFICULTY[this.profile.difficulty] || DIFFICULTY.normal;
    this.bots = next.filter((f) => f.isBot && this.isLocal(f)).map((f) => {
      const b = this.bots.find((b) => b.f === f) || new BotBrain(f, this, diff);
      b.setDifficulty(diff);
      return b;
    });
    for (const f of next) {
      if (!f.isBot) f.spreadMul = 1;
      if (f.marker) { f.marker.visible = f.team === this.player.team; f.marker.material.color.setHex(f.isBot ? 0x3d7bff : 0x7fd1ff); }
    }
    this.viewModel?.setLoadout(this.player.weapon.id, this.profile.weaponLook());
  }

  // Bot weapons: one per role, the same lineup for both teams so neither side gets an edge.
  // The sniper rifle stays a player weapon: a bot that never misses a scoped shot is no fun.
  // On "Schwer" the first bot of each team also carries the nuke.
  botLoadouts() {
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const nuke = this.profile.difficulty === 'hard' ? ['nuke'] : [];
    return [{ weapon: pick(['rifle', 'burst']), gear: nuke }, { weapon: pick(['smg', 'shotgun']) }, { weapon: pick(['dmr', 'lmg']) }];
  }

  setupSolo() {
    const lo = this.profile.loadout();
    const botLo = this.botLoadouts();
    const slots = [{ id: 'me', name: this.profile.name || 'Du', team: 0, loadout: lo }];
    for (let t = 0; t < 2; t++) for (let k = 0; k < 3; k++) {
      if (t === 0 && k === 2) continue;
      slots.push({ id: `b${t}${k}`, name: BOT_NAMES[t][k], team: t, bot: true, loadout: botLo[k] });
    }
    this.setRoster(slots);
  }

  // ---------------- multiplayer ----------------
  joinRoom(room, name) {
    this.leaveRoom();
    this.profile.name = name; this.profile.save();
    this.mode = 'mp';
    this.net = new Net(room, name, this.profile.loadout(), (m) => this.onNet(m), () => {
      if (this.mode === 'mp') { this.hud.netError('Verbindung zum Server verloren.'); this.leaveRoom(); }
    }, () => this.measure());
  }

  leaveRoom() {
    if (this.net) { const n = this.net; this.net = null; n.close(); }
    this.mode = 'solo';
    this.slots = null;
    if (this.state === 'play') { this.state = 'menu'; this.audio.setMusicMode('menu'); }
    this.setupSolo();
  }

  hostBuildRoster() {
    const prev = this.slots || [];
    const count = [0, 0];
    const humans = [];
    for (const p of this.net.peers) {
      const old = prev.find((s) => s.id === 'p' + p.id);
      humans.push({ p, team: old ? old.team : -1 });
      if (old) count[old.team]++;
    }
    for (const h of humans) if (h.team < 0) { h.team = count[0] <= count[1] ? 0 : 1; count[h.team]++; }
    const slots = humans.map(({ p, team }) => ({ id: 'p' + p.id, name: p.name, team, owner: p.id, loadout: p.loadout || {} }));
    const botLo = this.botLoadouts();
    for (let t = 0; t < 2; t++) for (let k = 0; count[t] < 3; k++) {
      const id = `b${t}${k}`, old = prev.find((s) => s.id === id); // keep a bot's weapon while the room changes
      slots.push({ id, name: BOT_NAMES[t][k], team: t, bot: true, owner: this.net.id, loadout: old?.loadout || botLo[k % 3] });
      count[t]++;
    }
    this.slots = slots;
    this.setRoster(slots);
    this.net.send({ t: 'roster', slots, world: this.profile.world, state: this.state === 'play' ? 'play' : 'lobby' });
    this.lobbyWorld = this.profile.world;
    if (this.state === 'play') this.sendGameState();
  }

  hostStartMatch() {
    if (!this.net?.isHost) return;
    this.loadWorld(this.profile.world);
    this.beginPlay(true);
    this.net.send({ t: 'start', world: this.profile.world, flag: this.zone.spot });
  }

  onNet(m) {
    const n = this.net;
    if (!n) return;
    switch (m.t) {
      case 'peers':
        if (n.isHost) this.hostBuildRoster();
        this.hud.lobby();
        break;
      case 'roster':
        if (n.isHost) break;
        this.slots = m.slots;
        this.lobbyWorld = m.world;
        this.setRoster(m.slots);
        this.hud.lobby();
        if (m.state === 'play' && this.state !== 'play' && this.state !== 'paused') { this.loadWorld(m.world); this.beginPlay(true); }
        break;
      case 'start': this.netFlag = m.flag; this.loadWorld(m.world); this.beginPlay(true); break;
      case 'box': this.boxes.remoteHit(m.i, m.d, this.byId.get(m.id)); break;
      case 'pick': this.boxes.remotePick(m.i); break;
      case 's':
        for (const a of m.f) { const f = this.byId.get(a[0]); if (f && !this.isLocal(f)) this.applyState(f, a); }
        break;
      case 'shot': { const f = this.byId.get(m.id); if (f) this.combat.visualShot(f, m.p, m.v, Array.isArray(m.vs) ? m.vs.slice(0, 12) : null); break; }
      case 'nuke': { const f = this.byId.get(m.id); if (f) this.nukes.spawnBomb(f, new THREE.Vector3(...m.p), new THREE.Vector3(...m.v)); break; }
      case 'nade': { const f = this.byId.get(m.id); if (f) this.combat.spawnGrenade(f, new THREE.Vector3(...m.p), new THREE.Vector3(...m.v)); break; }
      case 'hit': {
        const f = this.byId.get(m.target), from = this.byId.get(m.id);
        if (f && this.isLocal(f)) this.damage(f, m.dmg, from, m.head, this.time, m.w);
        break;
      }
      case 'death': {
        const f = this.byId.get(m.id);
        if (f && f.alive) this.registerDeath(f, this.byId.get(m.killer), m.head, false, m.w);
        break;
      }
      case 'gs':
        if (n.isHost) break;
        this.score = m.score; this.timeLeft = m.tl;
        this.zone.owner = m.zo; this.zone.progress = m.zp; this.zoneContested = m.zc; this.zoneCapturing = m.zk;
        if (this.flagSpots && Number.isInteger(m.fi) && m.fi !== this.zone.spot && this.flagSpots[m.fi]) this.placeZone(m.fi);
        break;
      case 'end': if (this.state === 'play' || this.state === 'paused') this.endMatch(m.won); break;
      case 'full': this.hud.netError('Der Raum ist voll (maximal 6 Spieler).'); this.leaveRoom(); break;
    }
  }

  sendStates() {
    const list = [];
    for (const f of this.fighters) {
      if (!this.isLocal(f)) continue;
      const flags = (f.alive ? 1 : 0) | (f.crouch ? 2 : 0) | (f.airborne ? 4 : 0) | (f.sprinting ? 8 : 0) | (f.moving > 0.1 ? 16 : 0);
      list.push([f.id, +f.pos.x.toFixed(2), +f.pos.y.toFixed(2), +f.pos.z.toFixed(2), +f.facing.toFixed(3), +f.aimPitch.toFixed(3), flags, Math.round(f.hp)]);
    }
    if (list.length) this.net.send({ t: 's', f: list });
  }

  sendGameState() {
    const z = this.zone;
    this.net.send({ t: 'gs', score: this.score, tl: +this.timeLeft.toFixed(1), zo: z.owner, zp: +z.progress.toFixed(2), zc: !!this.zoneContested, zk: this.zoneCapturing ?? -1, fi: z.spot });
  }

  applyState(f, a) {
    const p = new THREE.Vector3(a[1], a[2], a[3]);
    const now = this.time;
    if (f.netPos && f.netAt) {
      const dtn = Math.max(0.02, now - f.netAt);
      f.vel.set((p.x - f.netPos.x) / dtn, 0, (p.z - f.netPos.z) / dtn);
    }
    f.netPos = p; f.netAt = now; f.netFacing = a[4]; f.aimPitch = a[5];
    const alive = !!(a[6] & 1);
    if (alive && (!f.alive || f.awaitingState)) {
      f.alive = true; f.awaitingState = false; f.pos.copy(p); f.deathT = 0;
      f.mesh.rotation.set(0, 0, 0);
    }
    f.crouch = !!(a[6] & 2); f.airborne = !!(a[6] & 4); f.sprinting = !!(a[6] & 8); f.moving = a[6] & 16 ? 1 : 0;
    f.hp = a[7];
    if (f.pos.distanceTo(p) > 6) f.pos.copy(p);
  }

  updateRemote(f, dt) {
    if (!f.alive) { f.deathT += dt; return; }
    if (f.netPos) {
      const k = 1 - Math.pow(0.0005, dt);
      f.pos.lerp(f.netPos, k);
      f.facing += angleDiff(f.facing, f.netFacing) * k;
    }
    f.crouchAmt += ((f.crouch ? 1 : 0) - f.crouchAmt) * Math.min(1, dt * 10);
    f.walkPhase += Math.hypot(f.vel.x, f.vel.z) * dt * 2.6;
  }

  spawnPoint(team) {
    const sp = this.terrain.spawns?.[team];
    if (sp) return { x: sp.x + (Math.random() - 0.5) * 6, z: sp.z + (Math.random() - 0.5) * 4 };
    const s = team === 0 ? 1 : -1;
    return { x: (Math.random() - 0.5) * 8, z: s * (55 + (Math.random() - 0.5) * 4) };
  }

  resetMatch() {
    this.newMastery = null; // weapon mastered during this match
    this.score = [0, 0];
    this.timeLeft = MATCH.duration;
    this.zone.owner = -1; this.zone.progress = 0;
    this.zoneTick = 0;
    // the host (or a solo game) picks where the flag hides; guests use the host's choice
    if (this.flagSpots) {
      const i = this.isAuthority() ? Math.floor(Math.random() * this.flagSpots.length) : this.netFlag;
      this.placeZone(this.flagSpots[i] ? i : 0);
    } else this.placeZone(-1);
    for (const f of this.fighters) {
      const p = this.spawnPoint(f.team);
      f.spawn(p.x, p.z, this.terrain);
      f.kills = f.deaths = 0;
      f.grenadeCooldown = 3;
      f.nukeCharge = 0; f.nukeUsed = false;
    }
    this.nukes.reset();
    this.player.aimPitch = -0.05;
    for (const b of this.bots) b.reset();
    this.boxes.reset();
    this.hud.reset();
  }

  // ---------------- weekly test code ----------------
  // Asks the server; the secret behind the code never reaches the browser. Returns { ok, week, until } or { ok: false, reason }.
  async checkTestCode(code) {
    try {
      const r = await fetch('testcode', { method: 'POST', body: String(code).slice(0, 32) });
      const j = await r.json().catch(() => ({}));
      return r.ok ? j : { ok: false, reason: j.reason || 'error' };
    } catch { return { ok: false, reason: 'error' }; }
  }

  async enterTestCode(code) {
    const res = await this.checkTestCode(code);
    if (res.ok) { localStorage.setItem('sf-testcode', code); this.setCheat(true, res); }
    return res;
  }

  // a code saved earlier only works in its own week; the URL ?test=CODE is a shortcut, ?test alone opens the dialog
  async restoreTestCode() {
    const q = new URLSearchParams(location.search);
    const fromUrl = q.get('test');
    const saved = localStorage.getItem('sf-testcode');
    if (fromUrl) {
      const res = await this.enterTestCode(fromUrl);
      if (!res.ok) this.hud.openTest(fromUrl, res);
    } else if (saved) {
      const res = await this.checkTestCode(saved);
      if (res.ok) this.setCheat(true, res);
      else if (res.reason !== 'error') localStorage.removeItem('sf-testcode');
    }
    if (q.has('test') && !fromUrl) this.hud.openTest();
  }

  // Generic unlock switch: Profile.has/isUnlocked return true for everything while it is on.
  setCheat(on, info = null) {
    this.testMode = on;
    this.profile.cheat = on;
    this.testInfo = on ? info : null;
    if (!on) localStorage.removeItem('sf-testcode');
    document.body.classList.toggle('cheat', on);
    let badge = document.getElementById('testBadge');
    if (on && !badge) {
      badge = document.createElement('div'); badge.id = 'testBadge';
      badge.textContent = 'Testmodus: alles freigeschaltet · Atombombe unbegrenzt · keine Tokens';
      document.getElementById('hud').appendChild(badge);
    }
    if (!on) badge?.remove();
    if (this.mode === 'solo' && this.state === 'menu') this.setupSolo();
    this.hud.refreshMenu?.();
    this.hud.refreshTest?.();
  }

  start() {
    if (this.mode === 'mp') { this.hostStartMatch(); return; }
    this.setupSolo();
    if (!this.profile.worldAvailable(this.profile.world)) this.profile.world = 'green';
    this.loadWorld(this.profile.world);
    this.beginPlay(true);
  }

  beginPlay(fresh) {
    if (fresh) this.resetMatch();
    this.state = 'play';
    this.audio.setMusicMode('match');
    this.hud.showScreen(null);
  }

  // Pause menu. Alone the world stops; in multiplayer the match keeps running for everyone else.
  pause() {
    if (this.state !== 'play') return;
    this.state = 'paused';
    this.audio.setMusicMode('menu');
    this.input.releaseAll();
    this.combat.hidePreview();
    document.getElementById('pauseHint').textContent = this.net
      ? 'Mehrspieler: Das Match läuft weiter, du stehst still.' : 'Das Spiel ist angehalten.';
    this.hud.showScreen('pause');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'play';
    this.audio.setMusicMode('match');
    this.input.drain(); this.input.takeLook();
    this.hud.showScreen(null);
    if (!this.input.touchMode) this.input.layer.requestPointerLock?.();
  }

  // leave the match without a result (no tokens) and go back to the main menu
  quit() {
    this.state = 'menu';
    this.audio.setMusicMode('menu');
    this.combat.hidePreview();
    this.nukes.reset();
    this.input.releaseAll();
    document.exitPointerLock?.();
    if (this.mode === 'mp') this.leaveRoom();
    else this.setupSolo();
    this.hud.showScreen('start');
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
        const night = this.nightRange(e);
        for (const o of this.fighters) {
          if (o.team !== team || !o.alive) continue;
          const dh = o.pos.y - e.pos.y;
          const range = (MATCH.viewRange * (1 - e.crouchAmt * 0.3) + Math.max(0, dh) * 2.5) * night;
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

  // weapon: id of the gun if a bullet hit, undefined for explosions and radiation
  damage(f, amount, from, head, time, weapon) {
    if (!f.alive || this.state !== 'play') return;
    if (from && from.team === f.team && from !== f) return;
    if (!this.isLocal(f)) {
      // someone else simulates this fighter: report the hit to its owner
      if (from && this.isLocal(from)) {
        this.net.send({ t: 'hit', target: f.id, id: from.id, dmg: amount, head, w: weapon });
        if (from.team !== f.team) this.nukes.addCharge(from, Math.min(amount, f.hp) * NUKE.chargeDamage);
        if (from.isPlayer) this.hud.hitMarker(head, f.hp - amount <= 0);
      }
      return;
    }
    if (from && from !== f && from.team !== f.team && this.isLocal(from)) this.nukes.addCharge(from, Math.min(amount, f.hp) * NUKE.chargeDamage);
    f.hp -= amount;
    f.lastDamageAt = time;
    if (f.isPlayer) {
      this.audio.hurt(amount);
      const ang = from && from !== f ? Math.atan2(from.pos.z - f.pos.z, from.pos.x - f.pos.x) : null;
      this.hud.hurt(amount, ang);
      this.shake = Math.max(this.shake, 0.15);
    }
    if (from && from.isPlayer && f !== from) this.hud.hitMarker(head, f.hp <= 0);
    // an attacked bot turns towards the shooter
    if (!f.isPlayer && from && from !== f) { f.revealHint = from; }
    if (f.hp <= 0) this.registerDeath(f, from, head, true, weapon);
  }

  // Kills count towards weapon mastery on Normal/Schwer and with other players in the room (not in test mode)
  masteryCounts() {
    if (this.testMode || this.profile.cheat) return false;
    return this.profile.difficulty !== 'easy' || (this.mode === 'mp' && this.net?.peers.length > 1);
  }
  addMastery(weapon, goals) {
    if (!this.profile.addMastery(weapon, goals)) return;
    this.newMastery = weapon;
    if (this.state === 'play') this.hud.toast(`${WEAPONS[weapon].name} gemeistert!`, 3500);
  }

  registerDeath(f, from, head, broadcast, weapon) {
    f.hp = 0; f.alive = false; f.deaths++; f.deathT = 0;
    f.respawnTimer = MATCH.respawn;
    if (from && from !== f) { from.kills++; if (this.isAuthority()) this.score[from.team] += MATCH.killPoints; }
    if (from && from !== f && from.team !== f.team && this.isLocal(from)) this.nukes.addCharge(from, NUKE.chargeKill);
    if (weapon && from?.isPlayer && from.team !== f.team && this.masteryCounts()) this.addMastery(weapon, head ? ['kills', 'heads'] : ['kills']);
    this.hud.killFeed(from, f, head);
    if (f.isPlayer) { this.input.releaseAll(); this.killer = from; }
    if (broadcast && this.net) this.net.send({ t: 'death', id: f.id, killer: from?.id, head, w: weapon });
  }

  onShot(f, bullets) {
    if (this.net && this.isLocal(f) && bullets?.length) {
      const r = (v) => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
      const m = { t: 'shot', id: f.id, p: r(bullets[0].pos), v: r(bullets[0].vel) };
      if (bullets.length > 1) m.vs = bullets.slice(1).map((b) => r(b.vel));
      this.net.send(m);
    }
    this.audio.shot(f.weapon.id, f.isPlayer ? null : { x: f.pos.x, y: f.pos.y + 1.4, z: f.pos.z }, f.isPlayer);
    if (f.isPlayer) {
      this.viewModel.shoot();
      const kick = (0.009 + Math.random() * 0.004) * f.weapon.kick;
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
    // a hidden flag stands among walls: being near is not enough, you need a clear line to the flag
    const hidden = z.spot >= 0;
    for (const f of this.fighters) {
      if (!f.alive || Math.hypot(f.pos.x - z.x, f.pos.z - z.z) >= z.radius) continue;
      if (hidden && !this.terrain.lineOfSight(z.x, z.y + 1, z.z, f.pos.x, f.pos.y + 1, f.pos.z)) continue;
      inside[f.team]++;
    }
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
    this.updateZoneVisual();
  }

  updateZoneVisual() {
    const z = this.zone, mine = this.player.team;
    if (z.owner !== this.lastZoneOwner) {
      if (this.state === 'play' && z.owner >= 0) this.audio.zone(z.owner === mine);
      this.lastZoneOwner = z.owner;
    }
    const col = z.owner === mine ? 0x4f8fff : z.owner >= 0 ? 0xff5f3f : 0xffffff;
    this.zoneMeshes.ring.material.color.setHex(this.zoneContested ? 0xffd040 : col);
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
    if (this.state === 'paused') { p.move({ x: 0, z: 0 }, dt, this.terrain, this.fighters); p.sprinting = false; p.ads = false; return; }
    if (!p.alive) { this.combat.hidePreview(); return; }

    // look, with gentle aim friction near spotted enemies on touch
    let sens = p.ads ? 0.55 * Math.min(1, p.weapon.adsFov / 22) : 1; // slower look in strong scopes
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
      if (e.type === 'jump') { const was = p.airborne; p.jump(); if (!was && p.airborne) this.audio.jump(); }
      if (e.type === 'crouch') p.crouch = !p.crouch;
      if (e.type === 'reload') p.startReload();
      if (e.type === 'grenade' && this.combat.throwGrenade(p, 0, 0, this.combat.lookThrowVelocity(p))) this.audio.throw();
      if (e.type === 'nuke') {
        if (!this.nukes.throw(p, this.combat.lookThrowVelocity(p, NUKE.throwSpeed))) {
          const why = this.nukes.blockedReason(p);
          if (why) this.hud.toast(why);
        }
      }
    }
    if (p.sprinting && p.crouch) p.crouch = false;

    if (inp.fireHeld || p.burstLeft > 0) {
      if (p.ammo === 0) { if (p.reloadTimer <= 0 && time - (this.dryT || 0) > 0.3) { this.dryT = time; this.audio.dryFire(); } p.startReload(); }
      const dir = this.viewDir(p);
      const aim = new THREE.Vector3(p.pos.x, p.eyeY, p.pos.z).addScaledVector(dir, 60);
      // compensate the drop compensation in Combat.fire: aim exactly where the crosshair points
      aim.y -= 0.5 * 9.81 * (60 / p.weapon.bulletSpeed) ** 2;
      this.combat.fire(p, aim, time);
    }

    if (inp.grenadeHeld && p.grenadeCooldown <= 0) this.combat.showPreview(p, 0, 0, this.combat.lookThrowVelocity(p));
    else if (inp.nukeHeld && this.nukes.canThrow(p)) this.combat.showPreview(p, 0, 0, this.combat.lookThrowVelocity(p, NUKE.throwSpeed), NUKE.radius);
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
    const targetFov = (p.ads ? p.weapon.adsFov : MATCH.fov) * (p.sprinting ? 1.06 : 1);
    cam.fov += (targetFov - cam.fov) * Math.min(1, dt * 12);
    cam.updateProjectionMatrix();

    // keep the shadow map centred where we look
    const ahead = new THREE.Vector3(p.pos.x + Math.cos(p.facing) * 20, p.pos.y, p.pos.z + Math.sin(p.facing) * 20);
    this.sun.position.copy(ahead).addScaledVector(this.sunDir, 100);
    this.sun.target.position.copy(ahead);

    // flashlight: from the shoulder, where the player looks
    if (this.flashlight) {
      const fl = this.flashlight, d = this.viewDir(p);
      fl.visible = p.alive;
      fl.position.set(p.pos.x - Math.sin(p.facing) * 0.25, p.eyeY - 0.25, p.pos.z + Math.cos(p.facing) * 0.25);
      fl.target.position.copy(fl.position).addScaledVector(d, 10);
    }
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

  // average frames per second since the last call (null while the page is hidden)
  measure() {
    const now = performance.now(), ms = now - (this.measuredAt ?? now), n = this.framesDrawn || 0;
    this.measuredAt = now; this.framesDrawn = 0;
    return { fps: ms > 1000 && !document.hidden ? Math.round(n / ms * 1000) : null };
  }

  frame() {
    this.framesDrawn = (this.framesDrawn || 0) + 1;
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
    if ((this.state === 'play' || this.state === 'paused') && this.player.alive) {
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
    if (this.particles) { const u = this.particles.userData.uniforms; u.uTime.value = time; u.uCam.value.copy(this.camera.position); }
    if (this.skyMesh?.userData.uniforms) this.skyMesh.userData.uniforms.uTime.value = time;
    if (this.terrain.fx) this.terrain.fx.userData.uniforms.uTime.value = time;
    for (const l of this.fireLights) l.intensity = l.userData.base * (0.8 + 0.12 * Math.sin(time * 13 + l.userData.seed) + 0.08 * Math.sin(time * 29.7 + l.userData.seed * 3));

    if (this.state === 'paused' && !this.net) {
      // alone: everything stands still behind the pause menu
    } else if (this.state === 'play' || this.state === 'paused') {
      this.timeLeft -= dt;
      if (this.net) {
        this.netT -= dt; if (this.netT <= 0) { this.netT = 0.05; this.sendStates(); }
        if (this.net.isHost) { this.gsT -= dt; if (this.gsT <= 0) { this.gsT = 0.25; this.sendGameState(); } }
      }
      this.visTimer -= dt;
      if (this.visTimer <= 0) { this.visTimer = 0.1; this.updateVisibility(time); this.updateFlagSearch(0.1); }
      this.updatePlayer(dt, time);
      for (const b of this.bots) b.update(dt, time);
      for (const f of this.fighters) {
        if (!this.isLocal(f)) { this.updateRemote(f, dt); continue; }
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
      if (this.isAuthority()) this.updateZone(dt, time); else this.updateZoneVisual();
      if (this.zone.owner >= 0 && !this.zoneContested) {
        for (const f of this.fighters) if (f.alive && f.team === this.zone.owner && this.isLocal(f)) this.nukes.addCharge(f, NUKE.chargeZone * dt);
      }
      this.combat.update(dt, time, this.fighters);
      this.nukes.update(dt, time);
      this.boxes.update(dt, this.fighters);
      this.updateSounds(dt);
      if (this.isAuthority() && (this.score[0] >= MATCH.winScore || this.score[1] >= MATCH.winScore || this.timeLeft <= 0)) {
        const won = this.score[0] > this.score[1] ? 0 : this.score[1] > this.score[0] ? 1 : -1;
        this.net?.send({ t: 'end', won });
        this.endMatch(won);
      }
      this.updateCamera(dt);
      this.viewModel.update(dt, this.player, this.camera.aspect, 58);
    } else {
      this.combat.update(dt, time, this.fighters);
      this.nukes.update(dt, time);
      this.boxes.update(dt, []);
      this.updateMenuCamera(dt);
    }
    const cd = this.camera.getWorldDirection(this._camDir ||= new THREE.Vector3());
    this.audio.setListener(this.camera.position, Math.atan2(cd.z, cd.x));
    this.audio.update(dt);

    for (const f of this.fighters) {
      f.syncMesh();
      if (f.isPlayer) f.mesh.visible = false;
      else if (f.awaitingState) f.mesh.visible = false;
      else if (!f.alive) f.mesh.visible = f.deathT < 3;
      else f.mesh.visible = true;
    }
    this.hud.update(dt, time);
  }

  // footsteps, landing and reload sounds derived from the fighters' movement
  updateSounds() {
    const t = this.terrain, surface = this.world.step;
    for (const f of this.fighters) {
      if (!f.alive) { f.stepPrev = null; continue; }
      const prev = f.stepPrev || (f.stepPrev = f.pos.clone());
      const d = Math.hypot(f.pos.x - prev.x, f.pos.z - prev.z);
      prev.copy(f.pos);
      if (d > 3) continue; // teleport / respawn
      if (!f.airborne) f.stepAcc = (f.stepAcc || 0) + d;
      const stride = f.sprinting ? 2.3 : f.crouch ? 1.3 : 1.8;
      if (f.stepAcc > stride) {
        f.stepAcc = 0;
        const s = t.isWater(f.pos.x, f.pos.z) ? 'water' : this.world.water === 'ice' && f.pos.y < -2 ? 'ice' : surface;
        this.audio.step(s, f.pos, { sprint: f.sprinting, crouch: f.crouch, own: f.isPlayer });
      }
      if (f.isPlayer) {
        if (f.landedAt === this.time && f.landSpeed > 3) this.audio.land(f.landSpeed, surface);
        if (f.reloadTimer > 0 && !(f.wasReloading)) this.audio.reload(f.weapon.reloadTime);
        f.wasReloading = f.reloadTimer > 0;
      }
    }
  }

  endMatch(won) {
    this.state = 'over';
    this.audio.setMusicMode('menu');
    this.combat.hidePreview();
    this.input.releaseAll();
    document.exitPointerLock?.();
    const team = this.player.team;
    const result = won === -1 ? 'draw' : won === team ? 'win' : 'loss';
    const mul = this.mode === 'mp' ? 1.2 : (DIFFICULTY[this.profile.difficulty] || DIFFICULTY.normal).tokenMul;
    const tokens = this.testMode && !this.net ? 0 : this.profile.reward(result, this.player.kills, mul);
    // wins against bots on Normal/Schwer and in multiplayer count towards locked worlds (not in test mode)
    const counts = result === 'win' && !this.testMode && !this.profile.cheat && (this.mode === 'mp' || this.profile.difficulty !== 'easy');
    const unlocked = this.profile.progress(counts);
    // the mastery win: on Schwer, or in multiplayer against at least one human
    const humans = this.fighters.some((f) => f.team !== team && !f.isBot);
    if (counts && (this.mode === 'mp' ? humans : this.profile.difficulty === 'hard')) this.addMastery(this.player.weapon.id, ['hard']);
    this.audio.matchEnd(result);
    this.hud.gameOver(result, tokens, unlocked, counts);
  }
}

await moveOnOpen(); // the old address goes on to the new one here
window.game = new Game();
startPresence();
document.body.classList.add('ready');
