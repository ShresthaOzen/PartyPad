'use strict';
/**
 * Brawl - side-view fighting game. 1v1 duel (the main mode), or 3-4 player free-for-all / 2v2.
 *
 * Phone: joystick + PUNCH / KICK / JUMP.
 *   stick: walk, down = crouch, hold away from the opponent = block (down-away = low block)
 *   JUMP button jumps (towards where the stick points); down + JUMP = dodge roll with invincibility
 *   P, P, P            jab chain (3rd hit launches)        P, P, K   finisher kick (knockdown)
 *   K, K               kick into roundhouse                down+P    rising uppercut (launcher)
 *   down+K             sweep (low, knockdown)              in the air: P air punch, K dive kick (overhead)
 *   up+P / up+K        two specials per character (stick up no longer jumps, so walking never triggers them)
 *   PUNCH + KICK together when the super meter is full = SUPER.
 * Hits cause hit-stop (a tiny freeze), screen shake on the big screen, and combos scale damage down.
 *
 * World: stage 1400 wide, x = -700..700, y = height above the floor (up is +).
 */
const { ts, r1, clamp, botLevel, levelOption } = require('./util');

const HALF = 700;
const BODY_W = 30;
const GRAV = 2600;
const BUFFER = 0.28; // input buffer, generous for Wi-Fi lag
const SUPER_PAIR = 0.2; // PUNCH and KICK pressed this close together = SUPER
const DODGE_CD = 0.45;
const ROUND_TIME = 60;

// move: s startup, a active, r recovery (seconds); box [x0, x1, y0, y1] in front of the fighter (y from the feet up)
// kb [x, y] knockback velocity, hs hitstun, type mid/low/high (high = overhead: must stand to block)
const BASE = {
  jab: { s: 0.06, a: 0.08, r: 0.13, dmg: 5, box: [10, 82, 95, 140], kb: [140, 0], hs: 0.32, chain: { P: 'jab2', K: 'finisher' } },
  jab2: { s: 0.06, a: 0.08, r: 0.15, dmg: 6, box: [10, 86, 90, 140], kb: [160, 0], hs: 0.34, chain: { P: 'hook', K: 'finisher' } },
  hook: { s: 0.09, a: 0.1, r: 0.28, dmg: 9, box: [10, 90, 90, 145], kb: [260, 620], hs: 0.5, launch: true },
  finisher: { s: 0.1, a: 0.1, r: 0.3, dmg: 11, box: [10, 112, 50, 120], kb: [620, 260], hs: 0.5, kd: true },
  kick: { s: 0.1, a: 0.1, r: 0.2, dmg: 8, box: [10, 112, 55, 115], kb: [230, 0], hs: 0.36, chain: { K: 'round', P: 'jab' } },
  round: { s: 0.12, a: 0.11, r: 0.3, dmg: 11, box: [10, 120, 80, 150], kb: [520, 200], hs: 0.5, kd: true },
  upper: { s: 0.07, a: 0.13, r: 0.32, dmg: 10, box: [5, 80, 60, 200], kb: [120, 980], hs: 0.6, launch: true, crouchStart: true },
  sweep: { s: 0.1, a: 0.12, r: 0.3, dmg: 8, box: [10, 125, 0, 40], kb: [160, 0], hs: 0.4, type: 'low', kd: true, crouch: true },
  airP: { s: 0.05, a: 0.14, r: 0.1, dmg: 7, box: [5, 80, 60, 130], kb: [200, 100], hs: 0.4, type: 'high', air: true },
  airK: { s: 0.07, a: 0.25, r: 0.08, dmg: 9, box: [0, 95, -10, 70], kb: [320, 150], hs: 0.45, type: 'high', air: true, dive: [380, -700] },
};

