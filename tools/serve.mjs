// Highground server without dependencies: static files + WebSocket relay for multiplayer rooms.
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
import { Monitor } from './monitor.mjs';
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
  msgPerSec: 120,                                      // per client on average (state updates run at 20 Hz)
  msgBurst: 600,                                       // a phone that was offline for a moment sends its backlog at once
  maxBacklog: 128 * 1024,                              // unsent bytes per client; above that, outdated positions are skipped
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
  let url, path;
  try {
    url = new URL(req.url, 'http://x');
    path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  } catch { res.writeHead(400).end(); return; } // malformed address
  if (path === '' || path.endsWith('/')) path += 'index.html';
  if (path.split(/[/\\]/).includes('..')) { res.writeHead(403).end(); return; }
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return; }
  if (url.pathname === '/testcode') { testCode(req, res); return; }
  if (url.pathname === '/presence') { presence(req, res); return; }
  // readable from other addresses: the old address asks the new one whether players can move there (src/transfer.js)
  if (url.pathname === '/version') { res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' }).end(version); return; }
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

// POST /presence: an open page reports every minute so the log can count players (see monitor.mjs)
let presenceN = 0;
setInterval(() => { presenceN = 0; }, 10000).unref();
function presence(req, res) {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  if (++presenceN > 500) { res.writeHead(429).end(); req.resume(); return; }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { body += c; if (body.length > 512) req.destroy(); });
  req.on('end', () => {
    let ok = false;
    try { ok = monitor.presence(JSON.parse(body)); } catch { /* not JSON */ }
    res.writeHead(ok ? 204 : 400).end();
  });
}

// ---------------- minimal WebSocket (RFC 6455) ----------------
const rooms = new Map(); // code -> { clients: Map<id, client>, host: id }
let clientCount = 0;
const boot = randomUUID().slice(0, 8); // tells players' devices whether the server restarted
function* allClients() { for (const r of rooms.values()) yield* r.clients.values(); }
const monitor = new Monitor({ clients: allClients, roomCount: () => rooms.size, boot, timeZone: testZone });

server.on('upgrade', (req, socket) => {
  socket.on('error', () => socket.destroy()); // also for refused connections: an unhandled error would end the process
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key) { socket.destroy(); return; }
  if (clientCount >= LIMITS.maxClients) { monitor.refused('server-full'); socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const code = (url.searchParams.get('room') || 'LOBBY').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'LOBBY';
  const name = (url.searchParams.get('name') || 'Spieler').slice(0, 16);
  const client = { id: randomUUID().slice(0, 8), name, socket, buf: Buffer.alloc(0), loadout: null,
    budget: LIMITS.msgBurst, budgetT: Date.now(), since: Date.now(), lastSeen: Date.now(), player: null, rtt: null, fps: null, hidden: false, skipped: 0, end: null };
  let room = rooms.get(code);
  if (!room && rooms.size >= LIMITS.maxRooms) { refuse(client, 'too-many-rooms'); return; }
  if (!room) { room = { clients: new Map(), host: null }; rooms.set(code, room); }
  if (room.clients.size >= LIMITS.roomSize) { refuse(client, 'room-full'); return; }
  room.clients.set(client.id, client);
  clientCount++;
  if (!room.host) room.host = client.id;
  send(client, { t: 'welcome', id: client.id, host: room.host, room: code, boot });
  announce(room);

  socket.on('data', (chunk) => {
    client.lastSeen = Date.now();
    client.buf = Buffer.concat([client.buf, chunk]);
    // a chunk may hold many messages; what stays unread is never more than one frame, which parseFrame limits
    for (;;) {
      const frame = parseFrame(client.buf);
      if (!frame) break;
      if (frame.tooBig) { drop(client, 'flood', 'message_too_big'); return; }
      client.buf = client.buf.subarray(frame.length); // always consume the frame, even if it is ignored below
      if (frame.opcode === 8) { client.end = closeReason(frame.payload); socket.end(); return; }
      const now = Date.now();
      client.budget = Math.min(LIMITS.msgBurst, client.budget + (now - client.budgetT) / 1000 * LIMITS.msgPerSec);
      client.budgetT = now;
      if (client.budget < 1) continue; // drop floods silently
      client.budget--;
      if (frame.opcode === 9) { socket.write(encode(frame.payload, 10)); continue; }
      if (frame.opcode !== 1) continue;
      let msg;
      try { msg = JSON.parse(frame.payload.toString('utf8')); } catch { continue; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) continue;
      if (msg.t === 'stats') { monitor.clientStats(client, msg); send(client, { t: 'pong', c: Number(msg.c) }); continue; }
      if (msg.t === 'hello') { monitor.hello(client, msg.visit); client.loadout = msg.loadout; client.name = String(msg.name || client.name).slice(0, 16); announce(room); continue; }
      msg.from = client.id;
      const out = JSON.stringify(msg), state = msg.t === 's';
      for (const c of room.clients.values()) if (c !== client && (!msg.to || msg.to === c.id)) {
        // a slow connection would only fall further behind; the next position replaces this one anyway
        if (state && c.socket.writableLength > LIMITS.maxBacklog) c.skipped++; else sendRaw(c, out);
      }
    }
  });
  const leave = () => {
    if (!room.clients.delete(client.id)) return;
    clientCount--;
    monitor.disconnect(client, ...(client.end || ['dropped', 'connection_lost']));
    if (room.clients.size === 0) { rooms.delete(code); return; }
    if (room.host === client.id) room.host = room.clients.keys().next().value;
    announce(room);
  };
  socket.on('end', () => socket.end()); // the other side hung up without a close frame
  socket.on('close', leave);
  socket.on('error', leave);
});

function refuse(client, reason) {
  monitor.refused(reason);
  send(client, { t: 'full' });
  client.socket.resume(); // read and ignore what is still coming, so the socket can close
  client.socket.end();
  client.socket.setTimeout(5000, () => client.socket.destroy());
}
function drop(client, how, detail) { client.end ||= [how, detail]; client.socket.destroy(); }
// close frame from the browser: leaving the room (no code / 1000) or closing the page (1001)
function closeReason(payload) {
  const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
  return code <= 1001 ? ['left', code === 1001 ? 'page_closed' : 'left_room'] : ['dropped', `code_${code}`];
}

function announce(room) {
  for (const c of room.clients.values()) c.isHost = c.id === room.host;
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
  const now = Date.now();
  for (const c of allClients()) {
    // the browser answers every ping, so silence means the device is gone
    if (now - c.lastSeen > LIMITS.idleMs) drop(c, 'timeout', 'no_answer');
    else if (!c.socket.destroyed) c.socket.write(ping);
  }
}, 20000).unref();

// graceful stop for `docker stop`
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  monitor.line('stop', { signal: sig, ...monitor.count() });
  const bye = encode(Buffer.from([1012 >> 8, 1012 & 255]), 8); // close code "service restart"
  for (const c of allClients()) { c.end = ['shutdown', 'server_stopped']; c.socket.end(bye); }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
});

server.listen(port, host, () => {
  monitor.line('start', { version });
  monitor.start();
  console.log(`Highground läuft auf http://localhost:${port}`);
  if (testOn) console.log('  Testcodes: an');
  if (host === '0.0.0.0') for (const ifs of Object.values(networkInterfaces())) for (const i of ifs || [])
    if (i.family === 'IPv4' && !i.internal) console.log(`  im WLAN: http://${i.address}:${port}`);
});
