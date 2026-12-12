/* PartyPad art kit: cartoon sumo wrestlers, drawn in code (no image files).
 *
 *   PP.wrestler.draw(g, x, y, u, opts)   full body standing on the ground point (x, y); u = size unit (~body radius px)
 *   PP.wrestler.portrait(g, x, y, r, opts) head only, for HUD cards
 *
 * opts: { belt: colour, skin: colour, build: 'brawler'|'tank'|'zippy', face: [fx, fy] (screen direction it faces),
 *         walk: phase (radians), moving: 0..1, pose: 'idle'|'ready'|'push'|'hit'|'win'|'sad'|'dazed',
 *         blink: bool, flash: 0..1 (white hit flash), alpha, spin: radians (tumbling), lean: radians, t: seconds (breathing) }
 *
 * The view is a tilted top-down camera, so the body is drawn upright. Facing down/sideways shows the face,
 * facing up shows the back (hair, belt knot). Roughly 25 simple path fills per wrestler: cheap on Iris Xe.
 */
(function () {
  'use strict';
  const PP = window.PP;
  const INK = '#2b1a12';
  const HAIR = '#1d1716';
  const BUILDS = {
    brawler: { bw: 0.95, bh: 0.86, head: 0.62, leg: 0.44, legW: 0.4, arm: 0.29 },
    tank: { bw: 1.2, bh: 0.98, head: 0.64, leg: 0.38, legW: 0.47, arm: 0.33 },
    zippy: { bw: 0.74, bh: 0.74, head: 0.58, leg: 0.56, legW: 0.33, arm: 0.25 },
  };
  PP.SKINS = ['#f3c9a6', '#e3ae84', '#c98c63', '#a26c47', '#f6d6bb', '#d79c74'];

  const C = () => PP.color;

  function ellipse(g, x, y, rx, ry, fill, stroke, lw) {
    g.beginPath();
    g.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); }
  }
  /** Thick rounded limb with an ink outline (outline = wider dark line underneath). */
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

  function draw(g, x, y, u, o) {
    o = o || {};
    const B = BUILDS[o.build] || BUILDS.brawler;
    const skin = o.skin || PP.SKINS[0];
    const skinD = C().dark(skin, 0.18);
    const skinL = C().light(skin, 0.28);
    const belt = o.belt || '#4dabf7';
    const beltD = C().dark(belt, 0.35);
    const pose = o.pose || 'idle';
    const fx = o.face ? o.face[0] : 0;
    const fy = o.face ? o.face[1] : 1;
    const back = fy < -0.45 && Math.abs(fx) < 0.75; // facing away from the camera
    const side = fx >= 0 ? 1 : -1;
    const turn = Math.max(-1, Math.min(1, fx)); // how far the face is turned sideways
    const mv = o.moving || 0;
    const wp = o.walk || 0;
    const t = o.t || 0;
    const lw = Math.max(1.2, u * 0.07);

    // squat for the ready stance and a little breathing
    const squat = pose === 'ready' ? 0.22 : pose === 'dazed' ? 0.35 : 0;
    const leg = B.leg * (1 - squat * 1.2);
    const breathe = 1 + Math.sin(t * 2.2) * 0.02;
    const bodyCy = -(leg + B.bh) * u;
    const headCy = bodyCy - B.bh * u * 0.8 - B.head * u * 0.62;
    const hx = turn * u * 0.12;

    g.save();
    g.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
    g.translate(x, y);
    if (o.lean) g.rotate(o.lean);
    if (o.spin) { g.translate(0, bodyCy); g.rotate(o.spin); g.translate(0, -bodyCy); }

    // ----- arms: shoulder + hand positions for the pose -----
    const sh = [-1, 1].map((s) => [s * B.bw * 0.78 * u, bodyCy - B.bh * 0.55 * u]);
    const hands = sh.map(([sx, sy], i) => {
      const s = i === 0 ? -1 : 1;
      switch (pose) {
        case 'push': return [sx * 0.35 + fx * 1.25 * u, sy + u * 0.25 + fy * 0.25 * u];
        case 'hit': return [sx + s * u * 0.55 + Math.sin(t * 30 + i) * u * 0.12, sy - u * 0.75];
        case 'win': return [sx * 0.75 + s * u * 0.15, headCy - B.head * u - u * 0.35 + Math.sin(t * 9 + i * 3) * u * 0.08];
        case 'sad': return [sx + s * u * 0.1, sy + u * 0.95];
        case 'ready': return [sx * 0.7 + fx * 0.35 * u, -u * 0.15];
        case 'dazed': return [sx + s * u * 0.35, sy + u * 0.7];
        default: return [sx + s * u * 0.12, sy + u * 0.55 + Math.sin(wp + i * Math.PI) * u * 0.14 * mv];
      }
    });
    const armW = B.arm * u * 2;
    // the arm on the far side (away from where we face) goes behind the body
    const farIdx = Math.abs(fx) > 0.35 ? (side > 0 ? 0 : 1) : -1;
    const drawArm = (i) => {
      limb(g, sh[i][0], sh[i][1], hands[i][0], hands[i][1], armW, skin, lw);
      ellipse(g, hands[i][0], hands[i][1], u * 0.2, u * 0.2, skin, INK, lw);
      if (o.build === 'brawler') { // taped wrists
        const k = 0.6;
        limb(g, sh[i][0] + (hands[i][0] - sh[i][0]) * k, sh[i][1] + (hands[i][1] - sh[i][1]) * k,
          sh[i][0] + (hands[i][0] - sh[i][0]) * (k + 0.14), sh[i][1] + (hands[i][1] - sh[i][1]) * (k + 0.14), armW * 1.02, '#f4f1ea', lw * 0.6);
      }
    };
    if (back) { drawArm(0); drawArm(1); } else if (farIdx >= 0) drawArm(farIdx);

    // ----- legs (stomping walk) -----
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const ph = wp + i * Math.PI;
      const lift = Math.max(0, Math.sin(ph)) * u * 0.28 * mv;
      const stride = Math.cos(ph) * u * 0.22 * mv * (Math.abs(fx) > 0.3 ? side : 0);
      const spread = pose === 'ready' || pose === 'dazed' ? 0.75 : 0.45;
      const hipX = s * B.bw * 0.45 * u;
      const footX = s * B.bw * spread * u + stride;
      limb(g, hipX, -leg * u - u * 0.1, footX, -lift - u * 0.08, B.legW * u * 2, skin, lw);
      ellipse(g, footX + side * u * 0.05, -lift - u * 0.06, u * 0.26, u * 0.12, skinD, INK, lw);
    }

    // ----- body -----
    g.save();
    g.translate(0, bodyCy);
    g.scale(1, breathe);
    ellipse(g, 0, 0, B.bw * u, B.bh * u, skin, INK, lw);
    if (!back) {
      ellipse(g, turn * u * 0.15, B.bh * u * 0.25, B.bw * u * 0.62, B.bh * u * 0.58, skinL);
      ellipse(g, turn * u * 0.18, B.bh * u * 0.2, u * 0.05, u * 0.06, skinD); // belly button
    } else {
      g.lineWidth = lw * 0.8;
      g.strokeStyle = C().dark(skin, 0.25);
      g.beginPath(); g.moveTo(0, -B.bh * u * 0.7); g.lineTo(0, B.bh * u * 0.3); g.stroke(); // spine
    }
    // mawashi (belt) around the bottom of the belly
    g.save();
    g.beginPath();
    g.ellipse(0, 0, B.bw * u, B.bh * u, 0, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = belt;
    g.fillRect(-B.bw * u, B.bh * u * 0.42, B.bw * u * 2, B.bh * u * 0.6);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(-B.bw * u, B.bh * u * 0.42, B.bw * u * 2, B.bh * u * 0.1);
    g.restore();
    g.restore();
    // belt front flap + hanging cords (front) or the big knot (back)
    const beltY = bodyCy + B.bh * u * 0.42 * breathe;
    if (!back) {
      const fxp = turn * u * 0.2;
      g.fillStyle = belt;
      g.strokeStyle = INK;
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(fxp - u * 0.2, beltY + u * 0.2);
      g.lineTo(fxp + u * 0.2, beltY + u * 0.2);
      g.lineTo(fxp + u * 0.14, -leg * u + u * 0.05);
      g.lineTo(fxp - u * 0.14, -leg * u + u * 0.05);
      g.closePath();
      g.fill();
      g.stroke();
      g.strokeStyle = beltD;
      g.lineWidth = Math.max(1, u * 0.06);
      for (let k = -2; k <= 2; k++) {
        g.beginPath();
        g.moveTo(fxp + k * u * 0.11, beltY + u * 0.25);
        g.lineTo(fxp + k * u * 0.12 + Math.sin(wp + k) * u * 0.04 * mv, beltY + u * 0.68);
        g.stroke();
      }
      if (o.build === 'tank') { // champion's white rope with paper zigzags
        g.lineWidth = u * 0.2;
        g.strokeStyle = '#f7f4ec';
        g.beginPath();
        g.ellipse(0, beltY + u * 0.02, B.bw * u * 0.98, u * 0.2, 0, 0.05 * Math.PI, 0.95 * Math.PI);
        g.stroke();
        g.fillStyle = '#ffffff';
        g.strokeStyle = INK;
        g.lineWidth = lw * 0.6;
        for (const zx of [-0.55, 0, 0.55]) {
          const px = zx * B.bw * u + turn * u * 0.1, py = beltY + u * 0.18;
          g.beginPath();
          g.moveTo(px - u * 0.08, py);
          g.lineTo(px + u * 0.08, py + u * 0.12);
          g.lineTo(px - u * 0.06, py + u * 0.24);
          g.lineTo(px + u * 0.08, py + u * 0.36);
          g.lineTo(px - u * 0.02, py + u * 0.4);
          g.lineTo(px - u * 0.14, py + u * 0.24);
          g.lineTo(px + u * 0.0, py + u * 0.12);
          g.closePath();
          g.fill();
          g.stroke();
        }
      }
    } else {
      g.fillStyle = belt;
      g.strokeStyle = INK;
      g.lineWidth = lw;
      g.beginPath();
      g.rect(-u * 0.24, beltY + u * 0.02, u * 0.48, u * 0.34);
      g.fill(); g.stroke();
      g.beginPath();
      g.rect(-u * 0.11, beltY + u * 0.3, u * 0.22, leg * u * 0.7);
      g.fill(); g.stroke();
    }

    // near arm(s) in front of the body
    if (!back) { if (farIdx >= 0) drawArm(1 - farIdx); else { drawArm(0); drawArm(1); } }

    // ----- head -----
    head(g, hx, headCy, B.head * u, { ...o, back, turn, skin, lw });

    // white hit flash over the silhouette
    if (o.flash > 0.02) {
      g.globalAlpha *= Math.min(0.85, o.flash);
      ellipse(g, 0, bodyCy, B.bw * u, B.bh * u, '#ffffff');
      ellipse(g, hx, headCy, B.head * u, B.head * u, '#ffffff');
    }
    g.restore();

    // dizzy stars for wrestlers sitting outside the ring
    if (pose === 'dazed') {
      for (let k = 0; k < 3; k++) {
        const a = t * 4 + (k * Math.PI * 2) / 3;
        ellipse(g, x + hx + Math.cos(a) * u * 0.6, y + headCy - B.head * u * 1.2 + Math.sin(a) * u * 0.18, u * 0.09, u * 0.09, '#ffe066', INK, lw * 0.6);
      }
    }
  }

  function head(g, x, y, r, o) {
    const skin = o.skin || PP.SKINS[0];
    const lw = o.lw || Math.max(1.2, r * 0.12);
    const turn = o.turn || 0;
    const pose = o.pose || 'idle';
    // head
    ellipse(g, x, y, r, r * 0.96, skin, INK, lw);
    // hair cap (front: top part, back: almost all of it)
    g.save();
    g.beginPath();
    g.ellipse(x, y, r, r * 0.96, 0, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = HAIR;
    if (o.back) g.fillRect(x - r, y - r, r * 2, r * 1.55);
    else {
      g.beginPath();
      g.ellipse(x - turn * r * 0.2, y - r * 0.62, r * 1.08, r * 0.5, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    // topknot (chonmage) folded on top of the head
    ellipse(g, x - turn * r * 0.15, y - r * 0.98, r * 0.32, r * 0.2, HAIR, INK, lw * 0.8);
    ellipse(g, x - turn * r * 0.15 + (o.back ? 0 : turn * r * 0.2), y - r * 1.12, r * 0.18, r * 0.2, HAIR, INK, lw * 0.8);
    if (o.build === 'zippy') { // headband with tails on the far side
      g.save();
      g.beginPath(); g.ellipse(x, y, r, r * 0.96, 0, 0, Math.PI * 2); g.clip();
      g.fillStyle = '#e03131';
      g.fillRect(x - r, y - r * 0.42, r * 2, r * 0.26);
      g.fillStyle = '#ffffff';
      g.fillRect(x - r, y - r * 0.33, r * 2, r * 0.07);
      g.restore();
      const tx = x - (turn >= 0 ? 1 : -1) * r * 0.95;
      g.strokeStyle = '#e03131';
      g.lineWidth = r * 0.16;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(tx, y - r * 0.3);
      g.quadraticCurveTo(tx - (turn >= 0 ? 1 : -1) * r * 0.5, y - r * 0.1, tx - (turn >= 0 ? 1 : -1) * r * 0.75, y + r * 0.15);
      g.stroke();
    }
    if (o.back) return;
    // face
    const fxo = x + turn * r * 0.35;
    const ey = y + r * 0.05;
    g.strokeStyle = INK;
    g.fillStyle = INK;
    g.lineCap = 'round';
    g.lineWidth = Math.max(1.2, r * 0.11);
    // cheeks
    g.globalAlpha *= 0.35;
    ellipse(g, fxo - r * 0.5, y + r * 0.32, r * 0.17, r * 0.1, '#ff6b81');
    ellipse(g, fxo + r * 0.5, y + r * 0.32, r * 0.17, r * 0.1, '#ff6b81');
    g.globalAlpha /= 0.35;
    for (const s of [-1, 1]) {
      const ex = fxo + s * r * 0.33;
      g.beginPath();
      if (pose === 'hit' || pose === 'dazed') { // > <  /  @ @
        g.moveTo(ex - s * r * 0.13, ey - r * 0.12); g.lineTo(ex + s * r * 0.08, ey); g.lineTo(ex - s * r * 0.13, ey + r * 0.12);
        g.stroke();
      } else if (pose === 'win') {
        g.arc(ex, ey + r * 0.08, r * 0.14, Math.PI * 1.15, Math.PI * 1.85);
        g.stroke();
      } else if (o.blink) {
        g.moveTo(ex - r * 0.12, ey); g.lineTo(ex + r * 0.12, ey);
        g.stroke();
      } else {
        g.ellipse(ex, ey, r * 0.09, r * 0.13, 0, 0, Math.PI * 2);
        g.fill();
        // eyebrows: angry when pushing / ready, worried when sad
        g.beginPath();
        if (pose === 'push' || pose === 'ready') { g.moveTo(ex - s * r * 0.2, ey - r * 0.32); g.lineTo(ex + s * r * 0.12, ey - r * 0.2); }
        else if (pose === 'sad') { g.moveTo(ex - s * r * 0.16, ey - r * 0.2); g.lineTo(ex + s * r * 0.14, ey - r * 0.3); }
        else { g.moveTo(ex - r * 0.15, ey - r * 0.28); g.lineTo(ex + r * 0.15, ey - r * 0.28); }
        g.stroke();
      }
    }
    // mouth
    const my = y + r * 0.45;
    g.beginPath();
    if (pose === 'push' || pose === 'hit') {
      g.ellipse(fxo, my, r * 0.16, r * (pose === 'hit' ? 0.1 : 0.15), 0, 0, Math.PI * 2);
      g.fill();
    } else if (pose === 'win') {
      g.arc(fxo, my - r * 0.12, r * 0.22, 0.12 * Math.PI, 0.88 * Math.PI);
      g.fill();
    } else if (pose === 'sad' || pose === 'dazed') {
      g.arc(fxo, my + r * 0.12, r * 0.14, 1.2 * Math.PI, 1.8 * Math.PI);
      g.stroke();
    } else if (pose === 'ready') {
      g.moveTo(fxo - r * 0.14, my); g.lineTo(fxo + r * 0.14, my);
      g.stroke();
    } else {
      g.arc(fxo, my - r * 0.08, r * 0.13, 0.2 * Math.PI, 0.8 * Math.PI);
      g.stroke();
    }
  }

  PP.wrestler = {
    draw,
    portrait(g, x, y, r, o) {
      o = o || {};
      g.save();
      head(g, x, y, r, { skin: o.skin, build: o.build, pose: o.pose || 'idle', blink: o.blink, turn: 0, lw: Math.max(1.2, r * 0.1) });
      g.restore();
    },
    /** Total drawn height in units (feet to top of topknot), for placing name tags. */
    height(build) { const B = BUILDS[build] || BUILDS.brawler; return B.leg + B.bh * 2 + B.head * 1.9 + 0.2; },
    builds: Object.keys(BUILDS),
  };
})();
