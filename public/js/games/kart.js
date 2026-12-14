/* Kart Rush - host renderer.
 * 'chase' view (default): split screen with a camera behind every player's kart, drawn by PP.kartChase (kart3d.js).
 * 'top' view: whole track on one screen, straight top-down. The scenery + track are one cached layer per track/size;
 * per frame: karts (code-drawn, with drivers), skid marks, item boxes, oil, rockets, effects and the HUD.
 */
(function () {
  'use strict';
  const { draw, sfx, ease } = PP;
  const C = PP.color;
  const THEMES = {
    ring: { ground: '#4f9a45', ground2: '#5aa84f', verge: '#3e7f37', label: 'city' },
    pass: { ground: '#8a9a7b', ground2: '#97a888', verge: '#6f7d63', label: 'mountain' },
    eight: { ground: '#e3c98f', ground2: '#ead5a3', verge: '#c9ad73', label: 'beach' },
  };
  const ord = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');

  PartyGames.kart = {
    create(stage, api) {
      let st = null, stAt = 0, clock = 0;
      let track = null, trackKey = '';
      let goAt = -10, finalAt = -10, overAt = -10;
      const view = new Map();
      const skids = []; // [x1, y1, x2, y2, age]
      const pops = [];
      const fx = PP.fx();
      const chase = PP.kartChase(api);
      let lastW = 800;
      const L = { sc: 1, ox: 0, oy: 0 };
      const X = (x) => L.ox + x * L.sc;
      const Y = (y) => L.oy + y * L.sc;

      // ---------- scenery + track (cached) ----------
      function trackPath(g) {
        g.beginPath();
        track.pts.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
        g.closePath();
      }
      const scene = PP.layer((g, w, h, low) => {
        const th = THEMES[st.trackId] || THEMES.ring;
        g.fillStyle = '#141833';
        g.fillRect(0, 0, w, h);
        const x0 = X(0), y0 = Y(0), ww = st.W * L.sc, hh = st.H * L.sc;
        g.fillStyle = th.ground;
        g.fillRect(x0, y0, ww, hh);
        const rnd = PP.rng(7);
        // ground texture
        for (let i = 0; i < 260; i++) {
          g.fillStyle = C.alpha(th.ground2, 0.7);
          const r = (4 + rnd() * 16) * L.sc;
          g.beginPath(); g.ellipse(x0 + rnd() * ww, y0 + rnd() * hh, r * 1.6, r, 0, 0, Math.PI * 2); g.fill();
        }
        if (!track) return;
        // keep decorations off the road
        const pts = track.pts;
        const clear = (x, y, m) => pts.every(([px, py]) => (px - x) ** 2 + (py - y) ** 2 > (track.width / 2 + m) ** 2);
        const deco = [];
        for (let i = 0; i < 400 && deco.length < 70; i++) {
          const x = 30 + rnd() * (st.W - 60), y = 30 + rnd() * (st.H - 60);
          if (clear(x, y, 46)) deco.push([x, y, rnd()]);
        }
        deco.sort((a, b) => a[1] - b[1]);
        if (th.label === 'mountain') {
          // big mountains along the top edge
          for (let i = 0; i < 7; i++) {
            const mx = x0 + (i / 6) * ww, mh = (60 + rnd() * 50) * L.sc, mw = (170 + rnd() * 80) * L.sc;
            g.fillStyle = '#6c757d';
            g.beginPath(); g.moveTo(mx - mw / 2, y0 + 4); g.lineTo(mx, y0 - mh + 50 * L.sc); g.lineTo(mx + mw / 2, y0 + 4); g.fill();
          }
        }
        for (const [x, y, r] of deco) {
          const sx = X(x), sy = Y(y), s = L.sc;
          if (th.label === 'city') {
            if (r < 0.25) { // building
              const bw = (40 + r * 120) * s, bh = (30 + r * 80) * s;
              g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(sx - bw / 2 + 5 * s, sy - bh / 2 + 6 * s, bw, bh);
              g.fillStyle = ['#ced4da', '#e9c46a', '#f4a261', '#a5d8ff'][Math.floor(r * 16) % 4]; g.fillRect(sx - bw / 2, sy - bh / 2, bw, bh);
              g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(sx - bw / 2, sy - bh / 2, bw, 5 * s);
              g.fillStyle = '#495057'; g.fillRect(sx - 4 * s, sy - 4 * s, 8 * s, 8 * s);
            } else tree(g, sx, sy, (12 + r * 10) * s, '#2b8a3e', '#37b24d');
          } else if (th.label === 'mountain') {
            if (r < 0.35) { // rock
              g.fillStyle = '#868e96'; g.beginPath(); g.ellipse(sx, sy, 16 * s, 11 * s, r, 0, Math.PI * 2); g.fill();
              g.fillStyle = '#adb5bd'; g.beginPath(); g.ellipse(sx - 3 * s, sy - 3 * s, 9 * s, 6 * s, r, 0, Math.PI * 2); g.fill();
            } else pine(g, sx, sy, (13 + r * 9) * s);
          } else {
            if (r < 0.5) palm(g, sx, sy, (14 + r * 10) * s, r);
            else { g.fillStyle = '#d4b483'; g.beginPath(); g.ellipse(sx, sy, 10 * s, 6 * s, 0, 0, Math.PI * 2); g.fill(); }
          }
        }
        if (th.label === 'beach') { // sea in the bottom-right corner
          g.fillStyle = '#4dabf7';
          g.beginPath(); g.ellipse(X(st.W), Y(st.H), 300 * L.sc, 150 * L.sc, 0, 0, Math.PI * 2); g.fill();
          g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 3 * L.sc;
          g.beginPath(); g.ellipse(X(st.W), Y(st.H), 310 * L.sc, 158 * L.sc, 0, Math.PI, Math.PI * 1.5); g.stroke();
        }
        if (th.label === 'mountain' && !low) { // prayer flags strung across the corners
          const cols = ['#1c7ed6', '#f8f9fa', '#e03131', '#2f9e44', '#fcc419'];
          for (const [ax, ay, bx, by] of [[40, 60, 300, 30], [1300, 40, 1580, 80]]) {
            g.strokeStyle = '#495057'; g.lineWidth = 1;
            g.beginPath(); g.moveTo(X(ax), Y(ay)); g.quadraticCurveTo(X((ax + bx) / 2), Y((ay + by) / 2 + 30), X(bx), Y(by)); g.stroke();
            for (let k = 1; k < 12; k++) {
              const t = k / 12, qx = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * (ax + bx) / 2 + t * t * bx, qy = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * ((ay + by) / 2 + 30) + t * t * by;
              g.fillStyle = cols[k % 5]; g.fillRect(X(qx) - 4 * L.sc, Y(qy), 8 * L.sc, 10 * L.sc);
            }
          }
        }
        // road: verge, curbs, asphalt, centre dashes
        const tw = track.width * L.sc;
        g.lineJoin = 'round'; g.lineCap = 'round';
        trackPath(g); g.strokeStyle = th.verge; g.lineWidth = tw + 26 * L.sc; g.stroke();
        trackPath(g); g.strokeStyle = '#f8f9fa'; g.lineWidth = tw + 12 * L.sc; g.stroke();
        trackPath(g); g.setLineDash([14 * L.sc, 14 * L.sc]); g.strokeStyle = '#e03131'; g.stroke(); g.setLineDash([]);
        trackPath(g); g.strokeStyle = '#495057'; g.lineWidth = tw; g.stroke();
        if (!low) { trackPath(g); g.strokeStyle = 'rgba(255,255,255,0.04)'; g.lineWidth = tw * 0.6; g.stroke(); }
        trackPath(g); g.setLineDash([18 * L.sc, 22 * L.sc]); g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2.5 * L.sc; g.stroke(); g.setLineDash([]);
        // chevrons on the road: which way to drive (drawn once into this cached layer)
        g.fillStyle = 'rgba(255,255,255,0.5)';
        for (let i = 6; i < pts.length - 4; i += 9) {
          const [ax, ay] = pts[i - 1], [bx, by] = pts[i + 1];
          const an = Math.atan2(by - ay, bx - ax);
          if (pts.some(([px, py], j) => Math.min(Math.abs(j - i), pts.length - Math.abs(j - i)) > 8 && (px - pts[i][0]) ** 2 + (py - pts[i][1]) ** 2 < (track.width / 2 + 30) ** 2)) continue; // crossing
          g.save(); g.translate(X(pts[i][0]), Y(pts[i][1])); g.rotate(an); g.scale(L.sc, L.sc);
          g.beginPath(); g.moveTo(16, 0); g.lineTo(-4, -18); g.lineTo(-14, -18); g.lineTo(6, 0); g.lineTo(-14, 18); g.lineTo(-4, 18); g.closePath(); g.fill();
          g.restore();
        }
        // chequered start/finish line across the track at the first point
        const [sx0, sy0] = pts[0], [sx1, sy1] = pts[1];
        const a = Math.atan2(sy1 - sy0, sx1 - sx0);
        g.save(); g.translate(X(sx0), Y(sy0)); g.rotate(a);
        const cell = tw / 8;
        for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
          g.fillStyle = (i + j) % 2 ? '#111' : '#fff';
          g.fillRect(j * cell - cell, -tw / 2 + i * cell, cell, cell);
        }
        g.restore();
      });
      function tree(g, x, y, r, dark, light) {
        g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(x + r * 0.3, y + r * 0.35, r, r * 0.8, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = dark; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        g.fillStyle = light; g.beginPath(); g.arc(x - r * 0.25, y - r * 0.25, r * 0.6, 0, Math.PI * 2); g.fill();
      }
      function pine(g, x, y, r) {
        g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath(); g.ellipse(x + r * 0.3, y + r * 0.4, r * 0.9, r * 0.6, 0, 0, Math.PI * 2); g.fill();
        for (const [k, c] of [[1, '#1b4332'], [0.7, '#2d6a4f'], [0.4, '#40916c']]) {
          g.fillStyle = c; g.beginPath();
          for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, rr = r * k * (i % 2 ? 0.6 : 1); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
          g.fill();
        }
        g.fillStyle = '#f8f9fa'; g.beginPath(); g.arc(x, y, r * 0.15, 0, Math.PI * 2); g.fill();
      }
      function palm(g, x, y, r, seed) {
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.beginPath(); g.ellipse(x + r * 0.4, y + r * 0.4, r, r * 0.7, 0, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#2b8a3e'; g.lineCap = 'round';
        for (let i = 0; i < 6; i++) {
          const a = seed * 6 + (i / 6) * Math.PI * 2;
          g.lineWidth = r * 0.35;
          g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.4) * r * 0.7, y + Math.sin(a + 0.4) * r * 0.7, x + Math.cos(a) * r, y + Math.sin(a) * r); g.stroke();
        }
        g.fillStyle = '#8d6e3f'; g.beginPath(); g.arc(x, y, r * 0.18, 0, Math.PI * 2); g.fill();
      }

      // ---------- karts ----------
      function kart(g, c, v, meta, low) {
        const s = L.sc;
        const col = c.cpu ? c.color : meta.color;
        g.save();
        g.translate(X(v.x), Y(v.y));
        // shadow
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.beginPath(); g.ellipse(3 * s, 4 * s, 23 * s, 15 * s, v.a, 0, Math.PI * 2); g.fill();
        if (c.shield) {
          g.beginPath(); g.arc(0, 0, 30 * s, 0, Math.PI * 2);
          g.fillStyle = 'rgba(116,192,252,0.25)'; g.fill();
          g.strokeStyle = C.alpha('#a5d8ff', 0.6 + 0.3 * Math.sin(clock * 10)); g.lineWidth = 2.5 * s; g.stroke();
        }
        g.rotate(v.a);
        const ink = '#1f1a24';
        // boost flame
        if (c.boost) {
          const f = 1 + Math.sin(clock * 50) * 0.25;
          g.fillStyle = '#ff922b'; g.beginPath(); g.moveTo(-20 * s, -6 * s); g.lineTo(-(34 + 10 * f) * s, 0); g.lineTo(-20 * s, 6 * s); g.fill();
          g.fillStyle = '#ffe066'; g.beginPath(); g.moveTo(-20 * s, -3 * s); g.lineTo(-(28 + 6 * f) * s, 0); g.lineTo(-20 * s, 3 * s); g.fill();
        }
        // wheels
        g.fillStyle = '#212529';
        const steer = Math.max(-0.5, Math.min(0.5, v.turn * 0.25));
        for (const [wx, wy, front] of [[11, -12, 1], [11, 12, 1], [-12, -13, 0], [-12, 13, 0]]) {
          g.save(); g.translate(wx * s, wy * s); if (front) g.rotate(steer);
          draw.roundRect(g, -5.5 * s, -3.5 * s, 11 * s, 7 * s, 2 * s); g.fill();
          g.restore();
        }
        // body
        g.lineWidth = Math.max(1, 1.6 * s); g.strokeStyle = ink;
        draw.roundRect(g, -18 * s, -10 * s, 36 * s, 20 * s, 7 * s);
        g.fillStyle = col; g.fill(); g.stroke();
        // nose
        g.beginPath(); g.moveTo(14 * s, -8 * s); g.quadraticCurveTo(26 * s, 0, 14 * s, 8 * s); g.closePath();
        g.fillStyle = C.dark(col, 0.15); g.fill(); g.stroke();
        if (c.ch === 'rocket') { // rear wing
          g.fillStyle = C.dark(col, 0.3); g.fillRect(-23 * s, -12 * s, 5 * s, 24 * s); g.strokeRect(-23 * s, -12 * s, 5 * s, 24 * s);
        } else if (c.ch === 'drifter') { // racing stripes
          g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(-16 * s, -3 * s, 34 * s, 2 * s); g.fillRect(-16 * s, 1 * s, 34 * s, 2 * s);
        } else { // bull bar
          g.strokeStyle = '#ced4da'; g.lineWidth = 3 * s;
          g.beginPath(); g.moveTo(22 * s, -10 * s); g.lineTo(25 * s, 0); g.lineTo(22 * s, 10 * s); g.stroke();
          g.strokeStyle = ink; g.lineWidth = Math.max(1, 1.6 * s);
        }
        // driver: shoulders + helmet + visor
        g.fillStyle = C.dark(col, 0.35);
        g.beginPath(); g.ellipse(-4 * s, 0, 5 * s, 8.5 * s, 0, 0, Math.PI * 2); g.fill(); g.stroke();
        // arms to the wheel
        g.strokeStyle = C.dark(col, 0.35); g.lineWidth = 3 * s;
        g.beginPath(); g.moveTo(-3 * s, -6 * s); g.lineTo(5 * s, -4 * s); g.moveTo(-3 * s, 6 * s); g.lineTo(5 * s, 4 * s); g.stroke();
        g.fillStyle = '#343a40'; g.fillRect(5 * s, -5 * s, 2.5 * s, 10 * s); // steering wheel
        g.lineWidth = Math.max(1, 1.6 * s); g.strokeStyle = ink;
        g.beginPath(); g.arc(-3 * s, 0, 6.5 * s, 0, Math.PI * 2);
        g.fillStyle = C.light(col, 0.45); g.fill(); g.stroke();
        g.fillStyle = '#1f1a24'; g.beginPath(); g.arc(-3 * s, 0, 6.5 * s, -0.9, 0.9); g.lineTo(-3 * s, 0); g.fill(); // visor
        if (!low) { g.fillStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.arc(-5 * s, -2.5 * s, 2 * s, 0, Math.PI * 2); g.fill(); }
        // drift sparks
        if (c.drift) {
          const lvl = Math.abs(c.drift);
          const sc = lvl >= 2 ? '#da77f2' : lvl >= 1.5 ? '#ff922b' : '#74c0fc';
          for (const wy of [-13, 13]) {
            for (let k = 0; k < (low ? 1 : 3); k++) {
              g.fillStyle = sc;
              g.beginPath(); g.arc((-18 - Math.random() * 8) * s, (wy + (Math.random() - 0.5) * 6) * s, (1.5 + Math.random() * 2) * s, 0, Math.PI * 2); g.fill();
            }
          }
        }
        g.restore();
      }
      function itemIcon(g, it, x, y, r) {
        g.save(); g.translate(x, y);
        g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fillStyle = 'rgba(10,12,30,0.8)'; g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
        if (it === 'nitro') { g.fillStyle = '#ffd43b'; g.beginPath(); g.moveTo(r * 0.15, -r * 0.7); g.lineTo(-r * 0.45, r * 0.1); g.lineTo(0, r * 0.1); g.lineTo(-r * 0.15, r * 0.7); g.lineTo(r * 0.45, -r * 0.1); g.lineTo(0, -r * 0.1); g.fill(); }
        else if (it === 'oil') { g.fillStyle = '#868e96'; g.beginPath(); g.ellipse(0, r * 0.1, r * 0.6, r * 0.45, 0, 0, Math.PI * 2); g.fill(); g.fillStyle = '#212529'; g.beginPath(); g.ellipse(0, r * 0.1, r * 0.4, r * 0.28, 0, 0, Math.PI * 2); g.fill(); }
        else if (it === 'rocket') { g.fillStyle = '#ff6b6b'; g.beginPath(); g.moveTo(r * 0.7, 0); g.lineTo(-r * 0.4, -r * 0.3); g.lineTo(-r * 0.4, r * 0.3); g.fill(); g.fillStyle = '#ffa94d'; g.fillRect(-r * 0.7, -r * 0.15, r * 0.3, r * 0.3); }
        else if (it === 'shield') { g.strokeStyle = '#74c0fc'; g.lineWidth = r * 0.22; g.beginPath(); g.arc(0, 0, r * 0.5, 0, Math.PI * 2); g.stroke(); }
        g.restore();
      }

      function viewOf(c, k, dt) {
        let v = view.get(c.id);
        if (!v) { v = { x: c.x, y: c.y, a: c.a, turn: 0 }; view.set(c.id, v); }
        const age = Math.min(0.06, clock - stAt);
        v.x += (c.x + c.vx * age - v.x) * k;
        v.y += (c.y + c.vy * age - v.y) * k;
        let d = c.a - v.a;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        v.a += d * k;
        v.turn += (d * 8 - v.turn) * Math.min(1, dt * 10);
        return v;
      }

      // ---------- frame ----------
      const cs = PP.canvasStage(stage, (g, w, h, dt) => {
        clock += dt;
        lastW = w;
        if (!st || !track) { draw.text(g, 'Get ready…', w / 2, h / 2, 40, '#a9a3d6'); return; }
        const low = PP.settings.low;
        if (st.view === 'chase' && chase.ready()) {
          g.save();
          fx.apply(g, dt);
          chase.frame(g, w, h, dt, st, clock, low);
          fx.draw(g, dt);
          g.restore();
          overlays(g, w, h);
          return;
        }
        const hudH = Math.max(48, h * 0.07);
        L.sc = Math.min((w - 20) / st.W, (h - hudH - 14) / st.H);
        L.ox = (w - st.W * L.sc) / 2;
        L.oy = hudH + 6 + (h - hudH - 12 - st.H * L.sc) / 2;
        g.save();
        fx.apply(g, dt);
        scene.draw(g, w, h, `${st.trackId}|${trackKey}|${Math.round(L.sc * 1000)}`);

        // item boxes
        (st.boxPos || []).forEach(([bx, by], i) => {
          if (!st.boxes[i]) return;
          const s = L.sc, bob = Math.sin(clock * 4 + i) * 2 * s;
          g.save(); g.translate(X(bx), Y(by) + bob); g.rotate(Math.sin(clock * 2 + i) * 0.2);
          draw.roundRect(g, -11 * s, -11 * s, 22 * s, 22 * s, 5 * s);
          g.fillStyle = `hsl(${(clock * 120 + i * 40) % 360},80%,60%)`; g.fill();
          g.strokeStyle = '#fff'; g.lineWidth = 2 * s; g.stroke();
          draw.text(g, '?', 0, 1 * s, 16 * s, '#fff', 'center', 900);
          g.restore();
        });
        // oil slicks
        for (const [ox, oy] of st.oils || []) {
          const s = L.sc;
          g.fillStyle = '#212529'; g.beginPath(); g.ellipse(X(ox), Y(oy), 20 * s, 14 * s, 0.3, 0, Math.PI * 2); g.fill();
          g.fillStyle = 'rgba(150,120,255,0.35)'; g.beginPath(); g.ellipse(X(ox) - 5 * s, Y(oy) - 3 * s, 8 * s, 4 * s, 0.3, 0, Math.PI * 2); g.fill();
        }
        // skid marks
        for (let i = skids.length - 1; i >= 0; i--) {
          const k = skids[i];
          k[4] += dt;
          if (k[4] > 3) { skids.splice(i, 1); continue; }
          g.strokeStyle = `rgba(20,20,20,${0.35 * (1 - k[4] / 3)})`; g.lineWidth = 3 * L.sc;
          g.beginPath(); g.moveTo(X(k[0]), Y(k[1])); g.lineTo(X(k[2]), Y(k[3])); g.stroke();
        }

        const k = 1 - Math.exp(-dt * 22);
        const order = st.cars.slice().sort((a, b) => a.y - b.y);
        const tags = [];
        for (const c of order) {
          const v = viewOf(c, k, dt);
          const meta = c.cpu ? { name: c.name, color: c.color } : api.player(c.id);
          // skid marks + dust
          if (!low && (c.drift || c.spin) && v.px !== undefined) {
            for (const side of [-13, 13]) {
              const ox = -14 * Math.cos(v.a) - side * Math.sin(v.a), oy = -14 * Math.sin(v.a) + side * Math.cos(v.a);
              skids.push([v.px + ox, v.py + oy, v.x + ox, v.y + oy, 0]);
            }
            if (skids.length > 500) skids.splice(0, skids.length - 500);
          }
          if (c.off && Math.hypot(c.vx, c.vy) > 80 && Math.random() < (low ? 0.15 : 0.5)) {
            fx.spawn({ x: X(v.x - Math.cos(v.a) * 18), y: Y(v.y - Math.sin(v.a) * 18), vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30, r: 3 * L.sc, grow: 18 * L.sc, drag: 2, life: 0.5, c: 'rgba(160,130,90,0.4)', shape: 'circle' });
          }
          v.px = v.x; v.py = v.y;
          kart(g, c, v, meta, low);
          tags.push([c, v, meta]);
        }
        // rockets
        for (const [rx, ry, ra] of st.rockets || []) {
          const s = L.sc;
          g.save(); g.translate(X(rx), Y(ry)); g.rotate(ra);
          g.fillStyle = '#ffa94d'; g.beginPath(); g.moveTo(-8 * s, -3 * s); g.lineTo(-(16 + Math.random() * 6) * s, 0); g.lineTo(-8 * s, 3 * s); g.fill();
          g.fillStyle = '#e03131'; draw.roundRect(g, -8 * s, -4 * s, 16 * s, 8 * s, 4 * s); g.fill();
          g.fillStyle = '#f8f9fa'; g.beginPath(); g.moveTo(8 * s, -4 * s); g.lineTo(13 * s, 0); g.lineTo(8 * s, 4 * s); g.fill();
          g.restore();
          if (!low && Math.random() < 0.6) fx.spawn({ x: X(rx), y: Y(ry), r: 2 * L.sc, grow: 10 * L.sc, drag: 2, life: 0.4, c: 'rgba(200,200,200,0.5)', shape: 'circle' });
        }
        // name tags with place + held item
        const tsz = Math.max(11, 15 * L.sc);
        for (const [c, v, meta] of tags) {
          const tx = X(v.x), ty = Y(v.y) - 34 * L.sc;
          const wrongWay = c.wrong && !c.cpu && Math.floor(clock * 3) % 2 === 0;
          const label = c.fin ? `🏁 ${meta.name}` : wrongWay ? `${meta.name}: WRONG WAY` : `${c.place}. ${meta.name}`;
          draw.pill(g, label, tx, ty, tsz, wrongWay ? '#e03131' : C.dark(meta.color, 0.3), '#fff');
          if (c.item) itemIcon(g, c.item, tx, ty - tsz * 1.5, tsz * 0.75);
        }
        fx.draw(g, dt);
        for (let i = pops.length - 1; i >= 0; i--) {
          const q = pops[i], t = clock - q.t0;
          if (t > 1.2) { pops.splice(i, 1); continue; }
          g.globalAlpha = 1 - ease.clamp01((t - 0.8) / 0.4);
          draw.bigText(g, q.str, q.x, q.y - t * 30, q.size * ease.outBack(ease.clamp01(t / 0.3)), q.c);
          g.globalAlpha = 1;
        }
        g.restore();
        overlays(g, w, h);
        hud(g, w, hudH);
      });

      function overlays(g, w, h) {
        const big = Math.min(w, h);
        if (st.phase === 'countdown') {
          // start lights
          const lit = st.t > 3 ? 0 : Math.min(3, 4 - Math.ceil(st.t));
          const r = big * 0.045, bx = w / 2 - r * 3.6, by = h * 0.42;
          draw.roundRect(g, bx - r * 1.4, by - r * 1.5, r * 10, r * 3, r);
          g.fillStyle = '#212529'; g.fill();
          for (let i = 0; i < 3; i++) {
            g.beginPath(); g.arc(bx + r * 1.2 + i * r * 2.6, by, r, 0, Math.PI * 2);
            g.fillStyle = i < lit ? '#ff3b3b' : '#495057'; g.fill();
          }
          draw.pill(g, `${st.trackName} · ${st.laps} laps`, w / 2, by + r * 3, 20, 'rgba(10,12,30,0.8)', '#fff');
          draw.text(g, st.auto === false ? 'Hold GAS just before GO for a rocket start!' : 'Tap DRIFT just before GO for a rocket start!', w / 2, by + r * 4.6, 15, '#ffe066');
        } else if (clock - goAt < 0.9) {
          g.globalAlpha = 1 - (clock - goAt) / 0.9;
          draw.bigText(g, 'GO!', w / 2, h * 0.42, big * 0.18, '#69db7c');
          g.globalAlpha = 1;
        }
        if (clock - finalAt < 2 && st.phase === 'race') {
          g.globalAlpha = Math.min(1, (2 - (clock - finalAt)) * 2);
          draw.pill(g, '🏁 FINAL LAP!', w / 2, h * 0.2, 26, '#f59f00', '#1b1300');
          g.globalAlpha = 1;
        }
        if (st.endT !== null && st.phase === 'race') draw.pill(g, `Race ends in ${Math.ceil(st.endT)}s`, w / 2, h - 24, 16, 'rgba(10,12,30,0.8)', '#ffe066');
        if (st.phase === 'over') {
          const t = clock - overAt, kk = ease.outCubic(ease.clamp01(t / 0.5));
          const bh = big * 0.2;
          g.fillStyle = 'rgba(10,12,30,0.85)';
          g.fillRect(-w * (1 - kk), h / 2 - bh / 2, w, bh);
          const win = st.cars.find((c) => c.place === 1);
          const name = win ? (win.cpu ? win.name : api.player(win.id).name) : '';
          draw.bigText(g, `🏆 ${name} wins!`, w / 2 - w * (1 - kk), h / 2, big * 0.07, '#ffe066');
        }
      }

      function hud(g, w, hudH) {
        g.fillStyle = 'rgba(8,10,25,0.85)';
        g.fillRect(0, 0, w, hudH);
        const leader = st.cars.reduce((a, c) => (!a || c.place < a.place ? c : a), null);
        const lap = leader ? leader.lap : 1;
        draw.text(g, `LAP ${lap}/${st.laps}`, 16, hudH / 2, Math.min(24, hudH * 0.45), '#fff', 'left', 900);
        const secs = st.clock;
        draw.text(g, `${Math.floor(secs / 60)}:${(secs % 60).toFixed(1).padStart(4, '0')}`, 16 + Math.min(24, hudH * 0.45) * 5.2, hudH / 2, Math.min(18, hudH * 0.36), '#adb5bd', 'left', 700);
        // standings
        const order = st.cars.slice().sort((a, b) => a.place - b.place);
        let x = w - 12;
        for (let i = order.length - 1; i >= 0; i--) {
          const c = order[i];
          const meta = c.cpu ? { name: c.name, color: c.color } : api.player(c.id);
          const label = `${c.place}. ${meta.name}${c.fin ? ' 🏁' : ''}`;
          g.font = `800 ${Math.min(15, hudH * 0.3)}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
          const tw = g.measureText(label).width + 20;
          draw.roundRect(g, x - tw, hudH * 0.22, tw, hudH * 0.56, hudH * 0.2);
          g.fillStyle = c.cpu ? C.dark(meta.color, 0.55) : C.dark(meta.color, 0.25); g.fill();
          draw.text(g, label, x - tw / 2, hudH / 2, Math.min(15, hudH * 0.3), '#fff', 'center', 800);
          x -= tw + 6;
        }
      }

      return {
        update(s) {
          const prev = st;
          st = s;
          stAt = clock;
          if (s.track) {
            const key = s.trackId + s.track.pts.length;
            if (key !== trackKey) { track = s.track; trackKey = key; scene.invalidate(); }
            chase.setTrack(s.track, s.trackId);
          }
          chase.stateAt(clock);
          const isChase = s.view === 'chase';
          if (s.phase === 'over' && (!prev || prev.phase !== 'over')) overAt = clock;
          const at = (x, y) => [X(x), Y(y)];
          const car = (id) => s.cars.find((c) => c.id === id);
          const nm = (c) => (c.cpu ? c.name : api.player(c.id).name);
          for (const e of s.ev || []) {
            if (isChase) chase.event(e, s);
            if (e.e === 'tick') sfx.tick();
            else if (e.e === 'go') { sfx.go(); goAt = clock; }
            else if (e.e === 'box') { sfx.eat(); if (isChase) continue; const [x, y] = at(e.x, e.y); fx.burst(x, y, '#ffe066', 10, 120); }
            else if (e.e === 'item') sfx.lock();
            else if (e.e === 'nitro' || e.e === 'turbo') { sfx.dash(); const c = car(e.id); if (c && e.big && !isChase) { const [x, y] = at(c.x, c.y); pops.push({ str: 'TURBO!', x, y: y - 40, c: '#da77f2', size: 18, t0: clock }); } }
            else if (e.e === 'rocket') sfx.beep(300, 0.25, 'sawtooth', 0.06);
            else if (e.e === 'boom') { sfx.hit(); fx.shake(0.15, 5); if (isChase) continue; const [x, y] = at(e.x, e.y); fx.burst(x, y, '#ff922b', 20, 200); fx.ring(x, y, 4, 40 * L.sc, '#ffd43b', 0.3); }
            else if (e.e === 'spin') { sfx.out(); const c = car(e.id); if (c && !isChase) { const [x, y] = at(c.x, c.y); pops.push({ str: 'SPIN!', x, y: y - 40, c: '#ff8787', size: 18, t0: clock }); } }
            else if (e.e === 'block') { sfx.reveal(); }
            else if (e.e === 'bump') sfx.bump(e.s);
            else if (e.e === 'final') { if (clock - finalAt > 5) { finalAt = clock; sfx.question(); } }
            else if (e.e === 'lap') sfx.ready();
            else if (e.e === 'finish') {
              const c = car(e.id);
              sfx.finish();
              if (c && isChase) { if (e.place === 1) { fx.confetti(lastW / 2, 120, [c.cpu ? c.color : api.player(c.id).color, '#fff', '#ffe066'], 50); sfx.win(); } }
              else if (c) {
                const [x, y] = at(c.x, c.y);
                pops.push({ str: `${nm(c)} ${ord(e.place)}!`, x, y: y - 50, c: e.place === 1 ? '#ffe066' : '#fff', size: 22, t0: clock });
                if (e.place === 1) { fx.confetti(x, y, [c.cpu ? c.color : api.player(c.id).color, '#fff', '#ffe066'], 50); sfx.win(); }
              }
            }
          }
        },
        destroy() { cs.destroy(); },
      };
    },
  };
})();
