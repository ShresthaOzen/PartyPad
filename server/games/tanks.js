'use strict';
/**
 * Tank Battle - top-down arena shooter. Deathmatch with respawns (or Red vs Blue).
 *
 * Phone: joystick drives (the turret points where you last pushed the stick), FIRE / DASH / MINE.
 * Bullets bounce off walls twice: careful, your own bullet can hit you after it bounces.
 * Crates break and sometimes drop power-ups: TRIPLE shot, RAPID fire, BIG bullets, SHIELD, REPAIR.
 * Computer tanks can fill the arena.
 *
 * World: a 24 x 13 grid of 60-unit tiles (1440 x 780). '#' wall, 'c' crate, 'S' spawn, '.' floor.
 * Maps are drawn as the left half of the top rows and mirrored, so they are always fair.
 */
const { ts, r1, clamp, botLevel, levelOption, fillOption } = require('./util');
const phys = require('../kit/phys');

const COLS = 24, ROWS = 13, TILE = 60;
const W = COLS * TILE, H = ROWS * TILE;
const TR = 21; // tank radius
const SPEED = 205, BULLET_V = 540, BR = 6;
const FIRE_CD = 0.3, DASH_CD = 1.3, MINE_CD = 0.9, MINE_MAX = 3;
const HP = 3;
const RESPAWN = 2.6;

const MAPS = {
  yard: { name: 'Crate Yard', theme: 'sand', half: [
    'S.....c.....',
    '.##...c.....',
    '.#....cc..##',
    '......c...#.',
    '..cc........',
    '..c....##...',
    'S......#....'] },
  fort: { name: 'Snow Fort', theme: 'snow', half: [
    'S...........',
    '..###..c....',
    '..#....c.###',
    '..#.cc.c....',
    '....c.......',
    '#.......cc..',
    'S.....##....'] },
  maze: { name: 'City Maze', theme: 'city', half: [
    'S...#.......',
    '.##.#.###.c.',
    '.#.....c..c.',
    '.#.###.c.###',
    '...#........',
    '.c.#.cc.##..',
    'S...........'] },
};
function buildMap(def) {
  const top = def.half.map((r) => r + r.split('').reverse().join(''));
  const rows = top.concat(top.slice(0, 6).reverse());
  const grid = [];
  const spawns = [];
  rows.forEach((row, y) => row.split('').forEach((ch, x) => {
    if (ch === 'S') spawns.push({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE });
    grid.push(ch === '#' ? 1 : ch === 'c' ? 2 : 0);
  }));
  return { grid, spawns, name: def.name, theme: def.theme };
}

const POWERS = ['triple', 'rapid', 'big', 'shield', 'repair'];
const BOT_NAMES = ['Tank Tenzing', 'Tank Gita', 'Tank Hari', 'Tank Puja', 'Tank Ram', 'Tank Sunita'];
const BOT_COLORS = ['#adb5bd', '#ffa94d', '#a9e34b', '#e599f7', '#66d9e8', '#ffd43b'];
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

class Tanks {
  constructor(ctx) {
    this.ctx = ctx;
    const o = ctx.options;
    const ids = Object.keys(MAPS);
    this.mapId = MAPS[o.map] ? o.map : ids[Math.floor(Math.random() * ids.length)];
    const m = buildMap(MAPS[this.mapId]);
    this.grid = m.grid;
    this.crateHp = this.grid.map((g) => (g === 2 ? 2 : 0));
    this.crateRegrow = this.grid.map(() => 0);
    this.spawns = m.spawns;
    this.teamMode = !!ctx.teams;
    this.timeLeft = Number(o.time) || 180;
    const fill = Number(o.bots) || 0;
    this.lvl = botLevel(o);
    this.ts = ctx.players.map((p) => this.newTank(p.id, false, this.teamMode ? p.team : null));
    for (let i = 0; this.ts.length < fill; i++) {
      // computer tanks join the smaller team
      let team = null;
      if (this.teamMode) { const red = this.ts.filter((t) => t.team === 0).length, blue = this.ts.filter((t) => t.team === 1).length; team = red <= blue ? 0 : 1; }
      const t = this.newTank('bot' + i, true, team);
      t.name = BOT_NAMES[i % BOT_NAMES.length];
      t.color = BOT_COLORS[i % BOT_COLORS.length];
      this.ts.push(t);
    }
    this.byId = new Map(this.ts.map((t) => [t.id, t]));
    this.bullets = [];
    this.mines = [];
    this.pickups = [];
    this.events = [];
    this.feed = [];
    this.phase = 'countdown';
    this.t = ts(3);
    this.done = false;
    this.teamScore = this.teamMode ? [0, 0] : null;
    this.ts.forEach((t, i) => this.spawn(t, i));
  }

