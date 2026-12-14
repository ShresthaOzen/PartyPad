'use strict';
/**
 * Sumo Bumpers - joystick + dash. Knock everyone off the shrinking platform.
 * Free-for-all or Red vs Blue teams. Three characters with different weight/speed.
 * Built on the shared kit: pad controller, physics helpers, setup options.
 */
const { ts, r1, clamp, botLevel, levelOption, fillOption } = require('./util');
const phys = require('../kit/phys');

const R0 = 330; // starting platform radius
const RMIN = 150; // smallest platform radius
const PR = 26; // player radius
const DAMP = 2.6;
const SHRINK_START = 5;
const SHRINK_END = 40;
const ROUND_MAX = 55;

const CHARACTERS = [
  { id: 'brawler', name: 'Brawler', icon: '🥊', desc: 'All-rounder', m: 1.0, acc: 1100, maxv: 430, dash: 620, cd: 0.9 },
  { id: 'tank', name: 'Tank', icon: '🛡️', desc: 'Heavy, hard to move', m: 1.6, acc: 900, maxv: 360, dash: 540, cd: 1.1 },
  { id: 'zippy', name: 'Zippy', icon: '⚡', desc: 'Fast but light', m: 0.75, acc: 1350, maxv: 500, dash: 720, cd: 0.7 },
];
const CHAR = Object.fromEntries(CHARACTERS.map((c) => [c.id, c]));
const BOT_NAMES = ['Bot Bheem', 'Bot Maya', 'Bot Tashi', 'Bot Kiran', 'Bot Nima', 'Bot Sita'];
const BOT_COLORS = ['#adb5bd', '#ffa94d', '#a9e34b', '#e599f7', '#66d9e8', '#ffd43b'];

class Sumo {
  constructor(ctx) {
    this.ctx = ctx;
    this.target = Number(ctx.options.wins) || 3;
    this.teamMode = !!ctx.teams;
    this.maxRounds = this.target * 3;
    this.lvl = botLevel(ctx.options);
    const mk = (id, team, c, cpu) => ({
        id, team, char: c, cpu,
        x: 0, y: 0, vx: 0, vy: 0, r: PR, m: c.m,
        jx: 0, jy: 0, ax: 1, ay: 0,
        alive: true, fall: 0, cd: 0, dashT: 0,
        wins: 0, rp: 0, out: 0, ai: { t: 0 },
    });
    this.ps = ctx.players.map((p) => mk(p.id, this.teamMode ? p.team : null, CHAR[p.char] || CHARACTERS[0], false));
    // computer wrestlers: fill up to the chosen size (a lone player always gets at least one opponent)
    const fill = Math.max(Number(ctx.options.cpu) || 0, this.ps.length < 2 ? 2 : 0);
    for (let i = 0; this.ps.length < Math.min(8, fill); i++) {
      let team = null;
      if (this.teamMode) { const red = this.ps.filter((q) => q.team === 0).length; team = red <= this.ps.length - red ? 0 : 1; }
      const b = mk('cpu' + i, team, CHARACTERS[(i + 1) % 3], true);
      b.name = BOT_NAMES[i % BOT_NAMES.length];
      b.color = BOT_COLORS[i % BOT_COLORS.length];
      this.ps.push(b);
    }
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    this.teamWins = this.teamMode ? new Array(ctx.teams.count).fill(0) : null;
    this.round = 0;
    this.phase = 'countdown';
    this.t = 0;
    this.rt = 0;
    this.arenaR = R0;
    this.winner = null; // player id (ffa) or team index (teams)
    this.outCount = 0;
    this.done = false;
    this.events = [];
  }

  start() {
    this.newRound();
  }

  /** Same pad layout every time; only the hint text changes (the phone keeps held buttons). */
  padUi(pid, hint) {
    const p = this.byId && this.byId.get(pid);
    if (p && p.cpu) return;
    this.ctx.ui(pid, {
      mode: 'pad',
      stick: true,
      landscape: true,
      buttons: [{ id: 'dash', label: 'DASH' }],
      hint: hint || (this.teamMode ? 'Knock the other team off!' : 'Push everyone off the platform!'),
    });
  }

