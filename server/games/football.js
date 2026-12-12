'use strict';
/**
 * Football - top-down, 1v1 or 2v2, computer goalkeepers in both goals.
 *
 * Buttons change with possession (the team that touched the ball last):
 *   with the ball:    SHOOT (hold to power, release to kick) · PASS · SPRINT
 *   without the ball: TACKLE (slide)                         · STEAL (quick poke) · SPRINT
 * Matches last 2/3/5 minutes; a draw at full time goes to golden goal.
 *
 * Modes: "One each" = only the humans (+ the two computer keepers).
 *        "Full team" = 5-a-side: 4 outfield + keeper per team; humans control one footballer each, the computer
 *        runs the rest. Without the ball the middle button is SWITCH (to the teammate nearest the ball); control
 *        jumps to the receiver of a pass and to a computer teammate who wins the ball.
 *
 * World units: the pitch is 1000 x 600, centre (0, 0). Team 0 (Red) defends the left goal (x = -500)
 * and attacks right; team 1 (Blue) the opposite.
 */
const { ts, r1, clamp } = require('./util');
const phys = require('../kit/phys');

const HW = 500; // half length
const HH = 300; // half width
const GH = 85; // half goal mouth
const GD = 46; // goal depth
const POST = 7;
const R = 17; // player radius
const BR = 9; // ball radius
const KR = 17; // keeper radius
const ACC = 1500, DAMP = 4.2, MAXV = 250, SPRINTV = 345;
const REACH = R + BR + 16; // how close the ball must be to kick/pass
const SHOT_MIN = 520, SHOT_MAX = 1170, CHARGE_T = 0.8;
const BALL_MAX = 1200;
const TACKLE_CD = 1.6, STEAL_CD = 0.7;
// Tuned in a shot simulation (random spots 150-380 from goal, random aim between the posts):
// roughly 55% of shots go in against Easy, 38% against Normal, 24% against Hard.
//   spd: shuffle speed · react: seconds between reads · dive: max dive speed · catchV: fastest ball it can hold
//   reach / body: extra catch radius when diving / standing · err: misjudgment of a shot · cover: how well it cuts the angle
const KEEPERS = {
  easy: { spd: 100, react: 0.34, dive: 350, catchV: 560, reach: 0, body: -7, err: 110, cover: 0.1 },
  normal: { spd: 140, react: 0.18, dive: 520, catchV: 800, reach: 12, body: -3, err: 85, cover: 0.25 },
  hard: { spd: 190, react: 0.08, dive: 680, catchV: 1000, reach: 24, body: 0, err: 45, cover: 0.38 },
};

const sideOf = (team) => (team === 0 ? 1 : -1); // direction a team attacks in x
const OUTFIELD = 4; // outfield players per team in Full team mode
// Full team formation slots in attack coordinates: x -1 = own goal .. 1 = their goal, y -1 .. 1 across the pitch
const SLOTS = [[-0.62, -0.42], [-0.62, 0.42], [0.05, -0.45], [0.05, 0.45]];
const AI_SPEED = 0.9; // computer outfielders run a little slower than humans

class Football {
  constructor(ctx) {
    this.ctx = ctx;
    this.matchLen = Number(ctx.options.time) || 180;
    this.skill = KEEPERS[ctx.options.keeper] || KEEPERS.normal;
    this.full = ctx.options.mode === 'full';
    const humans = ctx.players.map((p) => ({ pid: p.id, team: p.team === 1 ? 1 : 0, attacking: null, goals: 0, body: null }));
    // safety net: rooms.js already enforces even teams, but never let a team be empty
    if (humans.length >= 2 && humans.every((h) => h.team === humans[0].team)) humans[humans.length - 1].team = 1 - humans[0].team;
    // bodies (footballers). One each: one per human, id = player id. Full team: 4 outfield per team, the rest computer-run.
    const body = (id, team, ctrl) => ({
      id, team, ctrl,
      x: 0, y: 0, vx: 0, vy: 0, r: R, m: 1,
      jx: 0, jy: 0, fx: 1, fy: 0,
      sprintHeld: false, sprinting: false, stamina: 1, tired: false,
      charging: false, charge: 0,
      slideT: 0, downT: 0, stunT: 0, cd: 0, kickCd: 0,
      attacking: null, slot: 0, aiT: Math.random() * 0.15,
    });
    this.ps = humans.map((h) => (h.body = body(h.pid, h.team, h.pid)));
    if (this.full) {
      let n = 0;
      for (const t of [0, 1]) {
        const mine = this.ps.filter((p) => p.team === t);
        // humans take the forward slots (2, 3), the computer fills the defence first
        const free = [2, 3, 0, 1];
        mine.forEach((p) => { p.slot = free.shift(); });
        while (mine.length < OUTFIELD) { const p = body('ai' + n++, t, null); p.slot = free.shift(); mine.push(p); this.ps.push(p); }
      }
    }
    this.hum = new Map(humans.map((h) => [h.pid, h]));
    this.byId = new Map(humans.map((h) => [h.pid, h.body])); // player id -> footballer they control
    this.keepers = [0, 1].map((team) => ({
      team, x: 0, y: 0, vx: 0, vy: 0, r: KR, m: 3,
      homeX: -sideOf(team) * (HW - 26), out: sideOf(team),
      ty: 0, tx: 0, react: 0, diveT: 0, diveDir: 0, downT: 0, hold: 0, noCatch: 0,
    }));
    this.ball = { x: 0, y: 0, vx: 0, vy: 0, r: BR, m: 0.3, held: -1 };
    this.score = [0, 0];
    this.poss = null; // team in possession (last touch)
    this.lastTouch = null; // player id or 'k0'/'k1'
    this.clock = this.matchLen;
    this.golden = false;
    this.phase = 'intro';
    this.t = ts(3);
    this.kickoffTeam = 0;
    this.done = false;
    this.events = [];
    this.winner = null;
  }

