'use strict';
// Dev helper: fake phones for trying a game on the big screen without real phones.
//   node tools/bots.js <ROOMCODE> <gameId> [players=2] [options-json] [seconds=60]
// Example: node tools/bots.js ABCD football 4 '{"mode":"full"}'
// The bots join, pick the game, set the options, press READY and then wiggle sticks and mash buttons.
const { io } = require('socket.io-client');
const [code, game, n = '2', optsJson = '{}', secs = '60'] = process.argv.slice(2);
const url = process.env.URL || 'http://localhost:3000';
if (!code || !game) { console.log('usage: node tools/bots.js CODE gameId [players] [options-json] [seconds]'); process.exit(1); }
const opts = JSON.parse(optsJson);
const emit = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
(async () => {
  const socks = [];
  for (let i = 0; i < Number(n); i++) {
    const s = io(url, { transports: ['websocket'] });
    await new Promise((r) => s.on('connect', r));
    const j = await emit(s, 'player:join', { code, name: ['Ozen', 'Bibek', 'Sita', 'Rohan', 'Maya', 'Arjun', 'Nisha', 'Kiran'][i] });
    if (!j.ok) { console.log('join failed', j); process.exit(1); }
    s.ui = null;
    s.on('ui', (u) => { s.ui = u; });
    socks.push(s);
  }
  console.log('start', await emit(socks[0], 'player:start', { game }));
  for (const [id, v] of Object.entries(opts)) console.log('option', id, v, await emit(socks[0], 'player:option', { id, v }));
  await new Promise((r) => setTimeout(r, 300));
  socks.forEach((s, i) => { if (opts.__teams) s.emit('player:setup', { team: i % 2 }); });
  await new Promise((r) => setTimeout(r, 200));
  for (const s of socks) s.emit('player:setup', { ready: true });
  const t0 = Date.now();
  const iv = setInterval(() => {
    for (const s of socks) {
      const u = s.ui || {};
      if (u.mode === 'pad') {
        const a = (Date.now() / 900 + socks.indexOf(s)) % (Math.PI * 2);
        s.emit('player:input', { j: [Math.cos(a), Math.sin(a * 1.3)] });
        for (const b of u.buttons || []) if (Math.random() < 0.08) { s.emit('player:input', { b: b.id, p: 1 }); setTimeout(() => s.emit('player:input', { b: b.id, p: 0 }), 150 + Math.random() * 400); }
      } else if (u.mode === 'dpad') s.emit('player:input', { d: ['up', 'down', 'left', 'right'][Math.floor(Math.random() * 4)] });
      else if (u.mode === 'answers') s.emit('player:input', { a: Math.floor(Math.random() * 4) });
      else if (u.mode === 'tap') s.emit('player:input', { t: Math.random() < 0.5 ? 'l' : 'r' });
    }
    if (Date.now() - t0 > Number(secs) * 1000) { clearInterval(iv); socks.forEach((s) => s.close()); process.exit(0); }
  }, 100);
})();
