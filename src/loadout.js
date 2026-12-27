// Weapons, equipment, camo, tokens and the shop. Progress is stored in localStorage.
import { WORLDS } from './worlds.js';

export const WEAPONS = {
  rifle: {
    id: 'rifle', name: 'Sturmgewehr', price: 0,
    desc: 'Ausgewogen. 30 Schuss, mittlere Feuerrate.',
    magazine: 30, fireInterval: 0.1, reloadTime: 2.2, bulletSpeed: 110, damage: 15, headMultiplier: 2.0,
    baseSpread: 0.010, moveSpread: 0.03, airSpread: 0.06, recoil: 0.008, maxRange: 90, adsFov: 46, kick: 1,
  },
  smg: {
    id: 'smg', name: 'Maschinenpistole', price: 300,
    desc: 'Sehr schnelle Feuerrate, stark auf kurze Distanz, streut weiter weg.',
    magazine: 35, fireInterval: 0.065, reloadTime: 1.8, bulletSpeed: 85, damage: 11, headMultiplier: 1.7,
    baseSpread: 0.016, moveSpread: 0.018, airSpread: 0.04, recoil: 0.006, maxRange: 55, adsFov: 54, kick: 0.7,
  },
  dmr: {
    id: 'dmr', name: 'Präzisionsgewehr', price: 600,
    desc: 'Halbautomatisch, hoher Schaden, Zielfernrohr mit starker Vergrößerung.',
    magazine: 12, fireInterval: 0.32, reloadTime: 2.6, bulletSpeed: 160, damage: 42, headMultiplier: 2.2,
    baseSpread: 0.004, moveSpread: 0.05, airSpread: 0.1, recoil: 0.02, maxRange: 160, adsFov: 22, kick: 2.2,
  },
  // Optional fields: pellets + pelletSpread (several projectiles per shot), burst + burstDelay
  // (fixed bursts, the burst finishes on its own), moveMul (walk/sprint speed factor).
  burst: {
    id: 'burst', name: 'Feuerstoßgewehr', price: 450,
    desc: 'Feuert Dreierstöße. Sehr präzise auf mittlere Distanz, braucht gutes Timing.',
    magazine: 24, fireInterval: 0.06, burst: 3, burstDelay: 0.34, reloadTime: 2.1, bulletSpeed: 120, damage: 17, headMultiplier: 2.0,
    baseSpread: 0.008, moveSpread: 0.034, airSpread: 0.06, recoil: 0.006, maxRange: 100, adsFov: 40, kick: 0.9,
  },
  shotgun: {
    id: 'shotgun', name: 'Schrotflinte', price: 500,
    desc: 'Neun Schrotkugeln pro Schuss. Verheerend aus nächster Nähe, nutzlos auf Distanz.',
    magazine: 6, fireInterval: 0.8, pellets: 9, pelletSpread: 0.05, reloadTime: 3.0, bulletSpeed: 75, damage: 11, headMultiplier: 1.5,
    baseSpread: 0.006, moveSpread: 0.01, airSpread: 0.03, recoil: 0.01, maxRange: 28, adsFov: 60, kick: 2.6,
  },
  lmg: {
    id: 'lmg', name: 'Leichtes MG', price: 800,
    desc: '80 Schuss Dauerfeuer zum Niederhalten. Schwer: du bist langsamer und lädst lange nach.',
    magazine: 80, fireInterval: 0.085, reloadTime: 4.4, bulletSpeed: 115, damage: 15, headMultiplier: 1.8,
    baseSpread: 0.011, moveSpread: 0.026, airSpread: 0.09, recoil: 0.004, maxRange: 100, adsFov: 44, kick: 0.85, moveMul: 0.88,
  },
  sniper: {
    id: 'sniper', name: 'Scharfschützengewehr', price: 1200,
    desc: 'Repetierer mit 5 Schuss. Kopftreffer sind tödlich, aus der Hüfte triffst du kaum.',
    magazine: 5, fireInterval: 1.3, reloadTime: 3.2, bulletSpeed: 220, damage: 80, headMultiplier: 2.5,
    baseSpread: 0.05, moveSpread: 0.08, airSpread: 0.15, recoil: 0.03, maxRange: 220, adsFov: 13, kick: 3.4, adsSpread: 0.04,
  },
};

export const GEAR = {
  vest: { id: 'vest', name: 'Schutzweste', price: 400, desc: '+25 Lebenspunkte.' },
  boots: { id: 'boots', name: 'Leichte Stiefel', price: 250, desc: '8 % schneller laufen und sprinten.' },
  grenadier: { id: 'grenadier', name: 'Granatgurt', price: 200, desc: 'Granaten laden 35 % schneller nach.' },
  medkit: { id: 'medkit', name: 'Sanitätsset', price: 300, desc: 'Leben regeneriert doppelt so schnell.' },
};

// Special weapons: bought once, then switched on like gear; they charge up during a match.
export const SPECIAL = {
  nuke: { id: 'nuke', name: 'Atombombe', price: 800,
    desc: 'Riesige Explosion mit Druckwelle, danach eine Strahlungswolke, die alle darin verletzt. Lädt sich im Match auf (Abschüsse, Treffer, Gipfel halten), nur 1× pro Match.' },
};