const CHARACTERS = [
  {
    id: 'blaze', name: 'Blaze', icon: '🔥', desc: 'All-rounder. Flame dash + fireball',
    hp: 100, speed: 1, jump: 1000, dmgK: 1,
    sp1: { name: 'Flame Dash', s: 0.12, a: 0.18, r: 0.3, dmg: 13, box: [10, 95, 70, 140], kb: [460, 260], hs: 0.5, dash: 820, kd: true },
    sp2: { name: 'Fireball', s: 0.18, a: 0.05, r: 0.32, proj: { v: 640, dmg: 10, r: 26, kb: [300, 120], hs: 0.45, y: 105 }, cd: 0.8 },
    sup: { name: 'Dragon Fire', s: 0.35, a: 0.05, r: 0.5, proj: { v: 820, dmg: 26, r: 60, kb: [700, 500], hs: 0.9, y: 100, big: true, kd: true } },
  },
  {
    id: 'rocky', name: 'Rocky', icon: '🪨', desc: 'Big and tough. Charge + ground slam',
    hp: 125, speed: 0.82, jump: 900, dmgK: 1.15,
    sp1: { name: 'Rhino Charge', s: 0.14, a: 0.28, r: 0.32, dmg: 14, box: [5, 85, 40, 140], kb: [560, 300], hs: 0.55, dash: 640, armor: true, kd: true },
    sp2: { name: 'Ground Slam', s: 0.26, a: 0.1, r: 0.36, dmg: 11, box: [-200, 200, -5, 50], kb: [380, 520], hs: 0.6, type: 'low', kd: true, slam: true, cd: 0.9 },
    sup: { name: 'Earthquake', s: 0.4, a: 0.2, r: 0.5, dmg: 28, box: [-900, 900, -5, 60], kb: [500, 900], hs: 1, kd: true, slam: true, unblockable: true },
  },
  {
    id: 'kiko', name: 'Kiko', icon: '🌀', desc: 'Fast and tricky. Flurry + flying kick',
    hp: 90, speed: 1.22, jump: 1120, dmgK: 0.92,
    sp1: { name: 'Flurry', s: 0.08, a: 0.36, r: 0.24, dmg: 4, box: [10, 90, 70, 145], kb: [90, 0], hs: 0.3, multi: 4 },
    sp2: { name: 'Flying Kick', s: 0.12, a: 0.32, r: 0.18, dmg: 12, box: [10, 100, 20, 110], kb: [520, 280], hs: 0.5, leap: [760, 560], kd: true, cd: 0.7 },
    sup: { name: 'Shadow Strike', s: 0.25, a: 0.45, r: 0.45, dmg: 6, box: [-40, 120, 20, 160], kb: [200, 160], hs: 0.5, multi: 5, teleport: true, unblockable: true },
  },
];
const CHAR = Object.fromEntries(CHARACTERS.map((c) => [c.id, c]));
const CPU_NAMES = ['Bot Bhim', 'Bot Laxmi', 'Bot Raju'];

