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

      // ---------- static stadium + pitch: one big cached picture in world space ----------
      // The pitch is bigger than the screen, so the camera shows part of it and follows the ball.
      // The picture is painted once per size (no per-frame stadium drawing) and blitted with drawImage.
      const VIEW_W = 820; // world units across a 16:9 screen (about half the pitch, like a TV broadcast)
      const cam = { x: 0, y: 0, ok: false };
      const world = { c: document.createElement('canvas'), key: '', s: 1 };
      function paintWorld(F, sc, low) {
        const B = L.B;
        const key = `${F.HW}|${F.HH}|${Math.round(sc * 1000)}|${low}`;
        if (key === world.key) return;
        world.key = key;
        const s = low ? 0.6 : 1;
        world.s = s;
        const W = (B.x1 - B.x0) * sc, H = (B.y1 - B.y0) * sc * TILT;
        world.c.width = Math.ceil(W * s);
        world.c.height = Math.ceil(H * s);
        const g = world.c.getContext('2d');
        g.setTransform(s, 0, 0, s, 0, 0);
        const X = (x) => (x - B.x0) * sc, Y = (y) => (y - B.y0) * sc * TILT;
        const m = L.margin;
        const gr = g.createLinearGradient(0, 0, 0, H);
        gr.addColorStop(0, '#0b1026');
        gr.addColorStop(1, '#151a33');
        g.fillStyle = gr;
        g.fillRect(0, 0, W, H);
        // stands with crowd all around the pitch (far side, both ends, near side seen from behind)
        const rnd = PP.rng(4);
        const s0 = Math.max(5, L.u * 0.32);
        const gx0 = X(-F.HW - F.GD) - m, gx1 = X(F.HW + F.GD) + m;
        const gy0 = Y(-F.HH) - m, gy1 = Y(F.HH) + m;
        for (let y = s0, row = 0; y < H; y += s0 * 2.5, row++) {
          g.fillStyle = row % 2 ? '#1f2440' : '#1a1f38';
          g.fillRect(0, y + s0 * 0.6, W, s0 * 0.45);
          for (let x = s0, col = 0; x < W; x += s0 * 2.4, col++) {
            const far = y < gy0 - 26 - s0;
            const near = y > gy1 + s0 * 2.2;
            const ends = x < gx0 - 16 || x > gx1 + 16;
            if (!far && !near && !ends) continue;
            if (col % 11 === 5 || rnd() < 0.1) continue;
            PP.crowdPerson(g, x + (rnd() - 0.5) * s0 * 0.4, y, s0, rnd, near);
          }
        }
        g.fillStyle = 'rgba(8,10,25,0.45)';
        g.fillRect(0, 0, W, H);
        // grass surround
        g.fillStyle = '#2f7a35';
        g.fillRect(gx0, gy0, gx1 - gx0, gy1 - gy0);
        // ad boards along the far touchline
        const ads = [['PARTYPAD', '#7048e8'], ['GOAL!', '#e8590c'], ['⚽ KICK OFF', '#1971c2'], ['LAN PARTY', '#2f9e44'], ['PLAY AGAIN', '#c2255c']];
        const nAds = 10, bw = (gx1 - gx0) / nAds;
        g.font = '900 13px ui-rounded, "Segoe UI", system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        for (let i = 0; i < nAds; i++) {
          const [txt, col] = ads[i % ads.length];
          g.fillStyle = col;
          g.fillRect(gx0 + i * bw + 1, gy0 - 24, bw - 2, 22);
          g.fillStyle = 'rgba(255,255,255,0.9)';
          g.fillText(txt, gx0 + i * bw + bw / 2, gy0 - 13);
        }
        // mowed stripes: big circles around the centre spot, like the reference broadcast
        const x0 = X(-F.HW), x1 = X(F.HW), y0 = Y(-F.HH), y1 = Y(F.HH);
        g.save();
        g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
        g.fillStyle = '#3d9a42';
        g.fillRect(x0, y0, x1 - x0, y1 - y0);
        const ring = 82, rMax = Math.hypot(F.HW, F.HH) + ring;
        for (let r = Math.ceil(rMax / ring) * ring, i = 0; r > 0; r -= ring, i++) {
          g.fillStyle = i % 2 ? '#3d9a42' : '#47aa4b';
          g.beginPath(); g.ellipse(X(0), Y(0), r * sc, r * sc * TILT, 0, 0, Math.PI * 2); g.fill();
        }
        g.restore();
        if (!low) {
          const vg = g.createRadialGradient(X(0), Y(0), 50, X(0), Y(0), (x1 - x0) * 0.6);
          vg.addColorStop(0, 'rgba(255,255,230,0.07)');
          vg.addColorStop(1, 'rgba(0,0,0,0.16)');
          g.fillStyle = vg;
          g.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
        // lines
        g.strokeStyle = 'rgba(255,255,255,0.88)';
        g.lineWidth = Math.max(2, 2.5 * sc * 0.8);
        const rect = (ax, ay, bx, by) => { g.strokeRect(X(ax), Y(ay), X(bx) - X(ax), Y(by) - Y(ay)); };
        const ellipseW = (x, y, r, a0 = 0, a1 = Math.PI * 2) => { g.beginPath(); g.ellipse(X(x), Y(y), r * sc, r * sc * TILT, 0, a0, a1); g.stroke(); };
        rect(-F.HW, -F.HH, F.HW, F.HH);
        g.beginPath(); g.moveTo(X(0), Y(-F.HH)); g.lineTo(X(0), Y(F.HH)); g.stroke();
        ellipseW(0, 0, 115);
        const BOX = 215, BOXW = 250, SIX = 75, SIXW = 140, SPOT = 150;
        for (const sd of [-1, 1]) {
          rect(sd < 0 ? -F.HW : F.HW - BOX, -BOXW, sd < 0 ? -F.HW + BOX : F.HW, BOXW);
          rect(sd < 0 ? -F.HW : F.HW - SIX, -SIXW, sd < 0 ? -F.HW + SIX : F.HW, SIXW);
          ellipseW(sd * (F.HW - SPOT), 0, 88, sd < 0 ? -0.82 : Math.PI - 0.82, sd < 0 ? 0.82 : Math.PI + 0.82);
          g.fillStyle = '#fff';
          g.beginPath(); g.ellipse(X(sd * (F.HW - SPOT)), Y(0), 3, 2, 0, 0, Math.PI * 2); g.fill();
          for (const cy of [-1, 1]) ellipseW(sd * F.HW, cy * F.HH, 14, 0, Math.PI * 2);
        }
        g.fillStyle = '#fff';
        g.beginPath(); g.ellipse(X(0), Y(0), 3.5, 2.4, 0, 0, Math.PI * 2); g.fill();
        // goal-line shadow strip inside the goals
        g.fillStyle = 'rgba(0,0,0,0.18)';
        for (const sd of [-1, 1]) {
          const a = X(sd * F.HW), b = X(sd * (F.HW + F.GD));
          g.fillRect(Math.min(a, b), Y(-F.GH), Math.abs(b - a), Y(F.GH) - Y(-F.GH));
        }
      }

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

        // layout: fixed zoom, camera follows the ball
        const hudH = 0; // no bar: the compact scoreboard floats over the pitch, top-left
        const sc = Math.min(w / VIEW_W, h / (VIEW_W * 0.57)); // close broadcast camera; it follows the ball both ways
        Object.assign(L, { F, sc, hudH, hMax: h, margin: 34 * sc, u: F.R * sc * 1.25, cx: w / 2, cy: h * 0.53 });
        L.B = { x0: -F.HW - F.GD - 320, x1: F.HW + F.GD + 320, y0: -F.HH - 300, y1: F.HH + 230 };
        {
          const b = st.ball;
          let tx = b.x + (b.vx || 0) * 0.35, ty = b.y + (b.vy || 0) * 0.2;
          if (st.phase === 'intro' || st.phase === 'kickoff') { tx = 0; ty = 0; }
          const B = L.B;
          const lim = (v, a, c) => (a > c ? (a + c) / 2 : Math.min(c, Math.max(a, v)));
          tx = lim(tx, B.x0 + L.cx / sc, B.x1 - (w - L.cx) / sc);
          // vertically: show the whole pitch when it fits, otherwise follow the ball but never leave the pitch
          const up = (L.cy - hudH) / (sc * TILT), down = (h - L.cy) / (sc * TILT);
          ty = lim(ty, -F.HH - 70 + up, F.HH + 40 - down);
          ty = lim(ty, B.y0 + up, B.y1 - down);
          if (!cam.ok) { cam.x = tx; cam.y = ty; cam.ok = true; }
          const k = 1 - Math.exp(-dt * (st.phase === 'play' ? 3.2 : 2));
          cam.x += (tx - cam.x) * k;
          cam.y += (ty - cam.y) * k;
        }
        L.sx = (x) => L.cx + (x - cam.x) * L.sc;
        L.sy = (y) => L.cy + (y - cam.y) * L.sc * TILT;

        g.save();
        fx.apply(g, dt);
        paintWorld(F, sc, low);
        g.fillStyle = '#0b1026';
        g.fillRect(0, 0, w, h);
        const ws = world.s;
        g.drawImage(world.c, ((cam.x - L.B.x0) * sc - L.cx) * ws, ((cam.y - L.B.y0) * sc * TILT - L.cy) * ws, w * ws, h * ws, 0, 0, w, h);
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
            g.beginPath(); g.ellipse(x, y, L.u * 1.05, L.u * 0.4, 0, 0, Math.PI * 2);
            if (human) {
              g.strokeStyle = '#0b7285'; g.lineWidth = Math.max(4, L.u * 0.22); g.stroke();
              g.strokeStyle = '#3bc9db'; g.lineWidth = Math.max(2.5, L.u * 0.14); g.stroke();
            } else {
              g.strokeStyle = C.alpha(teams.colors[e.p.team], 0.55); g.lineWidth = Math.max(1.5, L.u * 0.06); g.stroke();
            }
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
          if (x < -L.u * 3 || x > w + L.u * 3 || y < -L.u * 4 || y > h + L.u * 4) continue; // off camera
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
            if (meta) tags.push([meta.name, x, y - L.u * 3.1, meta.color || teams.colors[p.team], true]);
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

        const tagSize = Math.max(11, L.u * 0.36);
        for (const [name, x, y, col, arrow] of tags) {
          const bob = PP.reducedMotion() ? 0 : Math.sin(clock * 5) * L.u * 0.08;
          if (arrow) { // cyan pointer so you can find your player among the computer ones
            const a = L.u * 0.32, ay = y + tagSize * 0.9 + bob;
            g.beginPath(); g.moveTo(x - a, ay); g.lineTo(x + a, ay); g.lineTo(x, ay + a * 1.1); g.closePath();
            g.fillStyle = '#3bc9db'; g.fill();
            g.lineWidth = Math.max(1.5, L.u * 0.06); g.strokeStyle = '#fff'; g.stroke();
          }
          draw.pill(g, name, x, y - tagSize * 0.1 + bob, tagSize, C.dark(col, 0.25), '#fff');
        }

        fx.draw(g, dt);
        drawFrontCrowd(g, w, h, low);
        drawArrows(g, w, h);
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
        drawHud(g, w);
        drawMinimap(g, w, hudH);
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
        // the first row of the near stand, cheering (only when the camera shows it)
        const s = Math.max(6, L.u * 0.42);
        const base = L.sy(L.F.HH) + L.margin + s * 2.6;
        if (base - s * 3 > h) return;
        const rnd = PP.rng(91);
        const off = ((L.sx(0) % (s * 2.3)) + s * 2.3) % (s * 2.3);
        for (let x = off - s * 2.3; x < w + s; x += s * 2.3) {
          const ph = rnd() * 6.28;
          const jump = low ? 0 : Math.max(0, Math.sin(clock * 14 + ph)) * cheer * s;
          PP.crowdPerson(g, x, base - jump, s, rnd, true);
        }
      }

      /** Players controlled by a phone who are off camera: an arrow + name at the screen edge. */
      function drawArrows(g, w, h) {
        const pad = 26, top = L.hudH + pad;
        for (const p of st.players) {
          const ctrl = st.full ? p.c : p.id;
          if (!ctrl) continue;
          const x = L.sx(p.x), y = L.sy(p.y) - L.u;
          if (x > 0 && x < w && y > L.hudH && y < h) continue;
          const ex = Math.min(w - pad, Math.max(pad, x)), ey = Math.min(h - pad, Math.max(top, y));
          const a = Math.atan2(y - ey, x - ex);
          const col = teams.colors[p.team];
          g.save();
          g.translate(ex, ey);
          g.rotate(a);
          g.beginPath(); g.moveTo(14, 0); g.lineTo(-6, -10); g.lineTo(-6, 10); g.closePath();
          g.fillStyle = col; g.fill();
          g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
          g.restore();
          const nx = ex - Math.cos(a) * 30, ny = ey - Math.sin(a) * 22;
          draw.pill(g, api.player(ctrl).name, nx, ny, 12, C.dark(col, 0.25), '#fff');
        }
      }

      /** Small map of the whole pitch with everyone on it and the camera's view. */
      function drawMinimap(g, w, hudH) {
        const F = L.F;
        const mw = Math.min(230, w * 0.15), mh = mw * (F.HH / F.HW);
        const x0 = w - mw - 14, y0 = hudH + 12;
        const mx = (x) => x0 + ((x + F.HW) / (2 * F.HW)) * mw, my = (y) => y0 + ((y + F.HH) / (2 * F.HH)) * mh;
        g.fillStyle = 'rgba(20,60,30,0.72)';
        g.fillRect(x0 - 3, y0 - 3, mw + 6, mh + 6);
        g.strokeStyle = 'rgba(255,255,255,0.7)';
        g.lineWidth = 1;
        g.strokeRect(x0, y0, mw, mh);
        g.beginPath(); g.moveTo(mx(0), y0); g.lineTo(mx(0), y0 + mh); g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.85)';
        g.fillRect(x0 - 4, my(-F.GH), 3, my(F.GH) - my(-F.GH));
        g.fillRect(x0 + mw + 1, my(-F.GH), 3, my(F.GH) - my(-F.GH));
        // camera view
        const vx0 = cam.x - L.cx / L.sc, vx1 = cam.x + (w - L.cx) / L.sc;
        const vy0 = cam.y - (L.cy - hudH) / (L.sc * TILT), vy1 = cam.y + (L.hMax - L.cy) / (L.sc * TILT);
        g.strokeStyle = 'rgba(255,255,255,0.35)';
        g.strokeRect(mx(Math.max(-F.HW, vx0)), my(Math.max(-F.HH, vy0)), mx(Math.min(F.HW, vx1)) - mx(Math.max(-F.HW, vx0)), my(Math.min(F.HH, vy1)) - my(Math.max(-F.HH, vy0)));
        for (const k of st.keepers) {
          g.beginPath(); g.arc(mx(k.x), my(k.y), 3, 0, Math.PI * 2); g.fillStyle = KEEPER_KIT[k.team].shirt; g.fill();
        }
        for (const p of st.players) {
          const human = st.full ? !!p.c : true;
          g.beginPath(); g.arc(mx(p.x), my(p.y), human ? 4.5 : 3.2, 0, Math.PI * 2);
          g.fillStyle = teams.colors[p.team]; g.fill();
          if (human) { g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke(); }
        }
        g.beginPath(); g.arc(mx(st.ball.x), my(st.ball.y), 3, 0, Math.PI * 2);
        g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#111'; g.stroke();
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

      /** Compact TV scoreboard, top-left: [RED 1] [0 BLUE] with the clock under it. */
      function drawHud(g, w) {
        const sz = Math.max(16, Math.min(30, w * 0.017));
        const x0 = 16, y0 = 14, hh = sz * 1.5;
        g.font = `900 ${sz * 0.62}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        const lw = Math.max(...[0, 1].map((t) => g.measureText(teams.names[t].toUpperCase()).width)) + sz * 0.9;
        const sw = sz * 1.45;
        let x = x0;
        [0, 1].forEach((t) => {
          const col = teams.colors[t];
          const name = teams.names[t].toUpperCase();
          const nameFirst = t === 0;
          const nx = nameFirst ? x : x + sw, scx = nameFirst ? x + lw : x;
          draw.roundRect(g, nx, y0, lw, hh, 6); g.fillStyle = col; g.fill();
          draw.text(g, name, nx + lw / 2, y0 + hh / 2, sz * 0.62, '#fff', 'center', 900);
          g.fillStyle = '#f8f9fa'; g.fillRect(scx, y0, sw, hh);
          draw.text(g, String(st.score[t]), scx + sw / 2, y0 + hh / 2, sz * 0.95, '#1b1f3b', 'center', 900);
          if (st.poss === t) { g.fillStyle = col; g.fillRect(scx, y0 + hh - 4, sw, 4); }
          x += lw + sw + (t === 0 ? 3 : 0);
        });
        // clock under the score
        const secs = Math.ceil(st.clock);
        const clockTxt = st.golden ? 'GOLDEN GOAL' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
        g.font = `900 ${sz * 0.6}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        const cw = g.measureText(clockTxt).width + sz * 1.1;
        const cx = x0 + lw + sw + 1.5 - cw / 2;
        draw.roundRect(g, cx, y0 + hh + 5, cw, hh * 0.85, 7);
        g.fillStyle = st.golden ? C.alpha('#f59f00', 0.7 + 0.3 * Math.sin(clock * 6)) : 'rgba(15,18,40,0.85)';
        g.fill();
        draw.text(g, clockTxt, cx + cw / 2, y0 + hh + 5 + hh * 0.425, sz * 0.6, st.golden ? '#1b1300' : st.clock < 15 ? '#ff8787' : '#a5f3fc', 'center', 900);
        if (st.size) draw.text(g, `${st.size}-a-side`, x0 + 2, y0 + hh * 2.15 + 10, sz * 0.45, 'rgba(255,255,255,0.75)', 'left', 800);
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
