// "Geisterstadt": an abandoned city. Unlike the other worlds the map is not point-symmetric: a seeded
// street grid with roofless, ruined buildings, parks, parking lots and barricades. Fairness comes from the
// flag instead: every match it hides at one of a few spots whose walking distance (nav grid) is the same
// from both spawns, and nobody knows which one until a team member sees it.
//
// Walls are snapped to even metres and doors are centred on odd metres. That lines them up with the 2 m
// nav grid (cell centres sit on odd metres), so bots find every door and never squeeze through walls.
import * as THREE from 'three';
import { mulberry32, smoothstep } from './util.js';

const FLOOR = 3.4;          // storey height
const SILL = 1.4;           // window sill: too high to climb, low enough to shoot over while standing
const LINTEL = 2.5;         // top of ground-floor doors and windows
const BREACH = 0.9;         // collapsed wall parts: low enough to jump over
const WALL_T = 0.5;
const COL_R = 0.34;         // wall colliders: 5 overlapping circles per 2 m bay keep bullets from slipping through
const EDGE = 60;            // buildings stay inside this square (fighters are clamped at 62)

const TINTS = [[0.9, 0.84, 0.74], [0.78, 0.77, 0.75], [0.9, 0.74, 0.64], [0.74, 0.76, 0.7], [0.88, 0.8, 0.6], [0.7, 0.68, 0.66]];

