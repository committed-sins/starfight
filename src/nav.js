// Coarse navigation grid with slope-aware A* for the bots.
import { HALF, PLAY_LIMIT, MAX_GRADE } from './terrain.js';

export const CELL = 2;
export const N = (HALF * 2) / CELL;

export class NavGrid {
  constructor(terrain) {
    this.t = terrain;
    this.h = new Float32Array(N * N);
    this.open = new Uint8Array(N * N);
    this.water = new Uint8Array(N * N);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const { x, z } = this.center(i, j);
      const k = i * N + j;
      this.h[k] = terrain.heightAt(x, z);
      this.water[k] = terrain.isWater(x, z) ? 1 : 0;
      this.open[k] = this.isOpen(x, z) ? 1 : 0;
    }
  }

  isOpen(x, z) {
    if (Math.max(Math.abs(x), Math.abs(z)) >= PLAY_LIMIT - 1) return false;
    // raised colliders (lintels above doors and windows) are walked under
    for (const c of this.t.collidersAround(x, z, this.near ||= [])) if (!c.raised && (c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + 0.9) ** 2) return false;
    return true;
  }

  // re-check cells around a spot after an obstacle appeared or was destroyed
  refreshArea(x, z, r) {
    const [i0, j0] = this.cellOf(x - r - 2, z - r - 2), [i1, j1] = this.cellOf(x + r + 2, z + r + 2);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const c = this.center(i, j);
      this.open[i * N + j] = this.isOpen(c.x, c.z) ? 1 : 0;
    }
  }

  center(i, j) { return { x: -HALF + CELL * (j + 0.5), z: -HALF + CELL * (i + 0.5) }; }
  cellOf(x, z) {
    const j = Math.min(N - 1, Math.max(0, Math.floor((x + HALF) / CELL)));
    const i = Math.min(N - 1, Math.max(0, Math.floor((z + HALF) / CELL)));
    return [i, j];
  }

  nearestOpen(i, j) {
    if (this.open[i * N + j]) return [i, j];
    for (let r = 1; r < 6; r++) for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) {
      const a = i + di, b = j + dj;
      if (a >= 0 && b >= 0 && a < N && b < N && this.open[a * N + b]) return [a, b];
    }
    return [i, j];
  }

  canStep(k1, k2, dist) {
    const g = Math.abs(this.h[k2] - this.h[k1]) / dist;
    return g <= MAX_GRADE * 0.85;
  }

  // Walking distance in metres from (x, z) to every cell (Infinity where unreachable), e.g. to check that
  // a spot is equally far from both spawns.
  distanceField(x, z) {
    const [si, sj] = this.nearestOpen(...this.cellOf(x, z));
    const dist = new Float32Array(N * N).fill(Infinity);
    const heap = new MinHeap();
    dist[si * N + sj] = 0; heap.push(si * N + sj, 0);
    while (heap.size) {
      const cur = heap.pop(), ci = (cur / N) | 0, cj = cur % N;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = ni * N + nj;
        if (!this.open[nk]) continue;
        if (di && dj && (!this.open[ci * N + nj] || !this.open[ni * N + cj])) continue;
        const d = (di && dj ? 1.414 : 1) * CELL;
        if (!this.canStep(cur, nk, d)) continue;
        if (dist[cur] + d < dist[nk]) { dist[nk] = dist[cur] + d; heap.push(nk, dist[nk]); }
      }
    }
    return dist;
  }

  // Returns array of {x,z} waypoints, or null.
  findPath(sx, sz, gx, gz) {
    let [si, sj] = this.nearestOpen(...this.cellOf(sx, sz));
    let [gi, gj] = this.nearestOpen(...this.cellOf(gx, gz));
    const start = si * N + sj, goal = gi * N + gj;
    const g = new Float32Array(N * N).fill(Infinity);
    const came = new Int32Array(N * N).fill(-1);
    const closed = new Uint8Array(N * N);
    const heap = new MinHeap();
    g[start] = 0;
    heap.push(start, 0);
    let iter = 0;
    while (heap.size && iter++ < 12000) {
      const cur = heap.pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const ci = (cur / N) | 0, cj = cur % N;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = ni * N + nj;
        if (!this.open[nk] || closed[nk]) continue;
        if (di && dj && (!this.open[ci * N + nj] || !this.open[ni * N + cj])) continue;
        const d = (di && dj ? 1.414 : 1) * CELL;
        if (!this.canStep(cur, nk, d)) continue;
        const rise = Math.max(0, this.h[nk] - this.h[cur]) / d;
        const cost = d * (1 + rise * 2) * (this.water[nk] ? 2 : 1);
        const ng = g[cur] + cost;
        if (ng < g[nk]) {
          g[nk] = ng; came[nk] = cur;
          const hi = Math.abs(ni - gi), hj = Math.abs(nj - gj);
          heap.push(nk, ng + CELL * (Math.max(hi, hj) + 0.414 * Math.min(hi, hj)));
        }
      }
    }
    if (came[goal] === -1 && goal !== start) return null;
    const path = [];
    for (let k = goal; k !== -1 && k !== start; k = came[k]) {
      const c = this.center((k / N) | 0, k % N);
      path.push(c);
    }
    path.reverse();
    return path;
  }
}

class MinHeap {
  constructor() { this.k = []; this.p = []; }
  get size() { return this.k.length; }
  push(key, pri) {
    const k = this.k, p = this.p;
    let i = k.length; k.push(key); p.push(pri);
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (p[par] <= p[i]) break;
      [k[par], k[i]] = [k[i], k[par]]; [p[par], p[i]] = [p[i], p[par]]; i = par;
    }
  }
  pop() {
    const k = this.k, p = this.p;
    const top = k[0];
    const lk = k.pop(), lp = p.pop();
    if (k.length) {
      k[0] = lk; p[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < k.length && p[l] < p[m]) m = l;
        if (r < k.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [p[m], p[i]] = [p[i], p[m]]; i = m;
      }
    }
    return top;
  }
}
