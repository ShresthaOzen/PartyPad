/* PartyPad art kit (host screen): easing, cached layers, colour helpers and the "buddy" characters.
 *
 * Everything expensive (gradients, outlines, accessories) is drawn ONCE into small offscreen canvases
 * and reused, so per frame a character costs one drawImage + a few ellipses for the eyes.
 * That keeps the Iris Xe laptop at 60 FPS while still looking rich.
 */
(function () {
  'use strict';
  const PP = window.PP;

  // ------------------------------------------------------------------ easing (t: 0..1)
  PP.ease = {
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inCubic: (t) => t * t * t,
    outBack: (t) => { const c = 1.70158; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; },
    outElastic: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
    clamp01: (t) => (t < 0 ? 0 : t > 1 ? 1 : t),
  };

  // ------------------------------------------------------------------ colour helpers
  function hexRgb(hex) {
    let h = String(hex || '#888888').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [136, 136, 136];
  }
  /** mix(colour, other, k): k=0 -> colour, k=1 -> other. Returns rgb(). */
  function mix(a, b, k) {
    const x = hexRgb(a), y = hexRgb(b);
    return `rgb(${Math.round(x[0] + (y[0] - x[0]) * k)},${Math.round(x[1] + (y[1] - x[1]) * k)},${Math.round(x[2] + (y[2] - x[2]) * k)})`;
  }
  const alpha = (c, a) => { const x = hexRgb(c); return `rgba(${x[0]},${x[1]},${x[2]},${a})`; };
  PP.color = { hexRgb, mix, alpha, light: (c, k) => mix(c, '#ffffff', k), dark: (c, k) => mix(c, '#000000', k) };

  // ------------------------------------------------------------------ cached layer
  /**
   * A full-screen picture that is only redrawn when the size or graphics setting changes
   * (backgrounds, arenas, floors). layer.draw(g, w, h) blits it.
   */
  PP.layer = function (paint) {
    const c = document.createElement('canvas');
    let key = '';
    return {
      draw(g, w, h, extraKey) {
        const s = PP.settings.low ? 0.7 : Math.min(window.devicePixelRatio || 1, 2);
        const k = `${w}x${h}@${s}|${PP.settings.low}|${extraKey || ''}`;
        if (k !== key) {
          key = k;
          c.width = Math.max(1, Math.round(w * s));
          c.height = Math.max(1, Math.round(h * s));
          const x = c.getContext('2d');
          x.setTransform(s, 0, 0, s, 0, 0);
          paint(x, w, h, PP.settings.low);
        }
        g.drawImage(c, 0, 0, w, h);
      },
      invalidate() { key = ''; },
    };
  };

  /** Seeded random (mulberry32) so cached decorations look the same every redraw. */
  PP.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // ------------------------------------------------------------------ buddies (player characters)
  // A round body in the player's colour with a style accessory. Eyes/mouth are drawn live so they
  // can look around, blink and react. Styles: 'brawler' (headband), 'tank' (helmet), 'zippy' (bolt tuft),
  // 'plain'. Add more by adding a case in accessory().
  const spriteCache = new Map();
  const PAD = 1.6; // sprite canvas = body diameter * PAD (room for accessories)

  function accessory(x, R, color, style) {
    const ink = mix(color, '#000000', 0.55);
    if (style === 'brawler') {
      // headband across the forehead + two tails flying out on the right
      x.save();
      x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.clip();
      x.fillStyle = '#f8f4ec';
      x.fillRect(-R, -R * 0.66, R * 2, R * 0.24);
      x.fillStyle = 'rgba(0,0,0,0.12)';
      x.fillRect(-R, -R * 0.47, R * 2, R * 0.05);
      x.restore();
      x.fillStyle = '#f8f4ec';
      x.strokeStyle = ink;
      x.lineWidth = R * 0.06;
      for (const [dy, len] of [[-0.62, 0.55], [-0.48, 0.42]]) {
        x.beginPath();
        x.moveTo(R * 0.86, R * dy - R * 0.06);
        x.lineTo(R * (0.86 + len), R * (dy + 0.1));
        x.lineTo(R * (0.8 + len), R * (dy + 0.22));
        x.lineTo(R * 0.86, R * dy + R * 0.08);
        x.closePath();
        x.fill(); x.stroke();
      }
    } else if (style === 'tank') {
      // steel helmet cap with a rim and rivets
      x.save();
      x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.clip();
      const gr = x.createLinearGradient(0, -R, 0, -R * 0.3);
      gr.addColorStop(0, '#d5dde6');
      gr.addColorStop(1, '#7d8a99');
      x.fillStyle = gr;
      x.fillRect(-R, -R, R * 2, R * 0.66);
      x.fillStyle = '#5b6674';
      x.fillRect(-R, -R * 0.4, R * 2, R * 0.12);
      x.fillStyle = '#e9eef3';
      for (const rx of [-0.5, 0, 0.5]) { x.beginPath(); x.arc(R * rx, -R * 0.34, R * 0.045, 0, Math.PI * 2); x.fill(); }
      x.restore();
    } else if (style === 'zippy') {
      // lightning-bolt tuft sticking up out of the head
      x.beginPath();
      x.moveTo(-R * 0.05, -R * 0.86);
      x.lineTo(R * 0.28, -R * 1.42);
      x.lineTo(R * 0.12, -R * 1.1);
      x.lineTo(R * 0.42, -R * 1.18);
      x.lineTo(R * 0.12, -R * 0.82);
      x.closePath();
      x.fillStyle = '#ffe066';
      x.strokeStyle = '#8a5a00';
      x.lineWidth = R * 0.06;
      x.lineJoin = 'round';
      x.fill(); x.stroke();
    }
  }

  function makeSprite(color, style, R, silhouette) {
    const D = Math.ceil(R * 2 * PAD);
    const c = document.createElement('canvas');
    c.width = c.height = D;
    const x = c.getContext('2d');
    x.translate(D / 2, D / 2);
    if (silhouette) {
      // plain white shape, used for hit flashes
      x.fillStyle = '#fff';
      x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.fill();
      return c;
    }
    if (style === 'zippy') accessory(x, R, color, style); // tuft goes behind the head outline
    // body: soft 3D shading
    const body = x.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R * 1.05);
    body.addColorStop(0, mix(color, '#ffffff', 0.45));
    body.addColorStop(0.45, color);
    body.addColorStop(1, mix(color, '#000000', 0.32));
    x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2);
    x.fillStyle = body;
    x.fill();
    // belly patch
    x.save();
    x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.clip();
    x.beginPath(); x.ellipse(0, R * 0.62, R * 0.62, R * 0.42, 0, 0, Math.PI * 2);
    x.fillStyle = mix(color, '#ffffff', 0.35);
    x.globalAlpha = 0.55;
    x.fill();
    x.restore();
    if (style !== 'zippy') accessory(x, R, color, style);
    // outline + gloss
    x.globalAlpha = 1;
    x.lineWidth = R * (style === 'tank' ? 0.12 : 0.08);
    x.strokeStyle = mix(color, '#000000', 0.55);
    x.beginPath(); x.arc(0, 0, R - x.lineWidth / 2, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.ellipse(-R * 0.38, -R * 0.5, R * 0.22, R * 0.12, -0.6, 0, Math.PI * 2);
    x.fillStyle = 'rgba(255,255,255,0.55)';
    x.fill();
    return c;
  }

  function sprite(color, style, rPx, silhouette) {
    const R = Math.max(6, Math.round(rPx / 4) * 4); // bucket sizes so the cache stays small
    const key = `${color}|${style}|${R}|${silhouette ? 1 : 0}`;
    let c = spriteCache.get(key);
    if (!c) {
      if (spriteCache.size > 200) spriteCache.clear();
      c = makeSprite(color, style, R, silhouette);
      spriteCache.set(key, c);
    }
    return c;
  }

  /**
   * Draw a buddy at (x, y) with body radius r (CSS px).
   * o: { color, style, look:[x,y] (-1..1), squash: 0..0.3 (stretch along `dir`), dir: angle,
   *      blink: bool, mood: 'idle'|'dash'|'hurt'|'win'|'sad', flash: 0..1, alpha, spin: angle }
   */
  function drawBuddy(g, x, y, r, o) {
    o = o || {};
    const color = o.color || '#8b5cf6';
    const style = o.style || 'plain';
    const dpr = PP.settings.low ? 0.7 : Math.min(window.devicePixelRatio || 1, 2);
    const img = sprite(color, style, r * dpr, false);
    const size = r * 2 * PAD;
    g.save();
    g.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
    g.translate(x, y);
    if (o.spin) g.rotate(o.spin);
    const k = o.squash || 0;
    if (k) {
      const a = o.dir || 0;
      g.rotate(a);
      g.scale(1 + k, 1 - k * 0.8);
      g.rotate(-a);
    }
    g.drawImage(img, -size / 2, -size / 2, size, size);
    if (o.flash > 0) {
      g.globalAlpha *= Math.min(1, o.flash);
      g.drawImage(sprite(color, style, r * dpr, true), -size / 2, -size / 2, size, size);
      g.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
    }
    face(g, r, o, style);
    g.restore();
  }

  function face(g, r, o, style) {
    const lx = (o.look && o.look[0]) || 0;
    const ly = (o.look && o.look[1]) || 0;
    const mood = o.mood || 'idle';
    const ex = r * 0.3, ey = r * (style === 'tank' ? -0.02 : -0.1) + ly * r * 0.12;
    const cx = lx * r * 0.2;
    const ink = '#1b1530';
    g.lineCap = 'round';
    g.lineWidth = Math.max(1.5, r * 0.09);
    g.strokeStyle = ink;
    for (const side of [-1, 1]) {
      const px = cx + side * ex;
      if (mood === 'hurt') {
        // squeezed > < eyes
        g.beginPath();
        g.moveTo(px - side * r * 0.12, ey - r * 0.1);
        g.lineTo(px + side * r * 0.08, ey);
        g.lineTo(px - side * r * 0.12, ey + r * 0.1);
        g.stroke();
      } else if (o.blink || mood === 'win') {
        // closed / happy arcs
        g.beginPath();
        if (mood === 'win') g.arc(px, ey + r * 0.05, r * 0.13, Math.PI * 1.1, Math.PI * 1.9);
        else { g.moveTo(px - r * 0.13, ey); g.lineTo(px + r * 0.13, ey); }
        g.stroke();
      } else {
        g.beginPath();
        g.ellipse(px, ey, r * 0.19, r * (mood === 'dash' ? 0.2 : 0.24), 0, 0, Math.PI * 2);
        g.fillStyle = '#fff';
        g.fill();
        g.beginPath();
        g.arc(px + lx * r * 0.08, ey + ly * r * 0.09, r * 0.105, 0, Math.PI * 2);
        g.fillStyle = ink;
        g.fill();
        if (mood === 'dash') { // angry brows
          g.beginPath();
          g.moveTo(px - side * r * 0.2, ey - r * 0.3);
          g.lineTo(px + side * r * 0.12, ey - r * 0.2);
          g.stroke();
        }
      }
    }
    // mouth
    const my = ey + r * 0.36;
    g.beginPath();
    if (mood === 'dash' || mood === 'hurt') {
      g.ellipse(cx, my, r * 0.11, r * (mood === 'hurt' ? 0.08 : 0.12), 0, 0, Math.PI * 2);
      g.fillStyle = ink;
      g.fill();
    } else if (mood === 'sad') {
      g.arc(cx, my + r * 0.1, r * 0.12, Math.PI * 1.15, Math.PI * 1.85);
      g.stroke();
    } else {
      g.arc(cx, my - r * 0.06, r * (mood === 'win' ? 0.18 : 0.12), Math.PI * 0.15, Math.PI * 0.85);
      g.stroke();
    }
  }

  PP.buddy = { draw: drawBuddy, sprite };

  // ------------------------------------------------------------------ small UI drawing helpers
  /** Rounded "pill" label, e.g. name tags. Returns its width. */
  PP.draw.pill = function (g, str, x, y, size, bg, fg, align) {
    g.font = `800 ${size}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
    const tw = g.measureText(str).width;
    const w = tw + size * 1.1, h = size * 1.55;
    const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
    PP.draw.roundRect(g, left, y - h / 2, w, h, h / 2);
    g.fillStyle = bg;
    g.fill();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = fg || '#fff';
    g.fillText(str, left + w / 2, y + 1);
    return w;
  };

  /** One spectator (body + head) for stadium crowds; draw many into a cached PP.layer. back = seen from behind. */
  PP.crowdPerson = function (g, x, y, s, rnd, back) {
    const shirts = ['#c0392b', '#2e86de', '#f1c40f', '#27ae60', '#8e44ad', '#e67e22', '#ecf0f1', '#34495e', '#d35400', '#16a085'];
    g.fillStyle = shirts[Math.floor(rnd() * shirts.length)];
    PP.draw.roundRect(g, x - s * 0.9, y - s * 0.2, s * 1.8, s * 1.4, s * 0.6);
    g.fill();
    g.beginPath();
    g.arc(x, y - s * 0.75, s * 0.62, 0, Math.PI * 2);
    g.fillStyle = back ? '#2a1f1c' : (PP.SKINS || ['#e3ae84'])[Math.floor(rnd() * 6) % (PP.SKINS ? PP.SKINS.length : 1)];
    g.fill();
    if (!back) {
      g.beginPath();
      g.arc(x, y - s * 0.95, s * 0.6, Math.PI, Math.PI * 2);
      g.fillStyle = rnd() < 0.2 ? '#bbb' : '#2a1f1c';
      g.fill();
    }
  };

  /** Big text with a thick dark outline (readable over anything, from across the room). */
  PP.draw.bigText = function (g, str, x, y, size, color, outline) {
    g.font = `900 ${size}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(4, size * 0.14);
    g.strokeStyle = outline || 'rgba(14,10,43,0.9)';
    g.strokeText(str, x, y);
    g.fillStyle = color || '#fff';
    g.fillText(str, x, y);
  };
})();
