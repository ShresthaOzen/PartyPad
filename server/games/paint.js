'use strict';
/**
 * Paint Turf - run around with a paint roller. Most floor in your colour when time runs out wins.
 *
 * Phone: joystick + SPLAT (lob a paint bomb ahead) + DASH (bash into people to splat them).
 * Your own paint speeds you up, other colours slow you down. Splatted players are stunned for a moment
 * and get painted over. Paint buckets give a BIG ROLLER for a few seconds. Free-for-all or Red vs Blue.
 *
 * World 1440 x 800, paint grid of 20-unit cells (72 x 40). Owner -1 = bare floor; otherwise a slot
 * (player index in free-for-all, team index in team mode).
 */
const { ts, r1, clamp, botLevel, levelOption, fillOption } = require('./util');
const phys = require('../kit/phys');

const W = 1440, H = 800, CELL = 20, GW = W / CELL, GH = H / CELL;
const PR = 18, SPEED = 250, ROLL_R = 30;
const SPLAT_CD = 1.3, DASH_CD = 1.0;
const COLORS = ['#ff4d6d', '#4dabf7', '#ffd43b', '#69db7c', '#b197fc', '#ff922b', '#3bc9db', '#f783ac'];
const CPU_NAMES = ['Picasso', 'Splash', 'Drip', 'Blot'];
// a few pillars to run around (can't be painted)
const PILLARS = [[360, 200, 70], [1080, 200, 70], [360, 600, 70], [1080, 600, 70], [720, 400, 90]];

class Paint {
  constructor(ctx) {
    this.ctx = ctx;
    this.teamMode = !!ctx.teams;
    this.timeLeft = Number(ctx.options.time) || 90;
    const fill = Number(ctx.options.cpu) || 0;
    this.lvl = botLevel(ctx.options);
    this.ps = ctx.players.map((p, i) => this.newPlayer(p.id, false, i, this.teamMode ? p.team : null));
    for (let i = 0; this.ps.length < fill; i++) {
      let team = null;
      if (this.teamMode) { const a = this.ps.filter((q) => q.team === 0).length, b = this.ps.filter((q) => q.team === 1).length; team = a <= b ? 0 : 1; }
      const c = this.newPlayer('cpu' + i, true, this.ps.length, team);
      c.name = CPU_NAMES[i % CPU_NAMES.length];
      this.ps.push(c);
    }
    this.ps.forEach((p) => { p.slot = this.teamMode ? p.team : p.idx; p.color = this.teamMode ? ctx.teams.colors[p.team] : COLORS[p.idx % COLORS.length]; });
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    this.grid = new Int8Array(GW * GH).fill(-1);
    this.blocked = new Uint8Array(GW * GH);
    for (let i = 0; i < GW * GH; i++) {
      const x = ((i % GW) + 0.5) * CELL, y = (Math.floor(i / GW) + 0.5) * CELL;
      if (PILLARS.some(([px, py, r]) => Math.hypot(px - x, py - y) < r)) this.blocked[i] = 1;
    }
    this.changed = new Map();
    this.blobs = []; // paint bombs in flight
    this.buckets = [];
    this.bucketT = 8;
    this.events = [];
    this.phase = 'countdown';
    this.t = ts(3);
    this.fullT = 0;
    this.done = false;
    const n = this.ps.length;
    this.ps.forEach((p, i) => {
      const a = (i / n) * Math.PI * 2 + Math.PI;
      p.x = W / 2 + Math.cos(a) * 520; p.y = H / 2 + Math.sin(a) * 300;
      this.paintAt(p.x, p.y, 70, p.slot);
    });
  }

  newPlayer(id, cpu, idx, team) {
    return { id, cpu, idx, team, name: null, x: 0, y: 0, vx: 0, vy: 0, r: PR, m: 1, jx: 0, jy: 0, fx: 1, fy: 0,
      splatCd: 0, dashCd: 0, dashT: 0, stunT: 0, bigT: 0, splats: 0, lastUi: '', ai: { t: 0, tx: 0, ty: 0 } };
  }

  start() { for (const p of this.ps) this.padUi(p, true); }

