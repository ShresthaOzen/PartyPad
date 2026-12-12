/* Sumo Bumpers - host renderer (uses the graphics kit: token, fx, banner) */
(function () {
  'use strict';
  const { draw, sfx } = PP;

  PartyGames.sumo = {
    create(stage, api) {
      let st = null;
      let goAt = -10;
      let clock = 0;
      const pos = new Map(); // smoothed positions
      const fx = PP.fx();
      const teams = api.teams; // { names, colors } or null
      let layout = { cx: 0, cy: 0, sc: 1 };

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const R0 = st.R0, PR = st.PR;
        const hudH = Math.max(70, h * 0.11);
        const avail = Math.min(w, h - hudH);
        const sc = avail / (2 * (R0 + PR) * 1.06);
        const cx = w / 2;
        const cy = hudH + (h - hudH) / 2;
        layout = { cx, cy, sc };

        // ---------- HUD ----------
        if (teams) {
          const t0 = st.teamWins[0], t1 = st.teamWins[1];
          draw.text(g, `${teams.names[0]}  ${t0}`, w / 2 - 40, hudH * 0.42, Math.min(40, hudH * 0.5), teams.colors[0], 'right');
          draw.text(g, '–', w / 2, hudH * 0.42, Math.min(40, hudH * 0.5), '#a9a3d6');
          draw.text(g, `${t1}  ${teams.names[1]}`, w / 2 + 40, hudH * 0.42, Math.min(40, hudH * 0.5), teams.colors[1], 'left');
          draw.text(g, `First to ${st.target}`, w / 2, hudH * 0.82, 14, '#a9a3d6');
        } else {
          const n = st.players.length;
          const chipW = Math.min(190, (w - 40) / n);
          const startX = w / 2 - (chipW * n) / 2;
          st.players.forEach((p, i) => {
            const meta = api.player(p.id);
            const x = startX + i * chipW + chipW / 2;
            draw.emoji(g, meta.avatar, x - chipW * 0.28, hudH * 0.36, Math.min(34, hudH * 0.42));
            draw.text(g, meta.name, x + chipW * 0.06, hudH * 0.3, Math.min(18, chipW * 0.11), '#fff');
            for (let k = 0; k < st.target; k++) {
              g.beginPath();
              g.arc(x + chipW * 0.08 + (k - (st.target - 1) / 2) * 16, hudH * 0.66, 5.5, 0, Math.PI * 2);
              g.fillStyle = k < p.wins ? meta.color : 'rgba(255,255,255,0.18)';
              g.fill();
            }
          });
        }
        draw.text(g, `Round ${st.round}`, w - 18, hudH * 0.3, 16, '#a9a3d6', 'right');

        g.save();
        fx.apply(g, dt);

        // ---------- platform ----------
        g.beginPath();
        g.arc(cx, cy, (R0 + 6) * sc, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255,255,255,0.07)';
        g.lineWidth = 2;
        g.setLineDash([8, 10]);
        g.stroke();
        g.setLineDash([]);

        const ar = st.arenaR * sc;
        if (!low) {
          const glow = g.createRadialGradient(cx, cy, ar * 0.2, cx, cy, ar * 1.25);
          glow.addColorStop(0, 'rgba(139,92,246,0)');
          glow.addColorStop(0.8, 'rgba(139,92,246,0.25)');
          glow.addColorStop(1, 'rgba(139,92,246,0)');
          g.fillStyle = glow;
          g.beginPath();
          g.arc(cx, cy, ar * 1.25, 0, Math.PI * 2);
          g.fill();
          const fill = g.createRadialGradient(cx - ar * 0.25, cy - ar * 0.3, ar * 0.1, cx, cy, ar);
          fill.addColorStop(0, '#4b3a9a');
          fill.addColorStop(1, '#2a1f66');
          g.fillStyle = fill;
        } else {
          g.fillStyle = '#33277a';
        }
        g.beginPath();
        g.arc(cx, cy, ar, 0, Math.PI * 2);
        g.fill();
        g.lineWidth = Math.max(4, 8 * sc);
        g.strokeStyle = st.arenaR < R0 - 5 ? '#fb7185' : '#a78bfa';
        g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.07)';
        g.lineWidth = 2;
        for (let k = 1; k <= 3; k++) {
          g.beginPath();
          g.arc(cx, cy, (ar * k) / 4, 0, Math.PI * 2);
          g.stroke();
        }

        // ---------- players ----------
        const k = 1 - Math.exp(-dt * 28);
        const list = st.players.slice().sort((a, b) => (a.alive === b.alive ? 0 : a.alive ? 1 : -1));
        for (const p of list) {
          const meta = api.player(p.id);
          let s = pos.get(p.id);
          if (!s) { s = { x: p.x, y: p.y }; pos.set(p.id, s); }
          if (!p.alive || st.phase === 'countdown') { s.x = p.x; s.y = p.y; } else { s.x += (p.x - s.x) * k; s.y += (p.y - s.y) * k; }
          const scale = p.alive ? 1 : Math.max(0, 1 - p.fall * 1.6);
          if (scale <= 0) continue;
          const px = cx + s.x * sc;
          const py = cy + s.y * sc;
          const r = PR * sc * scale * (p.heavy ? 1.1 : 1);
          const ring = teams && p.team !== null ? teams.colors[p.team] : null;
          draw.token(g, px, py, r, meta, {
            alpha: p.alive ? 1 : scale,
            glow: p.dash,
            ring,
            label: p.alive ? meta.name : null,
          });
          if (p.alive) {
            // character badge
            draw.emoji(g, p.ch, px + r * 0.85, py - r * 0.85, r * 0.7);
            // dash cooldown ring
            const ready = 1 - p.cd;
            g.beginPath();
            g.arc(px, py, r * 1.32, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ready);
            g.strokeStyle = p.cd > 0 ? 'rgba(255,255,255,0.35)' : '#fff';
            g.lineWidth = Math.max(2, r * 0.1);
            g.stroke();
          }
        }
        fx.draw(g, dt);
        g.restore();

        // ---------- overlays ----------
        if (st.phase === 'countdown') {
          draw.text(g, st.round === 1 ? 'GET READY' : `ROUND ${st.round}`, w / 2, cy - avail * 0.2, 34, '#a9a3d6');
          draw.text(g, String(Math.ceil(st.t)), w / 2, cy, Math.min(w, h) * 0.3, '#fff');
        } else if (st.phase === 'play' && clock - goAt < 0.8) {
          const a = 1 - (clock - goAt) / 0.8;
          g.globalAlpha = a;
          draw.text(g, 'GO!', w / 2, cy, Math.min(w, h) * 0.28 * (1 + (1 - a) * 0.3), '#22d3ee');
          g.globalAlpha = 1;
        } else if (st.phase === 'roundover') {
          if (teams) {
            const t = st.winner;
            draw.banner(g, w, cy, `${teams.names[t]} team wins the round!`, teams.colors[t]);
          } else {
            const wm = st.winner ? api.player(st.winner) : null;
            draw.banner(g, w, cy, wm ? `${wm.avatar} ${wm.name} wins the round!` : 'Draw!', wm ? wm.color : '#fff');
          }
        }
      });

      return {
        update(s) {
          st = s;
          for (const e of s.ev || []) {
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { sfx.go(); goAt = clock; }
            else if (e.e === 'dash') sfx.dash();
            else if (e.e === 'bump') { sfx.bump(e.s); fx.shake(0.12, Math.min(14, e.s / 60)); }
            else if (e.e === 'out') {
              sfx.out();
              const p = s.players.find((q) => q.id === e.id);
              if (p) fx.burst(layout.cx + p.x * layout.sc, layout.cy + p.y * layout.sc, api.player(p.id).color, 22);
            } else if (e.e === 'win') sfx.reveal();
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
