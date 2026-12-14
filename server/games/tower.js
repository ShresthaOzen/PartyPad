'use strict';
/**
 * Tower Up - everyone builds their own tower, side by side on the big screen.
 *
 * A floor slides back and forth above your tower: tap DROP to let it fall. The part that lands on the
 * floor below stays, the overhang is sliced off and tumbles away, so sloppy drops make the tower thinner.
 * While a floor falls, the stick nudges it left/right (to fight the wind).
 *   PERFECT drop (almost exactly on top): snaps into place, grows the floor back a little and charges POWER.
 *   A complete miss costs a heart; out of hearts = your tower is finished where it is.
 * WIND: every few seconds a gust (warned in advance) blows every falling floor sideways; stronger up high.
 * POWER (3 charges): a debuff thrown at the tallest rival: WIND (their own gust), SPEED (their floor slides
 * faster) or SHRINK (their next floors are narrower).
 * First to the goal height wins; when the time runs out the tallest tower wins.
 *
 * World (per tower): x = 0 is the tower's centre, y = height above the ground (up is +). Floors are FH tall.
 */
const { ts, r1, clamp, botLevel, levelOption, fillOption } = require('./util');

const FH = 34; // floor height
const W0 = 190; // starting floor width
const WMIN = 10; // overlap below this = a miss
const RANGE = 165; // the sliding floor swings between -RANGE and +RANGE
const DROP_H = 150; // the sliding floor hangs this high above the top
const GRAV = 1500;
const NUDGE = 520; // stick acceleration on a falling floor
const PERFECT = 7; // max offset for a perfect drop
const POWER_MAX = 3;
const POWERS = ['wind', 'speed', 'shrink'];
const SEND = 16; // floors sent to the big screen every tick (older ones it already has)
const BOT_NAMES = ['Bot Tenzing', 'Bot Asha', 'Bot Pemba', 'Bot Mina', 'Bot Dawa'];
const BOT_COLORS = ['#adb5bd', '#ffa94d', '#a9e34b', '#e599f7', '#66d9e8'];
const BOT_ERR = { easy: 30, normal: 13, hard: 5 }; // aiming error per drop (world units)

class Tower {
  constructor(ctx) {
    this.ctx = ctx;
    const o = ctx.options;
    this.goal = Number(o.goal) || 25;
    this.maxHearts = Number(o.hearts) || 3;
    this.timeLeft = Number(o.time) || 180;
    this.windOn = o.wind !== 'off';
    this.powersOn = o.powers !== 'off';
    this.lvl = botLevel(o);
    this.botErr = BOT_ERR[this.lvl.id] || BOT_ERR.normal;
    this.ts = ctx.players.map((p) => this.newTower(p.id, false));
    const fill = Math.max(Number(o.cpu) || 0, this.ts.length < 2 ? 2 : 0);
    for (let i = 0; this.ts.length < Math.min(6, fill); i++) {
      const t = this.newTower('cpu' + i, true);
      t.name = BOT_NAMES[i % BOT_NAMES.length];
      t.color = BOT_COLORS[i % BOT_COLORS.length];
      this.ts.push(t);
    }
    this.byId = new Map(this.ts.map((t) => [t.id, t]));
    this.phase = 'intro';
    this.t = ts(3.2);
    this.clock = 0;
    this.finishers = 0;
    this.wind = { dir: 1, s: 0, t: 0, warn: 0, next: 9 + Math.random() * 4 };
    this.events = [];
    this.done = false;
  }

  newTower(id, cpu) {
    return {
      id, cpu, name: null, color: null,
      floors: [], // [{ x, w }] from the bottom up
      cur: null, // the floor in play: { x, y, w, vx, vy, st: 'slide' | 'fall', dir }
      wait: 0, // pause before the next floor appears
      w: W0, // width of the next floor
      hearts: this.maxHearts, power: 0, pw: null, streak: 0, perfects: 0,
      jx: 0, fin: 0, finT: 0, out: false,
      deb: { windT: 0, windDir: 1, speedT: 0, shrink: 0 },
      ai: { off: 0, t: 0 }, lastUi: '',
    };
  }

  start() {
    for (const t of this.ts) { this.spawn(t); this.padUi(t, true); }
  }

  topY(t) { return t.floors.length * FH; }
  top(t) { return t.floors.length ? t.floors[t.floors.length - 1] : { x: 0, w: W0 + 30 }; } // the ground plinth
  buzz(t, p) { if (!t.cpu) this.ctx.buzz(t.id, p); }
  /** Swing speed of the sliding floor: faster as the tower grows, much faster with the SPEED debuff. */
  slideSpeed(t) { return Math.min(390, 150 + t.floors.length * 7) * (t.deb.speedT > 0 ? 1.7 : 1); }

