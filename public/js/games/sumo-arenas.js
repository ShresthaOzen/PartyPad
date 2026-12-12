/* Sumo Bumpers arenas (host screen). Purely visual: the game rules are the same in every arena.
 *
 * Each arena provides:
 *   back(g, L, low)              cached: everything behind the platform (sky, crowd, scenery)
 *   platform(g, L, low)          cached: the fighting surface + its front face; must set this.top (Path2D of the top face)
 *   edge(dx, dy)                 distance (world units) from the centre to the platform edge in that direction
 *   ring(g, L, ar, t, shrinking) the safe circle (it tightens during a round)
 *   dynBack(g, L, t, low)        optional animated things behind the platform
 *   onTop(g, L, t, ctx)          optional things standing on the platform (the referee)
 *   front(g, L, t, low, cheer)   optional foreground (front-row crowd)
 *   ambient(fx, L, dt, low)      optional particles
 *   landing: 'floor' | 'void' | 'lava'    what happens to wrestlers pushed off
 *   splash(fx, x, y, u)          effect when a falling wrestler lands
 *   dust: colour of running dust
 * L = layout: { w, h, cx, cy, sc, P, Pp, Th, top, bottom, left, right, depth, hudH, u, TILT }
 */
(function () {
  'use strict';
  const C = PP.color;

  function rr(g, x, y, w, h, r) { PP.draw.roundRect(g, x, y, w, h, r); }
  function crowdPerson(g, x, y, s, rnd, back) {
    const shirts = ['#c0392b', '#2e86de', '#f1c40f', '#27ae60', '#8e44ad', '#e67e22', '#ecf0f1', '#34495e', '#d35400', '#16a085'];
    const skins = PP.SKINS;
    g.fillStyle = shirts[Math.floor(rnd() * shirts.length)];
    rr(g, x - s * 0.9, y - s * 0.2, s * 1.8, s * 1.4, s * 0.6);
    g.fill();
    g.beginPath();
    g.arc(x, y - s * 0.75, s * 0.62, 0, Math.PI * 2);
    g.fillStyle = back ? '#2a1f1c' : skins[Math.floor(rnd() * skins.length)];
    g.fill();
    if (!back) {
      g.beginPath();
      g.arc(x, y - s * 0.95, s * 0.6, Math.PI, Math.PI * 2);
      g.fillStyle = rnd() < 0.2 ? '#bbb' : '#2a1f1c';
      g.fill();
    }
  }
  function ellipseRing(g, L, ar, lw, color, dash) {
    g.beginPath();
    g.ellipse(L.cx, L.cy, Math.max(1, ar), Math.max(1, ar * L.TILT), 0, 0, Math.PI * 2);
    g.lineWidth = lw;
    g.strokeStyle = color;
    if (dash) g.setLineDash(dash);
    g.stroke();
    if (dash) g.setLineDash([]);
  }
  const squareEdge = (P) => (dx, dy) => P / Math.max(Math.abs(dx), Math.abs(dy), 1e-3);

  // =====================================================================================
  // 1. STADIUM: clay ring under a hanging roof, crowd all around, referee with a fan
  // =====================================================================================
  const stadium = {
    id: 'stadium',
    name: 'Grand Stadium',
    landing: 'floor',
    dust: 'rgba(240,215,170,0.6)',
    edge(dx, dy) { return squareEdge(this.P)(dx, dy); },
    back(g, L) {
      const { w, h } = L;
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#2d1a12');
      gr.addColorStop(1, '#140c08');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      // banners along the back wall
      const rnd = PP.rng(3);
      const bcol = ['#c0392b', '#2e86de', '#f1c40f', '#27ae60', '#8e44ad', '#ecf0f1'];
      for (let x = 20; x < w; x += 46) {
        const c = bcol[Math.floor(rnd() * bcol.length)];
        g.fillStyle = c;
        g.fillRect(x, L.hudH + 4, 22, 70);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(x, L.hudH + 4 + 52, 22, 6);
        g.fillStyle = 'rgba(255,255,255,0.35)';
        for (let k = 0; k < 3; k++) g.fillRect(x + 8, L.hudH + 14 + k * 12, 6, 6);
      }
      // crowd: rows behind the ring and blocks at both sides
      const crowd = PP.rng(9);
      const s0 = Math.max(6, L.u * 0.4);
      let row = 0;
      for (let y = L.hudH + 96; y < h - 10; y += s0 * 2.7, row++) {
        const depthK = (y - L.hudH) / (h - L.hudH);
        const s = s0 * (0.8 + depthK * 0.4);
        // wooden tier step under each row
        g.fillStyle = row % 2 ? '#3a2417' : '#33200f';
        g.fillRect(0, y + s * 0.6, w, s * 0.5);
        let col = 0;
        for (let x = s; x < w; x += s * 2.5, col++) {
          if (col % 9 === 4) continue; // aisles
          const inX = x > L.left - L.u * 1.6 && x < L.right + L.u * 1.6;
          const inY = y > L.top - L.u * 4.8;
          if (inX && inY) continue; // keep the ring area clear
          if (crowd() < 0.12) continue; // a few empty seats
          crowdPerson(g, x + (crowd() - 0.5) * s * 0.5, y, s, crowd, false);
        }
      }
      // dim the stands so the ring stays the brightest thing on screen
      g.fillStyle = 'rgba(25,12,6,0.42)';
      g.fillRect(0, L.hudH + 80, w, h);
      // floor around the ring with cushions
      g.fillStyle = '#4a2f1d';
      g.fillRect(L.left - L.u * 1.4, L.top - L.u * 0.6, L.Pp * 2 + L.u * 2.8, L.Th * 2 + L.depth + L.u * 2.2);
      // spotlight from above
      const sp = g.createRadialGradient(L.cx, L.cy, L.Pp * 0.2, L.cx, L.cy, L.Pp * 1.6);
      sp.addColorStop(0, 'rgba(255,230,180,0.28)');
      sp.addColorStop(1, 'rgba(255,230,180,0)');
      g.fillStyle = sp;
      g.fillRect(0, 0, w, h);
      // hanging roof with purple curtain
      const ry = L.hudH + 2;
      g.fillStyle = '#3b2416';
      g.beginPath();
      g.moveTo(L.left - L.u * 3, ry + 34);
      g.lineTo(L.cx - L.Pp * 0.4, ry);
      g.lineTo(L.cx + L.Pp * 0.4, ry);
      g.lineTo(L.right + L.u * 3, ry + 34);
      g.closePath();
      g.fill();
      g.fillStyle = '#5b2a86';
      g.fillRect(L.left - L.u * 3, ry + 34, L.Pp * 2 + L.u * 6, 16);
      g.fillStyle = '#f1e3c4';
      g.fillRect(L.left - L.u * 3, ry + 48, L.Pp * 2 + L.u * 6, 3);
      // back tassels: black (left) and green (right)
      this.tassel(g, L.left - L.u * 1.0, ry + 50, L.top - L.u * 0.6, '#222');
      this.tassel(g, L.right + L.u * 1.0, ry + 50, L.top - L.u * 0.6, '#2f9e44');
    },
    tassel(g, x, y0, y1, col) {
      g.strokeStyle = col;
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1 - 18); g.stroke();
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(x - 4, y1 - 22);
      g.lineTo(x + 4, y1 - 22);
      g.lineTo(x + 11, y1);
      g.lineTo(x - 11, y1);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.3)';
      g.lineWidth = 1;
      g.stroke();
    },
    platform(g, L) {
      this.P = L.P;
      const { left, right, top, bottom, depth, u } = L;
      const slope = depth * 0.35;
      // front face of the raised clay mound
      g.beginPath();
      g.moveTo(left, bottom);
      g.lineTo(right, bottom);
      g.lineTo(right + slope, bottom + depth);
      g.lineTo(left - slope, bottom + depth);
      g.closePath();
      g.fillStyle = '#a06c3b';
      g.fill();
      g.fillStyle = 'rgba(0,0,0,0.12)';
      for (let k = 1; k < 4; k++) g.fillRect(left - slope * (k / 4), bottom + (depth * k) / 4, right - left + slope * (k / 2), 2);
      // steps cut into the front
      g.fillStyle = '#7d5129';
      for (let k = 0; k < 3; k++) g.fillRect(L.cx - u * 1.2 + k * u * 0.15, bottom + depth * (k / 3), u * 2.4 - k * u * 0.3, depth / 3 - 2);
      // top face
      const top2 = new Path2D();
      top2.rect(left, top, right - left, bottom - top);
      this.top = top2;
      const gr = g.createLinearGradient(0, top, 0, bottom);
      gr.addColorStop(0, '#e6c48d');
      gr.addColorStop(1, '#d1a66c');
      g.fillStyle = gr;
      g.fill(top2);
      const rnd = PP.rng(21);
      for (let i = 0; i < 700; i++) {
        g.fillStyle = rnd() < 0.5 ? 'rgba(120,80,30,0.12)' : 'rgba(255,255,255,0.15)';
        g.fillRect(left + rnd() * (right - left), top + rnd() * (bottom - top), 2 + rnd() * 2, 2);
      }
      // straw bales along the square edge
      g.fillStyle = '#e8cf8e';
      g.strokeStyle = '#8a6a32';
      g.lineWidth = 1.5;
      const bw = u * 1.1, bh = u * 0.32;
      for (let x = left + 4; x < right - bw; x += bw + 3) {
        for (const y of [top + 3, bottom - bh - 3]) { rr(g, x, y, bw, bh, bh / 2); g.fill(); g.stroke(); }
      }
      for (let y = top + bh + 8; y < bottom - bh * 2; y += bw * L.TILT + 3) {
        for (const x of [left + 3, right - bh - 3]) { rr(g, x, y, bh, bw * L.TILT, bh / 2); g.fill(); g.stroke(); }
      }
      // white start lines
      g.fillStyle = 'rgba(255,255,255,0.9)';
      const lw = Math.max(4, u * 0.18);
      g.fillRect(L.cx - L.Pp * 0.13 - lw / 2, L.cy - L.Th * 0.12, lw, L.Th * 0.24);
      g.fillRect(L.cx + L.Pp * 0.13 - lw / 2, L.cy - L.Th * 0.12, lw, L.Th * 0.24);
      // salt basket + water bucket on the corners
      g.fillStyle = '#7a4b25';
      rr(g, right - u * 1.6, bottom - u * 1.3, u * 0.9, u * 0.5, 4); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.ellipse(right - u * 1.15, bottom - u * 1.3, u * 0.42, u * 0.2, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c9a26b';
      rr(g, left + u * 0.8, bottom - u * 1.4, u * 0.6, u * 0.6, 4); g.fill();
      g.fillStyle = '#5aa9e6';
      g.beginPath(); g.ellipse(left + u * 1.1, bottom - u * 1.4, u * 0.3, u * 0.12, 0, 0, Math.PI * 2); g.fill();
    },
    ring(g, L, ar, t, shrinking) {
      const u = L.u;
      ellipseRing(g, L, ar, u * 0.5, '#8a6a32');
      ellipseRing(g, L, ar, u * 0.38, shrinking ? C.mix('#e8cf8e', '#ff4d6d', 0.5 + 0.5 * Math.sin(t * 9)) : '#e8cf8e', [u * 0.9, u * 0.12]);
    },
    onTop(g, L, t, ctx) {
      // the referee (gyoji) in the back-left corner, fan pointing at the round winner
      const x = L.cx - L.Pp * 0.8, y = L.cy - L.Th * 0.78, u = L.u * 0.9;
      g.beginPath(); g.ellipse(x, y, u * 0.8, u * 0.28, 0, 0, Math.PI * 2); g.fillStyle = 'rgba(60,35,10,0.3)'; g.fill();
      // robe
      g.fillStyle = '#6b3fa0';
      g.strokeStyle = '#2b1a12';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x - u * 0.35, y - u * 1.9);
      g.lineTo(x + u * 0.35, y - u * 1.9);
      g.lineTo(x + u * 0.75, y);
      g.lineTo(x - u * 0.75, y);
      g.closePath();
      g.fill(); g.stroke();
      g.strokeStyle = '#f2c94c';
      g.beginPath(); g.moveTo(x - u * 0.6, y - u * 0.4); g.lineTo(x + u * 0.6, y - u * 0.4); g.stroke();
      // head + tall black hat
      g.fillStyle = PP.SKINS[0];
      g.beginPath(); g.arc(x, y - u * 2.2, u * 0.38, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#2b1a12'; g.stroke();
      g.fillStyle = '#111';
      g.beginPath();
      g.moveTo(x - u * 0.3, y - u * 2.45);
      g.quadraticCurveTo(x, y - u * 3.4, x + u * 0.35, y - u * 2.5);
      g.closePath();
      g.fill();
      // arm + fan
      const ang = ctx.pointAt != null ? ctx.pointAt : -0.6 + Math.sin(t * 2) * 0.1;
      const hx = x + Math.cos(ang) * u * 1.1, hy = y - u * 1.6 + Math.sin(ang) * u * 1.1;
      g.strokeStyle = '#6b3fa0';
      g.lineWidth = u * 0.35;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(x + u * 0.2, y - u * 1.6); g.lineTo(hx, hy); g.stroke();
      g.strokeStyle = '#5c3b1e';
      g.lineWidth = u * 0.12;
      const fx2 = hx + Math.cos(ang) * u * 0.5, fy2 = hy + Math.sin(ang) * u * 0.5;
      g.beginPath(); g.moveTo(hx, hy); g.lineTo(fx2, fy2); g.stroke();
      g.fillStyle = '#f2c94c';
      g.beginPath(); g.ellipse(fx2 + Math.cos(ang) * u * 0.35, fy2 + Math.sin(ang) * u * 0.35, u * 0.42, u * 0.32, ang, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#2b1a12'; g.lineWidth = 1.5; g.stroke();
    },
    front(g, L, t, low, cheer) {
      // front-row crowd (backs of heads) that jumps when something big happens
      const s = Math.max(7, L.u * 0.5);
      const rnd = PP.rng(77);
      for (let x = s; x < L.w; x += s * 2.3) {
        const ph = rnd() * 6.28;
        const jump = low ? 0 : Math.max(0, Math.sin(t * 14 + ph)) * cheer * s * 0.9;
        crowdPerson(g, x, L.h - s * 0.6 - jump, s, rnd, true);
        if (cheer > 0.4 && !low && rnd() < 0.5) { // arms up
          g.strokeStyle = '#2a1f1c';
          g.lineWidth = s * 0.35;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(x - s * 0.7, L.h - s * 0.6 - jump); g.lineTo(x - s * 0.9, L.h - s * 2.2 - jump);
          g.moveTo(x + s * 0.7, L.h - s * 0.6 - jump); g.lineTo(x + s * 0.9, L.h - s * 2.2 - jump);
          g.stroke();
        }
      }
      // front tassels: white (left) and red (right)
      this.tassel(g, L.left - L.u * 1.6, L.hudH + 52, L.bottom + L.depth * 0.4, '#f1f1f1');
      this.tassel(g, L.right + L.u * 1.6, L.hudH + 52, L.bottom + L.depth * 0.4, '#e03131');
    },
    splash(fx, x, y, u) {
      for (let i = 0; i < 6; i++) fx.spawn({ x, y, vx: (Math.random() - 0.5) * 120, vy: -40 - Math.random() * 40, r: u * 0.2, grow: u * 0.8, drag: 3, life: 0.5, c: 'rgba(240,215,170,0.6)', shape: 'circle' });
    },
  };

  // =====================================================================================
  // 2. KATHMANDU ROOFTOP: night, mountains, temple and stupa, prayer flags, marigold ring
  // =====================================================================================
  const rooftop = {
    id: 'rooftop',
    name: 'Kathmandu Rooftop',
    landing: 'void',
    dust: 'rgba(230,200,180,0.5)',
    edge(dx, dy) { return squareEdge(this.P)(dx, dy); },
    back(g, L) {
      const { w, h } = L;
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#081133');
      gr.addColorStop(0.6, '#23285c');
      gr.addColorStop(1, '#3b2f62');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      const rnd = PP.rng(5);
      g.fillStyle = '#fff';
      for (let i = 0; i < 150; i++) { g.globalAlpha = 0.2 + rnd() * 0.6; g.fillRect(rnd() * w, rnd() * h * 0.55, 1.5, 1.5); }
      g.globalAlpha = 1;
      // moon
      const mx = w * 0.84, my = L.hudH + 70;
      const mg = g.createRadialGradient(mx, my, 10, mx, my, 120);
      mg.addColorStop(0, 'rgba(255,244,214,0.45)');
      mg.addColorStop(1, 'rgba(255,244,214,0)');
      g.fillStyle = mg;
      g.fillRect(mx - 120, my - 120, 240, 240);
      g.fillStyle = '#fdf3d6';
      g.beginPath(); g.arc(mx, my, 32, 0, Math.PI * 2); g.fill();
      // Himalaya: far snowy range + nearer hills
      const base = L.top - L.u * 2;
      const range = (seed, yb, amp, col, snow) => {
        const r = PP.rng(seed);
        g.beginPath();
        g.moveTo(0, yb);
        const pts = [];
        for (let x = 0; x <= w + 60; x += 60 + r() * 60) { const y = yb - amp * (0.4 + r() * 0.6); pts.push([x, y]); g.lineTo(x, y); }
        g.lineTo(w, h); g.lineTo(0, h); g.closePath();
        g.fillStyle = col;
        g.fill();
        if (snow) {
          g.fillStyle = 'rgba(235,242,255,0.85)';
          for (const [x, y] of pts) {
            g.beginPath(); g.moveTo(x, y); g.lineTo(x - 18, y + 22); g.lineTo(x + 16, y + 20); g.closePath(); g.fill();
          }
        }
      };
      range(12, base - 30, 150, '#4d5d94', true);
      range(13, base + 10, 70, '#2c3466', false);
      // city skyline with lit windows
      const city = PP.rng(31);
      for (let x = 0; x < w; x += 30 + city() * 40) {
        const bh = 30 + city() * 70, bw = 26 + city() * 30;
        g.fillStyle = '#191a3a';
        g.fillRect(x, base + 40 - bh, bw, bh + 400);
        g.fillStyle = '#ffcf6b';
        for (let k = 0; k < 4; k++) if (city() < 0.5) g.fillRect(x + 5 + city() * (bw - 12), base + 46 - bh + city() * bh, 4, 5);
      }
      // pagoda temple (left) and stupa (right)
      const pg = (x, y, s) => {
        g.fillStyle = '#1a1230';
        g.fillRect(x - s * 0.5, y - s * 0.9, s, s * 0.9);
        for (let k = 0; k < 3; k++) {
          const wy = y - s * 0.9 - k * s * 0.55, ww = s * (1.5 - k * 0.32);
          g.fillStyle = '#2b1c3f';
          g.beginPath(); g.moveTo(x - ww / 2, wy); g.lineTo(x + ww / 2, wy); g.lineTo(x + ww * 0.3, wy - s * 0.35); g.lineTo(x - ww * 0.3, wy - s * 0.35); g.closePath(); g.fill();
          g.fillStyle = '#1a1230';
          g.fillRect(x - ww * 0.3, wy - s * 0.55, ww * 0.6, s * 0.2);
        }
        g.fillStyle = '#e0a93b';
        g.fillRect(x - 2, y - s * 2.85, 4, s * 0.35);
      };
      pg(L.left - L.u * 4, base + 30, L.u * 2.2);
      const st = (x, y, s) => {
        g.fillStyle = '#e9e4f2';
        g.beginPath(); g.arc(x, y, s, Math.PI, 0); g.fill();
        g.fillRect(x - s * 1.15, y, s * 2.3, s * 0.18);
        g.fillStyle = '#d8d2e6';
        g.fillRect(x - s * 0.32, y - s * 1.35, s * 0.64, s * 0.4);
        g.fillStyle = '#e0a93b';
        g.beginPath(); g.moveTo(x - s * 0.3, y - s * 1.35); g.lineTo(x + s * 0.3, y - s * 1.35); g.lineTo(x, y - s * 2.4); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.25)';
        for (let k = 1; k < 6; k++) { g.beginPath(); g.moveTo(x - s * 0.3 * (1 - k / 7), y - s * 1.35 - k * s * 0.15); g.lineTo(x + s * 0.3 * (1 - k / 7), y - s * 1.35 - k * s * 0.15); g.stroke(); }
      };
      st(L.right + L.u * 4.5, base + 32, L.u * 1.6);
      // flag poles at the back corners
      g.fillStyle = '#6b4a2b';
      g.fillRect(L.left - 6, L.top - L.u * 4.2, 5, L.u * 4.2);
      g.fillRect(L.right + 1, L.top - L.u * 4.2, 5, L.u * 4.2);
    },
    platform(g, L) {
      this.P = L.P;
      const { left, right, top, bottom, u, h } = L;
      // building front, all the way down
      g.fillStyle = '#6e2d22';
      g.fillRect(left, bottom, right - left, h - bottom);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      for (let y = bottom + 8; y < h; y += 9) g.fillRect(left, y, right - left, 1.5);
      // carved wooden windows, warmly lit
      const wy = bottom + L.depth * 0.45;
      for (const k of [-1, 0, 1]) {
        const x = L.cx + k * L.Pp * 0.55;
        g.fillStyle = '#2a170d';
        rr(g, x - u * 0.9, wy, u * 1.8, u * 1.5, 3); g.fill();
        g.fillStyle = '#ffbf5e';
        g.fillRect(x - u * 0.7, wy + u * 0.2, u * 1.4, u * 1.1);
        g.strokeStyle = '#2a170d';
        g.lineWidth = 2;
        for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(x - u * 0.7 + (i * u * 1.4) / 4, wy + u * 0.2); g.lineTo(x - u * 0.7 + (i * u * 1.4) / 4, wy + u * 1.3); g.stroke(); }
        g.beginPath(); g.moveTo(x - u * 0.7, wy + u * 0.75); g.lineTo(x + u * 0.7, wy + u * 0.75); g.stroke();
        g.fillStyle = '#4a2a17';
        g.fillRect(x - u * 1.1, wy - u * 0.2, u * 2.2, u * 0.25);
      }
      // roof edge
      g.fillStyle = '#4a1f17';
      g.fillRect(left - 4, bottom, right - left + 8, 8);
      // terracotta tiles
      const top2 = new Path2D();
      top2.rect(left, top, right - left, bottom - top);
      this.top = top2;
      g.fillStyle = '#b4573b';
      g.fill(top2);
      const rnd = PP.rng(44);
      const ts = u * 0.9;
      for (let y = top; y < bottom; y += ts * L.TILT) {
        for (let x = left; x < right; x += ts) {
          g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,220,190'},${0.04 + rnd() * 0.07})`;
          g.fillRect(x, y, Math.min(ts, right - x), Math.min(ts * L.TILT, bottom - y));
        }
      }
      g.strokeStyle = 'rgba(80,30,20,0.45)';
      g.lineWidth = 1;
      for (let y = top; y <= bottom; y += ts * L.TILT) { g.beginPath(); g.moveTo(left, y); g.lineTo(right, y); g.stroke(); }
      for (let x = left; x <= right; x += ts) { g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke(); }
      // low brick parapet along the back
      g.fillStyle = '#8c3a2b';
      g.fillRect(left, top - u * 0.45, right - left, u * 0.45);
      g.fillStyle = 'rgba(0,0,0,0.2)';
      g.fillRect(left, top - 3, right - left, 3);
      // water tank + marigold pots
      g.fillStyle = '#1f2b3a';
      rr(g, right - u * 2, top - u * 1.6, u * 1.4, u * 1.7, 6); g.fill();
      g.fillStyle = '#2f4257';
      g.beginPath(); g.ellipse(right - u * 1.3, top - u * 1.6, u * 0.7, u * 0.22, 0, 0, Math.PI * 2); g.fill();
      for (const [px, py] of [[left + u * 0.9, bottom - u * 0.9], [right - u * 0.9, bottom - u * 0.9], [left + u * 0.9, top + u * 0.4]]) {
        g.fillStyle = '#8a4b2a';
        rr(g, px - u * 0.45, py - u * 0.1, u * 0.9, u * 0.6, 4); g.fill();
        const f = PP.rng(px | 0);
        for (let i = 0; i < 7; i++) {
          g.fillStyle = f() < 0.5 ? '#ff9f1a' : '#ffd43b';
          g.beginPath(); g.arc(px + (f() - 0.5) * u * 0.9, py - u * 0.2 - f() * u * 0.4, u * 0.18, 0, Math.PI * 2); g.fill();
        }
      }
      // painted ring guide
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = 3;
      g.beginPath(); g.ellipse(L.cx, L.cy, L.Pp * 0.86, L.Th * 0.86, 0, 0, Math.PI * 2); g.stroke();
    },
    ring(g, L, ar, t, shrinking) {
      const u = L.u;
      ellipseRing(g, L, ar, u * 0.42, shrinking ? C.mix('#ff8c00', '#ff2d55', 0.5 + 0.5 * Math.sin(t * 9)) : '#ff8c00');
      ellipseRing(g, L, ar, u * 0.42, '#ffd43b', [u * 0.22, u * 0.26]);
    },
    dynBack(g, L, t, low) {
      // sky lanterns drifting up
      for (let i = 0; i < 4; i++) {
        const period = 26 + i * 7;
        const k = ((t + i * 9) % period) / period;
        const x = L.w * (0.1 + 0.25 * i) + Math.sin(t * 0.5 + i) * 20;
        const y = L.top - k * (L.top - L.hudH + 40);
        g.globalAlpha = Math.min(1, (1 - k) * 2) * 0.9;
        g.fillStyle = '#ffb347';
        rr(g, x - 5, y - 7, 10, 13, 3); g.fill();
        g.fillStyle = 'rgba(255,180,70,0.25)';
        g.beginPath(); g.arc(x, y, 13, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
      // prayer flags on a sagging string between the poles
      const x0 = L.left - 4, x1 = L.right + 4, y0 = L.top - L.u * 4.1, sag = L.u * 1.6;
      g.strokeStyle = 'rgba(255,255,255,0.5)';
      g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, y0 + sag * 2, x1, y0); g.stroke();
      const cols = ['#1c7ed6', '#f8f9fa', '#e03131', '#2f9e44', '#fcc419'];
      const n = 26;
      for (let i = 1; i < n; i++) {
        const k = i / n;
        const x = x0 + (x1 - x0) * k;
        const y = y0 + sag * 4 * k * (1 - k);
        const sway = low ? 0 : Math.sin(t * 3 + i * 0.7) * 3;
        g.fillStyle = cols[i % 5];
        g.beginPath();
        g.moveTo(x - 7, y);
        g.lineTo(x + 7, y);
        g.lineTo(x + 7 + sway, y + 15);
        g.lineTo(x - 7 + sway, y + 15);
        g.closePath();
        g.fill();
      }
    },
    splash() {},
  };

  // =====================================================================================
  // 3. VOLCANO: rock island in a lava sea
  // =====================================================================================
  const volcano = {
    id: 'volcano',
    name: 'Volcano Island',
    landing: 'lava',
    dust: 'rgba(80,70,65,0.6)',
    edge() { return this.P * 0.97; },
    back(g, L) {
      const { w, h } = L;
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#160404');
      gr.addColorStop(0.5, '#4a1006');
      gr.addColorStop(1, '#2a0703');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      // erupting volcano in the distance
      const vx = w * 0.2, vy = L.top - L.u * 0.5;
      g.fillStyle = '#220a06';
      g.beginPath(); g.moveTo(vx - 260, vy + 40); g.lineTo(vx - 40, vy - 170); g.lineTo(vx + 40, vy - 170); g.lineTo(vx + 280, vy + 40); g.closePath(); g.fill();
      const cg = g.createRadialGradient(vx, vy - 175, 5, vx, vy - 175, 120);
      cg.addColorStop(0, 'rgba(255,170,40,0.9)');
      cg.addColorStop(1, 'rgba(255,80,0,0)');
      g.fillStyle = cg;
      g.fillRect(vx - 120, vy - 300, 240, 250);
      g.strokeStyle = '#ff6a00';
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(vx - 20, vy - 168); g.quadraticCurveTo(vx - 50, vy - 80, vx - 90, vy - 10); g.stroke();
      g.beginPath(); g.moveTo(vx + 15, vy - 168); g.quadraticCurveTo(vx + 40, vy - 90, vx + 70, vy - 20); g.stroke();
      // ash clouds
      const r = PP.rng(8);
      for (let i = 0; i < 14; i++) {
        g.fillStyle = `rgba(40,20,20,${0.25 + r() * 0.25})`;
        g.beginPath(); g.ellipse(r() * w, L.hudH + r() * 120, 60 + r() * 90, 18 + r() * 20, 0, 0, Math.PI * 2); g.fill();
      }
      // lava sea
      const sea = L.top - L.u * 0.6;
      const lg = g.createLinearGradient(0, sea, 0, h);
      lg.addColorStop(0, '#d9480f');
      lg.addColorStop(1, '#ff8c00');
      g.fillStyle = lg;
      g.fillRect(0, sea, w, h - sea);
      // cooled crust plates
      const cr = PP.rng(19);
      for (let i = 0; i < 40; i++) {
        const x = cr() * w, y = sea + cr() * (h - sea), s = 15 + cr() * 40;
        g.fillStyle = 'rgba(60,15,5,0.55)';
        g.beginPath();
        for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; const rr2 = s * (0.6 + cr() * 0.4); g.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2 * 0.45); }
        g.closePath();
        g.fill();
      }
      // glow around the island
      const ig = g.createRadialGradient(L.cx, L.cy + L.depth, L.Pp * 0.8, L.cx, L.cy + L.depth, L.Pp * 1.5);
      ig.addColorStop(0, 'rgba(255,200,60,0.55)');
      ig.addColorStop(1, 'rgba(255,120,0,0)');
      g.fillStyle = ig;
      g.fillRect(0, 0, w, h);
    },
    outline(L) {
      // jagged island outline (screen coords), same every redraw
      const r = PP.rng(57);
      const pts = [];
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const k = 1.02 + (r() - 0.5) * 0.08;
        pts.push([L.cx + Math.cos(a) * L.Pp * k, L.cy + Math.sin(a) * L.Th * k]);
      }
      return pts;
    },
    platform(g, L) {
      this.P = L.P;
      const pts = this.outline(L);
      // cliff: the outline pushed down by depth, joined to the top outline's widest points
      const cliff = new Path2D();
      pts.forEach(([x, y], i) => (i ? cliff.lineTo(x, y + L.depth) : cliff.moveTo(x, y + L.depth)));
      cliff.closePath();
      cliff.rect(L.left - L.Pp * 0.02, L.cy, L.Pp * 2.04, L.depth);
      g.fillStyle = '#231a18';
      g.fill(cliff, 'nonzero');
      g.save();
      g.clip(cliff, 'nonzero');
      // lava glow at the waterline
      const lg = g.createLinearGradient(0, L.bottom, 0, L.bottom + L.depth * 1.1);
      lg.addColorStop(0, 'rgba(255,120,0,0)');
      lg.addColorStop(1, 'rgba(255,140,0,0.7)');
      g.fillStyle = lg;
      g.fillRect(L.left - L.Pp * 0.1, L.bottom, L.Pp * 2.2, L.depth * 1.1);
      // rock strata on the cliff
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 2;
      for (let x = L.left; x < L.right; x += 22) { g.beginPath(); g.moveTo(x, L.cy + L.Th * 0.5); g.lineTo(x + 6, L.cy + L.Th + L.depth); g.stroke(); }
      g.restore();
      // top face
      const top2 = new Path2D();
      pts.forEach(([x, y], i) => (i ? top2.lineTo(x, y) : top2.moveTo(x, y)));
      top2.closePath();
      this.top = top2;
      const tg = g.createRadialGradient(L.cx - L.Pp * 0.3, L.cy - L.Th * 0.3, 10, L.cx, L.cy, L.Pp);
      tg.addColorStop(0, '#57493f');
      tg.addColorStop(1, '#342a26');
      g.fillStyle = tg;
      g.fill(top2);
      const r = PP.rng(61);
      for (let i = 0; i < 26; i++) {
        g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},0.06)`;
        g.beginPath(); g.ellipse(L.cx + (r() - 0.5) * L.Pp * 1.6, L.cy + (r() - 0.5) * L.Th * 1.6, 20 + r() * 40, 10 + r() * 16, r() * 3, 0, Math.PI * 2); g.fill();
      }
      // glowing cracks
      g.save();
      g.clip(top2);
      for (let i = 0; i < 9; i++) {
        let x = L.cx + (r() - 0.5) * L.Pp * 1.8, y = L.cy + (r() - 0.5) * L.Th * 1.8;
        const path = [[x, y]];
        for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 70; y += (r() - 0.5) * 40; path.push([x, y]); }
        for (const [lw, col] of [[7, 'rgba(255,120,0,0.25)'], [2.5, '#ffb03a']]) {
          g.lineWidth = lw;
          g.strokeStyle = col;
          g.beginPath();
          path.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py)));
          g.stroke();
        }
      }
      g.restore();
    },
    ring(g, L, ar, t, shrinking) {
      const u = L.u;
      ellipseRing(g, L, ar, u * 0.9, 'rgba(255,120,0,0.22)');
      ellipseRing(g, L, ar, u * 0.45, '#16110f', [u * 0.5, u * 0.18]);
      ellipseRing(g, L, ar, 2.5, shrinking ? C.mix('#ffb03a', '#ffffff', 0.5 + 0.5 * Math.sin(t * 10)) : '#ffb03a');
    },
    dynBack(g, L, t, low) {
      if (low) return;
      // lava bubbles popping around the island
      for (let i = 0; i < 10; i++) {
        const period = 2.4 + (i % 4) * 0.7;
        const k = ((t + i * 1.37) % period) / period;
        const a = i * 2.39;
        const x = L.cx + Math.cos(a) * L.Pp * (1.15 + (i % 3) * 0.12);
        const y = L.cy + L.depth + Math.sin(a) * L.Th * (1.15 + (i % 3) * 0.1);
        if (y < L.top - L.u * 0.4) continue;
        g.globalAlpha = 1 - k;
        g.strokeStyle = '#ffd43b';
        g.lineWidth = 2;
        g.beginPath(); g.ellipse(x, y, 4 + k * 14, (4 + k * 14) * 0.4, 0, 0, Math.PI * 2); g.stroke();
      }
      g.globalAlpha = 1;
    },
    ambient(fx, L, dt, low) {
      if (low || Math.random() > dt * 18) return;
      fx.spawn({ x: Math.random() * L.w, y: L.h + 5, vx: (Math.random() - 0.5) * 20, vy: -60 - Math.random() * 80, r: 1.5 + Math.random() * 2, life: 2.5, c: Math.random() < 0.5 ? '#ffb03a' : '#ff6a00', shape: 'circle' });
    },
    splash(fx, x, y, u) {
      fx.burst(x, y, '#ffb03a', 16, 260);
      fx.burst(x, y, '#ff6a00', 10, 180);
      fx.ring(x, y, u * 0.3, u * 2, '#ffd43b', 0.4);
      for (let i = 0; i < 5; i++) fx.spawn({ x: x + (Math.random() - 0.5) * u, y, vx: 0, vy: -50 - Math.random() * 30, r: u * 0.3, grow: u, drag: 2, life: 0.9, c: 'rgba(220,220,220,0.35)', shape: 'circle' });
    },
  };

  PP.sumoArenas = { list: [stadium, rooftop, volcano], byId: { stadium, rooftop, volcano } };
})();