  newTank(id, bot, team) {
    return {
      id, bot, team, name: null, color: null,
      x: 0, y: 0, vx: 0, vy: 0, r: TR, m: 1, a: 0, aim: 0,
      jx: 0, jy: 0, fireHeld: false, cd: 0, dashCd: 0, dashT: 0, mineCd: 0,
      hp: HP, alive: true, deadT: 0, inv: 0, shield: 0, power: null, powerT: 0,
      kills: 0, deaths: 0, score: 0, lastUi: '', ai: { t: 0, path: null, wp: 0, target: null, think: 0 },
    };
  }

  spawn(t, idx) {
    // farthest spawn point from living enemies
    let best = this.spawns[idx % this.spawns.length], bd = -1;
    if (idx === undefined) {
      for (const s of this.spawns) {
        let d = Infinity;
        for (const o of this.ts) if (o !== t && o.alive && !this.friends(o, t)) d = Math.min(d, Math.hypot(o.x - s.x, o.y - s.y));
        if (d > bd) { bd = d; best = s; }
      }
    }
    Object.assign(t, { x: best.x, y: best.y, vx: 0, vy: 0, hp: HP, alive: true, inv: 2, shield: 0, power: null, powerT: 0, dashT: 0 });
    t.a = t.aim = best.x < W / 2 ? 0 : Math.PI;
  }

  friends(a, b) { return this.teamMode && a.team === b.team; }

  start() { for (const t of this.ts) this.padUi(t, true); }

  padUi(t, force) {
    if (t.bot) return;
    const hint = !t.alive ? '💥 Respawning…' : t.power ? `⚡ ${t.power.toUpperCase()}!` : 'Drive with the stick · bullets bounce!';
    if (!force && hint === t.lastUi) return;
    t.lastUi = hint;
    this.ctx.ui(t.id, {
      mode: 'pad', stick: true, landscape: true,
      buttons: [{ id: 'fire', label: 'FIRE', icon: 'target' }, { id: 'dash', label: 'DASH', icon: 'bolt' }, { id: 'mine', label: 'MINE', icon: 'mine' }],
      hint,
    });
  }

  input(pid, d) {
    const t = this.byId.get(pid);
    if (!t || t.bot || !d) return;
    if (Array.isArray(d.j)) {
      let x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      [x, y] = phys.clampLen(x, y, 1);
      t.jx = x; t.jy = y;
      if (Math.hypot(x, y) > 0.3) t.aim = Math.atan2(y, x);
      return;
    }
    const down = d.p !== 0;
    if (d.b === 'fire') { t.fireHeld = down; if (down) this.fire(t); }
    else if (d.b === 'dash' && down) this.dash(t);
    else if (d.b === 'mine' && down) this.mine(t);
  }

  // ---------------------------------------------------------------- grid helpers
  solidAt(x, y) {
    const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
    if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return 1;
    return this.grid[cy * COLS + cx];
  }
  /** Line of sight between two points (walls and crates block). */
  los(x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(d / 20);
    for (let i = 1; i < n; i++) if (this.solidAt(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n)) return false;
    return true;
  }

