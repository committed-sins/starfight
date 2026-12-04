// Starfight server without dependencies: static files + WebSocket relay for multiplayer rooms.
//   npm start            -> http://localhost:5173
//   npm run start:lan    -> also reachable from phones in the same network
// Public deployments (see deploy/) run it in a container behind a reverse proxy. Limits below keep
// a misbehaving or malicious client from using more than a small, fixed amount of memory and CPU.
// The game simulation runs in the browsers; the first player in a room is the host
// (runs bots, zone and score). The server only relays messages inside a room.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { networkInterfaces } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { checkCode, MIN_SECRET, TIME_ZONE } from './weekcode.mjs';

const root = join(import.meta.dirname, '..');
// shown in the start menu; the container sets STARFIGHT_VERSION to the release tag
const version = process.env.STARFIGHT_VERSION
  || JSON.parse(await readFile(join(root, 'package.json'), 'utf8').catch(() => '{}')).version || 'dev';
const port = Number(process.env.PORT) || 5173;
const host = process.argv.includes('--host') || process.env.HOST === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
const LIMITS = {
  maxClients: Number(process.env.MAX_CLIENTS) || 120,   // open WebSocket connections in total
  maxRooms: Number(process.env.MAX_ROOMS) || 40,
  roomSize: 6,
  maxFrame: 64 * 1024,                                 // bytes per WebSocket message
  msgPerSec: 120,                                      // per client (state updates run at 20 Hz)
  idleMs: 45000,                                       // drop silent connections
};
// Weekly test code (unlocks everything for testing). Off unless the secret is set; it never leaves the server.
const testSecret = process.env.STARFIGHT_TEST_SECRET || '';
const testZone = process.env.STARFIGHT_TEST_TZ || TIME_ZONE;
if (testSecret && testSecret.length < MIN_SECRET) console.warn(`STARFIGHT_TEST_SECRET is shorter than ${MIN_SECRET} characters: test codes stay off.`);
const testOn = testSecret.length >= MIN_SECRET;
const TEST_LIMIT = { perIp: 10, global: 120, windowMs: 10 * 60 * 1000, maxIps: 2000 };
const testTries = new Map(); // ip -> { n, t }
let testGlobal = { n: 0, t: 0 };

