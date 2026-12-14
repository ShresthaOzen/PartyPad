/* Kart Rush - chase camera renderer ("fake 3D" on a plain 2D canvas). Used by PartyGames.kart when the
 * server's 'view' option is 'chase'.
 *
 * Every human gets a split-screen view with a camera behind their kart. The track is flat (centreline + width), so a
 * simple pinhole camera is enough: ground stripes, road, curbs and low walls are polygons clipped at the near plane
 * and drawn in layers (no sorting needed for flat things). Scenery are billboards painted once to offscreen
 * canvases; buildings, karts, item boxes and the start arch are small shaded boxes, depth-sorted with the billboards.
 * The far skyline/mountains are one cached panorama strip that scrolls with the camera angle.
 * Low graphics: half the scenery, no ground stripes / fog / speed lines / sky gradient / outlines on buildings.
 */
(function () {
  'use strict';
  const { draw } = PP;
  const C = PP.color;
  const TAU = Math.PI * 2;
  // level camera (no pitch, so walls and trees stay upright); looking "down" comes from a high horizon instead
  const NEAR = 5, FAR = 1900, CAM_H = 58, PITCH = 0, CAM_D = 112;
  const SP = Math.sin(PITCH), CP = Math.cos(PITCH), TP = Math.tan(PITCH);
  // a ground point CAM_D in front of the camera lands this far (x F) below the optical centre
  const KART_DOWN = (CAM_H * CP - CAM_D * SP) / (CAM_D * CP + CAM_H * SP);
  const INK = '#1f1a24';
  const LX = -0.6, LY = -0.8; // sun direction (top-left of the map)
  /** Darker colour as #hex (the palette helpers below need hex input). */
  const darkHex = (col, k) => '#' + C.hexRgb(col).map((n) => Math.round(n * (1 - k)).toString(16).padStart(2, '0')).join('');
  const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; };
  const ord = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');

  const THEMES = {
    ring: { sky0: '#4dabf7', sky1: '#d0ebff', ground: '#5aa04c', stripe: '#64ad56', verge: '#47803c', road: '#5c636a', road2: '#565d64', curb: '#e03131', wallA: '#ced4da', wallB: '#f1f3f5', far: 'city', fog: '#d0ebff', deco: [['tree', 0.55], ['bld', 0.3], ['bush', 0.15]] },
    pass: { sky0: '#1c7ed6', sky1: '#e7f5ff', ground: '#8a9a7b', stripe: '#93a385', verge: '#6f7d63', road: '#5f5a55', road2: '#58534e', curb: '#1c7ed6', wallA: '#8d6e3f', wallB: '#a9875a', far: 'peaks', fog: '#e7f5ff', deco: [['pine', 0.6], ['rock', 0.25], ['flags', 0.15]] },
    eight: { sky0: '#15aabf', sky1: '#fff3bf', ground: '#e6cc92', stripe: '#ecd6a4', verge: '#cfb37a', road: '#666d75', road2: '#5f666e', curb: '#f76707', wallA: '#4dabf7', wallB: '#f8f9fa', far: 'sea', fog: '#fff3bf', deco: [['palm', 0.55], ['umbrella', 0.2], ['hut', 0.15], ['rock', 0.1]] },
  };

  // ------------------------------------------------------------------ billboard sprites (painted once)
  function canvas(w, h, paint) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    paint(c.getContext('2d'), w, h);
    return c;
  }
  const circle = (g, x, y, r, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
  let SPR = null;
  function chevronBoard(g, w, h, dir) {
    g.fillStyle = '#495057'; g.fillRect(w * 0.44, h * 0.6, w * 0.12, h * 0.4);
    g.fillStyle = INK; draw.roundRect(g, 2, 2, w - 4, h * 0.66, 10); g.fill();
    g.fillStyle = '#ffd43b'; draw.roundRect(g, 7, 7, w - 14, h * 0.66 - 10, 7); g.fill();
    g.save(); g.translate(w / 2, h * 0.335); g.scale(dir, 1);
    g.fillStyle = INK;
    g.beginPath();
    g.moveTo(-w * 0.2, -h * 0.22); g.lineTo(w * 0.04, -h * 0.22); g.lineTo(w * 0.28, 0);
    g.lineTo(w * 0.04, h * 0.22); g.lineTo(-w * 0.2, h * 0.22); g.lineTo(w * 0.04, 0);
    g.closePath(); g.fill();
    g.restore();
  }
  function sprites() {
    if (SPR) return SPR;
    SPR = {
      tree: { h: 84, c: canvas(128, 168, (g, w, h) => {
        g.fillStyle = '#7a5230'; g.fillRect(w * 0.44, h * 0.55, w * 0.12, h * 0.45);
        circle(g, w * 0.5, h * 0.4, w * 0.42, '#2b8a3e');
        circle(g, w * 0.3, h * 0.5, w * 0.22, '#2f9e44');
        circle(g, w * 0.42, h * 0.3, w * 0.26, '#40c057');
        circle(g, w * 0.36, h * 0.24, w * 0.1, '#8ce99a');
      }) },
      bush: { h: 26, c: canvas(128, 64, (g, w, h) => {
        circle(g, w * 0.3, h * 0.65, h * 0.38, '#2f9e44'); circle(g, w * 0.68, h * 0.65, h * 0.36, '#2b8a3e');
        circle(g, w * 0.5, h * 0.48, h * 0.44, '#40c057'); circle(g, w * 0.42, h * 0.35, h * 0.14, '#8ce99a');
      }) },
      pine: { h: 104, c: canvas(112, 184, (g, w, h) => {
        g.fillStyle = '#6b4a2b'; g.fillRect(w * 0.44, h * 0.8, w * 0.12, h * 0.2);
        for (const [y0, y1, k, col] of [[0.42, 0.84, 0.5, '#1b4332'], [0.22, 0.62, 0.4, '#2d6a4f'], [0.02, 0.4, 0.3, '#40916c']]) {
          g.fillStyle = col; g.beginPath(); g.moveTo(w * 0.5, h * y0); g.lineTo(w * (0.5 + k), h * y1); g.lineTo(w * (0.5 - k), h * y1); g.fill();
        }
        g.fillStyle = '#f8f9fa'; g.beginPath(); g.moveTo(w * 0.5, h * 0.02); g.lineTo(w * 0.6, h * 0.12); g.lineTo(w * 0.4, h * 0.12); g.fill();
      }) },
      rock: { h: 34, c: canvas(128, 80, (g, w, h) => {
        g.fillStyle = '#5c636a'; g.beginPath(); g.moveTo(4, h); g.lineTo(w * 0.18, h * 0.3); g.lineTo(w * 0.5, 4); g.lineTo(w * 0.85, h * 0.35); g.lineTo(w - 4, h); g.fill();
        g.fillStyle = '#868e96'; g.beginPath(); g.moveTo(w * 0.18, h * 0.3); g.lineTo(w * 0.5, 4); g.lineTo(w * 0.55, h); g.lineTo(w * 0.12, h); g.fill();
        g.fillStyle = '#adb5bd'; g.beginPath(); g.moveTo(w * 0.3, h * 0.25); g.lineTo(w * 0.5, 4); g.lineTo(w * 0.42, h * 0.45); g.fill();
      }) },
      flags: { h: 80, c: canvas(120, 160, (g, w, h) => {
        g.fillStyle = '#6b4a2b'; g.fillRect(w * 0.08, 0, 5, h);
        g.strokeStyle = '#495057'; g.lineWidth = 2; g.beginPath(); g.moveTo(w * 0.1, 4); g.quadraticCurveTo(w * 0.5, h * 0.35, w, h * 0.5); g.stroke();
        const cols = ['#1c7ed6', '#f8f9fa', '#e03131', '#2f9e44', '#fcc419'];
        for (let k = 0; k < 7; k++) {
          const t = (k + 0.7) / 7.5, x = w * (0.1 + 0.9 * t), y = 4 + (h * 0.5 - 4) * t * t * 0.7 + h * 0.35 * 2 * t * (1 - t) * 0.6;
          g.fillStyle = cols[k % 5]; g.fillRect(x - 6, y, 12, 16);
        }
      }) },
      palm: { h: 112, c: canvas(160, 210, (g, w, h) => {
        g.strokeStyle = '#8d6e3f'; g.lineWidth = 12; g.lineCap = 'round';
        g.beginPath(); g.moveTo(w * 0.42, h); g.quadraticCurveTo(w * 0.4, h * 0.45, w * 0.56, h * 0.18); g.stroke();
        g.strokeStyle = '#2b8a3e'; g.lineWidth = 11;
        for (let i = 0; i < 7; i++) {
          const a = -Math.PI / 2 + (i - 3) * 0.55, len = w * 0.42;
          const ex = w * 0.56 + Math.cos(a) * len, ey = h * 0.18 + Math.sin(a) * len * 0.55 + len * 0.45 * Math.abs(Math.sin(a + Math.PI / 2));
          g.beginPath(); g.moveTo(w * 0.56, h * 0.18); g.quadraticCurveTo(w * 0.56 + Math.cos(a) * len * 0.6, h * 0.18 + Math.sin(a) * len * 0.5 - 14, ex, ey); g.stroke();
        }
        circle(g, w * 0.53, h * 0.22, 7, '#6b4a2b'); circle(g, w * 0.6, h * 0.23, 7, '#6b4a2b');
      }) },
      // corner boards on the outside of bends: black chevrons on yellow, pointing the way the road turns
      signR: { h: 30, c: canvas(96, 112, (g, w, h) => chevronBoard(g, w, h, 1)) },
      signL: { h: 30, c: canvas(96, 112, (g, w, h) => chevronBoard(g, w, h, -1)) },
      umbrella: { h: 48, c: canvas(128, 128, (g, w, h) => {
        g.fillStyle = '#adb5bd'; g.fillRect(w * 0.48, h * 0.3, 5, h * 0.7);
        for (let i = 0; i < 6; i++) {
          g.fillStyle = i % 2 ? '#f8f9fa' : '#f03e3e';
          g.beginPath(); g.moveTo(w * 0.5, h * 0.12);
          g.lineTo(w * (0.04 + (i / 6) * 0.92), h * 0.42); g.lineTo(w * (0.04 + ((i + 1) / 6) * 0.92), h * 0.42); g.fill();
        }
      }) },
    };
    return SPR;
  }

  // ------------------------------------------------------------------ far panorama (one strip, tiles horizontally)
  const PANO = {};
  function panorama(kind) {
    if (PANO[kind]) return PANO[kind];
    const W = 2048, H = 256, rnd = PP.rng(kind.length * 31 + 7);
    PANO[kind] = canvas(W, H, (g) => {
      const wrap = (fn) => { for (const dx of [-W, 0, W]) fn(dx); };
      if (kind === 'city') {
        for (const [col, hmin, hmax, n] of [['#9bb7d4', 60, 190, 60], ['#7393b3', 30, 130, 70]]) {
          for (let i = 0; i < n; i++) {
            const x = rnd() * W, bw = 30 + rnd() * 70, bh = hmin + rnd() * (hmax - hmin);
            wrap((dx) => { g.fillStyle = col; g.fillRect(x + dx, H - bh, bw, bh); });
            if (col === '#7393b3') for (let k = 0; k < 6; k++) wrap((dx) => { g.fillStyle = 'rgba(231,245,255,0.55)'; g.fillRect(x + dx + 6 + rnd() * (bw - 14), H - bh + 8 + rnd() * (bh - 16), 4, 5); });
          }
        }
      } else if (kind === 'peaks') {
        for (const [col, snow, hmin, hmax, n] of [['#a5b4c8', true, 150, 240, 9], ['#7d8fa6', true, 90, 160, 12], ['#5f7a58', false, 30, 70, 18]]) {
          for (let i = 0; i < n; i++) {
            const x = rnd() * W, pw = hmax * (1.2 + rnd()), ph = hmin + rnd() * (hmax - hmin);
            wrap((dx) => {
              g.fillStyle = col; g.beginPath(); g.moveTo(x + dx - pw / 2, H); g.lineTo(x + dx, H - ph); g.lineTo(x + dx + pw / 2, H); g.fill();
              if (snow) {
                const k = 0.3;
                g.fillStyle = '#f8f9fa'; g.beginPath(); g.moveTo(x + dx, H - ph); g.lineTo(x + dx + (pw / 2) * k, H - ph * (1 - k)); g.lineTo(x + dx + (pw / 2) * k * 0.3, H - ph * (1 - k * 0.8));
                g.lineTo(x + dx - (pw / 2) * k * 0.4, H - ph * (1 - k)); g.lineTo(x + dx - (pw / 2) * k, H - ph * (1 - k * 0.9)); g.fill();
              }
            });
          }
        }
      } else {
        g.fillStyle = '#1c7ed6'; g.fillRect(0, H - 34, W, 34);
        g.fillStyle = '#4dabf7'; g.fillRect(0, H - 34, W, 6);
        for (let i = 0; i < 7; i++) {
          const x = rnd() * W, iw = 120 + rnd() * 200, ih = 20 + rnd() * 50;
          wrap((dx) => { g.fillStyle = '#5c940d'; g.beginPath(); g.ellipse(x + dx, H - 34, iw / 2, ih, 0, Math.PI, TAU); g.fill(); });
        }
        g.fillStyle = 'rgba(255,255,255,0.85)';
        for (let i = 0; i < 9; i++) { const x = rnd() * W, y = 40 + rnd() * 90; wrap((dx) => { g.beginPath(); g.ellipse(x + dx, y, 50 + rnd() * 40, 12, 0, 0, TAU); g.fill(); }); }
      }
    });
    return PANO[kind];
  }

  // ------------------------------------------------------------------ track preparation (once per track)
  function prepTrack(track, trackId) {
    const P = track.pts, N = P.length, hw = track.width / 2;
    const nx = new Float32Array(N), ny = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = P[(i - 1 + N) % N], b = P[(i + 1) % N];
      const tx = b[0] - a[0], ty = b[1] - a[1], m = Math.hypot(tx, ty) || 1;
      nx[i] = -ty / m; ny[i] = tx / m;
    }
    // lateral offsets: verge | curb | road | centre dash | road | curb | verge (k = 0..7)
    const OFF = [-(hw + 36), -(hw + 11), -hw, -2.5, 2.5, hw, hw + 11, hw + 36];
    const near = (x, y, r, skip) => {
      for (let j = 0; j < N; j++) {
        if (skip !== undefined) { const dj = Math.abs(j - skip); if (Math.min(dj, N - dj) < 8) continue; }
        if ((P[j][0] - x) ** 2 + (P[j][1] - y) ** 2 < r * r) return true;
      }
      return false;
    };
    // no walls where the track runs into another part of itself (the figure eight crossing)
    const wall = [new Uint8Array(N), new Uint8Array(N)];
    for (let i = 0; i < N; i++) {
      for (const [s, o] of [[0, OFF[0]], [1, OFF[7]]]) wall[s][i] = near(P[i][0] + nx[i] * o, P[i][1] + ny[i] * o, hw + 16, i) ? 0 : 1;
    }
    // scenery (seeded, so every screen and every reload looks the same)
    const th = THEMES[trackId] || THEMES.ring;
    const rnd = PP.rng(trackId.length * 97 + N);
    const deco = [];
    const pick = () => { let r = rnd(); for (const [k, p] of th.deco) { if ((r -= p) <= 0) return k; } return th.deco[0][0]; };
    for (let tries = 0; tries < 2600 && deco.length < 240; tries++) {
      const x = -420 + rnd() * 2440, y = -380 + rnd() * 1660;
      const kind = pick();
      const big = kind === 'bld' || kind === 'hut';
      const size = kind === 'bld' ? 40 + rnd() * 45 : kind === 'hut' ? 26 : 12;
      if (near(x, y, hw + 52 + size)) continue;
      if (deco.some((d) => (d.x - x) ** 2 + (d.y - y) ** 2 < (big || d.big ? 95 : 34) ** 2)) continue;
      deco.push({ kind, x, y, s: 0.8 + rnd() * 0.5, big, size, ang: rnd() * Math.PI, h: kind === 'bld' ? 60 + rnd() * 150 : 30, col: ['#ced4da', '#e9c46a', '#f4a261', '#a5d8ff', '#b197fc', '#ffc9c9'][Math.floor(rnd() * 6)], lo: rnd() < 0.5 });
    }
    // start arch over the first centreline point, posts just outside the curbs
    const arch = { x: P[0][0], y: P[0][1], nx: nx[0], ny: ny[0], hw };
    const mini = new Path2D();
    P.forEach(([x, y], i) => (i ? mini.lineTo(x, y) : mini.moveTo(x, y)));
    mini.closePath();
    // ---- which way the road goes. heading of the road at each point; bend[i] = how much it turns over the next
    // ~200 units (+ = right turn for the driver, the normal (nx, ny) points to the driver's right)
    const head = new Float32Array(N);
    for (let i = 0; i < N; i++) head[i] = Math.atan2(-nx[i], ny[i]);
    const bend = new Float32Array(N);
    for (let i = 0; i < N; i++) bend[i] = angDiff(head[i], head[(i + 12) % N]);
    // chevron boards on the outside of bends (bend measured around the board, so they sit inside the corner)
    const signs = [];
    for (let i = 0; i < N; i += 3) {
      const b = angDiff(head[(i - 6 + N) % N], head[(i + 6) % N]);
      if (Math.abs(b) < 0.42) continue;
      const side = -Math.sign(b), o = side * (hw + 24);
      const x = P[i][0] + nx[i] * o, y = P[i][1] + ny[i] * o;
      if (near(x, y, hw + 10, i)) continue; // another part of the track runs here (figure eight)
      signs.push({ x, y, kind: b > 0 ? 'signR' : 'signL', s: 1 });
    }
    // arrows painted on the road, pointing the way to drive (every ~180 units, skipping the start line)
    const arrows = [];
    for (let i = 6; i < N - 4; i += 11) {
      if (near(P[i][0], P[i][1], hw + 30, i)) continue; // not on the figure-eight crossing
      const tx = ny[i], ty = -nx[i];
      const at = (f, s) => [P[i][0] + tx * f + nx[i] * s, P[i][1] + ty * f + ny[i] * s];
      // a chevron: tip, outer arm, inner arm (both sides)
      arrows.push({ i, pts: [at(18, 0), at(-6, 20), at(-18, 20), at(6, 0), at(-18, -20), at(-6, -20)] });
    }
    return { P, N, nx, ny, OFF, hw, wall, deco, arch, th, mini, id: trackId, head, bend, signs, arrows };
  }

  // ------------------------------------------------------------------ renderer
  PP.kartChase = function (api) {
    let T = null, tKey = '';
    const views = new Map(); // car id -> smoothed pose
    const cams = new Map(); // car id -> camera {a, d}
    const pops = new Map(); // car id -> [{str, c, t0}]
    const nearIdx = new Map(); // car id -> nearest centreline point (for the HUD)
    const booms = [];
    const PAL = new Map();
    let now = 0, stAt = 0;
    const meta = (c) => (c.cpu ? { name: c.name, color: c.color } : api.player(c.id));
    const pal = (col) => {
      let p = PAL.get(col);
      if (!p) { p = { top: C.light(col, 0.22), lit: C.light(col, 0.06), mid: C.dark(col, 0.1), dark: C.dark(col, 0.3), helmet: C.light(col, 0.45) }; PAL.set(col, p); }
      return p;
    };

    // ---- per-view camera state (set by setCam, used by every helper below)
    let g = null, F = 1, ox = 0, oy = 0, hy = 0, camX = 0, camY = 0, ca = 1, sa = 0, low = false, vL = 0, vR = 0;
    // scratch polygon in camera space: x right, d depth, u up
    const qx = new Float64Array(16), qd = new Float64Array(16), qu = new Float64Array(16);
    let CX = new Float64Array(0), CD = new Float64Array(0), CU = new Float64Array(0);
    let VIS = new Uint8Array(0);

    function put(s, x, y, z) {
      const dx = x - camX, dy = y - camY;
      const zc = dx * ca + dy * sa, hh = z - CAM_H;
      qx[s] = -dx * sa + dy * ca;
      qd[s] = zc * CP - hh * SP;
      qu[s] = zc * SP + hh * CP;
    }
    const sx = (s) => ox + (qx[s] / qd[s]) * F;
    const sy = (s) => oy - (qu[s] / qd[s]) * F;
    /** Add the scratch polygon (n points) to the current path, clipped at the near plane. */
    function emit(n) {
      let first = true;
      for (let a = 0; a < n; a++) {
        const b = a + 1 === n ? 0 : a + 1;
        const da = qd[a], db = qd[b];
        if (da >= NEAR) {
          const X = ox + (qx[a] / da) * F, Y = oy - (qu[a] / da) * F;
          if (first) { g.moveTo(X, Y); first = false; } else g.lineTo(X, Y);
        }
        if ((da >= NEAR) !== (db >= NEAR)) {
          const t = (NEAR - da) / (db - da);
          const X = ox + ((qx[a] + (qx[b] - qx[a]) * t) / NEAR) * F, Y = oy - ((qu[a] + (qu[b] - qu[a]) * t) / NEAR) * F;
          if (first) { g.moveTo(X, Y); first = false; } else g.lineTo(X, Y);
        }
      }
      if (!first) g.closePath();
      return !first;
    }
    function load(s, idx, z) {
      qx[s] = CX[idx];
      qd[s] = CD[idx] - (z || 0) * SP;
      qu[s] = CU[idx] + (z || 0) * CP;
    }

    /** Shaded box centred at (x, y), long axis along ang, from z0 to z1. Returns false if not drawn. */
    function box(x, y, ang, hl, hw, z0, z1, col, outline, windows) {
      const c = Math.cos(ang), s = Math.sin(ang);
      // corners 0 (+l,+w) 1 (+l,-w) 2 (-l,-w) 3 (-l,+w); w = the box's right side (-s, c)
      const cx = [x + c * hl - s * hw, x + c * hl + s * hw, x - c * hl + s * hw, x - c * hl - s * hw];
      const cy = [y + s * hl + c * hw, y + s * hl - c * hw, y - s * hl - c * hw, y - s * hl + c * hw];
      const p = pal(col);
      const faces = [[0, 1, c, s], [2, 3, -c, -s], [3, 0, -s, c], [1, 2, s, -c]];
      g.lineJoin = 'round';
      g.lineWidth = outline || 1;
      g.strokeStyle = INK;
      for (const [a, b, fnx, fny] of faces) {
        const mx = (cx[a] + cx[b]) / 2, my = (cy[a] + cy[b]) / 2;
        if (fnx * (camX - mx) + fny * (camY - my) <= 0) continue; // faces away
        put(0, cx[a], cy[a], z0); put(1, cx[b], cy[b], z0); put(2, cx[b], cy[b], z1); put(3, cx[a], cy[a], z1);
        const sh = fnx * LX + fny * LY;
        g.fillStyle = sh > 0.35 ? p.lit : sh > -0.35 ? p.mid : p.dark;
        g.beginPath();
        if (!emit(4)) continue;
        g.fill();
        if (outline) g.stroke();
        if (windows && qd[0] > NEAR && qd[1] > NEAR && qd[2] > NEAR && qd[3] > NEAR) {
          const ax = sx(0), ay = sy(0), bx = sx(1), by = sy(1), tx = sx(3), ty = sy(3), ux = sx(2), uy = sy(2);
          const fh = Math.abs(ty - ay);
          if (fh > 14) {
            g.strokeStyle = 'rgba(30,40,70,0.35)'; g.lineWidth = Math.max(1, fh * 0.05);
            g.beginPath();
            for (let k = 1; k < windows; k++) { // window bands: lerp up both vertical edges, inset a little
              const f = k / windows;
              const lx = ax + (tx - ax) * f, ly = ay + (ty - ay) * f, rx = bx + (ux - bx) * f, ry = by + (uy - by) * f;
              g.moveTo(lx + (rx - lx) * 0.12, ly + (ry - ly) * 0.12);
              g.lineTo(lx + (rx - lx) * 0.88, ly + (ry - ly) * 0.88);
            }
            g.stroke();
            g.strokeStyle = INK;
          }
        }
      }
      if (z1 < CAM_H) {
        put(0, cx[0], cy[0], z1); put(1, cx[1], cy[1], z1); put(2, cx[2], cy[2], z1); put(3, cx[3], cy[3], z1);
        g.fillStyle = p.top;
        g.beginPath();
        if (emit(4)) { g.fill(); if (outline) g.stroke(); }
      }
      return true;
    }

    /** Flat ellipse on the ground. */
    function groundBlob(x, y, ang, rl, rw, fill) {
      const c = Math.cos(ang), s = Math.sin(ang);
      for (let i = 0; i < 10; i++) {
        const t = (i / 10) * TAU, u = Math.cos(t) * rl, w = Math.sin(t) * rw;
        put(i, x + c * u - s * w, y + s * u + c * w, 0);
      }
      g.fillStyle = fill;
      g.beginPath();
      if (emit(10)) g.fill();
    }

    // ---- one kart: wheels + chassis + nose + extras sorted by depth, then driver, helmet, effects
    const parts = [];
    function kart(c, v, col, d) {
      const a = v.a, ka = Math.cos(a), kb = Math.sin(a);
      const wx = (u, w) => v.x + ka * u - kb * w, wy = (u, w) => v.y + kb * u + ka * w;
      groundBlob(v.x, v.y, a, 25, 16, 'rgba(0,0,0,0.28)');
      const line = Math.max(1, Math.min(2.2, (F / d) * 1.3));
      const steer = Math.max(-0.45, Math.min(0.45, v.turn * 0.25));
      parts.length = 0;
      const add = (u, w, ang, hl, hw, z0, z1, pc) => { put(0, wx(u, w), wy(u, w), (z0 + z1) / 2); parts.push([qd[0], u, w, ang, hl, hw, z0, z1, pc]); };
      add(12, -12.5, a + steer, 5.5, 3.6, 0, 10, '#2b2d31'); add(12, 12.5, a + steer, 5.5, 3.6, 0, 10, '#2b2d31');
      add(-12, -13.5, a, 6.5, 4.2, 0, 11.5, '#2b2d31'); add(-12, 13.5, a, 6.5, 4.2, 0, 11.5, '#2b2d31');
      add(0, 0, a, 18, 10, 3, 10, col);
      add(19, 0, a, 6, 7, 3, 8, darkHex(col, 0.2));
      if (c.ch === 'rocket') add(-21, 0, a, 2.5, 12, 12, 15.5, '#343a40');
      else if (c.ch === 'bruiser') add(25.5, 0, a, 1.5, 11, 4, 9, '#ced4da');
      else add(-19.5, 0, a, 1.5, 9, 4, 12, '#adb5bd');
      parts.sort((p, q) => q[0] - p[0]);
      for (const p of parts) box(wx(p[1], p[2]), wy(p[1], p[2]), p[3], p[4], p[5], p[6], p[7], p[8], line);
      // driver body + helmet
      box(wx(-5, 0), wy(-5, 0), a, 5, 6, 10, 18, '#495057', line);
      put(0, wx(-5, 0), wy(-5, 0), 23);
      put(1, wx(-1, 0), wy(-1, 0), 23);
      if (qd[0] > NEAR) {
        const hx = sx(0), hyy = sy(0), r = (7.5 / qd[0]) * F;
        g.fillStyle = pal(col).helmet; g.strokeStyle = INK; g.lineWidth = line;
        g.beginPath(); g.arc(hx, hyy, r, 0, TAU); g.fill(); g.stroke();
        if (qd[1] < qd[0] + 1.5 && qd[1] > NEAR) { // visor shows when the kart faces sideways / towards us
          const va = Math.atan2(sy(1) - hyy, sx(1) - hx);
          g.fillStyle = '#1f1a24'; g.beginPath(); g.arc(hx, hyy, r, va - 1, va + 1); g.lineTo(hx, hyy); g.fill();
        }
        if (!low) circle(g, hx - r * 0.35, hyy - r * 0.4, r * 0.22, 'rgba(255,255,255,0.6)');
      }
      // boost flame + drift sparks
      if (c.boost) {
        put(0, wx(-23, 0), wy(-23, 0), 7);
        if (qd[0] > NEAR) {
          const r = (6 + Math.sin(now * 45) * 1.5) / qd[0] * F;
          circle(g, sx(0), sy(0), r * 1.3, 'rgba(255,146,43,0.85)'); circle(g, sx(0), sy(0), r * 0.7, '#ffe066');
        }
      }
      if (c.drift) {
        const lvl = Math.abs(c.drift), sc = lvl >= 2 ? '#da77f2' : lvl >= 1.5 ? '#ff922b' : '#74c0fc';
        for (const w of [-14, 14]) {
          put(0, wx(-17, w), wy(-17, w), 2);
          if (qd[0] <= NEAR) continue;
          for (let k = 0; k < (low ? 1 : 3); k++) circle(g, sx(0) + (Math.random() - 0.5) * 10, sy(0) - Math.random() * 8, (1.5 + Math.random() * 2.5) / qd[0] * F, sc);
        }
      }
      if (c.shield) {
        put(0, v.x, v.y, 13);
        if (qd[0] > NEAR) {
          g.beginPath(); g.arc(sx(0), sy(0), (30 / qd[0]) * F, 0, TAU);
          g.fillStyle = 'rgba(116,192,252,0.2)'; g.fill();
          g.strokeStyle = C.alpha('#a5d8ff', 0.6 + 0.3 * Math.sin(now * 10)); g.lineWidth = 2.5; g.stroke();
        }
      }
    }

    // ---- sprites (depth sorted): [depth, type, a, b]
    const list = [];
    function viewOf(c, k, dt) {
      let v = views.get(c.id);
      if (!v) { v = { x: c.x, y: c.y, a: c.a, turn: 0 }; views.set(c.id, v); }
      const age = Math.min(0.06, now - stAt);
      v.x += (c.x + c.vx * age - v.x) * k;
      v.y += (c.y + c.vy * age - v.y) * k;
      let d = c.a - v.a;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      v.a += d * k;
      v.turn += (d * 8 - v.turn) * Math.min(1, dt * 10);
      return v;
    }
    function camFor(c, v, dt) {
      let cm = cams.get(c.id);
      if (!cm) { cm = { a: v.a, d: CAM_D }; cams.set(c.id, cm); }
      let d = v.a - cm.a;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      cm.a += d * Math.min(1, dt * (c.spin ? 1.2 : 5.5));
      const sp = Math.hypot(c.vx, c.vy);
      cm.d += (CAM_D - 14 + Math.min(sp, 420) * 0.05 + (c.boost ? 14 : 0) - cm.d) * Math.min(1, dt * 3);
      return { x: v.x - Math.cos(cm.a) * cm.d, y: v.y - Math.sin(cm.a) * cm.d, a: cm.a };
    }

    function renderView(gg, vx, vy, vw, vh, me, st, dt) {
      g = gg;
      const th = T.th;
      const v = views.get(me.id);
      const cam = camFor(me, v, dt);
      camX = cam.x; camY = cam.y; ca = Math.cos(cam.a); sa = Math.sin(cam.a);
      F = Math.min(vh * 0.98, vw * 0.62);
      ox = vx + vw / 2;
      oy = vy + vh * 0.8 - KART_DOWN * F;
      hy = oy - TP * F;
      vL = vx; vR = vx + vw;
      g.save();
      g.beginPath(); g.rect(vx, vy, vw, vh); g.clip();
      // sky, panorama, ground
      if (low) g.fillStyle = th.sky1;
      else { const gr = g.createLinearGradient(0, vy, 0, hy); gr.addColorStop(0, th.sky0); gr.addColorStop(1, th.sky1); g.fillStyle = gr; }
      g.fillRect(vx, vy, vw, hy - vy + 1);
      const pano = panorama(th.far), PW = TAU * F, PH = F * 0.3;
      let px = ox - (((cam.a / TAU) % 1) + 1) % 1 * PW;
      while (px > vx) px -= PW;
      for (; px < vx + vw; px += PW) g.drawImage(pano, px, hy - PH + 1, PW, PH);
      g.fillStyle = th.ground;
      g.fillRect(vx, hy, vw, vy + vh - hy);
      if (!low) { // mowing stripes on the ground: strong sense of speed for almost nothing
        g.fillStyle = th.stripe;
        g.beginPath();
        for (let x = -1500; x < 3100; x += 180) {
          put(0, x, -1300, 0); put(1, x + 90, -1300, 0); put(2, x + 90, 2200, 0); put(3, x, 2200, 0);
          emit(4);
        }
        g.fill();
      }
      // ---- road: transform every centreline sample at every lateral offset once
      const N = T.N, NO = T.OFF.length, P = T.P;
      if (CX.length !== N * NO) { CX = new Float64Array(N * NO); CD = new Float64Array(N * NO); CU = new Float64Array(N * NO); }
      for (let i = 0; i < N; i++) {
        const bx = P[i][0] - camX, by = P[i][1] - camY, nx = T.nx[i], ny = T.ny[i];
        for (let k = 0; k < NO; k++) {
          const o = T.OFF[k], x = bx + nx * o, y = by + ny * o;
          const zc = x * ca + y * sa, idx = k * N + i;
          CX[idx] = -x * sa + y * ca;
          CD[idx] = zc * CP + CAM_H * SP;
          CU[idx] = zc * SP - CAM_H * CP;
        }
      }
      const halfTan = vw / 2 / F, rad = T.hw + 60;
      const vis = [];
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const di = (CD[3 * N + i] + CD[4 * N + i]) / 2, dj = (CD[3 * N + j] + CD[4 * N + j]) / 2;
        if (Math.max(di, dj) < -rad || Math.min(di, dj) > FAR) continue;
        if (di > rad && dj > rad) {
          const xi = (CX[3 * N + i] + CX[4 * N + i]) / 2, xj = (CX[3 * N + j] + CX[4 * N + j]) / 2;
          if ((xi > di * halfTan + rad && xj > dj * halfTan + rad) || (xi < -di * halfTan - rad && xj < -dj * halfTan - rad)) continue;
        }
        vis.push(i);
      }
      const strip = (k1, k2, filter, col) => {
        g.fillStyle = col;
        g.beginPath();
        for (const i of vis) {
          if (filter && !filter(i)) continue;
          const j = (i + 1) % N;
          load(0, k1 * N + i); load(1, k2 * N + i); load(2, k2 * N + j); load(3, k1 * N + j);
          emit(4);
        }
        g.fill();
      };
      strip(0, 1, null, th.verge); strip(6, 7, null, th.verge);
      const odd = (i) => i % 2 === 1, even = (i) => i % 2 === 0;
      strip(1, 2, odd, th.curb); strip(1, 2, even, '#f8f9fa'); strip(5, 6, odd, th.curb); strip(5, 6, even, '#f8f9fa');
      strip(2, 5, (i) => (i >> 1) % 2 === 0, th.road); strip(2, 5, (i) => (i >> 1) % 2 === 1, th.road2);
      strip(3, 4, (i) => i % 4 < 2, 'rgba(255,255,255,0.6)');
      // arrows on the road: which way to drive
      if (VIS.length !== N) VIS = new Uint8Array(N);
      VIS.fill(0);
      for (const i of vis) VIS[i] = 1;
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.beginPath();
      for (const ar of T.arrows) {
        if (!VIS[ar.i]) continue;
        const ap = ar.pts;
        for (let s = 0; s < 6; s++) put(s, ap[s][0], ap[s][1], 0);
        emit(6);
      }
      g.fill();
      // chequered start line
      const A = T.arch, tx = A.ny, ty = -A.nx; // track direction at the start
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 2; j++) {
          const o0 = -T.hw + (i * T.hw * 2) / 8, o1 = o0 + (T.hw * 2) / 8, t0 = (j - 1) * 12, t1 = t0 + 12;
          const P0 = (o, t) => [A.x + A.nx * o + tx * t, A.y + A.ny * o + ty * t];
          const c0 = P0(o0, t0), c1 = P0(o1, t0), c2 = P0(o1, t1), c3 = P0(o0, t1);
          put(0, c0[0], c0[1], 0); put(1, c1[0], c1[1], 0); put(2, c2[0], c2[1], 0); put(3, c3[0], c3[1], 0);
          g.fillStyle = (i + j) % 2 ? '#111' : '#fff';
          g.beginPath(); if (emit(4)) g.fill();
        }
      }
      for (const [ox2, oy2] of st.oils || []) { groundBlob(ox2, oy2, 0.3, 21, 15, '#212529'); if (!low) groundBlob(ox2 - 4, oy2 - 3, 0.3, 8, 4, 'rgba(150,120,255,0.4)'); }
      // low walls along both sides
      for (const [s, k] of [[0, 0], [1, 7]]) {
        for (const pass of [0, 1]) {
          g.fillStyle = pass ? th.wallB : th.wallA;
          g.beginPath();
          for (const i of vis) {
            if (((i >> 1) & 1) !== pass || !T.wall[s][i]) continue;
            const j = (i + 1) % N;
            if (!T.wall[s][j]) continue;
            load(0, k * N + i); load(1, k * N + j); load(2, k * N + j, 10); load(3, k * N + i, 10);
            emit(4);
          }
          g.fill();
        }
      }
      // fog band hides the far edge of the world
      if (!low) {
        const gr = g.createLinearGradient(0, hy - 2, 0, hy + F * 0.09);
        gr.addColorStop(0, C.alpha(th.fog, 0.9)); gr.addColorStop(1, C.alpha(th.fog, 0));
        g.fillStyle = gr; g.fillRect(vx, hy - 2, vw, F * 0.09 + 2);
      }

      // ---- sprites
      list.length = 0;
      const cull = (x, y, r) => {
        put(0, x, y, 0);
        const d = qd[0];
        if (d < NEAR + 2 || d > FAR) return -1;
        if (Math.abs(qx[0]) > d * halfTan + r) return -1;
        return d;
      };
      const S = sprites();
      for (let i = 0; i < T.deco.length; i++) {
        const o = T.deco[i];
        if (low && o.lo) continue;
        const d = cull(o.x, o.y, o.big ? 160 : 60);
        if (d > 0) list.push([d, 0, o]);
      }
      for (const o of T.signs) { const d = cull(o.x, o.y, 40); if (d > 0) list.push([d, 0, o]); }
      for (const c of st.cars) { const vv = views.get(c.id); const d = cull(vv.x, vv.y, 40); if (d > 0) list.push([d, 1, c, vv]); }
      (st.boxPos || []).forEach(([bx, by], i) => { if (!st.boxes[i]) return; const d = cull(bx, by, 30); if (d > 0) list.push([d, 2, bx, by, i]); });
      for (const r of st.rockets || []) { const d = cull(r[0], r[1], 30); if (d > 0) list.push([d, 3, r]); }
      for (const b of booms) { const d = cull(b.x, b.y, 80); if (d > 0) list.push([d, 4, b]); }
      for (const side of [-1, 1]) { const px2 = A.x + A.nx * side * (T.hw + 24), py2 = A.y + A.ny * side * (T.hw + 24); const d = cull(px2, py2, 40); if (d > 0) list.push([d, 5, px2, py2]); }
      { const d = cull(A.x, A.y, T.hw + 40); if (d > 0) list.push([d - 1, 6]); }
      list.sort((p, q) => q[0] - p[0]);
      for (const it of list) {
        const d = it[0];
        g.globalAlpha = d > FAR * 0.72 ? Math.max(0, 1 - (d - FAR * 0.72) / (FAR * 0.28)) : 1;
        if (it[1] === 0) {
          const o = it[2];
          if (o.kind === 'bld') box(o.x, o.y, o.ang, o.size * 0.6, o.size * 0.5, 0, o.h, o.col, low ? 0 : 1, low ? 0 : Math.round(o.h / 30));
          else if (o.kind === 'hut') { box(o.x, o.y, o.ang, 22, 16, 0, 26, '#e9c46a', low ? 0 : 1); box(o.x, o.y, o.ang, 26, 20, 26, 32, '#c2410c', low ? 0 : 1); }
          else {
            const sp = S[o.kind];
            put(0, o.x, o.y, 0);
            const hpx = ((sp.h * o.s) / qd[0]) * F;
            if (hpx < 2) continue;
            const wpx = (hpx * sp.c.width) / sp.c.height;
            g.drawImage(sp.c, sx(0) - wpx / 2, sy(0) - hpx, wpx, hpx);
          }
        } else if (it[1] === 1) {
          const c = it[2];
          kart(c, it[3], c.cpu ? c.color : meta(c).color, d);
        } else if (it[1] === 2) {
          const [, , bx, by, i] = it;
          const z0 = 5 + Math.sin(now * 4 + i) * 2;
          const cols = ['#ff6b6b', '#ffd43b', '#69db7c', '#4dabf7', '#da77f2'];
          box(bx, by, now * 1.6 + i, 11, 11, z0, z0 + 22, cols[(Math.floor(now * 1.5) + i) % 5], Math.max(1, (F / d) * 1.2));
          put(0, bx, by, z0 + 11);
          const fs = (16 / qd[0]) * F;
          if (fs > 8) draw.text(g, '?', sx(0), sy(0), fs, '#fff', 'center', 900);
        } else if (it[1] === 3) {
          const [rx, ry, ra] = it[2];
          box(rx, ry, ra, 9, 3.5, 6, 13, '#e03131', 1);
          put(0, rx - Math.cos(ra) * 12, ry - Math.sin(ra) * 12, 9);
          if (qd[0] > NEAR) circle(g, sx(0), sy(0), ((5 + Math.random() * 3) / qd[0]) * F, '#ffa94d');
        } else if (it[1] === 4) {
          const b = it[2], t = (now - b.t0) / 0.5;
          put(0, b.x, b.y, 14);
          if (qd[0] > NEAR) {
            g.globalAlpha *= Math.max(0, 1 - t);
            circle(g, sx(0), sy(0), ((12 + t * 70) / qd[0]) * F, '#ff922b');
            circle(g, sx(0), sy(0), ((6 + t * 40) / qd[0]) * F, '#ffe066');
          }
        } else if (it[1] === 5) {
          box(it[2], it[3], 0, 4, 4, 0, 74, '#adb5bd', low ? 0 : 1);
        } else if (it[1] === 6) {
          box(A.x, A.y, Math.atan2(A.ny, A.nx), T.hw + 28, 4, 60, 76, '#212529', low ? 0 : 1);
        }
      }
      g.globalAlpha = 1;
      // name tags over the other karts
      for (const c of st.cars) {
        if (c.id === me.id) continue;
        const vv = views.get(c.id);
        put(0, vv.x, vv.y, 42);
        const d = qd[0];
        if (d < 30 || d > 1100 || Math.abs(qx[0]) > d * halfTan) continue;
        const m = meta(c);
        draw.pill(g, `${c.place}. ${m.name}`, sx(0), sy(0), Math.max(10, Math.min(17, (F / d) * 12)), C.dark(m.color, 0.3), '#fff');
      }
      // speed lines while boosting
      if (me.boost && !low && !PP.reducedMotion()) {
        g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2;
        g.beginPath();
        const cx0 = ox, cy0 = hy + (oy - hy) * 0.8, R = Math.max(vw, vh);
        for (let k = 0; k < 16; k++) {
          const an = Math.random() * TAU, r0 = R * (0.35 + Math.random() * 0.2);
          g.moveTo(cx0 + Math.cos(an) * r0, cy0 + Math.sin(an) * r0 * 0.6);
          g.lineTo(cx0 + Math.cos(an) * (r0 + R * 0.25), cy0 + Math.sin(an) * (r0 + R * 0.25) * 0.6);
        }
        g.stroke();
      }
      viewHud(vx, vy, vw, vh, me, st, dt);
      g.restore();
    }

    function viewHud(vx, vy, vw, vh, me, st, dt) {
      const m = meta(me);
      const s = Math.max(26, Math.min(vh * 0.16, vw * 0.09, 84));
      // whose screen this is: coloured frame + name
      g.strokeStyle = m.color; g.lineWidth = 4;
      g.strokeRect(vx + 2, vy + 2, vw - 4, vh - 4);
      draw.bigText(g, ord(me.place), vx + 14 + s * 0.9, vy + 10 + s * 0.55, s, me.place === 1 ? '#ffd43b' : '#fff');
      draw.pill(g, m.name, vx + 14 + s * 0.9, vy + 18 + s * 1.2, Math.max(11, s * 0.24), C.dark(m.color, 0.25), '#fff');
      const fs = Math.max(13, s * 0.34);
      draw.text(g, `LAP ${me.lap}/${st.laps}`, vx + vw - 16, vy + 12 + fs * 0.6, fs, '#fff', 'right', 900);
      // item slot
      const ir = Math.max(16, s * 0.42), ix = vx + vw - 16 - ir, iy = vy + 22 + fs + ir;
      g.beginPath(); g.arc(ix, iy, ir, 0, TAU); g.fillStyle = 'rgba(10,12,30,0.7)'; g.fill();
      g.strokeStyle = me.item ? '#ffe066' : 'rgba(255,255,255,0.5)'; g.lineWidth = 2.5; g.stroke();
      if (me.item) itemGlyph(me.item, ix, iy, ir * 0.85);
      // where am I on the track (nearest centreline point, searched around last frame's)
      const v = views.get(me.id);
      let bi = nearIdx.get(me.id), bd = Infinity;
      const from = bi === undefined ? 0 : bi - 25, to = bi === undefined ? T.N : bi + 25;
      for (let k = from; k < to; k++) { const i = (k + T.N) % T.N; const d = (T.P[i][0] - v.x) ** 2 + (T.P[i][1] - v.y) ** 2; if (d < bd) { bd = d; bi = i; } }
      if (bd > (T.hw * 3) ** 2) { for (let i = 0; i < T.N; i++) { const d = (T.P[i][0] - v.x) ** 2 + (T.P[i][1] - v.y) ** 2; if (d < bd) { bd = d; bi = i; } } }
      nearIdx.set(me.id, bi);
      const cx = vx + vw / 2;
      // wrong way (the server decides): flashing banner + a big arrow showing which way to turn round
      if (me.wrong && !me.fin) {
        const turnR = angDiff(v.a, T.head[bi]) > 0;
        const ar = Math.max(26, Math.min(vh * 0.13, vw * 0.08));
        uturn(cx, vy + vh * 0.38, ar, turnR);
        if (Math.floor(now * 3) % 2 === 0) draw.pill(g, 'WRONG WAY', cx, vy + vh * 0.38 + ar * 1.6, Math.max(16, s * 0.4), '#e03131', '#fff');
      } else if (!me.fin && st.phase !== 'over') {
        // next bend: a road sign at the top with 1-3 chevrons (gentle / medium / sharp), brighter as it gets close
        for (let k = 3; k <= 36; k++) {
          const j = (bi + k) % T.N, b = T.bend[j];
          if (Math.abs(b) < 0.55) continue;
          let mx = 0;
          for (let q = 0; q < 10; q++) { const bq = T.bend[(j + q) % T.N]; if (Math.abs(bq) > Math.abs(mx)) mx = bq; }
          const n = Math.abs(mx) > 1.5 ? 3 : Math.abs(mx) > 1 ? 2 : 1;
          turnSign(cx, vy + 14 + s * 0.45, s * 0.5, Math.sign(mx), n, k < 16 ? 1 : 0.75);
          break;
        }
      }
      if (me.fin) {
        draw.bigText(g, `🏁 ${ord(me.fin)}!`, vx + vw / 2, vy + vh * 0.3, s * 0.9, me.fin === 1 ? '#ffd43b' : '#fff');
      }
      const list2 = pops.get(me.id);
      if (list2) {
        for (let i = list2.length - 1; i >= 0; i--) {
          const q = list2[i], t = now - q.t0;
          if (t > 1.2) { list2.splice(i, 1); continue; }
          g.globalAlpha = 1 - PP.ease.clamp01((t - 0.8) / 0.4);
          draw.bigText(g, q.str, vx + vw / 2, vy + vh * 0.42 - t * 30, s * 0.55 * PP.ease.outBack(PP.ease.clamp01(t / 0.3)), q.c);
          g.globalAlpha = 1;
        }
      }
    }

    /** Road sign for the next bend: dark board, n yellow chevrons pointing left (dir -1) or right (1). */
    function turnSign(x, y, r, dir, n, alpha) {
      const w = r * (1.2 + n * 0.7), h = r * 1.5;
      g.globalAlpha = alpha;
      g.fillStyle = 'rgba(10,12,30,0.78)';
      draw.roundRect(g, x - w / 2, y - h / 2, w, h, r * 0.3); g.fill();
      g.fillStyle = '#ffd43b';
      g.beginPath();
      // one chevron in local units (u = along dir, v = down), same shape as the corner boards
      const SH = [[-0.6, -1], [-0.1, -1], [0.5, 0], [-0.1, 1], [-0.6, 1], [-0.1, 0]];
      const k = r * 0.45;
      for (let i = 0; i < n; i++) {
        const cx = x + (i - (n - 1) / 2) * r * 0.7 * dir;
        SH.forEach(([u, v], q) => (q ? g.lineTo(cx + u * k * dir, y + v * k) : g.moveTo(cx + u * k * dir, y + v * k)));
        g.closePath();
      }
      g.fill();
      g.globalAlpha = 1;
    }

    /** Big U-turn arrow (wrong way): an almost-full circle with an arrowhead, turning clockwise if right. */
    function uturn(x, y, r, right) {
      const s = right ? 1 : -1;
      g.fillStyle = 'rgba(224,49,49,0.85)';
      g.beginPath(); g.arc(x, y, r * 1.25, 0, TAU); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = r * 0.24; g.lineCap = 'round';
      const a0 = Math.PI / 2 + s * 0.5, a1 = Math.PI * 1.5 + s * 0.9;
      g.beginPath(); g.arc(x, y, r * 0.7, a0, a1, !right); g.stroke();
      const ex = x + Math.cos(a1) * r * 0.7, ey = y + Math.sin(a1) * r * 0.7;
      const tx = -Math.sin(a1) * s, ty = Math.cos(a1) * s; // direction of travel at the arrow end
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(ex + tx * r * 0.42, ey + ty * r * 0.42);
      g.lineTo(ex - ty * r * 0.34, ey + tx * r * 0.34);
      g.lineTo(ex + ty * r * 0.34, ey - tx * r * 0.34);
      g.fill();
      g.lineCap = 'butt';
    }

    function itemGlyph(it, x, y, r) {
      g.save(); g.translate(x, y);
      if (it === 'nitro') { g.fillStyle = '#ffd43b'; g.beginPath(); g.moveTo(r * 0.15, -r * 0.7); g.lineTo(-r * 0.45, r * 0.1); g.lineTo(0, r * 0.1); g.lineTo(-r * 0.15, r * 0.7); g.lineTo(r * 0.45, -r * 0.1); g.lineTo(0, -r * 0.1); g.fill(); }
      else if (it === 'oil') { g.fillStyle = '#868e96'; g.beginPath(); g.ellipse(0, r * 0.1, r * 0.6, r * 0.45, 0, 0, TAU); g.fill(); g.fillStyle = '#212529'; g.beginPath(); g.ellipse(0, r * 0.1, r * 0.4, r * 0.28, 0, 0, TAU); g.fill(); }
      else if (it === 'rocket') { g.fillStyle = '#ff6b6b'; g.beginPath(); g.moveTo(r * 0.7, 0); g.lineTo(-r * 0.4, -r * 0.3); g.lineTo(-r * 0.4, r * 0.3); g.fill(); g.fillStyle = '#ffa94d'; g.fillRect(-r * 0.7, -r * 0.15, r * 0.3, r * 0.3); }
      else if (it === 'shield') { g.strokeStyle = '#74c0fc'; g.lineWidth = r * 0.22; g.beginPath(); g.arc(0, 0, r * 0.5, 0, TAU); g.stroke(); }
      g.restore();
    }

    function minimap(gg, x, y, size, st) {
      g = gg;
      const k = size / 1600, h = 900 * k;
      g.fillStyle = 'rgba(10,12,30,0.72)';
      draw.roundRect(g, x - 8, y - 8, size + 16, h + 16, 10); g.fill();
      g.save(); g.translate(x, y); g.scale(k, k);
      g.lineJoin = 'round';
      g.strokeStyle = '#495057'; g.lineWidth = T.hw * 2; g.stroke(T.mini);
      g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 6 / k * 0.5; g.stroke(T.mini);
      g.restore();
      const cars = st.cars.slice().sort((a, b) => (a.cpu ? 0 : 1) - (b.cpu ? 0 : 1));
      for (const c of cars) {
        const v = views.get(c.id);
        const px = x + v.x * k, py = y + v.y * k;
        g.fillStyle = c.cpu ? c.color : meta(c).color;
        if (c.cpu) { g.beginPath(); g.arc(px, py, 3.5, 0, TAU); g.fill(); continue; }
        // humans: an arrow pointing where the kart is heading
        const ca2 = Math.cos(v.a), sa2 = Math.sin(v.a), r = 8;
        g.beginPath();
        g.moveTo(px + ca2 * r * 1.2, py + sa2 * r * 1.2);
        g.lineTo(px - ca2 * r * 0.7 - sa2 * r * 0.8, py - sa2 * r * 0.7 + ca2 * r * 0.8);
        g.lineTo(px - ca2 * r * 0.3, py - sa2 * r * 0.3);
        g.lineTo(px - ca2 * r * 0.7 + sa2 * r * 0.8, py - sa2 * r * 0.7 - ca2 * r * 0.8);
        g.closePath();
        g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
      }
    }

    function standings(gg, x, y, w, st) {
      g = gg;
      const order = st.cars.slice().sort((a, b) => a.place - b.place);
      const rh = Math.min(34, 220 / order.length);
      order.forEach((c, i) => {
        const m = meta(c);
        g.fillStyle = c.cpu ? 'rgba(255,255,255,0.08)' : C.alpha(m.color, 0.35);
        draw.roundRect(g, x, y + i * (rh + 4), w, rh, 8); g.fill();
        draw.text(g, `${c.place}. ${m.name}${c.fin ? ' 🏁' : ''}`, x + 12, y + i * (rh + 4) + rh / 2, rh * 0.5, '#fff', 'left', 800);
      });
    }

    return {
      /** Draw all split-screen views. */
      frame(gg, w, h, dt, st, clock, isLow) {
        now = clock; low = isLow;
        if (!T) return;
        const k = 1 - Math.exp(-dt * 22);
        for (const c of st.cars) viewOf(c, k, dt);
        for (let i = booms.length - 1; i >= 0; i--) if (now - booms[i].t0 > 0.5) booms.splice(i, 1);
        let watch = st.cars.filter((c) => !c.cpu);
        if (!watch.length) watch = st.cars.filter((c) => c.place === 1).slice(0, 1);
        const n = Math.max(1, watch.length);
        const cols = n <= 2 ? 1 : n <= 4 ? 2 : 3, rows = n === 1 ? 1 : 2;
        const cw = w / cols, ch = h / rows;
        watch.forEach((c, i) => {
          const col = n <= 2 ? 0 : i % cols, row = n <= 2 ? i : Math.floor(i / cols);
          renderView(gg, col * cw, row * ch, cw, ch, c, st, dt);
        });
        g = gg;
        // gutters between the views
        g.fillStyle = '#0b0d1e';
        for (let i = 1; i < cols; i++) g.fillRect(i * cw - 2, 0, 4, h);
        for (let i = 1; i < rows; i++) g.fillRect(0, i * ch - 2, w, 4);
        const spare = cols * rows - n;
        if (spare > 0 && n > 1) { // an empty cell: big map + standings
          const x0 = (cols - 1) * cw, y0 = ch;
          g.fillStyle = '#141833'; g.fillRect(x0 + 2, y0 + 2, cw - 2, ch - 2);
          const ms = Math.min(cw * 0.55, (ch - 40) * 1.6);
          minimap(gg, x0 + 24, y0 + 30, ms, st);
          standings(gg, x0 + 48 + ms, y0 + 30, cw - ms - 72, st);
        } else {
          const ms = Math.min(w * 0.17, 260);
          if (n === 1) minimap(gg, w - ms - 20, h - ms * 0.5625 - 20, ms, st);
          else if (n === 2) minimap(gg, w - ms - 20, h / 2 - ms * 0.5625 - 22, ms, st);
          else { const m2 = ms * 0.8; minimap(gg, w / 2 - m2 / 2, h - m2 * 0.5625 - 16, m2, st); }
        }
      },
      setTrack(track, trackId) {
        const key = trackId + track.pts.length;
        if (key === tKey) return;
        tKey = key;
        T = prepTrack(track, trackId);
      },
      ready: () => !!T,
      stateAt(t) { stAt = t; },
      event(e, st) {
        const add = (id, str, c) => { if (!pops.has(id)) pops.set(id, []); pops.get(id).push({ str, c, t0: now }); };
        if ((e.e === 'nitro' || e.e === 'turbo') && e.big) add(e.id, 'TURBO!', '#da77f2');
        else if (e.e === 'turbo') add(e.id, 'BOOST', '#74c0fc');
        else if (e.e === 'spin') add(e.id, 'SPIN!', '#ff8787');
        else if (e.e === 'block') add(e.id, 'BLOCKED!', '#74c0fc');
        else if (e.e === 'item') add(e.id, 'ITEM!', '#ffe066');
        else if (e.e === 'lap') add(e.id, e.lap === st.laps ? 'FINAL LAP!' : `LAP ${e.lap}`, e.lap === st.laps ? '#ffa94d' : '#fff');
        else if (e.e === 'boom') booms.push({ x: e.x, y: e.y, t0: now });
      },
    };
  };
})();