export class CityPlan {
  constructor(seed) {
    const rnd = this.rnd = mulberry32(seed * 97 + 13);
    const even = (v) => Math.round(v / 2) * 2;
    // streets: edges on even metres, widths 6-10 m, positions jittered so every seed differs
    const cuts = (centres) => centres.map((c) => {
      const w = [6, 8, 8, 10][Math.floor(rnd() * 4)];
      const a = even(c + (rnd() * 2 - 1) * 3 - w / 2);
      return [a, a + w];
    });
    this.sx = cuts([-41, -15, 11, 37]);
    this.sz = cuts([-39, -13, 13, 39]);
    const spans = (s) => { const out = []; let lo = -62; for (const [a, b] of s) { out.push([lo, a]); lo = b; } out.push([lo, 62]); return out; };
    this.cols = spans(this.sx); this.rows = spans(this.sz);

    this.walls = [];      // wall pieces: { x0, x1, y0, y1, z0, z1, tint, top, dmg }
    this.colliders = [];  // { x, z, r, bottom, top }
    this.doors = [];      // door centres (kept free of props)
    this.rooms = [];      // building interiors { x0, z0, x1, z1, hall }
    this.mounds = [];     // rubble heaps in the heightmap { x, z, r, h }
    this.rocks = [];      // rubble chunks { x, z, s, a, solid }
    this.crates = [];     // destructible boxes { x, z, a, type }
    this.barriers = [];   // concrete barriers { x, z, a }
    this.cars = [];       // burnt-out cars { x, z, along, len, tint }
    this.lamps = [];      // dead street lamps { x, z, a }
    this.parks = [];      // overgrown blocks { x0, z0, x1, z1 }
    this.pillars = [];    // hall columns { x, z, h }
    this.slabs = [];      // walkable floors, roofs and stairs { x0, x1, z0, z1, ya, yb, bottom, axis } (heights over ground)

    // spawns: south row for team 0 (blue), north row for team 1 (red), in different columns
    const c0 = 1 + Math.floor(rnd() * 2), c1 = c0 === 1 ? 2 + Math.floor(rnd() * 2) : 3;
    const mid = (s) => Math.round((s[0] + s[1]) / 2 / 2) * 2 + 1; // odd metre = nav cell centre
    this.spawns = [
      { x: mid(this.cols[c0]), z: 53 },
      { x: mid(this.cols[c1]), z: -53 },
    ];

    this.blocks = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
      const [x0, x1] = this.cols[c], [z0, z1] = this.rows[r];
      const b = { r, c, x0, x1, z0, z1, type: 'building' };
      if ((r === 4 && c === c0) || (r === 0 && c === c1)) b.type = 'plaza';
      else if (r === 2 && c === 2) b.type = 'hall';
      else {
        const t = rnd();
        b.type = t < 0.42 ? 'building' : t < 0.6 ? 'twin' : t < 0.73 ? 'collapsed' : t < 0.87 ? 'park' : 'lot';
      }
      this.blocks.push(b);
    }
    for (const b of this.blocks) this.fillBlock(b);
    this.fillStreets();
    // fire barrels (only lit in the night version): at both spawns, in streets and inside some ruins
    this.fires = [];
    for (const s of this.spawns) this.fires.push({ x: s.x + 5, z: s.z + (s.z > 0 ? -3 : 3) });
    for (let k = 0; k < 6; k++) {
      const [a, b] = (k % 2 ? this.sx : this.sz)[Math.floor(rnd() * 4)], c = (a + b) / 2 + (rnd() < 0.5 ? -1 : 1) * ((b - a) / 2 - 1.2), u = (rnd() * 2 - 1) * 52;
      this.fires.push(k % 2 ? { x: c, z: u } : { x: u, z: c });
    }
    for (const r of this.rooms.filter(() => rnd() < 0.4)) this.fires.push({ x: (r.x0 + r.x1) / 2 + 1, z: (r.z0 + r.z1) / 2 + 1 });
  }

  // inner area of a block: 2 m sidewalk, and never past the play edge
  inner(b) {
    return { x0: Math.max(-EDGE, b.x0 + 2), x1: Math.min(EDGE, b.x1 - 2), z0: Math.max(-EDGE, b.z0 + 2), z1: Math.min(EDGE, b.z1 - 2) };
  }

  fillBlock(b) {
    const rnd = this.rnd, a = this.inner(b);
    const w = a.x1 - a.x0, d = a.z1 - a.z0;
    if (w < 8 || d < 8) { b.type = 'park'; }
    const shrink = (v) => (rnd() < 0.5 ? 2 : 0) * v;
    switch (b.type) {
      case 'building': {
        const r = { x0: a.x0 + shrink(1), x1: a.x1 - shrink(1), z0: a.z0 + shrink(1), z1: a.z1 - shrink(1) };
        const floors = rnd() < 0.35 ? 1 : rnd() < 0.65 ? 2 : 3;
        const w2 = r.x1 - r.x0, d2 = r.z1 - r.z0;
        // most two- and three-storey buildings can be climbed: a first floor, a flat roof, two flights of stairs
        this.building(r, { floors, ruin: 0.35 + rnd() * 0.3, partition: w2 >= 14 || d2 >= 14 });
        this.scatterInside(r, 3);
        break;
      }
      case 'twin': {
        // two buildings with a 4 m alley along the longer axis
        if (w >= d) {
          const m = Math.round((a.x0 + a.x1) / 4) * 2 + (rnd() < 0.5 ? -2 : 2);
          this.building({ x0: a.x0, x1: m - 2, z0: a.z0, z1: a.z1 }, { floors: 1 + Math.floor(rnd() * 3), ruin: 0.45 });
          this.building({ x0: m + 2, x1: a.x1, z0: a.z0 + shrink(1), z1: a.z1 }, { floors: 1 + Math.floor(rnd() * 2), ruin: 0.45 });
          this.crate(m + 1, (a.z0 + a.z1) / 2, rnd() < 0.5 ? 'barrel' : 'wood');
        } else {
          const m = Math.round((a.z0 + a.z1) / 4) * 2 + (rnd() < 0.5 ? -2 : 2);
          this.building({ x0: a.x0, x1: a.x1, z0: a.z0, z1: m - 2 }, { floors: 1 + Math.floor(rnd() * 3), ruin: 0.45 });
          this.building({ x0: a.x0 + shrink(1), x1: a.x1, z0: m + 2, z1: a.z1 }, { floors: 1 + Math.floor(rnd() * 2), ruin: 0.45 });
          this.crate((a.x0 + a.x1) / 2, m + 1, rnd() < 0.5 ? 'barrel' : 'wood');
        }
        break;
      }
      case 'collapsed': {
        // a fallen building: low broken walls around a heap of rubble
        this.building(a, { floors: 1, ruin: 1, collapsed: true });
        const cx = (a.x0 + a.x1) / 2, cz = (a.z0 + a.z1) / 2;
        this.mounds.push({ x: cx + (rnd() - 0.5) * 3, z: cz + (rnd() - 0.5) * 3, r: Math.min(w, d) * 0.36, h: 1.4 + rnd() * 0.8 });
        for (let k = 0; k < 10; k++) {
          const x = cx + (rnd() - 0.5) * w * 0.7, z = cz + (rnd() - 0.5) * d * 0.7;
          this.rocks.push({ x, z, s: 0.5 + rnd() * 0.8, a: rnd() * 6, solid: true });
        }
        this.crate(cx + (rnd() - 0.5) * 4, a.z0 + 2.5, 'supply');
        break;
      }
      case 'hall': {
        // the old factory hall in the middle: one tall storey, wide gates, rows of columns inside
        this.building(a, { floors: 2, ruin: 0.3, hall: true });
        for (let x = a.x0 + 6; x <= a.x1 - 6; x += 6) for (let z = a.z0 + 6; z <= a.z1 - 6; z += 6) {
          if (rnd() < 0.8) this.pillars.push({ x, z, h: FLOOR * 2 - rnd() * 2 });
        }
        this.crate(a.x0 + 3, a.z0 + 3, 'metal'); this.crate(a.x1 - 3, a.z1 - 3, 'metal');
        this.crate(a.x1 - 3, a.z0 + 3, 'barrel'); this.crate(a.x0 + 3, a.z1 - 3, 'wood');
        break;
      }
      case 'park': {
        this.parks.push(a);
        // broken garden wall: knee-high, with gaps
        this.lowWall(a);
        for (let k = 0; k < 4; k++) this.rocks.push({ x: a.x0 + 2 + rnd() * (w - 4), z: a.z0 + 2 + rnd() * (d - 4), s: 0.6 + rnd() * 0.7, a: rnd() * 6, solid: true });
        this.crate(a.x0 + 3 + rnd() * (w - 6), a.z0 + 3 + rnd() * (d - 6), rnd() < 0.5 ? 'wood' : 'supply');
        this.lamps.push({ x: a.x0 + 1, z: a.z0 + 1, a: 0 }, { x: a.x1 - 1, z: a.z1 - 1, a: Math.PI });
        break;
      }
      case 'lot': {
        // parking lot: rows of wrecks
        const along = w >= d ? 'z' : 'x';
        for (let k = 0; k < 5; k++) {
          const x = a.x0 + 3 + rnd() * (w - 6), z = a.z0 + 3 + rnd() * (d - 6);
          this.car(x, z, along);
        }
        this.lamps.push({ x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2, a: rnd() * 6 });
        this.crate(a.x0 + 2.5, a.z1 - 2.5, 'barrel');
        break;
      }
      case 'plaza': {
        // spawn square: open, with a couple of barriers towards the city
        const s = this.spawns.find((p) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1);
        const dir = s && s.z > 0 ? -1 : 1;
        this.barriers.push({ x: s.x - 6, z: s.z + dir * 8, a: 0.2 }, { x: s.x + 7, z: s.z + dir * 7, a: -0.3 });
        this.crate(s.x + 1, s.z + dir * 10, 'supply');
        this.lamps.push({ x: b.x0 + 3, z: s.z, a: 0 }, { x: b.x1 - 3, z: s.z, a: Math.PI });
        break;
      }
    }
  }

  fillStreets() {
    const rnd = this.rnd;
    const streetPoint = () => {
      if (rnd() < 0.5) { const [a, b] = this.sx[Math.floor(rnd() * 4)]; return { x: (a + b) / 2, z: (rnd() * 2 - 1) * 56, along: 'z', w: b - a }; }
      const [a, b] = this.sz[Math.floor(rnd() * 4)]; return { x: (rnd() * 2 - 1) * 56, z: (a + b) / 2, along: 'x', w: b - a };
    };
    const nearSpawn = (x, z) => this.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < 9);
    for (let k = 0; k < 12; k++) {
      const p = streetPoint();
      if (nearSpawn(p.x, p.z)) continue;
      const off = (rnd() < 0.5 ? -1 : 1) * (p.w / 2 - 1.6);
      if (p.along === 'z') this.car(p.x + off, p.z, 'z'); else this.car(p.x, p.z + off, 'x');
    }
    // barricades: a line of barriers with a gap, or a rubble heap at a crossing
    for (let k = 0; k < 4; k++) {
      const p = streetPoint();
      if (nearSpawn(p.x, p.z)) continue;
      if (k < 2) {
        const a = p.along === 'z' ? 0 : Math.PI / 2;
        const side = rnd() < 0.5 ? -1 : 1, off = side * (p.w / 2 - 2.2);
        if (p.along === 'z') this.barriers.push({ x: p.x + off, z: p.z, a }); else this.barriers.push({ x: p.x, z: p.z + off, a });
        this.crate(p.along === 'z' ? p.x - off * 0.2 : p.x + 3, p.along === 'z' ? p.z + 3 : p.z - off * 0.2, rnd() < 0.5 ? 'barrel' : 'metal');
      } else {
        this.mounds.push({ x: p.x, z: p.z, r: 3.5 + rnd() * 1.5, h: 0.9 + rnd() * 0.6 });
        for (let j = 0; j < 4; j++) this.rocks.push({ x: p.x + (rnd() - 0.5) * 5, z: p.z + (rnd() - 0.5) * 5, s: 0.4 + rnd() * 0.5, a: rnd() * 6, solid: true });
      }
    }
    for (let k = 0; k < 10; k++) {
      const p = streetPoint();
      const off = (p.w / 2 + 0.8) * (rnd() < 0.5 ? -1 : 1); // on the sidewalk
      if (p.along === 'z') this.lamps.push({ x: p.x + off, z: p.z, a: off > 0 ? Math.PI : 0 });
      else this.lamps.push({ x: p.x, z: p.z + off, a: off > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
  }

  car(x, z, along) {
    this.cars.push({ x, z, along, len: 4.2, tint: TINTS[Math.floor(this.rnd() * TINTS.length)] });
  }

  crate(x, z, type) { this.crates.push({ x, z, a: this.rnd() * Math.PI, type }); }

  scatterInside(r, n) {
    const rnd = this.rnd;
    for (let k = 0; k < n; k++) {
      const x = r.x0 + 2.5 + rnd() * (r.x1 - r.x0 - 5), z = r.z0 + 2.5 + rnd() * (r.z1 - r.z0 - 5);
      if (rnd() < 0.5) this.rocks.push({ x, z, s: 0.5 + rnd() * 0.6, a: rnd() * 6, solid: true });
      else this.crate(x, z, ['wood', 'metal', 'barrel', 'supply'][Math.floor(rnd() * 4)]);
    }
  }

  lowWall(a) {
    const rnd = this.rnd, tint = [0.75, 0.73, 0.7];
    const run = (x0, z0, x1, z1) => {
      const len = Math.hypot(x1 - x0, z1 - z0), n = Math.round(len / 2);
      for (let k = 0; k < n; k++) {
        if (rnd() < 0.35) continue; // gaps
        const t0 = k / n, t1 = (k + 1) / n, h = BREACH * (0.7 + rnd() * 0.4);
        const px0 = x0 + (x1 - x0) * t0, px1 = x0 + (x1 - x0) * t1, pz0 = z0 + (z1 - z0) * t0, pz1 = z0 + (z1 - z0) * t1;
        this.piece(Math.min(px0, px1) - (x0 === x1 ? 0.2 : 0), Math.max(px0, px1) + (x0 === x1 ? 0.2 : 0), -0.3, h,
          Math.min(pz0, pz1) - (z0 === z1 ? 0.2 : 0), Math.max(pz0, pz1) + (z0 === z1 ? 0.2 : 0), tint, h, 0);
        for (let s = 0; s < 4; s++) {
          const t = t0 + (t1 - t0) * (s + 0.5) / 4;
          this.colliders.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, r: 0.3, bottom: 0, top: h });
        }
      }
    };
    run(a.x0, a.z0, a.x1, a.z0); run(a.x0, a.z1, a.x1, a.z1); run(a.x0, a.z0, a.x0, a.z1); run(a.x1, a.z0, a.x1, a.z1);
  }

  piece(x0, x1, y0, y1, z0, z1, tint, top, dmg) { if (y1 - y0 > 0.06) this.walls.push({ x0, x1, y0, y1, z0, z1, tint, top, dmg }); }

  // A roofless shell: four walls of 2 m bays (door, window, solid or collapsed), storeys of windows,
  // a broken top edge, optionally an inner wall with a door.
  building(r, { floors = 1, ruin = 0.4, partition = false, collapsed = false, hall = false, storeys = false }) {
    const rnd = this.rnd, tint = TINTS[Math.floor(rnd() * TINTS.length)];
    // most two- and three-storey buildings can be climbed: a first floor, a flat roof, two flights of stairs
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    if (!hall && !collapsed && floors >= 2 && Math.min(w, d) >= 8 && Math.max(w, d) >= 12 && rnd() < 0.8) { storeys = true; floors = 2; ruin = 0.1; partition = false; }
    const H = storeys ? 2 * FLOOR + 1.0 : floors * FLOOR + 0.4; // climbable: 1 m parapet around the roof
    this.rooms.push({ ...r, hall });
    const sides = [
      { axis: 'x', w: r.z1, a: r.x0, b: r.x1 }, { axis: 'x', w: r.z0, a: r.x0, b: r.x1 },
      { axis: 'z', w: r.x0, a: r.z0, b: r.z1 }, { axis: 'z', w: r.x1, a: r.z0, b: r.z1 },
    ];
    for (const s of sides) {
      const n = (s.b - s.a) / 2;
      s.bays = Array.from({ length: n }, () => ({ kind: rnd() < (hall ? 0.85 : 0.7) ? 'window' : 'solid', top: H }));
      // door count by length; never in a corner bay
      const want = hall ? 1 : n >= 6 ? (rnd() < 0.5 ? 2 : 1) : n >= 4 ? (rnd() < 0.6 ? 1 : 0) : 0;
      for (let k = 0; k < want; k++) s.bays[1 + Math.floor(rnd() * (n - 2))].kind = 'door';
      if (hall) { const g = 1 + Math.floor(rnd() * (n - 3)); s.bays[g].kind = s.bays[g + 1].kind = 'door'; } // 4 m gate
      s.storeys = storeys;
    }
    const alongZ = r.z1 - r.z0 >= r.x1 - r.x0;
    // every building gets at least two doors on different sides
    let doors = sides.filter((s) => s.bays.some((b) => b.kind === 'door')).length;
    for (const s of [...sides].sort(() => rnd() - 0.5)) {
      if (doors >= 2) break;
      if (s.bays.length < 3 || s.bays.some((b) => b.kind === 'door')) continue;
      s.bays[1 + Math.floor(rnd() * (s.bays.length - 2))].kind = 'door'; doors++;
    }
    if (storeys) {
      // no door into the side of the first flight of stairs: move it 8 m further along the wall
      const s = sides.find((q) => (alongZ ? q.axis === 'z' && q.w === r.x0 : q.axis === 'x' && q.w === r.z0));
      const L0 = alongZ ? r.z0 : r.x0;
      s.bays.forEach((b, k) => {
        const u = s.a + 2 * k;
        if (b.kind !== 'door' || u + 2 <= L0 + 1 || u >= L0 + 9) return;
        b.kind = 'window';
        if (k + 4 < s.bays.length - 1) s.bays[k + 4].kind = 'door';
      });
    }
    for (const s of sides) {
      const n = s.bays.length;
      // broken top edge: random drops, smoothed so the damage forms jagged slopes rather than noise
      const drop = s.bays.map(() => (rnd() < ruin ? rnd() * (storeys ? 0.7 : FLOOR * (collapsed ? 0.5 : 1.4)) : rnd() * 0.25));
      for (let k = 0; k < n; k++) {
        const d = Math.max(drop[k], 0.6 * Math.max(drop[k - 1] ?? 0, drop[k + 1] ?? 0));
        s.bays[k].top = collapsed ? 1 + rnd() * 1.6 : Math.max(1.2, H - d);
      }
      // collapsed stretch: a breach to jump through
      if (rnd() < (collapsed ? 0.9 : ruin * 0.6)) {
        const k = Math.floor(rnd() * n);
        if (s.bays[k].kind !== 'door') { s.bays[k].kind = 'breach'; s.bays[k].top = BREACH * (0.75 + rnd() * 0.3); }
      }
      for (let k = 0; k < n; k++) this.bay(s, k, tint, H, collapsed);
    }
    if (storeys) this.storeys(r, alongZ);
    if (partition && !collapsed && !storeys) {
      // inner wall across the shorter side, with a door in the middle
      const w = r.x1 - r.x0, d = r.z1 - r.z0;
      const s = w >= d ? { axis: 'z', w: Math.round((r.x0 + r.x1) / 4) * 2, a: r.z0, b: r.z1 } : { axis: 'x', w: Math.round((r.z0 + r.z1) / 4) * 2, a: r.x0, b: r.x1 };
      const n = (s.b - s.a) / 2;
      s.bays = Array.from({ length: n }, () => ({ kind: 'solid', top: H - rnd() * 2 }));
      s.bays[Math.floor(n / 2)].kind = 'door';
      if (n > 5) s.bays[1].kind = 'door';
      for (let k = 0; k < n; k++) this.bay(s, k, tint, H, false, true);
    }
  }

  // Floors of a climbable building, in a frame along its long side (u) and across it (v):
  // flight A climbs from the ground to the first floor along the v0 wall, flight B from there to the roof
  // along the v1 wall. Floors and roof are 2 m tiles on the wall grid; some tiles are missing (holes to drop
  // through), never next to the stairs.
  storeys(r, alongZ) {
    const rnd = this.rnd;
    const L0 = alongZ ? r.z0 : r.x0, L1 = alongZ ? r.z1 : r.x1, V0 = alongZ ? r.x0 : r.z0, V1 = alongZ ? r.x1 : r.z1;
    const rect = (u0, u1, v0, v1) => (alongZ ? { x0: v0, x1: v1, z0: u0, z1: u1 } : { x0: u0, x1: u1, z0: v0, z1: v1 });
    const axis = alongZ ? 'z' : 'x', grey = [0.66, 0.65, 0.63];
    const flights = [
      { ...rect(L0 + 2, L0 + 8, V0 + 0.3, V0 + 1.8), axis, ya: 0, yb: FLOOR, bottom: -0.3 },
      { ...rect(L1 - 8, L1 - 2, V1 - 1.8, V1 - 0.3), axis, ya: 2 * FLOOR, yb: FLOOR, bottom: FLOOR - 0.3 },
    ];
    for (const f of flights) {
      this.slabs.push(f);
      // visible steps (the physics is a smooth ramp)
      const n = 14, len = (alongZ ? f.z1 - f.z0 : f.x1 - f.x0) / n;
      for (let k = 0; k < n; k++) {
        const t = (k + 1) / n, top = f.ya + (f.yb - f.ya) * (f.ya < f.yb ? t : t - 1 / n);
        const s = rect((alongZ ? f.z0 : f.x0) + k * len, (alongZ ? f.z0 : f.x0) + (k + 1) * len, alongZ ? f.x0 : f.z0, alongZ ? f.x1 : f.z1);
        this.piece(s.x0, s.x1, f.bottom, top, s.z0, s.z1, grey, top, 0);
      }
    }
    for (const [lvl, holeV, h0, h1] of [[FLOOR, V0, L0, L0 + 8], [2 * FLOOR, V1 - 2, L1 - 8, L1]]) {
      for (let u = L0; u < L1; u += 2) for (let v = V0; v < V1; v += 2) {
        if (v === holeV && u >= h0 && u < h1) continue; // stairwell
        if (v !== V0 && v !== V1 - 2 && rnd() < (lvl === FLOOR ? 0.08 : 0.16)) continue; // broken tile
        const c = rect(Math.max(u, L0 + 0.25), Math.min(u + 2, L1 - 0.25), Math.max(v, V0 + 0.25), Math.min(v + 2, V1 - 0.25));
        this.slabs.push({ ...c, ya: lvl, yb: lvl, bottom: lvl - 0.3 });
        this.piece(c.x0, c.x1, lvl - 0.3, lvl, c.z0, c.z1, grey, lvl, 0);
      }
    }
    // low concrete blocks on the roof as cover
    for (let k = 0; k < 2; k++) {
      const u = L0 + 3 + rnd() * (L1 - L0 - 6), v = V0 + 2.5 + rnd() * (V1 - V0 - 5), along = rnd() < 0.5;
      const c = along ? rect(u - 0.9, u + 0.9, v - 0.3, v + 0.3) : rect(u - 0.3, u + 0.3, v - 0.9, v + 0.9);
      this.piece(c.x0, c.x1, 2 * FLOOR, 2 * FLOOR + 1.0, c.z0, c.z1, grey, 2 * FLOOR + 1.0, 0);
      for (let i = -1; i <= 1; i++) {
        const p = along ? rect(u + i * 0.6, u + i * 0.6, v, v) : rect(u, u, v + i * 0.6, v + i * 0.6);
        this.colliders.push({ x: p.x0, z: p.z0, r: 0.4, bottom: 2 * FLOOR, top: 2 * FLOOR + 1.0 });
      }
    }
  }

  // one 2 m bay of a wall: visual pieces plus colliders
  bay(s, k, tint, H, collapsed, inner = false) {
    const rnd = this.rnd, b = s.bays[k];
    const u0 = s.a + k * 2, top = b.top, dmg = Math.min(1, (H - top) / FLOOR);
    const put = (ua, ub, y0, y1) => {
      if (s.axis === 'x') this.piece(ua, ub, y0, y1, s.w - WALL_T / 2, s.w + WALL_T / 2, tint, top, dmg);
      else this.piece(s.w - WALL_T / 2, s.w + WALL_T / 2, y0, y1, ua, ub, tint, top, dmg);
    };
    const col = (u, bottom, t) => {
      if (t - bottom < 0.1) return;
      const p = s.axis === 'x' ? { x: u, z: s.w } : { x: s.w, z: u };
      this.colliders.push({ ...p, r: COL_R, bottom, top: t });
    };
    // openings of the upper storeys (window bands), ground floor depends on the bay kind
    // (climbable buildings: taller upper windows, so you can stand in them and jump out)
    const upper = [], st = s.storeys;
    for (let f = 1; f * FLOOR < top; f++) upper.push(st ? [f * FLOOR + 1.1, f * FLOOR + 2.7] : [f * FLOOR + 1.0, f * FLOOR + 2.5]);
    const solids = (open, t) => {
      const out = []; let y = -0.3;
      for (const [o0, o1] of open) { if (o0 >= t) break; if (o0 > y) out.push([y, o0]); y = Math.max(y, o1); }
      if (y < t && !open.some(([o0, o1]) => t > o0 && t <= o1)) out.push([y, t]);
      return out;
    };
    if (b.kind === 'door' || b.kind === 'breach') {
      if (b.kind === 'door') {
        this.doors.push(s.axis === 'x' ? { x: u0 + 1, z: s.w } : { x: s.w, z: u0 + 1 });
        for (const [y0, y1] of solids([[-1, LINTEL], ...upper], top)) {
          put(u0, u0 + 2, y0, y1);
          if (st) for (let i = 0; i < 5; i++) col(u0 + 0.2 + i * 0.4, Math.max(0, y0), y1);
        }
        if (!st) for (let i = 0; i < 5; i++) col(u0 + 0.2 + i * 0.4, LINTEL, top);
      } else {
        put(u0, u0 + 2, -0.3, top);
        for (let i = 0; i < 5; i++) col(u0 + 0.2 + i * 0.4, 0, top);
      }
      return;
    }
    // piers left and right run to the top (a little ragged), the middle holds the window
    const tl = top + (rnd() - 0.5) * 0.4, tr = top + (rnd() - 0.5) * 0.4;
    put(u0, u0 + 0.45, -0.3, tl); put(u0 + 1.55, u0 + 2, -0.3, tr);
    const tm = top + (rnd() - 0.5) * 0.5;
    const window = b.kind === 'window' && !inner;
    const open = window ? [[SILL, LINTEL], ...upper] : inner ? [] : upper;
    for (const [y0, y1] of solids(open, tm)) put(u0 + 0.45, u0 + 1.55, y0, y1);
    col(u0 + 0.2, 0, tl); col(u0 + 1.8, 0, tr);
    for (let i = 1; i <= 3; i++) {
      const u = u0 + 0.2 + i * 0.4;
      if (st) for (const [y0, y1] of solids(open, tm)) col(u, Math.max(0, y0), y1); // every storey has its own wall parts
      else if (window) { col(u, 0, Math.min(SILL, tm)); if (tm > LINTEL) col(u, LINTEL, tm); } else col(u, 0, tm);
    }
    if (collapsed && rnd() < 0.5) this.rocks.push({ x: s.axis === 'x' ? u0 + 1 : s.w + (rnd() - 0.5) * 3, z: s.axis === 'x' ? s.w + (rnd() - 0.5) * 3 : u0 + 1, s: 0.35 + rnd() * 0.4, a: rnd() * 6, solid: false });
  }

  // ---- ground ----
  blockAt(x, z) {
    const ci = this.cols.findIndex(([a, b]) => x >= a && x < b), ri = this.rows.findIndex(([a, b]) => z >= a && z < b);
    return ci < 0 || ri < 0 ? null : this.blocks[ri * 5 + ci];
  }

  roomAt(x, z) { return this.rooms.find((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) || null; }

  height(x, z, noise) {
    let h = 0.2 + noise.fbm(x * 0.05, z * 0.05, 3) * 0.25;
    for (const m of this.mounds) {
      const d = Math.hypot(x - m.x, z - m.z);
      if (d < m.r) h += m.h * smoothstep(m.r, 0, d) * (0.85 + noise.noise(x * 0.6, z * 0.6) * 0.3);
    }
    const edge = Math.max(Math.abs(x), Math.abs(z));
    h += 2.5 * smoothstep(61, 66, edge) + 6 * smoothstep(66, 70, edge);
    return h;
  }

  // splat weights: grass = weeds, dirt = dust and rubble, sand = asphalt and paving, rock = steep rubble
  splat(x, z, slope, noise) {
    const b = this.blockAt(x, z), v = noise.fbm(x * 0.09, z * 0.09, 3);
    const rock = smoothstep(0.35, 0.7, slope);
    let weeds = smoothstep(0.32, 0.55, v) * 0.35, dust = smoothstep(0.1, 0.4, -v) * 0.5;
    if (b?.type === 'park' && !this.roomAt(x, z)) weeds = 0.85 + v * 0.3;
    if (this.roomAt(x, z)) { dust = Math.max(dust, 0.6); weeds *= 0.5; }
    for (const m of this.mounds) if (Math.hypot(x - m.x, z - m.z) < m.r) dust = Math.max(dust, 0.8);
    const rest = 1 - rock;
    const g = rest * Math.min(1, weeds), d = rest * (1 - g / Math.max(rest, 1e-3)) * Math.min(1, dust);
    return [g, d, Math.max(0, rest - g - d), rock];
  }

  // brightness of the ground: sidewalks and floors are lighter concrete than the asphalt
  tint(x, z) {
    const b = this.blockAt(x, z);
    if (!b) return 0.9;
    if (this.roomAt(x, z)) return 1.25;
    if (b.type === 'park') return 1;
    const a = this.inner(b);
    return x < a.x0 || x > a.x1 || z < a.z0 || z > a.z1 ? 1.5 : 1.2; // sidewalk / paved block
  }

  // how interesting a spot is for the hidden flag (inside ruins first, then parks and lots, then streets)
  interest(x, z) {
    const r = this.roomAt(x, z);
    if (r) return r.hall ? 3 : 2;
    const b = this.blockAt(x, z);
    return b && b.type !== 'plaza' ? 1 : 0;
  }
}

