/* Tower Up - host renderer.
 * One column per builder, side by side. Each column has its own camera that rises with its tower; the sky
 * darkens towards space as you climb. Floors are flat building blocks with windows, the sliding floor hangs
 * from a crane cable, sliced-off overhangs tumble away, wind gusts show as streaks.
 * Per frame: a sky rect + a few clouds per column, ~25 floor rects, a handful of particles. No cached layer
 * is needed (nothing static is expensive); low graphics skips windows, gradients and stars.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;

  PartyGames.tower = {
    create(stage, api) {
      let st = null, clock = 0, goAt = -10, overAt = -10, overWin = null;
      const views = new Map(); // tower id -> { blocks: [[x, w]], camY, popT, popS }
      const pieces = []; // tumbling cut-offs: { id, x, y, w, vx, vy, a, va, t }
      const streaks = []; // wind streaks: { col, x, y, len, t }
      const banners = []; // power messages
      const fx = PP.fx();
      const nameOf = (t) => (t.cpu ? t.name : api.player(t.id).name);
      const colorOf = (t) => (t.cpu ? t.color : api.player(t.id).color);
      const POWER_TXT = { wind: '💨 WIND', speed: '⚡ SPEED', shrink: '✂ SHRINK' };
      // cloud positions in tower space (same for every column, drawn with parallax)
      const rnd = PP.rng(7);
      const CLOUDS = Array.from({ length: 40 }, (_, i) => ({ x: (rnd() * 2 - 1) * 230, y: 220 + i * 150 + rnd() * 90, s: 0.6 + rnd() * 0.8 }));
      const STARS = Array.from({ length: 50 }, () => [rnd(), rnd(), 0.5 + rnd() * 1.4]);

      function viewOf(t) {
        let v = views.get(t.id);
        if (!v) { v = { blocks: [], camY: 0, popT: -10, popS: '', flash: -10 }; views.set(t.id, v); }
        return v;
      }

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const n = st.towers.length;
        const hudH = Math.max(60, h * 0.085);
        const colW = w / n;
        const viewH = h - hudH;
        const s = Math.min(colW / 430, viewH / 560);
        const visH = viewH / s; // world units visible in a column
        const groundPx = h - 34;
        g.save();
        fx.apply(g, dt);
        g.fillStyle = '#14102e';
        g.fillRect(0, 0, w, h);

        st.towers.forEach((t, i) => {
          const v = viewOf(t);
          const x0 = i * colW, cx = x0 + colW / 2;
          // camera: keep the sliding floor in the upper part of the view
          const topY = t.n * st.FH;
          const want = Math.max(0, topY + st.DROP_H + 110 - visH);
          v.camY += (want - v.camY) * (1 - Math.exp(-dt * 3));
          const X = (x) => cx + x * s;
          const Y = (y) => groundPx - (y - v.camY) * s;

          g.save();
          g.beginPath(); g.rect(x0, hudH, colW, viewH); g.clip();
          // sky: darker the higher the camera is
          const alt = Math.min(1, v.camY / Math.max(1, st.goal * st.FH)); // 0 on the ground, 1 at the goal
          const skyTop = C.mix('#6ec6ff', '#191a4a', Math.min(1, alt * 1.15));
          const skyLow = C.mix('#bfe6ff', '#2f2f7a', Math.min(1, alt * 1.15));
          if (low) g.fillStyle = skyTop;
          else { const gr = g.createLinearGradient(0, hudH, 0, h); gr.addColorStop(0, skyTop); gr.addColorStop(1, skyLow); g.fillStyle = gr; }
          g.fillRect(x0, hudH, colW, viewH);
          if (!low && alt > 0.45) {
            g.fillStyle = `rgba(255,255,255,${Math.min(0.9, (alt - 0.45) * 2)})`;
            for (const [sx, sy, r] of STARS) g.fillRect(x0 + sx * colW, hudH + sy * viewH, r, r);
          }
          // clouds (parallax)
          g.fillStyle = `rgba(255,255,255,${0.75 - alt * 0.4})`;
          for (const c of CLOUDS) {
            const yy = groundPx - (c.y - v.camY * 0.7) * s;
            if (yy < hudH - 60 || yy > h + 60) continue;
            const xx = cx + c.x * s, r = 26 * c.s * s;
            g.beginPath();
            g.ellipse(xx, yy, r * 1.6, r * 0.7, 0, 0, Math.PI * 2);
            g.ellipse(xx - r * 0.8, yy + r * 0.15, r, r * 0.55, 0, 0, Math.PI * 2);
            g.ellipse(xx + r * 0.9, yy + r * 0.2, r * 0.9, r * 0.5, 0, 0, Math.PI * 2);
            g.fill();
          }
          // goal line
          const gy = Y(st.goal * st.FH);
          if (gy > hudH - 10 && gy < h) {
            g.setLineDash([10, 8]);
            g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3;
            g.beginPath(); g.moveTo(x0, gy); g.lineTo(x0 + colW, gy); g.stroke();
            g.setLineDash([]);
            draw.pill(g, `🏁 ${st.goal}`, x0 + 34, gy - 14, 13, 'rgba(0,0,0,0.55)', '#fff');
          }
          // ground + plinth
          const g0 = Y(0);
          if (g0 < h + 40) {
            g.fillStyle = '#4caf50'; g.fillRect(x0, g0, colW, h - g0);
            g.fillStyle = '#3d8b40'; g.fillRect(x0, g0, colW, 6);
            g.fillStyle = '#868e96';
            g.fillRect(X(-(st.W0 + 30) / 2), g0 - 8, (st.W0 + 30) * s, 10);
          }
          // floors
          const col = colorOf(t);
          const light = C.light(col, 0.18), dark = C.dark(col, 0.35), win = C.light(col, 0.75);
          const fh = st.FH * s;
          const first = Math.max(0, Math.floor((v.camY - 10) / st.FH));
          const last = Math.min(t.n - 1, Math.ceil((v.camY + visH) / st.FH));
          let known = null;
          for (let k = first; k <= last; k++) {
            const b = v.blocks[k] || known || [0, st.W0];
            known = b;
            const bx = X(b[0] - b[1] / 2), by = Y((k + 1) * st.FH), bw = b[1] * s;
            g.fillStyle = k % 2 ? col : light;
            g.fillRect(bx, by, bw, fh);
            g.fillStyle = dark;
            g.fillRect(bx, by + fh - Math.max(2, fh * 0.12), bw, Math.max(2, fh * 0.12));
            if (!low && bw > 18) {
              g.fillStyle = win;
              const ww = Math.max(3, 9 * s), wh = fh * 0.38;
              for (let wx = bx + ww * 0.8; wx + ww < bx + bw - ww * 0.3; wx += ww * 2.1) g.fillRect(wx, by + fh * 0.22, ww, wh);
            }
          }
          // the floor in play (+ crane cable and drop guides)
          if (t.cur && !t.fin && !t.out) {
            const c = t.cur;
            const bx = X(c.x - c.w / 2), by = Y(c.y + st.FH), bw = c.w * s;
            if (!c.fall) {
              g.strokeStyle = 'rgba(40,40,60,0.85)'; g.lineWidth = 2;
              g.beginPath(); g.moveTo(X(c.x), hudH); g.lineTo(X(c.x), by - 8); g.stroke();
              g.fillStyle = '#ffd43b';
              g.beginPath(); g.moveTo(X(c.x) - 8, by - 8); g.lineTo(X(c.x) + 8, by - 8); g.lineTo(X(c.x), by); g.closePath(); g.fill();
              // guides down to the top of the tower: line them up!
              g.setLineDash([4, 6]); g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 1.5;
              g.beginPath(); g.moveTo(bx, by + fh); g.lineTo(bx, Y(topY)); g.moveTo(bx + bw, by + fh); g.lineTo(bx + bw, Y(topY)); g.stroke();
              g.setLineDash([]);
            }
            g.fillStyle = C.light(col, 0.3);
            g.fillRect(bx, by, bw, fh);
            g.strokeStyle = '#fff'; g.lineWidth = 2;
            g.strokeRect(bx + 1, by + 1, bw - 2, fh - 2);
          }
          // tumbling cut-offs of this tower
          for (const p of pieces) {
            if (p.id !== t.id) continue;
            g.save();
            g.translate(X(p.x), Y(p.y));
            g.rotate(p.a);
            g.globalAlpha = Math.max(0, 1 - p.t / 1.6);
            g.fillStyle = col;
            g.fillRect((-p.w / 2) * s, (-st.FH / 2) * s, p.w * s, fh);
            g.restore();
          }
          // wind streaks
          const windDir = (st.wind.on ? st.wind.dir : 0) || t.wind;
          if (windDir) {
            if (!PP.reducedMotion() && streaks.filter((q) => q.col === i).length < (low ? 6 : 14) && Math.random() < 0.5) {
              streaks.push({ col: i, x: windDir > 0 ? -0.1 : 1.1, y: Math.random(), len: 0.08 + Math.random() * 0.12, dir: windDir, t: 0 });
            }
          }
          g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 2;
          for (const q of streaks) {
            if (q.col !== i) continue;
            const sx = x0 + q.x * colW, sy = hudH + q.y * viewH;
            g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx - q.dir * q.len * colW, sy); g.stroke();
          }
          if (st.wind.warn && Math.sin(clock * 12) > -0.3) draw.pill(g, st.wind.dir > 0 ? 'WIND →' : '← WIND', cx, hudH + viewH * 0.28, 16, 'rgba(10,12,30,0.75)', '#ffe066');
          // debuff badges
          const badges = [];
          if (t.wind) badges.push('💨 WIND');
          if (t.speed) badges.push('⚡ FAST');
          if (t.shrink) badges.push(`✂ ×${t.shrink}`);
          badges.forEach((b, k) => draw.pill(g, b, cx, hudH + 62 + k * 26, 13, 'rgba(201,42,42,0.85)', '#fff'));
          // perfect pop
          const pt = clock - v.popT;
          if (pt < 1) {
            g.globalAlpha = 1 - ease.clamp01((pt - 0.6) / 0.4);
            draw.bigText(g, v.popS, cx, Y(topY) - 50 - pt * 30, Math.max(18, 26 * s) * ease.outBack(ease.clamp01(pt / 0.25)), '#ffe066');
            g.globalAlpha = 1;
          }
          // finished / out
          if (t.fin || t.out) {
            g.fillStyle = t.out ? 'rgba(20,10,30,0.45)' : 'rgba(255,255,255,0.12)';
            g.fillRect(x0, hudH, colW, viewH);
            draw.bigText(g, t.fin ? `🏁 ${ordinal(t.fin)}` : '💔 OUT', cx, hudH + viewH * 0.45, Math.min(64, colW * 0.18), t.fin ? '#ffe066' : '#ff8787');
          }
          // hit flash
          const ft = clock - v.flash;
          if (ft < 0.35) { g.fillStyle = `rgba(255,80,80,${0.35 * (1 - ft / 0.35)})`; g.fillRect(x0, hudH, colW, viewH); }
          g.restore();

          // column header: name, floors, hearts, power
          const hy = hudH + 22;
          draw.pill(g, nameOf(t), cx, hy, Math.max(12, Math.min(17, colW * 0.05)), C.dark(col, 0.25), '#fff');
          const info = `${t.n}/${st.goal}  ${'♥'.repeat(Math.max(0, t.hearts))}${'♡'.repeat(Math.max(0, st.maxHearts - t.hearts))}`;
          draw.text(g, info, cx, hy + 24, 13, '#fff');
          for (let k = 0; k < 3; k++) {
            g.beginPath(); g.arc(cx + 70 + k * 13 - (colW < 260 ? 40 : 0), hy, 5, 0, Math.PI * 2);
            g.fillStyle = t.pw ? '#ffe066' : t.power > k ? '#74c0fc' : 'rgba(255,255,255,0.25)';
            g.fill();
          }
          if (i > 0) { g.fillStyle = 'rgba(10,8,30,0.9)'; g.fillRect(x0 - 1.5, hudH, 3, viewH); }
        });

        // update particles
        for (let k = pieces.length - 1; k >= 0; k--) {
          const p = pieces[k];
          p.t += dt; p.vy -= 1500 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt;
          if (p.t > 1.6) pieces.splice(k, 1);
        }
        for (let k = streaks.length - 1; k >= 0; k--) {
          const q = streaks[k];
          q.x += q.dir * dt * 1.6;
          if (q.x < -0.3 || q.x > 1.3) streaks.splice(k, 1);
        }

        fx.draw(g, dt);
        g.restore();

        // HUD
        g.fillStyle = 'rgba(8,10,25,0.9)';
        g.fillRect(0, 0, w, hudH);
        const secs = Math.ceil(st.time);
        draw.text(g, `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, w / 2, hudH * 0.5, Math.min(30, hudH * 0.45), secs <= 15 ? '#ff8787' : '#fff', 'center', 900);
        draw.text(g, `🏗️ First to ${st.goal} floors`, 18, hudH * 0.5, 16, '#d0c9ff', 'left');
        const wtxt = st.wind.on ? (st.wind.dir > 0 ? '💨 Gust →' : '← Gust 💨') : st.wind.warn ? 'Wind coming…' : '';
        if (wtxt) draw.text(g, wtxt, w - 18, hudH * 0.5, 16, '#ffe066', 'right');
        for (let k = banners.length - 1; k >= 0; k--) {
          const b = banners[k];
          const t = clock - b.t0;
          if (t > 2.4) { banners.splice(k, 1); continue; }
          g.globalAlpha = 1 - ease.clamp01((t - 1.9) / 0.5);
          draw.pill(g, b.str, w / 2, hudH + 26 + k * 34 + 60, 18, b.c, '#fff');
          g.globalAlpha = 1;
        }

        // overlays
        const big = Math.min(w, h);
        if (st.phase === 'intro') {
          const num = Math.max(1, Math.ceil(st.t));
          const q = ease.clamp01(num - st.t);
          g.globalAlpha = q > 0.8 ? 1 - (q - 0.8) / 0.2 : 1;
          draw.bigText(g, String(num), w / 2, h / 2, big * 0.2 * (q < 0.3 ? 1.5 - 0.5 * ease.outBack(q / 0.3) : 1), '#fff');
          g.globalAlpha = 1;
          draw.pill(g, 'Tap DROP when the floor is right above your tower!', w / 2, h / 2 + big * 0.15, 20, 'rgba(10,12,30,0.8)', '#fff');
        } else if (clock - goAt < 0.8) {
          g.globalAlpha = 1 - (clock - goAt) / 0.8;
          draw.bigText(g, 'BUILD!', w / 2, h / 2, big * 0.14, '#69db7c');
          g.globalAlpha = 1;
        }
        if (st.phase === 'over' && overWin) {
          const t = clock - overAt;
          const k = ease.outCubic(ease.clamp01(t / 0.5));
          const tw = st.towers.find((q) => q.id === overWin);
          if (tw) {
            g.fillStyle = C.alpha(colorOf(tw), 0.9);
            g.fillRect(-w * (1 - k), h / 2 - big * 0.1, w, big * 0.2);
            draw.bigText(g, `${nameOf(tw)} wins!`, w / 2 - w * (1 - k), h / 2, big * 0.07, '#fff', 'rgba(0,0,0,0.4)');
          }
        }
      });

      function colCenter(id) {
        if (!st) return [0, 0];
        const i = st.towers.findIndex((t) => t.id === id);
        const w = stage.clientWidth || 1, h = stage.clientHeight || 1;
        return [(i + 0.5) * (w / st.towers.length), h * 0.4];
      }

      return {
        update(s) {
          st = s;
          for (const t of s.towers) {
            const v = viewOf(t);
            t.top.forEach((b, k) => { v.blocks[t.base + k] = b; });
            v.blocks.length = t.n;
          }
          for (const e of s.ev || []) {
            const t = s.towers.find((q) => q.id === e.id);
            const v = t ? viewOf(t) : null;
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { sfx.go(); goAt = clock; }
            else if (e.e === 'drop') sfx.beep(520, 0.05, 'triangle', 0.05);
            else if (e.e === 'land') {
              sfx.beep(e.perfect ? 880 : 160, e.perfect ? 0.1 : 0.08, 'triangle', e.perfect ? 0.1 : 0.16);
              if (e.perfect && v) { v.popT = clock; v.popS = e.streak > 1 ? `PERFECT ×${e.streak}` : 'PERFECT!'; }
            } else if (e.e === 'cut') {
              pieces.push({ id: e.id, x: e.x, y: e.y + s.FH / 2, w: e.w, vx: e.side * (60 + Math.random() * 80), vy: 80, a: 0, va: e.side * (2 + Math.random() * 3), t: 0 });
            } else if (e.e === 'miss') {
              pieces.push({ id: e.id, x: e.x, y: e.y + s.FH / 2, w: e.w, vx: (Math.random() - 0.5) * 120, vy: 0, a: 0, va: (Math.random() - 0.5) * 6, t: 0 });
              sfx.out();
              if (v) v.flash = clock;
            } else if (e.e === 'charged') sfx.ready();
            else if (e.e === 'power') {
              const from = s.towers.find((q) => q.id === e.id), to = s.towers.find((q) => q.id === e.to);
              if (from && to) banners.push({ str: `${nameOf(from)} → ${POWER_TXT[e.kind] || e.kind} → ${nameOf(to)}`, c: C.dark(colorOf(from), 0.2), t0: clock });
              const tv = to ? viewOf(to) : null;
              if (tv) tv.flash = clock;
              const [x, y] = colCenter(e.to);
              fx.ring(x, y, 10, 160, '#ff6b6b', 0.4);
              sfx.hit();
            } else if (e.e === 'windwarn') sfx.beep(300, 0.25, 'sawtooth', 0.04);
            else if (e.e === 'wind') sfx.dash();
            else if (e.e === 'finish') {
              sfx.finish();
              const [x, y] = colCenter(e.id);
              if (t) fx.confetti(x, y, [colorOf(t), '#fff', '#ffe066'], 40);
            } else if (e.e === 'out') sfx.out();
            else if (e.e === 'over') { overAt = clock; overWin = e.win; sfx.win(); }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };

  function ordinal(n) { return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'); }
})();
