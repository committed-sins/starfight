// HTML overlay: scores, health, ammo, kill feed, minimap and menu screens.
import { HALF } from './terrain.js';
import { WEAPON } from './fighter.js';
import { GRENADE } from './combat.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game) {
    this.g = game;
    this.el = {
      scoreBlue: $('scoreBlue'), scoreRed: $('scoreRed'), timer: $('timer'), zone: $('zoneStatus'),
      hpFill: $('hpFill'), hpText: $('hpText'), ammo: $('ammo'), feed: $('killfeed'),
      hit: $('hitmarker'), vignette: $('vignette'), elev: $('elevation'), respawn: $('respawn'),
      gCd: $('grenadeCd'), reload: $('btnReload'),
    };
    this.minimap = $('minimap');
    this.mctx = this.minimap.getContext('2d');
    this.mapImage = this.renderHeightImage();
    this.hitT = 0; this.hurtT = 0;

    $('btnStart').addEventListener('click', () => this.launch());
    $('btnAgain').addEventListener('click', () => this.launch());
  }

  launch() {
    const el = document.documentElement;
    if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
    }
    this.g.start();
  }

  renderHeightImage() {
    const t = this.g.terrain, size = 128;
    const c = document.createElement('canvas'); c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
      const x = (j / size) * HALF * 2 - HALF, z = (i / size) * HALF * 2 - HALF;
      const h = t.heightAt(x, z);
      const k = (i * size + j) * 4;
      if (t.isWater(x, z)) { img.data.set([40, 90, 120, 255], k); continue; }
      const v = Math.max(0, Math.min(1, (h + 4) / 16));
      const contour = Math.abs((h % 2 + 2) % 2 - 1) < 0.12 ? 0.82 : 1;
      img.data.set([(50 + v * 150) * contour, (70 + v * 130) * contour, (40 + v * 90) * contour, 255], k);
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  reset() { this.el.feed.innerHTML = ''; }

  showScreen(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === id);
    document.body.classList.toggle('playing', id === null);
  }

  hitMarker(head) {
    this.hitT = 0.18;
    this.el.hit.classList.toggle('head', !!head);
  }

  hurt(amount) { this.hurtT = Math.min(1, this.hurtT + amount / 40); }

  killFeed(killer, victim, head) {
    const row = document.createElement('div');
    const kc = killer ? (killer.team === 0 ? 'blue' : 'red') : '';
    const vc = victim.team === 0 ? 'blue' : 'red';
    const how = !killer || killer === victim ? '💥' : head ? '◎' : '›';
    row.innerHTML = killer && killer !== victim
      ? `<span class="${kc}">${killer.name}</span> ${how} <span class="${vc}">${victim.name}</span>`
      : `<span class="${vc}">${victim.name}</span> ${how}`;
    this.el.feed.prepend(row);
    setTimeout(() => row.remove(), 4500);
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
    e.ammo.textContent = p.reloadTimer > 0 ? 'Nachladen…' : `${p.ammo} / ${WEAPON.magazine}`;
    e.reload.classList.toggle('busy', p.reloadTimer > 0);
    const gc = p.grenadeCooldown / GRENADE.cooldown;
    e.gCd.style.height = `${gc * 100}%`;

    const dh = this.highGround();
    e.elev.classList.toggle('show', dh > 2);
    e.elev.textContent = `▲ Höhenvorteil +${dh.toFixed(0)} m`;

    e.respawn.classList.toggle('show', !p.alive && g.state === 'play');
    if (!p.alive) e.respawn.textContent = `Wiedereinstieg in ${Math.ceil(p.respawnTimer)}…`;

    this.hitT -= dt; e.hit.classList.toggle('show', this.hitT > 0);
    this.hurtT = Math.max(0, this.hurtT - dt * 0.8);
    e.vignette.style.opacity = Math.max(this.hurtT, p.alive ? Math.max(0, (40 - p.hp) / 60) : 0.6);

    this.drawMinimap();
  }

  // elevation advantage over the nearest visible enemy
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

  drawMinimap() {
    const c = this.mctx, s = this.minimap.width, g = this.g;
    c.drawImage(this.mapImage, 0, 0, s, s);
    const toM = (x, z) => [((x + HALF) / (HALF * 2)) * s, ((z + HALF) / (HALF * 2)) * s];
    const [zx, zy] = toM(g.zone.x, g.zone.z);
    c.strokeStyle = g.zone.owner === 0 ? '#4f8fff' : g.zone.owner === 1 ? '#ff5f3f' : '#fff';
    c.lineWidth = 2;
    c.beginPath(); c.arc(zx, zy, (g.zone.radius / (HALF * 2)) * s, 0, Math.PI * 2); c.stroke();
    for (const f of g.fighters) {
      if (!f.alive) continue;
      if (f.team !== g.player.team && !g.canSee(g.player.team, f)) continue;
      const [x, y] = toM(f.pos.x, f.pos.z);
      c.fillStyle = f.isPlayer ? '#fff' : f.team === 0 ? '#4f8fff' : '#ff5f3f';
      c.beginPath(); c.arc(x, y, f.isPlayer ? 4 : 3, 0, Math.PI * 2); c.fill();
      if (f.isPlayer) {
        c.strokeStyle = '#fff'; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(f.facing) * 9, y + Math.sin(f.facing) * 9); c.stroke();
      }
    }
  }
}