// ---------- geometry ----------
// Axis-aligned boxes with world-space UVs (no stretching) and per-vertex colour; no bottom faces.
export function boxGeometry(list, uvScale = [0.25, 0.25], color) {
  const pos = [], nrm = [], uv = [], col = [];
  const [su, sv] = uvScale;
  for (const w of list) {
    const { x0, x1, y0, y1, z0, z1 } = w;
    const P = (x, y, z) => [x, y, z];
    const c = (p, n) => color(p, n, w);
    const q = (a, b, cc, d, n, f) => {
      for (const p of [a, b, cc, a, cc, d]) {
        pos.push(p[0], p[1], p[2]); nrm.push(n[0], n[1], n[2]);
        const [u, v] = f(p); uv.push(u * su, v * sv);
        const k = c(p, n); col.push(k[0], k[1], k[2]);
      }
    };
    q(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), [0, 0, 1], (p) => [p[0], p[1]]);
    q(P(x1, y0, z0), P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0), [0, 0, -1], (p) => [-p[0], p[1]]);
    q(P(x1, y0, z1), P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), [1, 0, 0], (p) => [-p[2], p[1]]);
    q(P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0), [-1, 0, 0], (p) => [p[2], p[1]]);
    q(P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), P(x0, y1, z0), [0, 1, 0], (p) => [p[0], p[2]]);
    // underside only for raised boxes (floors, stairs, lintels, wall parts above windows): without it you
    // look straight through them from below; boxes standing on the ground skip it
    if (w.under) q(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), [0, -1, 0], (p) => [p[0], p[2]]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