// only these paths are served; everything else (tools, docs, dotfiles) is 404
const PUBLIC = /^(index\.html|manifest\.webmanifest|src\/[\w.-]+\.(js|css)|vendor\/[\w./-]+\.js)$/;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (path === '' || path.endsWith('/')) path += 'index.html';
  if (path.split(/[/\\]/).includes('..')) { res.writeHead(403).end(); return; }
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return; }
  if (url.pathname === '/testcode') { testCode(req, res); return; }
  if (url.pathname === '/version') { res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-cache' }).end(version); return; }
  path = path.replace(/\\/g, '/');
  if (!PUBLIC.test(path)) { res.writeHead(404).end('not found'); return; }
  try {
    const data = await readFile(join(root, path));
    res.writeHead(200, {
      'content-type': types[extname(path)] || 'application/octet-stream', 'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
});

// POST /testcode with the code as body -> 200 { ok, week, until } | 403 wrong | 429 too many tries | 503 not set up
function testCode(req, res) {
  const reply = (status, obj) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(obj));
  if (req.method !== 'POST') { reply(405, { ok: false }); return; }
  if (!testOn) { reply(503, { ok: false, reason: 'off' }); req.resume(); return; }
  const now = Date.now();
  // behind the reverse proxy the client address is the last X-Forwarded-For entry the proxy appended
  const peer = req.socket.remoteAddress || '';
  const proxied = /^(::1|127\.|::ffff:127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::ffff:(10|172|192)\.)/.test(peer);
  const ip = (proxied && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || peer;
  if (now - testGlobal.t > TEST_LIMIT.windowMs) testGlobal = { n: 0, t: now };
  if (testTries.size > TEST_LIMIT.maxIps) testTries.clear();
  let e = testTries.get(ip);
  if (!e || now - e.t > TEST_LIMIT.windowMs) { e = { n: 0, t: now }; testTries.set(ip, e); }
  if (e.n >= TEST_LIMIT.perIp || testGlobal.n >= TEST_LIMIT.global) { reply(429, { ok: false, reason: 'wait' }); req.resume(); return; }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { body += c; if (body.length > 64) req.destroy(); });
  req.on('end', () => {
    const week = checkCode(testSecret, body, new Date(), testZone);
    if (!week) { e.n++; testGlobal.n++; reply(403, { ok: false, reason: 'wrong' }); return; }
    reply(200, { ok: true, week: week.id, until: week.sunday.toISOString().slice(0, 10) });
  });
}
setInterval(() => { const now = Date.now(); for (const [ip, e] of testTries) if (now - e.t > TEST_LIMIT.windowMs) testTries.delete(ip); }, 60000).unref();

// ---------------- minimal WebSocket (RFC 6455) ----------------
const rooms = new Map(); // code -> { clients: Map<id, client>, host: id }
let clientCount = 0;

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key) { socket.destroy(); return; }
  if (clientCount >= LIMITS.maxClients) { socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const code = (url.searchParams.get('room') || 'LOBBY').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'LOBBY';
  const name = (url.searchParams.get('name') || 'Spieler').slice(0, 16);
  const client = { id: randomUUID().slice(0, 8), name, socket, buf: Buffer.alloc(0), alive: true, loadout: null, msgs: 0, msgT: Date.now() };
  let room = rooms.get(code);
  if (!room && rooms.size >= LIMITS.maxRooms) { send(client, { t: 'full' }); socket.end(); return; }
  if (!room) { room = { clients: new Map(), host: null }; rooms.set(code, room); }
  if (room.clients.size >= LIMITS.roomSize) { send(client, { t: 'full' }); socket.end(); return; }
  room.clients.set(client.id, client);
  clientCount++;
  socket.setTimeout(LIMITS.idleMs, () => socket.destroy());
  if (!room.host) room.host = client.id;
  send(client, { t: 'welcome', id: client.id, host: room.host, room: code });
  announce(room);

  socket.on('data', (chunk) => {
    client.buf = Buffer.concat([client.buf, chunk]);
    if (client.buf.length > LIMITS.maxFrame + 16) { socket.destroy(); return; }
    for (;;) {
      const frame = parseFrame(client.buf);
      if (!frame) break;
      if (frame.tooBig) { socket.destroy(); return; }
      const now = Date.now();
      if (now - client.msgT > 1000) { client.msgT = now; client.msgs = 0; }
      if (++client.msgs > LIMITS.msgPerSec) continue; // drop floods silently
      client.buf = client.buf.subarray(frame.length);
      if (frame.opcode === 8) { socket.end(); return; }
      if (frame.opcode === 9) { socket.write(encode(frame.payload, 10)); continue; }
      if (frame.opcode !== 1) continue;
      let msg;
      try { msg = JSON.parse(frame.payload.toString('utf8')); } catch { continue; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) continue;
      if (msg.t === 'hello') { client.loadout = msg.loadout; client.name = String(msg.name || client.name).slice(0, 16); announce(room); continue; }
      msg.from = client.id;
      const out = JSON.stringify(msg);
      for (const c of room.clients.values()) if (c !== client && (!msg.to || msg.to === c.id)) sendRaw(c, out);
    }
  });
  const leave = () => {
    if (!room.clients.delete(client.id)) return;
    clientCount--;
    if (room.clients.size === 0) { rooms.delete(code); return; }
    if (room.host === client.id) room.host = room.clients.keys().next().value;
    announce(room);
  };
  socket.on('close', leave);
  socket.on('error', () => { leave(); socket.destroy(); });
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
  if (len > LIMITS.maxFrame) return { tooBig: true };
  const maskOff = off; if (masked) off += 4;
  if (buf.length < off + len) return null;
  const payload = Buffer.from(buf.subarray(off, off + len));
  if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskOff + (i & 3)];
  return { opcode, payload, length: off + len };
}

// keep-alive: browsers answer ping frames automatically, which also keeps proxies from closing idle sockets
setInterval(() => {
  const ping = encode(Buffer.alloc(0), 9);
  for (const r of rooms.values()) for (const c of r.clients.values()) if (!c.socket.destroyed) c.socket.write(ping);
}, 20000).unref();

// graceful stop for `docker stop`
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  for (const r of rooms.values()) for (const c of r.clients.values()) c.socket.destroy();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
});

server.listen(port, host, () => {
  console.log(`Starfight läuft auf http://localhost:${port}`);
  if (testOn) console.log('  Testcodes: an');
  if (host === '0.0.0.0') for (const ifs of Object.values(networkInterfaces())) for (const i of ifs || [])
    if (i.family === 'IPv4' && !i.internal) console.log(`  im WLAN: http://${i.address}:${port}`);
});