class Fighter {
  constructor(ctx) {
    this.ctx = ctx;
    this.target = Number(ctx.options.wins) || 2;
    this.teamMode = !!ctx.teams;
    this.lvl = botLevel(ctx.options);
    this.clockT = 0; // seconds since the match started (for PUNCH+KICK pairing)
    this.fs = ctx.players.map((p) => this.newFighter(p.id, CHAR[p.char] || CHARACTERS[0], this.teamMode ? p.team : null, false));
    // computer fighters: the chosen number (a lone player always gets one); in 2v2 they join the smaller team
    const n = Math.min(4 - this.fs.length, Math.max(Number(ctx.options.bots) || 0, this.fs.length === 1 ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const ch = CHARACTERS[(i + 1) % 3];
      let team = null;
      if (this.teamMode) { const red = this.fs.filter((q) => q.team === 0).length; team = red <= this.fs.length - red ? 0 : 1; }
      const f = this.newFighter('cpu' + i, ch, team, true);
      f.name = CPU_NAMES[i % CPU_NAMES.length];
      this.fs.push(f);
    }
    this.byId = new Map(this.fs.map((f) => [f.id, f]));
    this.round = 0;
    this.projs = [];
    this.events = [];
    this.done = false;
    this.winner = null;
    this.teamWins = this.teamMode ? [0, 0] : null;
  }

  newFighter(id, ch, team, cpu) {
    return {
      id, ch, team, cpu, name: null,
      x: 0, y: 0, vx: 0, vy: 0, f: 1,
      hp: ch.hp, meter: 0, wins: 0, dealt: 0,
      st: 'idle', t: 0, mv: null, mvT: 0, hitDone: null, hits: 0, chainOk: false,
      hs: 0, hitstop: 0, inv: 0, armor: 0, kdT: 0, combo: 0, juggles: 0,
      jx: 0, jy: 0, upWas: false, buf: null, bufT: 0, cds: {}, dodgeCd: 0, lastP: -9, lastK: -9,
      blocking: false, lastUi: '', ai: { t: 0, plan: null },
    };
  }

  start() { this.newRound(); }

  newRound() {
    this.round++;
    this.phase = 'intro';
    this.t = ts(2.2);
    this.clock = ROUND_TIME;
    this.projs = [];
    this.roundWinner = null;
    const n = this.fs.length;
    const order = this.teamMode ? this.fs.slice().sort((a, b) => a.team - b.team) : this.fs;
    order.forEach((f, i) => {
      const x = n === 2 ? (i === 0 ? -260 : 260) : -480 + (960 * i) / (n - 1);
      Object.assign(f, { x, y: 0, vx: 0, vy: 0, f: x < 0 ? 1 : -1, hp: f.ch.hp, st: 'idle', t: 0, mv: null, hs: 0, hitstop: 0, inv: 0, kdT: 0, combo: 0, buf: null, cds: {}, dodgeCd: 0, out: false });
      this.padUi(f, true);
    });
  }

  padUi(f, force) {
    if (f.cpu) return;
    const sup = f.meter >= 100;
    const hint = f.out ? '💥 K.O.! Wait for the next round' : sup ? '⚡ SUPER READY! Press PUNCH + KICK together' : '↑+P / ↑+K specials · ↓+P uppercut · ↓+JUMP dodge';
    const sig = hint;
    if (!force && sig === f.lastUi) return;
    f.lastUi = sig;
    this.ctx.ui(f.id, {
      mode: 'pad', stick: true, landscape: true,
      buttons: [{ id: 'p', label: 'PUNCH', icon: 'fist' }, { id: 'k', label: 'KICK', icon: 'kick' }, { id: 'j', label: sup ? 'JUMP ⚡' : 'JUMP', icon: 'up' }],
      hint,
    });
  }

  input(pid, d) {
    const f = this.byId.get(pid);
    if (!f || f.cpu || !d) return;
    if (Array.isArray(d.j)) {
      const x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      f.jx = clamp(x, -1, 1); f.jy = clamp(y, -1, 1);
      return;
    }
    if (d.p === 0) return;
    this.press(f, d.b === 'p' ? 'P' : d.b === 'k' ? 'K' : d.b === 'j' ? 'J' : d.b === 'd' ? 'D' : null);
  }

  /** Buffer a button press. PUNCH and KICK close together with a full meter = SUPER. */
  press(f, b) {
    if (!b) return;
    if (b === 'P') f.lastP = this.clockT;
    if (b === 'K') f.lastK = this.clockT;
    if ((b === 'P' || b === 'K') && f.meter >= 100 && Math.abs(f.lastP - f.lastK) < SUPER_PAIR) b = 'S';
    f.buf = b; f.bufT = BUFFER;
  }

  // ---------------------------------------------------------------- helpers
  opponents(f) { return this.fs.filter((o) => o !== f && !o.out && (!this.teamMode || o.team !== f.team)); }
  nearestOpp(f) {
    let best = null;
    for (const o of this.opponents(f)) if (!best || Math.abs(o.x - f.x) < Math.abs(best.x - f.x)) best = o;
    return best;
  }
  dirs(f) {
    const fwd = f.jx * f.f > 0.45, back = f.jx * f.f < -0.45;
    // up/down only count when the stick is mostly vertical, so walking diagonally doesn't crouch or fire specials
    return { fwd, back, up: f.jy < -0.5 && -f.jy > Math.abs(f.jx) * 0.6, down: f.jy > 0.55 && f.jy > Math.abs(f.jx) * 0.7 };
  }
  free(f) { return f.st === 'idle' || f.st === 'walk' || f.st === 'crouch'; }
  buzz(f, p) { if (!f.cpu) this.ctx.buzz(f.id, p); }

  startMove(f, id, def) {
    const m = def || BASE[id];
    f.st = 'attack';
    f.mv = id;
    f.mdef = m;
    f.mvT = 0;
    f.hitDone = new Set();
    f.hits = 0;
    f.chainOk = false;
    f.armor = m.armor ? 1 : 0;
    if (m.leap) { f.vx = f.f * m.leap[0]; f.vy = m.leap[1]; f.y = Math.max(f.y, 1); }
    if (m.dive && f.y > 0) { /* applied when active */ }
    if (m.teleport) {
      const o = this.nearestOpp(f);
      if (o) { f.x = clamp(o.x - o.f * 90, -HALF + BODY_W, HALF - BODY_W); f.f = o.x > f.x ? 1 : -1; this.events.push({ e: 'teleport', id: f.id }); }
    }
    this.events.push({ e: 'swing', id: f.id, mv: id });
  }

  /** Turn a buffered button press into an action. */
  act(f) {
    if (!f.buf) return;
    let b = f.buf;
    const d = this.dirs(f);
    const air = f.y > 0;
    // SUPER (PUNCH + KICK together): also cancels the start of a normal move
    if (b === 'S') {
      const early = f.st === 'attack' && f.mv !== 'super' && f.mvT < f.mdef.s + f.mdef.a;
      if (f.meter >= 100 && !air && (this.free(f) || f.st === 'blockstun' || early)) {
        f.buf = null;
        f.meter = 0;
        this.padUi(f);
        this.startMove(f, 'super', f.ch.sup);
        this.events.push({ e: 'super', id: f.id, name: f.ch.sup.name });
        this.buzz(f, [40, 30, 80]);
        return;
      }
      b = f.buf = f.lastP > f.lastK ? 'P' : 'K'; // not possible right now: treat it as the last button pressed
    }
    // chains: during a move's recovery after it connected (or whiffed late), the next button continues the chain
    if (f.st === 'attack') {
      const m = f.mdef;
      const bb = f.buf;
      if (m.chain && m.chain[bb] && f.mvT > m.s + m.a * 0.3 && f.mvT < m.s + m.a + m.r + 0.04) {
        f.buf = null;
        this.startMove(f, m.chain[bb]);
      }
      return;
    }
    // JUMP: jump; with the stick held down it is a dodge roll instead (old 'D' button = dodge too)
    if (b === 'J' || b === 'D') {
      if (air || !(this.free(f) || f.st === 'blockstun' && b === 'D')) return; // stays buffered until free
      f.buf = null;
      if (b === 'D' || d.down) {
        if (f.dodgeCd > 0) return;
        const dir = Math.abs(f.jx) > 0.3 ? Math.sign(f.jx) : -f.f;
        f.st = 'dodge'; f.t = 0.34; f.inv = 0.26; f.vx = dir * 560; f.dodgeCd = DODGE_CD;
        this.events.push({ e: 'dodge', id: f.id });
        return;
      }
      f.st = 'jump'; f.vy = f.ch.jump; f.y = 1;
      f.vx = Math.abs(f.jx) > 0.3 ? Math.sign(f.jx) * 300 * f.ch.speed : 0;
      this.events.push({ e: 'jump', id: f.id });
      return;
    }
    if (air) {
      if (f.st === 'jump') { f.buf = null; this.startMove(f, b === 'P' ? 'airP' : 'airK'); }
      return;
    }
    if (!this.free(f)) return;
    f.buf = null;
    if (d.up) {
      const sp = b === 'P' ? f.ch.sp1 : f.ch.sp2;
      const key = b === 'P' ? 'sp1' : 'sp2';
      if (sp.cd && (f.cds[key] || 0) > 0) { this.startMove(f, b === 'P' ? 'jab' : 'kick'); return; }
      if (sp.cd) f.cds[key] = sp.cd;
      this.startMove(f, key, sp);
      this.events.push({ e: 'special', id: f.id, name: sp.name });
      return;
    }
    if (d.down) { this.startMove(f, b === 'P' ? 'upper' : 'sweep'); return; }
    this.startMove(f, b === 'P' ? 'jab' : 'kick');
  }

  // ---------------------------------------------------------------- tick
  tick(dt) {
    if (this.phase === 'intro') {
      this.t -= dt;
      if (this.t <= 0) { this.phase = 'fight'; this.events.push({ e: 'fight' }); }
      for (const f of this.fs) this.physics(f, dt, true);
      return true;
    }
    this.clockT += dt;
    if (this.phase === 'fight') {
      this.clock = Math.max(0, this.clock - dt);
      for (const f of this.fs) if (f.cpu || !this.ctx.isConnected(f.id)) this.think(f, dt);
      for (const f of this.fs) this.update(f, dt);
      this.collide();
      this.projectiles(dt);
      this.checkRound();
      return true;
    }
    if (this.phase === 'ko') {
      this.t -= dt;
      const slow = this.t > ts(2.2) ? 0.3 : 1; // slow-motion right after the K.O.
      for (const f of this.fs) this.update(f, dt * slow, true);
      if (this.t <= 0) {
        if (this.matchOver()) this.done = true;
        else this.newRound();
      }
    }
    return true;
  }

  matchOver() {
    if (this.teamMode) return Math.max(...this.teamWins) >= this.target || this.round >= this.target * 3;
    return this.fs.some((f) => f.wins >= this.target) || this.round >= this.target * 3;
  }

  update(f, dt, passive) {
    if (f.hitstop > 0) { f.hitstop -= dt; return; }
    f.bufT -= dt;
    if (f.bufT <= 0) f.buf = null;
    f.dodgeCd = Math.max(0, f.dodgeCd - dt);
    if (f.buf === 'S' && f.meter < 100) f.buf = f.lastP > f.lastK ? 'P' : 'K';
    f.inv = Math.max(0, f.inv - dt);
    for (const k in f.cds) f.cds[k] = Math.max(0, f.cds[k] - dt);
    const d = this.dirs(f);
    const live = !passive && !f.out;
    const o = this.nearestOpp(f);

    // facing: turn towards the nearest opponent when not busy
    if (o && (this.free(f) || f.st === 'jump' && f.y < 5) && f.y <= 0) f.f = o.x >= f.x ? 1 : -1;

    switch (f.st) {
      case 'idle': case 'walk': case 'crouch': {
        f.blocking = false;
        if (!live) { f.vx = 0; f.st = 'idle'; break; }
        if (d.down) {
          f.st = 'crouch'; f.vx = 0;
          f.blocking = d.back || (f.jx * f.f < -0.25);
        } else if (Math.abs(f.jx) > 0.3) {
          f.st = 'walk';
          f.blocking = d.back;
          f.vx = Math.sign(f.jx) * (d.back ? 210 : 300) * f.ch.speed;
        } else { f.st = 'idle'; f.vx = 0; }
        break;
      }
      case 'jump':
        if (f.y <= 0 && f.vy <= 0) { f.st = 'idle'; f.y = 0; this.events.push({ e: 'land', id: f.id }); }
        break;
      case 'attack': {
        const m = f.mdef;
        f.mvT += dt;
        if (m.dash && f.mvT < m.s + m.a) f.vx = f.f * (f.mvT > m.s * 0.5 ? m.dash : 0);
        else if (f.y <= 0 && !m.leap) f.vx *= Math.exp(-14 * dt);
        if (m.dive && f.mvT > m.s && f.y > 0) { f.vx = f.f * m.dive[0]; f.vy = m.dive[1]; }
        if (m.proj && !f.fired && f.mvT >= m.s) { f.fired = true; this.fire(f, m.proj); }
        if (f.mvT < m.s) f.fired = false;
        if (m.air && f.y <= 0) { f.st = 'idle'; f.y = 0; f.mv = null; break; } // landed
        if (f.mvT >= m.s + m.a + m.r) {
          f.mv = null;
          f.st = f.y > 0 ? 'jump' : 'idle';
          f.armor = 0;
        }
        break;
      }
      case 'hitstun':
        f.t -= dt;
        if (f.y <= 0) f.vx *= Math.exp(-7 * dt);
        if (f.t <= 0 && f.y <= 0) { f.st = 'idle'; f.combo = 0; f.juggles = 0; }
        break;
      case 'blockstun':
        f.t -= dt;
        f.vx *= Math.exp(-8 * dt);
        if (f.t <= 0) f.st = 'idle';
        break;
      case 'knockdown':
        f.t -= dt;
        f.vx *= Math.exp(-5 * dt);
        if (f.t <= 0 && !f.out) { f.st = 'getup'; f.t = 0.32; f.inv = 0.45; }
        break;
      case 'getup':
        f.t -= dt;
        if (f.t <= 0) { f.st = 'idle'; f.combo = 0; f.juggles = 0; }
        break;
      case 'dodge':
        f.t -= dt;
        f.vx *= Math.exp(-4 * dt);
        if (f.t <= 0) { f.st = 'idle'; f.vx = 0; }
        break;
      default: break;
    }
    f.upWas = d.up;
    if (live) this.act(f);
    this.physics(f, dt);
  }

  physics(f, dt) {
    if (f.y > 0 || f.vy > 0) {
      f.vy -= GRAV * dt;
      f.y += f.vy * dt;
      if (f.y <= 0) {
        f.y = 0;
        f.vy = 0;
        if (f.st === 'hitstun' && f.launched) { f.launched = false; f.st = 'knockdown'; f.t = 0.7; f.inv = 0.7; this.events.push({ e: 'floor', id: f.id }); }
      }
    }
    f.x += f.vx * dt;
    if (f.x < -HALF + BODY_W) { f.x = -HALF + BODY_W; if (f.st === 'hitstun' || f.st === 'knockdown') f.vx = Math.abs(f.vx) * 0.3; }
    if (f.x > HALF - BODY_W) { f.x = HALF - BODY_W; if (f.st === 'hitstun' || f.st === 'knockdown') f.vx = -Math.abs(f.vx) * 0.3; }
  }

  /** Push bodies apart and resolve attack hitboxes. */
  collide() {
    const fs = this.fs.filter((f) => !f.out);
    for (let i = 0; i < fs.length; i++) {
      for (let j = i + 1; j < fs.length; j++) {
        const a = fs[i], b = fs[j];
        if (a.st === 'knockdown' || b.st === 'knockdown' || a.st === 'dodge' || b.st === 'dodge') continue;
        if (Math.abs(a.y - b.y) > 120) continue;
        const dx = b.x - a.x, overlap = BODY_W * 2 - Math.abs(dx);
        if (overlap > 0) {
          const s = dx === 0 ? (a.f > 0 ? 1 : -1) : Math.sign(dx);
          a.x -= (s * overlap) / 2; b.x += (s * overlap) / 2;
        }
      }
    }
    for (const f of fs) {
      if (f.st !== 'attack' || f.hitstop > 0) continue;
      const m = f.mdef;
      if (!m.box || f.mvT < m.s || f.mvT > m.s + m.a) continue;
      const multi = m.multi || 1;
      const x0 = f.x + f.f * m.box[0], x1 = f.x + f.f * m.box[1];
      const lo = Math.min(x0, x1), hi = Math.max(x0, x1);
      for (const o of this.opponents(f)) {
        // multi-hit moves can hit again every (active / multi) seconds
        const slot = Math.min(multi - 1, Math.floor(((f.mvT - m.s) / m.a) * multi));
        const key = o.id + ':' + slot;
        if (f.hitDone.has(key)) continue;
        if (o.inv > 0 || o.st === 'knockdown' || o.st === 'getup') continue;
        if (m.slam && o.y > 30) continue; // slams only hit people on the ground
        const h = o.st === 'crouch' || (o.st === 'attack' && o.mdef.crouch) ? 95 : 150;
        if (o.x + BODY_W < lo || o.x - BODY_W > hi) continue;
        const y0 = f.y + m.box[2], y1 = f.y + m.box[3];
        if (o.y + h < y0 || o.y > y1) continue;
        f.hitDone.add(key);
        this.hit(f, o, m);
      }
    }
  }

  canBlock(o, type, fromX) {
    if (o.y > 0 || !(o.st === 'idle' || o.st === 'walk' || o.st === 'crouch' || o.st === 'blockstun')) return false;
    const away = (fromX > o.x ? -1 : 1) * o.jx > 0.25;
    if (!away && o.st !== 'blockstun') return false;
    const crouching = o.st === 'crouch' || o.jy > 0.55;
    if (type === 'low') return crouching;
    if (type === 'high') return !crouching;
    return true;
  }

  hit(f, o, m, projX) {
    const fromX = projX === undefined ? f.x : projX;
    const dir = o.x >= fromX ? 1 : -1;
    if (!m.unblockable && this.canBlock(o, m.type || 'mid', fromX)) {
      o.st = 'blockstun'; o.t = 0.18 + (m.hs || 0.3) * 0.25;
      o.vx = dir * (m.kb ? m.kb[0] * 0.5 + 120 : 200);
      o.hp = Math.max(1, o.hp - Math.ceil((m.dmg || 5) * 0.1));
      f.hitstop = o.hitstop = 0.05;
      o.meter = Math.min(100, o.meter + 4);
      this.events.push({ e: 'block', id: o.id, by: f.id, x: r1(o.x - dir * 20), y: r1(o.y + 100) });
      this.buzz(o, 20);
      this.padUi(o);
      return;
    }
    if (o.armor > 0 && o.st === 'attack') { // armored move absorbs one hit
      o.armor--;
      o.hp -= Math.ceil(m.dmg * 0.5);
      this.events.push({ e: 'armor', id: o.id });
      if (o.hp > 0) return;
    }
    o.combo = o.st === 'hitstun' || o.y > 0 ? o.combo + 1 : 1;
    const scale = Math.max(0.4, 1 - 0.1 * (o.combo - 1));
    const dmg = Math.max(1, Math.round((m.dmg || 5) * f.ch.dmgK * scale));
    o.hp = Math.max(0, o.hp - dmg);
    f.dealt += dmg;
    f.meter = Math.min(100, f.meter + dmg * 0.9);
    o.meter = Math.min(100, o.meter + dmg * 0.5);
    this.padUi(f); this.padUi(o);
    const juggle = o.y > 0;
    if (juggle) o.juggles++;
    const kb = m.kb || [150, 0];
    const fade = juggle ? Math.max(0.3, 1 - o.juggles * 0.22) : 1;
    o.vx = dir * kb[0];
    o.vy = kb[1] * fade;
    if (o.vy > 0) { o.y = Math.max(o.y, 1); o.launched = true; }
    o.mv = null;
    o.armor = 0;
    const heavy = dmg >= 11 || m.kd;
    f.hitstop = o.hitstop = heavy ? 0.12 : 0.07;
    if (o.hp <= 0) {
      o.st = 'knockdown'; o.t = 9; o.out = true; o.vy = Math.max(o.vy, 600); o.y = Math.max(1, o.y); o.vx = dir * Math.max(400, kb[0]);
      f.hitstop = o.hitstop = 0.22;
    } else if (m.kd && !(o.vy > 0)) {
      o.st = 'knockdown'; o.t = 0.85; o.inv = 0.85;
    } else {
      o.st = 'hitstun'; o.t = m.hs || 0.35;
      if (m.kd) o.launched = true;
    }
    this.events.push({ e: 'hit', id: o.id, by: f.id, dmg, combo: o.combo, heavy, ko: o.hp <= 0, x: r1(o.x - dir * 15), y: r1(o.y + (m.box ? clamp((m.box[2] + m.box[3]) / 2, 30, 130) : 100)) });
    this.buzz(o, heavy ? [70, 30, 70] : 40);
    this.buzz(f, 15);
  }

  fire(f, p) {
    this.projs.push({ x: f.x + f.f * 60, y: f.y + p.y, vx: f.f * p.v, owner: f.id, def: p, t: 2.5, f: f.f });
    this.events.push({ e: 'fire', id: f.id, big: !!p.big });
  }

  projectiles(dt) {
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i];
      p.x += p.vx * dt;
      p.t -= dt;
      let gone = p.t <= 0 || Math.abs(p.x) > HALF + 80;
      const owner = this.byId.get(p.owner);
      // fireballs cancel each other out
      for (const q of this.projs) {
        if (q !== p && q.owner !== p.owner && Math.abs(q.x - p.x) < p.def.r + q.def.r && Math.abs(q.y - p.y) < 60) {
          if (!p.def.big || q.def.big) { gone = true; this.events.push({ e: 'clash', x: r1(p.x), y: r1(p.y) }); }
        }
      }
      if (!gone && owner) {
        for (const o of this.opponents(owner)) {
          const h = o.st === 'crouch' ? 95 : 150;
          if (o.inv > 0 || o.st === 'knockdown' || o.st === 'getup') continue;
          if (Math.abs(o.x - p.x) < BODY_W + p.def.r && p.y > o.y - p.def.r && p.y < o.y + h + p.def.r) {
            this.hit(owner, o, { dmg: p.def.dmg, kb: p.def.kb, hs: p.def.hs, kd: p.def.kd }, p.x - p.f * 50);
            owner.hitstop = 0;
            gone = true;
            break;
          }
        }
      }
      if (gone) this.projs.splice(i, 1);
    }
  }

  checkRound() {
    const alive = this.fs.filter((f) => !f.out);
    const sides = new Set(alive.map((f) => (this.teamMode ? 't' + f.team : f.id)));
    if (sides.size <= 1) return this.endRound(alive.length ? alive[0] : null);
    if (this.clock <= 0) {
      // time up: most health (as a share of max) wins
      const best = alive.reduce((a, f) => (!a || f.hp / f.ch.hp > a.hp / a.ch.hp ? f : a), null);
      const tie = alive.filter((f) => Math.abs(f.hp / f.ch.hp - best.hp / best.ch.hp) < 1e-6 && (!this.teamMode || f.team !== best.team));
      this.endRound(tie.length > 1 ? null : best, true);
    }
  }

  endRound(w, timeUp) {
    this.phase = 'ko';
    this.t = ts(3.6);
    if (w) {
      if (this.teamMode) { this.teamWins[w.team]++; for (const f of this.fs) if (f.team === w.team) f.wins++; }
      else w.wins++;
    }
    this.roundWinner = w ? (this.teamMode ? w.team : w.id) : null;
    this.events.push({ e: timeUp ? 'timeup' : 'ko', id: w ? w.id : null, team: w && this.teamMode ? w.team : null });
    for (const f of this.fs) {
      if (f.cpu) continue;
      const won = w && (this.teamMode ? f.team === w.team : f === w);
      this.buzz(f, won ? [60, 40, 60, 40, 150] : 200);
    }
  }

  // ---------------------------------------------------------------- computer fighter
  think(f, dt) {
    const ai = f.ai;
    ai.t -= dt;
    const o = this.nearestOpp(f);
    if (!o || f.out) { f.jx = 0; f.jy = 0; return; }
    const dist = Math.abs(o.x - f.x);
    const toward = Math.sign(o.x - f.x) || 1;
    const lvl = this.lvl.k;
    // block an incoming attack sometimes
    if (o.st === 'attack' && dist < 160 && Math.random() < 0.06 * lvl) {
      f.jx = -toward; f.jy = o.mdef && o.mdef.type === 'low' ? 1 : 0;
      ai.t = 0.25;
      return;
    }
    if (ai.t > 0) return;
    ai.t = (0.16 + Math.random() * 0.2) / lvl;
    f.jy = 0;
    const r = Math.random();
    if (f.meter >= 100 && dist < 400 && r < 0.5) { f.buf = 'S'; f.bufT = BUFFER; return; }
    if (dist > 520) { f.jx = toward; if (r < 0.15) { f.jx = toward; f.buf = 'K'; f.bufT = BUFFER; } return; }
    if (dist > 120) {
      f.jx = toward;
      if (r < 0.12) { f.buf = 'J'; f.bufT = BUFFER; } // jump in
      else if (r < 0.3) { f.jy = -0.9; f.buf = Math.random() < 0.5 ? 'K' : 'P'; f.bufT = BUFFER; } // up + button = special
      return;
    }
    // close range
    f.jx = r < 0.2 ? -toward : 0;
    if (r < 0.15) { f.jy = 1; f.buf = Math.random() < 0.5 ? 'K' : 'P'; f.bufT = BUFFER; }
    else if (r < 0.75) { f.buf = Math.random() < 0.6 ? 'P' : 'K'; f.bufT = BUFFER; }
    else if (r < 0.85 && f.dodgeCd <= 0) { f.buf = 'D'; f.bufT = BUFFER; }
    else if (r < 0.9) { f.buf = 'J'; f.bufT = BUFFER; }
  }

  // ---------------------------------------------------------------- output
  state() {
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      clock: r1(this.clock),
      round: this.round,
      target: this.target,
      teamWins: this.teamWins,
      roundWinner: this.roundWinner === undefined ? null : this.roundWinner,
      HALF,
      fs: this.fs.map((f) => ({
        id: f.id, cpu: f.cpu, name: f.name, ch: f.ch.id, team: f.team,
        x: r1(f.x), y: r1(f.y), vx: r1(f.vx), vy: r1(f.vy), f: f.f,
        st: f.st, mv: f.mv, mt: f.mdef && f.mv ? r1(Math.min(1, f.mvT / (f.mdef.s + f.mdef.a + f.mdef.r)) * 100) / 100 : 0,
        ph: f.mdef && f.mv ? (f.mvT < f.mdef.s ? 0 : f.mvT < f.mdef.s + f.mdef.a ? 1 : 2) : 0,
        hp: Math.round(f.hp), maxhp: f.ch.hp, meter: Math.round(f.meter), wins: f.wins,
        combo: f.combo, block: f.blocking || f.st === 'blockstun', inv: f.inv > 0, out: !!f.out, stop: f.hitstop > 0,
        crouch: f.st === 'crouch' || (f.st === 'attack' && !!f.mdef.crouch),
      })),
      projs: this.projs.map((p) => ({ x: r1(p.x), y: r1(p.y), f: p.f, r: p.def.r, big: !!p.def.big, owner: p.owner })),
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.fs
      .filter((f) => !f.cpu)
      .sort((a, b) => b.wins - a.wins || b.dealt - a.dealt)
      .map((f) => ({ id: f.id, detail: `${f.wins} round${f.wins === 1 ? '' : 's'} won · ${f.dealt} damage` }));
  }
}