  padUi(p, force) {
    if (p.cpu) return;
    const hint = p.stunT > 0 ? '🎨 Splatted!' : p.bigT > 0 ? '🖌️ BIG ROLLER!' : 'Paint the floor! Your colour = faster';
    if (!force && hint === p.lastUi) return;
    p.lastUi = hint;
    this.ctx.ui(p.id, { mode: 'pad', stick: true, landscape: true, buttons: [{ id: 'splat', label: 'SPLAT', icon: 'drop' }, { id: 'dash', label: 'DASH', icon: 'bolt' }], hint });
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
    if (d.b === 'splat') this.splat(p);
    else if (d.b === 'dash') this.dash(p);
  }

  cellOf(x, y) { const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL); return cx < 0 || cy < 0 || cx >= GW || cy >= GH ? -1 : cy * GW + cx; }
  paintAt(x, y, r, slot) {
    const c0 = Math.max(0, Math.floor((x - r) / CELL)), c1 = Math.min(GW - 1, Math.floor((x + r) / CELL));
    const r0 = Math.max(0, Math.floor((y - r) / CELL)), r1_ = Math.min(GH - 1, Math.floor((y + r) / CELL));
    for (let cy = r0; cy <= r1_; cy++) for (let cx = c0; cx <= c1; cx++) {
      const i = cy * GW + cx;
      if (this.blocked[i] || this.grid[i] === slot) continue;
      if (Math.hypot((cx + 0.5) * CELL - x, (cy + 0.5) * CELL - y) > r) continue;
      this.grid[i] = slot;
      this.changed.set(i, slot);
    }
  }

  splat(p) {
    if (this.phase !== 'play' || p.splatCd > 0 || p.stunT > 0) return;
    p.splatCd = SPLAT_CD;
    this.blobs.push({ x: p.x, y: p.y, tx: clamp(p.x + p.fx * 260, 30, W - 30), ty: clamp(p.y + p.fy * 260, 30, H - 30), t: 0, slot: p.slot, owner: p.id });
    if (!p.cpu) this.ctx.cooldown(p.id, 'splat', SPLAT_CD);
    this.events.push({ e: 'throw', id: p.id });
  }
  dash(p) {
    if (this.phase !== 'play' || p.dashCd > 0 || p.stunT > 0) return;
    p.dashCd = DASH_CD; p.dashT = 0.25;
    p.vx = p.fx * 680; p.vy = p.fy * 680;
    if (!p.cpu) this.ctx.cooldown(p.id, 'dash', DASH_CD);
    this.events.push({ e: 'dash', id: p.id });
  }
  stun(v, by) {
    if (v.stunT > 0) return;
    v.stunT = 1.3;
    this.paintAt(v.x, v.y, 75, by.slot);
    by.splats++;
    this.events.push({ e: 'splatted', id: v.id, by: by.id });
    if (!v.cpu) this.ctx.buzz(v.id, [80, 40, 80]);
    if (!by.cpu) this.ctx.buzz(by.id, 30);
    this.padUi(v);
  }

  tick(dt) {
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.t <= 0) { this.phase = 'play'; this.events.push({ e: 'go' }); }
      else if (Math.ceil(this.t) !== before) this.events.push({ e: 'tick' });
      return true;
    }
    if (this.phase === 'over') { this.t -= dt; if (this.t <= 0) this.done = true; return true; }
    this.timeLeft -= dt;
    this.fullT -= dt;
    for (const p of this.ps) {
      p.splatCd = Math.max(0, p.splatCd - dt);
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.bigT = Math.max(0, p.bigT - dt);
      if (p.stunT > 0) { p.stunT -= dt; phys.damp(p, 8, dt); if (p.stunT <= 0) this.padUi(p); }
      else {
        if (p.cpu || !this.ctx.isConnected(p.id)) this.think(p, dt);
        const under = this.grid[this.cellOf(p.x, p.y)];
        const k = under === p.slot ? 1.18 : under === -1 || under === undefined ? 1 : 0.7;
        if (p.dashT > 0) { p.dashT -= dt; phys.damp(p, 2, dt); }
        else {
          p.vx += (p.jx * SPEED * k - p.vx) * Math.min(1, dt * 9);
          p.vy += (p.jy * SPEED * k - p.vy) * Math.min(1, dt * 9);
        }
      }
      phys.integrate(p, dt);
      for (const [px, py, r] of PILLARS) {
        const dx = p.x - px, dy = p.y - py, d = Math.hypot(dx, dy) || 1;
        if (d < r + PR) { p.x = px + (dx / d) * (r + PR); p.y = py + (dy / d) * (r + PR); }
      }
      p.x = clamp(p.x, PR, W - PR); p.y = clamp(p.y, PR, H - PR);
      if (p.stunT <= 0 && Math.hypot(p.vx, p.vy) > 20) this.paintAt(p.x + p.fx * 10, p.y + p.fy * 10, p.bigT > 0 ? ROLL_R * 2 : ROLL_R, p.slot);
      for (let i = this.buckets.length - 1; i >= 0; i--) {
        const b = this.buckets[i];
        if (Math.hypot(b.x - p.x, b.y - p.y) < PR + 18) { this.buckets.splice(i, 1); p.bigT = 6; this.events.push({ e: 'bucket', id: p.id }); this.padUi(p); }
      }
    }
    for (let i = 0; i < this.ps.length; i++) for (let j = i + 1; j < this.ps.length; j++) {
      const a = this.ps[i], b = this.ps[j];
      const v = phys.collideCircles(a, b, 0.5);
      if (v > 0 && a.slot !== b.slot) {
        if (a.dashT > 0 && b.dashT <= 0) this.stun(b, a);
        else if (b.dashT > 0 && a.dashT <= 0) this.stun(a, b);
      }
    }
    for (let i = this.blobs.length - 1; i >= 0; i--) {
      const b = this.blobs[i];
      b.t += dt / 0.55;
      if (b.t >= 1) {
        this.blobs.splice(i, 1);
        this.paintAt(b.tx, b.ty, 95, b.slot);
        this.events.push({ e: 'splat', x: r1(b.tx), y: r1(b.ty), slot: b.slot });
        const owner = this.byId.get(b.owner);
        for (const p of this.ps) if (p.slot !== b.slot && Math.hypot(p.x - b.tx, p.y - b.ty) < 70 && owner) this.stun(p, owner);
      }
    }
    this.bucketT -= dt;
    if (this.bucketT <= 0 && this.buckets.length < 2) {
      this.bucketT = 10;
      for (let k = 0; k < 20; k++) {
        const x = 80 + Math.random() * (W - 160), y = 80 + Math.random() * (H - 160);
        if (!this.blocked[this.cellOf(x, y)]) { this.buckets.push({ x, y }); this.events.push({ e: 'newbucket' }); break; }
      }
    }
    if (this.timeLeft <= 10 && !this.warned) { this.warned = true; this.events.push({ e: 'hurry' }); }
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.phase = 'over';
      this.t = ts(5);
      this.final = this.shares();
      this.events.push({ e: 'over' });
      for (const p of this.ps) if (!p.cpu) this.ctx.buzz(p.id, 100);
    }
    return true;
  }

  /** Share of the paintable floor per slot. */
  shares() {
    const counts = {};
    let total = 0;
    for (let i = 0; i < this.grid.length; i++) {
      if (this.blocked[i]) continue;
      total++;
      if (this.grid[i] >= 0) counts[this.grid[i]] = (counts[this.grid[i]] || 0) + 1;
    }
    const out = {};
    for (const k in counts) out[k] = Math.round((counts[k] / total) * 1000) / 10;
    return out;
  }

  think(p, dt) {
    const ai = p.ai;
    ai.t -= dt;
    if (ai.t <= 0 || Math.hypot(ai.tx - p.x, ai.ty - p.y) < 30) {
      ai.t = (1.2 + Math.random()) * this.lvl.think;
      // look for a nearby patch that isn't ours yet
      let best = null, bs = -Infinity;
      for (let k = 0; k < 14; k++) {
        const x = 60 + Math.random() * (W - 120), y = 60 + Math.random() * (H - 120);
        const c = this.cellOf(x, y);
        if (this.blocked[c]) continue;
        const s = (this.grid[c] === p.slot ? -300 : this.grid[c] === -1 ? 100 : 200) - Math.hypot(x - p.x, y - p.y) * 0.5;
        if (s > bs) { bs = s; best = [x, y]; }
      }
      if (best) [ai.tx, ai.ty] = best;
    }
    const dx = ai.tx - p.x, dy = ai.ty - p.y, d = Math.hypot(dx, dy) || 1;
    p.fx = dx / d; p.fy = dy / d;
    p.jx = p.fx * this.lvl.speed; p.jy = p.fy * this.lvl.speed;
    const foe = this.ps.find((o) => o.slot !== p.slot && o.stunT <= 0 && Math.hypot(o.x - p.x, o.y - p.y) < 140);
    if (foe && Math.random() < 0.04 * this.lvl.k) { const m = Math.hypot(foe.x - p.x, foe.y - p.y) || 1; p.fx = (foe.x - p.x) / m; p.fy = (foe.y - p.y) / m; this.dash(p); }
    else if (Math.random() < 0.015 * this.lvl.k) this.splat(p);
  }

  state() {
    const s = {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      time: r1(Math.max(0, this.timeLeft)),
      W, H, CELL, GW, GH, PR, PILLARS,
      ps: this.ps.map((p) => ({ id: p.id, cpu: p.cpu, name: p.name, color: p.color, slot: p.slot, team: p.team, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), fx: r1(p.fx), fy: r1(p.fy), stun: p.stunT > 0, big: p.bigT > 0, dash: p.dashT > 0 })),
      blobs: this.blobs.map((b) => [r1(b.x + (b.tx - b.x) * b.t), r1(b.y + (b.ty - b.y) * b.t), r1(b.t), b.slot]),
      buckets: this.buckets.map((b) => [Math.round(b.x), Math.round(b.y)]),
      share: this.shares(),
      final: this.final || null,
      ev: this.events.splice(0),
    };
    // paint: changed cells every tick, the whole floor once a second (for a reloaded big screen)
    if (this.fullT <= 0) { this.fullT = 1; s.full = Array.from(this.grid, (v) => (v < 0 ? '.' : String.fromCharCode(65 + v))).join(''); }
    s.cells = [];
    for (const [i, v] of this.changed) s.cells.push(i, v);
    this.changed.clear();
    return s;
  }

  results() {
    const sh = this.final || this.shares();
    return this.ps
      .filter((p) => !p.cpu)
      .sort((a, b) => (sh[b.slot] || 0) - (sh[a.slot] || 0) || b.splats - a.splats)
      .map((p) => ({ id: p.id, detail: `${this.teamMode ? this.ctx.teams.names[p.team] + ' team ' : ''}${sh[p.slot] || 0}% painted · ${p.splats} splat${p.splats === 1 ? '' : 's'}` }));
  }
}

