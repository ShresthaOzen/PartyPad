/* Tap Rush - host renderer */
(function () {
  'use strict';
  const { draw, sfx } = PP;

  PartyGames.tap = {
    create(stage, api) {
      let st = null;
      let clock = 0;
      let goAt = -10;
      const shown = new Map(); // smoothed progress 0..1

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const n = st.players.length;
        const top = 30;
        const bottom = 40;
        const laneH = Math.min(96, (h - top - bottom) / n);
        const totalH = laneH * n;
        const y0 = top + (h - top - bottom - totalH) / 2;
        const left = Math.max(150, w * 0.14);
        const right = w - Math.max(110, w * 0.09);
        const trackW = right - left;

        draw.text(g, st.phase === 'countdown' ? 'GET READY' : `${st.time.toFixed(1)}s`, w / 2, 20, 20, '#a9a3d6');

        // finish line (checker)
        const fx = right;
        for (let i = 0; i < totalH / 14; i++) {
          g.fillStyle = i % 2 ? '#fff' : '#111';
          g.fillRect(fx, y0 + i * 14, 10, 14);
          g.fillStyle = i % 2 ? '#111' : '#fff';
          g.fillRect(fx + 10, y0 + i * 14, 10, 14);
        }

        const order = st.players.filter((p) => p.finish !== null).sort((a, b) => a.finish - b.finish).map((p) => p.id);
        const k = 1 - Math.exp(-dt * 18);

        st.players.forEach((p, i) => {
          const meta = api.player(p.id);
          const ly = y0 + i * laneH;
          g.fillStyle = i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.075)';
          PP.draw.roundRect(g, 14, ly + 4, w - 28, laneH - 8, 16);
          g.fill();

          draw.emoji(g, meta.avatar, 46, ly + laneH / 2, Math.min(40, laneH * 0.5));
          draw.text(g, meta.name, 76, ly + laneH / 2, Math.min(20, laneH * 0.26), '#fff', 'left');

          const target = Math.min(1, p.steps / st.goal);
          const cur = (shown.get(p.id) || 0) + (target - (shown.get(p.id) || 0)) * k;
          shown.set(p.id, cur);

          // progress trail
          const tx = left + trackW * cur;
          const grad = g.createLinearGradient(left, 0, Math.max(left + 1, tx), 0);
          grad.addColorStop(0, meta.color + '00');
          grad.addColorStop(1, meta.color + 'aa');
          g.fillStyle = grad;
          PP.draw.roundRect(g, left, ly + laneH / 2 - 7, Math.max(0, tx - left), 14, 7);
          g.fill();

          const bob = p.finish === null && st.phase === 'play' ? Math.sin(clock * 22 + i) * 3 : 0;
          const shakeX = p.stumble ? Math.sin(clock * 60) * 4 : 0;
          g.beginPath();
          g.arc(tx + shakeX, ly + laneH / 2 + bob, Math.min(24, laneH * 0.36), 0, Math.PI * 2);
          g.fillStyle = meta.color;
          g.fill();
          g.lineWidth = 3;
          g.strokeStyle = 'rgba(255,255,255,0.7)';
          g.stroke();
          draw.emoji(g, meta.avatar, tx + shakeX, ly + laneH / 2 + bob, Math.min(26, laneH * 0.42));

          if (p.finish !== null) {
            const place = order.indexOf(p.id);
            draw.text(g, ['🥇', '🥈', '🥉'][place] || `#${place + 1}`, w - 62, ly + laneH / 2, Math.min(34, laneH * 0.5), '#fff');
            draw.text(g, `${p.finish.toFixed(2)}s`, w - 62, ly + laneH - 10, 13, '#a9a3d6');
          } else {
            draw.text(g, `${Math.round(target * 100)}%`, w - 62, ly + laneH / 2, Math.min(22, laneH * 0.3), '#a9a3d6');
          }
        });

        if (st.phase === 'countdown') {
          g.fillStyle = 'rgba(10,7,35,0.5)';
          g.fillRect(0, 0, w, h);
          draw.text(g, String(Math.ceil(st.t)), w / 2, h / 2, Math.min(w, h) * 0.35, '#fff');
        } else if (st.phase === 'play' && clock - goAt < 0.7) {
          g.globalAlpha = 1 - (clock - goAt) / 0.7;
          draw.text(g, 'GO!', w / 2, h / 2, Math.min(w, h) * 0.3, '#22d3ee');
          g.globalAlpha = 1;
        } else if (st.phase === 'over') {
          g.fillStyle = 'rgba(10,7,35,0.55)';
          g.fillRect(0, h / 2 - 60, w, 120);
          draw.text(g, 'Race over!', w / 2, h / 2, Math.min(60, w * 0.07), '#fff');
        }
      });

      return {
        update(s) {
          st = s;
          for (const e of s.ev || []) {
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { sfx.go(); goAt = clock; }
            else if (e.e === 'finish') sfx.finish();
            else if (e.e === 'win') sfx.reveal();
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
