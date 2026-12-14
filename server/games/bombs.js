'use strict';
/**
 * Bomb Arena - grid maze, drop bombs, blow up bricks and each other. Last one standing wins the round.
 *
 * Phone: joystick moves (4 directions, corners are forgiving), BOMB drops a bomb.
 * Bricks hide power-ups: BOMB+ (more bombs at once), FIRE+ (longer blasts), SPEED, KICK (walk into bombs to kick them).
 * Bombs set each other off in chain reactions. After a while the arena starts closing in (sudden death).
 *
 * World: 15 x 11 tiles; positions are in tile units (tile centre = i + 0.5).
 */
const { ts, r1, shuffle, botLevel, levelOption, fillOption } = require('./util');

const COLS = 15, ROWS = 11;
const FUSE = 2.4, FLAME_T = 0.55;
const BASE_SPEED = 3.6;
const SUDDEN = 75; // seconds into a round before the walls close in
const EMPTY = 0, WALL = 1, BRICK = 2;
const POWERS = ['bomb', 'fire', 'speed', 'kick'];
const CPU_NAMES = ['Bomby', 'Fuse', 'Kaboom'];
const CPU_COLORS = ['#adb5bd', '#ffa94d', '#a9e34b'];
const DIRS = { r: [1, 0], l: [-1, 0], d: [0, 1], u: [0, -1] };

class Bombs {
  constructor(ctx) {
    this.ctx = ctx;
    this.target = Number(ctx.options.wins) || 3;
    this.density = ctx.options.bricks === 'few' ? 0.5 : ctx.options.bricks === 'lots' ? 0.85 : 0.7;
    const fill = Number(ctx.options.cpu) || 0;
    this.lvl = botLevel(ctx.options);
    this.ps = ctx.players.map((p) => this.newPlayer(p.id, false));
    for (let i = 0; this.ps.length < Math.min(8, fill); i++) {
      const c = this.newPlayer('cpu' + i, true);
      c.name = CPU_NAMES[i % 3]; c.color = CPU_COLORS[i % 3];
      this.ps.push(c);
    }
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    this.round = 0;
    this.events = [];
    this.done = false;
  }

  newPlayer(id, cpu) {
    return { id, cpu, name: null, color: null, x: 0, y: 0, jx: 0, jy: 0, dir: 'd', moving: false, alive: true, wins: 0, kills: 0,
      maxBombs: 1, fire: 2, speed: 0, kick: false, pass: null, inv: 0, out: 0, lastUi: '', ai: { t: 0, goal: null } };
  }

  start() { this.newRound(); }

