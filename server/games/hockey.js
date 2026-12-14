'use strict';
/**
 * Air Hockey - 1v1 or 2v2 on a glowing table. Each side stays in its own half.
 * Phone: joystick moves your mallet, SMASH = quick lunge (hit the puck hard).
 * Players alternate sides as they joined; an empty seat is filled by a computer player, so it is always 1v1 or 2v2.
 */
const { ts, r1, clamp } = require('./util');
const phys = require('../kit/phys');

const W = 1200, H = 680, GOAL = 230, MR = 36, PR = 22;
const SPEED = 560, SMASH_V = 1250, PUCK_MAX = 1500;
const CPU_NAMES = ['Robo', 'Chip', 'Bolt', 'Byte'];
const SKILL = { easy: 0.55, normal: 0.78, hard: 0.95 };
const REACT = { easy: 0.32, normal: 0.16, hard: 0.05 }; // seconds between computer decisions

class Hockey {
  constructor(ctx) {
    this.ctx = ctx;
    this.target = Number(ctx.options.goals) || 7;
    this.skill = SKILL[ctx.options.cpu] || SKILL.normal;
    this.react = REACT[ctx.options.cpu] || REACT.normal;
    const humans = ctx.players.map((p, i) => this.mallet(p.id, false, i % 2));
    const perSide = humans.length > 2 ? 2 : 1;
    const ms = humans.slice();
    for (let side = 0; side < 2; side++) {
      let k = 0;
      while (ms.filter((m) => m.side === side).length < perSide) {
        const c = this.mallet('cpu' + side + k, true, side);
        c.name = CPU_NAMES[side * 2 + k]; k++;
        ms.push(c);
      }
    }
    this.ms = ms;
    for (const side of [0, 1]) ms.filter((m) => m.side === side).forEach((m, i, arr) => { m.slot = i; m.of = arr.length; });
    this.byId = new Map(ms.map((m) => [m.id, m]));
    this.score = [0, 0];
    this.puck = { x: W / 2, y: H / 2, vx: 0, vy: 0, r: PR, m: 1 };
    this.events = [];
    this.done = false;
    this.touch = [null, null]; // last mallet of each side to touch the puck (credited for a goal)
    this.stuckT = 0;
    this.clock = Number(ctx.options.time) || 180;
    this.golden = false;
  }

  mallet(id, cpu, side) {
    return { id, cpu, side, name: null, slot: 0, of: 1, x: 0, y: 0, vx: 0, vy: 0, r: MR, m: 6, jx: 0, jy: 0, smashCd: 0, smashT: 0, goals: 0, hits: 0, lastUi: '' };
  }

  home(m) {
    const x = m.side === 0 ? 150 : W - 150;
    const y = m.of === 1 ? H / 2 : m.slot === 0 ? H / 2 - 140 : H / 2 + 140;
    return [m.of === 2 && m.slot === 1 ? (m.side === 0 ? 330 : W - 330) : x, y];
  }

  start() {
    for (const m of this.ms) {
      if (m.cpu) continue;
      this.ctx.ui(m.id, { mode: 'pad', stick: true, landscape: true, buttons: [{ id: 'smash', label: 'SMASH', icon: 'bolt' }], hint: `You play on the ${m.side === 0 ? 'LEFT' : 'RIGHT'}. Score in the other goal!` });
    }
    this.faceoff(Math.random() < 0.5 ? 0 : 1);
  }

  faceoff(side) {
    for (const m of this.ms) { [m.x, m.y] = this.home(m); m.vx = m.vy = 0; }
    Object.assign(this.puck, { x: side === 0 ? W / 2 - 160 : W / 2 + 160, y: H / 2, vx: 0, vy: 0 });
    this.phase = 'ready';
    this.t = ts(1.6);
  }

  input(pid, d) {
    const m = this.byId.get(pid);
    if (!m || m.cpu || !d) return;
    if (Array.isArray(d.j)) {
      let x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      [m.jx, m.jy] = phys.clampLen(x, y, 1);
      return;
    }
    if (d.p === 1 && d.b === 'smash') this.smash(m);
  }

  smash(m) {
    if (this.phase !== 'play' || m.smashCd > 0) return;
    let dx = m.jx, dy = m.jy;
    if (Math.hypot(dx, dy) < 0.2) { dx = this.puck.x - m.x; dy = this.puck.y - m.y; }
    const d = Math.hypot(dx, dy) || 1;
    m.vx = (dx / d) * SMASH_V; m.vy = (dy / d) * SMASH_V;
    m.smashT = 0.14; m.smashCd = 0.55;
    if (!m.cpu) this.ctx.cooldown(m.id, 'smash', 0.55);
    this.events.push({ e: 'smash', id: m.id });
  }

