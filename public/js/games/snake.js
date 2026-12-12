/* Snake Arena - host renderer */
(function () {
  'use strict';
  const { draw, sfx } = PP;
  const VEC = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

  PartyGames.snake = {
    create(stage, api) {
      let st = null;
      let clock = 0;
      let goAt = -10;

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const { W, H } = st;
        const hudH = Math.max(64, h * 0.1);
        const cell = Math.floor(Math.min((w - 40) / W, (h - hudH - 24) / H));
        const bw = cell * W, bh = cell * H;
        const bx = Math.floor((w - bw) / 2);
        const by = Math.floor(hudH + (h - hudH - bh) / 2);

        // HUD
        const n = st.snakes.length;
        const chipW = Math.min(200, (w - 140) / n);
        const sx = w / 2 - (chipW * n) / 2;
        st.snakes.forEach((s, i) => {
          const meta = api.player(s.id);
          const x = sx + i * chipW + chipW / 2;
          g.globalAlpha = s.alive ? 1 : 0.35;
          draw.emoji(g, meta.avatar, x - chipW * 0.3, hudH * 0.5, Math.min(32, hudH * 0.45));
          draw.text(g, meta.name, x + chipW * 0.04, hudH * 0.33, Math.min(17, chipW * 0.1), '#fff');
          draw.text(g, s.alive ? String(s.score) : '💀', x + chipW * 0.04, hudH * 0.68, Math.min(24, chipW * 0.15), meta.color);
          g.globalAlpha = 1;
        });
        const mm = Math.floor(st.timeLeft / 60), ss = String(st.timeLeft % 60).padStart(2, '0');
        draw.text(g, `${mm}:${ss}`, w - 20, hudH * 0.5, 22, '#a9a3d6', 'right');

        // board
        g.fillStyle = '#150f3a';
        PP.draw.roundRect(g, bx - 6, by - 6, bw + 12, bh + 12, 16);
        g.fill();
        g.strokeStyle = 'rgba(167,139,250,0.55)';
        g.lineWidth = 3;
        g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.035)';
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x + y) % 2 === 0) g.fillRect(bx + x * cell, by + y * cell, cell, cell);

        // food
        for (const f of st.food) {
          const pulse = 0.82 + Math.sin(clock * 6 + f[0]) * 0.1;
          const fx = bx + f[0] * cell + cell / 2, fy = by + f[1] * cell + cell / 2;
          g.beginPath();
          g.arc(fx, fy, cell * 0.55 * pulse, 0, Math.PI * 2);
          g.fillStyle = 'rgba(251,191,36,0.25)';
          g.fill();
          g.beginPath();
          g.arc(fx, fy, cell * 0.32 * pulse, 0, Math.PI * 2);
          g.fillStyle = '#fbbf24';
          g.fill();
        }

        // snakes
        for (const s of st.snakes) {
          if (!s.alive || !s.cells.length) continue;
          const meta = api.player(s.id);
          const pad = cell * 0.08;
          for (let i = s.cells.length - 1; i >= 0; i--) {
            const c = s.cells[i];
            const t = 1 - (i / Math.max(8, s.cells.length)) * 0.35;
            g.globalAlpha = Math.max(0.6, t);
            g.fillStyle = meta.color;
            PP.draw.roundRect(g, bx + c[0] * cell + pad, by + c[1] * cell + pad, cell - pad * 2, cell - pad * 2, cell * 0.28);
            g.fill();
          }
          g.globalAlpha = 1;
          // head with eyes
          const hd = s.cells[0];
          const hx = bx + hd[0] * cell + cell / 2, hy = by + hd[1] * cell + cell / 2;
          g.fillStyle = 'rgba(255,255,255,0.35)';
          PP.draw.roundRect(g, bx + hd[0] * cell + pad, by + hd[1] * cell + pad, cell - pad * 2, cell - pad * 2, cell * 0.32);
          g.fill();
          const v = VEC[s.dir] || [1, 0];
          const px = -v[1], py = v[0];
          for (const sd of [-1, 1]) {
            const ex = hx + v[0] * cell * 0.18 + px * sd * cell * 0.2;
            const ey = hy + v[1] * cell * 0.18 + py * sd * cell * 0.2;
            g.beginPath(); g.arc(ex, ey, cell * 0.14, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
            g.beginPath(); g.arc(ex + v[0] * cell * 0.04, ey + v[1] * cell * 0.04, cell * 0.07, 0, Math.PI * 2); g.fillStyle = '#14102e'; g.fill();
          }
        }

        // overlays
        if (st.phase === 'countdown') {
          g.fillStyle = 'rgba(10,7,35,0.45)';
          g.fillRect(bx, by, bw, bh);
          draw.text(g, 'GET READY', w / 2, by + bh * 0.28, 34, '#a9a3d6');
          draw.text(g, String(Math.ceil(st.t)), w / 2, by + bh / 2, Math.min(bw, bh) * 0.4, '#fff');
        } else if (st.phase === 'play' && clock - goAt < 0.7) {
          g.globalAlpha = 1 - (clock - goAt) / 0.7;
          draw.text(g, 'GO!', w / 2, by + bh / 2, Math.min(bw, bh) * 0.35, '#22d3ee');
          g.globalAlpha = 1;
        } else if (st.phase === 'over') {
          g.fillStyle = 'rgba(10,7,35,0.6)';
          g.fillRect(bx, by + bh / 2 - 60, bw, 120);
          const alive = st.snakes.filter((s) => s.alive);
          let msg = 'Game over!';
          let col = '#fff';
          if (st.snakes.length > 1 && alive.length === 1) { const m = api.player(alive[0].id); msg = `${m.avatar} ${m.name} survives!`; col = m.color; }
          draw.text(g, msg, w / 2, by + bh / 2, Math.min(56, w * 0.06), col);
        }
      });

      return {
        update(s) {
          st = s;
          for (const e of s.ev || []) {
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { sfx.go(); goAt = clock; }
            else if (e.e === 'eat') sfx.eat();
            else if (e.e === 'die') sfx.out();
            else if (e.e === 'win') sfx.reveal();
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
