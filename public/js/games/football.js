/* Football - host renderer.
 * Night stadium, striped pitch, 3D goals with nets that bulge, code-drawn footballers (PP.footballer),
 * a spinning ball with shadow/lift/trail, scoreboard HUD, and effects for kicks, saves, posts and goals.
 * Static parts (stands, ad boards, pitch, lines) are one cached layer; per frame: goals + ~6 sprites.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const TILT = 0.6;
  const GZ = 58; // crossbar height (world units, drawn straight up)
  const KEEPER_KIT = [{ shirt: '#ffd43b', shorts: '#2b2b2b', socks: '#ffd43b' }, { shirt: '#63e6be', shorts: '#1b2a4a', socks: '#63e6be' }];
  const NUMBERS = [7, 10, 9, 11, 4, 5, 8, 6];
  function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

  PartyGames.football = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0;
      let cheer = 0, goalAt = -10, goalInfo = null, fullAt = -10, goldenAt = -10, whistleAt = -10;
      const bulge = [0, 0]; // net bulge per goal side (0 = left goal, 1 = right goal)
      const view = new Map();
      const ballV = { x: 0, y: 0, spin: 0, trail: [] };
      const kickAt = new Map();
      const switchAt = new Map(); // body id -> time control switched to it
      const flashes = new Map();
      const pops = [];
      const fx = PP.fx();
      const teams = api.teams || { names: ['Red', 'Blue'], colors: ['#ff5d73', '#4dabf7'] };
      const L = {};

      // ---------- static stadium + pitch (cached) ----------
      const stadium = PP.layer((g, w, h, low) => {
        const F = L.F;
        const gr = g.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, '#0b1026');
        gr.addColorStop(1, '#151a33');
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h);
        // stands with crowd, above the pitch and at both ends
        const rnd = PP.rng(4);
        const s0 = Math.max(5, L.u * 0.32);
        const boardsTop = L.sy(-F.HH) - L.margin - 26;
        for (let y = L.hudH + 14, row = 0; y < h; y += s0 * 2.5, row++) {
          g.fillStyle = row % 2 ? '#1f2440' : '#1a1f38';
          g.fillRect(0, y + s0 * 0.6, w, s0 * 0.45);
          for (let x = s0, col = 0; x < w; x += s0 * 2.4, col++) {
            const behind = y < boardsTop - s0;
            const ends = x < L.sx(-F.HW - F.GD) - L.margin - 16 || x > L.sx(F.HW + F.GD) + L.margin + 16;
            if (!behind && !ends) continue;
            if (col % 11 === 5 || rnd() < 0.1) continue;
            PP.crowdPerson(g, x + (rnd() - 0.5) * s0 * 0.4, y, s0, rnd, false);
          }
        }
        g.fillStyle = 'rgba(8,10,25,0.45)';
        g.fillRect(0, L.hudH, w, h);
        // floodlights
        for (const lx of [w * 0.08, w * 0.92]) {
          const fl = g.createRadialGradient(lx, L.hudH + 20, 4, lx, L.hudH + 20, 160);
          fl.addColorStop(0, 'rgba(255,255,235,0.9)');
          fl.addColorStop(0.15, 'rgba(255,255,220,0.35)');
          fl.addColorStop(1, 'rgba(255,255,220,0)');
          g.fillStyle = fl;
          g.fillRect(lx - 160, L.hudH - 140, 320, 320);
          g.fillStyle = '#e9ecef';
          for (let k = 0; k < 3; k++) for (let j = 0; j < 2; j++) g.fillRect(lx - 14 + k * 10, L.hudH + 10 + j * 9, 8, 7);
        }
        // grass surround
        const gx0 = L.sx(-F.HW - F.GD) - L.margin, gx1 = L.sx(F.HW + F.GD) + L.margin;
        const gy0 = L.sy(-F.HH) - L.margin, gy1 = L.sy(F.HH) + L.margin;
        g.fillStyle = '#2f7a35';
        g.fillRect(gx0, gy0, gx1 - gx0, gy1 - gy0);
        // ad boards along the far touchline
        const ads = [['PARTYPAD', '#7048e8'], ['GOAL!', '#e8590c'], ['⚽ KICK OFF', '#1971c2'], ['LAN PARTY', '#2f9e44'], ['PLAY AGAIN', '#c2255c']];
        const bw = (gx1 - gx0) / ads.length;
        ads.forEach(([txt, col], i) => {
          g.fillStyle = col;
          g.fillRect(gx0 + i * bw + 1, gy0 - 24, bw - 2, 22);
          g.fillStyle = 'rgba(255,255,255,0.9)';
          g.font = '900 13px ui-rounded, "Segoe UI", system-ui, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(txt, gx0 + i * bw + bw / 2, gy0 - 13);
        });
        // mowed stripes
        const x0 = L.sx(-F.HW), x1 = L.sx(F.HW), y0 = L.sy(-F.HH), y1 = L.sy(F.HH);
        const n = 12;
        for (let i = 0; i < n; i++) {
          g.fillStyle = i % 2 ? '#3d9a42' : '#45a84a';
          g.fillRect(x0 + ((x1 - x0) * i) / n, y0, (x1 - x0) / n + 1, y1 - y0);
        }
        if (!low) {
          const vg = g.createRadialGradient(L.cx, L.cy, 50, L.cx, L.cy, (x1 - x0) * 0.75);
          vg.addColorStop(0, 'rgba(255,255,230,0.08)');
          vg.addColorStop(1, 'rgba(0,0,0,0.18)');
          g.fillStyle = vg;
          g.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
        // lines
        g.strokeStyle = 'rgba(255,255,255,0.88)';
        g.lineWidth = 2.5;
        const rect = (ax, ay, bx, by) => { g.strokeRect(L.sx(ax), L.sy(ay), L.sx(bx) - L.sx(ax), L.sy(by) - L.sy(ay)); };
        const ellipseW = (x, y, r, a0 = 0, a1 = Math.PI * 2) => { g.beginPath(); g.ellipse(L.sx(x), L.sy(y), r * L.sc, r * L.sc * TILT, 0, a0, a1); g.stroke(); };
        rect(-F.HW, -F.HH, F.HW, F.HH);
        g.beginPath(); g.moveTo(L.sx(0), L.sy(-F.HH)); g.lineTo(L.sx(0), L.sy(F.HH)); g.stroke();
        ellipseW(0, 0, 80);
        for (const s of [-1, 1]) {
          rect(s < 0 ? -F.HW : F.HW - 150, -175, s < 0 ? -F.HW + 150 : F.HW, 175);
          rect(s < 0 ? -F.HW : F.HW - 55, -115, s < 0 ? -F.HW + 55 : F.HW, 115);
          ellipseW(s * (F.HW - 105), 0, 60, s < 0 ? -0.93 : Math.PI - 0.93 + 0, s < 0 ? 0.93 : Math.PI + 0.93);
          g.fillStyle = '#fff';
          g.beginPath(); g.ellipse(L.sx(s * (F.HW - 105)), L.sy(0), 3, 2, 0, 0, Math.PI * 2); g.fill();
          for (const cy of [-1, 1]) ellipseW(s * F.HW, cy * F.HH, 12, 0, Math.PI * 2);
        }
        g.fillStyle = '#fff';
        g.beginPath(); g.ellipse(L.sx(0), L.sy(0), 3.5, 2.4, 0, 0, Math.PI * 2); g.fill();
        // goal-line shadow strip inside the goals
        g.fillStyle = 'rgba(0,0,0,0.18)';
        for (const s of [-1, 1]) {
          const a = L.sx(s * F.HW), b = L.sx(s * (F.HW + F.GD));
          g.fillRect(Math.min(a, b), L.sy(-F.GH), Math.abs(b - a), L.sy(F.GH) - L.sy(-F.GH));
        }
      });

      // ---------- ball sprite ----------
      let ballImg = null, ballImgR = 0;
      function ballSprite(r) {
        const R = Math.max(6, Math.round(r));
        if (ballImg && ballImgR === R) return ballImg;
        const c = document.createElement('canvas');
        c.width = c.height = R * 2 + 4;
        const x = c.getContext('2d');
        x.translate(R + 2, R + 2);
        x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
        x.save(); x.clip();
        x.fillStyle = '#222';
        const pent = (px, py, s) => { x.beginPath(); for (let k = 0; k < 5; k++) { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5; x.lineTo(px + Math.cos(a) * s, py + Math.sin(a) * s); } x.closePath(); x.fill(); };
        pent(0, 0, R * 0.38);
        for (let k = 0; k < 5; k++) { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5; pent(Math.cos(a) * R * 0.95, Math.sin(a) * R * 0.95, R * 0.32); }
        const sh = x.createRadialGradient(-R * 0.35, -R * 0.35, R * 0.1, 0, 0, R);
        sh.addColorStop(0, 'rgba(255,255,255,0.0)');
        sh.addColorStop(1, 'rgba(0,0,0,0.35)');
        x.fillStyle = sh;
        x.fillRect(-R, -R, R * 2, R * 2);
        x.restore();
        x.lineWidth = 1.2; x.strokeStyle = '#333'; x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.stroke();
        ballImg = c; ballImgR = R;
        return c;
      }

      // ---------- helpers ----------
      const looks = (id) => {
        const h = hash(id);
        return { skin: PP.SKINS[h % PP.SKINS.length], hair: (h >> 3) % 7, hairColor: PP.HAIR_COLORS[(h >> 6) % PP.HAIR_COLORS.length] };
      };
      function viewOf(key, s, k) {
        let v = view.get(key);
        if (!v) { v = { x: s.x, y: s.y, walk: Math.random() * 6, vx: 0, vy: 0 }; view.set(key, v); }
        const age = Math.min(0.06, clock - stAt);
        const tx = s.x + (s.vx || 0) * age, ty = s.y + (s.vy || 0) * age;
        v.x += (tx - v.x) * k;
        v.y += (ty - v.y) * k;
        v.vx = s.vx || 0; v.vy = s.vy || 0;
        return v;
      }
      function goalCorners(side) {
        const F = L.F;
        const s = side === 0 ? -1 : 1;
        const P = (x, y, z) => [L.sx(x), L.sy(y) - z * L.sc];
        return {
          s,
          FL: P(s * F.HW, -F.GH, 0), FLt: P(s * F.HW, -F.GH, GZ),
          FR: P(s * F.HW, F.GH, 0), FRt: P(s * F.HW, F.GH, GZ),
          BL: P(s * (F.HW + F.GD), -F.GH * 0.94, 0), BLt: P(s * (F.HW + F.GD), -F.GH * 0.94, GZ * 0.72),
          BR: P(s * (F.HW + F.GD), F.GH * 0.94, 0), BRt: P(s * (F.HW + F.GD), F.GH * 0.94, GZ * 0.72),
        };
      }
      function quadNet(g, a, b, c, d, nu, nv, bulgeAmt, bx) {
        // mesh between a-b (bottom) and d-c (top); bulge pushes the middle outwards in x
        g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.lineTo(...c); g.lineTo(...d); g.closePath();
        g.fillStyle = 'rgba(255,255,255,0.10)';
        g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.45)';
        g.lineWidth = 1;
        const pt = (u, v) => {
          const x = a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v + (c[0] - b[0] - d[0] + a[0]) * u * v;
          const y = a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v + (c[1] - b[1] - d[1] + a[1]) * u * v;
          const k = Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 1.2)) * bulgeAmt;
          return [x + bx * k, y];
        };
        for (let i = 0; i <= nu; i++) { g.beginPath(); for (let j = 0; j <= nv; j++) g.lineTo(...pt(i / nu, j / nv)); g.stroke(); }
        for (let j = 0; j <= nv; j++) { g.beginPath(); for (let i = 0; i <= nu; i++) g.lineTo(...pt(i / nu, j / nv)); g.stroke(); }
      }
      function postLine(g, a, b, w) {
        g.lineCap = 'round';
        g.beginPath(); g.moveTo(...a); g.lineTo(...b);
        g.lineWidth = w + 2; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.stroke();
        g.lineWidth = w; g.strokeStyle = '#f8f9fa'; g.stroke();
      }
      function drawGoalBack(g, side, low) {
        const q = goalCorners(side);
        const b = low ? 0 : bulge[side] * Math.sin(clock * 30) * 0.5 + bulge[side];
        quadNet(g, q.FL, q.BL, q.BLt, q.FLt, 4, 4, 0, 0); // far side
        quadNet(g, q.BL, q.BR, q.BRt, q.BLt, 9, 5, b * 14 * L.sc, q.s); // back
        quadNet(g, q.FLt, q.FRt, q.BRt, q.BLt, 9, 3, 0, 0); // roof
        postLine(g, q.BL, q.BLt, 2); postLine(g, q.BR, q.BRt, 2);
        postLine(g, q.FL, q.FLt, Math.max(4, L.sc * 7)); // far post
      }
      function drawGoalFront(g, side) {
        const q = goalCorners(side);
        quadNet(g, q.FR, q.BR, q.BRt, q.FRt, 4, 4, 0, 0); // near side net
        postLine(g, q.FR, q.FRt, Math.max(4, L.sc * 7)); // near post
        postLine(g, q.FLt, q.FRt, Math.max(4, L.sc * 7)); // crossbar
      }

      function playerPose(p) {
        if (p.dn) return 'down';
        if (p.sl) return 'slide';
        if (p.ch > 0) return 'charge';
        if (clock - (kickAt.get(p.id) || -9) < 0.25) return 'kick';
        if (st.phase === 'goal' && goalInfo) return p.team === goalInfo.team ? 'celebrate' : 'sad';
        if (st.phase === 'fulltime' && st.winner !== null) return p.team === st.winner ? 'celebrate' : 'sad';
        return Math.hypot(p.vx, p.vy) > 30 ? 'run' : 'idle';
      }

      // ---------- frame ----------
      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        cheer = Math.max(0, cheer - dt * 0.6);
        bulge[0] = Math.max(0, bulge[0] - dt * 0.9);
        bulge[1] = Math.max(0, bulge[1] - dt * 0.9);
        if (!st) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        const F = st.field;

        // layout
        const hudH = Math.max(74, h * 0.115);
        const margin = 34;
        const fig = F.R * 1.25 * 3;
        const sc = Math.min((w * 0.94) / (2 * (F.HW + F.GD) + 2 * margin), (h - hudH - 70 - fig) / (2 * F.HH * TILT + margin * 2));
        Object.assign(L, { F, sc, hudH, margin: margin * sc, u: F.R * sc * 1.25, cx: w / 2 });
        L.cy = hudH + 30 + fig * sc + F.HH * sc * TILT + margin * sc * 0.5;
        L.sx = (x) => L.cx + x * L.sc;
        L.sy = (y) => L.cy + y * L.sc * TILT;
        L.margin = margin * sc;

        g.save();
        fx.apply(g, dt);
        stadium.draw(g, w, h, `${Math.round(L.cx)}|${Math.round(L.cy)}|${Math.round(sc * 1000)}`);
        drawGoalBack(g, 0, low);
        drawGoalBack(g, 1, low);

        // ---------- entities, back to front ----------
        const ents = [];
        for (const p of st.players) {
          const v = viewOf(p.id, p, 1 - Math.exp(-dt * 25));
          ents.push({ y: v.y, kind: 'p', p, v });
        }
        for (const k of st.keepers) {
          const v = viewOf('k' + k.team, k, 1 - Math.exp(-dt * 25));
          ents.push({ y: v.y, kind: 'k', k, v });
        }
        const bv = viewOf('ball', st.ball, 1 - Math.exp(-dt * 40));
        ents.push({ y: bv.y, kind: 'b', v: bv });
        ents.sort((a, b) => a.y - b.y);

        // ground markers first (rings, shadows)
        for (const e of ents) {
          if (e.kind === 'b') continue;
          const x = L.sx(e.v.x), y = L.sy(e.v.y);
          g.beginPath(); g.ellipse(x, y, L.u * 0.75, L.u * 0.27, 0, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fill();
          if (e.kind === 'p') {
            const human = !st.full || e.p.c;
            g.beginPath(); g.ellipse(x, y, L.u * 0.95, L.u * 0.36, 0, 0, Math.PI * 2);
            g.strokeStyle = C.alpha(human ? '#ffffff' : teams.colors[e.p.team], human && st.full ? 0.95 : 0.6);
            g.lineWidth = Math.max(human ? 2 : 1.5, L.u * (human ? 0.11 : 0.06));
            if (human && st.full) { g.stroke(); g.strokeStyle = teams.colors[e.p.team]; g.lineWidth *= 0.5; }
            g.stroke();
            // a ring pulses out from the footballer a human just switched to
            const sw = clock - (switchAt.get(e.p.id) || -9);
            if (sw < 0.45) {
              g.beginPath(); g.ellipse(x, y, L.u * (0.95 + sw * 3), L.u * (0.36 + sw * 1.1), 0, 0, Math.PI * 2);
              g.strokeStyle = C.alpha('#ffffff', 1 - sw / 0.45); g.lineWidth = 2; g.stroke();
            }
          }
        }

        const tags = [];
        for (const e of ents) {
          const x = L.sx(e.v.x), y = L.sy(e.v.y);
          if (e.kind === 'b') { drawBall(g, e.v, dt, low); continue; }
          const sp = Math.hypot(e.v.vx, e.v.vy);
          e.v.walk += dt * (4 + sp / 30);
          if (e.kind === 'p') {
            const p = e.p;
            const ctrl = st.full ? p.c : p.id;
            const meta = ctrl ? api.player(ctrl) : null;
            const pose = playerPose(p);
            const lk = looks(p.id);
            PP.footballer.draw(g, x, y, L.u, {
              shirt: teams.colors[p.team], shorts: '#f8f9fa', socks: teams.colors[p.team],
              ...lk, number: NUMBERS[st.players.indexOf(p) % NUMBERS.length],
              face: [p.fx, p.fy], walk: e.v.walk, moving: Math.min(1, sp / 220), pose,
              dir: p.fx >= 0 ? 1 : -1, blink: (clock + hash(p.id) % 5) % 3.7 < 0.12,
              flash: Math.max(0, (flashes.get(p.id) || -9) + 0.25 - clock) * 3, t: clock,
            });
            // power bar while charging a shot
            if (p.ch > 0) {
              const bw = L.u * 1.7, bh = Math.max(4, L.u * 0.18);
              g.fillStyle = 'rgba(0,0,0,0.55)';
              g.fillRect(x - bw / 2, y + L.u * 0.45, bw, bh);
              g.fillStyle = C.mix('#ffe066', '#ff2d2d', p.ch);
              g.fillRect(x - bw / 2, y + L.u * 0.45, bw * p.ch, bh);
            }
            if (p.st < 0.98) {
              const bw = L.u * 1.2;
              g.fillStyle = 'rgba(0,0,0,0.45)';
              g.fillRect(x - bw / 2, y + L.u * 0.72, bw, 3);
              g.fillStyle = p.st < 0.3 ? '#ff6b6b' : '#69db7c';
              g.fillRect(x - bw / 2, y + L.u * 0.72, bw * p.st, 3);
            }
            if (meta) tags.push([meta.name, x, y - L.u * 3.15, teams.colors[p.team], st.full]);
          } else {
            const k = e.k;
            const lk = looks('keeper' + k.team);
            const toBall = [st.ball.x - k.x, st.ball.y - k.y];
            const m = Math.hypot(toBall[0], toBall[1]) || 1;
            let pose = k.dn ? 'down' : k.dv ? 'dive' : k.hold ? 'hold' : sp > 30 ? 'run' : 'idle';
            if (st.phase === 'goal' && goalInfo) pose = goalInfo.team === k.team ? 'celebrate' : 'sad';
            PP.footballer.draw(g, x, y, L.u * 1.05, {
              ...KEEPER_KIT[k.team], ...lk, keeper: true, number: 1,
              face: [toBall[0] / m, toBall[1] / m], walk: e.v.walk, moving: Math.min(1, sp / 200), pose,
              dir: k.dv ? k.dv * (k.team === 0 ? 1 : -1) : 1, t: clock,
            });
          }
        }
        drawGoalFront(g, 0);
        drawGoalFront(g, 1);

        const tagSize = Math.max(11, L.u * 0.42);
        for (const [name, x, y, col, arrow] of tags) {
          draw.pill(g, name, x, y, tagSize, C.dark(col, 0.25), '#fff');
          if (arrow) { // little pointer so you can find your player among the computer ones
            g.beginPath(); g.moveTo(x - tagSize * 0.35, y + tagSize * 0.62); g.lineTo(x + tagSize * 0.35, y + tagSize * 0.62); g.lineTo(x, y + tagSize * 1.05); g.closePath();
            g.fillStyle = C.dark(col, 0.25); g.fill();
          }
        }

        fx.draw(g, dt);
        drawFrontCrowd(g, w, h, low);
        for (let i = pops.length - 1; i >= 0; i--) {
          const q = pops[i];
          const t = clock - q.t0;
          if (t > 1.1) { pops.splice(i, 1); continue; }
          g.globalAlpha = 1 - ease.clamp01((t - 0.7) / 0.4);
          draw.bigText(g, q.str, q.x, q.y - t * 36, q.size * ease.outBack(ease.clamp01(t / 0.3)), q.c);
          g.globalAlpha = 1;
        }
        g.restore();

        drawOverlays(g, w, h);
        drawHud(g, w, hudH);
      });

      function drawBall(g, v, dt, low) {
        const F = L.F;
        const speed = Math.hypot(v.vx, v.vy);
        ballV.spin += (speed * dt) / F.BR * (v.vx >= 0 ? 1 : -1);
        const lift = speed > 650 ? Math.min(1, (speed - 650) / 450) * F.BR * 1.4 * L.sc : 0;
        const x = L.sx(v.x), y = L.sy(v.y);
        const r = F.BR * L.sc * 1.3;
        g.beginPath(); g.ellipse(x + lift * 0.3, y + r * 0.2, r * 0.95, r * 0.4, 0, 0, Math.PI * 2);
        g.fillStyle = `rgba(0,0,0,${0.32 - lift / (r * 8)})`;
        g.fill();
        if (!low && speed > 550) {
          ballV.trail.push([x, y - lift - r * 0.8]);
          if (ballV.trail.length > 5) ballV.trail.shift();
        } else if (ballV.trail.length) ballV.trail.shift();
        ballV.trail.forEach(([tx, ty], i) => {
          g.globalAlpha = 0.07 + i * 0.05;
          g.beginPath(); g.arc(tx, ty, r * (0.6 + i * 0.08), 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
        });
        g.globalAlpha = 1;
        const img = ballSprite(r * Math.min(2, window.devicePixelRatio || 1));
        g.save();
        g.translate(x, y - lift - r * 0.8);
        g.rotate(ballV.spin);
        const k = r / (img.width / 2 - 2); // sprite pixels -> screen
        g.drawImage(img, (-img.width / 2) * k, (-img.height / 2) * k, img.width * k, img.height * k);
        g.restore();
      }

      function drawFrontCrowd(g, w, h, low) {
        const s = Math.max(6, L.u * 0.42);
        const rnd = PP.rng(91);
        for (let x = s; x < w; x += s * 2.3) {
          const ph = rnd() * 6.28;
          const jump = low ? 0 : Math.max(0, Math.sin(clock * 14 + ph)) * cheer * s;
          PP.crowdPerson(g, x, h - s * 0.4 - jump, s, rnd, true);
        }
      }

      function drawOverlays(g, w, h) {
        const big = Math.min(w, h);
        if (st.phase === 'intro') {
          const n = Math.max(1, Math.ceil(st.t));
          const q = ease.clamp01(n - st.t);
          const s = q < 0.3 ? 1.6 - 0.6 * ease.outBack(q / 0.3) : 1;
          g.globalAlpha = q > 0.8 ? 1 - (q - 0.8) / 0.2 : 1;
          draw.bigText(g, String(n), w / 2, L.cy, big * 0.22 * s, '#fff');
          g.globalAlpha = 1;
          draw.pill(g, `${teams.names[0]} vs ${teams.names[1]}  ·  KICK OFF`, w / 2, L.cy + big * 0.16, 20, 'rgba(10,12,30,0.8)', '#fff');
        } else if (st.phase === 'kickoff') {
          draw.pill(g, 'KICK OFF', w / 2, L.cy - big * 0.12, 18, 'rgba(10,12,30,0.75)', '#fff');
        } else if (st.phase === 'play' && clock - whistleAt < 0.8) {
          g.globalAlpha = 1 - (clock - whistleAt) / 0.8;
          draw.bigText(g, 'GO!', w / 2, L.cy, big * 0.16, '#69db7c');
          g.globalAlpha = 1;
        }
        if (st.phase === 'goal' && goalInfo) {
          const t = clock - goalAt;
          const col = teams.colors[goalInfo.team];
          const s = ease.outElastic(ease.clamp01(t / 0.7));
          const bh = big * 0.2;
          g.fillStyle = C.alpha(col, 0.85 * ease.clamp01(t * 4));
          g.fillRect(0, L.cy - bh / 2, w, bh);
          draw.bigText(g, 'GOAL!', w / 2, L.cy - bh * 0.08, big * 0.15 * Math.max(0.2, s), '#fff', 'rgba(0,0,0,0.45)');
          const who = goalInfo.own ? 'Own goal!' : goalInfo.id ? `${api.player(goalInfo.id).name} scores!` : st.full ? `${teams.names[goalInfo.team]} team scores!` : '';
          if (who && t > 0.3) draw.text(g, who, w / 2, L.cy + bh * 0.32, Math.round(big * 0.035), '#fff');
        }
        if (st.golden && st.phase === 'play' && clock - goldenAt < 3) {
          const a = Math.min(1, (3 - (clock - goldenAt)) * 1.5);
          g.globalAlpha = a;
          draw.pill(g, '⚡ GOLDEN GOAL: next goal wins!', w / 2, L.cy - big * 0.14, 24, '#f59f00', '#1b1300');
          g.globalAlpha = 1;
        }
        if (st.phase === 'fulltime') {
          const t = clock - fullAt;
          const k = ease.outCubic(ease.clamp01(t / 0.5));
          const bh = big * 0.24;
          const col = st.winner === null ? '#868e96' : teams.colors[st.winner];
          g.fillStyle = C.alpha(col, 0.92);
          g.fillRect(-w * (1 - k), L.cy - bh / 2, w, bh);
          draw.bigText(g, 'FULL TIME', w / 2 - w * (1 - k), L.cy - bh * 0.18, big * 0.07, '#fff', 'rgba(0,0,0,0.4)');
          const line = st.winner === null ? `Draw ${st.score[0]}–${st.score[1]}` : `${teams.names[st.winner]} win ${Math.max(...st.score)}–${Math.min(...st.score)}!`;
          draw.text(g, line, w / 2 - w * (1 - k), L.cy + bh * 0.24, Math.round(big * 0.045), '#fff');
        }
      }

      function drawHud(g, w, hudH) {
        g.fillStyle = 'rgba(8,10,25,0.85)';
        g.fillRect(0, 0, w, hudH);
        const cy = hudH * 0.42;
        const size = Math.min(34, hudH * 0.4);
        // clock
        const secs = Math.ceil(st.clock);
        const clockTxt = st.golden ? 'GOLDEN GOAL' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
        g.font = `900 ${size * 0.62}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        const cw = Math.max(90, g.measureText(clockTxt).width + 30);
        draw.roundRect(g, w / 2 - cw / 2, cy - size * 0.55, cw, size * 1.1, 10);
        g.fillStyle = st.golden ? C.alpha('#f59f00', 0.6 + 0.4 * Math.sin(clock * 6)) : '#212544';
        g.fill();
        draw.text(g, clockTxt, w / 2, cy, size * 0.62, st.golden ? '#1b1300' : st.clock < 15 ? '#ff8787' : '#fff', 'center', 900);
        // team blocks
        [0, 1].forEach((t) => {
          const s = t === 0 ? -1 : 1;
          const col = teams.colors[t];
          const x = w / 2 + s * (cw / 2 + 12);
          const label = `${teams.names[t].toUpperCase()}`;
          g.font = `900 ${size * 0.6}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
          const lw = g.measureText(label).width + 30;
          const bw = lw + size * 1.6;
          const bx = s < 0 ? x - bw : x;
          draw.roundRect(g, bx, cy - size * 0.55, bw, size * 1.1, 10);
          g.fillStyle = col;
          g.fill();
          const scoreX = s < 0 ? bx + bw - size * 0.75 : bx + size * 0.75;
          const nameX = s < 0 ? bx + lw / 2 + 4 : bx + bw - lw / 2 - 4;
          draw.text(g, label, nameX, cy, size * 0.6, '#fff', 'center', 900);
          g.fillStyle = 'rgba(0,0,0,0.3)';
          g.fillRect(s < 0 ? bx + bw - size * 1.5 : bx, cy - size * 0.55, size * 1.5, size * 1.1);
          draw.text(g, String(st.score[t]), scoreX, cy, size * 0.85, '#fff', 'center', 900);
          if (st.poss === t) { // possession dot
            g.beginPath(); g.arc(s < 0 ? bx - 10 : bx + bw + 10, cy, 5, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
          }
          const names = st.players.filter((p) => p.team === t && (st.full ? p.c : true)).map((p) => api.player(st.full ? p.c : p.id).name).join(' · ');
          draw.text(g, names, s < 0 ? bx + bw / 2 : bx + bw / 2, hudH * 0.86, 12, C.light(col, 0.4));
        });
      }

      return {
        update(s) {
          const prev = st;
          st = s;
          stAt = clock;
          if (s.phase === 'fulltime' && (!prev || prev.phase !== 'fulltime')) fullAt = clock;
          const at = (x, y) => [L.sx ? L.sx(x) : 0, L.sy ? L.sy(y) : 0];
          for (const e of s.ev || []) {
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'whistle') { sfx.beep(2100, 0.09, 'square', 0.07); sfx.beep(2100, 0.2, 'square', 0.07, 0.12); whistleAt = clock; }
            else if (e.e === 'kick' || e.e === 'pass') {
              kickAt.set(e.id, clock);
              sfx.beep(95, 0.08, 'triangle', 0.22);
              if (e.p > 0.7) { sfx.beep(60, 0.12, 'triangle', 0.2); fx.shake(0.1, 4); const [x, y] = at(s.ball.x, s.ball.y); fx.ring(x, y - 8, 6, 40, '#fff', 0.25); }
            } else if (e.e === 'tackle') {
              sfx.dash();
              const p = s.players.find((q) => q.id === e.id);
              if (p && !PP.settings.low) { const [x, y] = at(p.x, p.y); for (let i = 0; i < 6; i++) fx.spawn({ x, y, vx: (Math.random() - 0.5) * 80, vy: -20 - Math.random() * 30, r: 3, grow: 14, drag: 3, life: 0.45, c: 'rgba(190,230,170,0.6)', shape: 'circle' }); }
            } else if (e.e === 'tackled') {
              sfx.hit();
              flashes.set(e.id, clock);
              const p = s.players.find((q) => q.id === e.id);
              if (p) { const [x, y] = at(p.x, p.y); pops.push({ str: 'TACKLE!', x, y: y - L.u * 3.4, c: '#ffd43b', size: Math.max(16, L.u * 0.7), t0: clock }); }
            } else if (e.e === 'won' || e.e === 'steal') sfx.lock();
            else if (e.e === 'switch') { switchAt.set(e.id, clock); sfx.beep(880, 0.05, 'sine', 0.05); }
            else if (e.e === 'dive') sfx.dash();
            else if (e.e === 'save') {
              sfx.reveal();
              cheer = Math.max(cheer, 0.6);
              const k = s.keepers[e.team];
              const [x, y] = at(k.x, k.y);
              pops.push({ str: 'SAVE!', x, y: y - L.u * 3.4, c: '#ffffff', size: Math.max(20, L.u * 0.9), t0: clock });
              fx.ring(x, y - L.u, L.u * 0.4, L.u * 2.4, '#ffffff', 0.3);
            } else if (e.e === 'post') {
              sfx.beep(1250, 0.2, 'square', 0.08);
              fx.shake(0.12, 5);
              const [x, y] = at(s.ball.x, s.ball.y);
              pops.push({ str: 'POST!', x, y: y - 40, c: '#ffe066', size: Math.max(18, L.u * 0.8), t0: clock });
            } else if (e.e === 'goal') {
              goalAt = clock;
              goalInfo = e;
              cheer = 1;
              bulge[e.team === 0 ? 1 : 0] = 1;
              sfx.win();
              fx.shake(0.35, 10);
              const gx = L.sx ? L.sx((e.team === 0 ? 1 : -1) * s.field.HW) : 0;
              const colors = [teams.colors[e.team], '#ffffff', '#ffe066'];
              fx.confetti(gx, L.cy || 0, colors, 50);
              fx.confetti(L.cx || 0, (L.cy || 0) - 60, colors, 40);
            } else if (e.e === 'golden') { goldenAt = clock; sfx.reveal(); }
            else if (e.e === 'fulltime') {
              sfx.beep(2000, 0.12, 'square', 0.07); sfx.beep(2000, 0.12, 'square', 0.07, 0.18); sfx.beep(2000, 0.5, 'square', 0.07, 0.36);
              if (e.team !== null) { cheer = 1; fx.confetti(L.cx || 0, (L.cy || 0) - 40, [teams.colors[e.team], '#fff', '#ffe066'], 60); }
            }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