export const CAMOS = {
  black: { id: 'black', name: 'Schwarz', price: 0, colors: [0x1a1b1d, 0x23221f, 0x5e5442] },
  desert: { id: 'desert', name: 'Wüste', price: 100, colors: [0x6e6048, 0x8a7a5a, 0xb09a72] },
  forest: { id: 'forest', name: 'Wald', price: 100, colors: [0x2c3324, 0x3e4a2e, 0x5a6a3c] },
  arctic: { id: 'arctic', name: 'Arktis', price: 150, colors: [0x9aa0a6, 0xc8ccd0, 0xe6e8ea] },
  gold: { id: 'gold', name: 'Gold', price: 1000, colors: [0x8a6a1a, 0xc9a23a, 0xe8c860] },
};

export const DIFFICULTY = {
  easy: { id: 'easy', name: 'Leicht', spreadMul: 3.2, reaction: 0.9, aimErr: 0.6, skill: 0.35, tokenMul: 0.75 },
  normal: { id: 'normal', name: 'Normal', spreadMul: 2.2, reaction: 0.6, aimErr: 0.4, skill: 0.5, tokenMul: 1 },
  hard: { id: 'hard', name: 'Schwer', spreadMul: 1.4, reaction: 0.35, aimErr: 0.25, skill: 0.7, tokenMul: 1.5 },
};

export const REWARDS = { win: 100, draw: 50, loss: 25, perKill: 5 };

const KEY = 'starfight-profile-v1';

export class Profile {
  constructor() {
    const d = this.sync();
    this.weapon = d.weapon ?? 'rifle';
    this.camo = d.camo ?? 'black';
    this.gear = new Set(d.gear ?? []);       // equipped gear (all owned gear can be equipped)
    this.difficulty = d.difficulty ?? 'normal';
    this.world = d.world ?? 'green';
    this.name = d.name ?? '';
    this.cheat = false;                      // weekly test code active: everything usable, never saved
  }
  // Reads the progress (not the choices) from storage; also when another tab of the game has changed it,
  // so that this tab does not write back tokens that were spent or moved there.
  sync() {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { d = {}; }
    this.tokens = d.tokens ?? 0;
    this.owned = new Set(d.owned ?? ['rifle', 'black']);
    this.unlocks = new Set(d.unlocks ?? []); // earned unlocks (world ids)
    this.wins = d.wins ?? 0;                  // wins that count towards unlocks
    this.out = d.out ?? null;                // handed over to another address so far: { id, tokens } (transfer.js)
    this.received = d.received ?? {};        // taken over so far per source id: { tokens, wins }
    return d;
  }
  // calls fn whenever another tab has changed the progress, or the page comes back from the browser's back/forward cache
  watch(fn) {
    addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { this.sync(); fn(); } });
    addEventListener('pageshow', (e) => { if (e.persisted) { this.sync(); fn(); } });
  }
  // owned, or lent by the test code (shop items)
  has(id) { return !!this.cheat || this.owned.has(id); }
  save() {
    localStorage.setItem(KEY, JSON.stringify({
      tokens: this.tokens, owned: [...this.owned], weapon: this.weapon, camo: this.camo,
      gear: [...this.gear], difficulty: this.difficulty, world: this.world, name: this.name,
      unlocks: [...this.unlocks], wins: this.wins, out: this.out ?? undefined, received: this.received,
    }));
  }
  // Locked content (e.g. the Geisterstadt) is only ever checked through this; the weekly test code sets cheat.
  isUnlocked(id) { return !!this.cheat || this.unlocks?.has(id); }
  worldAvailable(id) { const W = WORLDS[id]; return !!W && (!W.unlock || this.isUnlocked(id)); }
  // Count a match towards unlocks. Returns the ids it unlocked.
  progress(countsAsWin) {
    if (countsAsWin) this.wins++;
    const fresh = [];
    for (const W of Object.values(WORLDS)) {
      if (W.unlock && !this.unlocks.has(W.id) && this.wins >= W.unlock.wins) { this.unlocks.add(W.id); fresh.push(W.id); }
    }
    this.save();
    return fresh;
  }
  price(id) { return (WEAPONS[id] || GEAR[id] || SPECIAL[id] || CAMOS[id]).price; }
  buy(id) {
    const p = this.price(id);
    if (this.owned.has(id) || this.tokens < p) return false;
    this.tokens -= p; this.owned.add(id);
    if (GEAR[id] || SPECIAL[id]) this.gear.add(id);
    this.save();
    return true;
  }
  equip(id) {
    if (!this.has(id)) return;
    if (WEAPONS[id]) this.weapon = id;
    else if (CAMOS[id]) this.camo = id;
    else if (GEAR[id] || SPECIAL[id]) { if (this.gear.has(id)) this.gear.delete(id); else this.gear.add(id); }
    this.save();
  }
  isEquipped(id) { const l = this.loadout(); return l.weapon === id || l.camo === id || l.gear.includes(id); }
  // returns tokens earned
  reward(result, kills, mul = 1) {
    const base = result === 'win' ? REWARDS.win : result === 'draw' ? REWARDS.draw : REWARDS.loss;
    const t = Math.round((base + kills * REWARDS.perKill) * mul);
    this.tokens += t; this.save();
    return t;
  }
  // items picked during a test session fall back to owned ones once the test code is gone
  loadout() {
    return { weapon: this.has(this.weapon) ? this.weapon : 'rifle', camo: this.has(this.camo) ? this.camo : 'black',
      gear: [...this.gear].filter((id) => this.has(id)) };
  }
}
