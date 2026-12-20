// Thin WebSocket client for multiplayer rooms (see tools/serve.mjs).
export class Net {
  constructor(room, name, loadout, onMessage, onClose) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws?room=${encodeURIComponent(room)}&name=${encodeURIComponent(name)}`;
    this.ws = new WebSocket(url);
    this.id = null; this.host = null; this.room = room; this.peers = [];
    this.onMessage = onMessage;
    this.ws.onopen = () => this.send({ t: 'hello', name, loadout });
    this.ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'welcome') { this.id = m.id; this.host = m.host; this.room = m.room; }
      if (m.t === 'peers') { this.peers = m.peers; this.host = m.host; }
      this.onMessage(m);
    };
    this.ws.onclose = () => onClose?.();
    this.ws.onerror = () => onClose?.();
  }
  get isHost() { return this.id !== null && this.id === this.host; }
  get open() { return this.ws.readyState === 1; }
  send(obj) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  close() { this.ws.onclose = null; this.ws.close(); }
}
