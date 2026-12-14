'use strict';
/**
 * Hot Potato - someone holds a sizzling bomb. Tag another player (or throw it at them) to get rid of it.
 * When the fuse runs out the holder is out. Last one left wins. The fuse length is a secret!
 *
 * Phone: joystick + DASH + THROW (only works while you hold the bomb).
 * The holder runs a little faster. You can't pass it straight back to the person who gave it to you.
 */
const { ts, r1, clamp, botLevel, levelOption, fillOption } = require('./util');
const DASH_CD = 0.9;
const phys = require('../kit/phys');

const W = 1280, H = 720, PR = 20;
const SPEED = 255, HOLDER_SPEED = 290;
const BUSHES = [[300, 200, 46], [980, 200, 46], [300, 520, 46], [980, 520, 46], [640, 360, 60]];
const CPU_NAMES = ['Aloo', 'Momo', 'Chatpate', 'Sel Roti'];
const CPU_COLORS = ['#adb5bd', '#ffa94d', '#a9e34b', '#e599f7'];

class Potato {
  constructor(ctx) {
    this.ctx = ctx;
    const fill = Number(ctx.options.cpu) || 0;
    this.lvl = botLevel(ctx.options);
    this.fuseMin = ctx.options.fuse === 'short' ? 7 : ctx.options.fuse === 'long' ? 16 : 11;
    this.ps = ctx.players.map((p) => this.newPlayer(p.id, false));
    for (let i = 0; this.ps.length < fill; i++) {
      const c = this.newPlayer('cpu' + i, true);
      c.name = CPU_NAMES[i % 4]; c.color = CPU_COLORS[i % 4];
      this.ps.push(c);
    }
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    this.outOrder = [];
    this.events = [];
    this.done = false;
    this.round = 0;
    this.ball = null; // a thrown bomb in flight / on the ground
  }

  newPlayer(id, cpu) {
    return { id, cpu, name: null, color: null, x: 0, y: 0, vx: 0, vy: 0, r: PR, m: 1, jx: 0, jy: 0, fx: 1, fy: 0,
      alive: true, dashCd: 0, dashT: 0, noTag: 0, from: null, held: 0, passes: 0, lastUi: '', ai: { t: 0, tx: 0, ty: 0 } };
  }

  start() { this.newRound(); }

  newRound() {
    this.round++;
    this.phase = 'intro';
    this.t = ts(2.2);
    const alive = this.ps.filter((p) => p.alive);
    alive.forEach((p, i) => {
      const a = (i / alive.length) * Math.PI * 2;
      Object.assign(p, { x: W / 2 + Math.cos(a) * 420, y: H / 2 + Math.sin(a) * 250, vx: 0, vy: 0, noTag: 0, from: null });
    });
    this.holder = alive[Math.floor(Math.random() * alive.length)];
    this.ball = null;
    this.fuse = this.fuseMin + Math.random() * 8;
    this.fuseMax = this.fuse;
    for (const p of this.ps) this.padUi(p, true);
  }

  padUi(p, force) {
    if (p.cpu) return;
    const has = this.holder === p;
    const hint = !p.alive ? '💥 You exploded! Watch the others' : has ? '🔥 YOU HAVE THE BOMB! Tag someone!' : 'Run! Don\'t get the bomb';
    if (!force && hint === p.lastUi) return;
    p.lastUi = hint;
    this.ctx.ui(p.id, { mode: 'pad', stick: true, landscape: true, buttons: [{ id: 'dash', label: 'DASH', icon: 'bolt' }, { id: 'throw', label: has ? 'THROW!' : 'THROW', icon: 'bomb' }], hint });
  }

  input(pid, d) {
    const p = this.byId.get(pid);
    if (!p || p.cpu || !d) return;
    if (Array.isArray(d.j)) {
      let x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      [x, y] = phys.clampLen(x, y, 1);
      p.jx = x; p.jy = y;
      const m = Math.hypot(x, y);
      if (m > 0.3) { p.fx = x / m; p.fy = y / m; }
      return;
    }
    if (d.p === 0) return;
    if (d.b === 'dash') this.dash(p);
    else if (d.b === 'throw') this.throwBomb(p);
  }

  dash(p) {
    if (this.phase !== 'play' || !p.alive || p.dashCd > 0) return;
    p.dashCd = DASH_CD; p.dashT = 0.22;
    p.vx = p.fx * 620; p.vy = p.fy * 620;
    if (!p.cpu) this.ctx.cooldown(p.id, 'dash', DASH_CD);
    this.events.push({ e: 'dash', id: p.id });
  }
  throwBomb(p) {
    if (this.phase !== 'play' || this.holder !== p) return;
    this.holder = null;
    this.ball = { x: p.x + p.fx * 30, y: p.y + p.fy * 30, vx: p.fx * 640, vy: p.fy * 640, t: 0, from: p.id };
    this.events.push({ e: 'throw', id: p.id });
    for (const q of this.ps) this.padUi(q);
  }
  give(to, from) {
    this.holder = to;
    this.ball = null;
    to.from = from ? from.id : null;
    to.noTag = 0.25;
    if (from) { from.noTag = 0.9; from.passes++; }
    this.events.push({ e: 'pass', id: to.id, from: from ? from.id : null });
    if (!to.cpu) this.ctx.buzz(to.id, [60, 30, 60]);
    for (const q of this.ps) this.padUi(q);
  }