  newRound() {
    this.round++;
    this.phase = 'countdown';
    this.t = ts(3);
    this.rt = 0;
    this.arenaR = R0;
    this.winner = null;
    this.outCount = 0;
    // in team mode, teammates start next to each other
    const order = this.teamMode ? this.ps.slice().sort((a, b) => a.team - b.team) : this.ps;
    const n = order.length;
    order.forEach((p, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      p.x = Math.cos(a) * R0 * 0.55;
      p.y = Math.sin(a) * R0 * 0.55;
      p.vx = p.vy = 0;
      p.ax = -Math.cos(a);
      p.ay = -Math.sin(a);
      p.jx = p.jy = 0;
      p.alive = true;
      p.fall = 0;
      p.cd = 0;
      p.dashT = 0;
      p.out = 0;
      this.padUi(p.id);
    });
  }

  input(pid, d) {
    const p = this.byId.get(pid);
    if (!p || !d) return;
    if (Array.isArray(d.j)) {
      let x = Number(d.j[0]);
      let y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      [x, y] = phys.clampLen(x, y, 1);
      p.jx = x;
      p.jy = y;
      const m = Math.hypot(x, y);
      if (m > 0.2) { p.ax = x / m; p.ay = y / m; }
    } else if (d.b === 'dash' && d.p !== 0) this.dash(p);
  }

  dash(p) {
    if (this.phase !== 'play' || !p.alive || p.cd > 0) return;
    p.vx += p.ax * p.char.dash;
    p.vy += p.ay * p.char.dash;
    p.cd = p.char.cd;
    p.dashT = 0.22;
    if (!p.cpu) this.ctx.cooldown(p.id, 'dash', p.char.cd);
    this.events.push({ e: 'dash', id: p.id });
  }

  buzz(id, pattern) { const p = this.byId.get(id); if (p && !p.cpu) this.ctx.buzz(id, pattern); }

  /** Computer wrestler: get between a rival and the middle, then shove (and dash) them outwards. */
  think(p, dt) {
    const ai = p.ai;
    ai.t -= dt;
    const L = this.lvl;
    if (ai.t <= 0) {
      ai.t = (0.12 + Math.random() * 0.1) * L.think;
      let best = null, bd = Infinity;
      for (const o of this.ps) {
        if (o === p || !o.alive || (this.teamMode && o.team === p.team)) continue;
        const d = Math.hypot(o.x - p.x, o.y - p.y) - Math.hypot(o.x, o.y) * 0.4; // prefer rivals near the edge
        if (d < bd) { bd = d; best = o; }
      }
      ai.target = best ? best.id : null;
    }
    const o = ai.target ? this.byId.get(ai.target) : null;
    const myR = Math.hypot(p.x, p.y);
    let tx = 0, ty = 0;
    if (myR > this.arenaR - 70 - (1 - L.k) * 30) { tx = -p.x; ty = -p.y; } // too close to the edge: back to the middle
    else if (o && o.alive) {
      const oR = Math.hypot(o.x, o.y) || 1;
      const ox = o.x / oR, oy = o.y / oR; // the rival's way out
      const bx = o.x - ox * PR * 2.6, by = o.y - oy * PR * 2.6; // spot between the rival and the middle
      const behind = Math.hypot(bx - p.x, by - p.y) < PR * 1.6 || ((p.x - o.x) * ox + (p.y - o.y) * oy) < -PR;
      if (behind) { tx = o.x - p.x; ty = o.y - p.y; } else { tx = bx - p.x; ty = by - p.y; }
      const dist = Math.hypot(o.x - p.x, o.y - p.y);
      if (behind && dist < PR * 4.5 && p.cd <= 0 && Math.random() < 0.12 * L.k) {
        p.ax = (o.x - p.x) / (dist || 1); p.ay = (o.y - p.y) / (dist || 1);
        this.dash(p);
      }
    }
    const m = Math.hypot(tx, ty);
    p.jx = m > 4 ? (tx / m) * L.speed : 0;
    p.jy = m > 4 ? (ty / m) * L.speed : 0;
    if (m > 4 && p.dashT <= 0) { p.ax = tx / m; p.ay = ty / m; }
  }