  newRound() {
    this.round++;
    this.phase = 'intro';
    this.t = ts(2.5);
    this.rt = 0;
    this.grid = new Array(COLS * ROWS).fill(EMPTY);
    this.powers = new Map(); // tile -> power hidden under a brick or lying on the floor
    this.loose = new Map(); // tile -> power visible on the floor
    this.bombs = [];
    this.flames = new Map(); // tile -> seconds left
    this.closeOrder = this.spiral();
    this.closeIdx = 0;
    this.closeT = 0;
    this.winner = null;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1 || (x % 2 === 0 && y % 2 === 0)) this.grid[y * COLS + x] = WALL;
    }
    // spawn spots: corners first, then edge middles
    const spots = [[1, 1], [COLS - 2, ROWS - 2], [COLS - 2, 1], [1, ROWS - 2], [7, 1], [7, ROWS - 2], [1, 5], [COLS - 2, 5]];
    const safe = new Set();
    this.ps.forEach((p, i) => {
      const [sx, sy] = spots[i % spots.length];
      Object.assign(p, { x: sx + 0.5, y: sy + 0.5, alive: true, maxBombs: 1, fire: 2, speed: 0, kick: false, pass: null, inv: 0, out: 0, moving: false, dir: 'd' });
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) safe.add((sy + dy) * COLS + sx + dx);
      this.padUi(p, true);
    });
    const bricks = [];
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] === EMPTY && !safe.has(i) && Math.random() < this.density) { this.grid[i] = BRICK; bricks.push(i); }
    }
    // power-ups hidden under about a third of the bricks (at least a fair spread of each kind)
    const hidden = shuffle(bricks).slice(0, Math.round(bricks.length * 0.32));
    hidden.forEach((i, k) => this.powers.set(i, POWERS[k % POWERS.length]));
  }

  /** Outer ring inwards, clockwise: the order the walls close in during sudden death. */
  spiral() {
    const out = [];
    let x0 = 1, y0 = 1, x1 = COLS - 2, y1 = ROWS - 2;
    while (x0 <= x1 && y0 <= y1) {
      for (let x = x0; x <= x1; x++) out.push(y0 * COLS + x);
      for (let y = y0 + 1; y <= y1; y++) out.push(y * COLS + x1);
      if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push(y1 * COLS + x);
      if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push(y * COLS + x0);
      x0++; y0++; x1--; y1--;
    }
    return out.filter((i) => this.grid[i] !== WALL || true);
  }

  padUi(p, force) {
    if (p.cpu) return;
    const hint = !p.alive ? '💥 Out! Wait for the next round' : `💣 ${p.maxBombs}  🔥 ${p.fire}  👟 ${p.speed}${p.kick ? '  🦶 kick' : ''}`;
    if (!force && hint === p.lastUi) return;
    p.lastUi = hint;
    this.ctx.ui(p.id, { mode: 'pad', stick: true, landscape: true, buttons: [{ id: 'bomb', label: 'BOMB', icon: 'bomb' }], hint });
  }

  input(pid, d) {
    const p = this.byId.get(pid);
    if (!p || p.cpu || !d) return;
    if (Array.isArray(d.j)) {
      const x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      p.jx = Math.max(-1, Math.min(1, x)); p.jy = Math.max(-1, Math.min(1, y));
      return;
    }
    if (d.b === 'bomb' && d.p !== 0) this.dropBomb(p);
  }

  // ---------------------------------------------------------------- grid helpers
  tile(x, y) { return Math.floor(y) * COLS + Math.floor(x); }
  bombAt(i) { return this.bombs.find((b) => b.tile === i); }
  blocked(i, p) {
    if (this.grid[i] !== EMPTY) return true;
    const b = this.bombAt(i);
    return !!b && !(p && p.pass === b);
  }

  dropBomb(p) {
    if (!p.alive || this.phase !== 'play') return;
    const i = this.tile(p.x, p.y);
    if (this.bombAt(i) || this.bombs.filter((b) => b.owner === p.id).length >= p.maxBombs) return;
    const b = { tile: i, x: (i % COLS) + 0.5, y: Math.floor(i / COLS) + 0.5, owner: p.id, t: FUSE, fire: p.fire, vx: 0, vy: 0 };
    this.bombs.push(b);
    p.pass = b; // you can walk off the bomb you just dropped
    this.events.push({ e: 'bomb', id: p.id });
  }

  explode(b) {
    this.bombs.splice(this.bombs.indexOf(b), 1);
    const tiles = [b.tile];
    const bx = b.tile % COLS, by = Math.floor(b.tile / COLS);
    for (const [dx, dy] of Object.values(DIRS)) {
      for (let k = 1; k <= b.fire; k++) {
        const x = bx + dx * k, y = by + dy * k, i = y * COLS + x;
        if (this.grid[i] === WALL) break;
        tiles.push(i);
        if (this.grid[i] === BRICK) {
          this.grid[i] = EMPTY;
          if (this.powers.has(i)) { this.loose.set(i, this.powers.get(i)); this.powers.delete(i); }
          this.events.push({ e: 'brick', i });
          break;
        }
        if (this.loose.has(i)) { this.loose.delete(i); break; } // a blast burns a power-up lying on the floor
        const other = this.bombAt(i);
        if (other) { other.t = Math.min(other.t, 0.06); break; } // chain reaction
      }
    }
    for (const i of tiles) this.flames.set(i, [FLAME_T, b.owner]);
    this.events.push({ e: 'boom', tiles, owner: b.owner });
    for (const p of this.ps) this.buzz(p, 20);
    this.burn();
  }

  burn() {
    for (const p of this.ps) {
      if (!p.alive || p.inv > 0) continue;
      const fl = this.flames.get(this.tile(p.x, p.y));
      if (fl) this.die(p, fl[1]);
    }
  }

  die(p, by) {
    p.alive = false;
    p.out = ++this.outCount;
    const k = this.byId.get(by);
    if (k && k !== p) k.kills++;
    this.events.push({ e: 'die', id: p.id, by, self: k === p });
    this.buzz(p, [120, 60, 200]);
    this.padUi(p);
  }
  buzz(p, pat) { if (!p.cpu) this.ctx.buzz(p.id, pat); }

  // ---------------------------------------------------------------- tick
  tick(dt) {
    if (this.phase === 'intro') {
      this.t -= dt;
      if (this.t <= 0) { this.phase = 'play'; this.outCount = 0; this.events.push({ e: 'go' }); }
      return true;
    }
    if (this.phase === 'roundover') {
      this.t -= dt;
      for (const [i, fl] of this.flames) { fl[0] -= dt; if (fl[0] <= 0) this.flames.delete(i); }
      if (this.t <= 0) {
        if (this.ps.some((p) => p.wins >= this.target) || this.round >= this.target * 3) this.done = true;
        else this.newRound();
      }
      return true;
    }
    this.rt += dt;
    for (const p of this.ps) {
      if (!p.alive) continue;
      if (p.cpu || !this.ctx.isConnected(p.id)) this.think(p, dt);
      this.move(p, dt);
      const i = this.tile(p.x, p.y);
      if (this.loose.has(i)) {
        const pw = this.loose.get(i);
        this.loose.delete(i);
        if (pw === 'bomb') p.maxBombs = Math.min(6, p.maxBombs + 1);
        else if (pw === 'fire') p.fire = Math.min(8, p.fire + 1);
        else if (pw === 'speed') p.speed = Math.min(4, p.speed + 1);
        else if (pw === 'kick') p.kick = true;
        this.events.push({ e: 'power', id: p.id, p: pw });
        this.buzz(p, 25);
        this.padUi(p);
      }
    }
    // sliding (kicked) bombs
    for (const b of this.bombs) {
      if (!b.vx && !b.vy) continue;
      const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
      const ahead = this.tile(nx + Math.sign(b.vx) * 0.5, ny + Math.sign(b.vy) * 0.5);
      const hitP = this.ps.some((p) => p.alive && this.tile(p.x, p.y) === ahead && ahead !== b.tile);
      if (this.grid[ahead] !== EMPTY || (this.bombAt(ahead) && this.bombAt(ahead) !== b) || hitP) {
        b.vx = b.vy = 0; b.x = (b.tile % COLS) + 0.5; b.y = Math.floor(b.tile / COLS) + 0.5;
      } else { b.x = nx; b.y = ny; b.tile = this.tile(b.x, b.y); }
    }
    for (const b of this.bombs.slice()) { b.t -= dt; if (b.t <= 0 && this.bombs.includes(b)) this.explode(b); }
    for (const [i, fl] of this.flames) { fl[0] -= dt; if (fl[0] <= 0) this.flames.delete(i); }
    this.burn();
    // sudden death: the walls close in
    if (this.rt > SUDDEN) {
      if (this.closeIdx === 0 && this.closeT === 0) this.events.push({ e: 'sudden' });
      this.closeT -= dt;
      while (this.closeT <= 0 && this.closeIdx < this.closeOrder.length) {
        const i = this.closeOrder[this.closeIdx++];
        this.closeT += 0.32;
        if (this.grid[i] === WALL) continue;
        this.grid[i] = WALL;
        this.loose.delete(i); this.powers.delete(i);
        const b = this.bombAt(i); if (b) this.bombs.splice(this.bombs.indexOf(b), 1);
        this.events.push({ e: 'slam', i });
        for (const p of this.ps) if (p.alive && this.tile(p.x, p.y) === i) this.die(p, null);
      }
    }
    const alive = this.ps.filter((p) => p.alive);
    if (alive.length <= 1 && this.ps.length > 1) this.endRound(alive[0] || null);
    else if (this.ps.length === 1 && alive.length === 0) this.endRound(null);
    return true;
  }

  endRound(w) {
    this.phase = 'roundover';
    this.t = ts(3.5);
    this.winner = w ? w.id : null;
    if (w) { w.wins++; this.buzz(w, [60, 40, 60, 40, 120]); }
    this.events.push({ e: 'round', id: this.winner });
  }

  move(p, dt) {
    let dx = 0, dy = 0;
    const ax = Math.abs(p.jx), ay = Math.abs(p.jy);
    if (Math.max(ax, ay) > 0.35) { if (ax > ay) dx = Math.sign(p.jx); else dy = Math.sign(p.jy); }
    p.moving = !!(dx || dy);
    if (!p.moving) return;
    p.dir = dx > 0 ? 'r' : dx < 0 ? 'l' : dy > 0 ? 'd' : 'u';
    let dist = (BASE_SPEED + p.speed * 0.55) * dt * (p.cpu ? this.lvl.speed : 1);
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    // leave the pass-through bomb once we're off its tile
    if (p.pass && (!this.bombs.includes(p.pass) || Math.hypot(p.pass.x - p.x, p.pass.y - p.y) > 0.75)) p.pass = null;
    if (dx) {
      const off = p.y - (cy + 0.5);
      const ahead = cy * COLS + cx + dx;
      if (Math.abs(off) > 0.04) {
        // not in the lane: slide towards the lane centre if the way ahead is open, or round the corner
        const other = (cy + Math.sign(off)) * COLS + cx + dx;
        if (!this.blocked(ahead, p)) { const m = Math.min(Math.abs(off), dist); p.y -= Math.sign(off) * m; dist -= m; }
        else if (Math.abs(off) > 0.25 && !this.blocked(other, p)) { p.y += Math.sign(off) * Math.min(dist, 0.5 - Math.abs(off) + 0.01); return; }
        else { p.y -= Math.sign(off) * Math.min(Math.abs(off), dist); }
      }
      const edge = cx + 0.5;
      if (this.blocked(ahead, p) && (p.x - edge) * dx >= -0.001) { this.tryKick(p, ahead, dx, 0); p.x = edge; return; }
      p.x += dx * dist;
      if (this.blocked(ahead, p) && (p.x - edge) * dx > 0) p.x = edge;
    } else {
      const off = p.x - (cx + 0.5);
      const ahead = (cy + dy) * COLS + cx;
      if (Math.abs(off) > 0.04) {
        const other = (cy + dy) * COLS + cx + Math.sign(off);
        if (!this.blocked(ahead, p)) { const m = Math.min(Math.abs(off), dist); p.x -= Math.sign(off) * m; dist -= m; }
        else if (Math.abs(off) > 0.25 && !this.blocked(other, p)) { p.x += Math.sign(off) * Math.min(dist, 0.5 - Math.abs(off) + 0.01); return; }
        else { p.x -= Math.sign(off) * Math.min(Math.abs(off), dist); }
      }
      const edge = cy + 0.5;
      if (this.blocked(ahead, p) && (p.y - edge) * dy >= -0.001) { this.tryKick(p, ahead, 0, dy); p.y = edge; return; }
      p.y += dy * dist;
      if (this.blocked(ahead, p) && (p.y - edge) * dy > 0) p.y = edge;
    }
  }

  tryKick(p, i, dx, dy) {
    const b = this.bombAt(i);
    if (!b || !p.kick || b.vx || b.vy) return;
    b.vx = dx * 9; b.vy = dy * 9;
    this.events.push({ e: 'kick', id: p.id });
  }

  // ---------------------------------------------------------------- computer bomber
  /** Tiles that will be on fire soon (bomb blast lines) and now. */
  danger() {
    const d = new Set(this.flames.keys());
    for (const b of this.bombs) {
      d.add(b.tile);
      const bx = b.tile % COLS, by = Math.floor(b.tile / COLS);
      for (const [dx, dy] of Object.values(DIRS)) {
        for (let k = 1; k <= b.fire; k++) {
          const i = (by + dy * k) * COLS + bx + dx * k;
          if (this.grid[i] === WALL) break;
          d.add(i);
          if (this.grid[i] === BRICK) break;
        }
      }
    }
    return d;
  }
  /** BFS from tile s over walkable tiles; returns the first step towards the nearest tile matching goal(i). */
  bfs(s, goal, avoid, p) {
    const prev = new Map([[s, s]]);
    const q = [s];
    while (q.length) {
      const c = q.shift();
      if (c !== s && goal(c)) {
        let step = c, steps = 1;
        while (prev.get(step) !== s) { step = prev.get(step); steps++; }
        return { step, target: c, steps };
      }
      if (goal(c) && c === s) return { step: s, target: s, steps: 0 };
      for (const [dx, dy] of Object.values(DIRS)) {
        const n = c + dy * COLS + dx;
        if (prev.has(n) || this.blocked(n, p) || (avoid && avoid.has(n))) continue;
        prev.set(n, c);
        q.push(n);
      }
    }
    return null;
  }
  think(p, dt) {
    const ai = p.ai;
    ai.t -= dt;
    const here = this.tile(p.x, p.y);
    if (ai.t <= 0) {
      ai.t = 0.12 * this.lvl.think;
      const danger = this.danger();
      let plan = null;
      if (danger.has(here)) {
        plan = this.bfs(here, (i) => !danger.has(i), new Set(this.flames.keys()), p); // run to safety, not through fire
      } else {
        const enemyNear = this.ps.some((o) => o !== p && o.alive && this.lineHit(here, this.tile(o.x, o.y), p.fire));
        const brickNext = Object.values(DIRS).some(([dx, dy]) => this.grid[here + dy * COLS + dx] === BRICK);
        const mine = this.bombs.filter((b) => b.owner === p.id).length;
        if ((enemyNear || brickNext) && mine < p.maxBombs && Math.random() < 0.6 * this.lvl.k) {
          // only bomb if there is a way out afterwards
          const fake = { tile: here, fire: p.fire };
          this.bombs.push(fake);
          const d2 = this.danger();
          this.bombs.pop();
          const escape = this.bfs(here, (i) => !d2.has(i), null, p);
          if (escape && escape.target !== here && escape.steps <= 3) { this.dropBomb(p); plan = this.bfs(here, (i) => !this.danger().has(i), null, p); }
        }
        if (!plan) {
          const loose = (i) => this.loose.has(i);
          const nearBrick = (i) => Object.values(DIRS).some(([dx, dy]) => this.grid[i + dy * COLS + dx] === BRICK);
          const nearEnemy = (i) => this.ps.some((o) => o !== p && o.alive && Math.abs(this.tile(o.x, o.y) - i) <= 1);
          plan = this.bfs(here, loose, danger, p) || this.bfs(here, nearBrick, danger, p) || this.bfs(here, nearEnemy, danger, p);
        }
      }
      ai.goal = plan ? plan.step : null;
    }
    if (ai.goal === null || ai.goal === here) {
      // centre on the tile and wait
      const ox = (here % COLS) + 0.5 - p.x, oy = Math.floor(here / COLS) + 0.5 - p.y;
      p.jx = Math.abs(ox) > 0.08 ? Math.sign(ox) : 0; p.jy = Math.abs(oy) > 0.08 && !p.jx ? Math.sign(oy) : 0;
      return;
    }
    const gx = (ai.goal % COLS) + 0.5, gy = Math.floor(ai.goal / COLS) + 0.5;
    const dx = gx - p.x, dy = gy - p.y;
    if (Math.abs(dx) > Math.abs(dy)) { p.jx = Math.sign(dx); p.jy = 0; } else { p.jy = Math.sign(dy); p.jx = 0; }
  }
  lineHit(a, b, fire) {
    const ax = a % COLS, ay = Math.floor(a / COLS), bx = b % COLS, by = Math.floor(b / COLS);
    if (ax !== bx && ay !== by) return false;
    const n = Math.abs(ax - bx) + Math.abs(ay - by);
    if (n > fire) return false;
    for (let k = 1; k < n; k++) {
      const i = (ay + Math.sign(by - ay) * k) * COLS + ax + Math.sign(bx - ax) * k;
      if (this.grid[i] !== EMPTY) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- output
  state() {
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      round: this.round, target: this.target,
      rt: r1(this.rt), sudden: SUDDEN,
      COLS, ROWS,
      grid: this.grid.join(''),
      winner: this.winner,
      ps: this.ps.map((p) => ({ id: p.id, cpu: p.cpu, name: p.name, color: p.color, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, dir: p.dir, moving: p.moving, alive: p.alive, wins: p.wins, bombs: p.maxBombs, fire: p.fire, speed: p.speed, kick: p.kick })),
      bombs: this.bombs.map((b) => [Math.round(b.x * 100) / 100, Math.round(b.y * 100) / 100, r1(b.t), b.owner]),
      flames: [...this.flames.keys()],
      loose: [...this.loose.entries()],
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.ps
      .filter((p) => !p.cpu)
      .sort((a, b) => b.wins - a.wins || b.kills - a.kills)
      .map((p) => ({ id: p.id, detail: `${p.wins} round${p.wins === 1 ? '' : 's'} · ${p.kills} blast${p.kills === 1 ? '' : 's'}` }));
  }
}

module.exports = {
  id: 'bombs',
  name: 'Bomb Arena',
  icon: '💥',
  desc: 'Drop bombs, blast bricks, grab power-ups. Last one standing wins.',
  controls: 'Joystick + 1 button',
  min: 1,
  max: 8,
  howTo: [
    'Move with the stick. BOMB drops a bomb that explodes in a cross.',
    'Blow up bricks to find power-ups: 💣 more bombs, 🔥 bigger blasts, 👟 speed, 🦶 kick bombs.',
    'Bombs set off other bombs. Don\'t get caught in your own blast!',
    'After a while the walls close in. Last one standing wins the round.',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Move' },
    { k: 'BOMB', t: 'Drop a bomb' },
  ],
  characters: null,
  teams: null,
  options: [
    { id: 'wins', label: 'Rounds to win', def: 3, choices: [{ v: 2, label: '2' }, { v: 3, label: '3' }, { v: 5, label: '5' }] },
    { id: 'bricks', label: 'Bricks', def: 'normal', choices: [{ v: 'few', label: 'Few' }, { v: 'normal', label: 'Normal' }, { v: 'lots', label: 'Lots' }] },
    fillOption('cpu', 'Computer bombers', [2, 3, 4], 4),
    levelOption(),
  ],
  create: (ctx) => new Bombs(ctx),
  _test: { COLS, ROWS },
};
