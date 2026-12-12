/* PartyPad shared helpers for the host screen (the "graphics kit") */
(function () {
  'use strict';
  const PP = (window.PP = window.PP || {});

  // ------------------------------------------------------------------ settings
  // low: render at lower resolution, fewer particles, no glow. fps: show FPS meter.
  PP.settings = { low: false, fps: false };
  try {
    Object.assign(PP.settings, JSON.parse(localStorage.getItem('pp_gfx') || '{}'));
  } catch (e) { /* storage unavailable: keep defaults */ }
  const listeners = [];
  PP.setSetting = function (k, v) {
    PP.settings[k] = v;
    try { localStorage.setItem('pp_gfx', JSON.stringify(PP.settings)); } catch (e) { /* ignore */ }
    listeners.forEach((fn) => fn(PP.settings));
  };
  PP.onSettings = (fn) => listeners.push(fn);
  const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)');
  PP.reducedMotion = () => REDUCED_MOTION.matches;

  // ------------------------------------------------------------------ DOM helpers
  PP.el = function (tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  PP.avatar = function (p, extraCls) {
    const a = PP.el('span', 'avatar' + (extraCls ? ' ' + extraCls : ''), p.avatar || '🙂');
    a.style.setProperty('--c', p.color || '#888');
    return a;
  };

  PP.toast = function (msg) {
    let t = document.getElementById('toast');
    if (!t) {
      t = PP.el('div', 'toast');
      t.id = 'toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(PP._toastT);
    PP._toastT = setTimeout(() => t.classList.remove('show'), 2600);
  };

  // ------------------------------------------------------------------ FPS meter
  (function fpsMeter() {
    let box = null, frames = 0, last = performance.now();
    function loop(now) {
      frames++;
      if (now - last >= 500) {
        const fps = Math.round((frames * 1000) / (now - last));
        frames = 0;
        last = now;
        if (PP.settings.fps) {
          if (!box) { box = PP.el('div', 'fps'); document.body.appendChild(box); }
          box.hidden = false;
          box.textContent = `${fps} FPS${PP.settings.low ? ' · low gfx' : ''}`;
          box.classList.toggle('bad', fps < 40);
        } else if (box) box.hidden = true;
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  })();

  // ------------------------------------------------------------------ canvas stage
  /**
   * A full-size <canvas> inside `container` that redraws every animation frame.
   * draw(g, w, h, dt) works in CSS pixels; in low graphics mode the canvas renders at
   * a lower resolution and the browser scales it up (much cheaper on weak GPUs).
   */
  PP.canvasStage = function (container, draw) {
    const canvas = document.createElement('canvas');
    canvas.className = 'stage-canvas';
    container.appendChild(canvas);
    const g = canvas.getContext('2d', { alpha: true });
    let w = 1, h = 1, scale = 1, raf = 0, stopped = false, last = performance.now();
    function resize() {
      const r = container.getBoundingClientRect();
      scale = PP.settings.low ? 0.7 : Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, Math.floor(r.width));
      h = Math.max(1, Math.floor(r.height));
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    PP.onSettings(resize);
    resize();
    function frame(now) {
      if (stopped) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.clearRect(0, 0, w, h);
      try { draw(g, w, h, dt); } catch (e) { console.error(e); }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return {
      destroy() {
        stopped = true;
        cancelAnimationFrame(raf);
        ro.disconnect();
        canvas.remove();
      },
    };
  };

  // ------------------------------------------------------------------ drawing
  // Colour emoji are slow to draw as text every frame, so each emoji+size is drawn
  // once into a small offscreen canvas and reused.
  const emojiCache = new Map();
  function emojiSprite(str, size) {
    const s = Math.max(4, Math.round(size / 2) * 2);
    const key = str + '|' + s;
    let c = emojiCache.get(key);
    if (c) return c;
    if (emojiCache.size > 400) emojiCache.clear();
    const dim = Math.ceil(s * 1.35);
    c = document.createElement('canvas');
    c.width = c.height = dim;
    const x = c.getContext('2d');
    x.font = `${s}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(str, dim / 2, dim / 2 + s * 0.06);
    emojiCache.set(key, c);
    return c;
  }

  PP.draw = {
    roundRect(g, x, y, w, h, r) {
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
    },
    text(g, str, x, y, size, color, align, weight) {
      g.font = `${weight || 800} ${size}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
      g.textAlign = align || 'center';
      g.textBaseline = 'middle';
      g.fillStyle = color || '#fff';
      g.fillText(str, x, y);
    },
    emoji(g, str, x, y, size) {
      if (size < 2) return;
      const c = emojiSprite(str, size);
      const d = c.width * (size / Math.max(4, Math.round(size / 2) * 2));
      g.drawImage(c, x - d / 2, y - d / 2, d, d);
    },
    /**
     * A player token: coloured disc + avatar. opts: { ring: colour, alpha, glow, label }
     * Low graphics: flat colour, no shadow/glow.
     */
    token(g, x, y, r, meta, opts) {
      opts = opts || {};
      const low = PP.settings.low;
      g.globalAlpha = opts.alpha === undefined ? 1 : opts.alpha;
      if (opts.glow && !low) {
        g.beginPath();
        g.arc(x, y, r * 1.55, 0, Math.PI * 2);
        g.fillStyle = (opts.glowColor || meta.color) + '55';
        g.fill();
      }
      if (!low) {
        g.beginPath();
        g.ellipse(x + r * 0.12, y + r * 0.28, r, r * 0.92, 0, 0, Math.PI * 2);
        g.fillStyle = 'rgba(0,0,0,0.3)';
        g.fill();
      }
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      if (low) g.fillStyle = meta.color;
      else {
        const body = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
        body.addColorStop(0, '#fff');
        body.addColorStop(0.25, meta.color);
        body.addColorStop(1, meta.color);
        g.fillStyle = body;
      }
      g.fill();
      g.lineWidth = Math.max(2, r * (opts.ring ? 0.2 : 0.14));
      g.strokeStyle = opts.ring || 'rgba(0,0,0,0.35)';
      g.stroke();
      PP.draw.emoji(g, meta.avatar, x, y, r * 1.25);
      g.globalAlpha = 1;
      if (opts.label) PP.draw.text(g, opts.label, x, y + r * 1.9, Math.max(12, r * 0.62), '#fff');
    },
    /** Big centred banner text with a dark band behind it. */
    banner(g, w, cy, str, color, size) {
      size = size || Math.min(56, w * 0.06);
      g.fillStyle = 'rgba(10,7,35,0.6)';
      g.fillRect(0, cy - size * 1.25, w, size * 2.5);
      PP.draw.text(g, str, w / 2, cy, size, color || '#fff');
    },
  };

  // ------------------------------------------------------------------ effects
  /**
   * Particles + screen shake. Call fx.apply(g) before drawing the world and fx.draw(g, dt) after.
   *   burst(x, y, colour, n, speed)      square sparks flying outwards
   *   spawn({x, y, vx, vy, r, life, c, shape:'sq'|'circle'|'confetti', grav, grow, drag})
   *   ring(x, y, r0, r1, colour, life)   expanding shockwave circle
   *   confetti(x, y, colours, n)         falling paper pieces
   * Low graphics: fewer particles (spawn() callers should check PP.settings.low for optional ones).
   */
  PP.fx = function () {
    const parts = [];
    const rings = [];
    let shakeT = 0, shakeS = 0;
    const cap = () => { if (parts.length > 400) parts.splice(0, parts.length - 400); };
    return {
      burst(x, y, color, n, speed) {
        const count = PP.settings.low ? Math.ceil(n / 3) : n;
        const sp0 = speed || 260;
        for (let i = 0; i < count; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = sp0 * (0.3 + Math.random());
          parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 2 + Math.random() * 4, life: 0.5, max: 0.5, c: color });
        }
        cap();
      },
      spawn(p) {
        p.max = p.life = p.life || 0.5;
        p.vx = p.vx || 0; p.vy = p.vy || 0;
        p.r = p.r || 3;
        if (p.shape === 'confetti') { p.rot = Math.random() * 6.28; p.vr = (Math.random() - 0.5) * 14; }
        parts.push(p);
        cap();
      },
      ring(x, y, r0, r1, color, life) {
        if (rings.length > 20) rings.shift();
        rings.push({ x, y, r0, r1, c: color, life: life || 0.35, max: life || 0.35 });
      },
      confetti(x, y, colors, n) {
        const count = PP.settings.low ? Math.ceil(n / 3) : n;
        for (let i = 0; i < count; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
          const sp = 250 + Math.random() * 450;
          this.spawn({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 4 + Math.random() * 4, life: 1.6 + Math.random(), c: colors[i % colors.length], shape: 'confetti', grav: 700, drag: 1.6 });
        }
      },
      shake(t, s) {
        if (REDUCED_MOTION.matches) return; // OS "reduce motion" setting: no screen shake
        shakeT = Math.max(shakeT, t);
        shakeS = Math.max(shakeT > 0 ? shakeS : 0, s);
      },
      apply(g, dt) {
        shakeT = Math.max(0, shakeT - (dt || 0));
        if (shakeT > 0) g.translate((Math.random() - 0.5) * shakeS, (Math.random() - 0.5) * shakeS);
        else shakeS = 0;
      },
      draw(g, dt) {
        for (let i = rings.length - 1; i >= 0; i--) {
          const q = rings[i];
          q.life -= dt;
          if (q.life <= 0) { rings.splice(i, 1); continue; }
          const t = 1 - q.life / q.max;
          const e = 1 - (1 - t) * (1 - t) * (1 - t);
          g.globalAlpha = 1 - t;
          g.beginPath();
          g.arc(q.x, q.y, q.r0 + (q.r1 - q.r0) * e, 0, Math.PI * 2);
          g.strokeStyle = q.c;
          g.lineWidth = Math.max(1.5, (q.r1 - q.r0) * 0.12 * (1 - t));
          g.stroke();
        }
        for (let i = parts.length - 1; i >= 0; i--) {
          const q = parts[i];
          q.life -= dt;
          if (q.life <= 0) { parts.splice(i, 1); continue; }
          if (q.drag) { const k = Math.exp(-q.drag * dt); q.vx *= k; q.vy *= k; }
          if (q.grav) q.vy += q.grav * dt;
          if (q.grow) q.r += q.grow * dt;
          q.x += q.vx * dt;
          q.y += q.vy * dt;
          g.globalAlpha = Math.max(0, Math.min(1, (q.life / q.max) * (q.shape === 'confetti' ? 3 : 1)));
          g.fillStyle = q.c;
          if (q.shape === 'circle') {
            g.beginPath();
            g.arc(q.x, q.y, Math.max(0.5, q.r), 0, Math.PI * 2);
            g.fill();
          } else if (q.shape === 'confetti') {
            q.rot += q.vr * dt;
            const sx = Math.cos(q.rot) * q.r;
            g.fillRect(q.x - Math.abs(sx), q.y - q.r * 0.5, Math.max(1, Math.abs(sx) * 2), q.r);
          } else {
            g.fillRect(q.x - q.r, q.y - q.r, q.r * 2, q.r * 2);
          }
        }
        g.globalAlpha = 1;
      },
    };
  };

  // ------------------------------------------------------------------ sound
  /** Tiny WebAudio sound effects (no files needed). Browsers only allow audio after a click/keypress. */
  PP.sfx = (function () {
    let ac = null;
    let muted = false;
    function ensure() {
      if (!ac) {
        try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; }
      }
      if (ac && ac.state === 'suspended') ac.resume();
      return ac;
    }
    function beep(freq, dur, type, vol, delay) {
      if (muted) return;
      const a = ac;
      if (!a || a.state !== 'running') return;
      const t = a.currentTime + (delay || 0);
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
      o.connect(g);
      g.connect(a.destination);
      o.start(t);
      o.stop(t + (dur || 0.12) + 0.03);
    }
    return {
      enable: ensure,
      beep,
      isReady: () => !!ac && ac.state === 'running',
      setMuted: (m) => { muted = m; },
      isMuted: () => muted,
      tick: () => beep(660, 0.08, 'square', 0.07),
      go: () => { beep(880, 0.12, 'square', 0.09); beep(1320, 0.25, 'square', 0.09, 0.1); },
      bump: (s) => beep(120 + Math.min(200, s / 4), 0.1, 'triangle', 0.18),
      hit: () => { beep(160, 0.08, 'square', 0.14); beep(90, 0.12, 'triangle', 0.16, 0.02); },
      dash: () => beep(420, 0.12, 'sawtooth', 0.06),
      out: () => { beep(300, 0.18, 'sawtooth', 0.1); beep(180, 0.3, 'sawtooth', 0.1, 0.12); },
      eat: () => beep(880, 0.07, 'triangle', 0.12),
      lock: () => beep(540, 0.06, 'triangle', 0.1),
      ready: () => beep(740, 0.08, 'triangle', 0.08),
      question: () => { beep(520, 0.1, 'triangle', 0.1); beep(780, 0.14, 'triangle', 0.1, 0.1); },
      reveal: () => { beep(392, 0.12, 'triangle', 0.12); beep(587, 0.2, 'triangle', 0.12, 0.12); },
      finish: () => beep(1046, 0.18, 'triangle', 0.12),
      win: () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.2, 'triangle', 0.14, i * 0.12)),
    };
  })();

  window.PartyGames = window.PartyGames || {};
})();