  // ---------------------------------------------------------------- actions
  fire(t) {
    if (!t.alive || this.phase !== 'play' || t.cd > 0) return;
    if (this.bullets.filter((b) => b.owner === t.id).length >= (t.power === 'rapid' ? 8 : 4)) return;
    t.cd = t.power === 'rapid' ? 0.17 : FIRE_CD;
    const angles = t.power === 'triple' ? [-0.22, 0, 0.22] : [0];
    const big = t.power === 'big';
    for (const da of angles) {
      const a = t.aim + da;
      const bx = t.x + Math.cos(a) * (TR + 10), by = t.y + Math.sin(a) * (TR + 10);
      if (this.solidAt(bx, by)) continue; // barrel inside a wall
      this.bullets.push({ x: bx, y: by, vx: Math.cos(a) * BULLET_V * (big ? 0.85 : 1), vy: Math.sin(a) * BULLET_V * (big ? 0.85 : 1), r: big ? 11 : BR, owner: t.id, bounces: 0, t: 3.5, dmg: big ? 2 : 1, safe: 0.15 });
    }
    t.vx -= Math.cos(t.aim) * 60; t.vy -= Math.sin(t.aim) * 60; // recoil
    this.events.push({ e: 'fire', id: t.id, big });
  }
  dash(t) {
    if (!t.alive || this.phase !== 'play' || t.dashCd > 0) return;
    t.dashCd = DASH_CD; t.dashT = 0.25;
    const a = Math.hypot(t.jx, t.jy) > 0.3 ? Math.atan2(t.jy, t.jx) : t.a;
    t.vx = Math.cos(a) * 640; t.vy = Math.sin(a) * 640;
    if (!t.bot) this.ctx.cooldown(t.id, 'dash', DASH_CD);
    this.events.push({ e: 'dash', id: t.id });
  }
  mine(t) {
    if (!t.alive || this.phase !== 'play' || t.mineCd > 0) return;
    if (this.mines.filter((m) => m.owner === t.id).length >= MINE_MAX) return;
    t.mineCd = MINE_CD;
    this.mines.push({ x: t.x - Math.cos(t.a) * (TR + 4), y: t.y - Math.sin(t.a) * (TR + 4), owner: t.id, arm: 0.9, t: 45 });
    if (!t.bot) this.ctx.cooldown(t.id, 'mine', MINE_CD);
    this.events.push({ e: 'mine', id: t.id });
  }

  damage(t, dmg, byId) {
    if (!t.alive || t.inv > 0 || this.phase !== 'play') return false;
    if (t.shield > 0) { t.shield--; this.events.push({ e: 'shieldhit', id: t.id }); return true; }
    t.hp -= dmg;
    this.events.push({ e: 'hit', id: t.id, by: byId });
    this.buzz(t, 60);
    if (t.hp <= 0) this.kill(t, byId);
    return true;
  }
  kill(t, byId) {
    t.alive = false; t.deadT = RESPAWN; t.deaths++;
    const k = this.byId.get(byId);
    if (k && k !== t && !this.friends(k, t)) {
      k.kills++; k.score++;
      if (this.teamMode) this.teamScore[k.team]++;
      this.buzz(k, [40, 30, 40]);
    } else if (k === t || !k) { t.score = Math.max(0, t.score - 1); } // oops: own bullet / own mine
    this.feed.push({ k: byId, v: t.id, at: this.clock || 0 });
    if (this.feed.length > 5) this.feed.shift();
    this.events.push({ e: 'boom', id: t.id, by: byId, x: r1(t.x), y: r1(t.y), self: k === t });
    this.buzz(t, [150, 50, 150]);
    this.padUi(t);
  }
  buzz(t, p) { if (!t.bot) this.ctx.buzz(t.id, p); }

