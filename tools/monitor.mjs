// Server log for operators: how many different players are online, how healthy the server is, and why
// connections ended. Writes one line per event to stdout (`docker logs highground`), key=value.
// Privacy: players are counted by a random id that changes daily. Ids stay in memory; the log never
// contains ids, names, room codes or addresses.
import { readFileSync } from 'node:fs';
import { getHeapStatistics } from 'node:v8';

const TICK_MS = 100;            // event loop probe
const SAMPLE_MS = 5000;         // CPU and memory probe
const STATS_MS = 60000;         // one [stats] line per minute while someone is online
const PRESENCE_MS = 150000;     // a page reports every 60 s; two missed reports = gone
const BLAME_MS = 15000;         // a connection lost this soon after a shortage is blamed on it
const MAX_IDS = 5000;           // memory bound against made-up ids
const LIMIT = { late: 250, throttled: 20, mem: 90, rtt: 250, fps: 25 };

const ID = /^[a-f0-9]{16}$/;
const clean = (v) => String(v).replace(/[^\w.:%/+-]/g, '_').slice(0, 40);
const num = (v, max) => (Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v)) : null);

function read(path) { try { return readFileSync(path, 'utf8'); } catch { return ''; } }
// time the container was held back by its CPU limit (cgroup v2; 0 where that is not available)
const throttledMs = () => (Number(/^throttled_usec (\d+)/m.exec(read('/sys/fs/cgroup/cpu.stat'))?.[1]) || 0) / 1000;
const memLimit = Number(read('/sys/fs/cgroup/memory.max')) || 0; // "max" (no limit) -> NaN -> 0