  spawn(t) {
    let w = t.w;
    if (t.deb.shrink > 0) { w = Math.max(40, w * 0.7); t.deb.shrink--; }
    const dir = Math.random() < 0.5 ? 1 : -1;
    t.cur = { x: -dir * RANGE, y: this.topY(t) + DROP_H, w, vx: 0, vy: 0, st: 'slide', dir };
  }

  padUi(t, force) {
    if (t.cpu) return;
    const label = t.pw ? `${t.pw.toUpperCase()} ⚡` : `POWER ${Math.floor(t.power)}/${POWER_MAX}`;
    const hint = t.fin ? `🏁 Finished ${ordinal(t.fin)}!` : t.out ? '💔 Out of hearts! Your tower stands at ' + t.floors.length
      : t.pw ? `POWER ready: ${t.pw.toUpperCase()} hits the tallest rival!` : 'Tap DROP · steer the falling floor with the stick';
    const sig = label + hint;
    if (!force && sig === t.lastUi) return;
    t.lastUi = sig;
    const buttons = [{ id: 'drop', label: 'DROP', icon: 'drop' }];
    if (this.powersOn) buttons.push({ id: 'power', label, icon: 'bolt' });
    this.ctx.ui(t.id, { mode: 'pad', stick: true, landscape: true, buttons, hint });
  }

  input(pid, d) {
    const t = this.byId.get(pid);
    if (!t || t.cpu || !d) return;
    if (Array.isArray(d.j)) {
      const x = Number(d.j[0]);
      if (Number.isFinite(x)) t.jx = clamp(x, -1, 1);
      return;
    }
    if (d.p === 0) return;
    if (d.b === 'drop') this.drop(t);
    else if (d.b === 'power') this.usePower(t);
  }

  drop(t) {
    if (this.phase !== 'play' || !t.cur || t.cur.st !== 'slide' || t.fin || t.out) return;
    t.cur.st = 'fall';
    t.cur.vx = 0;
    t.cur.vy = 0;
    this.events.push({ e: 'drop', id: t.id });
  }

  usePower(t) {
    if (!this.powersOn || !t.pw || this.phase !== 'play' || t.fin || t.out) return;
    // the tallest rival still building
    let target = null;
    for (const o of this.ts) {
      if (o === t || o.fin || o.out) continue;
      if (!target || o.floors.length > target.floors.length) target = o;
    }
    if (!target) return;
    const kind = t.pw;
    t.pw = null;
    t.power = 0;
    if (kind === 'wind') { target.deb.windT = 5; target.deb.windDir = Math.random() < 0.5 ? 1 : -1; }
    else if (kind === 'speed') target.deb.speedT = 6;
    else if (kind === 'shrink') target.deb.shrink = 2;
    this.events.push({ e: 'power', id: t.id, to: target.id, kind });
    this.buzz(t, 30);
    this.buzz(target, [80, 40, 80]);
    this.padUi(t);
  }

