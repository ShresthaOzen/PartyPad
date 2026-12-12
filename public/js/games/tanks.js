/* Tank Battle - host renderer. Top-down.
 * The arena (floor, walls, crates) is one cached layer, redrawn only when a crate breaks or grows back.
 * Per frame: tanks with moving treads + a commander in the hatch, bullets, mines, power-ups, scorch marks, effects, HUD.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const THEMES = {
    sand: { floor: '#d9b77e', floor2: '#cfa96c', wall: '#8d6e4f', wallTop: '#b08968', line: 'rgba(120,80,40,0.18)' },
    snow: { floor: '#e7f0f7', floor2: '#d6e4ef', wall: '#6f8fae', wallTop: '#a5c0d8', line: 'rgba(80,110,140,0.15)' },
    city: { floor: '#8f979e', floor2: '#858d94', wall: '#1f2326', wallTop: '#3d4349', line: 'rgba(255,255,255,0.08)' },
  };
  const POWER_COL = { triple: '#ff922b', rapid: '#ffd43b', big: '#e03131', shield: '#74c0fc', repair: '#69db7c' };

  PartyGames.tanks = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0, goAt = -10, overAt = -10;
      const view = new Map();
      const scorches = [];
      const pops = [];
      const fx = PP.fx();
      const L = { s: 1, ox: 0, oy: 0 };
      const X = (x) => L.ox + x * L.s;
      const Y = (y) => L.oy + y * L.s;
      const nameOf = (t) => (t.bot ? t.name : api.player(t.id).name);
      const colorOf = (t) => (api.teams && t.team !== null && t.team !== undefined ? api.teams.colors[t.team] : t.bot ? t.color : api.player(t.id).color);

      const arena = PP.layer((g, w, h, low) => {
        const th = THEMES[st.theme] || THEMES.sand;
        const s = L.s, T = st.TILE;
        g.fillStyle = '#12142b'; g.fillRect(0, 0, w, h);
        g.fillStyle = th.floor; g.fillRect(X(0), Y(0), st.W * s, st.H * s);
        const rnd = PP.rng(3);
        for (let y = 0; y < st.ROWS; y++) for (let x = 0; x < st.COLS; x++) {
          if ((x + y) % 2) { g.fillStyle = th.floor2; g.fillRect(X(x * T), Y(y * T), T * s + 0.5, T * s + 0.5); }
        }
        if (!low) for (let i = 0; i < 140; i++) { g.fillStyle = th.line; g.beginPath(); g.arc(X(rnd() * st.W), Y(rnd() * st.H), (2 + rnd() * 6) * s, 0, Math.PI * 2); g.fill(); }
        if (st.theme === 'city') { // road markings
          g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 3 * s; g.setLineDash([20 * s, 20 * s]);
          g.beginPath(); g.moveTo(X(0), Y(st.H / 2)); g.lineTo(X(st.W), Y(st.H / 2)); g.stroke(); g.setLineDash([]);
        }
        // walls: side face + top face for a raised look; crates: wooden boxes
        const depth = 10 * s;
        for (let i = 0; i < st.grid.length; i++) {
          const v = st.grid[i];
          if (v === '0') continue;
          const x = X((i % st.COLS) * T), y = Y(Math.floor(i / st.COLS) * T), sz = T * s;
          if (v === '1') {
            g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + 4 * s, y + 6 * s, sz, sz);
            g.fillStyle = th.wall; g.fillRect(x, y, sz, sz);
            g.fillStyle = th.wallTop; g.fillRect(x, y, sz, sz - depth);
            g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, sz - 1, sz - 1);
            if (st.theme !== 'snow') { // bricks
              g.strokeStyle = 'rgba(0,0,0,0.12)';
              for (let k = 1; k < 3; k++) { g.beginPath(); g.moveTo(x, y + (k * (sz - depth)) / 3); g.lineTo(x + sz, y + (k * (sz - depth)) / 3); g.stroke(); }
            } else { g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(x, y, sz, 6 * s); }
          } else {
            const p = 6 * s;
            g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + p + 4 * s, y + p + 6 * s, sz - p * 2, sz - p * 2);
            g.fillStyle = '#a0672f'; g.fillRect(x + p, y + p, sz - p * 2, sz - p * 2);
            g.fillStyle = '#c48a4a'; g.fillRect(x + p, y + p, sz - p * 2, sz - p * 2 - 6 * s);
            g.strokeStyle = '#6b4423'; g.lineWidth = 3 * s;
            g.strokeRect(x + p + 1.5 * s, y + p + 1.5 * s, sz - p * 2 - 3 * s, sz - p * 2 - 9 * s);
            g.beginPath(); g.moveTo(x + p + 2 * s, y + p + 2 * s); g.lineTo(x + sz - p - 2 * s, y + sz - p - 8 * s); g.moveTo(x + sz - p - 2 * s, y + p + 2 * s); g.lineTo(x + p + 2 * s, y + sz - p - 8 * s); g.stroke();
          }
        }
        // arena border
        g.strokeStyle = th.wall; g.lineWidth = 6 * s; g.strokeRect(X(0) - 3 * s, Y(0) - 3 * s, st.W * s + 6 * s, st.H * s + 6 * s);
      });

      function tank(g, t, v, low) {
        const s = L.s;
        const col = colorOf(t);
        g.save();
        g.translate(X(v.x), Y(v.y));
        if (t.inv && Math.floor(clock * 12) % 2) g.globalAlpha = 0.45;
        // shadow
        g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(4 * s, 6 * s, 26 * s, 22 * s, 0, 0, Math.PI * 2); g.fill();
        g.save();
        g.rotate(v.a);
        // treads with moving links
        for (const side of [-1, 1]) {
          g.fillStyle = '#2b2b2b';
          draw.roundRect(g, -24 * s, side * 13 * s - 6 * s, 48 * s, 12 * s, 4 * s); g.fill();
          g.strokeStyle = '#555'; g.lineWidth = 1.5 * s;
          const off = (v.tread % 8) * s;
          for (let k = -24 * s + off; k < 24 * s; k += 8 * s) { g.beginPath(); g.moveTo(k, side * 13 * s - 5 * s); g.lineTo(k, side * 13 * s + 5 * s); g.stroke(); }
        }
        // hull
        g.fillStyle = C.dark(col, 0.25);
        draw.roundRect(g, -20 * s, -11 * s, 40 * s, 22 * s, 5 * s); g.fill();
        g.fillStyle = col;
        draw.roundRect(g, -18 * s, -9 * s, 36 * s, 18 * s, 4 * s); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(12 * s, -8 * s, 4 * s, 16 * s); // headlights strip
        g.restore();
        // turret + barrel
        g.save();
        g.rotate(v.aim);
        const recoil = Math.max(0, 0.12 - (clock - (v.fireAt || -9))) * 40 * s;
        g.fillStyle = '#343a40';
        g.fillRect(4 * s - recoil, -3.5 * s, (t.power === 'big' ? 30 : 26) * s, (t.power === 'big' ? 9 : 7) * s);
        g.fillStyle = '#212529'; g.fillRect((t.power === 'big' ? 30 : 26) * s - recoil, -4.5 * s, 5 * s, 9 * s);
        if (t.power === 'triple') { g.fillStyle = '#343a40'; g.save(); g.rotate(0.22); g.fillRect(4 * s, -2.5 * s, 20 * s, 5 * s); g.rotate(-0.44); g.fillRect(4 * s, -2.5 * s, 20 * s, 5 * s); g.restore(); }
        g.beginPath(); g.arc(0, 0, 11 * s, 0, Math.PI * 2);
        g.fillStyle = C.light(col, 0.15); g.fill(); g.lineWidth = 2 * s; g.strokeStyle = C.dark(col, 0.4); g.stroke();
        g.restore();
        // commander peeking out of the hatch (helmet + goggles), looks where the turret aims
        g.fillStyle = '#f1c27d'; g.beginPath(); g.arc(0, 0, 5.5 * s, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.dark(col, 0.45); g.beginPath(); g.arc(0, 0, 5.5 * s, Math.PI + v.aim - 1.9, v.aim + Math.PI + 1.9); g.fill();
        g.fillStyle = '#74c0fc'; g.beginPath(); g.arc(Math.cos(v.aim) * 3 * s, Math.sin(v.aim) * 3 * s, 1.6 * s, 0, Math.PI * 2); g.fill();
        if (t.shield) {
          g.beginPath(); g.arc(0, 0, 32 * s, 0, Math.PI * 2);
          g.strokeStyle = C.alpha('#74c0fc', 0.6 + 0.3 * Math.sin(clock * 8)); g.lineWidth = 3 * s; g.stroke();
          g.fillStyle = 'rgba(116,192,252,0.12)'; g.fill();
        }
        if (t.power && !low && t.power !== 'shield' && t.power !== 'repair') {
          g.beginPath(); g.arc(0, 0, 29 * s, 0, Math.PI * 2); g.strokeStyle = C.alpha(POWER_COL[t.power], 0.5); g.lineWidth = 2 * s; g.stroke();
        }
        g.restore();
        g.globalAlpha = 1;
      }

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const hudH = Math.max(46, h * 0.07);
        L.s = Math.min((w - 20) / st.W, (h - hudH - 16) / st.H);
        L.ox = (w - st.W * L.s) / 2;
        L.oy = hudH + 8 + (h - hudH - 16 - st.H * L.s) / 2;
        g.save();
        fx.apply(g, dt);
        arena.draw(g, w, h, st.grid + st.theme);
        // scorch marks
        for (const [sx, sy, r] of scorches) { g.fillStyle = 'rgba(20,15,10,0.28)'; g.beginPath(); g.arc(X(sx), Y(sy), r * L.s, 0, Math.PI * 2); g.fill(); }
        // pickups
        for (const [px, py, p] of st.pickups) {
          const bob = Math.sin(clock * 4 + px) * 3 * L.s, r = 14 * L.s;
          g.beginPath(); g.arc(X(px), Y(py) + bob, r, 0, Math.PI * 2);
          g.fillStyle = POWER_COL[p]; g.fill(); g.lineWidth = 2.5 * L.s; g.strokeStyle = '#fff'; g.stroke();
          draw.text(g, { triple: '3', rapid: '»', big: '●', shield: '◯', repair: '+' }[p], X(px), Y(py) + bob + 1, 15 * L.s, '#fff', 'center', 900);
        }
        // mines (armed ones blink in the owner's colour)
        for (const [mx, my, armed, owner] of st.mines) {
          const ot = st.tanks.find((t) => t.id === owner);
          g.fillStyle = '#212529'; g.beginPath(); g.arc(X(mx), Y(my), 10 * L.s, 0, Math.PI * 2); g.fill();
          g.fillStyle = armed && Math.floor(clock * 4) % 2 ? (ot ? colorOf(ot) : '#f00') : '#495057';
          g.beginPath(); g.arc(X(mx), Y(my), 4 * L.s, 0, Math.PI * 2); g.fill();
        }
        // tanks
        const k = 1 - Math.exp(-dt * 22);
        for (const t of st.tanks) {
          let v = view.get(t.id);
          if (!v) { v = { x: t.x, y: t.y, a: t.a, aim: t.aim, tread: 0 }; view.set(t.id, v); }
          if (!t.alive) { v.x = t.x; v.y = t.y; continue; }
          const age = Math.min(0.06, clock - stAt);
          const nx = v.x + (t.x + t.vx * age - v.x) * k, ny = v.y + (t.y + t.vy * age - v.y) * k;
          v.tread += Math.hypot(nx - v.x, ny - v.y);
          v.x = nx; v.y = ny;
          const turn = (cur, tgt) => { let d = tgt - cur; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return cur + d * k; };
          v.a = turn(v.a, t.a); v.aim = turn(v.aim, t.aim);
          if (t.dash && !low) fx.spawn({ x: X(v.x - Math.cos(v.a) * 22), y: Y(v.y - Math.sin(v.a) * 22), r: 4 * L.s, grow: 20 * L.s, drag: 2, life: 0.4, c: 'rgba(200,200,200,0.5)', shape: 'circle' });
          tank(g, t, v, low);
        }
        // bullets
        for (const [bx, by, r, owner] of st.bullets) {
          const ot = st.tanks.find((t) => t.id === owner);
          const col = ot ? colorOf(ot) : '#fff';
          if (!low) { g.beginPath(); g.arc(X(bx), Y(by), (r + 5) * L.s, 0, Math.PI * 2); g.fillStyle = C.alpha(col, 0.3); g.fill(); }
          g.beginPath(); g.arc(X(bx), Y(by), r * L.s, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
          g.lineWidth = 2 * L.s; g.strokeStyle = col; g.stroke();
        }
        // names + health
        const tsz = Math.max(10, 13 * L.s);
        for (const t of st.tanks) {
          if (!t.alive) continue;
          const v = view.get(t.id);
          draw.pill(g, nameOf(t), X(v.x), Y(v.y) - 38 * L.s, tsz, C.dark(colorOf(t), 0.3), '#fff');
          for (let i = 0; i < 3; i++) {
            g.fillStyle = i < t.hp ? '#69db7c' : 'rgba(0,0,0,0.4)';
            g.fillRect(X(v.x) + (i - 1.5) * 12 * L.s + 1, Y(v.y) + 28 * L.s, 10 * L.s, 4 * L.s);
          }
        }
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
        const secs = Math.ceil(st.time);
        const fs = Math.min(24, hudH * 0.48);
        draw.text(g, `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, 16, hudH / 2, fs, secs <= 10 ? '#ff8787' : '#fff', 'left', 900);
        if (st.teamScore) {
          draw.pill(g, `${api.teams.names[0]} ${st.teamScore[0]}`, w / 2 - 70, hudH / 2, fs * 0.8, api.teams.colors[0], '#fff');
          draw.pill(g, `${st.teamScore[1]} ${api.teams.names[1]}`, w / 2 + 70, hudH / 2, fs * 0.8, api.teams.colors[1], '#fff');
        }
        // scoreboard on the right
        const order = st.tanks.slice().sort((a, b) => b.score - a.score);
        let x = w - 10;
        g.font = `800 ${Math.min(14, hudH * 0.3)}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        for (let i = order.length - 1; i >= 0; i--) {
          const t = order[i];
          const label = `${nameOf(t)} ${t.score}`;
          const tw = g.measureText(label).width + 18;
          draw.roundRect(g, x - tw, hudH * 0.2, tw, hudH * 0.6, hudH * 0.2);
          g.fillStyle = C.dark(colorOf(t), t.bot ? 0.5 : 0.2); g.fill();
          draw.text(g, label, x - tw / 2, hudH / 2, Math.min(14, hudH * 0.3), '#fff', 'center', 800);
          x -= tw + 5;
          if (x < w * 0.45) break;
        }
        // kill feed
        const recent = (st.feed || []).slice(-4);
        recent.forEach((f, i) => {
          const kt = st.tanks.find((t) => t.id === f.k), vt = st.tanks.find((t) => t.id === f.v);
          if (!vt) return;
          const txt = !kt || kt === vt ? `💥 ${nameOf(vt)} blew themselves up` : `${nameOf(kt)} ➜ ${nameOf(vt)}`;
          draw.pill(g, txt, w - 12, hudH + 22 + i * 26, 13, 'rgba(10,12,30,0.75)', '#fff', 'right');
        });
        const big = Math.min(w, h);
        if (st.phase === 'countdown') {
          draw.bigText(g, String(Math.max(1, Math.ceil(st.t))), w / 2, h / 2, big * 0.2, '#fff');
          draw.pill(g, `${st.mapName}`, w / 2, h / 2 + big * 0.14, 22, 'rgba(10,12,30,0.8)', '#fff');
        } else if (clock - goAt < 0.8) {
          g.globalAlpha = 1 - (clock - goAt) / 0.8;
          draw.bigText(g, 'FIGHT!', w / 2, h / 2, big * 0.15, '#ff6b6b');
          g.globalAlpha = 1;
        }
        if (st.phase === 'over') {
          const t = clock - overAt, kk = ease.outCubic(ease.clamp01(t / 0.5)), bh = big * 0.2;
          g.fillStyle = 'rgba(10,12,30,0.88)'; g.fillRect(-w * (1 - kk), h / 2 - bh / 2, w, bh);
          let txt;
          if (st.teamScore) txt = st.teamScore[0] === st.teamScore[1] ? 'Draw!' : `${api.teams.names[st.teamScore[0] > st.teamScore[1] ? 0 : 1]} team wins!`;
          else txt = `🏆 ${nameOf(order[0])} wins!`;
          draw.bigText(g, txt, w / 2 - w * (1 - kk), h / 2, big * 0.07, '#ffe066');
        }
      }

      return {
        update(s) {
          const prev = st;
          st = s;
          stAt = clock;
          if (s.phase === 'over' && (!prev || prev.phase !== 'over')) overAt = clock;
          for (const e of s.ev || []) {
            const t = s.tanks.find((q) => q.id === e.id);
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { goAt = clock; sfx.go(); }
            else if (e.e === 'fire') { const v = view.get(e.id); if (v) v.fireAt = clock; sfx.beep(e.big ? 90 : 160, 0.08, 'square', 0.08); }
            else if (e.e === 'bounce') { if (Math.random() < 0.5) sfx.beep(700, 0.03, 'triangle', 0.04); }
            else if (e.e === 'impact') { fx.burst(X(e.x), Y(e.y), '#ffe066', 6, 120); }
            else if (e.e === 'hit' && t) { sfx.hit(); fx.burst(X(t.x), Y(t.y), '#fff', 8, 160); }
            else if (e.e === 'shieldhit' && t) { sfx.beep(900, 0.08, 'sine', 0.08); fx.ring(X(t.x), Y(t.y), 20 * L.s, 40 * L.s, '#74c0fc', 0.3); }
            else if (e.e === 'boom') {
              sfx.out(); fx.shake(0.3, 9);
              const x = X(e.x), y = Y(e.y);
              fx.burst(x, y, '#ff922b', 26, 280); fx.burst(x, y, '#ffe066', 14, 180);
              fx.ring(x, y, 8, 70 * L.s, '#fff3bf', 0.35);
              if (!PP.settings.low) for (let i = 0; i < 10; i++) fx.spawn({ x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 20, vx: (Math.random() - 0.5) * 60, vy: -20 - Math.random() * 40, r: 6 * L.s, grow: 30 * L.s, drag: 1.5, life: 1, c: 'rgba(60,60,60,0.45)', shape: 'circle' });
              scorches.push([e.x, e.y, 30]); if (scorches.length > 30) scorches.shift();
              const killer = s.tanks.find((q) => q.id === e.by);
              if (killer && killer.id !== e.id) pops.push({ str: `${nameOf(killer)} +1`, x: X(killer.x), y: Y(killer.y) - 50 * L.s, c: '#ffe066', size: 18, t0: clock });
              else if (e.self) pops.push({ str: 'OOPS!', x, y: y - 40 * L.s, c: '#ff8787', size: 20, t0: clock });
            } else if (e.e === 'explode') {
              sfx.hit(); fx.shake(0.2, 7);
              fx.burst(X(e.x), Y(e.y), '#ff6b6b', 20, 240); fx.ring(X(e.x), Y(e.y), 6, e.r * L.s, '#ffd43b', 0.35);
              scorches.push([e.x, e.y, e.r * 0.6]);
            } else if (e.e === 'crate') { sfx.bump(200); fx.burst(X(e.x), Y(e.y), '#c48a4a', 14, 200); }
            else if (e.e === 'power' && t) { sfx.finish(); pops.push({ str: e.p.toUpperCase() + '!', x: X(t.x), y: Y(t.y) - 46 * L.s, c: POWER_COL[e.p], size: 18, t0: clock }); }
            else if (e.e === 'dash') sfx.dash();
            else if (e.e === 'mine') sfx.lock();
            else if (e.e === 'spawn' && t) fx.ring(X(t.x), Y(t.y), 40 * L.s, 6, colorOf(t), 0.4);
            else if (e.e === 'over') sfx.win();
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
