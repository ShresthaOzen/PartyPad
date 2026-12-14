/* Sumo Bumpers - host renderer.
 * Cartoon sumo wrestlers (PP.wrestler) fighting in themed arenas (PP.sumoArenas). The game state from the
 * server is unchanged; everything here is presentation: smoothing, facing, walk cycles, poses, falls, effects.
 * Arena: VIP option "arena" (mix = a different arena each round).
 * Per frame: 2 cached blits (scenery, platform) + ~25 shapes per wrestler, so it stays smooth on Iris Xe.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const BUILD = { '🥊': 'brawler', '🛡️': 'tank', '⚡': 'zippy' };
  const TILT = 0.7;
  const PK = 1.16; // platform half-size relative to the starting ring radius
  const DEPTH = 0.2; // platform front face height relative to its half-size

  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

  PartyGames.sumo = {
    create(stage, api) {
      let st = null;
      let clock = 0, goAt = -10, roundOverAt = -10, freeze = 0, cheer = 0, fade = 0;
      let prevArenaR = 0, shrinking = false;
      let arena = null;
      const view = new Map();
      const pops = [];
      const fx = PP.fx();
      const teams = api.teams;
      const L = { TILT };
      const layers = {};
      const arenas = PP.sumoArenas;
      const opt = (api.options && api.options.arena) || 'mix';

      function pickArena() {
        if (arenas.byId[opt]) return arenas.byId[opt];
        return arenas.list[((st ? st.round : 1) - 1) % arenas.list.length];
      }
      function layersFor(a) {
        if (!layers[a.id]) {
          layers[a.id] = {
            back: PP.layer((g, w, h, low) => a.back(g, L, low)),
            plat: PP.layer((g, w, h, low) => a.platform(g, L, low)),
          };
        }
        return layers[a.id];
      }

      const toScreen = (x, y) => [L.cx + x * L.sc, L.cy + y * L.sc * TILT];
      const buildOf = (p) => BUILD[p.ch] || 'brawler';
      // room players come from the api; computer wrestlers carry their own name and colour in the state
      const metaOf = (id) => { const b = st && st.players.find((q) => q.id === id && q.cpu); return b ? { name: b.name, color: b.color, avatar: '🤖' } : api.player(id); };
      const skinOf = (id) => PP.SKINS[hash(id) % PP.SKINS.length];
      const isWinner = (p) => st && st.phase === 'roundover' && (teams ? p.team === st.winner : p.id === st.winner);

      function viewOf(p) {
        let v = view.get(p.id);
        if (!v) {
          v = { x: p.x, y: p.y, vx: 0, vy: 0, fx: 0, fy: 1, walk: Math.random() * 6, flash: 0, blinkAt: clock + 1 + Math.random() * 3, dust: 0, fall: null };
          view.set(p.id, v);
        }
        return v;
      }

      function stepView(p, dt) {
        const v = viewOf(p);
        const ox = v.x, oy = v.y;
        if (p.alive) v.fall = null;
        if (!p.alive || st.phase === 'countdown') { v.x = p.x; v.y = p.y; }
        else if (freeze <= 0) {
          const k = 1 - Math.exp(-dt * 28);
          v.x += (p.x - v.x) * k;
          v.y += (p.y - v.y) * k;
        }
        if (dt > 0) {
          const a = Math.min(1, dt * 12);
          v.vx += ((v.x - ox) / dt - v.vx) * a;
          v.vy += ((v.y - oy) / dt - v.vy) * a;
        }
        const sp = Math.hypot(v.vx, v.vy);
        let tx = v.fx, ty = v.fy;
        if (st.phase === 'countdown') { const m = Math.hypot(p.x, p.y) || 1; tx = -p.x / m; ty = -p.y / m; }
        else if (sp > 40) { tx = v.vx / sp; ty = v.vy / sp; }
        const k2 = Math.min(1, dt * 10);
        v.fx += (tx - v.fx) * k2;
        v.fy += (ty - v.fy) * k2;
        v.walk += dt * (3 + sp / 45);
        v.moving = Math.min(1, sp / 260);
        v.flash = Math.max(0, v.flash - dt * 3.5);
        if (clock > v.blinkAt + 0.12) v.blinkAt = clock + 2 + Math.random() * 3;
        return v;
      }

      /** Where a knocked-out wrestler is now: slide to the platform edge, then drop off it. */
      function fallState(p, v) {
        if (!v.fall) {
          const m = Math.hypot(v.x, v.y) || 1;
          const dx = v.x / m, dy = v.y / m;
          const edge = arena.edge(dx, dy) + st.PR * 0.6;
          v.fall = { dx, dy, sx: v.x, sy: v.y, edge, landed: false, splashed: false, side: dx >= 0 ? 1 : -1 };
        }
        const F = v.fall;
        const f = p.fall;
        const SLIDE = 0.35;
        const startD = Math.hypot(F.sx, F.sy);
        const d = startD + Math.max(0, F.edge - startD) * ease.outCubic(Math.min(1, f / SLIDE));
        const [ex, ey] = toScreen(F.dx * d, F.dy * d);
        if (f < SLIDE) return { x: ex, y: ey, onTop: true, spin: F.side * f * 2, alpha: 1 };
        const tt = f - SLIDE;
        const drop = 1100 * tt * tt * (L.sc / 0.9);
        const x = ex + F.dx * 90 * tt * L.sc;
        if (arena.landing === 'floor') {
          const land = F.dy > 0.3 ? L.depth + L.u * 0.6 : L.depth * 0.7;
          if (drop >= land) {
            if (!F.landed) { F.landed = true; arena.splash(fx, x, ey + land, L.u); sfx.bump(200); }
            return { x, y: ey + land, onTop: false, spin: 0, alpha: 1, dazed: true };
          }
          return { x, y: ey + drop, onTop: false, spin: F.side * (f * 9), alpha: 1 };
        }
        if (arena.landing === 'lava') {
          const land = L.depth + L.u * 0.3;
          if (drop >= land) {
            if (!F.splashed) { F.splashed = true; arena.splash(fx, x, ey + land, L.u); sfx.out(); }
            return null;
          }
          return { x, y: ey + drop, onTop: false, spin: F.side * (f * 9), alpha: 1 };
        }
        // void: fall out of sight
        if (drop > L.h) return null;
        return { x, y: ey + drop, onTop: false, spin: F.side * (f * 9), alpha: Math.max(0, 1 - tt * 1.2) };
      }

      function poseOf(p, v) {
        if (st.phase === 'countdown') return 'ready';
        if (st.phase === 'roundover') return isWinner(p) ? 'win' : 'sad';
        if (v.flash > 0.35) return 'hit';
        if (p.dash) return 'push';
        return 'idle';
      }

      function drawWrestler(g, p, v, x, y, extra) {
        const meta = metaOf(p.id);
        const pose = extra && extra.dazed ? 'dazed' : extra && extra.spin ? 'hit' : poseOf(p, v);
        const hop = pose === 'win' ? Math.abs(Math.sin(clock * 7)) * L.u * 0.5 : 0;
        PP.wrestler.draw(g, x, y - hop, L.u, {
          belt: teams && p.team !== null && p.team !== undefined ? teams.colors[p.team] : meta.color,
          skin: skinOf(p.id),
          build: buildOf(p),
          face: [v.fx, v.fy],
          walk: v.walk,
          moving: pose === 'idle' ? v.moving : 0,
          pose,
          blink: clock > v.blinkAt,
          flash: v.flash,
          t: clock + hash(p.id) % 7,
          lean: pose === 'push' ? v.fx * 0.18 : pose === 'hit' ? -v.fx * 0.2 : 0,
          spin: extra && extra.spin,
          alpha: extra && extra.alpha !== undefined ? extra.alpha : 1,
        });
      }

      function shadow(g, x, y, u, a) {
        g.beginPath();
        g.ellipse(x, y, u * 1.05, u * 0.36, 0, 0, Math.PI * 2);
        g.fillStyle = `rgba(30,15,5,${0.32 * (a === undefined ? 1 : a)})`;
        g.fill();
      }

      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        freeze = Math.max(0, freeze - dt);
        cheer = Math.max(0, cheer - dt * 0.7);
        fade = Math.max(0, fade - dt * 2.2);
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const R0 = st.R0, PR = st.PR;

        // ---------- arena + layout ----------
        const a = pickArena();
        if (a !== arena) { if (arena) fade = 1; arena = a; for (const v of view.values()) v.fall = null; }
        const hudH = Math.max(80, h * 0.12);
        const P = R0 * PK;
        const figure = PR * 1.3 * 3.6; // wrestler height above the back edge
        const sc = Math.min((w * 0.8) / (2 * P), (h - hudH - 18) / (2 * P * TILT + P * DEPTH + figure + PR));
        Object.assign(L, {
          w, h, sc, P, hudH,
          Pp: P * sc, Th: P * sc * TILT, depth: P * sc * DEPTH, u: PR * sc * 1.3,
          cx: w / 2,
        });
        const total = figure * sc + L.Th * 2 + L.depth;
        L.cy = hudH + (h - hudH - total) / 2 + figure * sc + L.Th;
        Object.assign(L, { top: L.cy - L.Th, bottom: L.cy + L.Th, left: L.cx - L.Pp, right: L.cx + L.Pp });
        arena.P = P; // edge() needs it before the platform layer is first painted
        const key = `${arena.id}|${Math.round(L.cx)}|${Math.round(L.cy)}|${Math.round(L.Pp)}`;
        const lay = layersFor(arena);

        g.save();
        fx.apply(g, dt);
        lay.back.draw(g, w, h, key);
        if (arena.dynBack) arena.dynBack(g, L, clock, low);
        if (arena.ambient) arena.ambient(fx, L, dt, low);

        const players = st.players;
        for (const p of players) stepView(p, dt);

        // knocked-out wrestlers: work out where they are this frame
        const falls = new Map();
        for (const p of players) if (!p.alive) falls.set(p.id, fallState(p, viewOf(p)));

        // dropping off the back/sides: behind the platform
        for (const p of players) {
          const fs = falls.get(p.id);
          if (fs && !fs.onTop && viewOf(p).fall.dy < 0.3) drawWrestler(g, p, viewOf(p), fs.x, fs.y, fs);
        }

        lay.plat.draw(g, w, h, key);

        // danger zone outside the tightening ring
        const ar = st.arenaR * sc;
        if (arena.top && st.arenaR < R0 - 1) {
          g.save();
          g.clip(arena.top);
          g.beginPath();
          g.rect(0, 0, w, h);
          g.ellipse(L.cx, L.cy, ar, ar * TILT, 0, 0, Math.PI * 2);
          g.fillStyle = `rgba(110,0,10,${0.12 + 0.18 * (1 - (st.arenaR - st.RMIN) / (R0 - st.RMIN))})`;
          g.fill('evenodd');
          g.restore();
        }
        arena.ring(g, L, ar, clock, shrinking);
        if (shrinking && !low && st.phase === 'play' && Math.random() < 0.4) {
          const an = Math.random() * Math.PI * 2;
          fx.spawn({ x: L.cx + Math.cos(an) * ar, y: L.cy + Math.sin(an) * ar * TILT, vx: Math.cos(an) * 30, vy: -20, grav: 300, r: 2, life: 0.5, c: arena.dust, shape: 'circle' });
        }

        if (arena.onTop) {
          let pointAt = null;
          if (st.phase === 'roundover') {
            const wp = teams ? players.find((p) => p.team === st.winner && p.alive) || players.find((p) => p.team === st.winner) : players.find((p) => p.id === st.winner);
            if (wp) {
              const [wx, wy] = toScreen(viewOf(wp).x, viewOf(wp).y);
              pointAt = Math.atan2(wy - (L.cy - L.Th * 0.78) + L.u * 1.4, wx - (L.cx - L.Pp * 0.8));
            }
          }
          arena.onTop(g, L, clock, { pointAt });
        }

        // ---------- wrestlers on the platform, back to front ----------
        const onPlat = players.filter((p) => p.alive || (falls.get(p.id) && falls.get(p.id).onTop));
        const posOf = (p) => (p.alive ? toScreen(viewOf(p).x, viewOf(p).y) : [falls.get(p.id).x, falls.get(p.id).y]);
        onPlat.sort((a2, b2) => posOf(a2)[1] - posOf(b2)[1]);
        for (const p of onPlat) {
          const [x, y] = posOf(p);
          shadow(g, x, y, L.u);
          if (p.alive && p.cd > 0 && st.phase === 'play') { // dash recharging: arc on the floor
            g.beginPath();
            g.ellipse(x, y, L.u * 1.3, L.u * 0.48, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - p.cd));
            g.strokeStyle = 'rgba(255,255,255,0.55)';
            g.lineWidth = Math.max(2, L.u * 0.1);
            g.stroke();
          }
          if (teams && p.team !== null && p.alive) {
            g.beginPath();
            g.ellipse(x, y, L.u * 1.3, L.u * 0.48, 0, 0, Math.PI * 2);
            g.strokeStyle = C.alpha(teams.colors[p.team], 0.8);
            g.lineWidth = Math.max(2, L.u * 0.1);
            g.stroke();
          }
        }
        const tags = [];
        for (const p of onPlat) {
          const v = viewOf(p);
          const [x, y] = posOf(p);
          const fs = falls.get(p.id);
          // speed lines + dust when charging
          if (p.alive && p.dash && !low) {
            g.strokeStyle = 'rgba(255,255,255,0.6)';
            g.lineWidth = 2;
            for (let k = -1; k <= 1; k++) {
              const bx = x - v.fx * L.u * 1.6, by = y - L.u * (1.2 + k * 0.5) - v.fy * L.u * 0.6;
              g.beginPath(); g.moveTo(bx, by); g.lineTo(bx - v.fx * L.u * 1.4, by - v.fy * L.u * 0.5); g.stroke();
            }
          }
          if (p.alive && !low && v.moving > 0.8 && st.phase === 'play') {
            v.dust -= dt;
            if (v.dust <= 0) {
              v.dust = 0.08;
              fx.spawn({ x: x - v.fx * L.u * 0.5, y: y - 2, vx: -v.vx * 0.1 * L.sc, vy: -12, r: L.u * 0.18, grow: L.u * 0.8, drag: 3, life: 0.4, c: arena.dust, shape: 'circle' });
            }
          }
          drawWrestler(g, p, v, x, y, fs);
          if (p.alive) tags.push([p, x, y - PP.wrestler.height(buildOf(p)) * L.u - 10]);
        }

        // dropping off the front: in front of the platform
        for (const p of players) {
          const fs = falls.get(p.id);
          if (fs && !fs.onTop && viewOf(p).fall.dy >= 0.3) {
            if (fs.dazed) shadow(g, fs.x, fs.y, L.u, 0.7);
            drawWrestler(g, p, viewOf(p), fs.x, fs.y, fs);
          }
        }

        // name tags
        const tagSize = Math.max(12, L.u * 0.48);
        for (const [p, x, y] of tags) {
          const meta = metaOf(p.id);
          draw.pill(g, meta.name, x, y, tagSize, teams && p.team !== null ? teams.colors[p.team] : C.dark(meta.color, 0.2), '#fff');
        }

        fx.draw(g, dt);
        if (arena.front) arena.front(g, L, clock, low, cheer);

        for (let i = pops.length - 1; i >= 0; i--) {
          const q = pops[i];
          const t = clock - q.t0;
          if (t > 1.1) { pops.splice(i, 1); continue; }
          g.globalAlpha = 1 - ease.clamp01((t - 0.7) / 0.4);
          draw.bigText(g, q.str, q.x, q.y - t * 40, Math.max(22, L.u * 1.1) * ease.outBack(ease.clamp01(t / 0.3)), q.c);
          g.globalAlpha = 1;
        }
        g.restore();

        // ---------- overlays ----------
        const big = Math.min(w, h);
        if (st.phase === 'countdown') {
          const n = Math.max(1, Math.ceil(st.t));
          const q = ease.clamp01(n - st.t);
          const s = q < 0.3 ? 1.6 - 0.6 * ease.outBack(q / 0.3) : 1;
          g.globalAlpha = q > 0.8 ? 1 - (q - 0.8) / 0.2 : 1;
          draw.bigText(g, String(n), w / 2, L.cy, big * 0.24 * s, '#fff');
          g.globalAlpha = 1;
          draw.pill(g, `${st.round === 1 ? 'GET READY' : 'ROUND ' + st.round}  ·  ${arena.name}`, w / 2, L.cy + big * 0.17, 20, 'rgba(14,10,43,0.8)', '#e9e3ff');
        } else if (st.phase === 'play' && clock - goAt < 0.9) {
          const t = (clock - goAt) / 0.9;
          g.globalAlpha = 1 - ease.clamp01((t - 0.5) / 0.5);
          draw.bigText(g, 'GO!', w / 2, L.cy, big * 0.22 * (0.6 + 0.4 * ease.outBack(ease.clamp01(t * 3))), '#5eead4');
          g.globalAlpha = 1;
        } else if (st.phase === 'roundover') {
          drawRoundBanner(g, w);
        }
        if (fade > 0) { g.fillStyle = `rgba(0,0,0,${fade})`; g.fillRect(0, 0, w, h); }
        drawHud(g, w, hudH);
      });

      function drawRoundBanner(g, w) {
        const t = clock - roundOverAt;
        const k = ease.outCubic(ease.clamp01(t / 0.45));
        const size = Math.min(50, w * 0.045);
        const bh = size * 2.6;
        const y = L.cy - bh / 2;
        let label, col, who = null;
        if (teams) {
          label = `${teams.names[st.winner]} team wins the round!`;
          col = teams.colors[st.winner];
        } else {
          const wm = st.winner ? metaOf(st.winner) : null;
          label = wm ? `${wm.name} wins the round!` : 'Draw!';
          col = wm ? wm.color : '#8a84b8';
          who = st.winner ? st.players.find((p) => p.id === st.winner) : null;
        }
        const x0 = -w * (1 - k);
        g.fillStyle = C.alpha(col, 0.93);
        g.fillRect(x0, y, w, bh);
        g.fillStyle = 'rgba(0,0,0,0.22)';
        g.fillRect(x0, y + bh - 6, w, 6);
        g.fillStyle = 'rgba(255,255,255,0.35)';
        g.fillRect(x0, y, w, 4);
        g.font = `900 ${size}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        const tw = g.measureText(label).width;
        const shift = who ? size * 0.8 : 0;
        draw.bigText(g, label, x0 + w / 2 + shift, y + bh / 2, size, '#fff', 'rgba(0,0,0,0.35)');
        if (who) {
          PP.wrestler.draw(g, x0 + w / 2 + shift - tw / 2 - size * 1.1, y + bh - 8 - Math.abs(Math.sin(clock * 7)) * size * 0.2, size * 0.55, {
            belt: metaOf(who.id).color, skin: skinOf(who.id), build: buildOf(who), pose: 'win', face: [0, 1], t: clock,
          });
        }
      }

      function drawHud(g, w, hudH) {
        g.fillStyle = 'rgba(10,7,30,0.72)';
        g.fillRect(0, 0, w, hudH);
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(0, hudH - 2, w, 2);
        if (teams) {
          const size = Math.min(40, hudH * 0.42);
          draw.pill(g, `${teams.names[0]}  ${st.teamWins[0]}`, w / 2 - 16, hudH * 0.44, size, teams.colors[0], '#fff', 'right');
          draw.pill(g, `${st.teamWins[1]}  ${teams.names[1]}`, w / 2 + 16, hudH * 0.44, size, teams.colors[1], '#fff', 'left');
        } else {
          const n = st.players.length;
          const gap = 10;
          const cw = Math.min(230, (w - 32 - gap * (n - 1)) / n);
          const ch = hudH * 0.66;
          const x0 = w / 2 - (cw * n + gap * (n - 1)) / 2;
          st.players.forEach((p, i) => {
            const meta = metaOf(p.id);
            const x = x0 + i * (cw + gap);
            const y = hudH * 0.1;
            const out = !p.alive && st.phase !== 'countdown';
            g.globalAlpha = out ? 0.5 : 1;
            draw.roundRect(g, x, y, cw, ch, 14);
            g.fillStyle = C.alpha(meta.color, 0.18);
            g.fill();
            g.lineWidth = 2;
            g.strokeStyle = C.alpha(meta.color, 0.6);
            g.stroke();
            const pr = ch * 0.3;
            PP.wrestler.portrait(g, x + pr + 12, y + ch / 2 + 3, pr, {
              skin: skinOf(p.id), build: buildOf(p), pose: out ? 'sad' : isWinner(p) ? 'win' : 'idle', blink: (clock + i) % 4 < 0.12,
            });
            const tx = x + pr * 2.6 + 16;
            draw.text(g, meta.name, tx, y + ch * 0.34, Math.min(18, cw * 0.11), '#fff', 'left');
            for (let k = 0; k < st.target; k++) {
              g.beginPath();
              g.arc(tx + 6 + k * 15, y + ch * 0.7, 5.5, 0, Math.PI * 2);
              g.fillStyle = k < p.wins ? meta.color : 'rgba(255,255,255,0.18)';
              g.fill();
            }
            g.globalAlpha = 1;
          });
        }
        draw.text(g, `Round ${st.round}  ·  first to ${st.target}${arena ? '  ·  ' + arena.name : ''}`, w / 2, hudH * 0.88, 13, '#a9a3d6');
      }

      function closestPair() {
        let best = null;
        const alive = st.players.filter((p) => p.alive);
        for (let i = 0; i < alive.length; i++) {
          for (let j = i + 1; j < alive.length; j++) {
            const a = viewOf(alive[i]), b = viewOf(alive[j]);
            const d = Math.hypot(a.x - b.x, a.y - b.y);
            if (!best || d < best.d) best = { a, b, d };
          }
        }
        return best;
      }

      return {
        update(s) {
          const prevPhase = st && st.phase;
          st = s;
          shrinking = prevArenaR > 0 && s.arenaR < prevArenaR - 0.01;
          prevArenaR = s.arenaR;
          if (s.phase === 'roundover' && prevPhase !== 'roundover') roundOverAt = clock;
          for (const e of s.ev || []) {
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { sfx.go(); goAt = clock; }
            else if (e.e === 'dash') {
              sfx.dash();
              const p = s.players.find((q) => q.id === e.id);
              if (p) { const [x, y] = toScreen(viewOf(p).x, viewOf(p).y); fx.ring(x, y, L.u * 0.6, L.u * 2, C.alpha(metaOf(p.id).color, 0.9), 0.3); }
            } else if (e.e === 'bump') {
              sfx.bump(e.s);
              fx.shake(0.12, Math.min(14, e.s / 60));
              const pair = closestPair();
              if (pair) {
                const k = Math.min(1, e.s / 450);
                pair.a.flash = Math.max(pair.a.flash, k);
                pair.b.flash = Math.max(pair.b.flash, k);
                const [mx, my] = toScreen((pair.a.x + pair.b.x) / 2, (pair.a.y + pair.b.y) / 2);
                fx.ring(mx, my - L.u * 1.3, L.u * 0.4, L.u * (1.4 + k * 1.4), '#fff7d6', 0.28);
                fx.burst(mx, my - L.u * 1.3, '#ffe066', Math.round(6 + k * 12), 220 + k * 200);
                if (e.s > 450) freeze = 0.06;
                if (e.s > 300) cheer = Math.max(cheer, 0.7);
              }
            } else if (e.e === 'out') {
              sfx.out();
              fx.shake(0.18, 8);
              cheer = 1;
              const p = s.players.find((q) => q.id === e.id);
              if (p) {
                const meta = metaOf(p.id);
                const [x, y] = toScreen(viewOf(p).x, viewOf(p).y);
                pops.push({ str: 'OUT!', x, y: y - L.u * 4, c: meta.color, t0: clock });
              }
            } else if (e.e === 'win') {
              sfx.reveal();
              cheer = 1;
              const col = teams ? teams.colors[s.winner] : s.winner ? metaOf(s.winner).color : '#ffffff';
              const colors = [col, '#ffffff', '#ffe066', '#5eead4'];
              fx.confetti(L.cx - L.Pp * 0.6, L.cy - L.Th * 0.4, colors, 30);
              fx.confetti(L.cx + L.Pp * 0.6, L.cy - L.Th * 0.4, colors, 30);
            }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
