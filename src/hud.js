// HTML overlay: crosshair, scores, health, ammo, kill feed, minimap, damage indicators, menus.
import { HALF } from './terrain.js';
import { WEAPON } from './fighter.js';
import { GRENADE } from './combat.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game) {
    this.g = game;
    this.el = {
      scoreBlue: $('scoreBlue'), scoreRed: $('scoreRed'), timer: $('timer'), zone: $('zoneStatus'),
      hpFill: $('hpFill'), hpText: $('hpText'), ammo: $('ammo'), ammoMax: $('ammoMax'), feed: $('killfeed'),
      hit: $('hitmarker'), vignette: $('vignette'), elev: $('elevation'), respawn: $('respawn'),
      gCd: $('grenadeCd'), reload: $('btnReload'), cross: $('crosshair'), dmg: $('dmgDirs'),
      ads: $('btnAds'), crouch: $('btnCrouch'), stance: $('stance'), lockHint: $('lockHint'),
    };
    this.minimap = $('minimap');
    this.mctx = this.minimap.getContext('2d');
    this.mapImage = this.renderHeightImage();
    this.hitT = 0; this.hurtT = 0;
    this.el.ammoMax.textContent = WEAPON.magazine;

    $('btnStart').addEventListener('click', () => this.launch());
    $('btnAgain').addEventListener('click', () => this.launch());
    const sens = $('sens');
    sens.value = this.g.input.sensitivity;
    sens.addEventListener('input', () => { this.g.input.sensitivity = Number(sens.value); localStorage.setItem('sf-sens', sens.value); });
  }

  launch() {
    const el = document.documentElement;
    if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
    } else if (!matchMedia('(pointer: coarse)').matches) {
      this.g.input.layer.requestPointerLock?.();
    }
    this.g.start();
  }

  renderHeightImage() {
    const t = this.g.terrain, size = 160;
    const c = document.createElement('canvas'); c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
      const x = (j / size) * HALF * 2 - HALF, z = (i / size) * HALF * 2 - HALF;
      const h = t.heightAt(x, z);
      const k = (i * size + j) * 4;
      if (t.isWater(x, z)) { img.data.set([38, 84, 110, 255], k); continue; }
      const v = Math.max(0, Math.min(1, (h + 4) / 16));
      const contour = Math.abs((h % 2 + 2) % 2 - 1) < 0.1 ? 0.78 : 1;
      img.data.set([(52 + v * 140) * contour, (66 + v * 120) * contour, (44 + v * 80) * contour, 255], k);
    }
    ctx.putImageData(img, 0, 0);
    ctx.fillStyle = 'rgba(30,30,30,.65)';
    for (const c2 of t.colliders) {
      const x = (c2.x + HALF) / (HALF * 2) * size, y = (c2.z + HALF) / (HALF * 2) * size;
      ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
    }
    return c;
  }

  reset() { this.el.feed.innerHTML = ''; this.el.dmg.innerHTML = ''; }

  showScreen(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === id);
    document.body.classList.toggle('playing', id === null);
  }

  hitMarker(head, kill) {
    this.hitT = kill ? 0.35 : 0.15;
    this.el.hit.className = 'show' + (head ? ' head' : '') + (kill ? ' kill' : '');
  }

  hurt(amount, angle) {
    this.hurtT = Math.min(1, this.hurtT + amount / 40);
    if (angle === null || angle === undefined) return;
    const d = document.createElement('div');
    d.className = 'dmg';
    d.dataset.angle = angle;
    this.el.dmg.appendChild(d);
    setTimeout(() => d.remove(), 1300);
  }

  killFeed(killer, victim, head) {
    const row = document.createElement('div');
    const kc = killer ? (killer.team === 0 ? 'blue' : 'red') : '';
    const vc = victim.team === 0 ? 'blue' : 'red';
    const how = !killer || killer === victim ? '✸' : head ? '⊕' : '▸';
    row.innerHTML = killer && killer !== victim
      ? `<span class="${kc}">${killer.name}</span> ${how} <span class="${vc}">${victim.name}</span>`
      : `<span class="${vc}">${victim.name}</span> ${how}`;
    this.el.feed.prepend(row);
    setTimeout(() => row.remove(), 5000);
    while (this.el.feed.children.length > 4) this.el.feed.lastChild.remove();
  }

  gameOver(won) {
    const g = this.g;
    $('resultTitle').textContent = won === 0 ? 'Sieg!' : won === 1 ? 'Niederlage' : 'Unentschieden';
    $('resultScore').textContent = `${g.score[0]} : ${g.score[1]}`;
    const p = g.player;
    $('resultStats').textContent = `Abschüsse ${p.kills} · Tode ${p.deaths}`;
    this.showScreen('gameover');
  }

  update(dt, time) {
    const g = this.g, p = g.player, e = this.el;
    if (g.state !== 'play') return;
    e.scoreBlue.textContent = g.score[0];
    e.scoreRed.textContent = g.score[1];
    const t = Math.max(0, Math.ceil(g.timeLeft));
    e.timer.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;

    const z = g.zone;
    let zs = 'Gipfel: neutral', zc = '';
    if (g.zoneContested) { zs = 'Gipfel umkämpft'; zc = 'contested'; }
    else if (g.zoneCapturing >= 0 && g.zoneCapturing !== z.owner) { zs = `Einnahme ${Math.round(z.progress * 100)}%`; zc = g.zoneCapturing === 0 ? 'blue' : 'red'; }
    else if (z.owner >= 0) { zs = z.owner === 0 ? 'Gipfel gehalten' : 'Gegner hält Gipfel'; zc = z.owner === 0 ? 'blue' : 'red'; }
    e.zone.textContent = zs; e.zone.className = zc;

    e.hpFill.style.width = `${p.hp}%`;
    e.hpFill.classList.toggle('low', p.hp < 35);
    e.hpText.textContent = Math.ceil(p.hp);
    e.ammo.textContent = p.reloadTimer > 0 ? '…' : p.ammo;
    e.ammo.classList.toggle('low', p.ammo <= 5);
    e.reload.classList.toggle('busy', p.reloadTimer > 0);
    e.gCd.style.height = `${(p.grenadeCooldown / GRENADE.cooldown) * 100}%`;
    e.ads.classList.toggle('active', !!p.ads);
    e.crouch.classList.toggle('active', p.crouch);
    e.stance.textContent = p.crouch ? 'geduckt' : p.sprinting ? 'sprintet' : '';

    // crosshair gap reflects the real spread
    const spreadPx = (p.currentSpread() / (g.camera.fov * Math.PI / 180)) * innerHeight;
    e.cross.style.setProperty('--gap', `${Math.max(4, spreadPx)}px`);
    e.cross.classList.toggle('hide', !!p.ads || !p.alive || p.sprinting);
    e.lockHint.classList.toggle('show', !g.input.touchMode && !document.pointerLockElement && p.alive);

    const dh = this.highGround();
    e.elev.classList.toggle('show', dh > 2);
    e.elev.textContent = `▲ Höhenvorteil +${dh.toFixed(0)} m`;

    e.respawn.classList.toggle('show', !p.alive);
    if (!p.alive) e.respawn.textContent = `${g.killer && g.killer !== p ? g.killer.name + ' hat dich erwischt. ' : ''}Wiedereinstieg in ${Math.ceil(p.respawnTimer)}…`;

    this.hitT -= dt; if (this.hitT <= 0) e.hit.className = '';
    this.hurtT = Math.max(0, this.hurtT - dt * 0.8);
    e.vignette.style.opacity = Math.max(this.hurtT, p.alive ? Math.max(0, (45 - p.hp) / 60) : 0.5);

    for (const d of e.dmg.children) {
      const rel = Number(d.dataset.angle) - p.facing; // 0 = straight ahead
      d.style.transform = `rotate(${rel * 180 / Math.PI - 90}deg)`;
    }
    this.mapT = (this.mapT || 0) - dt;
    if (this.mapT <= 0) { this.mapT = 1 / 15; this.drawMinimap(); }
  }

  highGround() {
    const g = this.g, p = g.player;
    let best = 0, bd = Infinity;
    for (const f of g.fighters) {
      if (f.team === p.team || !f.alive || !g.canSee(p.team, f)) continue;
      const d = f.pos.distanceTo(p.pos);
      if (d < bd) { bd = d; best = p.pos.y - f.pos.y; }
    }
    return best;
  }

  // Minimap rotates with the player (forward = up), 60 m radius.
  drawMinimap() {
    const c = this.mctx, s = this.minimap.width, g = this.g, p = g.player;
    const range = 60, scale = (s / 2) / range;
    c.save();
    c.clearRect(0, 0, s, s);
    c.beginPath(); c.arc(s / 2, s / 2, s / 2 - 1, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#20262c'; c.fillRect(0, 0, s, s);
    c.translate(s / 2, s / 2);
    c.rotate(-p.facing - Math.PI / 2);
    const img = this.mapImage, k = (HALF * 2) / img.width;
    c.drawImage(img, (-HALF - p.pos.x) * scale, (-HALF - p.pos.z) * scale, img.width * k * scale, img.height * k * scale);
    const toM = (x, z) => [(x - p.pos.x) * scale, (z - p.pos.z) * scale];
    const [zx, zy] = toM(g.zone.x, g.zone.z);
    c.strokeStyle = g.zone.owner === 0 ? '#4f8fff' : g.zone.owner === 1 ? '#ff5f3f' : '#fff';
    c.lineWidth = 2;
    c.beginPath(); c.arc(zx, zy, g.zone.radius * scale, 0, Math.PI * 2); c.stroke();
    for (const f of g.fighters) {
      if (!f.alive || f.isPlayer) continue;
      if (f.team !== p.team && !g.canSee(p.team, f)) continue;
      const [x, y] = toM(f.pos.x, f.pos.z);
      c.fillStyle = f.team === 0 ? '#5f9cff' : '#ff5f3f';
      c.beginPath(); c.arc(x, y, 3.2, 0, Math.PI * 2); c.fill();
    }
    c.restore();
    // player arrow + view cone
    c.fillStyle = 'rgba(255,255,255,.12)';
    c.beginPath(); c.moveTo(s / 2, s / 2); c.arc(s / 2, s / 2, s / 2, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); c.fill();
    c.fillStyle = '#fff';
    c.beginPath(); c.moveTo(s / 2, s / 2 - 6); c.lineTo(s / 2 + 4.5, s / 2 + 5); c.lineTo(s / 2 - 4.5, s / 2 + 5); c.fill();
  }
}
