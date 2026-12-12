'use strict';
/**
 * Snake Arena - classic snake, but everyone shares the board.
 * Last snake alive wins (or the best survivor when time runs out).
 */
const { ts } = require('./util');

const W = 40;
const H = 24;
const STEP0 = 0.12;
const STEP_MIN = 0.07;
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };

// head position + direction for up to 8 players
const SPAWNS = [
  { x: 6, y: 5, d: 'right' },
  { x: 33, y: 18, d: 'left' },
  { x: 33, y: 5, d: 'left' },
  { x: 6, y: 18, d: 'right' },
  { x: 20, y: 8, d: 'up' },
  { x: 20, y: 15, d: 'down' },
  { x: 14, y: 12, d: 'right' },
  { x: 26, y: 11, d: 'left' },
];

class Snake {
  constructor(ctx) {
    this.ctx = ctx;
    this.limit = Number(ctx.options && ctx.options.time) || 150;
    this.ps = ctx.players.map((p, i) => {
      const s = SPAWNS[i % SPAWNS.length];
      const [dx, dy] = DIRS[s.d];
      return {
        id: p.id,
        cells: [[s.x, s.y], [s.x - dx, s.y - dy], [s.x - 2 * dx, s.y - 2 * dy]],
        dir: s.d,
        queue: [],
        alive: true,
        score: 0,
        grow: 0,
        died: 0,
      };
    });
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    this.food = [];
    this.phase = 'countdown';
    this.t = ts(3);
    this.acc = 0;
    this.time = 0;
    this.eaten = 0;
    this.deaths = 0;
    this.done = false;
    this.events = [];
    this.lastSecs = -1;
  }

  start() {
    for (const p of this.ps) {
      this.ctx.ui(p.id, { mode: 'dpad', hint: 'Swipe or tap arrows. Eat, grow, survive!' });
    }
    this.fillFood();
  }

  input(pid, d) {
    const p = this.byId.get(pid);
    if (!p || !p.alive || !d || !DIRS[d.d]) return;
    if (this.phase === 'over') return;
    const last = p.queue.length ? p.queue[p.queue.length - 1] : p.dir;
    if (d.d === last || d.d === OPP[last]) return;
    if (p.queue.length < 2) p.queue.push(d.d);
  }

  freeCell() {
    const taken = new Set();
    for (const p of this.ps) for (const c of p.cells) taken.add(c[0] + ',' + c[1]);
    for (const f of this.food) taken.add(f[0] + ',' + f[1]);
    for (let i = 0; i < 300; i++) {
      const x = 1 + Math.floor(Math.random() * (W - 2));
      const y = 1 + Math.floor(Math.random() * (H - 2));
      if (!taken.has(x + ',' + y)) return [x, y];
    }
    return null;
  }

  fillFood() {
    const want = Math.max(3, this.ps.length + 1);
    while (this.food.length < want) {
      const c = this.freeCell();
      if (!c) break;
      this.food.push(c);
    }
  }

  stepInterval() {
    return Math.max(STEP_MIN, STEP0 - 0.0015 * this.eaten);
  }

  tick(dt) {
    let dirty = false;
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.t <= 0) {
        this.phase = 'play';
        this.events.push({ e: 'go' });
      } else if (Math.ceil(this.t) !== before) {
        this.events.push({ e: 'tick' });
      }
      return true;
    }
    if (this.phase === 'play') {
      this.time += dt;
      this.acc += dt;
      const iv = this.stepInterval();
      let guard = 0;
      while (this.acc >= iv && guard++ < 4) {
        this.acc -= iv;
        this.step();
        dirty = true;
        if (this.phase !== 'play') break;
      }
      const secs = Math.ceil(this.limit - this.time);
      if (secs !== this.lastSecs) { this.lastSecs = secs; dirty = true; }
      if (this.phase === 'play' && this.time >= this.limit) this.finish();
      return dirty || this.events.length > 0;
    }
    if (this.phase === 'over') {
      this.t -= dt;
      if (this.t <= 0) this.done = true;
      return false;
    }
    return false;
  }

  step() {
    const alive = this.ps.filter((p) => p.alive);
    for (const p of alive) {
      if (p.queue.length) p.dir = p.queue.shift();
      const [dx, dy] = DIRS[p.dir];
      const h = p.cells[0];
      p.cells.unshift([h[0] + dx, h[1] + dy]);
      if (p.grow > 0) p.grow--;
      else p.cells.pop();
    }
    // collisions: any head that shares a cell with anything else (or a wall) dies
    const occ = new Map();
    for (const p of alive) {
      for (const c of p.cells) {
        const k = c[0] + ',' + c[1];
        occ.set(k, (occ.get(k) || 0) + 1);
      }
    }
    const dead = [];
    for (const p of alive) {
      const [x, y] = p.cells[0];
      if (x < 0 || x >= W || y < 0 || y >= H || occ.get(x + ',' + y) > 1) dead.push(p);
    }
    if (dead.length) {
      this.deaths++;
      for (const p of dead) {
        p.alive = false;
        p.died = this.deaths;
        p.cells = [];
        p.queue = [];
        this.events.push({ e: 'die', id: p.id });
        if (this.ctx.buzz) this.ctx.buzz(p.id, [150, 60, 150]);
      }
    }
    // eating (survivors only)
    for (const p of alive) {
      if (!p.alive) continue;
      const [x, y] = p.cells[0];
      const idx = this.food.findIndex((f) => f[0] === x && f[1] === y);
      if (idx >= 0) {
        this.food.splice(idx, 1);
        p.grow += 1;
        p.score += 10;
        this.eaten++;
        this.events.push({ e: 'eat', id: p.id });
        if (this.ctx.buzz) this.ctx.buzz(p.id, 20);
      }
    }
    this.fillFood();

    const left = this.ps.filter((p) => p.alive).length;
    if ((this.ps.length > 1 && left <= 1) || left === 0) this.finish();
  }

  finish() {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.t = ts(2.5);
    this.events.push({ e: 'win' });
  }

  state() {
    return {
      phase: this.phase,
      t: Math.max(0, Math.round(this.t * 10) / 10),
      W, H,
      timeLeft: Math.max(0, Math.ceil(this.limit - this.time)),
      snakes: this.ps.map((p) => ({ id: p.id, cells: p.cells, alive: p.alive, score: p.score, dir: p.dir })),
      food: this.food,
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.ps
      .slice()
      .sort((a, b) => (b.alive ? 1 : 0) - (a.alive ? 1 : 0) || b.died - a.died || b.score - a.score)
      .map((p) => ({ id: p.id, detail: `${p.score} pts${p.alive ? ' · survived' : ''}` }));
  }
}

module.exports = {
  id: 'snake',
  name: 'Snake Arena',
  icon: '🐍',
  desc: 'Everyone on one board. Eat to grow, crash into others, outlast them all.',
  controls: 'Swipe / arrows',
  min: 1,
  max: 8,
  howTo: [
    'Eat the yellow dots to grow and score.',
    'Hitting a wall, yourself or another snake kills you.',
    'Last snake alive wins. Most points wins if time runs out.',
  ],
  controlsHelp: [
    { k: '👆', t: 'Swipe anywhere to turn' },
    { k: '◀ ▶', t: 'Or tap the arrow buttons' },
  ],
  options: [
    { id: 'time', label: 'Time limit', def: 150, choices: [{ v: 90, label: '1:30' }, { v: 150, label: '2:30' }, { v: 240, label: '4:00' }] },
  ],
  create: (ctx) => new Snake(ctx),
};