  breakCrate(i) {
    this.grid[i] = 0;
    this.crateRegrow[i] = 35;
    const x = ((i % COLS) + 0.5) * TILE, y = (Math.floor(i / COLS) + 0.5) * TILE;
    this.events.push({ e: 'crate', x, y });
    if (Math.random() < 0.4) this.pickups.push({ x, y, p: POWERS[Math.floor(Math.random() * POWERS.length)], t: 15 });
  }

  explode(x, y, owner, r) {
    this.events.push({ e: 'explode', x: r1(x), y: r1(y), r });
    for (const t of this.ts) if (t.alive && Math.hypot(t.x - x, t.y - y) < r + TR) this.damage(t, 2, owner);
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] !== 2) continue;
      const cx = ((i % COLS) + 0.5) * TILE, cy = (Math.floor(i / COLS) + 0.5) * TILE;
      if (Math.hypot(cx - x, cy - y) < r + TILE * 0.5) this.breakCrate(i);
    }
  }

  // ---------------------------------------------------------------- tick
  tick(dt) {
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.t <= 0) { this.phase = 'play'; this.clock = 0; this.events.push({ e: 'go' }); }
      else if (Math.ceil(this.t) !== before) this.events.push({ e: 'tick' });
      return true;
    }
    if (this.phase === 'over') {
      this.t -= dt;
      if (this.t <= 0) this.done = true;
      this.moveBullets(dt);
      return true;
    }
    this.clock += dt;
    this.timeLeft -= dt;
    for (const t of this.ts) {
      if (!t.alive) {
        t.deadT -= dt;
        if (t.deadT <= 0) { this.spawn(t); this.events.push({ e: 'spawn', id: t.id }); this.padUi(t); }
        continue;
      }
      if (t.bot || !this.ctx.isConnected(t.id)) this.think(t, dt);
      this.moveTank(t, dt);
    }
    for (let i = 0; i < this.ts.length; i++) for (let j = i + 1; j < this.ts.length; j++) {
      const a = this.ts[i], b = this.ts[j];
      if (a.alive && b.alive) phys.collideCircles(a, b, 0.3);
    }
    this.moveBullets(dt);
    this.updateMines(dt);
    this.updatePickups(dt);
    for (let i = 0; i < this.grid.length; i++) {
      if (this.crateRegrow[i] > 0) {
        this.crateRegrow[i] -= dt;
        if (this.crateRegrow[i] <= 0) {
          const cx = ((i % COLS) + 0.5) * TILE, cy = (Math.floor(i / COLS) + 0.5) * TILE;
          if (this.ts.some((t) => t.alive && Math.abs(t.x - cx) < TILE && Math.abs(t.y - cy) < TILE)) this.crateRegrow[i] = 3;
          else { this.grid[i] = 2; this.crateHp[i] = 2; }
        }
      }
    }
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.phase = 'over';
      this.t = ts(4);
      this.events.push({ e: 'over' });
    }
    return true;
  }

  moveTank(t, dt) {
    t.cd = Math.max(0, t.cd - dt);
    t.dashCd = Math.max(0, t.dashCd - dt);
    t.mineCd = Math.max(0, t.mineCd - dt);
    t.inv = Math.max(0, t.inv - dt);
    if (t.power) { t.powerT -= dt; if (t.powerT <= 0) { t.power = null; this.padUi(t); } }
    if (t.dashT > 0) t.dashT -= dt;
    const live = t.bot || this.ctx.isConnected(t.id) || true;
    const jm = live ? Math.hypot(t.jx, t.jy) : 0;
    if (t.dashT <= 0) {
      if (jm > 0.2) {
        const want = Math.atan2(t.jy, t.jx);
        t.a += clamp(angDiff(t.a, want), -9 * dt, 9 * dt);
        const sp = SPEED * Math.min(1, jm);
        t.vx += (Math.cos(want) * sp - t.vx) * Math.min(1, dt * 10);
        t.vy += (Math.sin(want) * sp - t.vy) * Math.min(1, dt * 10);
      } else phys.damp(t, 10, dt);
    }
    if (t.fireHeld && (t.power === 'rapid')) this.fire(t);
    phys.integrate(t, dt);
    // walls / crates / arena edge
    const cx = Math.floor(t.x / TILE), cy = Math.floor(t.y / TILE);
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
      if (this.grid[y * COLS + x]) phys.circleVsRect(t, x * TILE, y * TILE, TILE, TILE, 0);
    }
    t.x = clamp(t.x, TR, W - TR);
    t.y = clamp(t.y, TR, H - TR);
  }

  moveBullets(dt) {
    const sub = 3, h = dt / sub;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.t -= dt; b.safe -= dt;
      let gone = b.t <= 0;
      for (let s = 0; s < sub && !gone; s++) {
        // move x, then y, bouncing off whichever wall we enter
        const nx = b.x + b.vx * h;
        const cellX = this.solidAt(nx, b.y);
        if (cellX || nx < 0 || nx > W) {
          if (cellX === 2) { gone = this.hitCrate(nx, b.y, b); if (gone) break; }
          b.vx = -b.vx; b.bounces++;
          this.events.push({ e: 'bounce', x: r1(b.x), y: r1(b.y) });
        } else b.x = nx;
        const ny = b.y + b.vy * h;
        const cellY = this.solidAt(b.x, ny);
        if (cellY || ny < 0 || ny > H) {
          if (cellY === 2) { gone = this.hitCrate(b.x, ny, b); if (gone) break; }
          b.vy = -b.vy; b.bounces++;
          this.events.push({ e: 'bounce', x: r1(b.x), y: r1(b.y) });
        } else b.y = ny;
        if (b.bounces > 2) { gone = true; break; }
        if (this.phase !== 'play') continue;
        for (const t of this.ts) {
          if (!t.alive) continue;
          if (t.id === b.owner && b.bounces === 0 && b.safe > -0.2) continue; // can't shoot yourself straight away
          if (Math.hypot(t.x - b.x, t.y - b.y) < TR + b.r) {
            const owner = this.byId.get(b.owner);
            if (owner && owner !== t && this.friends(owner, t)) { gone = true; break; } // friendly bullets just fizzle
            this.damage(t, b.dmg, b.owner);
            gone = true;
            this.events.push({ e: 'impact', x: r1(b.x), y: r1(b.y) });
            break;
          }
        }
      }
      // bullets cancel each other
      if (!gone) {
        for (let j = i - 1; j >= 0; j--) {
          const o = this.bullets[j];
          if (Math.hypot(o.x - b.x, o.y - b.y) < o.r + b.r) { this.bullets.splice(i, 1); this.bullets.splice(j, 1); i--; this.events.push({ e: 'impact', x: r1(b.x), y: r1(b.y) }); gone = null; break; }
        }
      }
      if (gone) this.bullets.splice(i, 1);
    }
  }
  hitCrate(x, y, b) {
    const i = Math.floor(y / TILE) * COLS + Math.floor(x / TILE);
    this.crateHp[i] -= b.dmg;
    this.events.push({ e: 'impact', x: r1(b.x), y: r1(b.y) });
    if (this.crateHp[i] <= 0) this.breakCrate(i);
    return true;
  }

  updateMines(dt) {
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      m.arm -= dt; m.t -= dt;
      let boom = false;
      if (m.arm <= 0) for (const t of this.ts) if (t.alive && Math.hypot(t.x - m.x, t.y - m.y) < 34 && (t.id !== m.owner || m.arm < -2)) boom = true;
      for (const b of this.bullets) if (Math.hypot(b.x - m.x, b.y - m.y) < 14) { boom = true; b.t = 0; }
      if (boom) { this.mines.splice(i, 1); this.explode(m.x, m.y, m.owner, 75); }
      else if (m.t <= 0) this.mines.splice(i, 1);
    }
  }
  updatePickups(dt) {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.t -= dt;
      const t = this.ts.find((q) => q.alive && Math.hypot(q.x - p.x, q.y - p.y) < TR + 16);
      if (t) {
        if (p.p === 'repair') t.hp = Math.min(HP, t.hp + 1);
        else if (p.p === 'shield') t.shield = 2;
        else { t.power = p.p; t.powerT = 9; }
        this.events.push({ e: 'power', id: t.id, p: p.p });
        this.buzz(t, 30);
        this.padUi(t);
        this.pickups.splice(i, 1);
      } else if (p.t <= 0) this.pickups.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------- computer tanks
  think(t, dt) {
    const ai = t.ai;
    ai.think -= dt;
    if (ai.think <= 0) {
      ai.think = (0.35 + Math.random() * 0.2) * this.lvl.think;
      let best = null, bd = Infinity;
      for (const o of this.ts) {
        if (o === t || !o.alive || this.friends(o, t)) continue;
        const d = Math.hypot(o.x - t.x, o.y - t.y) * (this.los(t.x, t.y, o.x, o.y) ? 0.6 : 1);
        if (d < bd) { bd = d; best = o; }
      }
      ai.target = best;
      // grab a nearby power-up first
      const pu = this.pickups.find((p) => Math.hypot(p.x - t.x, p.y - t.y) < 300);
      const goal = pu || best;
      ai.path = goal ? this.path(t.x, t.y, goal.x, goal.y) : null;
      ai.wp = 0;
    }
    const o = ai.target;
    const see = o && o.alive && this.los(t.x, t.y, o.x, o.y);
    let mx = 0, my = 0;
    if (ai.path && ai.wp < ai.path.length) {
      const [px, py] = ai.path[ai.wp];
      const dx = px - t.x, dy = py - t.y, d = Math.hypot(dx, dy);
      if (d < 18) ai.wp++;
      else { mx = dx / d; my = dy / d; }
    }
    if (see) {
      const d = Math.hypot(o.x - t.x, o.y - t.y);
      if (d < 220) { mx = -mx * 0.5; my = -my * 0.5; } // keep some distance
      // aim with a little lead and some wobble
      const lead = d / BULLET_V;
      const ax = o.x + o.vx * lead - t.x, ay = o.y + o.vy * lead - t.y;
      t.aim += clamp(angDiff(t.aim, Math.atan2(ay, ax) + (Math.random() - 0.5) * 0.3 * this.lvl.aim), -5 * dt, 5 * dt); // turret turns, not snaps
      if (d < 620 && Math.random() < 0.06 * this.lvl.k && Math.abs(angDiff(t.aim, Math.atan2(ay, ax))) < 0.25) this.fire(t);
    } else if (Math.hypot(mx, my) > 0) t.aim = Math.atan2(my, mx);
    // dodge incoming bullets
    if (t.dashCd <= 0 && Math.random() < this.lvl.k && this.bullets.some((b) => b.owner !== t.id && Math.hypot(b.x - t.x, b.y - t.y) < 90)) { const s = Math.random() < 0.5 ? 1 : -1; t.jx = -my * s; t.jy = mx * s; this.dash(t); }
    if (Math.random() < 0.003) this.mine(t);
    t.jx = mx * this.lvl.speed; t.jy = my * this.lvl.speed;
  }
  /** Breadth-first search over free tiles; returns waypoints (tile centres). */
  path(x1, y1, x2, y2) {
    const s = Math.floor(y1 / TILE) * COLS + Math.floor(x1 / TILE);
    const g = Math.floor(y2 / TILE) * COLS + Math.floor(x2 / TILE);
    const prev = new Int16Array(COLS * ROWS).fill(-1);
    const q = [s];
    prev[s] = s;
    while (q.length) {
      const c = q.shift();
      if (c === g) break;
      const cx = c % COLS, cy = Math.floor(c / COLS);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, n = ny * COLS + nx;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || prev[n] !== -1 || this.grid[n]) continue;
        prev[n] = c;
        q.push(n);
      }
    }
    if (prev[g] === -1) return null;
    const pts = [];
    for (let c = g; c !== s; c = prev[c]) pts.push([((c % COLS) + 0.5) * TILE, (Math.floor(c / COLS) + 0.5) * TILE]);
    return pts.reverse().slice(0, 6);
  }

  // ---------------------------------------------------------------- output
  state() {
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      time: r1(Math.max(0, this.timeLeft)),
      W, H, TILE, COLS, ROWS, TR,
      mapId: this.mapId, mapName: MAPS[this.mapId].name, theme: MAPS[this.mapId].theme,
      grid: this.grid.join(''),
      teamScore: this.teamScore,
      tanks: this.ts.map((t) => ({
        id: t.id, bot: t.bot, name: t.name, color: t.color, team: t.team,
        x: r1(t.x), y: r1(t.y), vx: r1(t.vx), vy: r1(t.vy), a: Math.round(t.a * 100) / 100, aim: Math.round(t.aim * 100) / 100,
        hp: t.hp, alive: t.alive, inv: t.inv > 0, shield: t.shield, power: t.power, dash: t.dashT > 0,
        kills: t.kills, deaths: t.deaths, score: t.score,
      })),
      bullets: this.bullets.map((b) => [Math.round(b.x), Math.round(b.y), b.r, b.owner]),
      mines: this.mines.map((m) => [Math.round(m.x), Math.round(m.y), m.arm > 0 ? 0 : 1, m.owner]),
      pickups: this.pickups.map((p) => [Math.round(p.x), Math.round(p.y), p.p]),
      feed: this.feed,
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.ts
      .filter((t) => !t.bot)
      .sort((a, b) => (this.teamMode ? this.teamScore[b.team] - this.teamScore[a.team] : 0) || b.score - a.score || a.deaths - b.deaths)
      .map((t) => ({ id: t.id, detail: `${t.kills} kill${t.kills === 1 ? '' : 's'} · ${t.deaths} death${t.deaths === 1 ? '' : 's'}${this.teamMode ? ` · ${this.ctx.teams.names[t.team]} ${this.teamScore[t.team]}` : ''}` }));
  }
}