  // ---------------------------------------------------------------- tick
  tick(dt) {
    if (this.phase === 'intro') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.t <= 0) { this.phase = 'play'; this.events.push({ e: 'go' }); }
      else if (Math.ceil(this.t) !== before) this.events.push({ e: 'tick' });
      for (const t of this.ts) this.slide(t, dt);
      return true;
    }
    if (this.phase === 'over') {
      this.t -= dt;
      if (this.t <= 0) this.done = true;
      return true;
    }
    this.clock += dt;
    this.timeLeft -= dt;
    if (this.windOn) this.weather(dt);
    for (const t of this.ts) {
      for (const k of ['windT', 'speedT']) t.deb[k] = Math.max(0, t.deb[k] - dt);
      if (t.fin || t.out) continue;
      if (t.cpu || !this.ctx.isConnected(t.id)) this.think(t, dt);
      if (!t.cur) {
        t.wait -= dt;
        if (t.wait <= 0) this.spawn(t);
        continue;
      }
      if (t.cur.st === 'slide') this.slide(t, dt);
      else this.fall(t, dt);
    }
    const building = this.ts.filter((t) => !t.fin && !t.out);
    const humansLeft = building.some((t) => !t.cpu && this.ctx.isConnected(t.id));
    if (this.timeLeft <= 0 || !building.length || (!humansLeft && this.ts.some((t) => !t.cpu))) {
      this.phase = 'over';
      this.t = ts(4);
      this.events.push({ e: 'over', win: this.ranking()[0].id });
    }
    return true;
  }

  /** Global gusts: warned 1.5 s ahead, blow for ~3.5 s, stronger the higher the towers are. */
  weather(dt) {
    const w = this.wind;
    if (w.t > 0) { w.t -= dt; if (w.t <= 0) w.s = 0; return; }
    if (w.warn > 0) {
      w.warn -= dt;
      if (w.warn <= 0) {
        const avg = this.ts.reduce((a, t) => a + t.floors.length, 0) / this.ts.length;
        w.s = Math.min(420, 150 + avg * 9);
        w.t = 3.5;
        this.events.push({ e: 'wind', dir: w.dir });
      }
      return;
    }
    w.next -= dt;
    if (w.next <= 0) {
      w.dir = Math.random() < 0.5 ? 1 : -1;
      w.warn = 1.5;
      w.next = 9 + Math.random() * 6;
      this.events.push({ e: 'windwarn', dir: w.dir });
    }
  }

  /** Sideways push on a falling floor of tower t (global gust + personal WIND debuff). */
  push(t) {
    let a = this.wind.t > 0 ? this.wind.dir * this.wind.s : 0;
    if (t.deb.windT > 0) a += t.deb.windDir * 300;
    return a;
  }

  slide(t, dt) {
    const c = t.cur;
    if (!c || c.st !== 'slide') return;
    c.x += c.dir * this.slideSpeed(t) * dt;
    if (c.x > RANGE) { c.x = RANGE; c.dir = -1; }
    if (c.x < -RANGE) { c.x = -RANGE; c.dir = 1; }
    c.y = this.topY(t) + DROP_H;
  }

  fall(t, dt) {
    const c = t.cur;
    c.vy -= GRAV * dt;
    c.vx += (this.push(t) + t.jx * NUDGE * (t.cpu ? 0.6 : 1)) * dt;
    c.vx *= Math.exp(-1.5 * dt);
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    const top = this.topY(t);
    if (c.y > top) return;
    // landed: keep the overlap, slice the rest off
    const b = this.top(t);
    let l = Math.max(c.x - c.w / 2, b.x - b.w / 2), r = Math.min(c.x + c.w / 2, b.x + b.w / 2);
    const off = c.x - b.x;
    t.cur = null;
    t.wait = 0.3;
    if (r - l < WMIN) {
      t.hearts--;
      t.streak = 0;
      this.events.push({ e: 'miss', id: t.id, x: r1(c.x), w: r1(c.w), y: top });
      this.buzz(t, [120, 60, 160]);
      if (t.hearts <= 0) { t.out = true; this.events.push({ e: 'out', id: t.id }); }
      this.padUi(t);
      return;
    }
    let perfect = false;
    if (Math.abs(off) <= PERFECT && c.w <= b.w + 0.5) {
      perfect = true;
      l = b.x - c.w / 2; r = b.x + c.w / 2;
      t.streak++;
      t.perfects++;
      t.power = Math.min(POWER_MAX, t.power + 1);
    } else {
      t.streak = 0;
      if (r - l > c.w * 0.85) t.power = Math.min(POWER_MAX, t.power + 0.5);
    }
    const nx = (l + r) / 2;
    let nw = r - l;
    // the sliced-off overhang tumbles down
    if (!perfect) {
      const cutL = c.x - c.w / 2, cutR = c.x + c.w / 2;
      if (cutL < l - 0.5) this.events.push({ e: 'cut', id: t.id, x: r1((cutL + l) / 2), w: r1(l - cutL), y: top, side: -1 });
      if (cutR > r + 0.5) this.events.push({ e: 'cut', id: t.id, x: r1((r + cutR) / 2), w: r1(cutR - r), y: top, side: 1 });
    } else if (t.streak >= 2) nw = Math.min(W0, nw + 8 + t.streak * 2); // perfect streaks grow the tower back
    t.floors.push({ x: nx, w: nw });
    t.w = nw;
    if (this.powersOn && !t.pw && t.power >= POWER_MAX) { t.pw = POWERS[Math.floor(Math.random() * POWERS.length)]; this.events.push({ e: 'charged', id: t.id }); }
    this.events.push({ e: 'land', id: t.id, perfect, streak: t.streak, n: t.floors.length });
    this.buzz(t, perfect ? [30, 30, 30] : 25);
    if (t.floors.length >= this.goal) {
      t.fin = ++this.finishers;
      t.finT = this.clock;
      t.cur = null;
      this.events.push({ e: 'finish', id: t.id, place: t.fin });
      this.buzz(t, [60, 40, 60, 40, 200]);
      if (t.fin === 1) { this.timeLeft = Math.min(this.timeLeft, ts(15)); } // a winner: 15 s left for the podium
    }
    this.padUi(t);
  }

  /** Computer builder: drop when the sliding floor is over the top (+ an aiming error), allowing for wind. */
  think(t, dt) {
    const ai = t.ai;
    const c = t.cur;
    if (this.powersOn && t.pw && Math.random() < 0.02 * this.lvl.k) this.usePower(t);
    if (!c) { ai.off = (Math.random() * 2 - 1) * this.botErr; ai.t = 0.25 * this.lvl.think; t.jx = 0; return; }
    if (c.st === 'fall') {
      // steer a bit against the wind (better bots more)
      const b = this.top(t);
      t.jx = clamp(((b.x - c.x) / 40) * this.lvl.k, -1, 1);
      return;
    }
    ai.t -= dt;
    if (ai.t > 0) return;
    const b = this.top(t);
    // where it would land if dropped now: fall time ~ sqrt(2h/g), drift from the wind (only good bots plan for it)
    const tf = Math.sqrt((2 * DROP_H) / GRAV);
    const drift = 0.5 * this.push(t) * tf * tf * Math.min(1, this.lvl.k);
    const aim = b.x + ai.off - drift;
    if (Math.abs(c.x - aim) < this.slideSpeed(t) * dt * 0.75 + 1) this.drop(t);
  }

  ranking() {
    return this.ts.slice().sort((a, b) => (a.fin || 99) - (b.fin || 99) || b.floors.length - a.floors.length || b.perfects - a.perfects);
  }

  // ---------------------------------------------------------------- output
  state() {
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      time: r1(Math.max(0, this.timeLeft)),
      goal: this.goal,
      FH, W0, RANGE, DROP_H,
      maxHearts: this.maxHearts,
      wind: { dir: this.wind.dir, on: this.wind.t > 0, warn: this.wind.warn > 0, s: r1(this.wind.s) },
      towers: this.ts.map((t) => {
        const base = Math.max(0, t.floors.length - SEND);
        return {
          id: t.id, cpu: t.cpu, name: t.name, color: t.color,
          n: t.floors.length, base,
          top: t.floors.slice(base).map((f) => [r1(f.x), r1(f.w)]),
          cur: t.cur ? { x: r1(t.cur.x), y: r1(t.cur.y), w: r1(t.cur.w), fall: t.cur.st === 'fall' } : null,
          hearts: t.hearts, power: t.power, pw: t.pw, streak: t.streak,
          fin: t.fin, out: t.out,
          wind: t.deb.windT > 0 ? t.deb.windDir : 0, speed: t.deb.speedT > 0, shrink: t.deb.shrink,
        };
      }),
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.ranking()
      .filter((t) => !t.cpu)
      .map((t) => ({
        id: t.id,
        detail: t.fin ? `Reached ${this.goal} floors · ${fmtTime(t.finT)}` : `${t.floors.length} floor${t.floors.length === 1 ? '' : 's'}${t.out ? ' · out of hearts' : ''}`,
      }));
  }
}

