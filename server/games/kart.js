'use strict';
/**
 * Kart Rush - kart racing. Two views (option 'view'):
 *  - 'chase' (default): split screen, a fake-3D camera behind every player's kart. Stick LEFT/RIGHT steers
 *    (like a steering wheel), stick DOWN brakes.
 *  - 'top': the whole track on one screen, the joystick points where you want to drive.
 * By default the kart drives itself
 * (option 'Gas: Automatic'): BRAKE slows down / reverses. With 'Gas: Hold button' you hold GAS as before.
 * Soft barriers keep karts from wandering far onto the grass.
 * DRIFT: hold through a corner to turn tighter and slide; let go for a mini-turbo if you drifted long enough.
 * ITEM: use the item from a ? box (NITRO, OIL slick, ROCKET, SHIELD). Items can be switched off.
 * Computer karts can fill the grid. 2/3/5 laps on three tracks.
 *
 * World: 1600 x 900. A track is a closed centreline (Catmull-Rom through control points) with a width.
 * Progress = distance travelled along the centreline (cutting across grass earns nothing).
 */
const { ts, r1, clamp, botLevel, levelOption, fillOption } = require('./util');
const phys = require('../kit/phys');

const W = 1600, H = 900;
const CAR_R = 15;
const STEP = 8; // centreline sample spacing
// chase-view steering: dead zone, overall turn rate (x the kart's own turn), assist strength (rad/s)
const STEER_DZ = 0.16, CHASE_TURN = 0.92, ASSIST = 0.9;

const TRACKS = {
  ring: {
    name: 'Ring Road', width: 118,
    pts: [[250, 470], [290, 230], [520, 140], [900, 160], [1250, 150], [1420, 300], [1400, 560], [1260, 740], [1000, 760], [840, 600], [650, 610], [480, 760], [300, 720]],
  },
  pass: {
    name: 'Himalaya Pass', width: 104,
    pts: [[160, 640], [160, 260], [290, 130], [430, 240], [450, 520], [580, 640], [720, 520], [735, 260], [865, 140], [1005, 250], [1020, 520], [1150, 640], [1290, 560], [1320, 260], [1430, 140], [1530, 260], [1530, 700], [1380, 830], [800, 830], [300, 830]],
  },
  eight: {
    name: 'Figure Eight', width: 112, crossing: true,
    pts: (() => {
      const p = [];
      for (let i = 0; i < 16; i++) {
        const t = (i / 16) * Math.PI * 2;
        const d = 1 + Math.sin(t) ** 2;
        p.push([800 + (640 * Math.cos(t)) / d, 450 + (760 * Math.sin(t) * Math.cos(t)) / d]);
      }
      return p;
    })(),
  },
};

/** Sample a closed Catmull-Rom spline every ~STEP units. Returns [{x, y, tx, ty, s}] and total length. */
function buildTrack(def) {
  const P = def.pts;
  const n = P.length;
  const dense = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    for (let k = 0; k < 40; k++) {
      const t = k / 40, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  // resample evenly
  const S = [];
  let acc = 0, s = 0;
  S.push({ x: dense[0][0], y: dense[0][1], s: 0 });
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    acc += d; s += d;
    if (acc >= STEP && i < dense.length) { S.push({ x: b[0], y: b[1], s }); acc = 0; }
  }
  const len = s;
  for (let i = 0; i < S.length; i++) {
    const a = S[(i - 1 + S.length) % S.length], b = S[(i + 1) % S.length];
    const m = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    S[i].tx = (b.x - a.x) / m;
    S[i].ty = (b.y - a.y) / m;
  }
  return { S, len, width: def.width, name: def.name };
}
const BUILT = Object.fromEntries(Object.keys(TRACKS).map((k) => [k, buildTrack(TRACKS[k])]));

