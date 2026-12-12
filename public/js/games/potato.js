/* Hot Potato - host renderer. A park seen from above (cached layer), cartoon players (PP.footballer),
 * a sizzling bomb held over the holder's head that glows hotter as the fuse burns down, and a big explosion.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

  PartyGames.potato = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0, goAt = -10, boomAt = -10, boomWho = null, tickT = 0;
      const view = new Map();
      const pops = [];
      const fx = PP.fx();
      const L = { s: 1, ox: 0, oy: 0 };
      const X = (x) => L.ox + x * L.s;
      const Y = (y) => L.oy + y * L.s;
      const nameOf = (p) => (p.cpu ? p.name : api.player(p.id).name);
      const colorOf = (p) => (p.cpu ? p.color : api.player(p.id).color);

      const park = PP.layer((g, w, h, low) => {
        g.fillStyle = '#1b1f3b'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#5fb04f'; g.fillRect(X(0), Y(0), st.W * L.s, st.H * L.s);
        const rnd = PP.rng(12);
        for (let i = 0; i < 120; i++) { g.fillStyle = rnd() < 0.5 ? '#6cbd5b' : '#56a346'; g.beginPath(); g.ellipse(X(rnd() * st.W), Y(rnd() * st.H), (10 + rnd() * 30) * L.s, (6 + rnd() * 16) * L.s, 0, 0, Math.PI * 2); g.fill(); }
        // path ring
        g.strokeStyle = '#e9d8a6'; g.lineWidth = 46 * L.s;
        g.beginPath(); g.ellipse(X(st.W / 2), Y(st.H / 2), 420 * L.s, 250 * L.s, 0, 0, Math.PI * 2); g.stroke();
        if (!low) for (let i = 0; i < 60; i++) { g.fillStyle = ['#ff8787', '#ffd43b', '#fff', '#b197fc'][i % 4]; g.beginPath(); g.arc(X(rnd() * st.W), Y(rnd() * st.H), 3 * L.s, 0, Math.PI * 2); g.fill(); }
        // fence
        g.strokeStyle = '#8d6e3f'; g.lineWidth = 6 * L.s; g.strokeRect(X(0), Y(0), st.W * L.s, st.H * L.s);
        for (let x = 0; x <= st.W; x += 40) { g.fillStyle = '#a47d4c'; g.fillRect(X(x) - 3 * L.s, Y(0) - 8 * L.s, 6 * L.s, 12 * L.s); g.fillRect(X(x) - 3 * L.s, Y(st.H) - 4 * L.s, 6 * L.s, 12 * L.s); }
        // bushes
        for (const [bx, by, r] of st.BUSHES) {
          g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(X(bx) + 8 * L.s, Y(by) + 10 * L.s, r * L.s, r * 0.8 * L.s, 0, 0, Math.PI * 2); g.fill();
          for (const [ox, oy, k, c] of [[0, 0, 1, '#2b8a3e'], [-0.35, -0.3, 0.6, '#37b24d'], [0.3, -0.2, 0.55, '#40c057'], [0, 0.3, 0.5, '#2f9e44']]) {
            g.fillStyle = c; g.beginPath(); g.arc(X(bx + ox * r), Y(by + oy * r), r * k * L.s, 0, Math.PI * 2); g.fill();
          }
        }
      });

      function bomb(g, x, y, r, heat) {
        const shake = heat > 0.7 ? (Math.random() - 0.5) * r * 0.25 * heat : 0;
        x += shake;
        if (!PP.settings.low) { g.fillStyle = C.alpha('#ff6b6b', 0.15 + heat * 0.35 * (0.6 + 0.4 * Math.sin(clock * (8 + heat * 30)))); g.beginPath(); g.arc(x, y, r * (1.6 + heat), 0, Math.PI * 2); g.fill(); }
        g.fillStyle = C.mix('#212529', '#e03131', Math.max(0, heat - 0.4) * 1.4 * (0.5 + 0.5 * Math.sin(clock * (6 + heat * 30))));
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#8d6e3f'; g.lineWidth = Math.max(2, r * 0.18);
        g.beginPath(); g.moveTo(x + r * 0.4, y - r * 0.8); g.quadraticCurveTo(x + r, y - r * 1.5, x + r * 1.1, y - r * 1.25); g.stroke();
        g.fillStyle = Math.random() < 0.5 ? '#ffd43b' : '#ff922b';
        g.beginPath(); g.arc(x + r * 1.1, y - r * 1.25, r * 0.22 * (1 + Math.random()), 0, Math.PI * 2); g.fill();
      }

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const hudH = Math.max(50, h * 0.075);
        L.s = Math.min((w - 20) / st.W, (h - hudH - 20) / st.H);
        L.ox = (w - st.W * L.s) / 2;
        L.oy = hudH + 10 + (h - hudH - 20 - st.H * L.s) / 2;
        // the fuse ticks faster as it burns (a sound cue: nobody sees the timer)
        if (st.phase === 'play') { tickT -= dt; if (tickT <= 0) { tickT = 0.9 - st.heat * 0.75; sfx.beep(500 + st.heat * 600, 0.04, 'square', 0.05); } }
        g.save();
        fx.apply(g, dt);
        park.draw(g, w, h, `${Math.round(L.s * 1000)}`);
        const k = 1 - Math.exp(-dt * 22);
        const order = st.ps.slice().sort((a, b) => a.y - b.y);
        for (const p of order) {
          let v = view.get(p.id);
          if (!v) { v = { x: p.x, y: p.y, walk: 0, outAt: null }; view.set(p.id, v); }
          if (!p.alive) { if (v.outAt === null) v.outAt = clock; if (clock - v.outAt > 1.5) continue; } else v.outAt = null;
          const age = Math.min(0.06, clock - stAt);
          const nx = v.x + (p.x + p.vx * age - v.x) * k, ny = v.y + (p.y + p.vy * age - v.y) * k;
          v.walk += Math.hypot(nx - v.x, ny - v.y) * 0.12; v.x = nx; v.y = ny;
          const x = X(v.x), y = Y(v.y) + st.PR * 0.6 * L.s, u = st.PR * L.s * 0.9;
          const has = st.holder === p.id;
          const hs = hash(p.id);
          if (has) { // alarm ring on the floor
            g.strokeStyle = C.alpha('#ff3b3b', 0.5 + 0.5 * Math.sin(clock * (8 + st.heat * 20))); g.lineWidth = 3 * L.s;
            g.beginPath(); g.ellipse(x, y, u * 1.4, u * 0.55, 0, 0, Math.PI * 2); g.stroke();
          }
          g.globalAlpha = p.alive ? 1 : Math.max(0, 1 - (clock - v.outAt) / 1.5);
          PP.footballer.draw(g, x, y, u, {
            shirt: colorOf(p), shorts: '#343a40', socks: '#f8f9fa', skin: PP.SKINS[hs % PP.SKINS.length], hair: (hs >> 3) % 7, hairColor: PP.HAIR_COLORS[(hs >> 6) % PP.HAIR_COLORS.length],
            number: '', face: [p.fx, p.fy], walk: v.walk, moving: Math.min(1, Math.hypot(p.vx, p.vy) / 200),
            pose: !p.alive ? 'down' : has ? 'celebrate' : st.phase === 'boom' && st.left === 1 ? 'celebrate' : Math.hypot(p.vx, p.vy) > 30 ? 'run' : 'idle',
            dir: p.fx >= 0 ? 1 : -1, t: clock, flash: !p.alive ? Math.max(0, 1 - (clock - v.outAt) * 2) : 0,
          });
          g.globalAlpha = 1;
          if (has) bomb(g, x, y - u * 3.6, u * 0.75, st.heat);
          if (p.alive) draw.pill(g, nameOf(p), x, y - u * (has ? 5.2 : 3.6), Math.max(10, u * 0.55), C.dark(colorOf(p), 0.3), '#fff');
        }
        if (st.ball) { // thrown bomb
          const [bx, by, t] = st.ball;
          const hgt = t < 0.35 ? Math.sin((t / 0.35) * Math.PI) * 40 * L.s : 0;
          g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(X(bx), Y(by), 12 * L.s, 5 * L.s, 0, 0, Math.PI * 2); g.fill();
          bomb(g, X(bx), Y(by) - 12 * L.s - hgt, 13 * L.s, st.heat);
        }
        fx.draw(g, dt);
        for (let i = pops.length - 1; i >= 0; i--) {
          const q = pops[i], t = clock - q.t0;
          if (t > 1.2) { pops.splice(i, 1); continue; }
          g.globalAlpha = 1 - ease.clamp01((t - 0.8) / 0.4);
          draw.bigText(g, q.str, q.x, q.y - t * 30, q.size * ease.outBack(ease.clamp01(t / 0.25)), q.c);
          g.globalAlpha = 1;
        }
        g.restore();
        // explosion flash
        const bt = clock - boomAt;
        if (bt < 0.4) { g.fillStyle = `rgba(255,240,200,${0.7 * (1 - bt / 0.4)})`; g.fillRect(0, 0, w, h); }
        hud(g, w, h, hudH);
      });

      function hud(g, w, h, hudH) {
        g.fillStyle = 'rgba(8,10,25,0.88)'; g.fillRect(0, 0, w, hudH);
        draw.text(g, `${st.left} left`, 16, hudH / 2, Math.min(22, hudH * 0.45), '#fff', 'left', 900);
        const holder = st.ps.find((p) => p.id === st.holder);
        if (holder && st.phase === 'play') draw.pill(g, `🔥 ${nameOf(holder)} has the bomb!`, w / 2, hudH / 2, Math.min(20, hudH * 0.38), C.mix('#e03131', '#ff922b', 0.5 + 0.5 * Math.sin(clock * 6)), '#fff');
        const big = Math.min(w, h);
        if (st.phase === 'intro') {
          draw.bigText(g, `ROUND ${st.round}`, w / 2, h / 2 - big * 0.05, big * 0.1, '#fff');
          if (holder) draw.pill(g, `${nameOf(holder)} starts with the bomb!`, w / 2, h / 2 + big * 0.07, 22, 'rgba(10,12,30,0.85)', '#ffe066');
        } else if (clock - goAt < 0.8) { g.globalAlpha = 1 - (clock - goAt) / 0.8; draw.bigText(g, 'RUN!', w / 2, h / 2, big * 0.16, '#ff6b6b'); g.globalAlpha = 1; }
        if (st.phase === 'boom' && clock - boomAt > 0.6) {
          const out = st.ps.find((p) => p.id === boomWho);
          const last = st.left === 1 ? st.ps.find((p) => p.alive) : null;
          draw.pill(g, last ? `🏆 ${nameOf(last)} survives!` : out ? `💥 ${nameOf(out)} is out!` : '💥', w / 2, h / 2, 30, 'rgba(10,12,30,0.88)', last ? '#ffe066' : '#ff8787');
        }
      }

      return {
        update(s) {
          st = s;
          stAt = clock;
          for (const e of s.ev || []) {
            const p = s.ps.find((q) => q.id === e.id);
            if (e.e === 'go') { goAt = clock; sfx.go(); }
            else if (e.e === 'pass' && p) { sfx.lock(); fx.ring(X(p.x), Y(p.y), 10, 60 * L.s, '#ffd43b', 0.3); pops.push({ str: 'TAG!', x: X(p.x), y: Y(p.y) - 80 * L.s, c: '#ffd43b', size: 22, t0: clock }); }
            else if (e.e === 'throw') sfx.beep(400, 0.15, 'sawtooth', 0.05);
            else if (e.e === 'dash') sfx.dash();
            else if (e.e === 'boom') {
              boomAt = clock; boomWho = e.id;
              sfx.out(); sfx.beep(50, 0.6, 'sawtooth', 0.14); fx.shake(0.5, 16);
              const x = X(e.x), y = Y(e.y);
              fx.burst(x, y, '#ff922b', 40, 420); fx.burst(x, y, '#ffe066', 24, 300); fx.ring(x, y, 10, 220 * L.s, '#fff3bf', 0.5);
              if (!PP.settings.low) for (let i = 0; i < 14; i++) fx.spawn({ x: x + (Math.random() - 0.5) * 30, y: y + (Math.random() - 0.5) * 30, vx: (Math.random() - 0.5) * 120, vy: -30 - Math.random() * 60, r: 10 * L.s, grow: 50 * L.s, drag: 1.5, life: 1.2, c: 'rgba(60,60,60,0.45)', shape: 'circle' });
              if (s.left === 1) setTimeout(() => sfx.win(), 800);
            }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