export { FLOOR, EDGE };

// Hidden flag spots for this map: open spots (no wall within ~2 m) whose walking distance from both spawns
// differs by at most 4 % (or 2 m; up to 8 % if that finds too few), at least 38 m away, spread out, ruins preferred.
// Deterministic, so every client in a room gets the same list and only the index has to be shared.
export function flagSpots(terrain, nav) {
  const C = terrain.city, N = Math.round(Math.sqrt(nav.open.length));
  const [da, db] = C.spawns.map((s) => nav.distanceField(s.x, s.z));
  let out = [];
  for (const tol of [0.04, 0.06, 0.08]) {
    const rnd = mulberry32(terrain.seed * 5 + 1), cand = [];
    for (let i = 1; i < N - 1; i++) for (let j = 1; j < N - 1; j++) {
      const k = i * N + j, a = da[k], b = db[k], avg = (a + b) / 2;
      if (!Number.isFinite(a) || !Number.isFinite(b) || avg < 38 || Math.abs(a - b) > Math.max(2, avg * tol)) continue;
      if (!nav.open[k - 1] || !nav.open[k + 1] || !nav.open[k - N] || !nav.open[k + N]) continue; // not hugging a wall
      const { x, z } = nav.center(i, j);
      cand.push({ x, z, da: a, db: b, score: C.interest(x, z) + rnd() * 1.5 });
    }
    cand.sort((p, q) => q.score - p.score);
    out = [];
    for (const c of cand) {
      if (out.every((o) => Math.hypot(o.x - c.x, o.z - c.z) > 18)) out.push(c);
      if (out.length >= 6) break;
    }
    if (out.length >= 5) break;
  }
  return out;
}
