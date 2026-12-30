// Takes the player's progress along from the old web address to the new one. localStorage is separate per
// address, so the old address hands over a snapshot in the link (after the #, which is never sent to a server).
//
// packProgress/mergeProgress know nothing about links and can also feed other targets, e.g. an account later:
// - a snapshot carries the totals ever handed over by its source, not just the latest amount
// - the receiver remembers the totals per source and only credits the difference
// So a snapshot that got lost can simply be sent again, and one that arrives twice is credited once.
import { Profile, WEAPONS, CAMOS, EMBLEMS, CROSSHAIRS, DIFFICULTY, MASTERY, findItem, cleanStats } from './loadout.js';
import { WORLDS } from './worlds.js';

export const MOVE = { from: 'https://sf.jaedenar.mcm.cx', to: 'https://highground.highgroup.at' };
const HASH = '#spielstand=';
const LINK_MS = 10 * 60 * 1000; // a link passed on to somebody else is soon worthless
const READY_MS = 5000;          // slower than that: play on the old address this time
const LEAVE_MS = 8000;          // still here after that: the browser did not leave the page
const SETTINGS = ['sf-vol', 'sf-music', 'sf-sens'];
const MAX = 1e6;

const has = Object.hasOwn;
const count = (n) => (Number.isFinite(n) ? Math.min(MAX, Math.max(0, Math.floor(n))) : 0);
const list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);

// Moves the tokens out of this profile and returns the snapshot, or null if the browser cannot store that.
export function packProgress(p) {
  p.sync(); // another tab may have changed it
  const before = { out: p.out, tokens: p.tokens };
  const id = p.out?.id || [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  p.out = { id, tokens: (p.out?.tokens || 0) + p.tokens };
  p.tokens = 0;
  try { p.save(); } catch { Object.assign(p, before); return null; }
  return {
    v: 1, id, tokens: p.out.tokens, wins: p.wins, owned: [...p.owned], unlocks: [...p.unlocks],
    weapon: p.weapon, camo: p.camo, gear: [...p.gear], difficulty: p.difficulty, world: p.world, name: p.name,
    stats: p.stats, emblem: p.emblem, cross: p.cross,
  };
}

// Adds a snapshot to a profile that may already have its own progress. Returns what is new, or null if it is not valid.
export function mergeProgress(p, s) {
  if (s?.v !== 1 || !/^[a-f0-9]{16}$/.test(s.id)) return null;
  const fresh = !p.tokens && !p.wins && p.owned.size <= 2 && !Object.keys(p.received).length;
  const seen = p.received[s.id] || { tokens: 0, wins: 0 };
  const total = { tokens: Math.max(seen.tokens, count(s.tokens)), wins: Math.max(seen.wins, count(s.wins)) };
  // mastery progress per weapon works like the wins: running totals, only the difference is credited
  const old = cleanStats(seen.stats), now = cleanStats(s.stats);
  total.stats = {};
  for (const w of Object.keys(WEAPONS)) for (const { id: g } of MASTERY) {
    const was = old[w]?.[g] ?? 0, is = Math.max(was, now[w]?.[g] ?? 0);
    if (!is) continue;
    (total.stats[w] ||= {})[g] = is;
    if (is > was) (p.stats[w] ||= {})[g] = (p.stats[w]?.[g] ?? 0) + is - was;
  }
  const tokens = total.tokens - seen.tokens;
  p.tokens += tokens;
  p.wins += total.wins - seen.wins;
  p.received = { ...p.received, [s.id]: total };

  const items = list(s.owned).filter((id) => findItem(id) && !p.owned.has(id));
  const gear = list(s.gear);
  for (const id of items) { p.owned.add(id); if (gear.includes(id)) p.gear.add(id); }
  const worlds = p.unlocks.size;
  for (const id of list(s.unlocks)) if (has(WORLDS, id) && WORLDS[id].unlock) p.unlocks.add(id);

  if (!p.name && typeof s.name === 'string') p.name = s.name.slice(0, 16);
  if (fresh) { // nobody has played here yet: also keep the choices
    if (has(WEAPONS, s.weapon) && p.owned.has(s.weapon)) p.weapon = s.weapon;
    if (has(CAMOS, s.camo) && p.owned.has(s.camo)) p.camo = s.camo;
    if (has(EMBLEMS, s.emblem) && p.owned.has(s.emblem)) p.emblem = s.emblem;
    if (has(CROSSHAIRS, s.cross) && p.owned.has(s.cross)) p.cross = s.cross;
    if (has(DIFFICULTY, s.difficulty)) p.difficulty = s.difficulty;
    if (has(WORLDS, s.world) && p.worldAvailable(s.world)) p.world = s.world;
  }
  p.progress(false); // the added wins may unlock a world; saves
  return { tokens, items: items.length, worlds: p.unlocks.size - worlds };
}

// ---------------- link between the two addresses ----------------
export const onOldAddress = () => location.origin === MOVE.from;
export const onNewAddress = () => location.origin === MOVE.to;

// The new address allows this request only in versions that can also receive the progress (see /version in serve.mjs).
export const newAddressReady = () => fetch(`${MOVE.to}/version`, { cache: 'no-store', signal: AbortSignal.timeout(READY_MS) }).then((r) => r.ok, () => false);

export function moveToNewAddress(profile) {
  const s = packProgress(profile);
  if (!s) return false;
  s.at = Date.now();
  s.settings = Object.fromEntries(SETTINGS.map((k) => [k, localStorage.getItem(k)]).filter(([, v]) => v !== null));
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  const code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // keeps options such as ?q=0; replace: the back button must not lead here and be sent forward again
  location.replace(`${MOVE.to}${location.pathname}${location.search}${HASH}${code}`);
  return true;
}

// Called before the game starts: the old address only passes players on, with their progress. This has to happen
// in the browser, because a redirect by the server could not read the progress. Returns (and the game starts here
// as usual) on every other address, and when the new one is not ready or the progress cannot be handed over.
// The new address never sends anyone back by itself, so this cannot loop.
export async function moveOnOpen() {
  if (!onOldAddress() || !(await newAddressReady())) return;
  if (moveToNewAddress(new Profile())) await new Promise((r) => { setTimeout(r, LEAVE_MS); });
}

// Called once at start, before the settings are read. Returns null without a link, { error } or what was added.
export function receiveProgress(profile) {
  if (!location.hash.startsWith(HASH)) return null;
  const code = location.hash.slice(HASH.length);
  history.replaceState(null, '', location.pathname + location.search); // not in bookmarks or shared links
  try {
    const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    const s = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    if (!(Math.abs(Date.now() - s.at) < LINK_MS)) return { error: 'expired' };
    const res = mergeProgress(profile, s);
    if (!res) return { error: 'invalid' };
    for (const k of SETTINGS) {
      const v = s.settings?.[k];
      if (typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) && localStorage.getItem(k) === null) localStorage.setItem(k, v);
    }
    return res;
  } catch { profile.sync(); return { error: 'invalid' }; }
}