module.exports = {
  id: 'tanks',
  name: 'Tank Battle',
  icon: '🎯',
  desc: 'Top-down tank deathmatch. Bouncing bullets, mines, crates with power-ups.',
  controls: 'Joystick + 3 buttons',
  min: 1,
  max: 8,
  howTo: [
    'Drive with the stick. Your turret aims where you last pushed it.',
    'FIRE shoots bullets that bounce off walls twice. Watch out, your own bullets can hit you after a bounce!',
    'DASH for a burst of speed. MINE drops a mine behind you.',
    'Shoot crates for power-ups. Most kills when the time runs out wins.',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Drive and aim' },
    { k: 'FIRE', t: 'Shoot (bounces off walls)' },
    { k: 'DASH', t: 'Speed burst' },
    { k: 'MINE', t: 'Drop a mine' },
  ],
  characters: null,
  teams: { count: 2, names: ['Red', 'Blue'], colors: ['#ff5d73', '#4dabf7'], when: (o) => o.mode === 'teams' },
  options: [
    { id: 'mode', label: 'Mode', def: 'ffa', choices: [{ v: 'ffa', label: 'Free-for-all' }, { v: 'teams', label: 'Red vs Blue' }] },
    { id: 'time', label: 'Match length', def: 180, choices: [{ v: 120, label: '2 min' }, { v: 180, label: '3 min' }, { v: 300, label: '5 min' }] },
    { id: 'map', label: 'Arena', def: 'random', choices: [{ v: 'random', label: 'Random' }, { v: 'yard', label: 'Crate Yard' }, { v: 'fort', label: 'Snow Fort' }, { v: 'maze', label: 'City Maze' }] },
    fillOption('bots', 'Computer tanks', [2, 4, 6], 4),
    levelOption(),
  ],
  create: (ctx) => new Tanks(ctx),
  _test: { MAPS, buildMap, COLS, ROWS },
};
