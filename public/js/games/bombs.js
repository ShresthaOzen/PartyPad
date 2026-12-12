/* Bomb Arena - host renderer.
 * Grass floor is a cached layer; stone walls and bricks are pre-rendered block sprites (raised 3/4 look)
 * drawn row by row with the players (PP.footballer cartoon characters) so nobody is hidden behind a block.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const POW = { bomb: ['#495057', '💣'], fire: ['#f76707', '🔥'], speed: ['#1c7ed6', '👟'], kick: ['#2f9e44', '🦶'] };
  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

  PartyGames.bombs = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0, goAt = -10, roundAt = -10, suddenAt = -10;
      const view = new Map();
      const pops = [];
      const fx = PP.fx();
      const L = { T: 40, ox: 0, oy: 0 };
      const X = (x) => L.ox + x * L.T;
      const Y = (y) => L.oy + y * L.T;
      const nameOf = (p) => (p.cpu ? p.name : api.player(p.id).name);
      const colorOf = (p) => (p.cpu ? p.color : api.player(p.id).color);
      const sprites = { T: 0 };

      function blockSprite(kind) {
        const T = L.T, d = Math.round(T * 0.22);
        const c = document.createElement('canvas');
        const sc = Math.min(2, window.devicePixelRatio || 1);
        c.width = Math.ceil(T * sc); c.height = Math.ceil((T + d) * sc);
        const g = c.getContext('2d');
        g.scale(sc, sc);
        if (kind === 'wall') {
          g.fillStyle = '#495057'; g.fillRect(0, d, T, T);
          g.fillStyle = '#868e96'; g.fillRect(0, 0, T, T);
          g.fillStyle = '#adb5bd'; g.fillRect(3, 3, T - 6, T - 8);
          g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(3, 3, T - 6, 4);
          g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, T - 1, T + d - 1);
        } else {
          g.fillStyle = '#8f3d1e'; g.fillRect(0, d, T, T);
          g.fillStyle = '#c4572a'; g.fillRect(0, 0, T, T);
          g.strokeStyle = '#e8a87c'; g.lineWidth = Math.max(1, T * 0.04);
          const r = T / 3;
          for (let k = 1; k < 3; k++) { g.beginPath(); g.moveTo(0, k * r); g.lineTo(T, k * r); g.stroke(); }
          for (let k = 0; k < 3; k++) { const off = k % 2 ? T / 2 : T / 4; for (let x = off; x < T; x += T / 2) { g.beginPath(); g.moveTo(x, k * r); g.lineTo(x, (k + 1) * r); g.stroke(); } }
          g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, T - 1, T + d - 1);
        }
        return c;
      }

      const floor = PP.layer((g, w, h, low) => {
        g.fillStyle = '#1b1f3b'; g.fillRect(0, 0, w, h);
        const T = L.T;
        for (let y = 0; y < st.ROWS; y++) for (let x = 0; x < st.COLS; x++) {
          g.fillStyle = (x + y) % 2 ? '#6bbf59' : '#78c965';
          g.fillRect(X(x), Y(y), T + 0.5, T + 0.5);
        }
        if (!low) { const rnd = PP.rng(9); for (let i = 0; i < 200; i++) { g.fillStyle = 'rgba(40,110,40,0.35)'; g.fillRect(X(1) + rnd() * (st.COLS - 2) * T, Y(1) + rnd() * (st.ROWS - 2) * T, 2, 5); } }
      });

      function drawBomb(g, b) {
        const [bx, by, t, owner] = b;
        const T = L.T;
        const x = X(bx), y = Y(by);
        const pulse = 1 + Math.sin(clock * (t < 0.8 ? 30 : 10)) * 0.07;
        const r = T * 0.34 * pulse;
        g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(x, y + T * 0.3, r, r * 0.35, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = t < 0.6 && Math.floor(clock * 16) % 2 ? '#c92a2a' : '#212529';
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, Math.PI * 2); g.fill();
        const op = st.ps.find((p) => p.id === owner);
        if (op) { g.strokeStyle = colorOf(op); g.lineWidth = Math.max(2, T * 0.06); g.beginPath(); g.arc(x, y, r * 0.8, 0.3, 1.3); g.stroke(); }
        g.strokeStyle = '#8d6e3f'; g.lineWidth = Math.max(2, T * 0.06);
        g.beginPath(); g.moveTo(x + r * 0.5, y - r * 0.7); g.quadraticCurveTo(x + r, y - r * 1.4, x + r * 1.1, y - r * 1.2); g.stroke();
        g.fillStyle = Math.random() < 0.5 ? '#ffd43b' : '#ff922b';
        g.beginPath(); g.arc(x + r * 1.1, y - r * 1.2, T * 0.07 * (1 + Math.random() * 0.6), 0, Math.PI * 2); g.fill();
      }

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const hudH = Math.max(52, h * 0.08);
        L.T = Math.floor(Math.min((w - 20) / st.COLS, (h - hudH - 24) / (st.ROWS + 0.3)));
        L.ox = Math.round((w - st.COLS * L.T) / 2);
        L.oy = Math.round(hudH + 14 + (h - hudH - 20 - st.ROWS * L.T) / 2);
        if (sprites.T !== L.T) { sprites.T = L.T; sprites.wall = blockSprite('wall'); sprites.brick = blockSprite('brick'); }
        g.save();
        fx.apply(g, dt);
        floor.draw(g, w, h, `${L.T}|${L.ox}|${L.oy}`);
        const T = L.T, d = Math.round(T * 0.22);
        // power-ups and flames sit on the floor
        for (const [i, p] of st.loose) {
          const x = X(i % st.COLS), y = Y(Math.floor(i / st.COLS));
          const [col, em] = POW[p];
          const bob = Math.sin(clock * 5 + i) * T * 0.04;
          draw.roundRect(g, x + T * 0.12, y + T * 0.12 + bob, T * 0.76, T * 0.76, T * 0.16);
          g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
          draw.emoji(g, em, x + T / 2, y + T / 2 + bob, T * 0.5);
        }
        const flames = new Set(st.flames);
        for (const i of st.flames) {
          const cx = X((i % st.COLS) + 0.5), cy = Y(Math.floor(i / st.COLS) + 0.5);
          const f = 0.85 + Math.sin(clock * 40 + i) * 0.1;
          const hor = flames.has(i - 1) || flames.has(i + 1), ver = flames.has(i - st.COLS) || flames.has(i + st.COLS);
          g.fillStyle = '#f76707';
          if (hor) g.fillRect(cx - T / 2, cy - T * 0.36 * f, T, T * 0.72 * f);
          if (ver) g.fillRect(cx - T * 0.36 * f, cy - T / 2, T * 0.72 * f, T);
          g.beginPath(); g.arc(cx, cy, T * 0.45 * f, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#ffd43b';
          if (hor) g.fillRect(cx - T / 2, cy - T * 0.18 * f, T, T * 0.36 * f);
          if (ver) g.fillRect(cx - T * 0.18 * f, cy - T / 2, T * 0.36 * f, T);
          g.beginPath(); g.arc(cx, cy, T * 0.25 * f, 0, Math.PI * 2); g.fill();
          if (!low) { g.fillStyle = '#fff9db'; g.beginPath(); g.arc(cx, cy, T * 0.1, 0, Math.PI * 2); g.fill(); }
        }
        // rows: blocks, bombs, then the people standing in that row
        const k = 1 - Math.exp(-dt * 25);
        const people = st.ps.map((p) => {
          let v = view.get(p.id);
          if (!v) { v = { x: p.x, y: p.y, walk: 0, deadAt: null }; view.set(p.id, v); }
          const nx = v.x + (p.x - v.x) * k, ny = v.y + (p.y - v.y) * k;
          v.walk += Math.hypot(nx - v.x, ny - v.y) * 9;
          v.x = nx; v.y = ny;
          if (p.alive) v.deadAt = null; else if (v.deadAt === null) v.deadAt = clock;
          return { p, v };
        });
        for (let row = 0; row < st.ROWS; row++) {
          for (let x = 0; x < st.COLS; x++) {
            const c = st.grid[row * st.COLS + x];
            if (c === '1' || c === '2') g.drawImage(c === '1' ? sprites.wall : sprites.brick, X(x), Y(row) - d, T, T + d);
          }
          for (const b of st.bombs) if (Math.floor(b[1]) === row) drawBomb(g, b);
          for (const { p, v } of people) {
            if (Math.floor(v.y) !== row) continue;
            if (!p.alive && clock - v.deadAt > 1.2) continue;
            const x = X(v.x), y = Y(v.y) + T * 0.32;
            const face = { r: [1, 0], l: [-1, 0], u: [0, -1], d: [0, 1] }[p.dir] || [0, 1];
            const hsh = hash(p.id);
            const won = st.phase === 'roundover' && st.winner === p.id;
            const dead = !p.alive;
            g.globalAlpha = dead ? Math.max(0, 1 - (clock - v.deadAt) / 1.2) : 1;
            PP.footballer.draw(g, x, y, T * 0.3, {
              shirt: colorOf(p), shorts: C.dark(colorOf(p), 0.5), socks: '#f8f9fa',
              skin: PP.SKINS[hsh % PP.SKINS.length], hair: (hsh >> 3) % 7, hairColor: PP.HAIR_COLORS[(hsh >> 6) % PP.HAIR_COLORS.length],
              number: '', face, walk: v.walk, moving: p.moving ? 1 : 0,
              pose: dead ? 'down' : won ? 'celebrate' : p.moving ? 'run' : 'idle', dir: face[0] >= 0 ? 1 : -1, t: clock,
              flash: dead ? Math.max(0, 1 - (clock - v.deadAt) * 3) : 0,
            });
            g.globalAlpha = 1;
          }
        }
        // name tags on top of everything
        const tsz = Math.max(10, T * 0.28);
        for (const { p, v } of people) if (p.alive) draw.pill(g, nameOf(p), X(v.x), Y(v.y) - T * 0.85, tsz, C.dark(colorOf(p), 0.3), '#fff');
        fx.draw(g, dt);
        for (let i = pops.length - 1; i >= 0; i--) {
          const q = pops[i], t = clock - q.t0;
          if (t > 1.1) { pops.splice(i, 1); continue; }
          g.globalAlpha = 1 - ease.clamp01((t - 0.75) / 0.35);
          draw.bigText(g, q.str, q.x, q.y - t * 30, q.size * ease.outBack(ease.clamp01(t / 0.25)), q.c);
          g.globalAlpha = 1;
        }
        g.restore();
        hud(g, w, h, hudH);
      });

      function hud(g, w, h, hudH) {
        g.fillStyle = 'rgba(8,10,25,0.88)'; g.fillRect(0, 0, w, hudH);
        draw.text(g, `ROUND ${st.round}`, 16, hudH / 2, Math.min(22, hudH * 0.42), '#fff', 'left', 900);
        const left = Math.max(0, st.sudden - st.rt);
        if (st.phase === 'play') draw.text(g, left > 0 ? `Walls close in ${Math.ceil(left)}s` : '⚠ SUDDEN DEATH', 16 + Math.min(22, hudH * 0.42) * 6, hudH / 2, Math.min(15, hudH * 0.3), left > 0 ? (left < 10 ? '#ff8787' : '#adb5bd') : '#ff6b6b', 'left', 800);
        let x = w - 10;
        g.font = `800 ${Math.min(14, hudH * 0.28)}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        for (let i = st.ps.length - 1; i >= 0; i--) {
          const p = st.ps[i];
          const label = `${nameOf(p)} ${'★'.repeat(p.wins)}${'☆'.repeat(Math.max(0, st.target - p.wins))}`;
          const tw = g.measureText(label).width + 18;
          draw.roundRect(g, x - tw, hudH * 0.18, tw, hudH * 0.64, hudH * 0.2);
          g.fillStyle = p.alive ? C.dark(colorOf(p), 0.2) : 'rgba(80,80,80,0.6)'; g.fill();
          draw.text(g, label, x - tw / 2, hudH / 2, Math.min(14, hudH * 0.28), p.alive ? '#fff' : '#adb5bd', 'center', 800);
          x -= tw + 6;
          if (x < w * 0.4) break;
        }
        const big = Math.min(w, h);
        if (st.phase === 'intro') {
          const t = clock - roundAt;
          draw.bigText(g, `ROUND ${st.round}`, w / 2, h / 2, big * 0.12 * ease.outBack(ease.clamp01(t / 0.4)), '#fff');
        } else if (clock - goAt < 0.8) {
          g.globalAlpha = 1 - (clock - goAt) / 0.8; draw.bigText(g, 'GO!', w / 2, h / 2, big * 0.16, '#69db7c'); g.globalAlpha = 1;
        }
        if (clock - suddenAt < 2.5) {
          g.globalAlpha = Math.min(1, (2.5 - (clock - suddenAt)) * 2);
          draw.pill(g, '⚠ SUDDEN DEATH: the walls are closing in!', w / 2, hudH + 40, 22, '#e03131', '#fff');
          g.globalAlpha = 1;
        }
        if (st.phase === 'roundover') {
          const p = st.ps.find((q) => q.id === st.winner);
          draw.pill(g, p ? `🏆 ${nameOf(p)} wins the round!` : 'Nobody survived!', w / 2, h / 2, 28, 'rgba(10,12,30,0.88)', '#ffe066');
        }
      }

      return {
        update(s) {
          const prev = st;
          st = s;
          stAt = clock;
          if (s.phase === 'intro' && (!prev || prev.round !== s.round)) { roundAt = clock; sfx.question(); view.clear(); }
          const at = (i) => [X((i % s.COLS) + 0.5), Y(Math.floor(i / s.COLS) + 0.5)];
          for (const e of s.ev || []) {
            const p = s.ps.find((q) => q.id === e.id);
            if (e.e === 'go') { goAt = clock; sfx.go(); }
            else if (e.e === 'bomb') sfx.lock();
            else if (e.e === 'boom') {
              sfx.hit(); sfx.beep(60, 0.3, 'sawtooth', 0.12); fx.shake(0.18, 6);
              const [x, y] = at(e.tiles[0]);
              fx.ring(x, y, 6, L.T * 1.4, '#fff3bf', 0.3);
              if (!PP.settings.low) for (const i of e.tiles) { const [tx, ty] = at(i); fx.spawn({ x: tx, y: ty, vx: (Math.random() - 0.5) * 40, vy: -30 - Math.random() * 40, r: L.T * 0.12, grow: L.T * 0.6, drag: 2, life: 0.7, c: 'rgba(80,80,80,0.35)', shape: 'circle' }); }
            } else if (e.e === 'brick') { const [x, y] = at(e.i); fx.burst(x, y, '#c4572a', 12, 200); }
            else if (e.e === 'power' && p) { sfx.finish(); pops.push({ str: { bomb: 'BOMB +1', fire: 'FIRE +1', speed: 'SPEED +1', kick: 'KICK!' }[e.p], x: X(p.x), y: Y(p.y) - L.T, c: '#ffe066', size: Math.max(16, L.T * 0.4), t0: clock }); }
            else if (e.e === 'die' && p) { sfx.out(); fx.burst(X(p.x), Y(p.y), colorOf(p), 20, 220); pops.push({ str: e.self ? 'OOPS!' : 'BOOM!', x: X(p.x), y: Y(p.y) - L.T, c: '#ff8787', size: Math.max(18, L.T * 0.45), t0: clock }); }
            else if (e.e === 'kick') sfx.dash();
            else if (e.e === 'sudden') { suddenAt = clock; sfx.reveal(); }
            else if (e.e === 'slam') { const [x, y] = at(e.i); fx.shake(0.06, 3); fx.burst(x, y, '#adb5bd', 6, 120); sfx.bump(150); }
            else if (e.e === 'round') { sfx.win(); if (p) fx.confetti(X(p.x), Y(p.y), [colorOf(p), '#fff', '#ffe066'], 40); }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
