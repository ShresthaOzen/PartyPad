'use strict';
/**
 * PartyPad server
 *  - serves the static site in /public
 *  - /api/info  -> LAN addresses (so the host screen can build a QR code that phones can open)
 *  - /qr.svg    -> QR code generator
 *  - Socket.IO  -> rooms, players, games (see server/rooms.js)
 */
const path = require('path');
const http = require('http');
const os = require('os');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { RoomManager } = require('./server/rooms');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 8000,
  pingTimeout: 10000,
  maxHttpBufferSize: 1e4,
});
const rooms = new RoomManager(io);

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

/** Non-internal IPv4 addresses, most "home Wi-Fi like" first. */
function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const a of nets[name] || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue; // link-local, not useful
      out.push({ name, address: a.address });
    }
  }
  // Virtual adapters (VMs, WSL, Docker, VPNs) are unreachable from phones; push them to the end.
  const VIRTUAL = /virtualbox|vbox|vmware|vmnet|vethernet|hyper-v|wsl|docker|veth|br-|tailscale|zerotier|hamachi|radmin|tap|tun|utun|vpn|loopback/i;
  const WIFI = /wi-?fi|wlan|wireless|^en0$|^wl/i;
  const rank = ({ name, address: ip }) => {
    let r;
    if (ip.startsWith('192.168.')) r = 0;
    else if (ip.startsWith('10.')) r = 1;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) r = 2;
    else r = 3;
    if (ip.startsWith('192.168.56.')) r += 10; // VirtualBox host-only default range
    if (VIRTUAL.test(name)) r += 10;
    else if (WIFI.test(name)) r -= 1;
    return r;
  };
  out.sort((a, b) => rank(a) - rank(b));
  return out;
}

app.get('/api/info', (req, res) => {
  res.json({
    lan: lanAddresses().map((a) => a.address),
    publicUrl: process.env.PUBLIC_URL || null,
  });
});

app.get('/qr.svg', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  if (!/^https?:\/\//i.test(text)) return res.status(400).send('bad text');
  try {
    const svg = await QRCode.toString(text, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#14102e', light: '#ffffff' },
    });
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
  } catch (e) {
    res.status(500).send('qr error');
  }
});

const GAMES = require('./server/games');
app.get('/api/games', (req, res) => {
  res.json(GAMES.map((g) => ({ id: g.id, name: g.name, icon: g.icon, desc: g.desc, controls: g.controls, min: g.min, max: g.max })));
});

app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.rooms.size }));

const PORT = Number(process.env.PORT) || 3000;

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    const line = '='.repeat(52);
    console.log('\n' + line);
    console.log('  PartyPad is running!');
    console.log(line);
    console.log(`  On this computer:  http://localhost:${PORT}/host`);
    const lan = lanAddresses();
    if (lan.length) {
      console.log('  Phones (same Wi-Fi) can open:');
      for (const a of lan) console.log(`    http://${a.address}:${PORT}   (${a.name})`);
    } else {
      console.log('  (No network detected - phones need to be on the same Wi-Fi/hotspot.)');
    }
    if (process.env.PUBLIC_URL) console.log(`  Public URL: ${process.env.PUBLIC_URL}`);
    console.log(line + '\n');
  });
}

module.exports = { app, server, io, rooms };