  tick(dt) {
    if (this.phase === 'intro') {
      this.t -= dt;
      if (this.t <= 0) { this.phase = 'play'; this.events.push({ e: 'go' }); }
      return true;
    }
    if (this.phase === 'boom') {
      this.t -= dt;
      for (const p of this.ps) { phys.damp(p, 6, dt); phys.integrate(p, dt); }
      if (this.t <= 0) {
        if (this.ps.filter((p) => p.alive).length <= 1) this.done = true;
        else this.newRound();
      }
      return true;
    }
    const alive = this.ps.filter((p) => p.alive);
    for (const p of alive) {
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.noTag = Math.max(0, p.noTag - dt);
      if (p === this.holder) p.held += dt;
      if (p.cpu || !this.ctx.isConnected(p.id)) this.think(p, dt);
      if (p.dashT > 0) { p.dashT -= dt; phys.damp(p, 2, dt); }
      else {
        const sp = p === this.holder ? HOLDER_SPEED : SPEED;
        p.vx += (p.jx * sp - p.vx) * Math.min(1, dt * 10);
        p.vy += (p.jy * sp - p.vy) * Math.min(1, dt * 10);
      }
      phys.integrate(p, dt);
      for (const [bx, by, r] of BUSHES) {
        const dx = p.x - bx, dy = p.y - by, d = Math.hypot(dx, dy) || 1;
        if (d < r + PR) { p.x = bx + (dx / d) * (r + PR); p.y = by + (dy / d) * (r + PR); }
      }
      p.x = clamp(p.x, PR, W - PR); p.y = clamp(p.y, PR, H - PR);
    }
    for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i], b = alive[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < PR * 2 + 4) {
        const h = this.holder;
        if (h === a && b.id !== a.from && b.noTag <= 0 && a.noTag <= 0) this.give(b, a);
        else if (h === b && a.id !== b.from && a.noTag <= 0 && b.noTag <= 0) this.give(a, b);
      }
      phys.collideCircles(a, b, 0.6);
    }
    // a thrown bomb flies, then rolls; anyone it touches gets it (the thrower only after it lands)
    if (this.ball) {
      const b = this.ball;
      b.t += dt;
      phys.damp(b, b.t > 0.35 && b.t < 0.8 ? 4 : 0.5, dt);
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.x < 10 || b.x > W - 10) b.vx = -b.vx;
      if (b.y < 10 || b.y > H - 10) b.vy = -b.vy;
      b.x = clamp(b.x, 10, W - 10); b.y = clamp(b.y, 10, H - 10);
      // a miss comes back like a boomerang: no dodging the bomb by throwing it into a corner
      const thrower = this.byId.get(b.from);
      if (b.t > 0.8 && thrower && thrower.alive) { const dx = thrower.x - b.x, dy = thrower.y - b.y, d = Math.hypot(dx, dy) || 1; b.vx += (dx / d) * 2400 * dt; b.vy += (dy / d) * 2400 * dt; [b.vx, b.vy] = phys.clampLen(b.vx, b.vy, 700); }
      for (const p of alive) {
        if (p.id === b.from && b.t < 0.8) continue;
        if (Math.hypot(p.x - b.x, p.y - b.y) < PR + 12) { this.give(p, p.id === b.from ? null : this.byId.get(b.from)); if (p.id !== b.from) p.from = b.from; break; }
      }
    }
    this.fuse -= dt;
    if (this.fuse <= 0) this.explode();
    return true;
  }

  explode() {
    let victim = this.holder;
    if (!victim && this.ball) {
      // bomb on the ground: whoever is nearest to it gets blown up
      const b = this.ball;
      victim = this.ps.filter((p) => p.alive).reduce((m, p) => (!m || Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(m.x - b.x, m.y - b.y) ? p : m), null);
    }
    this.phase = 'boom';
    this.t = ts(3);
    if (victim) {
      victim.alive = false;
      this.outOrder.push(victim.id);
      for (const p of this.ps) if (p.alive && Math.hypot(p.x - victim.x, p.y - victim.y) < 160) { const d = Math.hypot(p.x - victim.x, p.y - victim.y) || 1; p.vx = ((p.x - victim.x) / d) * 700; p.vy = ((p.y - victim.y) / d) * 700; }
      if (!victim.cpu) this.ctx.buzz(victim.id, [200, 80, 300]);
    }
    this.events.push({ e: 'boom', id: victim ? victim.id : null, x: r1(victim ? victim.x : 0), y: r1(victim ? victim.y : 0) });
    this.holder = null;
    this.ball = null;
    for (const p of this.ps) this.padUi(p);
  }

  think(p, dt) {
    const ai = p.ai;
    ai.t -= dt;
    const alive = this.ps.filter((q) => q.alive && q !== p);
    if (this.holder === p) {
      // chase the nearest player that can be tagged
      const tgt = alive.filter((q) => q.id !== p.from).reduce((m, q) => (!m || Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(m.x - p.x, m.y - p.y) ? q : m), null) || alive[0];
      if (tgt) {
        const dx = tgt.x + tgt.vx * 0.3 - p.x, dy = tgt.y + tgt.vy * 0.3 - p.y, d = Math.hypot(dx, dy) || 1;
        p.jx = dx / d; p.jy = dy / d; p.fx = p.jx; p.fy = p.jy;
        p.jx *= this.lvl.speed; p.jy *= this.lvl.speed;
        if (d < 150 && Math.random() < 0.06 * this.lvl.k) this.dash(p);
        else if (d < 260 && this.fuse < 3 && Math.random() < 0.05 * this.lvl.k) this.throwBomb(p);
      }
      return;
    }
    // run from the bomb (or go grab it if it's lying on the ground far from others? no: avoid it)
    const danger = this.holder || this.ball;
    if (!danger) { p.jx = p.jy = 0; return; }
    if (ai.t <= 0) {
      ai.t = (0.25 + Math.random() * 0.25) * this.lvl.think;
      // pick the open spot farthest from the danger
      let best = null, bs = -Infinity;
      for (let k = 0; k < 10; k++) {
        const x = 60 + Math.random() * (W - 120), y = 60 + Math.random() * (H - 120);
        const s = Math.hypot(x - danger.x, y - danger.y) - Math.hypot(x - p.x, y - p.y) * 0.6;
        if (s > bs) { bs = s; best = [x, y]; }
      }
      [ai.tx, ai.ty] = best;
    }
    const dx = ai.tx - p.x, dy = ai.ty - p.y, d = Math.hypot(dx, dy) || 1;
    p.jx = (dx / d) * Math.min(1, d / 40) * this.lvl.speed; p.jy = (dy / d) * Math.min(1, d / 40) * this.lvl.speed;
    const dd = Math.hypot(danger.x - p.x, danger.y - p.y);
    if (dd < 110 && Math.random() < 0.05 * this.lvl.k) { p.fx = (p.x - danger.x) / (dd || 1); p.fy = (p.y - danger.y) / (dd || 1); this.dash(p); }
  }

  state() {
    const heat = this.phase === 'play' ? 1 - this.fuse / this.fuseMax : 0;
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      round: this.round,
      W, H, PR, BUSHES,
      heat: Math.round(heat * 100) / 100,
      holder: this.holder ? this.holder.id : null,
      ball: this.ball ? [r1(this.ball.x), r1(this.ball.y), r1(this.ball.t)] : null,
      ps: this.ps.map((p) => ({ id: p.id, cpu: p.cpu, name: p.name, color: p.color, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), fx: r1(p.fx), fy: r1(p.fy), alive: p.alive, dash: p.dashT > 0 })),
      left: this.ps.filter((p) => p.alive).length,
      ev: this.events.splice(0),
    };
  }

  results() {
    const ranked = this.ps.filter((p) => p.alive).concat(this.outOrder.slice().reverse().map((id) => this.byId.get(id)));
    return ranked
      .filter((p) => !p.cpu)
      .map((p) => {
        const place = ranked.indexOf(p) + 1;
        return { id: p.id, detail: `${place === 1 ? 'Survivor!' : ordinal(place) + ' place'} · held the bomb ${Math.round(p.held)}s` };
      });
  }
}
function ordinal(n) { return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'); }

module.exports = {
  id: 'potato',
  name: 'Hot Potato',
  icon: '🔥',
  desc: 'Pass the sizzling bomb before it blows. Last one standing wins.',
  controls: 'Joystick + 2 buttons',
  min: 1,
  max: 8,
  howTo: [
    'One player has the bomb. Touch someone to pass it on, or THROW it at them.',
    'You can\'t pass it straight back to the person who gave it to you. A missed throw flies back to you!',
    'When the fuse runs out, whoever holds it is out. Nobody knows how long the fuse is!',
    'Last one standing wins.',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Run' },
    { k: 'DASH', t: 'Quick burst (catch people or escape)' },
    { k: 'THROW', t: 'Throw the bomb (only while you hold it)' },
  ],
  characters: null,
  teams: null,
  options: [
    { id: 'fuse', label: 'Fuse', def: 'normal', choices: [{ v: 'short', label: 'Short (panic!)' }, { v: 'normal', label: 'Normal' }, { v: 'long', label: 'Long' }] },
    fillOption('cpu', 'Computer players', [3, 4, 6], 4),
    levelOption(),
  ],
  create: (ctx) => new Potato(ctx),
};