  tick(dt) {
    if (this.phase === 'over') { this.t -= dt; if (this.t <= 0) this.done = true; return true; }
    if (this.phase === 'goal') { this.t -= dt; phys.damp(this.puck, 3, dt); if (this.t <= 0) this.faceoff(this.nextSide); return true; }
    if (this.phase === 'ready') { this.t -= dt; if (this.t <= 0) { this.phase = 'play'; this.events.push({ e: 'go' }); } }
    const sub = 3, h = dt / sub;
    for (const m of this.ms) {
      m.smashCd = Math.max(0, m.smashCd - dt);
      if (m.cpu || !this.ctx.isConnected(m.id)) { m.thinkT = (m.thinkT || 0) - dt; if (m.thinkT <= 0) { m.thinkT = this.react * (0.7 + Math.random() * 0.6); this.think(m); } }
      if (m.smashT > 0) m.smashT -= dt;
      else { m.vx += (m.jx * SPEED - m.vx) * Math.min(1, dt * 14); m.vy += (m.jy * SPEED - m.vy) * Math.min(1, dt * 14); }
    }
    const p = this.puck;
    for (let s = 0; s < sub; s++) {
      for (const m of this.ms) {
        phys.integrate(m, h);
        const minX = m.side === 0 ? MR : W / 2 + MR, maxX = m.side === 0 ? W / 2 - MR : W - MR;
        m.x = clamp(m.x, minX, maxX); m.y = clamp(m.y, MR, H - MR);
      }
      for (let i = 0; i < this.ms.length; i++) for (let j = i + 1; j < this.ms.length; j++) phys.collideCircles(this.ms[i], this.ms[j], 0.3);
      if (this.phase !== 'play') continue;
      phys.integrate(p, h);
      for (const m of this.ms) {
        const v = phys.collideCircles(m, p, 0.95);
        if (v > 0) {
          this.touch[m.side] = m.id; m.hits++;
          p.vy += (Math.random() - 0.5) * Math.min(120, v * 0.15); // a little spin: no endless dead-straight rallies
          if (v > 60) this.events.push({ e: 'hit', v: Math.round(v), x: r1(p.x), y: r1(p.y) });
          if (!m.cpu && v > 500) this.ctx.buzz(m.id, 25);
          // the puck can be pinned into the wall by a mallet: keep it inside
          p.x = clamp(p.x, PR, W - PR); p.y = clamp(p.y, PR, H - PR);
        }
      }
      [p.vx, p.vy] = phys.clampLen(p.vx, p.vy, PUCK_MAX);
      // walls with goal mouths on the left and right
      if (p.y - PR < 0) { p.y = PR; p.vy = Math.abs(p.vy) * 0.92; this.events.push({ e: 'wall' }); }
      if (p.y + PR > H) { p.y = H - PR; p.vy = -Math.abs(p.vy) * 0.92; this.events.push({ e: 'wall' }); }
      const inMouth = Math.abs(p.y - H / 2) < GOAL / 2 - PR * 0.3;
      if (!inMouth) {
        if (p.x - PR < 0) { p.x = PR; p.vx = Math.abs(p.vx) * 0.92; this.events.push({ e: 'wall' }); }
        if (p.x + PR > W) { p.x = W - PR; p.vx = -Math.abs(p.vx) * 0.92; this.events.push({ e: 'wall' }); }
      } else if (p.x < -PR * 0.5 || p.x > W + PR * 0.5) { this.goal(p.x < 0 ? 1 : 0); break; }
    }
    if (this.phase === 'play') {
      if (!this.golden) {
        this.clock -= dt;
        if (this.clock <= 0) {
          this.clock = 0;
          if (this.score[0] !== this.score[1]) { this.phase = 'over'; this.t = ts(4); this.events.push({ e: 'win', side: this.score[0] > this.score[1] ? 0 : 1 }); return true; }
          this.golden = true;
          this.events.push({ e: 'golden' });
        }
      }
      phys.damp(p, 0.18, dt);
      // a puck that dies in the middle (nobody can reach the line exactly) gets nudged
      this.stuckT = Math.hypot(p.vx, p.vy) < 25 ? this.stuckT + dt : 0;
      if (this.stuckT > 2.5) { p.vx = (p.x < W / 2 ? -1 : 1) * 160; this.stuckT = 0; }
    }
    return true;
  }

  goal(side) {
    this.score[side]++;
    const scorer = this.byId.get(this.touch[side]);
    if (scorer) scorer.goals++;
    this.events.push({ e: 'goal', side, id: scorer ? scorer.id : null });
    for (const m of this.ms) if (!m.cpu) this.ctx.buzz(m.id, m.side === side ? [60, 40, 120] : 200);
    this.touch = [null, null];
    this.nextSide = 1 - side; // the team that conceded gets the puck
    if (this.score[side] >= this.target || this.golden) { this.phase = 'over'; this.t = ts(4); this.events.push({ e: 'win', side }); }
    else { this.phase = 'goal'; this.t = ts(1.8); }
  }