const CHARACTERS = [
  { id: 'rocket', name: 'Rocket', icon: '🚀', desc: 'Top speed', maxv: 315, acc: 300, turn: 3.5, grip: 9, m: 1 },
  { id: 'drifter', name: 'Drifter', icon: '🌀', desc: 'Best handling', maxv: 295, acc: 340, turn: 4.1, grip: 12, m: 1 },
  { id: 'bruiser', name: 'Bruiser', icon: '🦏', desc: 'Heavy, shoves others', maxv: 305, acc: 285, turn: 3.6, grip: 10, m: 1.7 },
];
const CHAR = Object.fromEntries(CHARACTERS.map((c) => [c.id, c]));
const CPU_NAMES = ['Yeti', 'Momo', 'Tiger', 'Sherpa', 'Garuda', 'Panda'];
const CPU_COLORS = ['#adb5bd', '#ffa94d', '#a9e34b', '#e599f7', '#66d9e8', '#ffd43b'];
const ITEMS = ['nitro', 'oil', 'rocket', 'shield'];
const ITEM_LABEL = { nitro: 'NITRO', oil: 'OIL', rocket: 'ROCKET', shield: 'SHIELD' };
const ITEM_ICON = { nitro: 'bolt', oil: 'drop', rocket: 'target', shield: 'shield' };

const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

class Kart {
  constructor(ctx) {
    this.ctx = ctx;
    const o = ctx.options;
    this.trackIds = Object.keys(TRACKS);
    this.trackId = TRACKS[o.track] ? o.track : this.trackIds[Math.floor(Math.random() * this.trackIds.length)];
    this.T = BUILT[this.trackId];
    this.laps = Number(o.laps) || 5;
    this.itemsOn = o.items !== 'off';
    this.autoGas = o.gas !== 'hold';
    this.chase = o.view !== 'top'; // chase camera: steer left/right relative to the kart
    this.assist = o.assist !== 'off'; // hands-off = the kart lines up with the road
    this.lvl = botLevel(o);
    const fill = Number(o.cpu) || 0;
    this.cars = ctx.players.map((p) => this.newCar(p.id, false, CHAR[p.char] || CHARACTERS[0]));
    for (let i = 0; this.cars.length < fill; i++) {
      const c = this.newCar('cpu' + i, true, CHARACTERS[i % 3]);
      c.name = CPU_NAMES[i % CPU_NAMES.length];
      c.color = CPU_COLORS[i % CPU_COLORS.length];
      this.cars.push(c);
    }
    this.byId = new Map(this.cars.map((c) => [c.id, c]));
    this.phase = 'countdown';
    this.t = ts(3.5);
    this.clock = 0;
    this.finishers = 0;
    this.endT = null;
    this.boxes = [];
    this.oils = [];
    this.rockets = [];
    this.events = [];
    this.trackSend = 0;
    this.done = false;
    this.placeGrid();
    if (this.itemsOn) this.placeBoxes();
  }

  newCar(id, cpu, ch) {
    return {
      id, cpu, ch, x: 0, y: 0, vx: 0, vy: 0, a: 0, r: CAR_R, m: ch.m,
      jx: 0, jy: 0, gas: false, brake: false, driftHeld: false, drifting: false, driftT: 0, driftDir: 0,
      boostT: 0, spinT: 0, shieldT: 0, item: null, itemCd: 0, grace: 0,
      idx: 0, dist: 0, lap: 0, fin: 0, finT: 0, place: 1, off: false, lastUi: '',
      aiT: 0, autoSteer: cpu, steer: 0, wrongT: 0,
    };
  }

  placeGrid() {
    const S = this.T.S, N = S.length;
    this.cars.forEach((c, i) => {
      const row = Math.floor(i / 2), side = i % 2 ? 1 : -1;
      const k = (N - 3 - row * 6) % N;
      const p = S[k];
      c.x = p.x - p.ty * side * this.T.width * 0.22;
      c.y = p.y + p.tx * side * this.T.width * 0.22;
      c.a = Math.atan2(p.ty, p.tx);
      c.idx = k;
      c.dist = -(this.T.len - p.s);
    });
  }

  placeBoxes() {
    const S = this.T.S, N = S.length;
    for (const f of [0.3, 0.72]) {
      const p = S[Math.floor(N * f)];
      for (const off of [-0.28, 0, 0.28]) {
        this.boxes.push({ x: p.x - p.ty * off * this.T.width, y: p.y + p.tx * off * this.T.width, t: 0 });
      }
    }
  }

  start() {
    for (const c of this.cars) if (!c.cpu) this.padUi(c, true);
  }

