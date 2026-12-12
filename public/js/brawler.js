/* PartyPad art kit: side-view cartoon fighters (Brawl), drawn in code with a simple skeleton.
 *
 *   PP.brawler.pose(fighterState, time)  -> target pose (joint angles) for a server fighter state
 *   PP.brawler.blend(cur, target, k)      -> smooth pose changes (call every frame)
 *   PP.brawler.draw(g, x, y, s, o)        -> full body standing on (x, y); s = pixels per world unit
 *        o: { style: 'blaze'|'rocky'|'kiko', color, skin, f: facing -1|1, pose, flash 0..1, glow, alpha }
 *   PP.brawler.portrait(g, x, y, r, o)    -> head only (HUD)
 *
 * Angles: 0 = limb hanging straight down, PI/2 = pointing forward (the way the fighter faces), PI = up.
 * Pose: { lean, aBu, aBl, aFu, aFl, lBu, lBl, lFu, lFl, rot, lift, tilt }  (B = back limb, F = front limb,
 *        u = upper part, l = lower part). The hips sit so the lower foot touches the floor unless `lift` is set.
 */
(function () {
  'use strict';
  const PP = window.PP;
  const INK = '#1f1a24';
  const PI = Math.PI;
  const STYLE = {
    blaze: { scale: 1, wide: 1, hair: 'spiky', hairColor: '#1d1716', extra: 'headband', pants: 'dark', skin: '#e3ae84' },
    rocky: { scale: 1.12, wide: 1.35, hair: 'bald', hairColor: '#3b2416', extra: 'beard', pants: 'brown', skin: '#a26c47' },
    kiko: { scale: 0.95, wide: 0.88, hair: 'pony', hairColor: '#2b1d3a', extra: 'mask', pants: 'same', skin: '#f3c9a6' },
  };
  // body lengths in world units (a standing fighter is ~150 tall)
  const TH = 36, SH = 35, TO = 46, UA = 27, FA = 27, HEAD = 17;

  const P = (o) => Object.assign({ lean: 0, aBu: 0.9, aBl: 2.3, aFu: 1.1, aFl: 2.5, lBu: -0.25, lBl: -0.45, lFu: 0.35, lFl: 0.05, rot: 0, lift: 0, tilt: 0, lw: 0, lv: 0 }, o);
  const POSES = {
    idle: (t) => P({ lean: 0.08 + Math.sin(t * 5) * 0.02, lBu: -0.3, lBl: -0.5 + Math.sin(t * 5) * 0.05, lFu: 0.4, lFl: 0.05 }),
    walk: (t) => { const w = Math.sin(t * 11); return P({ lean: 0.12, lBu: -0.1 - w * 0.45, lBl: -0.35 - Math.max(0, w) * 0.4, lFu: 0.2 + w * 0.45, lFl: -0.1 - Math.max(0, -w) * 0.4 }); },
    crouch: () => P({ lean: 0.35, lBu: 1.2, lBl: -0.6, lFu: 1.5, lFl: -0.1, aFu: 1.3, aFl: 2.6, aBu: 1.0, aBl: 2.4 }),
    jump: () => P({ lean: 0.1, lBu: 0.9, lBl: -0.6, lFu: 1.4, lFl: 0.2, aFu: 1.6, aBu: 2.4, aBl: 2.8, lift: 1 }),
    block: () => P({ lean: -0.15, aFu: 0.9, aFl: 2.9, aBu: 0.7, aBl: 2.9, lBu: -0.4, lBl: -0.5, lFu: 0.3 }),
    crouchBlock: () => P({ lean: 0.2, lBu: 1.2, lBl: -0.6, lFu: 1.5, lFl: -0.1, aFu: 1.0, aFl: 2.9, aBu: 0.8, aBl: 2.9 }),
    hit: () => P({ lean: -0.45, aFu: -0.4, aFl: 0.3, aBu: -0.8, aBl: -0.2, lBu: -0.5, lBl: -0.4, lFu: 0.4, lFl: 0.2, tilt: -0.4 }),
    air: () => P({ lean: -0.5, aFu: 2.2, aFl: 2.6, aBu: -1.5, aBl: -1.2, lBu: -0.6, lBl: -0.2, lFu: 0.8, lFl: 0.3, lift: 1, tilt: -0.3 }),
    down: () => P({ lean: 0, aFu: 0.4, aFl: 0.6, aBu: -0.3, aBl: -0.2, lBu: -0.1, lBl: -0.1, lFu: 0.15, lFl: 0.1, rot: -PI / 2, lift: 1, lw: 1, lv: 16 }),
    getup: () => P({ lean: 0.6, lBu: 1.3, lBl: -0.8, lFu: 1.6, lFl: -0.2, aFu: 0.4, aFl: 0.3, aBu: 0.1, aBl: 0.2 }),
    dodge: (t) => P({ lean: 0.9, lBu: 1.9, lBl: -0.3, lFu: 2.1, lFl: -0.2, aFu: 1.8, aFl: 0.2, aBu: 1.6, aBl: 0.3, rot: t * 16, lift: 1, lw: 1, lv: 40 }),
    win: (t) => P({ lean: -0.1, aFu: 2.9 + Math.sin(t * 8) * 0.15, aFl: 3.0, aBu: -2.6, aBl: -2.9, lBu: -0.2, lFu: 0.2, lFl: 0 }),
    ko: () => POSES.down(),
  };
  // attacks: [windup pose, hit pose]; the renderer blends windup -> hit through the move
  const ATT = {
    jab: [{ aFu: 0.8, aFl: 2.6 }, { lean: 0.25, aFu: 1.6, aFl: 1.6, aBu: 0.7, aBl: 2.6 }],
    jab2: [{ aBu: 0.6, aBl: 2.5 }, { lean: 0.3, aBu: 1.6, aBl: 1.6, aFu: 0.9, aFl: 2.6 }],
    hook: [{ lean: 0, aFu: 0.6, aFl: 1.4 }, { lean: 0.35, aFu: 1.9, aFl: 1.5, tilt: 0.2 }],
    finisher: [{ lean: -0.1, lFu: 1.8, lFl: 0.5 }, { lean: -0.35, lFu: 1.65, lFl: 1.6, aFu: 1.2, aFl: 2.6, aBu: -0.6, aBl: 0.1 }],
    kick: [{ lFu: 1.2, lFl: 0.3 }, { lean: -0.25, lFu: 1.55, lFl: 1.45, aBu: -0.5, aBl: 0.3 }],
    round: [{ lean: -0.2, lFu: 1.8, lFl: 0.6 }, { lean: -0.5, lFu: 2.1, lFl: 2.0, aBu: -0.7, aBl: 0.2, aFu: 1.0, aFl: 2.2 }],
    upper: [{ lean: 0.4, lBu: 1.1, lBl: -0.5, lFu: 1.4, lFl: -0.1, aFu: 0.6, aFl: 1.2 }, { lean: -0.05, aFu: 2.9, aFl: 3.05, lBu: -0.1, lBl: -0.1, lFu: 0.2, tilt: -0.2 }],
    sweep: [{ lean: 0.5, lBu: 1.3, lBl: -0.7, lFu: 1.3, lFl: 0.4, lw: 1, lv: 30 }, { lean: 0.65, lBu: 1.4, lBl: -0.8, lFu: 1.57, lFl: 1.57, aFu: 0.3, aFl: 0.2, aBu: 0.1, aBl: 0.1, lw: 1, lv: 26 }],
    airP: [{ aFu: 0.6, aFl: 2.6, lift: 1, lBu: 0.8, lBl: -0.5, lFu: 1.2 }, { lean: 0.3, aFu: 1.1, aFl: 1.0, lift: 1, lBu: 0.8, lBl: -0.5, lFu: 1.2, lFl: 0.2 }],
    airK: [{ lift: 1, lFu: 1.6, lFl: 0.2, lBu: 0.9, lBl: -0.7 }, { lean: -0.2, lift: 1, lFu: 0.75, lFl: 0.75, lBu: 1.5, lBl: -0.3, aFu: 2.4, aFl: 2.6, aBu: 2.0, aBl: 2.4 }],
    // specials (by slot; the style picks the look)
    'blaze:sp1': [{ lean: 0.2, aFu: 0.5, aFl: 2.4 }, { lean: 0.55, aFu: 1.6, aFl: 1.6, lBu: -0.8, lBl: -0.6, lFu: 0.9, lFl: 0.4 }],
    'blaze:sp2': [{ lean: -0.1, aFu: 0.4, aFl: 1.0, aBu: 0.4, aBl: 1.0 }, { lean: 0.25, aFu: 1.6, aFl: 1.6, aBu: 1.5, aBl: 1.6 }],
    'blaze:super': [{ lean: -0.2, aFu: 0.2, aFl: 0.6, aBu: 0.1, aBl: 0.5, lBu: -0.6, lFu: 0.6 }, { lean: 0.3, aFu: 1.6, aFl: 1.6, aBu: 1.5, aBl: 1.6, lBu: -0.7, lFu: 0.7 }],
    'rocky:sp1': [{ lean: 0.4, aFu: 0.3, aFl: 1.8 }, { lean: 0.8, aFu: 0.4, aFl: 2.2, aBu: 0.2, aBl: 1.9, lBu: -0.9, lBl: -0.6, lFu: 0.9, lFl: 0.5 }],
    'rocky:sp2': [{ lean: -0.15, aFu: 3.0, aFl: 3.1, aBu: 2.9, aBl: 3.1, lift: 1 }, { lean: 0.5, aFu: 0.9, aFl: 0.4, aBu: 0.8, aBl: 0.4, lBu: 1.0, lBl: -0.5, lFu: 1.3, lFl: 0 }],
    'rocky:super': [{ lean: -0.2, aFu: 3.0, aFl: 3.1, aBu: 2.9, aBl: 3.1 }, { lean: 0.6, aFu: 0.6, aFl: 0.2, aBu: 0.5, aBl: 0.2, lBu: 1.1, lBl: -0.5, lFu: 1.4, lFl: 0 }],
    'kiko:sp1': [{ lean: 0.3, aFu: 1.6, aFl: 1.6 }, { lean: 0.3, aBu: 1.6, aBl: 1.6, aFu: 0.9, aFl: 2.6 }],
    'kiko:sp2': [{ lift: 1, lFu: 1.2, lFl: 0.3, lBu: 0.9, lBl: -0.6 }, { lift: 1, lean: -0.3, lFu: 1.5, lFl: 1.5, lBu: 0.6, lBl: -0.8, aFu: 2.3, aBu: -1.2 }],
    'kiko:super': [{ lean: 0.4, aFu: 1.6, aFl: 1.6 }, { lean: 0.1, lFu: 2.0, lFl: 1.9, aBu: 1.6, aBl: 1.6 }],
  };

  function pose(s, t) {
    if (s.out) return POSES.down();
    if (s.st === 'attack' && s.mv) {
      const key = ATT[s.mv] ? s.mv : `${s.ch}:${s.mv}`;
      const a = ATT[key] || ATT.jab;
      const base = s.crouch || s.mv === 'sweep' ? POSES.crouch() : s.y > 0 ? POSES.jump() : POSES.idle(t);
      // flurry flickers between its two frames
      const which = s.mv === 'sp1' && s.ch === 'kiko' ? (Math.floor(t * 18) % 2) : s.ph >= 1 ? 1 : 0;
      return Object.assign(base, a[which]);
    }
    switch (s.st) {
      case 'walk': return s.block ? POSES.block() : POSES.walk(t * (s.vx * s.f < 0 ? -1 : 1));
      case 'crouch': return s.block ? POSES.crouchBlock() : POSES.crouch();
      case 'jump': return POSES.jump();
      case 'blockstun': return s.crouch ? POSES.crouchBlock() : POSES.block();
      case 'hitstun': return s.y > 4 ? POSES.air() : POSES.hit();
      case 'knockdown': return POSES.down();
      case 'getup': return POSES.getup();
      case 'dodge': return POSES.dodge(t);
      case 'win': return POSES.win(t);
      default: return POSES.idle(t);
    }
  }

  function blend(cur, tgt, k) {
    if (!cur) return Object.assign({}, tgt);
    for (const key in tgt) {
      const a = cur[key] === undefined ? tgt[key] : cur[key];
      if (key === 'rot' && Math.abs(tgt.rot - a) > 3) { cur.rot = tgt.rot; continue; } // spinning: don't unwind
      cur[key] = a + (tgt[key] - a) * k;
    }
    for (const key in cur) if (!(key in tgt)) cur[key] *= 1 - k;
    return cur;
  }

  const dirv = (a, len) => [Math.sin(a) * len, Math.cos(a) * len];
  function seg(g, x1, y1, x2, y2, w, c, lw) {
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2);
    g.lineWidth = w + lw * 2; g.strokeStyle = INK; g.stroke();
    g.lineWidth = w; g.strokeStyle = c; g.stroke();
  }
  function ball(g, x, y, r, c, lw) {
    g.beginPath(); g.arc(x, y, Math.max(0.5, r), 0, PI * 2);
    g.fillStyle = c; g.fill(); g.lineWidth = lw; g.strokeStyle = INK; g.stroke();
  }

  /** Full body. (x, y) = point on the floor under the fighter, s = px per world unit. */
  function drawFighter(g, x, y, s, o) {
    const st = STYLE[o.style] || STYLE.blaze;
    const p = o.pose;
    const k = s * st.scale;
    const C = PP.color;
    const main = o.color || '#ff5d73';
    const dark = C.dark(main, 0.3);
    const skin = o.skin || st.skin;
    const pants = st.pants === 'same' ? C.dark(main, 0.45) : st.pants === 'brown' ? '#5c3d2e' : '#2b2b3a';
    const lw = Math.max(1, 1.8 * s);
    const W = st.wide;
    g.save();
    g.translate(x, y);
    if (o.alpha !== undefined) g.globalAlpha = o.alpha;
    // ground shadow
    g.fillStyle = 'rgba(0,0,0,0.25)';
    const air = o.air || 0;
    g.beginPath(); g.ellipse(0, air, 34 * k * W * Math.max(0.4, 1 - air / 400), 7 * k, 0, 0, PI * 2); g.fill();
    g.scale(o.f < 0 ? -1 : 1, 1);
    g.lineCap = 'round'; g.lineJoin = 'round';

    // hip height: the lower foot stands on the floor (unless airborne / lying)
    const legY = (u, l) => Math.cos(u) * TH + Math.cos(l) * SH;
    let hipY = Math.max(legY(p.lBu, p.lBl), legY(p.lFu, p.lFl), 18);
    hipY += (70 - hipY) * Math.min(1, Math.max(0, p.lift));
    hipY += (p.lv - hipY) * Math.min(1, Math.max(0, p.lw));
    g.translate(0, -hipY * k);
    if (p.rot) g.rotate(p.rot);
    const hip = [0, 0];
    const neck = [Math.sin(p.lean) * TO * k, -Math.cos(p.lean) * TO * k];
    const sh = [neck[0] * 0.92, neck[1] * 0.92];
    const limb = (root, au, al, l1, l2, w1, w2, c1, c2, endR, endC) => {
      const [ax, ay] = dirv(au, l1 * k), [bx, by] = dirv(al, l2 * k);
      const e = [root[0] + ax, root[1] + ay], h = [e[0] + bx, e[1] + by];
      seg(g, root[0], root[1], e[0], e[1], w1 * k, c1, lw);
      seg(g, e[0], e[1], h[0], h[1], w2 * k, c2, lw);
      if (endR) ball(g, h[0], h[1], endR * k, endC, lw);
      return h;
    };
    const shoe = (h, a) => { // feet: a little boot pointing forward
      g.beginPath(); g.ellipse(h[0] + 4 * k, h[1], 9 * k, 5 * k, a, 0, PI * 2);
      g.fillStyle = st.pants === 'brown' ? '#3b2416' : '#212529'; g.fill(); g.lineWidth = lw; g.strokeStyle = INK; g.stroke();
    };
    const glove = o.style === 'rocky' ? '#f1f3f5' : main;
    // back arm, back leg
    limb(sh, p.aBu, p.aBl, UA, FA, 11 * W, 10 * W, o.style === 'rocky' ? skin : C.dark(main, 0.15), skin, 7.5 * W, C.dark(glove, 0.15));
    const bf = limb(hip, p.lBu, p.lBl, TH, SH, 15 * W, 13 * W, C.dark(pants, 0.15), C.dark(pants, 0.15));
    shoe(bf, p.lBl - PI / 2 + PI / 2 * 0);
    // torso
    g.save();
    g.translate(neck[0] / 2, neck[1] / 2);
    g.rotate(p.lean);
    const tw = 19 * k * W, th = TO * k * 0.62;
    g.beginPath(); g.ellipse(0, 0, tw, th, 0, 0, PI * 2);
    const top = o.style === 'rocky' ? '#adb5bd' : main;
    g.fillStyle = top; g.fill(); g.lineWidth = lw; g.strokeStyle = INK; g.stroke();
    if (o.style === 'blaze') { // gi: open V + belt
      g.fillStyle = skin; g.beginPath(); g.moveTo(-tw * 0.1, -th * 0.95); g.lineTo(tw * 0.55, -th * 0.95); g.lineTo(tw * 0.2, -th * 0.2); g.closePath(); g.fill();
      g.fillStyle = '#1f1a24'; g.fillRect(-tw, th * 0.45, tw * 2, th * 0.22);
    } else if (o.style === 'rocky') { // tank top straps + belt in player colour
      g.fillStyle = skin; g.beginPath(); g.ellipse(tw * 0.2, -th * 0.75, tw * 0.6, th * 0.3, 0, 0, PI * 2); g.fill();
      g.fillStyle = main; g.fillRect(-tw, th * 0.45, tw * 2, th * 0.3);
      g.fillStyle = '#ffd43b'; g.fillRect(-tw * 0.2, th * 0.45, tw * 0.4, th * 0.3);
    } else { // ninja sash
      g.fillStyle = C.dark(main, 0.5); g.beginPath(); g.moveTo(-tw, -th * 0.4); g.lineTo(tw, th * 0.3); g.lineTo(tw, th * 0.55); g.lineTo(-tw, -th * 0.15); g.fill();
      g.fillStyle = '#fff'; g.fillRect(-tw, th * 0.45, tw * 2, th * 0.15);
    }
    g.restore();
    // front leg
    const ff = limb(hip, p.lFu, p.lFl, TH, SH, 15 * W, 13 * W, pants, pants);
    shoe(ff, 0);
    // head
    const hr = HEAD * k * (o.style === 'rocky' ? 1.05 : 1);
    const hx = neck[0] + Math.sin(p.lean) * hr * 0.9, hy = neck[1] - Math.cos(p.lean) * hr * 0.9;
    g.save();
    g.translate(hx, hy);
    g.rotate(p.lean * 0.5 + (p.tilt || 0));
    // ponytail / headband tails go behind the head
    if (st.hair === 'pony') {
      g.strokeStyle = st.hairColor; g.lineWidth = 6 * k;
      g.beginPath(); g.moveTo(-hr * 0.7, -hr * 0.3); g.quadraticCurveTo(-hr * 1.8, -hr * 0.1 + Math.sin((o.t || 0) * 9) * 3 * k, -hr * 2.1, hr * 0.6); g.stroke();
    }
    if (st.extra === 'headband') {
      g.strokeStyle = main; g.lineWidth = 3.5 * k;
      const wv = Math.sin((o.t || 0) * 12) * 3 * k;
      g.beginPath(); g.moveTo(-hr * 0.8, -hr * 0.35); g.quadraticCurveTo(-hr * 1.6, -hr * 0.4 + wv, -hr * 2.2, -hr * 0.1 - wv); g.stroke();
      g.beginPath(); g.moveTo(-hr * 0.8, -hr * 0.3); g.quadraticCurveTo(-hr * 1.5, hr * 0.1 - wv, -hr * 1.9, hr * 0.4 + wv); g.stroke();
    }
    ball(g, 0, 0, hr, skin, lw);
    // ear
    ball(g, -hr * 0.25, hr * 0.05, hr * 0.2, skin, lw * 0.8);
    // hair
    g.fillStyle = st.hairColor;
    if (st.hair === 'spiky') {
      g.beginPath(); g.moveTo(-hr * 1.05, hr * 0.05);
      for (let i = 0; i <= 6; i++) { const a = PI + (i / 6) * PI * 0.95; const rr = i % 2 ? hr * 1.45 : hr * 1.0; g.lineTo(Math.cos(a) * rr - hr * 0.1, Math.sin(a) * rr); }
      g.lineTo(hr * 0.6, -hr * 0.55); g.closePath(); g.fill(); g.lineWidth = lw * 0.8; g.strokeStyle = INK; g.stroke();
    } else if (st.hair === 'pony') {
      g.beginPath(); g.arc(-hr * 0.1, -hr * 0.1, hr * 1.02, PI * 0.95, PI * 2.05); g.closePath(); g.fill(); g.lineWidth = lw * 0.8; g.strokeStyle = INK; g.stroke();
    }
    if (st.extra === 'headband') { g.fillStyle = main; g.fillRect(-hr * 0.95, -hr * 0.5, hr * 1.9, hr * 0.3); }
    // face (looking forward = +x)
    const blink = ((o.t || 0) * 0.7 + (o.seed || 0)) % 3 < 0.08;
    g.fillStyle = INK;
    if (o.hurt) {
      g.lineWidth = 2 * k; g.strokeStyle = INK;
      g.beginPath(); g.moveTo(hr * 0.35, -hr * 0.35); g.lineTo(hr * 0.65, -hr * 0.05); g.moveTo(hr * 0.65, -hr * 0.35); g.lineTo(hr * 0.35, -hr * 0.05); g.stroke();
    } else if (blink) g.fillRect(hr * 0.38, -hr * 0.2, hr * 0.3, hr * 0.08);
    else {
      g.beginPath(); g.ellipse(hr * 0.52, -hr * 0.18, hr * 0.13, hr * 0.2, 0, 0, PI * 2); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(hr * 0.56, -hr * 0.25, hr * 0.05, 0, PI * 2); g.fill();
      // angry brow
      g.strokeStyle = INK; g.lineWidth = 2.2 * k; g.beginPath(); g.moveTo(hr * 0.3, -hr * 0.5); g.lineTo(hr * 0.75, -hr * 0.38); g.stroke();
    }
    if (st.extra === 'mask') {
      g.fillStyle = C.dark(main, 0.45); g.beginPath(); g.moveTo(-hr * 0.2, hr * 0.12); g.lineTo(hr * 1.02, hr * 0.08); g.lineTo(hr * 0.75, hr * 0.75); g.lineTo(-hr * 0.1, hr * 0.85); g.closePath(); g.fill();
    } else if (st.extra === 'beard') {
      g.fillStyle = st.hairColor; g.beginPath(); g.moveTo(-hr * 0.1, hr * 0.2); g.quadraticCurveTo(hr * 0.4, hr * 1.5, hr * 1.0, hr * 0.25); g.lineTo(hr * 0.75, hr * 0.35); g.quadraticCurveTo(hr * 0.5, hr * 0.15, hr * 0.2, hr * 0.35); g.closePath(); g.fill();
    } else {
      g.strokeStyle = INK; g.lineWidth = 1.8 * k;
      g.beginPath(); if (o.hurt) g.arc(hr * 0.62, hr * 0.5, hr * 0.15, PI, 0); else { g.moveTo(hr * 0.45, hr * 0.42); g.lineTo(hr * 0.85, hr * 0.38); } g.stroke();
    }
    g.restore();
    // front arm on top
    limb(sh, p.aFu, p.aFl, UA, FA, 11 * W, 10 * W, o.style === 'rocky' ? skin : main, skin, 8 * W, glove);
    g.restore();
  }

  function portrait(g, x, y, r, o) {
    const st = STYLE[o.style] || STYLE.blaze;
    g.save();
    g.translate(x, y);
    if (o.f < 0) g.scale(-1, 1);
    const pose = POSES.idle(0);
    drawHeadOnly(g, r, st, o, pose);
    g.restore();
  }
  function drawHeadOnly(g, r, st, o) {
    const lw = Math.max(1, r * 0.1);
    g.lineCap = 'round';
    ball(g, 0, 0, r, o.skin || st.skin, lw);
    g.fillStyle = st.hairColor;
    if (st.hair === 'spiky') {
      g.beginPath(); g.moveTo(-r * 1.05, r * 0.05);
      for (let i = 0; i <= 6; i++) { const a = PI + (i / 6) * PI * 0.95; const rr = i % 2 ? r * 1.45 : r; g.lineTo(Math.cos(a) * rr - r * 0.1, Math.sin(a) * rr); }
      g.lineTo(r * 0.6, -r * 0.55); g.closePath(); g.fill();
      g.fillStyle = o.color; g.fillRect(-r * 0.95, -r * 0.5, r * 1.9, r * 0.3);
    } else if (st.hair === 'pony') { g.beginPath(); g.arc(-r * 0.1, -r * 0.1, r * 1.02, PI * 0.95, PI * 2.05); g.closePath(); g.fill(); }
    g.fillStyle = INK;
    g.beginPath(); g.ellipse(r * 0.5, -r * 0.18, r * 0.13, r * 0.2, 0, 0, PI * 2); g.fill();
    if (st.extra === 'mask') { g.fillStyle = PP.color.dark(o.color, 0.45); g.beginPath(); g.moveTo(-r * 0.2, r * 0.12); g.lineTo(r * 1.02, r * 0.08); g.lineTo(r * 0.75, r * 0.75); g.lineTo(-r * 0.1, r * 0.85); g.closePath(); g.fill(); }
    if (st.extra === 'beard') { g.fillStyle = st.hairColor; g.beginPath(); g.moveTo(-r * 0.1, r * 0.2); g.quadraticCurveTo(r * 0.4, r * 1.5, r, r * 0.25); g.closePath(); g.fill(); }
  }

  PP.brawler = { pose, blend, draw: drawFighter, portrait, POSES };
})();