  tick(dt) {
    for (const p of this.ps) if (!p.alive) p.fall += dt;

    if (this.phase === 'countdown') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.t <= 0) {
        this.phase = 'play';
        this.events.push({ e: 'go' });
      } else if (Math.ceil(this.t) !== before) {
        this.events.push({ e: 'tick' });
      }
    } else if (this.phase === 'play') {
      this.physics(dt);
    } else if (this.phase === 'roundover') {
      this.t -= dt;
      if (this.t <= 0) {
        const best = this.teamMode ? Math.max(...this.teamWins) : Math.max(...this.ps.map((p) => p.wins));
        if (best >= this.target || this.round >= this.maxRounds) this.done = true;
        else this.newRound();
      }
    }
    return true;
  }

  physics(dt) {
    const sub = 2;
    const h = dt / sub;
    let bump = 0;
    const hit = new Set();
    for (let s = 0; s < sub; s++) {
      for (const p of this.ps) {
        if (!p.alive) continue;
        if (p.cpu && s === 0) this.think(p, dt);
        const live = p.cpu || this.ctx.isConnected(p.id);
        p.vx += (live ? p.jx : 0) * p.char.acc * h;
        p.vy += (live ? p.jy : 0) * p.char.acc * h;
        phys.damp(p, DAMP, h);
        const sp = Math.hypot(p.vx, p.vy);
        if (sp > p.char.maxv && p.dashT <= 0) {
          const k = Math.max(p.char.maxv / sp, Math.exp(-7 * h));
          p.vx *= k;
          p.vy *= k;
        } else if (sp > 950) {
          p.vx *= 950 / sp;
          p.vy *= 950 / sp;
        }
        phys.integrate(p, h);
      }
      for (let i = 0; i < this.ps.length; i++) {
        const a = this.ps[i];
        if (!a.alive) continue;
        for (let j = i + 1; j < this.ps.length; j++) {
          const b = this.ps[j];
          if (!b.alive) continue;
          const e = a.dashT > 0 || b.dashT > 0 ? 1.55 : 1.15;
          const v = phys.collideCircles(a, b, e);
          if (v > 0) {
            bump = Math.max(bump, v);
            if (v > 200) { hit.add(a.id); hit.add(b.id); }
          }
        }
      }
    }
    if (bump > 60) this.events.push({ e: 'bump', s: r1(Math.min(bump, 900)) });
    for (const id of hit) this.buzz(id, 35);

    for (const p of this.ps) {
      p.cd = Math.max(0, p.cd - dt);
      p.dashT = Math.max(0, p.dashT - dt);
    }
    this.rt += dt;
    const k = clamp((this.rt - SHRINK_START) / (SHRINK_END - SHRINK_START), 0, 1);
    this.arenaR = R0 - (R0 - RMIN) * k;

    for (const p of this.ps) {
      if (p.alive && Math.hypot(p.x, p.y) > this.arenaR + PR * 0.35) {
        p.alive = false;
        p.out = ++this.outCount;
        this.buzz(p.id, [120, 60, 200]);
        this.padUi(p.id, '💥 You fell off! Next round soon…');
        this.events.push({ e: 'out', id: p.id });
      }
    }
    this.checkRoundEnd();
  }

  checkRoundEnd() {
    const alive = this.ps.filter((p) => p.alive);
    const lastOut = () => this.ps.reduce((best, p) => (!best || p.out > best.out ? p : best), null);
    const nearest = () => alive.reduce((best, p) => (Math.hypot(p.x, p.y) < Math.hypot(best.x, best.y) ? p : best));

    if (this.teamMode) {
      const teams = new Set(alive.map((p) => p.team));
      if (teams.size <= 1) {
        const t = teams.size === 1 ? [...teams][0] : lastOut().team;
        this.endRound(t);
      } else if (this.rt >= ROUND_MAX) {
        this.endRound(nearest().team);
      }
      return;
    }
    if (alive.length <= 1) this.endRound(alive[0] || lastOut());
    else if (this.rt >= ROUND_MAX) this.endRound(nearest());
  }

  endRound(w) {
    this.phase = 'roundover';
    this.t = ts(3);
    const n = this.ps.length;
    if (this.teamMode) {
      this.teamWins[w]++;
      this.winner = w;
      for (const p of this.ps) {
        if (p.team === w) { p.wins++; this.buzz(p.id, [40, 40, 40]); }
        p.rp += p.alive ? n : p.out;
      }
    } else {
      if (w) {
        w.wins++;
        this.winner = w.id;
        this.buzz(w.id, [40, 40, 40]);
      }
      for (const p of this.ps) p.rp += p === w ? n : p.alive ? n - 1 : p.out;
    }
    this.events.push({ e: 'win' });
  }

  state() {
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      round: this.round,
      target: this.target,
      arenaR: r1(this.arenaR),
      R0, PR, RMIN,
      winner: this.winner,
      teamWins: this.teamWins,
      players: this.ps.map((p) => ({
        id: p.id, cpu: p.cpu, name: p.name, color: p.color,
        x: r1(p.x), y: r1(p.y),
        alive: p.alive,
        fall: r1(p.fall),
        cd: r1(p.cd / p.char.cd),
        dash: p.dashT > 0,
        wins: p.wins,
        team: p.team,
        ch: p.char.icon,
        heavy: p.char.m > 1.2,
      })),
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.ps
      .filter((p) => !p.cpu)
      .sort((a, b) => b.wins - a.wins || b.rp - a.rp)
      .map((p) => ({
        id: p.id,
        detail: this.teamMode
          ? `${this.ctx.teams.names[p.team]} team · ${p.wins} round${p.wins === 1 ? '' : 's'}`
          : `${p.wins} round win${p.wins === 1 ? '' : 's'}`,
      }));
  }
}