  padUi(c, force) {
    const label = c.item ? ITEM_LABEL[c.item] : 'ITEM';
    const hint = c.fin ? `🏁 Finished ${ordinal(c.fin)}!` : c.wrongT >= 1 ? '↺ WRONG WAY! Turn around' : c.item ? `Got ${ITEM_LABEL[c.item]}! Press it` : this.chase ? (this.autoGas ? 'Stick ◀ ▶ steers · ▼ or BRAKE slows · it drives itself' : 'Stick ◀ ▶ steers · hold GAS')
      : this.autoGas ? 'Point the stick where to drive · it drives itself' : 'Point where to drive · hold GAS';
    const sig = label + hint;
    if (!force && sig === c.lastUi) return;
    c.lastUi = sig;
    const item = { id: 'item', label, icon: c.item ? ITEM_ICON[c.item] : 'box' };
    const buttons = this.autoGas
      ? [{ id: 'drift', label: 'DRIFT', icon: 'swap' }, ...(this.itemsOn ? [item] : []), { id: 'brake', label: 'BRAKE', icon: 'shield' }]
      : [{ id: 'gas', label: 'GAS', icon: 'up' }, { id: 'drift', label: 'DRIFT', icon: 'swap' }, ...(this.itemsOn ? [item] : [])];
    this.ctx.ui(c.id, { mode: 'pad', stick: true, landscape: true, buttons, hint });
  }

