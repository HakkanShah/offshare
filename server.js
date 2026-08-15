// OffShare — offline LAN sharing hub.
// Serves the web UI, accepts file uploads + text snippets, lists/serves/deletes
// them, and pushes live updates to every connected device over WebSocket.

import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Works both as native ESM (dev: `node server.js`) and after esbuild bundles
// this to CommonJS for the .exe, where __dirname exists but import.meta does not.
const APP_DIR = (typeof __dirname !== 'undefined')
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));

// When bundled into a single .exe (pkg), APP_DIR points at a read-only
// snapshot, so received files must go somewhere writable next to the .exe.
const IS_PACKAGED = typeof process.pkg !== 'undefined';
const BASE_DIR = IS_PACKAGED ? path.dirname(process.execPath) : APP_DIR;

const PORT = Number(process.env.PORT) || 3000;
// Where received files are stored. Override with OFFSHARE_DIR to keep big
// transfers off the C: drive, e.g. set OFFSHARE_DIR=D:\OffShare
const STORAGE_DIR = process.env.OFFSHARE_DIR
  || path.join(BASE_DIR, IS_PACKAGED ? 'OffShare-Files' : 'storage');
const TEXT_FILE = path.join(STORAGE_DIR, '.offshare-texts.json');
fs.mkdirSync(STORAGE_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '2mb' }));
const server = http.createServer(app);

/* ---------------------------------------------------------------- helpers */

function getLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) candidates.push({ name, address: net.address });
    }
  }
  const score = (c) => {
    let s = 0;
    if (/^192\.168\./.test(c.address)) s += 3;
    else if (/^10\./.test(c.address)) s += 2;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(c.address)) s += 2;
    if (/(vethernet|virtual|vmware|vbox|hyper-v|wsl|loopback)/i.test(c.name)) s -= 5;
    if (/(wi-?fi|wlan|wireless|ethernet|en0|eth)/i.test(c.name)) s += 1;
    return s;
  };
  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0]?.address || '127.0.0.1';
}

const LAN_IP = getLanIp();
let activePort = PORT;
const connectUrl = () => `http://${LAN_IP}:${activePort}`;
const MY_ID = crypto.randomUUID();
const DISCOVERY_PORT = 53318;

function safeName(original) {
  const base = path.basename(original || 'file').replace(/[\\/:*?"<>|]/g, '_').trim();
  return base || 'file';
}

function uniqueName(dir, name) {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let candidate = name, n = 1;
  while (fs.existsSync(path.join(dir, candidate))) { candidate = `${stem} (${n})${ext}`; n += 1; }
  return candidate;
}

function fileType(name) {
  const ext = path.extname(name).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.heic', '.avif'].includes(ext)) return 'image';
  if (['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.3gp'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac'].includes(ext)) return 'audio';
  if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv'].includes(ext)) return 'document';
  if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) return 'archive';
  return 'other';
}

/* ------------------------------------------------------------ text store */

function loadTexts() {
  try { return JSON.parse(fs.readFileSync(TEXT_FILE, 'utf8')); } catch { return []; }
}
function saveTexts(list) {
  try { fs.writeFileSync(TEXT_FILE, JSON.stringify(list)); } catch { /* ignore */ }
}

/* ------------------------------------------------------------ item model */

function listFiles() {
  return fs.readdirSync(STORAGE_DIR)
    .filter((n) => !n.startsWith('.'))
    .map((n) => {
      const stat = fs.statSync(path.join(STORAGE_DIR, n));
      if (!stat.isFile()) return null;
      return { kind: 'file', name: n, size: stat.size, mtime: stat.mtimeMs, type: fileType(n) };
    })
    .filter(Boolean);
}

function listItems() {
  const texts = loadTexts().map((t) => ({ kind: 'text', type: 'text', ...t }));
  return [...listFiles(), ...texts].sort((a, b) => b.mtime - a.mtime);
}

/* -------------------------------------------------------------- websockets */

const wss = new WebSocketServer({ server, path: '/ws' });
const peers = new Map();

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const client of wss.clients) if (client.readyState === 1) client.send(data);
}
function broadcastItems() { broadcast({ type: 'items', items: listItems() }); }
function broadcastDevices() {
  broadcast({ type: 'devices', devices: [...peers.values()].map((p) => ({ id: p.id, name: p.name })) });
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const name = (url.searchParams.get('name') || 'Device').slice(0, 40);
  const id = crypto.randomUUID();
  peers.set(ws, { id, name });
  ws.send(JSON.stringify({ type: 'welcome', id, items: listItems(), nearby: nearbyList() }));
  broadcastDevices();

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'rename') {
        const peer = peers.get(ws);
        if (peer) { peer.name = String(msg.name || 'Device').slice(0, 40); broadcastDevices(); }
      }
    } catch { /* ignore */ }
  });
  ws.on('close', () => { peers.delete(ws); broadcastDevices(); });
});