  start() {
    this.placeKickoff(0);
  }

  // ---------------------------------------------------------------- phone UI
  padUi(h, force) {
    const att = this.poss === null ? h.team === this.kickoffTeam : this.poss === h.team;
    h.body.attacking = att;
    if (!force && att === h.attacking) return;
    h.attacking = att;
    this.ctx.ui(h.pid, {
      mode: 'pad',
      stick: true,
      landscape: true,
      buttons: att
        ? [{ id: 'b', label: 'SHOOT', icon: 'target' }, { id: 'a', label: 'PASS', icon: 'pass' }, { id: 'sprint', label: 'SPRINT', icon: 'bolt' }]
        : [{ id: 'b', label: 'TACKLE', icon: 'shield' }, this.full ? { id: 'a', label: 'SWITCH', icon: 'swap' } : { id: 'a', label: 'STEAL', icon: 'fist' }, { id: 'sprint', label: 'SPRINT', icon: 'bolt' }],
      hint: att ? 'Your ball! Hold SHOOT for power' : this.full ? 'Win it back! SWITCH = player nearest the ball' : 'Win the ball back!',
    });
  }
  setPoss(team) {
    if (team === this.poss) return;
    this.poss = team;
    for (const h of this.hum.values()) this.padUi(h);
  }

  // ---------------------------------------------------------------- kickoff
  placeKickoff(team) {
    this.kickoffTeam = team;
    Object.assign(this.ball, { x: 0, y: 0, vx: 0, vy: 0, held: -1 });
    for (const t of [0, 1]) {
      const mates = this.ps.filter((p) => p.team === t);
      const dir = -sideOf(t); // own half
      // humans first, so a human takes the kick-off
      mates.sort((a, b) => (a.ctrl ? 0 : 1) - (b.ctrl ? 0 : 1) || a.slot - b.slot);
      mates.forEach((p, i) => {
        const spread = mates.length === 1 ? 0 : i === 0 ? -1 : 1;
        if (t === team && i === 0) { p.x = dir * 34; p.y = 0; } // kick-off taker at the ball
        else if (this.full) { const [sx, sy] = SLOTS[p.slot]; p.x = dir * (sx < 0 ? 300 : t === team ? 110 : 150); p.y = sy * 190; }
        else { p.x = dir * (t === team ? 120 : 200); p.y = spread * 110; }
        Object.assign(p, { vx: 0, vy: 0, fx: -dir, fy: 0, slideT: 0, downT: 0, stunT: 0, charging: false, charge: 0 });
      });
    }
    for (const k of this.keepers) Object.assign(k, { x: k.homeX, y: 0, vx: 0, vy: 0, diveT: 0, downT: 0, hold: 0, noCatch: 0, ty: 0, tx: k.homeX });
    this.lastTouch = null;
    this.lastPlayer = null;
    this.poss = null;
    for (const h of this.hum.values()) this.padUi(h, true);
  }

  // ---------------------------------------------------------------- input
  input(pid, d) {
    const h = this.hum.get(pid);
    if (!h || !d) return;
    const p = h.body;
    if (Array.isArray(d.j)) {
      let x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      [x, y] = phys.clampLen(x, y, 1);
      p.jx = x; p.jy = y;
      const m = Math.hypot(x, y);
      if (m > 0.25) { p.fx = x / m; p.fy = y / m; }
      return;
    }
    const down = d.p !== 0;
    if (d.b === 'sprint') { p.sprintHeld = down; return; }
    const live = this.phase === 'play';
    if (d.b === 'b') {
      if (down) {
        if (h.attacking) { p.charging = true; p.charge = 0; }
        else if (live) this.tackle(p);
      } else if (p.charging) {
        p.charging = false;
        if (live) this.shoot(p, p.charge);
        p.charge = 0;
      }
    } else if (d.b === 'a' && down) {
      if (h.attacking) { if (live) this.pass(p); }
      else if (this.full) this.switchTo(h);
      else if (live) this.steal(p);
    }
  }

  buzz(p, pattern) { if (p.ctrl) this.ctx.buzz(p.ctrl, pattern); }

