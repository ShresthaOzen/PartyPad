/* Paint Turf - host renderer.
 * The paint lives on its own world-sized canvas: only cells that changed are drawn (as round blobs, so it looks
 * wet and organic). The floor tiles are a cached layer. Per frame: pillars, painters (PP.footballer + a roller),
 * flying paint bombs, buckets, effects and the share bar.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

  PartyGames.paint = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0, goAt = -10, overAt = -10, hurryAt = -10;
      const view = new Map();
      const pops = [];
      const fx = PP.fx();
      const L = { s: 1, ox: 0, oy: 0 };
      const X = (x) => L.ox + x * L.s;
      const Y = (y) => L.oy + y * L.s;
      const PS = 0.5; // paint canvas resolution (pixels per world unit)
      const paint = document.createElement('canvas');
      const pg = paint.getContext('2d');
      let grid = null;
      const slotColor = {};
      const nameOf = (p) => (p.cpu ? p.name : api.player(p.id).name);

      function paintCell(i, v) {
        const cx = ((i % st.GW) + 0.5) * st.CELL * PS, cy = (Math.floor(i / st.GW) + 0.5) * st.CELL * PS;
        pg.fillStyle = slotColor[v] || '#888';
        pg.beginPath(); pg.arc(cx, cy, st.CELL * PS * 0.78, 0, Math.PI * 2); pg.fill();
      }
      function ensurePaint() {
        if (grid) return;
        paint.width = st.W * PS; paint.height = st.H * PS;
        grid = new Int8Array(st.GW * st.GH).fill(-1);
      }

      const floor = PP.layer((g, w, h) => {
        g.fillStyle = '#1b1f3b'; g.fillRect(0, 0, w, h);
        const T = 80;
        for (let y = 0; y < st.H; y += T) for (let x = 0; x < st.W; x += T) {
          g.fillStyle = ((x + y) / T) % 2 ? '#f1f3f5' : '#e9ecef';
          g.fillRect(X(x), Y(y), T * L.s + 0.5, T * L.s + 0.5);
        }
        g.strokeStyle = '#495057'; g.lineWidth = 6 * L.s; g.strokeRect(X(0) - 3 * L.s, Y(0) - 3 * L.s, st.W * L.s + 6 * L.s, st.H * L.s + 6 * L.s);
      });

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const hudH = Math.max(56, h * 0.085);
        L.s = Math.min((w - 20) / st.W, (h - hudH - 16) / st.H);
        L.ox = (w - st.W * L.s) / 2;
        L.oy = hudH + 8 + (h - hudH - 16 - st.H * L.s) / 2;
        g.save();
        fx.apply(g, dt);
        floor.draw(g, w, h, `${Math.round(L.s * 1000)}`);
        g.drawImage(paint, X(0), Y(0), st.W * L.s, st.H * L.s);
        // pillars
        for (const [px, py, r] of st.PILLARS) {
          g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(X(px) + 6 * L.s, Y(py) + 8 * L.s, r * L.s, r * L.s * 0.9, 0, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#868e96'; g.beginPath(); g.arc(X(px), Y(py) + 6 * L.s, r * L.s, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#ced4da'; g.beginPath(); g.arc(X(px), Y(py), r * L.s, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#f8f9fa'; g.beginPath(); g.arc(X(px) - r * 0.25 * L.s, Y(py) - r * 0.25 * L.s, r * 0.4 * L.s, 0, Math.PI * 2); g.fill();
        }
        // buckets
        for (const [bx, by] of st.buckets) {
          const bob = Math.sin(clock * 5 + bx) * 4 * L.s, x = X(bx), y = Y(by) + bob, s = L.s;
          g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(x, Y(by) + 18 * s, 16 * s, 5 * s, 0, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#adb5bd'; g.beginPath(); g.moveTo(x - 15 * s, y - 12 * s); g.lineTo(x + 15 * s, y - 12 * s); g.lineTo(x + 11 * s, y + 14 * s); g.lineTo(x - 11 * s, y + 14 * s); g.fill();
          g.fillStyle = `hsl(${(clock * 120) % 360},85%,60%)`; g.beginPath(); g.ellipse(x, y - 12 * s, 15 * s, 5 * s, 0, 0, Math.PI * 2); g.fill();
          g.strokeStyle = '#495057'; g.lineWidth = 2 * s; g.beginPath(); g.arc(x, y - 12 * s, 16 * s, Math.PI, 0); g.stroke();
        }
        // painters, back to front
        const k = 1 - Math.exp(-dt * 22);
        const order = st.ps.slice().sort((a, b) => a.y - b.y);
        for (const p of order) {
          let v = view.get(p.id);
          if (!v) { v = { x: p.x, y: p.y, walk: 0 }; view.set(p.id, v); }
          const age = Math.min(0.06, clock - stAt);
          const nx = v.x + (p.x + p.vx * age - v.x) * k, ny = v.y + (p.y + p.vy * age - v.y) * k;
          const moved = Math.hypot(nx - v.x, ny - v.y);
          v.walk += moved * 0.12; v.x = nx; v.y = ny;
          const x = X(v.x), y = Y(v.y) + st.PR * 0.6 * L.s, u = st.PR * L.s * 0.85;
          const col = p.color;
          // roller in front of the painter (drawn first when facing up)
          const roller = () => {
            const rx = x + p.fx * u * 1.6, ry = y + p.fy * u * 1.1 - u * 0.2;
            g.strokeStyle = '#495057'; g.lineWidth = Math.max(1.5, u * 0.15);
            g.beginPath(); g.moveTo(x + p.fx * u * 0.5, y - u * 1.4); g.lineTo(rx, ry); g.stroke();
            g.save(); g.translate(rx, ry); g.rotate(Math.atan2(p.fy, p.fx) + Math.PI / 2);
            const rw = (p.big ? 2 : 1) * u * 1.3;
            draw.roundRect(g, -rw, -u * 0.32, rw * 2, u * 0.64, u * 0.3); g.fillStyle = col; g.fill();
            g.lineWidth = Math.max(1, u * 0.08); g.strokeStyle = C.dark(col, 0.4); g.stroke();
            g.restore();
          };
          if (p.fy < 0) roller();
          const hs = hash(p.id);
          PP.footballer.draw(g, x, y, u, {
            shirt: col, shorts: '#343a40', socks: col, skin: PP.SKINS[hs % PP.SKINS.length], hair: (hs >> 3) % 7, hairColor: PP.HAIR_COLORS[(hs >> 6) % PP.HAIR_COLORS.length],
            number: '', face: [p.fx, p.fy], walk: v.walk, moving: Math.min(1, Math.hypot(p.vx, p.vy) / 200),
            pose: p.stun ? 'down' : st.phase === 'over' ? (topSlot() === p.slot ? 'celebrate' : 'sad') : Math.hypot(p.vx, p.vy) > 30 ? 'run' : 'idle',
            dir: p.fx >= 0 ? 1 : -1, t: clock,
          });
          if (p.fy >= 0) roller();
          if (p.stun && !low) { for (let i = 0; i < 3; i++) { const a = clock * 6 + i * 2.1; draw.text(g, '★', x + Math.cos(a) * u, y - u * 3.2 + Math.sin(a) * u * 0.3, u * 0.6, '#ffe066'); } }
          draw.pill(g, nameOf(p), x, y - u * 3.6, Math.max(10, u * 0.55), C.dark(col, 0.3), '#fff');
        }
        // paint bombs in flight
        for (const [bx, by, t, slot] of st.blobs) {
          const hgt = Math.sin(Math.PI * t) * 90 * L.s;
          g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(X(bx), Y(by), 10 * L.s, 4 * L.s, 0, 0, Math.PI * 2); g.fill();
          g.fillStyle = slotColor[slot] || '#fff'; g.beginPath(); g.arc(X(bx), Y(by) - hgt, 12 * L.s, 0, Math.PI * 2); g.fill();
          g.strokeStyle = '#fff'; g.lineWidth = 2 * L.s; g.stroke();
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

      function topSlot() {
        const sh = st.final || st.share;
        let best = null;
        for (const k in sh) if (best === null || sh[k] > sh[best]) best = k;
        return best === null ? null : Number(best);
      }
      function slotLabel(slot) {
        if (api.teams) return api.teams.names[slot];
        const p = st.ps.find((q) => q.slot === slot);
        return p ? nameOf(p) : '?';
      }

      function hud(g, w, h, hudH) {
        g.fillStyle = 'rgba(8,10,25,0.88)'; g.fillRect(0, 0, w, hudH);
        const secs = Math.ceil(st.time);
        draw.text(g, `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, 16, hudH / 2, Math.min(26, hudH * 0.45), secs <= 10 ? '#ff8787' : '#fff', 'left', 900);
        // share bar
        const bx = Math.min(140, w * 0.12), bw = w - bx - 16, by = hudH * 0.25, bh = hudH * 0.5;
        draw.roundRect(g, bx, by, bw, bh, bh / 2); g.fillStyle = '#343a40'; g.fill();
        g.save(); draw.roundRect(g, bx, by, bw, bh, bh / 2); g.clip();
        let x = bx;
        const slots = Object.keys(st.share).map(Number).sort((a, b) => st.share[b] - st.share[a]);
        for (const s of slots) {
          const sw = (bw * st.share[s]) / 100;
          g.fillStyle = slotColor[s] || '#888'; g.fillRect(x, by, sw + 0.5, bh);
          if (sw > 70) draw.text(g, `${slotLabel(s)} ${Math.round(st.share[s])}%`, x + sw / 2, by + bh / 2, Math.min(14, bh * 0.55), '#fff', 'center', 900);
          x += sw;
        }
        g.restore();
        const big = Math.min(w, h);
        if (st.phase === 'countdown') draw.bigText(g, String(Math.max(1, Math.ceil(st.t))), w / 2, h / 2, big * 0.2, '#fff');
        else if (clock - goAt < 0.8) { g.globalAlpha = 1 - (clock - goAt) / 0.8; draw.bigText(g, 'PAINT!', w / 2, h / 2, big * 0.15, '#ff4d6d'); g.globalAlpha = 1; }
        if (clock - hurryAt < 2 && st.phase === 'play') { g.globalAlpha = Math.min(1, (2 - (clock - hurryAt)) * 2); draw.pill(g, '⏰ 10 SECONDS LEFT!', w / 2, hudH + 36, 24, '#e03131', '#fff'); g.globalAlpha = 1; }
        if (st.phase === 'over') {
          const t = clock - overAt, kk = ease.outCubic(ease.clamp01(t / 0.5)), bh2 = big * 0.2;
          g.fillStyle = 'rgba(10,12,30,0.88)'; g.fillRect(-w * (1 - kk), h / 2 - bh2 / 2, w, bh2);
          const top = topSlot();
          draw.bigText(g, top === null ? 'Nobody painted!' : `🎨 ${slotLabel(top)} wins with ${Math.round((st.final || st.share)[top])}%!`, w / 2 - w * (1 - kk), h / 2, big * 0.06, slotColor[top] || '#fff');
        }
      }

      return {
        update(s) {
          const prev = st;
          st = s;
          stAt = clock;
          for (const p of s.ps) slotColor[p.slot] = p.color;
          ensurePaint();
          if (s.full) {
            for (let i = 0; i < s.full.length; i++) {
              const v = s.full[i] === '.' ? -1 : s.full.charCodeAt(i) - 65;
              if (v !== grid[i]) { grid[i] = v; if (v >= 0) paintCell(i, v); }
            }
          }
          for (let i = 0; i < s.cells.length; i += 2) { grid[s.cells[i]] = s.cells[i + 1]; paintCell(s.cells[i], s.cells[i + 1]); }
          if (s.phase === 'over' && (!prev || prev.phase !== 'over')) { overAt = clock; sfx.win(); }
          for (const e of s.ev || []) {
            const p = s.ps.find((q) => q.id === e.id);
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { goAt = clock; sfx.go(); }
            else if (e.e === 'throw') sfx.beep(500, 0.1, 'sine', 0.06);
            else if (e.e === 'splat') { sfx.bump(260); fx.burst(X(e.x), Y(e.y), slotColor[e.slot] || '#fff', 18, 260); fx.ring(X(e.x), Y(e.y), 8, 90 * L.s, slotColor[e.slot] || '#fff', 0.3); }
            else if (e.e === 'dash') sfx.dash();
            else if (e.e === 'splatted' && p) { sfx.hit(); fx.shake(0.12, 5); pops.push({ str: 'SPLAT!', x: X(p.x), y: Y(p.y) - 60 * L.s, c: '#fff', size: 22, t0: clock }); }
            else if (e.e === 'bucket' && p) { sfx.finish(); pops.push({ str: 'BIG ROLLER!', x: X(p.x), y: Y(p.y) - 60 * L.s, c: '#ffe066', size: 20, t0: clock }); }
            else if (e.e === 'hurry') { hurryAt = clock; sfx.question(); }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
