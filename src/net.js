// Thin WebSocket client for multiplayer rooms (see tools/serve.mjs).
import { visitId, reportLost } from './presence.js';

export class Net {
  // measure: () => ({ fps }) of this device, sent to the server log together with the round-trip time
  constructor(room, name, loadout, onMessage, onClose, measure) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws?room=${encodeURIComponent(room)}&name=${encodeURIComponent(name)}`;
    this.ws = new WebSocket(url);
    this.id = null; this.host = null; this.room = room; this.peers = [];
    this.onMessage = onMessage;
    this.boot = null; this.rtt = null; this.fps = null; this.measure = measure;
    this.onVisibility = () => this.report();
    this.ws.onopen = () => {
      this.send({ t: 'hello', name, loadout, visit: visitId() });
      this.timer = setInterval(() => this.report(), 5000);
      document.addEventListener('visibilitychange', this.onVisibility);
    };
    this.ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') { this.rtt = Math.round(performance.now() - m.c); return; }
      if (m.t === 'welcome') { this.boot = m.boot; this.id = m.id; this.host = m.host; this.room = m.room; }
      if (m.t === 'peers') { this.peers = m.peers; this.host = m.host; }
      this.onMessage(m);
    };
    this.ws.onclose = (e) => {
      this.stop();
      if (this.boot) reportLost({ boot: this.boot, code: e.code, rtt: this.rtt, fps: this.fps });
      onClose?.();
    };
    // no onerror: a failed or broken connection always fires close as well
  }
  get isHost() { return this.id !== null && this.id === this.host; }
  get open() { return this.ws.readyState === 1; }
  send(obj) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  report() {
    this.fps = this.measure?.().fps ?? null;
    this.send({ t: 'stats', c: performance.now(), rtt: this.rtt, fps: this.fps, hidden: document.hidden });
  }
  stop() { clearInterval(this.timer); document.removeEventListener('visibilitychange', this.onVisibility); }
  close() { this.stop(); this.ws.onclose = null; this.ws.close(); }
}