export class Monitor {
  // clients: () => iterable of open WebSocket clients, roomCount: () => number
  constructor({ clients, roomCount, boot, timeZone, log = console.log }) {
    Object.assign(this, { clients, roomCount, boot, log });
    this.dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone });
    this.pages = new Map();     // id -> time of the last presence report
    this.day = ''; this.today = new Set(); this.peak = 0;
    this.pressure = null;       // last shortage: { t, why }
    this.lagLogged = 0;
    this.late = 0; this.cpu = 0; this.throttled = 0; this.mem = 0;
    this.max = { late: 0, cpu: 0, throttled: 0 };
  }

  start() {
    let last = performance.now();
    setInterval(() => {
      const now = performance.now(), late = now - last - TICK_MS;
      last = now;
      this.late = late;
      this.max.late = Math.max(this.max.late, late);
      if (late > LIMIT.late) this.shortage(`stalled_${Math.round(late)}ms`);
    }, TICK_MS).unref();

    let cpu = process.cpuUsage(), thr = throttledMs(), t = performance.now();
    setInterval(() => {
      const now = performance.now(), ms = now - t, used = process.cpuUsage(cpu), th = throttledMs();
      this.cpu = (used.user + used.system) / 10 / ms;        // % of one core
      this.throttled = Math.min(100, (th - thr) / ms * 100); // % of the time
      cpu = process.cpuUsage(); thr = th; t = now;
      const m = process.memoryUsage();
      this.mem = Math.max(memLimit ? m.rss / memLimit : 0, m.heapUsed / getHeapStatistics().heap_size_limit) * 100;
      this.max.cpu = Math.max(this.max.cpu, this.cpu);
      this.max.throttled = Math.max(this.max.throttled, this.throttled);
      if (this.throttled > LIMIT.throttled) this.shortage(`cpu_limit_${Math.round(this.throttled)}%`);
      if (this.mem > LIMIT.mem) this.shortage(`memory_${Math.round(this.mem)}%`);
      this.count();
    }, SAMPLE_MS).unref();
    setInterval(() => this.stats(), STATS_MS).unref();
  }

  line(tag, fields) {
    this.log(`${new Date().toISOString()} [${tag}] ` + Object.entries(fields)
      .filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k}=${clean(v)}`).join(' '));
  }

  // ---------------- players ----------------
  seen(id) {
    const day = this.dayFormat.format(new Date());
    if (day !== this.day) { this.day = day; this.today.clear(); this.peak = 0; }
    if (this.today.size < MAX_IDS) this.today.add(id);
  }
  // an open page says "still here"; returns false for nonsense
  presence(body) {
    if (!body || !ID.test(body.id)) return false;
    if (this.pages.has(body.id) || this.pages.size < MAX_IDS) this.pages.set(body.id, Date.now());
    this.seen(body.id);
    this.count();
    if (body.lost && typeof body.lost === 'object') this.lostReport(body.lost);
    return true;
  }
  // the client's view of a lost connection; only news if this process was not there to log it itself
  lostReport(l) {
    if (typeof l.boot !== 'string' || l.boot === this.boot) return;
    const planned = l.code === 1012; // close code of a graceful stop, e.g. an update
    this.line('disconnect', { cause: planned ? 'server-restart' : 'server-crash', detail: 'reported_by_player', code: num(l.code, 4999), rtt: num(l.rtt, 60000), fps: num(l.fps, 500) });
  }
  // number of different players right now: pages that reported lately plus everyone in a room
  count() {
    const now = Date.now(), ids = new Set();
    for (const [id, t] of this.pages) if (now - t > PRESENCE_MS) this.pages.delete(id); else ids.add(id);
    let inRooms = 0;
    for (const c of this.clients()) {
      inRooms++;
      if (c.player || now - c.since > 5000) ids.add(c.player || c.id); // the id arrives right after connecting
    }
    this.peak = Math.max(this.peak, ids.size);
    return { online: ids.size, inRooms };
  }

  // ---------------- connections ----------------
  hello(client, id) {
    if (!ID.test(id)) return;
    client.player = id;
    this.seen(id);
    this.count();
  }
  // measured by the player's device every few seconds
  clientStats(client, m) {
    client.rtt = num(m.rtt, 60000); client.fps = num(m.fps, 500); client.hidden = !!m.hidden;
  }
  shortage(why) {
    const now = Date.now();
    this.pressure = { t: now, why };
    if (now - this.lagLogged < 30000) return;
    this.lagLogged = now;
    const { online, inRooms } = this.count();
    this.line('overload', { why, online, inRooms, ...this.load() });
  }
  load() {
    return { cpu: `${Math.round(this.cpu)}%`, throttled: `${Math.round(this.throttled)}%`, mem: `${Math.round(this.mem)}%` };
  }
  // how: what the socket saw ('left' | 'timeout' | 'dropped' | 'flood' | 'shutdown')
  disconnect(client, how, detail) {
    let cause = how, why = detail;
    if (how === 'dropped' || how === 'timeout') {
      if (this.pressure && Date.now() - this.pressure.t < BLAME_MS) { cause = 'server-overload'; why = this.pressure.why; }
      else if (client.hidden) cause = 'app-in-background';
      else cause = 'player-network';
    }
    this.line('disconnect', {
      cause, detail: why, after: `${Math.round((Date.now() - client.since) / 1000)}s`, host: client.isHost ? 'yes' : 'no',
      rtt: client.rtt, fps: client.fps, skipped: client.skipped || null, ...this.load(),
    });
  }
  refused(reason) { this.line('refused', { reason, ...this.count() }); }

  stats() {
    const { online, inRooms } = this.count();
    const max = this.max;
    this.max = { late: 0, cpu: 0, throttled: 0 };
    if (!online) return;
    let rtt = null, slowPhones = 0, slowHosts = 0, slowNet = 0;
    for (const c of this.clients()) {
      if (c.hidden) continue;
      if (c.rtt !== null) rtt = Math.max(rtt ?? 0, c.rtt);
      // a device that hardly draws also answers late, so its round-trip time says nothing about the network
      if (c.fps !== null && c.fps < LIMIT.fps) { slowPhones++; if (c.isHost) slowHosts++; }
      else if (c.rtt > LIMIT.rtt) slowNet++;
    }
    this.line('stats', {
      online, inRooms, rooms: this.roomCount(), peakToday: this.peak, playersToday: this.today.size,
      cpuMax: `${Math.round(max.cpu)}%`, throttledMax: `${Math.round(max.throttled)}%`, mem: `${Math.round(this.mem)}%`, stallMax: `${Math.max(0, Math.round(max.late))}ms`,
      rttMax: rtt, slowNet, slowPhones, slowHosts,
    });
  }
}
