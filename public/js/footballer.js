/* PartyPad art kit: cartoon footballers, drawn in code.
 *
 *   PP.footballer.draw(g, x, y, u, opts)   full body standing on the ground point (x, y); u = size unit
 *   PP.footballer.portrait(g, x, y, r, opts) head only (HUD)
 *
 * opts: { shirt, shorts, socks, skin, hair: 0..6, hairColor, number, keeper (gloves), face: [fx, fy],
 *         walk: phase, moving: 0..1, pose: 'idle'|'run'|'kick'|'charge'|'slide'|'down'|'dive'|'hold'|'celebrate'|'sad',
 *         dir: -1|1 (dive / slide side), blink, flash: 0..1, alpha, t: seconds }
 * Same tilted top-down camera as the wrestlers: upright bodies, front view when facing the camera, back view
 * (with shirt number) when facing away.
 */
(function () {
  'use strict';
  const PP = window.PP;
  const INK = '#1f1a24';
  PP.HAIR_COLORS = ['#1d1716', '#3b2416', '#6b4226', '#d9a441', '#b5502a'];
  const C = () => PP.color;

  function ell(g, x, y, rx, ry, fill, stroke, lw) {
    g.beginPath();
    g.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); }
  }
  function limb(g, x1, y1, x2, y2, w, color, lw) {
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineWidth = w + lw * 2;
    g.strokeStyle = INK;
    g.stroke();
    g.lineWidth = w;
    g.strokeStyle = color;
    g.stroke();
  }
  /** Limb drawn in two colours (e.g. sleeve then skin, or sock then skin). k = where the colour changes. */
  function limb2(g, x1, y1, x2, y2, w, c1, c2, k, lw) {
    const mx = x1 + (x2 - x1) * k, my = y1 + (y2 - y1) * k;
    limb(g, x1, y1, x2, y2, w, c2, lw);
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(mx, my);
    g.lineWidth = w; g.strokeStyle = c1; g.stroke();
  }

  function draw(g, x, y, u, o) {
    o = o || {};
    const skin = o.skin || '#e3ae84';
    const shirt = o.shirt || '#e03131';
    const shirtD = C().dark(shirt, 0.25);
    const shorts = o.shorts || '#f8f9fa';
    const socks = o.socks || shirt;
    const pose = o.pose || 'idle';
    const fx = o.face ? o.face[0] : 0;
    const fy = o.face ? o.face[1] : 1;
    const back = fy < -0.45 && Math.abs(fx) < 0.75;
    const side = fx >= 0 ? 1 : -1;
    const turn = Math.max(-1, Math.min(1, fx));
    const mv = o.moving || 0;
    const wp = o.walk || 0;
    const t = o.t || 0;
    const lw = Math.max(1.1, u * 0.065);

    g.save();
    g.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
    g.translate(x, y);
    // whole-body poses on the ground
    const dir = o.dir || side;
    if (pose === 'slide') { g.translate(-dir * u * 0.4, -u * 0.25); g.rotate(-dir * 1.15); }
    else if (pose === 'down') { g.translate(0, -u * 0.3); g.rotate(dir * 1.45); }
    else if (pose === 'dive') { g.translate(dir * u * 0.3, -u * 0.6); g.rotate(dir * 1.25); }
    else if (pose === 'charge') g.rotate(-side * 0.12);
    else if (pose === 'kick') g.rotate(side * 0.1);

    const hip = -u * 0.62;
    const waist = -u * 0.92;
    const chest = -u * 1.72;
    const headY = chest - u * 0.42;
    const hx = turn * u * 0.1;

    // ----- legs -----
    const legW = u * 0.26;
    const legs = [-1, 1].map((s, i) => {
      const ph = wp + i * Math.PI;
      let fxp = s * u * 0.2, fyp = 0;
      if (pose === 'run' || pose === 'idle') {
        fxp += Math.cos(ph) * u * 0.32 * mv * (Math.abs(fx) > 0.3 ? side : 0.4 * s);
        fyp = -Math.max(0, Math.sin(ph)) * u * 0.28 * mv;
      }
      const kickLeg = (side > 0 ? 1 : 0) === i;
      if (pose === 'kick' && kickLeg) { fxp = side * u * 0.75 + fx * u * 0.1; fyp = -u * 0.35; }
      if (pose === 'charge' && kickLeg) { fxp = -side * u * 0.55; fyp = -u * 0.4; }
      if (pose === 'slide' || pose === 'dive') { fxp = s * u * 0.15 + dir * u * 0.25; fyp = 0; }
      if (pose === 'celebrate') fyp = -Math.max(0, Math.sin(t * 12 + i * Math.PI)) * u * 0.2;
      return [s * u * 0.18, fxp, fyp];
    });
    for (const [hx2, fx2, fy2] of legs) {
      limb2(g, hx2, hip + u * 0.05, fx2, fy2 - u * 0.1, legW, skin, socks, 0.45, lw);
      ell(g, fx2 + side * u * 0.07, fy2 - u * 0.06, u * 0.17, u * 0.1, '#222', INK, lw * 0.6); // boot
    }

    // ----- arms (behind body when facing away) -----
    const shY = chest + u * 0.16;
    const shX = u * 0.42;
    const hand = (s, i) => {
      const ph = wp + i * Math.PI;
      switch (pose) {
        case 'celebrate': return [s * u * 0.55, chest - u * 0.75 + Math.sin(t * 10 + i) * u * 0.08];
        case 'sad': return [s * u * 0.45, waist + u * 0.15];
        case 'dive': return [dir * u * 0.2 + s * u * 0.2, headY - u * 0.7];
        case 'hold': return [s * u * 0.18 + turn * u * 0.2, chest + u * 0.35];
        case 'kick': case 'charge': return [s * u * 0.75, shY + u * 0.05 - (s === side ? 0 : u * 0.15)];
        case 'slide': case 'down': return [s * u * 0.6, shY + u * 0.2];
        default: return [s * u * 0.5 - Math.cos(ph) * u * 0.18 * mv * side, waist - u * 0.05 + Math.sin(ph) * u * 0.06 * mv];
      }
    };
    const handC = o.keeper ? '#f1f3f5' : skin;
    const drawArm = (i) => {
      const s = i === 0 ? -1 : 1;
      const [hx3, hy3] = hand(s, i);
      limb2(g, s * shX, shY, hx3, hy3, u * 0.2, shirt, skin, 0.45, lw);
      ell(g, hx3, hy3, u * (o.keeper ? 0.17 : 0.11), u * (o.keeper ? 0.17 : 0.11), handC, INK, lw * 0.8);
    };
    if (back) { drawArm(0); drawArm(1); }

    // ----- shorts + shirt -----
    g.fillStyle = shorts;
    g.strokeStyle = INK;
    g.lineWidth = lw;
    PP.draw.roundRect(g, -u * 0.36, waist - u * 0.05, u * 0.72, hip - waist + u * 0.12, u * 0.1);
    g.fill(); g.stroke();
    if (!back) { g.beginPath(); g.moveTo(0, hip - u * 0.02); g.lineTo(0, waist + u * 0.12); g.stroke(); }
    g.fillStyle = shirt;
    PP.draw.roundRect(g, -u * 0.44, chest, u * 0.88, waist - chest + u * 0.04, u * 0.22);
    g.fill(); g.stroke();
    g.fillStyle = shirtD;
    g.fillRect(-u * 0.44 + lw, waist - u * 0.14, u * 0.88 - lw * 2, u * 0.1); // hem shading
    if (back) {
      if (o.number !== undefined) {
        g.font = `900 ${Math.round(u * 0.5)}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = '#ffffff';
        g.fillText(String(o.number), 0, (chest + waist) / 2);
      }
    } else {
      // collar + badge
      g.fillStyle = C().light(shirt, 0.6);
      g.beginPath(); g.moveTo(hx - u * 0.16, chest + u * 0.02); g.lineTo(hx, chest + u * 0.18); g.lineTo(hx + u * 0.16, chest + u * 0.02); g.closePath(); g.fill();
      ell(g, hx + u * 0.2 - turn * u * 0.05, chest + u * 0.32, u * 0.07, u * 0.08, '#fff');
    }
    if (!back) { drawArm(0); drawArm(1); }

    // ----- head -----
    head(g, hx, headY, u * 0.48, { ...o, back, turn, lw });

    if (o.flash > 0.02) {
      g.globalAlpha *= Math.min(0.8, o.flash);
      ell(g, hx, headY, u * 0.48, u * 0.48, '#fff');
      g.fillStyle = '#fff';
      g.fillRect(-u * 0.44, chest, u * 0.88, hip - chest);
    }
    g.restore();

    if (pose === 'down') {
      for (let k = 0; k < 3; k++) {
        const a = t * 4 + (k * Math.PI * 2) / 3;
        ell(g, x + Math.cos(a) * u * 0.5, y - u * 1.0 + Math.sin(a) * u * 0.15, u * 0.08, u * 0.08, '#ffe066', INK, lw * 0.6);
      }
    }
  }

  function head(g, x, y, r, o) {
    const skin = o.skin || '#e3ae84';
    const hc = o.hairColor || PP.HAIR_COLORS[0];
    const lw = o.lw || Math.max(1.1, r * 0.12);
    const turn = o.turn || 0;
    const style = (o.hair || 0) % 7;
    const pose = o.pose || 'idle';
    // big hair behind the head (afro / long)
    if (style === 2) ell(g, x, y - r * 0.2, r * 1.3, r * 1.2, hc, INK, lw);
    if (style === 3 && !o.back) ell(g, x - turn * r * 0.3, y + r * 0.2, r * 1.05, r * 0.95, hc, INK, lw);
    ell(g, x, y, r, r * 0.97, skin, INK, lw); // head
    // ears
    if (!o.back) for (const s of [-1, 1]) ell(g, x + s * r * 0.95 - turn * r * 0.15, y + r * 0.1, r * 0.17, r * 0.22, skin, INK, lw * 0.7);
    // hair on top
    g.save();
    g.beginPath(); g.ellipse(x, y, r * 1.02, r, 0, 0, Math.PI * 2); g.clip();
    g.fillStyle = hc;
    if (o.back) g.fillRect(x - r, y - r, r * 2, style === 4 ? r * 0.9 : r * 1.5);
    else if (style === 4) { g.beginPath(); g.ellipse(x, y - r * 0.85, r * 1.1, r * 0.4, 0, 0, Math.PI * 2); g.fill(); }
    else if (style !== 5) { g.beginPath(); g.ellipse(x - turn * r * 0.2, y - r * 0.65, r * 1.15, r * (style === 6 ? 0.62 : 0.52), 0, 0, Math.PI * 2); g.fill(); }
    g.restore();
    if (style === 1) { // spikes
      g.fillStyle = hc;
      for (let k = -2; k <= 2; k++) {
        const bx = x + k * r * 0.35 - turn * r * 0.1;
        g.beginPath(); g.moveTo(bx - r * 0.2, y - r * 0.75); g.lineTo(bx + k * r * 0.05, y - r * 1.35); g.lineTo(bx + r * 0.2, y - r * 0.75); g.closePath(); g.fill();
      }
    } else if (style === 5) { // mohawk
      g.fillStyle = hc;
      PP.draw.roundRect(g, x - r * 0.15 - turn * r * 0.1, y - r * 1.35, r * 0.3, r * 0.8, r * 0.12);
      g.fill();
    } else if (style === 3 && o.back) { // bun
      ell(g, x, y - r * 0.85, r * 0.35, r * 0.3, hc, INK, lw * 0.8);
    } else if (style === 6) { // curls
      for (let k = -2; k <= 2; k++) ell(g, x + k * r * 0.38 - turn * r * 0.15, y - r * 0.78, r * 0.26, r * 0.24, hc);
    }
    if (o.back) return;
    // face
    const fx = x + turn * r * 0.35;
    const ey = y + r * 0.08;
    g.strokeStyle = INK;
    g.fillStyle = INK;
    g.lineCap = 'round';
    g.lineWidth = Math.max(1.1, r * 0.11);
    for (const s of [-1, 1]) {
      const ex = fx + s * r * 0.33;
      g.beginPath();
      if (pose === 'down') { g.moveTo(ex - r * 0.1, ey - r * 0.1); g.lineTo(ex + r * 0.1, ey + r * 0.1); g.moveTo(ex + r * 0.1, ey - r * 0.1); g.lineTo(ex - r * 0.1, ey + r * 0.1); g.stroke(); }
      else if (pose === 'celebrate') { g.arc(ex, ey + r * 0.08, r * 0.13, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); }
      else if (o.blink) { g.moveTo(ex - r * 0.11, ey); g.lineTo(ex + r * 0.11, ey); g.stroke(); }
      else {
        g.ellipse(ex, ey, r * 0.085, r * 0.12, 0, 0, Math.PI * 2);
        g.fill();
        if (pose === 'charge' || pose === 'slide' || pose === 'dive') {
          g.beginPath(); g.moveTo(ex - s * r * 0.18, ey - r * 0.3); g.lineTo(ex + s * r * 0.1, ey - r * 0.2); g.stroke();
        } else if (pose === 'sad') {
          g.beginPath(); g.moveTo(ex - s * r * 0.15, ey - r * 0.2); g.lineTo(ex + s * r * 0.12, ey - r * 0.28); g.stroke();
        }
      }
    }
    g.globalAlpha *= 0.3;
    ell(g, fx - r * 0.5, y + r * 0.35, r * 0.15, r * 0.09, '#ff6b81');
    ell(g, fx + r * 0.5, y + r * 0.35, r * 0.15, r * 0.09, '#ff6b81');
    g.globalAlpha /= 0.3;
    const my = y + r * 0.45;
    g.beginPath();
    if (pose === 'celebrate' || pose === 'kick' || pose === 'dive') { g.ellipse(fx, my, r * 0.17, r * 0.14, 0, 0, Math.PI * 2); g.fill(); }
    else if (pose === 'sad' || pose === 'down') { g.arc(fx, my + r * 0.12, r * 0.13, 1.2 * Math.PI, 1.8 * Math.PI); g.stroke(); }
    else if (pose === 'charge') { g.moveTo(fx - r * 0.13, my); g.lineTo(fx + r * 0.13, my); g.stroke(); }
    else { g.arc(fx, my - r * 0.08, r * 0.12, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke(); }
  }

  PP.footballer = {
    draw,
    portrait(g, x, y, r, o) {
      g.save();
      head(g, x, y, r, { ...(o || {}), turn: 0, lw: Math.max(1.1, r * 0.1) });
      g.restore();
    },
    height: 2.75,
  };
})();