module.exports = {
  id: 'paint',
  name: 'Paint Turf',
  icon: '🎨',
  desc: 'Roll paint everywhere. Most floor in your colour wins. Splat your friends!',
  controls: 'Joystick + 2 buttons',
  min: 1,
  max: 8,
  howTo: [
    'Run around to paint the floor in your colour.',
    'Your own colour makes you faster, other colours slow you down.',
    'SPLAT lobs a paint bomb. DASH into someone to splat them and paint over their spot.',
    'Grab paint buckets for a BIG ROLLER. Most floor when time runs out wins!',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Run and paint' },
    { k: 'SPLAT', t: 'Throw a paint bomb ahead' },
    { k: 'DASH', t: 'Dash; bash people to splat them' },
  ],
  characters: null,
  teams: { count: 2, names: ['Pink', 'Blue'], colors: ['#ff4d6d', '#4dabf7'], when: (o) => o.mode === 'teams' },
  options: [
    { id: 'mode', label: 'Mode', def: 'ffa', choices: [{ v: 'ffa', label: 'Free-for-all' }, { v: 'teams', label: 'Pink vs Blue' }] },
    { id: 'time', label: 'Time', def: 90, choices: [{ v: 60, label: '1 min' }, { v: 90, label: '1.5 min' }, { v: 150, label: '2.5 min' }] },
    fillOption('cpu', 'Computer painters', [2, 4, 6], 4),
    levelOption(),
  ],
  create: (ctx) => new Paint(ctx),
};