module.exports = {
  id: 'fighter',
  name: 'Brawl',
  icon: '🥋',
  desc: 'Street-fighter style. Combos, specials, supers. 1v1 duel, free-for-all or 2v2.',
  controls: 'Joystick + 3 buttons',
  min: 1,
  max: 4,
  howTo: [
    'Knock out your opponent. Win rounds to win the match.',
    'Chain buttons: P,P,P · P,P,K · K,K. Down+P uppercut, down+K sweep. Stick UP + P / UP + K = specials.',
    'Hold the stick AWAY from the enemy to block (down-away blocks sweeps). JUMP jumps; down + JUMP rolls through attacks.',
    'Hitting fills your super meter. When it\'s full, press PUNCH + KICK together for your SUPER!',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Walk · down = crouch · away = block · up + button = special' },
    { k: 'PUNCH', t: 'Jab chain, down+P uppercut, up+P special' },
    { k: 'KICK', t: 'Kick chain, down+K sweep, up+K special' },
    { k: 'JUMP', t: 'Jump · down+JUMP = dodge roll' },
    { k: 'P + K', t: 'SUPER (when the meter is full)' },
  ],
  characters: CHARACTERS.map(({ id, name, icon, desc }) => ({ id, name, icon, desc })),
  teams: { count: 2, names: ['Red', 'Blue'], colors: ['#ff5d73', '#4dabf7'], when: (o) => o.mode === 'teams', balanced: true },
  options: [
    { id: 'mode', label: 'Mode', def: 'ffa', choices: [{ v: 'ffa', label: 'Everyone vs everyone' }, { v: 'teams', label: '2 vs 2 teams' }] },
    { id: 'wins', label: 'Rounds to win', def: 2, choices: [{ v: 1, label: '1' }, { v: 2, label: '2' }, { v: 3, label: '3' }] },
    { id: 'stage', label: 'Stage', def: 'mix', choices: [{ v: 'mix', label: 'Mix' }, { v: 'durbar', label: 'Durbar Square' }, { v: 'dojo', label: 'Mountain Dojo' }, { v: 'market', label: 'Night Market' }] },
    { id: 'bots', label: 'Computer fighters', def: 0, choices: [{ v: 0, label: 'Only if alone' }, { v: 1, label: 'Add 1' }, { v: 2, label: 'Add 2' }, { v: 3, label: 'Add 3' }] },
    levelOption(),
  ],
  create: (ctx) => new Fighter(ctx),
  _test: { BASE, CHARACTERS },
};
