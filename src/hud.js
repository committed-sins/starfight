// HTML overlay: crosshair, scores, health, ammo, kill feed, minimap, damage indicators, menus.
import { HALF } from './terrain.js';
import { GRENADE } from './combat.js';
import { WEAPONS, GEAR, SPECIAL, CAMOS, EMBLEMS, CROSSHAIRS, MASTERY, MASTER_CAMOS, emblemGlyph } from './loadout.js';
import { NUKE } from './nuke.js';
import { WORLDS } from './worlds.js';
import { MOVE, onOldAddress, onNewAddress, newAddressReady, moveToNewAddress } from './transfer.js';

const $ = (id) => document.getElementById(id);
const testError = (res) => ({
  wrong: 'Dieser Code stimmt nicht (oder gilt nicht mehr).',
  wait: 'Zu viele Versuche. Bitte in 10 Minuten nochmal.',
  off: 'Auf diesem Server sind keine Testcodes eingerichtet.',
}[res.reason] || 'Der Server ist gerade nicht erreichbar.');

export class Hud {
  constructor(game) {
    this.g = game;
    this.el = {
      scoreBlue: $('scoreBlue'), scoreRed: $('scoreRed'), timer: $('timer'), zone: $('zoneStatus'),
      hpFill: $('hpFill'), hpText: $('hpText'), ammo: $('ammo'), ammoMax: $('ammoMax'), feed: $('killfeed'),
      hit: $('hitmarker'), vignette: $('vignette'), elev: $('elevation'), respawn: $('respawn'),
      gCd: $('grenadeCd'), reload: $('btnReload'), cross: $('crosshair'), dmg: $('dmgDirs'),
      ads: $('btnAds'), scope: $('scope'), crouch: $('btnCrouch'), stance: $('stance'), lockHint: $('lockHint'),
      nuke: $('btnNuke'), nukeCharge: $('nukeCharge'), nukePct: $('nukePct'),
      radV: $('radVignette'), flash: $('nukeFlash'), radWarn: $('radWarn'),
    };
    this.minimap = $('minimap');
    this.mctx = this.minimap.getContext('2d');
    this.mapImage = this.renderHeightImage();
    this.hitT = 0; this.hurtT = 0;

    $('btnStart').addEventListener('click', () => { if (this.g.mode === 'mp') this.g.leaveRoom(); this.launch(); });
    $('btnAgain').addEventListener('click', () => {
      if (this.g.mode === 'mp') { this.showScreen('mp'); this.lobby(); } else this.launch();
    });
    $('btnMenu').addEventListener('click', () => { if (this.g.mode === 'mp') this.g.leaveRoom(); this.showScreen('start'); });
    $('btnShop').addEventListener('click', () => { this.renderShop(); this.showScreen('shop'); });
    $('btnHelp').addEventListener('click', () => this.showScreen('help'));
    for (const b of document.querySelectorAll('.back')) b.addEventListener('click', () => this.showScreen('start'));
    for (const b of document.querySelectorAll('#diffSel button')) b.addEventListener('click', () => {
      this.g.profile.difficulty = b.dataset.d; this.g.profile.save(); this.refreshMenu();
    });
    // world choice: in the main menu, and for the host in the lobby
    for (const b of document.querySelectorAll('.worldSel button')) b.addEventListener('click', () => {
      if (this.g.net && !this.g.net.isHost) return;
      const W = WORLDS[b.dataset.w], p = this.g.profile;
      if (!p.worldAvailable(W.id)) { this.toast(`${W.name} ist noch gesperrt. ${W.unlock.text} – Stand: ${Math.min(p.wins, W.unlock.wins)}/${W.unlock.wins}`, 3500); return; }
      this.g.profile.world = b.dataset.w; this.g.profile.save();
      this.g.loadWorld(b.dataset.w);
      if (this.g.net?.isHost) this.g.hostBuildRoster();
      this.refreshMenu(); this.lobby();
    });
    // audio may only start after a user gesture
    const unlock = () => this.g.audio.unlock();
    addEventListener('pointerdown', unlock, true);
    addEventListener('keydown', unlock, true);
    const vol = $('vol');
    vol.value = this.g.audio.volume;
    vol.addEventListener('input', () => this.g.audio.setVolume(Number(vol.value)));
    // music volume: in the main menu and the pause menu, slider all the way left = off
    const musicSliders = document.querySelectorAll('.musicVol');
    const showMusic = (v) => {
      for (const m of musicSliders) m.value = v;
      for (const t of document.querySelectorAll('.musicOff')) t.style.visibility = v > 0 ? 'hidden' : 'visible';
    };
    showMusic(this.g.audio.musicVolume);
    for (const m of musicSliders) m.addEventListener('input', () => { const v = Number(m.value); this.g.audio.setMusicVolume(v); showMusic(v); });
    // multiplayer
    $('btnMp').addEventListener('click', () => {
      $('mpName').value = this.g.profile.name || '';
      if (!$('mpRoom').value) $('mpRoom').value = Math.random().toString(36).slice(2, 6).toUpperCase();
      $('mpError').textContent = '';
      this.showScreen('mp'); this.lobby();
    });
    $('btnJoin').addEventListener('click', () => {
      const name = $('mpName').value.trim() || 'Spieler';
      const room = $('mpRoom').value.trim().toUpperCase() || 'LOBBY';
      $('mpError').textContent = '';
      this.g.joinRoom(room, name);
      this.lobby();
    });
    $('btnMpStart').addEventListener('click', () => this.launch());
    // pause menu: button on touch, Esc (releases the mouse) on desktop
    $('btnPause').addEventListener('click', () => this.g.pause());
    $('btnResume').addEventListener('click', () => this.g.resume());
    $('btnQuit').addEventListener('click', () => this.g.quit());
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.g.state === 'play' && !this.g.input.touchMode) this.g.pause();
    });
    fetch('version').then((r) => (r.ok ? r.text() : '')).then((v) => { if (v) this.showVersion(v.trim()); }).catch(() => {});
    // test code: tap the version badge in the start menu (or open the game with ?test)
    $('version').addEventListener('click', () => this.openTest());
    $('btnTestOk').addEventListener('click', () => this.submitTest());
    $('testInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.submitTest(); });
    $('btnTestOff').addEventListener('click', () => { this.g.setCheat(false); this.toast('Testmodus beendet'); });
    $('btnMpLeave').addEventListener('click', () => { this.g.leaveRoom(); this.showScreen('start'); });
    // change of address: the old one normally passes players on before the game starts (moveOnOpen) and offers
    // it here if that was not possible; the new one reports what arrived
    $('btnMove').addEventListener('click', () => {
      if (onNewAddress()) location.assign(MOVE.from + location.pathname + location.search);
      else if (!moveToNewAddress(this.g.profile)) this.toast('Dein Browser kann den Spielstand gerade nicht übertragen.', 3500);
    });
    if (onOldAddress()) newAddressReady().then((ok) => { this.canMove = ok; this.refreshMove(); });
    this.g.profile.watch(() => this.refreshMenu());
    this.refreshMenu();
    const sens = $('sens');
    sens.value = this.g.input.sensitivity;
    sens.addEventListener('input', () => { this.g.input.sensitivity = Number(sens.value); localStorage.setItem('sf-sens', sens.value); });
  }

  launch() {
    this.g.audio.unlock();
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
      const W = this.g.world;
      if (h < -2.3 && t.water !== 'none') { img.data.set([...W.mapWater, 255], k); continue; }
      const v = Math.max(0, Math.min(1, (h + 4) / 16));
      const contour = Math.abs((h % 2 + 2) % 2 - 1) < 0.1 ? 0.78 : 1;
      const [a, b] = W.map;
      img.data.set([0, 1, 2].map((c) => Math.min(255, (a[c] + v * b[c]) * contour)).concat(255), k);
    }
    ctx.putImageData(img, 0, 0);
    ctx.fillStyle = t.city ? 'rgba(20,20,20,.8)' : 'rgba(30,30,30,.65)';
    for (const c2 of t.colliders) {
      if (c2.box) continue; // boxes can be destroyed, so they are not baked into the map
      const x = (c2.x + HALF) / (HALF * 2) * size, y = (c2.z + HALF) / (HALF * 2) * size;
      ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
    }
    return c;
  }

  refreshMenu() {
    const p = this.g.profile;
    this.refreshMove();
    this.el.cross.style.setProperty('--cross', p.crosshair()?.color ?? '#ffffffe6');
    for (const el of document.querySelectorAll('.tokens')) el.textContent = p.tokens;
    for (const b of document.querySelectorAll('#diffSel button')) b.classList.toggle('on', b.dataset.d === p.difficulty);
    const w = this.g.net && !this.g.net.isHost ? this.g.lobbyWorld : p.world;
    for (const b of document.querySelectorAll('.worldSel button')) {
      b.classList.toggle('on', b.dataset.w === w);
      // locked worlds show a lock and the progress towards unlocking them
      const W = WORLDS[b.dataset.w], locked = !p.worldAvailable(W.id);
      b.classList.toggle('lockedWorld', locked);
      b.textContent = locked ? `🔒 ${W.name} ${Math.min(p.wins, W.unlock.wins)}/${W.unlock.wins}` : W.name;
      b.title = locked ? W.unlock.text : '';
    }
  }

  refreshMove() {
    const p = this.g.profile, a = this.g.arrived, host = (url) => url.replace('https://', '');
    let text = '', button = '';
    if (onOldAddress() && this.canMove) {
      text = p.out && !p.tokens ? `Dein Spielstand ist auf ${host(MOVE.to)} umgezogen.`
        : `Highground zieht um auf ${host(MOVE.to)}. Dein Spielstand kommt mit.`;
      button = p.out && !p.tokens ? 'Dort weiterspielen' : 'Jetzt umziehen';
    } else if (onOldAddress() && p.out && this.canMove === false) {
      text = `${host(MOVE.to)} ist gerade nicht erreichbar. Dein Spielstand ist sicher, neue Tokens kommen später dazu.`;
    } else if (onNewAddress()) {
      const parts = a && !a.error ? [a.tokens && `+${a.tokens} Tokens`, a.items && `+${a.items} ${a.items === 1 ? 'Gegenstand' : 'Gegenstände'}`,
        a.worlds && `+${a.worlds} ${a.worlds === 1 ? 'Welt' : 'Welten'}`].filter(Boolean) : [];
      if (a?.error) { text = 'Der Spielstand kam nicht an. Er ist nicht verloren, versuch es einfach nochmal.'; button = 'Nochmal holen'; }
      else if (a) text = parts.length ? `Dein Spielstand ist da: ${parts.join(', ')}` : `Highground ist umgezogen. Die neue Adresse ist ${host(MOVE.to)}.`;
      else if (!Object.keys(p.received).length) { text = `Bisher auf ${host(MOVE.from)} gespielt?`; button = 'Spielstand holen'; }
    }
    $('move').hidden = !text;
    $('moveText').textContent = text;
    $('btnMove').hidden = !button;
    $('btnMove').textContent = button;
  }

  openTest(code = '', res = null) {
    if (this.g.state === 'play') return;
    $('testInput').value = code;
    $('testError').textContent = res ? testError(res) : '';
    this.refreshTest();
    this.showScreen('test');
  }

  async submitTest() {
    const btn = $('btnTestOk'), code = $('testInput').value.trim();
    if (!code || btn.disabled) return;
    btn.disabled = true; $('testError').textContent = '';
    const res = await this.g.enterTestCode(code);
    btn.disabled = false;
    if (res.ok) { $('testInput').value = ''; this.toast('Testmodus an: alles freigeschaltet'); }
    else $('testError').textContent = testError(res);
  }

  refreshTest() {
    const on = this.g.testMode, info = this.g.testInfo;
    $('testForm').hidden = on;
    $('btnTestOff').hidden = !on;
    const until = info?.until ? new Date(info.until + 'T12:00:00Z').toLocaleDateString('de-AT', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'numeric' }) : '';
    $('testState').textContent = on ? `Testmodus ist an${until ? ` (gültig bis ${until})` : ''}.` : '';
    if (on) $('testError').textContent = '';
  }

  onWorldChange() { this.mapImage = this.renderHeightImage(); }

  // "v1.2.3" (release tag) or "1.2.3" (package.json) in the start and pause menu
  showVersion(v) {
    for (const id of ['version', 'pauseVersion']) { $(id).textContent = `Version ${v.replace(/^v(?=\d)/, '')}`; $(id).hidden = false; }
  }
  toast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => el.classList.remove('show'), ms);
  }

  renderShop() {
    const p = this.g.profile, list = $('shopList');
    const section = (title, items, kind) => {
      const cards = Object.values(items).map((it) => {
        const owned = p.has(it.id), eq = p.isEquipped(it.id);
        const look = kind === 'camo' ? swatch(it) : kind === 'emblem' ? `<div class="emblem">${it.glyph}</div>`
          : kind === 'cross' ? `<div class="crossPreview" style="color:${it.color}">+</div>` : '';
        const stats = kind === 'weapon' ? `<div class="stats">${weaponStats(it)}</div>${owned ? masteryInfo(p, it.id) : ''}` : '';
        let btn;
        if (!owned) btn = `<button data-buy="${it.id}" ${p.tokens < it.price ? 'disabled' : ''}>Kaufen · ${it.price}</button>`;
        else if (['gear', 'emblem', 'cross'].includes(kind)) btn = `<button data-eq="${it.id}" class="${eq ? 'on' : ''}">${eq ? 'Aktiv' : 'Aktivieren'}</button>`;
        else btn = `<button data-eq="${it.id}" class="${eq ? 'on' : ''}" ${eq ? 'disabled' : ''}>${eq ? 'Ausgerüstet' : 'Ausrüsten'}</button>`;
        return `<div class="card ${eq ? 'equipped' : ''}"><b>${it.name}</b>${look}<p>${it.desc || ''}</p>${stats}${btn}</div>`;
      }).join('');
      return `<h3>${title}</h3><div class="cards">${cards}</div>`;
    };
    list.innerHTML = section('Waffen', WEAPONS, 'weapon') + section('Spezialwaffen', SPECIAL, 'gear') + section('Ausrüstung', GEAR, 'gear') + section('Tarnmuster', CAMOS, 'camo')
      + section('Embleme', EMBLEMS, 'emblem') + section('Visierfarben', CROSSHAIRS, 'cross');
    list.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      if (p.buy(b.dataset.buy)) { if (!GEAR[b.dataset.buy] && !SPECIAL[b.dataset.buy]) p.equip(b.dataset.buy); }
      this.afterLoadoutChange();
    }));
    list.querySelectorAll('[data-eq]').forEach((b) => b.addEventListener('click', () => { p.equip(b.dataset.eq); this.afterLoadoutChange(); }));
    list.querySelectorAll('[data-master]').forEach((b) => b.addEventListener('click', () => { p.toggleMasterCamo(b.dataset.master); this.afterLoadoutChange(); }));
    this.refreshMenu();
  }

  afterLoadoutChange() {
    this.renderShop();
    if (this.g.mode === 'solo') this.g.setupSolo();
  }

  lobby() {
    const g = this.g, n = g.net;
    $('mpJoin').hidden = !!n;
    $('mpLobby').hidden = !n;
    $('btnMpLeave').textContent = n ? 'Raum verlassen' : 'Zurück';
    if (!n) return;
    $('lobbyRoom').textContent = n.room;
    const slots = g.slots || [];
    const team = (t) => slots.filter((s) => s.team === t).map((s) =>
      `<li class="${s.bot ? 'bot' : ''} ${s.id === 'p' + n.id ? 'me' : ''}">${s.bot ? '🤖 ' : ''}${escapeHtml(tagged(s.name, s.loadout?.emblem))}${s.owner === n.host && !s.bot ? ' ★' : ''}</li>`).join('');
    $('lobbyTeams').innerHTML = `<div class="tm blue"><h4>Team Blau</h4><ul>${team(0)}</ul></div><div class="tm red"><h4>Team Rot</h4><ul>${team(1)}</ul></div>`;
    $('btnMpStart').hidden = !n.isHost;
    $('lobbyWait').hidden = n.isHost;
    $('lobbyWorldSel').classList.toggle('locked', !n.isHost);
    $('lobbyWorldHint').textContent = n.isHost ? 'Du bist Host und wählst die Welt. Gesperrte Welten musst du selbst freigeschaltet haben.' : `Der Host hat ${WORLDS[g.lobbyWorld]?.name || 'Grünland'} gewählt.`;
    this.refreshMenu();
  }

  netError(msg) {
    $('mpError').textContent = msg;
    if (this.g.state === 'play') this.g.state = 'menu';
    this.showScreen('mp');
    this.lobby();
  }

  reset() { this.el.feed.innerHTML = ''; this.el.dmg.innerHTML = ''; }

  showScreen(id) {
    if (id === 'start') this.refreshMenu();
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === id);
    document.body.classList.toggle('playing', id === null);
  }

  hitMarker(head, kill) {
    this.g.audio.hitMarker(head, kill);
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
    const mine = this.g.player.team;
    const kc = killer ? (killer.team === mine ? 'blue' : 'red') : '';
    const vc = victim.team === mine ? 'blue' : 'red';
    const how = !killer || killer === victim ? '✸' : head ? '⊕' : '▸';
    row.innerHTML = killer && killer !== victim
      ? `<span class="${kc}">${escapeHtml(tagged(killer.name, killer.emblem))}</span> ${how} <span class="${vc}">${escapeHtml(tagged(victim.name, victim.emblem))}</span>`
      : `<span class="${vc}">${escapeHtml(tagged(victim.name, victim.emblem))}</span> ${how}`;
    this.el.feed.prepend(row);
    setTimeout(() => row.remove(), 5000);
    while (this.el.feed.children.length > 4) this.el.feed.lastChild.remove();
  }

  gameOver(result, tokens, unlocked = [], counted = false) {
    const g = this.g, p = g.player;
    $('resultTitle').textContent = result === 'win' ? 'Sieg!' : result === 'loss' ? 'Niederlage' : 'Unentschieden';
    const mine = g.score[p.team], theirs = g.score[1 - p.team];
    $('resultScore').textContent = `${mine} : ${theirs}`;
    $('resultStats').textContent = `Abschüsse ${p.kills} · Tode ${p.deaths}`;
    $('resultTokens').innerHTML = `<span class="coin"></span>+${tokens} Tokens (gesamt ${g.profile.tokens})`;
    // unlocks: a new world, or how far the next one is
    const pf = g.profile, next = Object.values(WORLDS).find((W) => !pf.worldAvailable(W.id));
    $('resultUnlock').textContent = unlocked.length ? `🔓 Neue Welt freigeschaltet: ${unlocked.map((id) => WORLDS[id].name).join(', ')}!`
      : counted && next ? `🔒 ${next.name}: ${pf.wins}/${next.unlock.wins} Siege` : '';
    // mastery of the weapon used, or the camo that was just earned
    const w = p.weapon.id;
    $('resultMastery').textContent = g.newMastery ? `★ ${WEAPONS[g.newMastery].name} gemeistert! Neue Tarnung: ${MASTER_CAMOS[g.newMastery].name}`
      : pf.cheat || pf.mastered(w) ? '' : `${p.weapon.name}: ${masteryText(pf, w)}`;
    $('btnAgain').textContent = g.mode === 'mp' ? 'Zur Lobby' : 'Nochmal';
    this.refreshMenu();
    this.showScreen('gameover');
  }

  update(dt, time) {
    const g = this.g, p = g.player, e = this.el;
    if (g.state !== 'play') return;
    e.scoreBlue.textContent = g.score[p.team];
    e.scoreRed.textContent = g.score[1 - p.team];
    const t = Math.max(0, Math.ceil(g.timeLeft));
    e.timer.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;

    const z = g.zone, Z = g.world.zoneName || 'Gipfel';
    let zs = `${Z}: neutral`, zc = '';
    if (!z.found[p.team]) { zs = z.owner >= 0 && z.owner !== p.team ? `Gegner hält ${Z} – such sie!` : `${Z} suchen!`; zc = z.owner >= 0 && z.owner !== p.team ? 'red' : 'search'; }
    else if (g.zoneContested) { zs = `${Z} umkämpft`; zc = 'contested'; }
    else if (g.zoneCapturing >= 0 && g.zoneCapturing !== z.owner) { zs = `Einnahme ${Math.round(z.progress * 100)}%`; zc = g.zoneCapturing === p.team ? 'blue' : 'red'; }
    else if (z.owner >= 0) { zs = z.owner === p.team ? `${Z} gehalten` : `Gegner hält ${Z}`; zc = z.owner === p.team ? 'blue' : 'red'; }
    e.zone.textContent = zs; e.zone.className = zc;

    e.hpFill.style.width = `${p.hp / p.maxHp * 100}%`;
    e.hpFill.classList.toggle('low', p.hp < 35);
    e.hpText.textContent = Math.ceil(p.hp);
    e.ammo.textContent = p.reloadTimer > 0 ? '…' : p.ammo;
    e.ammoMax.textContent = p.weapon.magazine;
    e.ammo.classList.toggle('low', p.ammo <= Math.min(5, Math.ceil(p.weapon.magazine * 0.2)));
    e.reload.classList.toggle('busy', p.reloadTimer > 0);
    e.gCd.style.height = `${(p.grenadeCooldown / GRENADE.cooldown) * 100}%`;
    e.ads.classList.toggle('active', !!p.ads);
    e.crouch.classList.toggle('active', p.crouch);
    e.stance.textContent = p.crouch ? 'geduckt' : p.sprinting ? 'sprintet' : '';
    this.updateNuke(p);

    // crosshair gap reflects the real spread
    const spreadPx = (p.currentSpread() / (g.camera.fov * Math.PI / 180)) * innerHeight;
    e.cross.style.setProperty('--gap', `${Math.max(4, spreadPx)}px`);
    e.cross.classList.toggle('hide', !!p.ads || !p.alive || p.sprinting);
    e.scope.classList.toggle('show', !!g.viewModel?.inScope && p.alive);
    e.lockHint.classList.toggle('show', g.state === 'play' && !g.input.touchMode && !document.pointerLockElement && p.alive);

    const dh = this.highGround();
    e.elev.classList.toggle('show', dh > 2);
    e.elev.textContent = `▲ Höhenvorteil +${dh.toFixed(0)} m`;

    e.respawn.classList.toggle('show', !p.alive);
    if (!p.alive) e.respawn.textContent = `${g.killer && g.killer !== p ? tagged(g.killer.name, g.killer.emblem) + ' hat dich erwischt. ' : ''}Wiedereinstieg in ${Math.ceil(p.respawnTimer)}…`;

    this.hitT -= dt; if (this.hitT <= 0) e.hit.className = '';
    this.hurtT = Math.max(0, this.hurtT - dt * 0.8);
    e.vignette.style.opacity = Math.max(this.hurtT, p.alive ? Math.max(0, (45 - p.hp) / 60) : 0.5);
    const nk = g.nukes;
    e.radV.style.opacity = Math.min(1, nk.exposure * 1.2 + nk.near * 0.15);
    e.flash.style.opacity = Math.min(1, nk.flash * 1.4);

    for (const d of e.dmg.children) {
      const rel = Number(d.dataset.angle) - p.facing; // 0 = straight ahead
      d.style.transform = `rotate(${rel * 180 / Math.PI - 90}deg)`;
    }
    this.mapT = (this.mapT || 0) - dt;
    if (this.mapT <= 0) { this.mapT = 1 / 15; this.drawMinimap(); }
  }

  // nuke button (charge, ready, used) and radiation warnings
  updateNuke(p) {
    const e = this.el, nk = this.g.nukes, has = nk.has(p);
    if (has !== this.hadNuke) { document.body.classList.toggle('has-nuke', has); this.hadNuke = has; }
    if (has) {
      const pct = Math.floor((p.nukeCharge || 0) * 100);
      e.nukeCharge.style.height = `${p.nukeUsed ? 0 : pct}%`;
      e.nukePct.textContent = p.nukeUsed ? '–' : pct >= 100 ? 'LOS' : pct;
      e.nuke.classList.toggle('ready', nk.canThrow(p));
      e.nuke.classList.toggle('used', !!p.nukeUsed);
      e.nuke.classList.toggle('blocked', !p.nukeUsed && pct >= 100 && nk.teamActive(p.team));
    }
    let warn = '', cls = '';
    if (nk.warn) { warn = `☢ Atombombe! Lauf weg! ${Math.max(0, nk.warn.fuse).toFixed(1)} s`; cls = 'show bomb'; }
    else if (nk.exposure > 0) { warn = '☢ Strahlung! Raus aus der Wolke!'; cls = 'show'; }
    if (warn !== this.lastWarn) { e.radWarn.textContent = warn; this.lastWarn = warn; }
    if (cls !== this.lastWarnCls) { e.radWarn.className = cls; this.lastWarnCls = cls; }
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
    if (g.zone.found[p.team]) { // a hidden flag appears on the map once the team has found it
      const [zx, zy] = toM(g.zone.x, g.zone.z);
      c.strokeStyle = g.zone.owner === p.team ? '#4f8fff' : g.zone.owner >= 0 ? '#ff5f3f' : '#fff';
      c.lineWidth = 2;
      c.beginPath(); c.arc(zx, zy, g.zone.radius * scale, 0, Math.PI * 2); c.stroke();
    }
    // radiation zones (green) and armed nukes (red)
    for (const z of g.nukes.zones) {
      const st = g.nukes.strength(z);
      if (st <= 0) continue;
      const [x, y] = toM(z.x, z.z);
      c.fillStyle = `rgba(190,235,60,${0.4 * st})`;
      c.beginPath(); c.arc(x, y, g.nukes.zoneRadius(z) * scale, 0, Math.PI * 2); c.fill();
    }
    for (const b of g.nukes.bombs) {
      const [x, y] = toM(b.pos.x, b.pos.z);
      c.strokeStyle = '#ff3a20'; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, NUKE.radius * scale, 0, Math.PI * 2); c.stroke();
    }
    for (const f of g.fighters) {
      if (!f.alive || f.isPlayer) continue;
      if (f.team !== p.team && !g.canSee(p.team, f)) continue;
      const [x, y] = toM(f.pos.x, f.pos.z);
      c.fillStyle = f.team === p.team ? '#5f9cff' : '#ff5f3f';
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

function escapeHtml(t) { return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// name with the emblem the player has chosen
const tagged = (name, emblem) => { const g = emblemGlyph(emblem); return g ? `${g} ${name}` : name; };

const swatch = (camo) => `<div class="swatch">${camo.colors.map((c) => `<i style="background:#${c.toString(16).padStart(6, '0')}"></i>`).join('')}</div>`;

const masteryText = (p, w) => MASTERY.map((g) => { const n = p.masteryCount(w, g); return `${n >= g.need ? '✓ ' : ''}${g.name} ${n}/${g.need}`; }).join(' · ');

// shop: the way to the mastery camo of a weapon, or the switch for it once it is earned
function masteryInfo(p, w) {
  const m = MASTER_CAMOS[w], on = p.usesMasterCamo(w);
  return `<div class="mastery"><span>★ Meistertarnung „${m.name}“</span>${swatch(m)}${p.mastered(w)
    ? `<button data-master="${w}" class="${on ? 'on' : ''}">${on ? 'Meistertarnung an' : 'Meistertarnung aus'}</button>` : `<small>${masteryText(p, w)}</small>`}</div>`;
}

// shop line: damage, rate of fire and magazine (pellets and bursts spelled out)
function weaponStats(w) {
  const dmg = w.pellets ? `${w.pellets}×${w.damage}` : w.damage;
  const rpm = Math.round(60 * (w.burst ? w.burst / ((w.burst - 1) * w.fireInterval + w.burstDelay) : 1 / w.fireInterval));
  return `Schaden ${dmg} · ${rpm} Schuss/min${w.burst ? ` (${w.burst}er-Stoß)` : ''} · Magazin ${w.magazine}`;
}
