// Starfight server without dependencies: static files + WebSocket relay for multiplayer rooms.
//   npm start            -> http://localhost:5173
//   npm run start:lan    -> also reachable from phones in the same network
// The game simulation runs in the browsers; the first player in a room is the host
// (runs bots, zone and score). The server only relays messages inside a room.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { networkInterfaces } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';

const root = join(import.meta.dirname, '..');
const port = Number(process.env.PORT) || 5173;
const host = process.argv.includes('--host') || process.env.HOST === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (path === '' || path.endsWith('/')) path += 'index.html';
  if (path.split(/[/\\]/).includes('..')) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
});

// ---------------- minimal WebSocket (RFC 6455) ----------------
const rooms = new Map(); // code -> { clients: Map<id, client>, host: id }

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key) { socket.destroy(); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const code = (url.searchParams.get('room') || 'LOBBY').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'LOBBY';
  const name = (url.searchParams.get('name') || 'Spieler').slice(0, 16);
  const client = { id: randomUUID().slice(0, 8), name, socket, buf: Buffer.alloc(0), alive: true, loadout: null };
  let room = rooms.get(code);
  if (!room) { room = { clients: new Map(), host: null }; rooms.set(code, room); }
  if (room.clients.size >= 6) { send(client, { t: 'full' }); socket.end(); return; }
  room.clients.set(client.id, client);
  if (!room.host) room.host = client.id;
  send(client, { t: 'welcome', id: client.id, host: room.host, room: code });
  announce(room);

  socket.on('data', (chunk) => {
    client.buf = Buffer.concat([client.buf, chunk]);
    for (;;) {
      const frame = parseFrame(client.buf);
      if (!frame) break;
      client.buf = client.buf.subarray(frame.length);
      if (frame.opcode === 8) { socket.end(); return; }
      if (frame.opcode === 9) { socket.write(encode(frame.payload, 10)); continue; }
      if (frame.opcode !== 1) continue;
      let msg;
      try { msg = JSON.parse(frame.payload.toString('utf8')); } catch { continue; }
      if (msg.t === 'hello') { client.loadout = msg.loadout; client.name = String(msg.name || client.name).slice(0, 16); announce(room); continue; }
      msg.from = client.id;
      const out = JSON.stringify(msg);
      for (const c of room.clients.values()) if (c !== client && (!msg.to || msg.to === c.id)) sendRaw(c, out);
    }
  });
  const leave = () => {
    if (!room.clients.delete(client.id)) return;
    if (room.clients.size === 0) { rooms.delete(code); return; }
    if (room.host === client.id) room.host = room.clients.keys().next().value;
    announce(room);
  };
  socket.on('close', leave);
  socket.on('error', leave);
});

function announce(room) {
  const peers = [...room.clients.values()].map((c) => ({ id: c.id, name: c.name, loadout: c.loadout }));
  for (const c of room.clients.values()) send(c, { t: 'peers', peers, host: room.host });
}
function send(c, obj) { sendRaw(c, JSON.stringify(obj)); }
function sendRaw(c, str) { if (!c.socket.destroyed) c.socket.write(encode(Buffer.from(str, 'utf8'), 1)); }

function encode(payload, opcode) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

function parseFrame(buf) {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f, masked = buf[1] & 0x80;
  let len = buf[1] & 0x7f, off = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); off = 4; }
  else if (len === 127) { if (buf.length < 10) return null; len = Number(buf.readBigUInt64BE(2)); off = 10; }
  const maskOff = off; if (masked) off += 4;
  if (buf.length < off + len) return null;
  const payload = Buffer.from(buf.subarray(off, off + len));
  if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskOff + (i & 3)];
  return { opcode, payload, length: off + len };
}

server.listen(port, host, () => {
  console.log(`Starfight läuft auf http://localhost:${port}`);
  if (host === '0.0.0.0') for (const ifs of Object.values(networkInterfaces())) for (const i of ifs || [])
    if (i.family === 'IPv4' && !i.internal) console.log(`  im WLAN: http://${i.address}:${port}`);
});
