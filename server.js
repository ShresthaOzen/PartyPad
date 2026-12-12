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
  const rank = (ip) => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
    return 3;
  };
  out.sort((a, b) => rank(a.address) - rank(b.address));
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