  think(m) {
    const p = this.puck, dir = m.side === 0 ? 1 : -1, ownGoalX = m.side === 0 ? 0 : W;
    const inHalf = m.side === 0 ? p.x < W / 2 + 10 : p.x > W / 2 - 10;
    const coming = p.vx * dir < -40;
    const mates = this.ms.filter((o) => o.side === m.side);
    const iAmStriker = mates.length === 1 || mates.reduce((a, b) => (Math.hypot(a.x - p.x, a.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? a : b)) === m;
    let tx, ty;
    if (!inHalf || !iAmStriker) {
      // guard the goal: stay between the puck and the centre of our goal
      const [hx] = this.home(m);
      const k = (hx - ownGoalX) / ((p.x - ownGoalX) || 1);
      tx = hx; ty = clamp(H / 2 + (p.y - H / 2) * clamp(k, 0.2, 0.8), H / 2 - GOAL * 0.6, H / 2 + GOAL * 0.6);
      if (!iAmStriker && mates.length === 2) ty += m.slot === 0 ? -40 : 40;
    } else {
      // get behind the puck (on the line from the target goal through the puck) and drive through it
      const gx = m.side === 0 ? W + 40 : -40, gy = H / 2 + (Math.random() - 0.5) * 60;
      const lead = 0.12;
      const px = p.x + p.vx * lead, py = p.y + p.vy * lead;
      const ax = px - gx, ay = py - gy, ad = Math.hypot(ax, ay) || 1;
      const bx = px + (ax / ad) * (MR + PR + 8), by = py + (ay / ad) * (MR + PR + 8);
      const behind = (m.x - p.x) * dir < -10;
      if (behind && Math.hypot(m.x - bx, m.y - by) < 50) {
        tx = px - (ax / ad) * 60; ty = py - (ay / ad) * 60;
        if (Math.hypot(p.x - m.x, p.y - m.y) < 120 && Math.random() < 0.08 * this.skill) { m.jx = (px - m.x); m.jy = (py - m.y); this.smash(m); }
      } else if (coming && !behind) { tx = m.x - dir * 80; ty = m.y + (m.y < p.y ? -60 : 60); }
      else { tx = bx; ty = by; }
    }
    const dx = tx - m.x, dy = ty - m.y, d = Math.hypot(dx, dy);
    const sp = Math.min(1, d / 50) * this.skill;
    m.jx = d > 2 ? (dx / d) * sp : 0; m.jy = d > 2 ? (dy / d) * sp : 0;
  }

  state() {
    return {
      phase: this.phase, t: r1(Math.max(0, this.t)), W, H, GOAL, MR, PR,
      score: this.score, target: this.target, clock: Math.ceil(this.clock), golden: this.golden,
      puck: [r1(this.puck.x), r1(this.puck.y), r1(this.puck.vx), r1(this.puck.vy)],
      ms: this.ms.map((m) => ({ id: m.id, cpu: m.cpu, name: m.name, side: m.side, x: r1(m.x), y: r1(m.y), vx: r1(m.vx), vy: r1(m.vy), smash: m.smashT > 0 })),
      ev: this.events.splice(0),
    };
  }

  results() {
    const win = this.score[0] === this.score[1] ? -1 : this.score[0] > this.score[1] ? 0 : 1;
    return this.ms
      .filter((m) => !m.cpu)
      .sort((a, b) => (b.side === win) - (a.side === win) || b.goals - a.goals || b.hits - a.hits)
      .map((m) => ({ id: m.id, detail: `${m.side === win ? 'Won' : 'Lost'} ${this.score[m.side]}-${this.score[1 - m.side]} · ${m.goals} goal${m.goals === 1 ? '' : 's'}` }));
  }
}

module.exports = {
  id: 'hockey',
  name: 'Air Hockey',
  icon: '🏒',
  desc: 'Fast air hockey, 1v1 or 2v2. Smash the puck into the other goal.',
  controls: 'Joystick + 1 button',
  min: 1,
  max: 4,
  howTo: [
    'Move your mallet with the joystick. You can only play in your own half.',
    'Hit the puck into the other goal. Bank shots off the walls work!',
    'SMASH lunges your mallet for a hard hit (short cooldown).',
    'First to the goal target wins, or most goals when time runs out (tied = next goal wins).',
    'Players alternate sides as they joined; empty seats get a computer player.',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Move your mallet' },
    { k: 'SMASH', t: 'Lunge and hit hard' },
  ],
  characters: null,
  teams: null,
  options: [
    { id: 'goals', label: 'First to', def: 7, choices: [{ v: 5, label: '5 goals' }, { v: 7, label: '7 goals' }, { v: 10, label: '10 goals' }] },
    { id: 'time', label: 'Time limit', def: 180, choices: [{ v: 120, label: '2 min' }, { v: 180, label: '3 min' }, { v: 300, label: '5 min' }] },
    { id: 'cpu', label: 'Computer level', def: 'normal', choices: [{ v: 'easy', label: 'Easy' }, { v: 'normal', label: 'Normal' }, { v: 'hard', label: 'Hard' }] },
  ],
  create: (ctx) => new Hockey(ctx),
};