  /** Move a human's control to another footballer (default: the free teammate nearest the ball). */
  switchTo(h, target) {
    const old = h.body;
    if (!target) {
      const b = this.ball;
      let best = Infinity;
      for (const q of this.ps) {
        if (q.team !== h.team || q.ctrl || q === old) continue;
        // ball distance, with a bonus for players goal-side of the ball (they can defend facing it)
        const d = Math.hypot(q.x - b.x, q.y - b.y) - ((q.x - b.x) * -sideOf(h.team) > 0 ? 40 : 0);
        if (d < best) { best = d; target = q; }
      }
    }
    if (!target || target.ctrl || target === old) return false;
    target.ctrl = h.pid;
    old.ctrl = null;
    target.jx = old.jx; target.jy = old.jy;
    if (Math.hypot(old.jx, old.jy) > 0.25) { const m = Math.hypot(old.jx, old.jy); target.fx = old.jx / m; target.fy = old.jy / m; }
    target.sprintHeld = old.sprintHeld;
    target.cd = Math.max(target.cd, old.cd);
    target.attacking = h.attacking;
    target.charging = false; target.charge = 0;
    old.charging = false; old.charge = 0; old.sprintHeld = false; old.jx = old.jy = 0; old.aiT = 0.25;
    h.body = target;
    this.byId.set(h.pid, target);
    this.events.push({ e: 'switch', id: target.id, c: h.pid });
    this.ctx.buzz(h.pid, 15);
    return true;
  }

  canAct(p) { return p.stunT <= 0 && p.downT <= 0 && p.slideT <= 0 && this.ball.held < 0; }
  inReach(p, extra = 0) { return Math.hypot(this.ball.x - p.x, this.ball.y - p.y) < REACH + extra; }

  touch(p) {
    const won = this.poss !== p.team;
    this.lastTouch = p.id;
    this.lastPlayer = p.id; // keepers don't count here, so a shot parried in still belongs to the shooter
    this.setPoss(p.team);
    // Full team: a computer teammate who wins the ball hands it to the nearest human on that team
    // (unless that human is right there fighting for the ball too)
    if (this.full && won && !p.ctrl && this.phase === 'play') {
      let best = null;
      for (const h of this.hum.values()) {
        if (h.team !== p.team) continue;
        const d = Math.hypot(h.body.x - p.x, h.body.y - p.y);
        if (!best || d < best.d) best = { h, d };
      }
      if (best && Math.hypot(best.h.body.x - this.ball.x, best.h.body.y - this.ball.y) > 70) this.switchTo(best.h, p);
    }
  }

  kickBall(p, dx, dy, speed) {
    const m = Math.hypot(dx, dy) || 1;
    this.ball.vx = (dx / m) * speed + p.vx * 0.25;
    this.ball.vy = (dy / m) * speed + p.vy * 0.25;
    [this.ball.vx, this.ball.vy] = phys.clampLen(this.ball.vx, this.ball.vy, BALL_MAX);
    p.kickCd = 0.25;
    this.touch(p);
  }

  shoot(p, charge) {
    if (!this.canAct(p) || p.kickCd > 0 || !this.inReach(p, 8)) return;
    const power = clamp(charge / CHARGE_T, 0, 1);
    let dx = p.fx, dy = p.fy;
    // gentle aim assist: if roughly facing the goal, steer the shot between the posts
    const gx = sideOf(p.team) * HW;
    const toGx = gx - this.ball.x, toGy = -this.ball.y;
    const gm = Math.hypot(toGx, toGy) || 1;
    if ((dx * toGx + dy * toGy) / gm > Math.cos((32 * Math.PI) / 180)) {
      const ty = clamp(this.ball.y + (dy / (Math.abs(dx) || 1)) * Math.abs(toGx), -GH + 14, GH - 14);
      const ax = gx - this.ball.x, ay = ty - this.ball.y, am = Math.hypot(ax, ay) || 1;
      dx = dx * 0.4 + (ax / am) * 0.6;
      dy = dy * 0.4 + (ay / am) * 0.6;
    }
    this.kickBall(p, dx, dy, SHOT_MIN + (SHOT_MAX - SHOT_MIN) * power);
    this.events.push({ e: 'kick', id: p.id, p: r1(power) });
    this.buzz(p, power > 0.7 ? 45 : 25);
  }

  pass(p) {
    if (!this.canAct(p) || p.kickCd > 0 || !this.inReach(p, 8)) return;
    const mates = this.ps.filter((q) => q !== p && q.team === p.team);
    let best = null;
    for (const q of mates) {
      const dx = q.x - p.x, dy = q.y - p.y, dist = Math.hypot(dx, dy) || 1;
      const aim = Math.hypot(p.jx, p.jy) > 0.25 ? (dx * p.fx + dy * p.fy) / dist : 1;
      const score = aim * 2 - dist / 600;
      if (aim > 0.1 && (!best || score > best.score)) best = { q, score, dist };
    }
    if (best) {
      const lead = 0.3;
      const tx = best.q.x + best.q.vx * lead, ty = best.q.y + best.q.vy * lead;
      this.kickBall(p, tx - this.ball.x, ty - this.ball.y, clamp(best.dist * 1.5 + 220, 380, 820));
      this.events.push({ e: 'pass', id: p.id, to: best.q.id });
      // control jumps to the receiver of a pass
      if (this.full && p.ctrl && !best.q.ctrl) this.switchTo(this.hum.get(p.ctrl), best.q);
    } else {
      this.kickBall(p, p.fx, p.fy, 470);
      this.events.push({ e: 'kick', id: p.id, p: 0 });
    }
    this.buzz(p, 20);
  }