module.exports = {
  id: 'sumo',
  name: 'Sumo Bumpers',
  icon: '🥊',
  desc: 'Bump your friends off the shrinking platform. Free-for-all or teams.',
  controls: 'Joystick + dash',
  min: 1,
  max: 8,
  howTo: [
    'Push other players off the platform.',
    'The platform shrinks, so stay near the middle.',
    'Last one standing wins the round.',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Move' },
    { k: 'DASH', t: 'Burst forward and smash into people' },
  ],
  characters: CHARACTERS.map(({ id, name, icon, desc }) => ({ id, name, icon, desc })),
  teams: {
    count: 2,
    names: ['Red', 'Blue'],
    colors: ['#ff5d73', '#4dabf7'],
    when: (o) => o.mode === 'teams',
  },
  options: [
    { id: 'mode', label: 'Mode', def: 'ffa', choices: [{ v: 'ffa', label: 'Free-for-all' }, { v: 'teams', label: 'Red vs Blue' }] },
    { id: 'wins', label: 'Rounds to win', def: 3, choices: [{ v: 2, label: '2' }, { v: 3, label: '3' }, { v: 5, label: '5' }] },
    // purely visual, read by the big-screen renderer
    { id: 'arena', label: 'Arena', def: 'mix', choices: [
      { v: 'mix', label: 'Mix (new each round)' },
      { v: 'stadium', label: 'Grand Stadium' },
      { v: 'rooftop', label: 'Kathmandu Rooftop' },
      { v: 'volcano', label: 'Volcano Island' },
    ] },
    fillOption('cpu', 'Computer wrestlers', [2, 4, 6], 0),
    levelOption(),
  ],
  create: (ctx) => new Sumo(ctx),
};
