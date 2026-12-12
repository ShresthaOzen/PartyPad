/* Air Hockey - host renderer. Cached table (rails, air holes, lines, goals), mallets in team colours with the
 * player's name, a puck with a speed trail, goal flash and confetti.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const SIDE = [{ name: 'Red', c: '#ff5d73' }, { name: 'Blue', c: '#4dabf7' }];

  PartyGames.hockey = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0, goAt = -10, goalAt = -10, goalSide = 0, goalId = null, goldenAt = -10;
      const fx = PP.fx();
      const trail = [];
      const view = new Map();
      const L = { s: 1, ox: 0, oy: 0 };
      const X = (x) => L.ox + x * L.s;
      const Y = (y) => L.oy + y * L.s;
      const nameOf = (m) => (m.cpu ? m.name : api.player(m.id).name);

      const table = PP.layer((g, w, h, low) => {
        const s = L.s, W = st.W, H = st.H, rail = 26 * s;
        g.fillStyle = '#12142b'; g.fillRect(0, 0, w, h);
        // rails
        draw.roundRect(g, X(0) - rail, Y(0) - rail, W * s + rail * 2, H * s + rail * 2, rail);
        g.fillStyle = '#2b2f4a'; g.fill();
        draw.roundRect(g, X(0) - rail * 0.5, Y(0) - rail * 0.5, W * s + rail, H * s + rail, rail * 0.6);
        g.fillStyle = '#3d4266'; g.fill();
        // surface
        if (!low) { const gr = g.createRadialGradient(X(W / 2), Y(H / 2), 0, X(W / 2), Y(H / 2), W * s * 0.6); gr.addColorStop(0, '#f8fbff'); gr.addColorStop(1, '#dbe7f3'); g.fillStyle = gr; }
        else g.fillStyle = '#edf3f9';
        g.fillRect(X(0), Y(0), W * s, H * s);
        if (!low) { g.fillStyle = 'rgba(80,110,150,0.18)'; for (let y = 20; y < H; y += 34) for (let x = 20; x < W; x += 34) g.fillRect(X(x) - 1, Y(y) - 1, 2.2, 2.2); }
        // lines
        g.strokeStyle = 'rgba(224,49,49,0.55)'; g.lineWidth = 5 * s;
        g.beginPath(); g.moveTo(X(W / 2), Y(0)); g.lineTo(X(W / 2), Y(H)); g.stroke();
        g.beginPath(); g.arc(X(W / 2), Y(H / 2), 90 * s, 0, Math.PI * 2); g.stroke();
        g.lineWidth = 3 * s;
        for (const [side, gx] of [[0, 0], [1, W]]) {
          g.strokeStyle = C.alpha(SIDE[side].c, 0.6);
          g.beginPath(); g.arc(X(gx), Y(H / 2), 150 * s, side === 0 ? -Math.PI / 2 : Math.PI / 2, side === 0 ? Math.PI / 2 : Math.PI * 1.5); g.stroke();
          g.fillStyle = C.alpha(SIDE[side].c, 0.12);
          g.fillRect(side === 0 ? X(0) : X(W / 2), Y(0), W * s / 2, H * s);
          // goal mouth
          g.fillStyle = '#0b0d1c';
          g.fillRect(side === 0 ? X(0) - rail : X(W), Y(H / 2 - st.GOAL / 2), rail, st.GOAL * s);
          g.fillStyle = SIDE[side].c;
          g.fillRect(side === 0 ? X(0) - 4 * s : X(W), Y(H / 2 - st.GOAL / 2) - 6 * s, 4 * s, 6 * s);
          g.fillRect(side === 0 ? X(0) - 4 * s : X(W), Y(H / 2 + st.GOAL / 2), 4 * s, 6 * s);
        }
      });

      function mallet(g, x, y, r, col, smash) {
        g.fillStyle = 'rgba(0,0,0,0.22)'; g.beginPath(); g.ellipse(x + r * 0.12, y + r * 0.2, r, r * 0.95, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.dark(col, 0.35); g.beginPath(); g.arc(x, y + r * 0.08, r, 0, Math.PI * 2); g.fill();
        g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.light(col, 0.25); g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.dark(col, 0.2); g.beginPath(); g.arc(x, y - r * 0.05, r * 0.38, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.light(col, 0.5); g.beginPath(); g.arc(x - r * 0.1, y - r * 0.18, r * 0.22, 0, Math.PI * 2); g.fill();
        if (smash) { g.strokeStyle = '#fff'; g.lineWidth = r * 0.12; g.beginPath(); g.arc(x, y, r * 1.15, 0, Math.PI * 2); g.stroke(); }
      }

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const hudH = Math.max(60, h * 0.1);
        L.s = Math.min((w - 80) / st.W, (h - hudH - 60) / st.H);
        L.ox = (w - st.W * L.s) / 2;
        L.oy = hudH + 20 + (h - hudH - 40 - st.H * L.s) / 2;
        g.save();
        fx.apply(g, dt);
        table.draw(g, w, h, `${Math.round(L.s * 1000)}`);
        // puck (extrapolated a little for smoothness) + trail
        const age = Math.min(0.05, clock - stAt);
        const [px0, py0, pvx, pvy] = st.puck;
        const px = st.phase === 'play' ? px0 + pvx * age : px0, py = st.phase === 'play' ? py0 + pvy * age : py0;
        const spd = Math.hypot(pvx, pvy);
        trail.push([px, py, clock]);
        while (trail.length && clock - trail[0][2] > 0.15) trail.shift();
        if (spd > 400 && trail.length > 1) {
          g.strokeStyle = C.alpha(spd > 1000 ? '#ff922b' : '#748ffc', 0.35); g.lineCap = 'round'; g.lineWidth = st.PR * L.s * 1.4;
          g.beginPath(); g.moveTo(X(trail[0][0]), Y(trail[0][1])); for (const [tx, ty] of trail) g.lineTo(X(tx), Y(ty)); g.stroke();
        }
        if (st.phase !== 'goal' || clock - goalAt < 0.15) {
          const r = st.PR * L.s;
          g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(X(px) + r * 0.15, Y(py) + r * 0.25, r, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#212529'; g.beginPath(); g.arc(X(px), Y(py), r, 0, Math.PI * 2); g.fill();
          g.strokeStyle = spd > 1000 ? '#ff922b' : '#495057'; g.lineWidth = r * 0.2; g.beginPath(); g.arc(X(px), Y(py), r * 0.7, 0, Math.PI * 2); g.stroke();
        }
        // mallets
        const k = 1 - Math.exp(-dt * 25);
        for (const m of st.ms) {
          let v = view.get(m.id);
          if (!v) { v = { x: m.x, y: m.y }; view.set(m.id, v); }
          v.x += (m.x + m.vx * age - v.x) * k; v.y += (m.y + m.vy * age - v.y) * k;
          const col = m.cpu ? C.mix(SIDE[m.side].c, '#868e96', 0.35) : (api.player(m.id).color || SIDE[m.side].c);
          mallet(g, X(v.x), Y(v.y), st.MR * L.s, col, m.smash);
          g.strokeStyle = SIDE[m.side].c; g.lineWidth = 3 * L.s; g.beginPath(); g.arc(X(v.x), Y(v.y), st.MR * L.s + 3 * L.s, 0, Math.PI * 2); g.stroke();
          draw.pill(g, nameOf(m), X(v.x), Y(v.y) - st.MR * L.s - 16 * L.s, Math.max(11, 15 * L.s), C.dark(SIDE[m.side].c, 0.35), '#fff');
        }
        fx.draw(g, dt);
        g.restore();
        // goal flash
        const gt = clock - goalAt;
        if (gt < 0.5) { g.fillStyle = C.alpha(SIDE[goalSide].c, 0.35 * (1 - gt / 0.5)); g.fillRect(0, 0, w, h); }
        hud(g, w, h, hudH);
      });

      function hud(g, w, h, hudH) {
        g.fillStyle = 'rgba(8,10,25,0.9)'; g.fillRect(0, 0, w, hudH);
        const sz = Math.min(44, hudH * 0.62);
        for (const side of [0, 1]) {
          const x = w / 2 + (side === 0 ? -1 : 1) * sz * 1.6;
          draw.roundRect(g, x - sz * 1.1, hudH * 0.12, sz * 2.2, hudH * 0.76, sz * 0.3);
          g.fillStyle = SIDE[side].c; g.fill();
          const pop = goalSide === side ? 1 + 0.4 * Math.max(0, 1 - (clock - goalAt) / 0.4) : 1;
          draw.text(g, String(st.score[side]), x, hudH / 2, sz * pop, '#fff', 'center', 900);
          const names = st.ms.filter((m) => m.side === side).map(nameOf).join(' & ');
          draw.text(g, names, side === 0 ? x - sz * 1.4 : x + sz * 1.4, hudH / 2, Math.min(20, hudH * 0.3), '#fff', side === 0 ? 'right' : 'left', 800);
        }
        const secs = st.clock;
        draw.text(g, st.golden ? 'GOLDEN GOAL' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, w / 2, hudH / 2, Math.min(18, hudH * 0.28), st.golden ? '#ffd43b' : secs <= 10 ? '#ff8787' : '#ced4da', 'center', 900);
        draw.text(g, `first to ${st.target}`, w - 14, hudH / 2, Math.min(14, hudH * 0.24), '#868e96', 'right', 700);
        const big = Math.min(w, h);
        if (st.phase === 'ready' && st.t > 0) draw.bigText(g, 'READY', w / 2, h / 2 + hudH / 2, big * 0.1, '#fff');
        else if (clock - goAt < 0.7) { g.globalAlpha = 1 - (clock - goAt) / 0.7; draw.bigText(g, 'GO!', w / 2, h / 2 + hudH / 2, big * 0.13, '#69db7c'); g.globalAlpha = 1; }
        if (st.phase === 'goal') {
          const t = clock - goalAt;
          const who = st.ms.find((m) => m.id === goalId);
          draw.bigText(g, 'GOAL!', w / 2, h / 2, big * 0.16 * ease.outBack(ease.clamp01(t / 0.35)), SIDE[goalSide].c);
          if (who) draw.pill(g, nameOf(who), w / 2, h / 2 + big * 0.12, 24, 'rgba(10,12,30,0.85)', '#fff');
        }
        if (clock - goldenAt < 2.5) draw.pill(g, '⚡ Tied! Next goal wins', w / 2, hudH + 34, 24, '#f08c00', '#fff');
        if (st.phase === 'over') {
          const win = st.score[0] > st.score[1] ? 0 : 1;
          g.fillStyle = 'rgba(10,12,30,0.8)'; g.fillRect(0, h / 2 - big * 0.1, w, big * 0.2);
          draw.bigText(g, `${SIDE[win].name} wins ${st.score[win]}-${st.score[1 - win]}!`, w / 2, h / 2, big * 0.08, SIDE[win].c);
        }
      }

      return {
        update(s) {
          st = s;
          stAt = clock;
          for (const e of s.ev || []) {
            if (e.e === 'go') { goAt = clock; sfx.go(); }
            else if (e.e === 'hit') {
              const v = Math.min(1, e.v / 1200);
              sfx.beep(300 + v * 500, 0.05, 'square', 0.04 + v * 0.06);
              if (e.v > 700) { fx.burst(X(e.x), Y(e.y), '#ffe066', Math.round(6 + v * 10), 160 + v * 200); fx.shake(0.06, 2 + v * 4); }
            } else if (e.e === 'wall') sfx.beep(180, 0.04, 'triangle', 0.04);
            else if (e.e === 'smash') sfx.dash();
            else if (e.e === 'goal') {
              goalAt = clock; goalSide = e.side; goalId = e.id;
              sfx.finish(); fx.shake(0.3, 10);
              const gx = e.side === 0 ? X(s.W) : X(0);
              fx.confetti(gx, Y(s.H / 2), [SIDE[e.side].c, '#fff', '#ffe066'], PP.settings.low ? 25 : 60);
            } else if (e.e === 'golden') { goldenAt = clock; sfx.reveal(); }
            else if (e.e === 'win') sfx.win();
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