/* -------------------------------------------------------------------- API */

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, STORAGE_DIR),
    filename: (req, file, cb) => {
      const original = Buffer.from(file.originalname, 'latin1').toString('utf8');
      cb(null, uniqueName(STORAGE_DIR, safeName(original)));
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 * 1024 },
});

app.get('/api/info', async (req, res) => {
  const url = connectUrl();
  let qr = null;
  try { qr = await QRCode.toDataURL(url, { margin: 1, width: 240 }); } catch { /* ignore */ }
  res.json({ name: os.hostname(), ip: LAN_IP, port: activePort, url, qr, storage: STORAGE_DIR });
});

// Devices auto-discovered on the LAN via UDP broadcast (the "Nearby" list).
app.get('/api/nearby', (req, res) => res.json({ devices: nearbyList() }));

app.get('/api/items', (req, res) => res.json({ items: listItems() }));

app.post('/api/upload', upload.array('files', 500), (req, res) => {
  const from = (req.body?.from || 'A device').toString().slice(0, 40);
  const names = (req.files || []).map((f) => path.basename(f.path));
  broadcastItems();
  if (names.length) broadcast({ type: 'received', from, kind: 'file', count: names.length });
  res.json({ ok: true, count: names.length, names });
});

app.post('/api/text', (req, res) => {
  const content = (req.body?.content ?? '').toString();
  const from = (req.body?.from || 'A device').toString().slice(0, 40);
  if (!content.trim()) return res.status(400).json({ ok: false, error: 'empty' });
  const item = { id: crypto.randomUUID(), content: content.slice(0, 500000), from, mtime: Date.now() };
  const list = loadTexts();
  list.push(item);
  saveTexts(list);
  broadcastItems();
  broadcast({ type: 'received', from, kind: 'text', count: 1 });
  res.json({ ok: true, id: item.id });
});

app.delete('/api/text/:id', (req, res) => {
  const list = loadTexts();
  const next = list.filter((t) => t.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ ok: false });
  saveTexts(next);
  broadcastItems();
  res.json({ ok: true });
});

function sendFile(req, res, disposition) {
  const name = safeName(req.params.name);
  const full = path.join(STORAGE_DIR, name);
  if (!full.startsWith(STORAGE_DIR) || !fs.existsSync(full)) return res.status(404).send('Not found');
  res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.sendFile(full);
}
app.get('/api/raw/:name', (req, res) => sendFile(req, res, 'inline'));
app.get('/api/download/:name', (req, res) => sendFile(req, res, 'attachment'));

app.delete('/api/files/:name', (req, res) => {
  const name = safeName(req.params.name);
  const full = path.join(STORAGE_DIR, name);
  if (!full.startsWith(STORAGE_DIR) || !fs.existsSync(full)) return res.status(404).json({ ok: false });
  fs.unlinkSync(full);
  broadcastItems();
  res.json({ ok: true });
});

app.use(express.static(path.join(APP_DIR, 'public')));