  input(pid, d) {
    const c = this.byId.get(pid);
    if (!c || c.cpu || !d) return;
    if (Array.isArray(d.j)) {
      let x = Number(d.j[0]), y = Number(d.j[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      [x, y] = phys.clampLen(x, y, 1);
      c.jx = x; c.jy = y;
      c.autoSteer = false;
      return;
    }
    const down = d.p !== 0;
    if (d.b === 'gas') c.gas = down;
    else if (d.b === 'brake') c.brake = down;
    else if (d.b === 'drift') { c.driftHeld = down; if (down && this.phase === 'countdown') c.startTap = this.t; }
    else if (d.b === 'item' && down) this.useItem(c);
  }

  // ---------------------------------------------------------------- items
  useItem(c) {
    if (!c.item || this.phase !== 'race' || c.spinT > 0 || c.fin) return;
    const it = c.item;
    c.item = null;
    const fx = Math.cos(c.a), fy = Math.sin(c.a);
    if (it === 'nitro') { c.boostT = 1.6; this.events.push({ e: 'nitro', id: c.id }); }
    else if (it === 'shield') { c.shieldT = 7; this.events.push({ e: 'shield', id: c.id }); }
    else if (it === 'oil') {
      this.oils.push({ x: c.x - fx * 30, y: c.y - fy * 30, t: 25, owner: c.id, grace: 0.6 });
      this.events.push({ e: 'oil', id: c.id });
    } else if (it === 'rocket') {
      this.rockets.push({ x: c.x + fx * 24, y: c.y + fy * 24, a: c.a, t: 2.2, owner: c.id });
      this.events.push({ e: 'rocket', id: c.id });
    }
    this.buzz(c, 25);
    if (!c.cpu) this.padUi(c);
  }

  giveItem(c) {
    // the further behind, the better the item
    const n = this.cars.length;
    const back = n > 1 ? (c.place - 1) / (n - 1) : 0.5;
    const r = Math.random();
    let it;
    if (back > 0.6) it = r < 0.45 ? 'nitro' : r < 0.85 ? 'rocket' : 'shield';
    else if (back < 0.25) it = r < 0.5 ? 'oil' : r < 0.8 ? 'shield' : 'nitro';
    else it = ITEMS[Math.floor(r * ITEMS.length)];
    c.item = it;
    this.events.push({ e: 'item', id: c.id, it });
    this.buzz(c, 20);
    if (!c.cpu) this.padUi(c);
  }

  hit(c, by) {
    if (c.spinT > 0 || c.fin) return;
    if (c.shieldT > 0) { c.shieldT = 0; this.events.push({ e: 'block', id: c.id }); return; }
    c.spinT = 1.1;
    c.drifting = false;
    c.boostT = 0;
    this.events.push({ e: 'spin', id: c.id, by });
    this.buzz(c, [80, 40, 120]);
  }

  buzz(c, p) { if (!c.cpu) this.ctx.buzz(c.id, p); }

  // ---------------------------------------------------------------- tick
  tick(dt) {
    this.trackSend -= dt;
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      for (const c of this.cars) if (!c.cpu && !this.autoGas && c.gas && this.t < 0.6 && this.t > 0.2) c.rocketStart = true; // well-timed start
      if (this.t <= 0) {
        this.phase = 'race';
        this.events.push({ e: 'go' });
        for (const c of this.cars) {
          if (this.autoGas && !c.cpu && c.startTap !== undefined && c.startTap < 0.7) c.rocketStart = true; // DRIFT tapped just before GO
          if (!c.rocketStart || (!this.autoGas && !c.gas)) continue;
          c.boostT = 0.9;
          this.events.push({ e: 'nitro', id: c.id });
        }
      } else if (Math.ceil(this.t) !== before && this.t < 3) this.events.push({ e: 'tick' });
      return true;
    }
    if (this.phase === 'race') {
      this.clock += dt;
      const sub = 2;
      for (let s = 0; s < sub; s++) this.physics(dt / sub);
      this.objects(dt);
      this.rank();
      const humans = this.cars.filter((c) => !c.cpu);
      const allIn = humans.every((c) => c.fin || !this.ctx.isConnected(c.id));
      if (this.endT !== null) this.endT -= dt;
      if (allIn || (this.endT !== null && this.endT <= 0) || this.clock > 60 * this.laps + 120) {
        this.phase = 'over';
        this.t = ts(4);
        this.events.push({ e: 'over' });
      }
      return true;
    }
    if (this.phase === 'over') {
      this.t -= dt;
      for (const c of this.cars) { phys.damp(c, 2, dt); phys.integrate(c, dt); }
      if (this.t <= 0) this.done = true;
    }
    return true;
  }

  physics(h) {
    for (const c of this.cars) {
      if (c.cpu || !this.ctx.isConnected(c.id) || c.fin) this.drive(c, h);
      this.move(c, h);
    }
    for (let i = 0; i < this.cars.length; i++) {
      for (let j = i + 1; j < this.cars.length; j++) {
        const v = phys.collideCircles(this.cars[i], this.cars[j], 0.6);
        if (v > 140) { this.events.push({ e: 'bump', s: r1(v) }); this.buzz(this.cars[i], 25); this.buzz(this.cars[j], 25); }
      }
    }
  }

  /** Computer driver (also drives humans who disconnected or finished): aim along the track ahead. */
  drive(c, h) {
    const S = this.T.S, N = S.length;
    const sp = Math.hypot(c.vx, c.vy);
    const look = Math.round(6 + sp / 30);
    const p = S[(c.idx + look) % N];
    // stay a bit to one side so CPU karts don't drive in a single line
    const lane = ((c.id.charCodeAt(c.id.length - 1) % 3) - 1) * this.T.width * 0.18;
    const tx = p.x - p.ty * lane - c.x, ty = p.y + p.tx * lane - c.y;
    const m = Math.hypot(tx, ty) || 1;
    c.jx = tx / m; c.jy = ty / m;
    c.autoSteer = true;
    const turn = Math.abs(angDiff(c.a, Math.atan2(ty, tx)));
    c.gas = !(turn > 0.75 && sp > 170);
    c.brake = false;
    c.driftHeld = false;
    c.aiT -= h;
    if (c.item && c.aiT <= 0 && this.phase === 'race' && !c.fin) {
      c.aiT = 0.5;
      const ahead = this.cars.some((o) => o !== c && o.dist > c.dist && o.dist - c.dist < 350);
      const behind = this.cars.some((o) => o !== c && o.dist < c.dist && c.dist - o.dist < 250);
      if (Math.random() > this.lvl.k) { /* slower to react */ } else if (c.item === 'nitro' && turn < 0.3) this.useItem(c);
      else if (c.item === 'rocket' && ahead) this.useItem(c);
      else if (c.item === 'oil' && behind) this.useItem(c);
      else if (c.item === 'shield' && Math.random() < 0.1) this.useItem(c);
    }
  }

  move(c, h) {
    const ch = c.ch;
    c.boostT = Math.max(0, c.boostT - h);
    c.shieldT = Math.max(0, c.shieldT - h);
    c.grace = Math.max(0, c.grace - h);
    const fx = Math.cos(c.a), fy = Math.sin(c.a);
    let fwd = c.vx * fx + c.vy * fy;
    let lat = -c.vx * fy + c.vy * fx;
    const S = this.T.S;
    const cp = S[c.idx];
    c.off = Math.hypot(c.x - cp.x, c.y - cp.y) > this.T.width / 2 + 4;
    const cpuK = c.cpu ? this.lvl.speed : 1;
    const rel = this.chase && !c.autoSteer; // steering-wheel style (chase camera)
    const stickBrake = rel && c.jy > 0.7 && Math.abs(c.jx) < 0.55; // pull the stick down to brake
    const braking = c.brake || stickBrake;
    if (this.autoGas && !c.cpu && !c.fin && this.ctx.isConnected(c.id)) c.gas = !braking;
    // gentle catch-up: karts far behind the leader get a little extra speed
    const lead = this.leaderDist === undefined ? c.dist : this.leaderDist;
    const catchUp = 1 + clamp((lead - c.dist) / 1500, 0, 0.1);
    let maxv = ch.maxv * cpuK * catchUp * (c.off ? 0.68 : 1) * (c.boostT > 0 ? 1.45 : 1);

    if (c.spinT > 0) {
      c.spinT -= h;
      c.a += h * 11;
      fwd *= Math.exp(-3 * h);
      lat *= Math.exp(-3 * h);
    } else {
      const jm = Math.hypot(c.jx, c.jy);
      const wantDrift = c.driftHeld && Math.abs(fwd) > 150;
      if (rel) {
        // gentler at top speed, so a small thumb movement doesn't throw the kart across the road
        const af = Math.abs(fwd);
        const speedK = clamp(af / 120, 0.35, 1) * (1 - 0.12 * clamp((af - 200) / 120, 0, 1));
        // dead zone + curve: the first half of the stick is fine steering, full lock only at the edge
        const ax = Math.abs(c.jx);
        const want = ax > STEER_DZ ? Math.sign(c.jx) * ((Math.min(1, ax) - STEER_DZ) / (1 - STEER_DZ)) ** 1.7 : 0;
        // the wheel turns quickly but not instantly (no twitch from one noisy stick sample)
        c.steer += (want - c.steer) * (1 - Math.exp(-(Math.abs(want) < Math.abs(c.steer) ? 14 : 8) * h));
        let st = c.steer;
        if (wantDrift && !c.drifting && Math.abs(st) > 0.25) { c.drifting = true; c.driftT = 0; c.driftDir = Math.sign(st); }
        // while drifting the kart always turns into the drift; the stick makes it tighter or wider
        if (c.drifting) st = c.driftDir * (0.45 + 0.55 * clamp(st * c.driftDir, -0.6, 1));
        if (fwd < -20) st = -st; // reversing turns the other way, like a real car
        c.a += st * ch.turn * CHASE_TURN * speedK * (c.drifting ? 1.3 : 1) * h;
        // steering assist: hands off the stick = the kart gently lines up with the road ahead
        if (this.assist && Math.abs(c.steer) < 0.12 && !c.drifting && fwd > 60) {
          const S = this.T.S, p = S[(c.idx + 4) % S.length];
          const d = angDiff(c.a, Math.atan2(p.ty, p.tx));
          if (Math.abs(d) < 0.8) c.a += clamp(d, -ASSIST * h, ASSIST * h);
        }
      } else if (jm > 0.3) {
        const target = Math.atan2(c.jy, c.jx);
        const diff = angDiff(c.a, target);
        const speedK = clamp(Math.abs(fwd) / 120, 0.55, 1);
        const rate = ch.turn * speedK * (wantDrift ? 1.45 : 1);
        c.a += clamp(diff, -rate * h, rate * h);
        if (wantDrift && !c.drifting && Math.abs(diff) > 0.15) { c.drifting = true; c.driftT = 0; c.driftDir = Math.sign(diff); }
      }
      if (c.drifting) {
        c.driftT += h;
        if (!wantDrift) {
          c.drifting = false;
          if (c.driftT > 0.5) { c.boostT = Math.max(c.boostT, c.driftT > 1.2 ? 1.0 : 0.6); this.events.push({ e: 'turbo', id: c.id, big: c.driftT > 1.2 }); this.buzz(c, 30); }
        }
      }
      if (c.boostT > 0) fwd += ch.acc * 1.6 * h;
      else if (braking && !c.cpu) fwd -= ch.acc * (fwd > 0 ? 2.4 : 0.7) * h;
      else if (c.gas) fwd += ch.acc * (fwd < 0 ? 2 : 1) * h;
      else fwd *= Math.exp(-0.9 * h);
      if (c.off) fwd *= Math.exp(-1 * h);
      fwd = Math.max(-120, fwd);
      if (fwd > maxv) fwd = Math.max(maxv, fwd * Math.exp(-3 * h));
      const grip = c.drifting ? 2.2 : ch.grip;
      lat *= Math.exp(-grip * h);
    }
    const nfx = Math.cos(c.a), nfy = Math.sin(c.a);
    // velocity re-expressed: forward part follows the new heading (that's what makes it steer)
    c.vx = nfx * fwd - fy * lat;
    c.vy = nfy * fwd + fx * lat;
    phys.integrate(c, h);
    // world edges
    if (c.x < CAR_R) { c.x = CAR_R; c.vx = Math.abs(c.vx) * 0.3; }
    if (c.x > W - CAR_R) { c.x = W - CAR_R; c.vx = -Math.abs(c.vx) * 0.3; }
    if (c.y < CAR_R) { c.y = CAR_R; c.vy = Math.abs(c.vy) * 0.3; }
    if (c.y > H - CAR_R) { c.y = H - CAR_R; c.vy = -Math.abs(c.vy) * 0.3; }
    this.progress(c);
    this.barrier(c);
    // wrong way: moving against the track direction for a moment (the phone buzzes once, the screen shows a U-turn arrow)
    const tp = this.T.S[c.idx];
    const along = c.vx * tp.tx + c.vy * tp.ty;
    const facing = Math.cos(c.a) * tp.tx + Math.sin(c.a) * tp.ty; // reversing out of a wall isn't "wrong way"
    const was = c.wrongT;
    c.wrongT = along < -40 && facing < -0.2 && this.phase === 'race' && !c.fin && c.spinT <= 0 ? c.wrongT + h : 0;
    if ((was >= 1) !== (c.wrongT >= 1) && !c.cpu) {
      if (c.wrongT >= 1) this.buzz(c, [80, 60, 80]);
      this.padUi(c);
    }
  }

  /** Soft barrier: a kart that wanders too far from the track is pushed back and loses its outward speed. */
  barrier(c) {
    const p = this.T.S[c.idx];
    const dx = c.x - p.x, dy = c.y - p.y, d = Math.hypot(dx, dy);
    const lim = this.T.width / 2 + 34;
    if (d <= lim || d > this.T.width * 1.2) return; // far away = just teleported / respawned: progress() re-finds it
    const nx = dx / d, ny = dy / d;
    c.x = p.x + nx * lim; c.y = p.y + ny * lim;
    const out = c.vx * nx + c.vy * ny;
    if (out > 0) { c.vx -= out * nx * 1.3; c.vy -= out * ny * 1.3; }
    if (out > 120) { this.events.push({ e: 'bump', s: r1(out) }); this.buzz(c, 20); }
  }

  /** Nearest centreline sample near the last one; progress only counts small steps along the track. */
  progress(c) {
    const S = this.T.S, N = S.length;
    let best = c.idx, bd = Infinity;
    for (let k = -12; k <= 20; k++) {
      const i = (c.idx + k + N) % N;
      const d = (S[i].x - c.x) ** 2 + (S[i].y - c.y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (bd > (this.T.width * 1.2) ** 2) {
      // lost (spun far off / crossed over): find the globally nearest sample, without crediting the jump
      let gb = best, gd = bd;
      for (let i = 0; i < N; i++) {
        const d = (S[i].x - c.x) ** 2 + (S[i].y - c.y) ** 2;
        if (d < gd) { gd = d; gb = i; }
      }
      if (gb !== best) { c.idx = gb; return; }
    }
    let ds = S[best].s - S[c.idx].s;
    if (ds < -this.T.len / 2) ds += this.T.len;
    if (ds > this.T.len / 2) ds -= this.T.len;
    if (Math.abs(ds) > 120) ds = 0;
    c.idx = best;
    if (c.fin) return;
    c.dist += ds;
    const lap = Math.floor(c.dist / this.T.len) + 1;
    if (lap > c.lap) {
      c.lap = lap;
      if (lap > this.laps) {
        c.fin = ++this.finishers;
        c.finT = this.clock;
        c.item = null;
        this.events.push({ e: 'finish', id: c.id, place: c.fin });
        this.buzz(c, c.fin === 1 ? [60, 40, 60, 40, 200] : [60, 40, 120]);
        if (!c.cpu) this.padUi(c);
        if (this.endT === null) this.endT = ts(20);
      } else if (lap > 1) {
        this.events.push({ e: 'lap', id: c.id, lap });
        if (lap === this.laps) this.events.push({ e: 'final', id: c.id });
        this.buzz(c, 30);
      }
    }
  }

  objects(dt) {
    for (const b of this.boxes) {
      if (b.t > 0) { b.t -= dt; continue; }
      for (const c of this.cars) {
        if (Math.hypot(c.x - b.x, c.y - b.y) < CAR_R + 14) {
          b.t = 3;
          this.events.push({ e: 'box', x: r1(b.x), y: r1(b.y) });
          if (!c.item && !c.fin) this.giveItem(c);
          break;
        }
      }
    }
    for (let i = this.oils.length - 1; i >= 0; i--) {
      const o = this.oils[i];
      o.t -= dt; o.grace -= dt;
      let gone = o.t <= 0;
      for (const c of this.cars) {
        if (gone) break;
        if ((c.id === o.owner && o.grace > 0) || c.spinT > 0) continue;
        if (Math.hypot(c.x - o.x, c.y - o.y) < CAR_R + 16) { this.hit(c, o.owner); gone = true; }
      }
      if (gone) this.oils.splice(i, 1);
    }
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.t -= dt;
      // home in on the nearest kart in front
      let target = null, td = 420;
      for (const c of this.cars) {
        if (c.id === r.owner || c.fin) continue;
        const dx = c.x - r.x, dy = c.y - r.y, d = Math.hypot(dx, dy);
        if (d < td && (dx * Math.cos(r.a) + dy * Math.sin(r.a)) / (d || 1) > 0.3) { td = d; target = c; }
      }
      if (target) r.a += clamp(angDiff(r.a, Math.atan2(target.y - r.y, target.x - r.x)), -4 * dt, 4 * dt);
      r.x += Math.cos(r.a) * 600 * dt;
      r.y += Math.sin(r.a) * 600 * dt;
      let gone = r.t <= 0 || r.x < 0 || r.y < 0 || r.x > W || r.y > H;
      for (const c of this.cars) {
        if (gone) break;
        if (c.id === r.owner) continue;
        if (Math.hypot(c.x - r.x, c.y - r.y) < CAR_R + 8) { this.hit(c, r.owner); gone = true; this.events.push({ e: 'boom', x: r1(r.x), y: r1(r.y) }); }
      }
      if (gone) this.rockets.splice(i, 1);
    }
  }

  rank() {
    const order = this.cars.slice().sort((a, b) => (a.fin || 99) - (b.fin || 99) || b.dist - a.dist);
    order.forEach((c, i) => { c.place = i + 1; });
    this.leaderDist = order.find((c) => !c.fin) ? order.find((c) => !c.fin).dist : 0;
  }

  state() {
    const s = {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      clock: r1(this.clock),
      laps: this.laps,
      trackId: this.trackId,
      trackName: this.T.name,
      W, H, CAR_R, view: this.chase ? 'chase' : 'top', auto: this.autoGas,
      endT: this.endT === null ? null : r1(Math.max(0, this.endT)),
      cars: this.cars.map((c) => ({
        id: c.id, cpu: c.cpu, name: c.name, color: c.color, ch: c.ch.id,
        x: r1(c.x), y: r1(c.y), a: Math.round(c.a * 100) / 100, vx: r1(c.vx), vy: r1(c.vy),
        lap: Math.min(this.laps, Math.max(1, c.lap)), place: c.place, fin: c.fin, finT: r1(c.finT),
        boost: c.boostT > 0, spin: c.spinT > 0, shield: c.shieldT > 0, drift: c.drifting ? c.driftDir * (c.driftT > 1.5 ? 2 : c.driftT > 0.7 ? 1.5 : 1) : 0,
        item: c.item, off: c.off, gas: c.gas, wrong: c.wrongT >= 1 ? 1 : 0,
      })),
      boxes: this.boxes.map((b) => (b.t > 0 ? 0 : 1)),
      boxPos: this.boxes.map((b) => [Math.round(b.x), Math.round(b.y)]),
      oils: this.oils.map((o) => [Math.round(o.x), Math.round(o.y)]),
      rockets: this.rockets.map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.a * 100) / 100]),
      ev: this.events.splice(0),
    };
    // the centreline is big: send it now and then (a reloaded big screen picks it up within a second)
    if (this.trackSend <= 0) {
      this.trackSend = 1;
      s.track = { width: this.T.width, pts: this.T.S.filter((_, i) => i % 2 === 0).map((p) => [Math.round(p.x), Math.round(p.y)]) };
    }
    return s;
  }

  results() {
    return this.cars
      .filter((c) => !c.cpu)
      .sort((a, b) => a.place - b.place)
      .map((c) => ({
        id: c.id,
        detail: c.fin ? `${ordinal(c.place)} of ${this.cars.length} · ${fmtTime(c.finT)}` : `${ordinal(c.place)} of ${this.cars.length} · lap ${Math.max(1, Math.min(this.laps, c.lap))}/${this.laps}`,
      }));
  }
}