  tackle(p) {
    if (p.cd > 0 || p.stunT > 0 || p.downT > 0 || p.slideT > 0) return;
    p.slideT = 0.38;
    p.vx = p.fx * 540;
    p.vy = p.fy * 540;
    p.cd = TACKLE_CD;
    p.charging = false;
    if (p.ctrl) this.ctx.cooldown(p.ctrl, 'b', TACKLE_CD);
    this.events.push({ e: 'tackle', id: p.id });
  }

  steal(p) {
    if (p.cd > 0 || !this.canAct(p)) return;
    p.cd = STEAL_CD;
    if (p.ctrl) this.ctx.cooldown(p.ctrl, 'a', STEAL_CD);
    this.events.push({ e: 'steal', id: p.id });
    if (this.inReach(p, 14)) {
      this.kickBall(p, p.fx, p.fy, 300);
      this.buzz(p, 30);
    }
  }

  // ---------------------------------------------------------------- tick
  tick(dt) {
    if (this.phase === 'intro' || this.phase === 'kickoff') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.phase === 'intro' && Math.ceil(this.t) !== before && this.t > 0) this.events.push({ e: 'tick' });
      for (const p of this.ps) if (p.charging) p.charge = Math.min(CHARGE_T, p.charge + dt);
      if (this.t <= 0) { this.phase = 'play'; this.events.push({ e: 'whistle' }); }
    } else if (this.phase === 'play') {
      this.clock = Math.max(0, this.clock - dt);
      this.physics(dt);
      if (this.phase === 'play' && this.clock <= 0) {
        if (this.score[0] !== this.score[1]) this.fullTime();
        else if (!this.golden) { this.golden = true; this.events.push({ e: 'golden' }); }
      }
    } else if (this.phase === 'goal') {
      this.t -= dt;
      this.physicsIdle(dt);
      if (this.t <= 0) {
        if (this.golden || (this.clock <= 0 && this.score[0] !== this.score[1])) this.fullTime();
        else { this.phase = 'kickoff'; this.t = ts(1.3); this.placeKickoff(this.kickoffTeam); }
      }
    } else if (this.phase === 'fulltime') {
      this.t -= dt;
      this.physicsIdle(dt);
      if (this.t <= 0) this.done = true;
    }
    return true;
  }

  fullTime() {
    this.phase = 'fulltime';
    this.t = ts(4);
    this.winner = this.score[0] === this.score[1] ? null : this.score[0] > this.score[1] ? 0 : 1;
    this.events.push({ e: 'fulltime', team: this.winner });
    for (const h of this.hum.values()) this.ctx.buzz(h.pid, h.team === this.winner ? [60, 40, 60, 40, 120] : 150);
  }

  /** After a goal: players slow down and celebrate, the ball rolls on in the net. */
  physicsIdle(dt) {
    for (const p of [...this.ps, ...this.keepers]) {
      phys.damp(p, 6, dt);
      phys.integrate(p, dt);
    }
    phys.damp(this.ball, 3, dt);
    phys.integrate(this.ball, dt);
    this.ball.x = clamp(this.ball.x, -HW - GD + BR, HW + GD - BR);
  }

  physics(dt) {
    const sub = 2;
    const h = dt / sub;
    if (this.full) this.pickChasers();
    for (let s = 0; s < sub; s++) {
      for (const p of this.ps) this.movePlayer(p, h);
      for (const k of this.keepers) this.moveKeeper(k, h);
      this.collide(h);
      this.moveBall(h);
      if (this.phase !== 'play') return;
    }
  }

  movePlayer(p, h) {
    p.cd = Math.max(0, p.cd - h);
    p.kickCd = Math.max(0, p.kickCd - h);
    if (p.charging) p.charge = Math.min(CHARGE_T, p.charge + h);
    let live = !!p.ctrl && this.ctx.isConnected(p.ctrl);
    if (this.full && !live) { this.aiThink(p, h); live = true; } // computer footballer (or a disconnected human's)
    if (p.stunT > 0) { p.stunT -= h; phys.damp(p, 8, h); }
    else if (p.slideT > 0) {
      p.slideT -= h;
      phys.damp(p, 1.5, h);
      if (p.slideT <= 0) p.downT = 0.45;
    } else if (p.downT > 0) { p.downT -= h; phys.damp(p, 10, h); }
    else {
      const jx = live ? p.jx : 0, jy = live ? p.jy : 0;
      p.vx += jx * ACC * h;
      p.vy += jy * ACC * h;
      phys.damp(p, DAMP, h);
      const moving = Math.hypot(jx, jy) > 0.3;
      if (p.stamina <= 0.02) p.tired = true;
      if (p.tired && p.stamina > 0.3) p.tired = false;
      p.sprinting = p.sprintHeld && moving && !p.tired && !p.charging;
      const max = (p.sprinting ? SPRINTV : p.charging ? MAXV * 0.7 : MAXV) * (p.ctrl && this.ctx.isConnected(p.ctrl) ? 1 : this.full ? AI_SPEED : 1);
      [p.vx, p.vy] = phys.clampLen(p.vx, p.vy, max);
      p.stamina = clamp(p.stamina + (p.sprinting ? -0.33 : 0.2) * h, 0, 1);
    }
    phys.integrate(p, h);
    p.x = clamp(p.x, -HW + R * 0.5, HW - R * 0.5);
    p.y = clamp(p.y, -HH + R, HH - R);
  }

  moveKeeper(k, h) {
    const b = this.ball;
    const S = this.skill;
    k.noCatch = Math.max(0, k.noCatch - h);
    if (k.hold > 0) {
      k.hold -= h;
      phys.damp(k, 10, h);
      b.x = k.x + k.out * (KR + BR + 2);
      b.y = k.y;
      b.vx = b.vy = 0;
      if (k.hold <= 0) this.keeperClear(k);
    } else if (k.downT > 0) {
      k.downT -= h;
      phys.damp(k, 9, h);
    } else if (k.diveT > 0) {
      k.diveT -= h;
      phys.damp(k, 1.2, h);
      if (k.diveT <= 0) { k.downT = 0.5; k.diveDir = 0; }
    } else {
      k.react -= h;
      if (k.react <= 0) {
        k.react = S.react;
        const toward = b.vx * -k.out > 120; // ball heading at this goal
        const t = toward ? (k.homeX - b.x) / b.vx : -1;
        const distGoal = Math.hypot(b.x - k.homeX, b.y);
        // a new shot: the keeper misjudges where it's going by a random amount (weaker keepers more)
        if (toward && !k.threat) k.err = (Math.random() * 2 - 1) * S.err;
        k.threat = toward;
        if (toward && t > 0 && t < 1.2) {
          const yi = b.y + b.vy * t + (k.err || 0);
          k.ty = clamp(yi, -GH - 12, GH + 12);
          k.tx = k.homeX;
          const gap = yi - k.y;
          if (Math.abs(gap) > KR + 6 && Math.abs(gap) < S.dive * 0.3 && t < 0.42 && Math.abs(yi) < GH + 30) {
            // dive just hard enough to arrive where the ball will cross (better keepers dive further)
            k.diveDir = Math.sign(gap);
            k.diveT = 0.3;
            k.vx = k.out * 60;
            k.vy = clamp(gap / Math.max(0.12, Math.min(t, 0.3)), -S.dive, S.dive);
            this.events.push({ e: 'dive', team: k.team });
          }
        } else if (distGoal < 150 && Math.hypot(b.vx, b.vy) < 220 && b.held < 0) {
          k.tx = b.x; k.ty = b.y; // claim a loose ball near goal
        } else {
          k.ty = clamp(b.y * S.cover, -GH + 10, GH - 10); // better keepers cut the angle more
          k.tx = k.homeX + k.out * (distGoal < 280 ? 34 : 10);
        }
      }
      if (k.diveT <= 0) {
        const dx = k.tx - k.x, dy = k.ty - k.y, d = Math.hypot(dx, dy);
        const want = d > 2 ? Math.min(S.spd, d * 8) : 0;
        k.vx += ((d ? (dx / d) * want : 0) - k.vx) * Math.min(1, h * 12);
        k.vy += ((d ? (dy / d) * want : 0) - k.vy) * Math.min(1, h * 12);
      }
    }
    phys.integrate(k, h);
    // stay in the goal area
    const a1 = k.homeX - k.out * 6, a2 = k.homeX + k.out * 120; // just behind the line .. edge of the box
    k.x = clamp(k.x, Math.min(a1, a2), Math.max(a1, a2));
    k.y = clamp(k.y, -GH - 60, GH + 60);
  }

  keeperClear(k) {
    const b = this.ball;
    const opp = this.ps.filter((p) => p.team !== k.team);
    let best = null;
    for (const a of [-0.6, -0.3, 0, 0.3, 0.6]) {
      const dx = Math.cos(a) * k.out, dy = Math.sin(a);
      let clear = Infinity;
      for (const o of opp) {
        const ox = o.x - b.x, oy = o.y - b.y;
        const along = ox * dx + oy * dy;
        if (along > 0) clear = Math.min(clear, Math.abs(ox * dy - oy * dx) + along * 0.1);
      }
      if (!best || clear > best.clear) best = { dx, dy, clear };
    }
    b.held = -1;
    b.vx = best.dx * 640;
    b.vy = best.dy * 640;
    k.noCatch = 0.6;
    this.lastTouch = 'k' + k.team;
    this.setPoss(k.team);
    this.events.push({ e: 'clear', team: k.team });
  }

  collide() {
    const b = this.ball;
    const bodies = [...this.ps, ...this.keepers];
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], c = bodies[j];
        const sliding = a.slideT > 0 ? a : c.slideT > 0 ? c : null;
        const v = phys.collideCircles(a, c, 0.4);
        if (v > 0 && sliding && sliding.team !== (sliding === a ? c : a).team) {
          const victim = sliding === a ? c : a;
          if (victim.stunT !== undefined && victim.stunT <= 0 && victim.m === 1) {
            victim.stunT = 0.7;
            victim.charging = false;
            this.buzz(victim, 80);
            this.events.push({ e: 'tackled', id: victim.id, by: sliding.id });
          }
        }
      }
    }
    if (b.held >= 0) return;
    for (const p of this.ps) {
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d < R + BR) {
        if (p.slideT > 0) {
          // a slide tackle that reaches the ball knocks it away in the slide direction
          const m = Math.hypot(p.vx, p.vy) || 1;
          b.x = p.x + (p.vx / m) * (R + BR + 1);
          b.y = p.y + (p.vy / m) * (R + BR + 1);
          b.vx = (p.vx / m) * 380;
          b.vy = (p.vy / m) * 380;
          this.touch(p);
          this.events.push({ e: 'won', id: p.id });
        } else {
          phys.collideCircles(p, b, 0.3);
          this.touch(p);
        }
      } else if (d < R + BR + 5 && p.slideT <= 0 && p.stunT <= 0 && p.downT <= 0) {
        // dribble assist: a ball just in front of a running player rolls along with them
        const sp = Math.hypot(p.vx, p.vy);
        const bs = Math.hypot(b.vx, b.vy);
        if (sp > 60 && bs < 430 && ((b.x - p.x) * p.vx + (b.y - p.y) * p.vy) / (d * sp) > 0.4) {
          b.vx += (p.vx * 1.12 - b.vx) * 0.12;
          b.vy += (p.vy * 1.12 - b.vy) * 0.12;
          this.touch(p);
        }
      }
    }
    for (const k of this.keepers) {
      const d = Math.hypot(b.x - k.x, b.y - k.y);
      if (d < KR + BR + (k.diveT > 0 ? this.skill.reach * 0.5 : this.skill.body)) {
        const speed = Math.hypot(b.vx, b.vy);
        const shot = speed > 300 && b.vx * -k.out > 0;
        if (k.noCatch <= 0 && speed < this.skill.catchV && k.downT <= 0) {
          b.held = k.team;
          k.hold = 0.75;
          k.diveT = 0;
          this.lastTouch = 'k' + k.team;
          this.setPoss(k.team);
          this.events.push({ e: shot ? 'save' : 'catch', team: k.team });
        } else if (d < KR + BR + this.skill.body) {
          const kk = { x: k.x, y: k.y, vx: k.vx, vy: k.vy, r: KR + this.skill.body, m: k.m };
          phys.collideCircles(kk, b, 0.5);
          k.x = kk.x; k.y = kk.y; k.vx = kk.vx; k.vy = kk.vy;
          if (shot) this.events.push({ e: 'save', team: k.team, parry: true });
          this.lastTouch = 'k' + k.team;
          this.setPoss(k.team);
        }
      }
    }
  }

  moveBall(h) {
    const b = this.ball;
    if (b.held >= 0) return;
    phys.damp(b, 0.75, h);
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 0) { const k = Math.max(0, sp - 55 * h) / sp; b.vx *= k; b.vy *= k; }
    phys.integrate(b, h);
    // posts
    for (const sx of [-HW, HW]) {
      for (const sy of [-GH, GH]) {
        const post = { x: sx, y: sy, vx: 0, vy: 0, r: POST, m: 1e9 };
        const v = phys.collideCircles(post, b, 0.75);
        if (v > 150) this.events.push({ e: 'post' });
      }
    }
    // side walls
    if (b.y - BR < -HH) { b.y = -HH + BR; b.vy = Math.abs(b.vy) * 0.7; }
    if (b.y + BR > HH) { b.y = HH - BR; b.vy = -Math.abs(b.vy) * 0.7; }
    const inMouth = Math.abs(b.y) < GH - BR * 0.3;
    if (!inMouth || Math.abs(b.x) < HW) {
      if (Math.abs(b.x) + BR > HW && !inMouth) {
        b.x = Math.sign(b.x) * (HW - BR);
        b.vx = -b.vx * 0.7;
      }
    } else {
      // inside a goal: net sides and back
      if (Math.abs(b.y) + BR > GH) { b.y = Math.sign(b.y) * (GH - BR); b.vy = -b.vy * 0.3; }
      if (Math.abs(b.x) + BR > HW + GD) { b.x = Math.sign(b.x) * (HW + GD - BR); b.vx = -b.vx * 0.15; b.vy *= 0.5; }
    }
    if (Math.abs(b.x) > HW + BR && Math.abs(b.y) < GH) this.goal(b.x > 0 ? 0 : 1);
  }

  goal(team) {
    this.score[team]++;
    const scorer = this.ps.find((p) => p.id === this.lastPlayer);
    const own = !!scorer && scorer.team !== team;
    const h = scorer && scorer.ctrl ? this.hum.get(scorer.ctrl) : null;
    if (h && !own) h.goals++;
    this.events.push({ e: 'goal', team, id: h ? h.pid : null, k: scorer ? scorer.id : null, own });
    for (const q of this.hum.values()) this.ctx.buzz(q.pid, q.team === team ? [80, 40, 80] : 200);
    this.phase = 'goal';
    this.t = ts(3.2);
    this.kickoffTeam = 1 - team; // the team that conceded kicks off
    for (const p of this.ps) { p.charging = false; p.charge = 0; }
  }

  // ---------------------------------------------------------------- computer footballers (Full team)
  /** One chaser per team goes for the ball when the team doesn't have it under control; the rest keep shape. */
  pickChasers() {
    const b = this.ball;
    this.chaser = [null, null];
    for (const t of [0, 1]) {
      const near = this.ps.some((q) => q.team === t && Math.hypot(q.x - b.x, q.y - b.y) < REACH + 6);
      if (this.poss === t && near) continue;
      let best = Infinity;
      for (const q of this.ps) {
        if (q.team !== t || (q.ctrl && this.ctx.isConnected(q.ctrl))) continue;
        const d = Math.hypot(q.x - b.x, q.y - b.y);
        if (d < best) { best = d; this.chaser[t] = q; }
      }
    }
  }

  aiThink(p, h) {
    p.aiT -= h;
    if (p.aiT > 0 || p.stunT > 0 || p.downT > 0 || p.slideT > 0) return;
    p.aiT = 0.1 + Math.random() * 0.08;
    const b = this.ball;
    const dir = sideOf(p.team);
    const gx = dir * HW;
    const dBall = Math.hypot(b.x - p.x, b.y - p.y);
    const steer = (tx, ty, slow = 50) => {
      const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
      const k = d < 6 ? 0 : Math.min(1, d / slow);
      p.jx = d ? (dx / d) * k : 0; p.jy = d ? (dy / d) * k : 0;
      if (k > 0.25) { p.fx = dx / d; p.fy = dy / d; }
      return d;
    };
    const opps = this.ps.filter((q) => q.team !== p.team);
    const nearestOpp = (x, y) => opps.reduce((m, q) => Math.min(m, Math.hypot(q.x - x, q.y - y)), Infinity);
    p.sprintHeld = false;

    // with the ball
    if (dBall < REACH + 2 && this.poss === p.team && this.lastTouch === p.id && b.held < 0) {
      const distG = Math.hypot(gx - b.x, b.y);
      if (distG < 250 && Math.abs(b.y) < 190 && p.kickCd <= 0 && (distG < 150 || nearestOpp(p.x, p.y) > 45 || Math.random() < 0.3)) {
        const ty = (Math.random() * 2 - 1) * GH * 0.65;
        const m = Math.hypot(gx - b.x, ty - b.y);
        p.fx = (gx - b.x) / m; p.fy = (ty - b.y) / m;
        this.shoot(p, CHARGE_T * (0.45 + Math.random() * 0.55));
        return;
      }
      if (nearestOpp(p.x, p.y) < 70 && p.kickCd <= 0) {
        // under pressure: pass to the most open teammate ahead (humans first)
        let best = null;
        for (const q of this.ps) {
          if (q.team !== p.team || q === p) continue;
          const ahead = (q.x - p.x) * dir;
          const score = nearestOpp(q.x, q.y) + ahead * 0.4 + (q.ctrl ? 60 : 0);
          if (!best || score > best.score) best = { q, score };
        }
        if (best && best.score > 90) {
          const dx = best.q.x - p.x, dy = best.q.y - p.y, m = Math.hypot(dx, dy) || 1;
          p.jx = dx / m; p.jy = dy / m; p.fx = p.jx; p.fy = p.jy;
          this.pass(p);
          return;
        }
      }
      // dribble at goal, drifting away from the nearest defender
      let ty = b.y * 0.6;
      const blocker = opps.find((q) => (q.x - p.x) * dir > 0 && (q.x - p.x) * dir < 120 && Math.abs(q.y - p.y) < 50);
      if (blocker) ty = p.y + (p.y > blocker.y ? 1 : -1) * 120;
      steer(gx, clamp(ty, -HH + 40, HH - 40), 1);
      return;
    }

    // chase the ball
    if (this.chaser && this.chaser[p.team] === p) {
      const lead = clamp(dBall / 500, 0.05, 0.35);
      steer(b.x + b.vx * lead - dir * 10, b.y + b.vy * lead, 1);
      p.sprintHeld = dBall > 160 && p.stamina > 0.5;
      const carrier = opps.find((q) => Math.hypot(q.x - b.x, q.y - b.y) < REACH);
      if (carrier && p.cd <= 0 && b.held < 0) {
        if (dBall < REACH + 12 && Math.random() < 0.5) {
          p.fx = dir; p.fy = 0;
          this.steal(p);
        } else if (dBall < 65 && Math.random() < 0.22) {
          const m = Math.hypot(b.x - p.x, b.y - p.y) || 1;
          p.fx = (b.x - p.x) / m; p.fy = (b.y - p.y) / m;
          this.tackle(p);
        }
      }
      return;
    }

    // keep shape: formation slot, shifted with the ball
    const att = this.poss === p.team;
    const [sx, sy] = SLOTS[p.slot] || [0, 0];
    let tx = dir * sx * HW * 0.72 + b.x * 0.5 + dir * (att ? 90 : -50);
    let ty = sy * HH * 0.72 + b.y * 0.3;
    if (sx < 0 && !att) tx = Math.min(tx * dir, b.x * dir - 40) * dir; // defenders stay goal-side of the ball
    tx = clamp(tx, -HW + 50, HW - 50);
    ty = clamp(ty, -HH + 30, HH - 30);
    const d = steer(tx, ty, 70);
    if (d < 20) { const m = Math.hypot(b.x - p.x, b.y - p.y) || 1; p.fx = (b.x - p.x) / m; p.fy = (b.y - p.y) / m; }
    p.sprintHeld = d > 220 && p.stamina > 0.6;
  }

  // ---------------------------------------------------------------- output
  state() {
    const b = this.ball;
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      clock: r1(this.clock),
      golden: this.golden,
      score: this.score.slice(),
      poss: this.poss,
      kickoff: this.kickoffTeam,
      winner: this.winner,
      field: { HW, HH, GH, GD, R, BR, KR, POST },
      ball: { x: r1(b.x), y: r1(b.y), vx: r1(b.vx), vy: r1(b.vy), held: b.held },
      full: this.full,
      players: this.ps.map((p) => ({
        id: p.id, c: p.ctrl, team: p.team,
        x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy),
        fx: r1(p.fx), fy: r1(p.fy),
        sp: p.sprinting, st: r1(p.stamina), ch: p.charging ? r1(p.charge / CHARGE_T) : 0,
        sl: p.slideT > 0, dn: p.stunT > 0 || p.downT > 0, goals: p.goals,
      })),
      keepers: this.keepers.map((k) => ({
        team: k.team, x: r1(k.x), y: r1(k.y), vx: r1(k.vx), vy: r1(k.vy),
        dv: k.diveT > 0 ? k.diveDir : 0, dn: k.downT > 0, hold: k.hold > 0,
      })),
      ev: this.events.splice(0),
    };
  }

  results() {
    const w = this.winner;
    return [...this.hum.values()]
      .sort((a, b) => (a.team === w ? 0 : 1) - (b.team === w ? 0 : 1) || b.goals - a.goals)
      .map((p) => {
        const us = this.score[p.team], them = this.score[1 - p.team];
        const res = us > them ? 'Won' : us < them ? 'Lost' : 'Drew';
        return { id: p.pid, detail: `${res} ${us}–${them}${p.goals ? ` · ${p.goals} goal${p.goals > 1 ? 's' : ''}` : ''}` };
      });
  }
}

