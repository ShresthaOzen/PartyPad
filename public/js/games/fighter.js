/* Brawl - host renderer. Side view.
 * Three stages (cached background layers), code-drawn fighters (PP.brawler), health/super bars, hit sparks,
 * combo counter, super flash, fireballs, shockwaves and the round/KO overlays.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const STAGES = ['durbar', 'dojo', 'market'];
  const STAGE_NAMES = { durbar: 'Durbar Square', dojo: 'Mountain Dojo', market: 'Night Market' };

  PartyGames.fighter = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0;
      let roundAt = -10, fightAt = -10, koAt = -10, koText = '', superAt = -10, superName = '', superCol = '#fff';
      const view = new Map();
      const sparks = []; // {x, y, t0, big, col}
      const pops = [];
      const waves = []; // ground shockwaves
      const fx = PP.fx();
      const L = { s: 1, cx: 0, floor: 0 };
      const cam = { mid: 0, s: 0 };
      const SX = (x) => L.cx + x * L.s;
      const SY = (y) => L.floor - y * L.s;
      const opt = api.options || {};
      const stageId = () => (opt.stage && opt.stage !== 'mix' ? opt.stage : STAGES[((st ? st.round : 1) - 1) % 3]);
      const nameOf = (f) => (f.cpu ? f.name : api.player(f.id).name);
      const colorOf = (f) => (api.teams && f.team !== null && f.team !== undefined ? api.teams.colors[f.team] : f.cpu ? '#adb5bd' : api.player(f.id).color);

      // ---------- stages (cached) ----------
      const bg = PP.layer((g, w, h, low) => {
        const id = stageId();
        const fl = L.floor;
        const sky = (a, b) => {
          if (low) { g.fillStyle = a; g.fillRect(0, 0, w, fl); return; }
          const gr = g.createLinearGradient(0, 0, 0, fl);
          gr.addColorStop(0, a); gr.addColorStop(1, b);
          g.fillStyle = gr; g.fillRect(0, 0, w, fl);
        };
        const rnd = PP.rng(id.length * 77);
        if (id === 'durbar') {
          sky('#ff9a5a', '#ffd8a8');
          g.fillStyle = 'rgba(255,240,200,0.9)'; g.beginPath(); g.arc(w * 0.78, fl * 0.32, h * 0.07, 0, Math.PI * 2); g.fill();
          // far hills
          g.fillStyle = '#c97b5a'; g.beginPath(); g.moveTo(0, fl * 0.62);
          for (let x = 0; x <= w; x += w / 12) g.lineTo(x, fl * (0.5 + rnd() * 0.12));
          g.lineTo(w, fl); g.lineTo(0, fl); g.fill();
          // pagoda temples
          for (const [px, sc] of [[0.14, 1.1], [0.5, 1.35], [0.86, 1.0]]) pagoda(g, w * px, fl * 0.92, h * 0.11 * sc);
          // brick square
          g.fillStyle = '#9c4f35'; g.fillRect(0, fl, w, h - fl);
          g.strokeStyle = 'rgba(60,20,10,0.35)'; g.lineWidth = 1;
          for (let y = fl, r = 0; y < h; y += 14, r++) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); for (let x = (r % 2) * 20; x < w; x += 40) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 14); g.stroke(); } }
          // crowd at the temple steps
          for (let x = 10; x < w; x += 22) PP.crowdPerson(g, x + rnd() * 6, fl - 2, 9, rnd, true);
        } else if (id === 'dojo') {
          sky('#74c0fc', '#d0ebff');
          // snowy peaks
          for (const [mx, mh, mw] of [[0.15, 0.45, 0.35], [0.45, 0.6, 0.45], [0.8, 0.5, 0.4]]) {
            g.fillStyle = '#8ea4b8'; g.beginPath(); g.moveTo(w * (mx - mw / 2), fl * 0.85); g.lineTo(w * mx, fl * (0.85 - mh)); g.lineTo(w * (mx + mw / 2), fl * 0.85); g.fill();
            g.fillStyle = '#f8f9fa'; g.beginPath(); g.moveTo(w * (mx - mw * 0.12), fl * (0.85 - mh * 0.72)); g.lineTo(w * mx, fl * (0.85 - mh)); g.lineTo(w * (mx + mw * 0.12), fl * (0.85 - mh * 0.72)); g.lineTo(w * mx, fl * (0.85 - mh * 0.62)); g.fill();
          }
          // dojo frame: pillars + roof beam + lanterns
          g.fillStyle = '#7a2e1f';
          g.fillRect(w * 0.03, fl * 0.12, w * 0.025, fl * 0.88); g.fillRect(w * 0.945, fl * 0.12, w * 0.025, fl * 0.88);
          g.fillStyle = '#3b1f1a'; g.fillRect(0, fl * 0.08, w, fl * 0.06);
          for (const lx of [0.25, 0.5, 0.75]) {
            g.strokeStyle = '#3b1f1a'; g.lineWidth = 2; g.beginPath(); g.moveTo(w * lx, fl * 0.14); g.lineTo(w * lx, fl * 0.22); g.stroke();
            g.fillStyle = '#e03131'; g.beginPath(); g.ellipse(w * lx, fl * 0.27, h * 0.022, h * 0.032, 0, 0, Math.PI * 2); g.fill();
            g.fillStyle = '#ffd43b'; g.fillRect(w * lx - h * 0.012, fl * 0.22, h * 0.024, h * 0.006);
          }
          // wooden floor planks
          g.fillStyle = '#c08a52'; g.fillRect(0, fl, w, h - fl);
          g.strokeStyle = 'rgba(80,40,10,0.3)';
          for (let y = fl; y < h; y += 18) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
          g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(0, fl, w, 4);
        } else {
          sky('#14112e', '#3b2a5e');
          for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.6})`; g.fillRect(rnd() * w, rnd() * fl * 0.5, 2, 2); }
          // buildings
          for (let x = 0; x < w;) {
            const bw = 60 + rnd() * 90, bh = fl * (0.3 + rnd() * 0.35);
            g.fillStyle = '#231d44'; g.fillRect(x, fl - bh, bw, bh);
            for (let wy = fl - bh + 12; wy < fl - 60; wy += 22) for (let wx = x + 10; wx < x + bw - 14; wx += 20) if (rnd() < 0.5) { g.fillStyle = rnd() < 0.5 ? '#ffd43b' : '#ffa94d'; g.fillRect(wx, wy, 8, 10); }
            x += bw + 4;
          }
          // stalls with striped awnings
          for (let i = 0; i < 5; i++) {
            const sx = (i + 0.5) * (w / 5), sw = w / 5 - 30;
            g.fillStyle = '#5c3d2e'; g.fillRect(sx - sw / 2, fl - 80, sw, 80);
            for (let k = 0; k < 6; k++) { g.fillStyle = k % 2 ? '#fff' : ['#e03131', '#1971c2', '#2f9e44', '#f08c00', '#9c36b5'][i]; g.fillRect(sx - sw / 2 + (k * sw) / 6, fl - 100, sw / 6, 24); }
          }
          // string lights
          g.strokeStyle = '#555'; g.lineWidth = 1;
          g.beginPath(); g.moveTo(0, fl * 0.3); g.quadraticCurveTo(w / 2, fl * 0.45, w, fl * 0.3); g.stroke();
          for (let i = 1; i < 30; i++) {
            const t = i / 30, x = w * t, y = fl * 0.3 + (fl * 0.15 * 2 * t * (1 - t)) * 2 * 0.5 * 2;
            g.fillStyle = ['#ffd43b', '#ff6b6b', '#74c0fc', '#69db7c'][i % 4]; g.beginPath(); g.arc(x, y + 4, 4, 0, Math.PI * 2); g.fill();
          }
          g.fillStyle = '#495057'; g.fillRect(0, fl, w, h - fl);
          g.fillStyle = '#5c636a';
          for (let y = fl + 4; y < h; y += 16) for (let x = ((y / 16) % 2) * 15; x < w; x += 30) { g.beginPath(); g.ellipse(x, y, 12, 6, 0, 0, Math.PI * 2); g.fill(); }
        }
        // floor edge line
        g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, fl, w, 3);
      });
      function pagoda(g, x, base, s) {
        g.fillStyle = '#5a2a1c';
        g.fillRect(x - s * 0.9, base - s * 0.5, s * 1.8, s * 0.5); // plinth steps
        g.fillRect(x - s * 0.7, base - s * 0.8, s * 1.4, s * 0.3);
        let y = base - s * 0.8;
        for (let i = 0; i < 3; i++) {
          const ww = s * (1.2 - i * 0.28);
          g.fillStyle = '#7a3b26'; g.fillRect(x - ww * 0.4, y - s * 0.45, ww * 0.8, s * 0.45);
          g.fillStyle = '#3b1f1a';
          g.beginPath(); g.moveTo(x - ww * 0.75, y - s * 0.4); g.lineTo(x, y - s * 0.75); g.lineTo(x + ww * 0.75, y - s * 0.4); g.lineTo(x + ww * 0.55, y - s * 0.48); g.lineTo(x - ww * 0.55, y - s * 0.48); g.closePath(); g.fill();
          y -= s * 0.62;
        }
        g.fillStyle = '#ffd43b'; g.fillRect(x - s * 0.04, y - s * 0.4, s * 0.08, s * 0.32);
      }

      // ---------- per frame ----------
      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const hudH = Math.max(80, h * 0.14);
        // camera: zoom in on the fighters (like the arcade games), never showing past the stage walls
        const base = Math.min((w * 0.96) / (st.HALF * 2), (h - hudH) / 430);
        const xs = st.fs.filter((f) => !f.out).map((f) => f.x);
        if (!xs.length) xs.push(0);
        const lo = Math.min(...xs), hi = Math.max(...xs);
        const want = Math.max(base, Math.min(base * 1.75, (h - hudH) / 380, (w * 0.8) / (hi - lo + 520)));
        const ck = cam.s ? 1 - Math.exp(-dt * 3) : 1;
        cam.s += (want - cam.s) * ck;
        cam.mid += ((lo + hi) / 2 - cam.mid) * ck;
        L.s = cam.s;
        const half = w / 2 / L.s;
        const mid = Math.max(-st.HALF - 30 + half, Math.min(st.HALF + 30 - half, cam.mid));
        L.cx = w / 2 - (half > st.HALF + 30 ? 0 : mid) * L.s;
        L.floor = h - Math.max(40, h * 0.1);
        g.save();
        fx.apply(g, dt);
        bg.draw(g, w, h, `${stageId()}|${Math.round(L.floor)}`);

        // super flash: darken everything behind the fighters
        const sa = clock - superAt;
        if (sa < 0.9) { g.fillStyle = `rgba(10,5,30,${0.55 * (1 - sa / 0.9)})`; g.fillRect(0, 0, w, h); }

        // ground shockwaves
        for (let i = waves.length - 1; i >= 0; i--) {
          const q = waves[i], t = clock - q.t0;
          if (t > 0.6) { waves.splice(i, 1); continue; }
          g.strokeStyle = C.alpha(q.col, 1 - t / 0.6); g.lineWidth = 6 * L.s;
          g.beginPath(); g.ellipse(SX(q.x), L.floor, (40 + t * q.r) * L.s, (8 + t * 20) * L.s, 0, Math.PI, Math.PI * 2); g.stroke();
        }

        const k = 1 - Math.exp(-dt * 24);
        const ordered = st.fs.slice().sort((a, b) => (a.st === 'attack') - (b.st === 'attack'));
        for (const f of ordered) {
          let v = view.get(f.id);
          if (!v) { v = { x: f.x, y: f.y, pose: null, flash: 0, trail: [] }; view.set(f.id, v); }
          const age = f.stop ? 0 : Math.min(0.05, clock - stAt);
          v.x += (f.x + f.vx * age - v.x) * k;
          v.y += (Math.max(0, f.y + f.vy * age) - v.y) * k;
          const winner = st.phase === 'ko' && clock - koAt > 1.2 && st.roundWinner !== null && (st.teamWins ? f.team === st.roundWinner : f.id === st.roundWinner) && !f.out;
          const target = PP.brawler.pose(winner ? { st: 'win' } : f, clock);
          v.pose = PP.brawler.blend(v.pose, target, f.st === 'attack' ? 1 - Math.exp(-dt * 45) : 1 - Math.exp(-dt * 18));
          v.flash = Math.max(0, v.flash - dt * 5);
          const col = colorOf(f);
          const shakeX = f.stop && f.st === 'hitstun' ? (Math.random() - 0.5) * 6 : 0;
          // dodge after-images
          if (f.st === 'dodge' && !low) {
            v.trail.push([v.x, v.y]); if (v.trail.length > 4) v.trail.shift();
            v.trail.forEach(([tx, ty], i) => PP.brawler.draw(g, SX(tx), SY(ty), L.s, { style: f.ch, color: col, f: f.f, pose: v.pose, alpha: 0.12 + i * 0.06, t: clock }));
          } else v.trail.length = 0;
          // super aura
          if (f.meter >= 100 && !low && !f.out) {
            g.fillStyle = C.alpha('#ffe066', 0.18 + 0.1 * Math.sin(clock * 10));
            g.beginPath(); g.ellipse(SX(v.x), SY(v.y + 75), 55 * L.s, 95 * L.s, 0, 0, Math.PI * 2); g.fill();
          }
          const flash = v.flash;
          PP.brawler.draw(g, SX(v.x) + shakeX, SY(v.y), L.s, {
            style: f.ch, color: flash > 0 ? C.mix(col, '#ffffff', flash) : col, f: f.f, pose: v.pose, t: clock,
            alpha: f.inv && f.st !== 'dodge' && !f.out ? 0.55 + 0.45 * Math.abs(Math.sin(clock * 25)) : 1,
            air: v.y * L.s, hurt: f.st === 'hitstun' || f.st === 'knockdown' || f.out, seed: f.id.length,
          });
          if (f.block) { // guard shield
            g.strokeStyle = C.alpha('#74c0fc', 0.7); g.lineWidth = 3 * L.s;
            g.beginPath(); g.arc(SX(v.x) + f.f * 30 * L.s, SY(v.y + (f.crouch ? 50 : 85)), 40 * L.s, -Math.PI / 2.6 + (f.f < 0 ? Math.PI : 0), Math.PI / 2.6 + (f.f < 0 ? Math.PI : 0)); g.stroke();
          }
          // name tag (only in 3-4 player games, the HUD covers duels)
          if (st.fs.length > 2) draw.pill(g, nameOf(f), SX(v.x), SY(v.y + 185), Math.max(11, 13 * L.s), C.dark(col, 0.3), '#fff');
        }

        // projectiles
        for (const p of st.projs) {
          const x = SX(p.x), y = SY(p.y), r = p.r * L.s;
          const owner = st.fs.find((f) => f.id === p.owner);
          const col = owner ? colorOf(owner) : '#ff922b';
          for (let i = 1; i <= (low ? 2 : 5); i++) {
            g.fillStyle = C.alpha(i % 2 ? '#ff922b' : '#ffd43b', 0.5 - i * 0.08);
            g.beginPath(); g.arc(x - p.f * i * r * 0.55, y + Math.sin(clock * 30 + i) * 3, r * (1 - i * 0.13), 0, Math.PI * 2); g.fill();
          }
          g.fillStyle = C.mix(col, '#ffffff', 0.4); g.beginPath(); g.arc(x, y, r * 0.85, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#fff'; g.beginPath(); g.arc(x + p.f * r * 0.2, y - r * 0.15, r * 0.4, 0, Math.PI * 2); g.fill();
          if (!low && Math.random() < 0.5) fx.spawn({ x: x - p.f * r, y, vx: -p.f * 60, vy: -40, r: r * 0.25, grow: -r * 0.3, life: 0.3, c: '#ffa94d', shape: 'circle' });
        }

        // hit sparks
        for (let i = sparks.length - 1; i >= 0; i--) {
          const q = sparks[i], t = clock - q.t0;
          if (t > 0.22) { sparks.splice(i, 1); continue; }
          const r = (q.big ? 46 : 28) * L.s * (0.5 + t * 4);
          g.save(); g.translate(SX(q.x), SY(q.y)); g.rotate(q.rot);
          g.fillStyle = C.alpha(q.col, 1 - t / 0.22);
          g.beginPath();
          for (let j = 0; j < 16; j++) { const a = (j / 16) * Math.PI * 2, rr = j % 2 ? r * 0.35 : r; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
          g.fill();
          g.fillStyle = C.alpha('#ffffff', 1 - t / 0.22); g.beginPath(); g.arc(0, 0, r * 0.3, 0, Math.PI * 2); g.fill();
          g.restore();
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
        hud(g, w, hudH);
        overlays(g, w, h);
      });

      function bar(g, x, y, bw, bh, frac, col, flip) {
        draw.roundRect(g, x, y, bw, bh, bh / 2); g.fillStyle = 'rgba(0,0,0,0.55)'; g.fill();
        const fw = Math.max(0, bw * frac);
        if (fw > 0) { draw.roundRect(g, flip ? x + bw - fw : x, y, fw, bh, bh / 2); g.fillStyle = col; g.fill(); }
      }
      function hud(g, w, hudH) {
        const n = st.fs.length;
        const slotW = n <= 2 ? w * 0.42 : (w - 40) / n - 10;
        const big = Math.min(w, hudH * 6);
        // timer
        const tw = Math.max(70, hudH * 0.9);
        draw.roundRect(g, w / 2 - tw / 2, 10, tw, hudH * 0.62, 12); g.fillStyle = 'rgba(10,10,30,0.85)'; g.fill();
        draw.text(g, String(Math.ceil(st.clock)), w / 2, 10 + hudH * 0.31, hudH * 0.4, st.clock < 10 ? '#ff8787' : '#fff', 'center', 900);
        st.fs.forEach((f, i) => {
          const col = colorOf(f);
          const left = n <= 2 ? i === 0 : true;
          let x0;
          if (n <= 2) x0 = i === 0 ? w / 2 - tw / 2 - 14 - slotW : w / 2 + tw / 2 + 14;
          else x0 = 20 + i * (slotW + 10);
          const flip = n <= 2 && !left;
          const pr = hudH * 0.26;
          const px = flip ? x0 + slotW - pr : x0 + pr;
          const py = 12 + pr;
          g.beginPath(); g.arc(px, py, pr * 1.08, 0, Math.PI * 2); g.fillStyle = C.dark(col, 0.2); g.fill();
          PP.brawler.portrait(g, px, py + pr * 0.15, pr * 0.72, { style: f.ch, color: col, f: flip ? -1 : 1 });
          const bx = flip ? x0 : x0 + pr * 2 + 8, bw = slotW - pr * 2 - 8;
          const frac = f.hp / f.maxhp;
          bar(g, bx, 12, bw, hudH * 0.2, frac, frac < 0.25 ? '#ff6b6b' : frac < 0.5 ? '#ffd43b' : '#69db7c', flip);
          bar(g, bx + (flip ? bw * 0.4 : 0), 12 + hudH * 0.24, bw * 0.6, hudH * 0.09, f.meter / 100, f.meter >= 100 ? `hsl(${(clock * 300) % 360},90%,60%)` : '#4dabf7', flip);
          draw.text(g, nameOf(f), flip ? bx + bw : bx, 12 + hudH * 0.48, Math.min(18, hudH * 0.18), '#fff', flip ? 'right' : 'left', 900);
          // round wins
          for (let k = 0; k < st.target; k++) {
            const cx = flip ? bx + bw - 8 - k * 18 : bx + 8 + k * 18;
            g.beginPath(); g.arc(cx, 12 + hudH * 0.68, 6, 0, Math.PI * 2);
            g.fillStyle = k < f.wins ? '#ffd43b' : 'rgba(255,255,255,0.2)'; g.fill();
          }
          if (f.combo > 1 && f.st === 'hitstun') {
            draw.bigText(g, `${f.combo} HITS`, flip ? w * 0.12 : w * 0.88, hudH + 40, Math.min(40, big * 0.06), '#ffd43b');
          }
        });
      }

      function overlays(g, w, h) {
        const big = Math.min(w, h);
        const cy = h * 0.42;
        if (st.phase === 'intro') {
          const t = clock - roundAt;
          const s = ease.outBack(ease.clamp01(t / 0.4));
          draw.bigText(g, `ROUND ${st.round}`, w / 2, cy, big * 0.12 * s, '#fff');
          draw.text(g, STAGE_NAMES[stageId()], w / 2, cy + big * 0.1, Math.round(big * 0.035), '#ffe066');
        } else if (st.phase === 'fight' && clock - fightAt < 0.8) {
          const t = (clock - fightAt) / 0.8;
          g.globalAlpha = 1 - t;
          draw.bigText(g, 'FIGHT!', w / 2, cy, big * 0.16 * (1 + t * 0.3), '#ff6b6b');
          g.globalAlpha = 1;
        }
        if (clock - superAt < 1.1) {
          const t = clock - superAt;
          const k = ease.outCubic(ease.clamp01(t / 0.25));
          g.fillStyle = C.alpha(superCol, 0.9);
          g.fillRect(-w * (1 - k), h * 0.62, w, big * 0.1);
          draw.bigText(g, superName, w / 2 - w * (1 - k), h * 0.62 + big * 0.05, big * 0.06, '#fff');
        }
        if (st.phase === 'ko') {
          const t = clock - koAt;
          const s = ease.outElastic(ease.clamp01(t / 0.7));
          draw.bigText(g, koText, w / 2, cy, big * 0.17 * Math.max(0.1, s), koText === 'K.O.!' ? '#ff3b3b' : '#ffd43b');
          if (t > 1.1) {
            const rw = st.roundWinner;
            let txt = 'Draw round';
            if (rw !== null) txt = st.teamWins ? `${api.teams.names[rw]} team wins the round` : `${nameOf(st.fs.find((f) => f.id === rw))} wins the round`;
            draw.pill(g, txt, w / 2, cy + big * 0.13, 22, 'rgba(10,12,30,0.85)', '#fff');
          }
        }
      }

      return {
        update(s) {
          const prev = st;
          st = s;
          stAt = clock;
          if (s.phase === 'intro' && (!prev || prev.phase !== 'intro' || prev.round !== s.round)) { roundAt = clock; bg.invalidate(); sfx.question(); }
          for (const e of s.ev || []) {
            const f = s.fs.find((q) => q.id === e.id);
            if (e.e === 'fight') { fightAt = clock; sfx.go(); }
            else if (e.e === 'swing') {
              sfx.beep(260 + Math.random() * 80, 0.05, 'triangle', 0.05);
              if (f && f.ch === 'rocky' && (e.mv === 'sp2' || e.mv === 'super')) {
                const x = f.x, big = e.mv === 'super';
                setTimeout(() => { waves.push({ x, t0: clock, r: big ? 2400 : 700, col: '#ffd43b' }); fx.shake(0.25, big ? 14 : 8); sfx.hit(); }, big ? 380 : 250);
              }
            }
            else if (e.e === 'hit') {
              const v = view.get(e.id); if (v) v.flash = 1;
              sparks.push({ x: e.x, y: e.y, t0: clock, big: e.heavy, col: e.heavy ? '#ffd43b' : '#ffffff', rot: Math.random() });
              if (e.heavy) { sfx.hit(); fx.shake(0.18, e.ko ? 16 : 8); } else { sfx.beep(170, 0.07, 'square', 0.12); fx.shake(0.08, 3); }
              if (!PP.settings.low) for (let i = 0; i < (e.heavy ? 10 : 5); i++) fx.spawn({ x: SX(e.x), y: SY(e.y), vx: (Math.random() - 0.5) * 400, vy: (Math.random() - 0.8) * 300, r: 3, life: 0.3, c: '#fff3bf', grav: 900 });
              if (e.combo >= 3) pops.push({ str: `${e.combo} HIT COMBO!`, x: SX(e.x), y: SY(e.y + 110), c: '#ffd43b', size: 26, t0: clock });
            } else if (e.e === 'block') {
              sfx.beep(900, 0.05, 'square', 0.06);
              sparks.push({ x: e.x, y: e.y, t0: clock, big: false, col: '#74c0fc', rot: Math.random() });
            } else if (e.e === 'special' && f) {
              pops.push({ str: e.name.toUpperCase() + '!', x: SX(f.x), y: SY(f.y + 200), c: '#fff', size: 20, t0: clock });
              sfx.dash();
            } else if (e.e === 'super' && f) {
              superAt = clock; superName = e.name.toUpperCase() + '!'; superCol = colorOf(f);
              sfx.reveal(); sfx.beep(110, 0.5, 'sawtooth', 0.08); fx.shake(0.3, 6);
            } else if (e.e === 'fire') sfx.beep(e.big ? 140 : 220, 0.3, 'sawtooth', 0.07);
            else if (e.e === 'clash') { fx.burst(SX(e.x), SY(e.y), '#ffd43b', 16, 260); sfx.hit(); }
            else if (e.e === 'dodge') sfx.beep(600, 0.06, 'sine', 0.05);
            else if (e.e === 'teleport' && f) fx.burst(SX(f.x), SY(f.y + 80), '#9775fa', 14, 200);
            else if (e.e === 'armor') sfx.beep(120, 0.1, 'square', 0.1);
            else if (e.e === 'floor' && f) { sfx.bump(300); fx.shake(0.1, 4); if (!PP.settings.low) for (let i = 0; i < 6; i++) fx.spawn({ x: SX(f.x) + (Math.random() - 0.5) * 60, y: L.floor, vx: (Math.random() - 0.5) * 120, vy: -40 - Math.random() * 60, r: 4, grow: 20, drag: 3, life: 0.5, c: 'rgba(200,180,150,0.5)', shape: 'circle' }); }
            else if (e.e === 'ko' || e.e === 'timeup') {
              koAt = clock; koText = e.e === 'ko' ? 'K.O.!' : 'TIME!';
              sfx.out(); setTimeout(() => sfx.win(), 900);
              fx.shake(0.4, 14);
            }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
