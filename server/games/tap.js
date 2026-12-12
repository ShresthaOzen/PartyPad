'use strict';
/**
 * Tap Rush - race to the finish by tapping LEFT, RIGHT, LEFT, RIGHT...
 * Tap the wrong side and you stumble for a moment.
 */
const { ts, r1 } = require('./util');

const GRACE_AFTER_FIRST = 12;
const STUMBLE = 0.3;

class Tap {
  constructor(ctx) {
    this.ctx = ctx;
    this.goal = Number(ctx.options && ctx.options.goal) || 60;
    this.limit = Math.round(this.goal * 0.67) + 5;
    this.ps = ctx.players.map((p) => ({
      id: p.id, steps: 0, next: 'L', lastTap: -1, lock: 0, finish: null,
    }));
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    this.phase = 'countdown';
    this.t = ts(3);
    this.time = 0;
    this.firstFinish = null;
    this.done = false;
    this.events = [];
  }

  start() {
    for (const p of this.ps) {
      this.ctx.ui(p.id, { mode: 'wait', emoji: '🏁', title: 'Get ready!', msg: 'Tap LEFT, RIGHT, LEFT, RIGHT… as fast as you can' });
    }
  }

  input(pid, d) {
    const p = this.byId.get(pid);
    if (!p || !d || this.phase !== 'play' || p.finish !== null) return;
    if (d.t !== 'L' && d.t !== 'R') return;
    if (this.time < p.lock) return;
    if (this.time - p.lastTap < 0.03) return; // physically impossible speed
    p.lastTap = this.time;
    if (d.t === p.next) {
      p.steps++;
      p.next = p.next === 'L' ? 'R' : 'L';
      if (p.steps >= this.goal) {
        p.finish = this.time;
        if (this.firstFinish === null) this.firstFinish = this.time;
        this.events.push({ e: 'finish', id: p.id });
        this.ctx.ui(p.id, { mode: 'wait', emoji: '🏁', title: 'Finished!', msg: `${this.time.toFixed(2)} seconds` });
      }
    } else {
      p.lock = this.time + STUMBLE;
      if (this.ctx.buzz) this.ctx.buzz(pid, 90);
    }
  }

  tick(dt) {
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.t);
      this.t -= dt;
      if (this.t <= 0) {
        this.phase = 'play';
        this.time = 0;
        this.events.push({ e: 'go' });
        for (const p of this.ps) this.ctx.ui(p.id, { mode: 'tap', hint: 'Alternate LEFT and RIGHT!' });
      } else if (Math.ceil(this.t) !== before) {
        this.events.push({ e: 'tick' });
      }
      return true;
    }
    if (this.phase === 'play') {
      this.time += dt;
      const allDone = this.ps.every((p) => p.finish !== null);
      const late = this.firstFinish !== null && this.time - this.firstFinish > GRACE_AFTER_FIRST;
      if (allDone || late || this.time >= this.limit) {
        this.phase = 'over';
        this.t = ts(2.5);
        this.events.push({ e: 'win' });
      }
      return true;
    }
    if (this.phase === 'over') {
      this.t -= dt;
      if (this.t <= 0) this.done = true;
      return false;
    }
    return false;
  }

  state() {
    return {
      phase: this.phase,
      t: r1(Math.max(0, this.t)),
      time: r1(this.time),
      goal: this.goal,
      players: this.ps.map((p) => ({
        id: p.id,
        steps: p.steps,
        finish: p.finish === null ? null : Math.round(p.finish * 100) / 100,
        stumble: this.time < p.lock,
      })),
      ev: this.events.splice(0),
    };
  }

  results() {
    return this.ps
      .slice()
      .sort((a, b) => {
        if (a.finish !== null && b.finish !== null) return a.finish - b.finish;
        if (a.finish !== null) return -1;
        if (b.finish !== null) return 1;
        return b.steps - a.steps;
      })
      .map((p) => ({
        id: p.id,
        detail: p.finish !== null ? `${p.finish.toFixed(2)}s` : `${p.steps}/${this.goal} steps`,
      }));
  }
}

module.exports = {
  id: 'tap',
  name: 'Tap Rush',
  icon: '⚡',
  desc: 'Alternate LEFT and RIGHT taps to sprint to the finish line first.',
  controls: 'Two big buttons',
  min: 1,
  max: 8,
  howTo: [
    'Tap LEFT, RIGHT, LEFT, RIGHT as fast as you can.',
    'Tapping the same side twice makes you stumble.',
    'First to the finish line wins.',
  ],
  controlsHelp: [
    { k: '◀', t: 'Left foot' },
    { k: '▶', t: 'Right foot (always alternate!)' },
  ],
  options: [
    { id: 'goal', label: 'Distance', def: 60, choices: [{ v: 40, label: 'Sprint' }, { v: 60, label: 'Normal' }, { v: 100, label: 'Marathon' }] },
  ],
  create: (ctx) => new Tap(ctx),
};