module.exports = {
  id: 'football',
  name: 'Football',
  icon: '⚽',
  desc: '1v1 or 2v2. Just you, or full 5-a-side teams with computer teammates. Pass, power shots, slide tackles.',
  controls: 'Joystick + 3 buttons',
  min: 2,
  max: 4,
  counts: [2, 4],
  howTo: [
    'Score in the other team\'s goal. Computer goalkeepers guard both goals.',
    'With the ball: PASS, or hold SHOOT to power up and release to shoot.',
    'Without it: TACKLE slides into the ball, STEAL is a quick poke.',
    'SPRINT uses stamina. A draw at full time goes to golden goal: next goal wins.',
    'Full team: the computer plays your teammates. SWITCH jumps to the one nearest the ball; a pass takes you with it.',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Run and aim' },
    { k: 'SHOOT', t: 'Hold to power up, release to shoot' },
    { k: 'PASS', t: 'Pass to your teammate (or a short kick)' },
    { k: 'TACKLE', t: 'Slide tackle to win the ball' },
    { k: 'STEAL', t: 'Quick poke at the ball (One each)' },
    { k: 'SWITCH', t: 'Control the teammate nearest the ball (Full team)' },
    { k: 'SPRINT', t: 'Run faster (uses stamina)' },
  ],
  teams: { count: 2, names: ['Red', 'Blue'], colors: ['#ff5d73', '#4dabf7'], balanced: true },
  characters: null,
  options: [
    { id: 'mode', label: 'Teams', def: 'one', choices: [{ v: 'one', label: 'One each' }, { v: 'full', label: 'Full team (5-a-side)' }] },
    { id: 'time', label: 'Match length', def: 180, choices: [{ v: 120, label: '2 min' }, { v: 180, label: '3 min' }, { v: 300, label: '5 min' }] },
    { id: 'keeper', label: 'Goalkeepers', def: 'normal', choices: [{ v: 'easy', label: 'Easy' }, { v: 'normal', label: 'Normal' }, { v: 'hard', label: 'Hard' }] },
  ],
  create: (ctx) => new Football(ctx),
  // exported for tests
  _const: { HW, HH, GH, GD, R, BR, KR, REACH, KEEPERS, OUTFIELD },
};