// Pick a free port BEFORE binding, so a stray previous instance on 3000 no
// longer blocks startup. (Binding a busy port makes the WebSocket server
// re-emit an unhandled error and crash, so we must avoid it up front.)
function findFreePort(start, cb) {
  if (start > PORT + 30) return cb(start);
  const tester = net.createServer();
  tester.once('error', () => { try { tester.close(); } catch { /* ignore */ } findFreePort(start + 1, cb); });
  tester.once('listening', () => tester.close(() => cb(start)));
  tester.listen(start, '0.0.0.0');
}

/* ---------------------------------------------------------- LAN discovery */
// Every device periodically broadcasts its presence over UDP; every device
// listens and keeps a live list, so phones/desktops find each other with no
// IP typing or QR — tap a name in "Nearby" to connect.
const nearby = new Map(); // ip -> { ip, name, port, id, ts }

// Limited broadcast + each interface's subnet-directed broadcast (address | ~netmask).
function broadcastAddrs() {
  const out = new Set(['255.255.255.255']);
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const n of ifaces[name] || []) {
      if (n.family === 'IPv4' && !n.internal && n.address && n.netmask) {
        const ip = n.address.split('.').map(Number);
        const mask = n.netmask.split('.').map(Number);
        if (ip.length === 4 && mask.length === 4) {
          out.add(ip.map((o, i) => (o & mask[i]) | (~mask[i] & 255)).join('.'));
        }
      }
    }
  }
  return [...out];
}

function nearbyList() {
  const now = Date.now();
  return [...nearby.values()]
    .filter((d) => now - d.ts < 8000)
    .map((d) => ({ ip: d.ip, name: d.name, port: d.port, id: d.id, url: `http://${d.ip}:${d.port}` }));
}
function broadcastNearby() { broadcast({ type: 'nearby', devices: nearbyList() }); }

function startDiscovery() {
  let sock;
  try { sock = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch { return; }
  sock.on('error', () => { try { sock.close(); } catch { /* ignore */ } });
  sock.on('message', (msg, rinfo) => {
    try {
      const d = JSON.parse(msg.toString());
      if (d && d.t === 'offshare' && d.id !== MY_ID) {
        nearby.set(rinfo.address, { ip: rinfo.address, name: d.name || 'Device', port: d.port || 3000, id: d.id, ts: Date.now() });
        broadcastNearby();
      }
    } catch { /* ignore malformed */ }
  });
  sock.bind(DISCOVERY_PORT, () => { try { sock.setBroadcast(true); } catch { /* ignore */ } });

  const announce = () => {
    const payload = Buffer.from(JSON.stringify({ t: 'offshare', id: MY_ID, name: os.hostname(), port: activePort }));
    // Limited broadcast PLUS each interface's subnet-directed broadcast — many
    // routers/hotspots drop 255.255.255.255 but pass the subnet broadcast.
    for (const addr of broadcastAddrs()) {
      try { sock.send(payload, DISCOVERY_PORT, addr); } catch { /* ignore */ }
    }
    // prune stale entries
    const before = nearby.size;
    const now = Date.now();
    for (const [k, v] of nearby) if (now - v.ts > 8000) nearby.delete(k);
    if (nearby.size !== before) broadcastNearby();
  };
  announce();
  setInterval(announce, 2500);
}

server.on('error', (e) => {
  console.error('\n   OffShare could not start:', e.message, '\n');
  process.exit(1);
});
server.on('listening', () => {
  console.log('\n  ============================================');
  console.log('   OffShare is running.  (Keep this window open)');
  console.log('  ============================================');
  console.log(`   On this desktop:  http://localhost:${activePort}`);
  console.log(`   On your phone:    ${connectUrl()}`);
  console.log(`   Files saved to:   ${STORAGE_DIR}`);
  console.log('\n   Close this window to stop OffShare.\n');
  if ((IS_PACKAGED || process.env.OFFSHARE_OPEN) && !process.env.OFFSHARE_NO_OPEN) {
    exec(`start "" "http://localhost:${activePort}"`);
  }
  startDiscovery();
});
// Also guard the WebSocket server so a stray error can't crash the process.
wss.on('error', () => {});
findFreePort(PORT, (port) => { activePort = port; server.listen(port, '0.0.0.0'); });