function ordinal(n) { return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'); }
function fmtTime(t) { const m = Math.floor(t / 60); return `${m}:${String(Math.floor(t - m * 60)).padStart(2, '0')}`; }

module.exports = {
  id: 'tower',
  name: 'Tower Up',
  icon: '🏗️',
  desc: 'Stack floors as high as you can. Perfect drops charge powers, wind blows you off course.',
  controls: 'DROP button + stick',
  min: 1,
  max: 6,
  howTo: [
    'A floor slides above your tower: tap DROP to let it fall.',
    'Whatever hangs over the edge is sliced off, so your tower gets thinner. A full miss costs a heart.',
    'PERFECT drops snap into place, grow the tower back and charge POWER.',
    'WIND gusts blow falling floors sideways: steer them back with the stick.',
    'POWER hits the tallest rival with WIND, SPEED or SHRINK. First to the goal height wins!',
  ],
  controlsHelp: [
    { k: 'DROP', t: 'Drop the sliding floor' },
    { k: '🕹️', t: 'Steer the falling floor (fight the wind)' },
    { k: 'POWER', t: 'Debuff the tallest rival (3 charges)' },
  ],
  characters: null,
  teams: null,
  options: [
    { id: 'goal', label: 'Goal height', def: 25, choices: [{ v: 15, label: '15 floors' }, { v: 25, label: '25 floors' }, { v: 40, label: '40 floors' }] },
    { id: 'hearts', label: 'Hearts', def: 3, choices: [{ v: 1, label: '1' }, { v: 3, label: '3' }, { v: 5, label: '5' }] },
    { id: 'time', label: 'Time limit', def: 180, choices: [{ v: 120, label: '2 min' }, { v: 180, label: '3 min' }, { v: 300, label: '5 min' }] },
    { id: 'wind', label: 'Wind', def: 'on', choices: [{ v: 'on', label: 'On' }, { v: 'off', label: 'Off' }] },
    { id: 'powers', label: 'Powers', def: 'on', choices: [{ v: 'on', label: 'On' }, { v: 'off', label: 'Off' }] },
    fillOption('cpu', 'Computer builders', [2, 3, 4], 2),
    levelOption(),
  ],
  create: (ctx) => new Tower(ctx),
  _test: { FH, W0, RANGE, DROP_H, GRAV },
};