function ordinal(n) { return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'); }
function fmtTime(t) { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; }

module.exports = {
  id: 'kart',
  name: 'Kart Rush',
  icon: '🏎️',
  desc: 'Split-screen kart racing with a camera behind your kart. Drift, grab items, rocket your friends.',
  controls: 'Joystick + 3 buttons',
  min: 1,
  max: 6,
  howTo: [
    'Everyone gets their own screen with a camera behind their kart. Push the stick LEFT / RIGHT to steer.',
    'The kart drives itself; BRAKE (or stick down) slows down. \'View: Whole track\' is the old top-down mode.',
    'Hold DRIFT through a corner, let go for a mini-turbo. Longer drift = bigger turbo.',
    'Drive through ? boxes for items: NITRO, OIL slick, homing ROCKET, SHIELD.',
    'Grass slows you down. Tap DRIFT just before GO for a rocket start!',
  ],
  controlsHelp: [
    { k: '🕹️', t: 'Left / right steers (down brakes)' },
    { k: 'BRAKE', t: 'Slow down / reverse (GAS when gas is on Hold)' },
    { k: 'DRIFT', t: 'Hold in corners, release for turbo' },
    { k: 'ITEM', t: 'Use your item' },
  ],
  characters: CHARACTERS.map(({ id, name, icon, desc }) => ({ id, name, icon, desc })),
  teams: null,
  options: [
    { id: 'view', label: 'View', def: 'chase', choices: [{ v: 'chase', label: 'Chase cam (split screen)' }, { v: 'top', label: 'Whole track' }] },
    { id: 'track', label: 'Track', def: 'random', choices: [{ v: 'random', label: 'Random' }, { v: 'ring', label: 'Ring Road' }, { v: 'pass', label: 'Himalaya Pass' }, { v: 'eight', label: 'Figure Eight' }] },
    { id: 'laps', label: 'Laps', def: 5, choices: [{ v: 3, label: '3' }, { v: 5, label: '5' }, { v: 7, label: '7' }] },
    { id: 'items', label: 'Items', def: 'on', choices: [{ v: 'on', label: 'On' }, { v: 'off', label: 'Off' }] },
    { id: 'gas', label: 'Gas', def: 'auto', choices: [{ v: 'auto', label: 'Automatic' }, { v: 'hold', label: 'Hold button' }] },
    { id: 'assist', label: 'Steering assist', def: 'on', choices: [{ v: 'on', label: 'On' }, { v: 'off', label: 'Off' }] },
    fillOption('cpu', 'Computer karts', [2, 4, 6], 4),
    levelOption(),
  ],
  create: (ctx) => new Kart(ctx),
  _test: { TRACKS, BUILT, W, H },
};
