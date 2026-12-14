'use strict';
// Run with: npm test
// 1) simulates every game headlessly with bot inputs
// 2) runs a real server + socket.io clients through join / rejoin / VIP / play / results
process.env.PP_TIME_SCALE = process.env.PP_TIME_SCALE || '12';

const assert = require('assert');
const { io: ioc } = require('socket.io-client');
const GAMES = require('../server/games');

let passed = 0;
function ok(name) { passed++; console.log('  ok  ' + name); }

// ---------------------------------------------------------------- unit: games
function fakeCtx(n, extra) {
  const players = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: '#fff', avatar: '🙂', team: null, char: null }));
  const uis = {};
  const buzzes = [];
  const cds = [];
  return Object.assign({
    players, uis, buzzes, cds, options: {}, teams: null,
    ui: (id, payload) => { uis[id] = payload; },
    isConnected: () => true,
    buzz: (id, p) => buzzes.push([id, p]),
    cooldown: (id, b, s) => cds.push([id, b, s]),
  }, extra || {});
}

function simulate(def, n, botFn, maxSeconds, extra) {
  const ctx = fakeCtx(n, typeof extra === 'function' ? extra(n) : extra);
  const game = def.create(ctx);
  game.start();
  let t = 0;
  const dt = 1 / 30;
  while (!game.done && t < maxSeconds) {
    botFn(game, ctx, t);
    game.tick(dt);
    JSON.stringify(game.state()); // must be serialisable
    t += dt;
  }
  assert(game.done, `${def.id} did not finish within ${maxSeconds}s of game time`);
  const res = game.results();
  assert.strictEqual(res.length, n, `${def.id} results should rank every player`);
  assert.strictEqual(new Set(res.map((r) => r.id)).size, n, `${def.id} ranking has duplicates`);
  return { res, t };
}

function unitTests() {
  console.log('Kit: physics');
  const phys = require('../server/kit/phys');
  {
    const a = { x: 0, y: 0, vx: 100, vy: 0, r: 10, m: 1 };
    const b = { x: 15, y: 0, vx: 0, vy: 0, r: 10, m: 1 };
    const v = phys.collideCircles(a, b, 1);
    assert(v > 99 && v < 101, 'impact speed');
    assert(Math.abs(a.vx) < 1e-9 && Math.abs(b.vx - 100) < 1e-9, 'equal masses swap velocity');
    assert(b.x - a.x >= 20 - 1e-9, 'overlap resolved');
    const heavy = { x: 0, y: 0, vx: 0, vy: 0, r: 10, m: 4 };
    const light = { x: 15, y: 0, vx: -100, vy: 0, r: 10, m: 1 };
    phys.collideCircles(heavy, light, 1);
    assert(Math.abs(light.vx - 60) < 1e-9 && Math.abs(heavy.vx + 40) < 1e-9, 'mass-correct elastic bounce (+60 / -40)');
    const box = { x: -5, y: 50, vx: -40, vy: 0, r: 10 };
    assert.strictEqual(phys.bounceInRect(box, 0, 0, 100, 100, 1), 'l');
    assert(box.x === 10 && box.vx === 40, 'wall bounce');
    const c = { x: 50, y: 45, vx: 0, vy: 30, r: 10 };
    assert(phys.circleVsRect(c, 0, 50, 100, 20, 0));
    assert(c.y <= 40 + 1e-9 && c.vy <= 0, 'pushed out of rect and stopped');
    const [cx, cy] = phys.clampLen(30, 40, 5);
    assert(Math.abs(Math.hypot(cx, cy) - 5) < 1e-9);
    ok('collideCircles (mass), bounceInRect, circleVsRect, clampLen');
  }

  console.log('Game definitions');
  for (const g of GAMES) {
    assert(Array.isArray(g.howTo) && g.howTo.length, `${g.id} has howTo`);
    assert(Array.isArray(g.controlsHelp) && g.controlsHelp.length, `${g.id} has controlsHelp`);
    for (const o of g.options || []) assert(o.choices.some((c) => c.v === o.def), `${g.id}.${o.id} default is a choice`);
  }
  ok('every game has a how-to card, controls help and valid option defaults');

  console.log('Game simulations');
  const byId = Object.fromEntries(GAMES.map((g) => [g.id, g]));

  // sumo teams mode with characters
  {
    const extra = (n) => ({
      options: { mode: 'teams', wins: 2 },
      teams: { count: 2, names: ['Red', 'Blue'], colors: ['#f00', '#00f'] },
    });
    const ctx0 = fakeCtx(4, extra(4));
    ctx0.players.forEach((p, i) => { p.team = i % 2; p.char = ['tank', 'zippy', 'brawler', 'tank'][i]; });
    const g = byId.sumo.create(ctx0);
    g.start();
    assert.strictEqual(ctx0.uis.p0.mode, 'pad');
    assert.strictEqual(ctx0.uis.p0.buttons[0].id, 'dash');
    assert.strictEqual(g.byId.get('p0').m, 1.6, 'tank is heavy');
    assert.strictEqual(g.byId.get('p1').m, 0.75, 'zippy is light');
    let t = 0;
    while (!g.done && t < 1200) {
      for (const p of ctx0.players) {
        const a = Math.random() * Math.PI * 2;
        if (Math.random() < 0.2) g.input(p.id, { j: [Math.cos(a), Math.sin(a)] });
        if (Math.random() < 0.01) g.input(p.id, { b: 'dash', p: 1 });
      }
      g.tick(1 / 30);
      JSON.stringify(g.state());
      t += 1 / 30;
    }
    assert(g.done, 'sumo teams finishes');
    assert(Math.max(...g.teamWins) === 2, 'a team reached 2 wins');
    const res = g.results();
    const winTeam = g.teamWins.indexOf(2);
    assert(res.slice(0, 2).every((r) => g.byId.get(r.id).team === winTeam), 'winning team ranks first');
    assert(ctx0.cds.length > 0 && ctx0.cds[0][1] === 'dash', 'dash cooldown sent to phone');
    assert(ctx0.buzzes.length > 0, 'phones vibrate on hits/falls');
    ok(`sumo teams + characters: ${res[0].detail}; cooldowns and vibration sent`);
  }
  // options are respected
  {
    const { t } = simulate(byId.snake, 2, (game, ctx) => {
      // keep both snakes circling safely so the time limit ends the game
      const step = Math.floor(game.time / 0.12);
      for (const p of ctx.players) game.input(p.id, { d: ['up', 'right', 'down', 'left'][step % 4] });
    }, 400, { options: { time: 90 } });
    assert(t < 120, 'snake respects 90s time limit');
    const ctx = fakeCtx(1, { options: { goal: 40 } });
    const tg = byId.tap.create(ctx);
    assert.strictEqual(tg.goal, 40);
    const qctx = fakeCtx(1, { options: { count: 5, cat: 'Nepal' } });
    const q = byId.quiz.create(qctx);
    assert.strictEqual(q.questions.length, 5);
    assert(q.questions.every((x) => x[5] === 'Nepal'), 'quiz picks Nepal questions');
    ok('options work: snake time limit, tap distance, quiz count + topic');
  }

  // sumo: random joystick + random dashes, 4 players
  {
    const { res, t } = simulate(byId.sumo, 4, (game, ctx, time) => {
      for (const p of ctx.players) {
        const a = Math.random() * Math.PI * 2;
        if (Math.random() < 0.2) game.input(p.id, { j: [Math.cos(a), Math.sin(a)] });
        if (Math.random() < 0.01) game.input(p.id, { b: 'dash' });
      }
    }, 1200);
    ok(`sumo finishes (${t.toFixed(0)}s sim) winner has wins: ${res[0].detail}`);
  }
  // sumo: bots that rush the centre should still end rounds
  {
    simulate(byId.sumo, 2, (game, ctx) => {
      for (const p of ctx.players) game.input(p.id, { j: [p.id === 'p0' ? 1 : -1, 0] });
    }, 1200);
    ok('sumo 2-player head-on rush finishes');
  }
  // sumo input hardening
  {
    const ctx = fakeCtx(2);
    const g = byId.sumo.create(ctx);
    g.start();
    g.input('p0', { j: [NaN, 'x'] });
    g.input('p0', { j: [1e9, 1e9] });
    g.input('nobody', { b: 'dash' });
    g.input('p0', null);
    for (let i = 0; i < 200; i++) g.tick(1 / 30);
    const s = g.state();
    assert(s.players.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    ok('sumo ignores garbage input, positions stay finite');
  }

  // snake: random turns, 3 players
  {
    const dirs = ['up', 'down', 'left', 'right'];
    const { res } = simulate(byId.snake, 3, (game, ctx) => {
      for (const p of ctx.players) if (Math.random() < 0.08) game.input(p.id, { d: dirs[Math.floor(Math.random() * 4)] });
    }, 400);
    ok(`snake finishes, winner: ${res[0].detail}`);
  }
  // snake solo: running straight into a wall ends the game
  {
    const { res } = simulate(byId.snake, 1, () => {}, 60);
    assert.strictEqual(res.length, 1);
    ok('snake solo ends on wall crash');
  }
  // snake: reverse direction is ignored
  {
    const ctx = fakeCtx(1);
    const g = byId.snake.create(ctx);
    g.start();
    g.input('p0', { d: 'left' }); // snake 0 heads right; 180deg turn must be ignored
    assert.strictEqual(g.ps[0].queue.length, 0);
    g.input('p0', { d: 'up' });
    assert.strictEqual(g.ps[0].queue.length, 1);
    ok('snake blocks 180-degree turns');
  }

  // quiz: bots answer instantly with random choices
  {
    const answered = new Set();
    const { res } = simulate(byId.quiz, 3, (game, ctx) => {
      if (game.phase === 'question') {
        for (const p of ctx.players) {
          const key = p.id + game.qi;
          if (!answered.has(key)) { answered.add(key); game.input(p.id, { a: Math.floor(Math.random() * 4) }); }
        }
      }
    }, 600);
    ok(`quiz finishes 10 questions, top: ${res[0].detail}`);
  }
  // quiz: a perfect player outscores a player who never answers; state never leaks the answer mid-question
  {
    const ctx = fakeCtx(2);
    const g = byId.quiz.create(ctx);
    g.start();
    let leaked = false;
    let guard = 0;
    while (!g.done && guard++ < 100000) {
      if (g.phase === 'question') {
        const st = g.state();
        if (st.correct !== undefined || st.picks) leaked = true;
        if (g.ps[0].choice === null) g.input('p0', { a: g.q.correct });
        if (g.ps[0].choice !== null) g.input('p0', { a: 0 }); // second answer must be ignored
        g.tLeft = Math.min(g.tLeft, 14.5);
      }
      g.tick(1 / 30);
    }
    assert(g.done);
    assert(!leaked, 'correct answer leaked during question phase');
    const res = g.results();
    assert.strictEqual(res[0].id, 'p0');
    ok('quiz scores correct answers, keeps answer secret, ignores double answers');
  }

  // tap: alternating bot finishes, button masher on one side does not
  {
    const { res } = simulate(byId.tap, 2, (game, ctx, time) => {
      if (game.phase !== 'play') return;
      const a = game.ps[0];
      game.input('p0', { t: a.next });
      game.input('p1', { t: 'L' });
    }, 120);
    assert.strictEqual(res[0].id, 'p0');
    ok(`tap: alternating player wins (${res[0].detail}), side-masher loses`);
  }

  // football
  {
    const F = byId.football;
    const HW = F._const.HW;
    const TEAMS = { count: 2, names: ['Red', 'Blue'], colors: ['#ff5d73', '#4dabf7'] };
    const teamCtx = (opts) => (n) => ({
      players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: '#fff', avatar: '🙂', team: i % 2, char: null })),
      teams: TEAMS,
      options: Object.assign({ time: 120, keeper: 'normal' }, opts),
    });
    // simple bot: run behind the ball, shoot at the goal when close, tackle when defending
    const bot = (game) => {
      if (game.phase !== 'play') return;
      const b = game.ball;
      for (const p of game.ps) {
        const gx = p.team === 0 ? HW : -HW;
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (d < 40 && p.attacking) {
          const ax = gx - b.x, ay = -b.y, m = Math.hypot(ax, ay);
          game.input(p.id, { j: [ax / m, ay / m] });
          if (!p.charging) game.input(p.id, { b: 'b', p: 1 });
          else if (p.charge > 0.3) game.input(p.id, { b: 'b', p: 0 });
        } else {
          const tx = b.x - Math.sign(gx) * 22 - p.x, ty = b.y - p.y, m = Math.hypot(tx, ty) || 1;
          game.input(p.id, { j: [tx / m, ty / m] });
          if (!p.attacking && d < 45 && Math.random() < 0.05) { game.input(p.id, { b: 'b', p: 1 }); game.input(p.id, { b: 'b', p: 0 }); }
        }
      }
    };
    let goals = 0;
    for (const n of [2, 4]) {
      const { res } = simulate(F, n, (game) => { bot(game); goals = game.score[0] + game.score[1]; }, 900, teamCtx());
      assert(/^(Won|Lost|Drew) \d+–\d+/.test(res[0].detail), res[0].detail);
    }
    assert(goals > 0, 'bots should score at least once');
    ok('football 1v1 and 2v2 bot matches finish (golden goal if needed), results ranked');

    // buttons follow possession; golden goal; a parried shot still belongs to the shooter
    const ctx = fakeCtx(2, teamCtx()(2));
    const g = F.create(ctx);
    g.start();
    assert.strictEqual(ctx.uis.p0.buttons[0].label, 'SHOOT'); // red kicks off
    assert.strictEqual(ctx.uis.p1.buttons[0].label, 'TACKLE');
    g.touch(g.byId.get('p1'));
    assert.strictEqual(ctx.uis.p0.buttons[0].label, 'TACKLE');
    assert.deepStrictEqual(ctx.uis.p1.buttons.map((b) => b.label), ['SHOOT', 'PASS', 'SPRINT']);
    g.phase = 'play'; g.clock = 0.01;
    g.tick(1 / 30);
    assert(g.golden && g.phase === 'play', 'draw at full time -> golden goal');
    g.lastPlayer = 'p0'; g.lastTouch = 'k1'; // red shot, blue keeper parried it in
    g.goal(0);
    const goalEv = g.state().ev.find((e) => e.e === 'goal');
    assert(goalEv && goalEv.id === 'p0' && !goalEv.own, 'parried goal credited to the shooter');
    for (let i = 0; i < 300 && !g.done; i++) g.tick(1 / 30);
    assert(g.done && g.results()[0].id === 'p0' && g.results()[0].detail.startsWith('Won 1–0'));
    ok('football buttons follow possession (SHOOT/PASS vs TACKLE/STEAL), golden goal, parry credited to shooter');

    // keeper skill matters: easy keepers concede clearly more than hard ones
    const rate = (skill) => {
      let in_ = 0;
      for (let trial = 0; trial < 120; trial++) {
        const c = fakeCtx(2, teamCtx({ keeper: skill })(2));
        c.isConnected = (id) => id === 'p0';
        const gm = F.create(c);
        gm.start(); gm.phase = 'play';
        const p = gm.byId.get('p0');
        gm.byId.get('p1').x = -HW + 100;
        const dist = 150 + Math.random() * 230, ang = (Math.random() - 0.5) * 1.2;
        p.x = HW - Math.cos(ang) * dist; p.y = Math.sin(ang) * dist * 0.8; gm.ball.x = p.x + 20; gm.ball.y = p.y;
        for (let i = 0; i < 20; i++) gm.tick(1 / 30);
        const ax = HW - gm.ball.x, ay = (Math.random() - 0.5) * 150 - gm.ball.y, m = Math.hypot(ax, ay);
        gm.input('p0', { j: [(ax / m) * 0.3, (ay / m) * 0.3] });
        gm.input('p0', { b: 'b', p: 1 });
        for (let i = 0; i < 3 + Math.floor(Math.random() * 24); i++) gm.tick(1 / 30);
        gm.input('p0', { b: 'b', p: 0 });
        for (let i = 0; i < 90 && gm.score[0] === 0; i++) gm.tick(1 / 30);
        if (gm.score[0]) in_++;
      }
      return in_ / 120;
    };
    // Full team (5-a-side): computer teammates, SWITCH, control follows a pass
    {
      const fullBot = (game) => {
        if (game.phase !== 'play') return;
        const b = game.ball;
        for (const h of game.hum.values()) {
          const p = h.body;
          const gx = h.team === 0 ? HW : -HW;
          const d = Math.hypot(b.x - p.x, b.y - p.y);
          if (d < 40 && h.attacking) {
            const ax = gx - b.x, ay = -b.y, m = Math.hypot(ax, ay);
            game.input(h.pid, { j: [ax / m, ay / m] });
            if (!p.charging) game.input(h.pid, { b: 'b', p: 1 });
            else if (p.charge > 0.3) game.input(h.pid, { b: 'b', p: 0 });
          } else {
            const tx = b.x - Math.sign(gx) * 22 - p.x, ty = b.y - p.y, m = Math.hypot(tx, ty) || 1;
            game.input(h.pid, { j: [tx / m, ty / m] });
            if (!h.attacking && d > 200 && Math.random() < 0.02) game.input(h.pid, { b: 'a', p: 1 });
          }
        }
      };
      let fullGoals = 0;
      for (const n of [2, 4]) {
        const { res } = simulate(F, n, (game) => { fullBot(game); fullGoals = game.score[0] + game.score[1]; }, 900, teamCtx({ mode: 'full' }));
        assert(/^(Won|Lost|Drew) \d+–\d+/.test(res[0].detail), res[0].detail);
      }
      assert(fullGoals > 0, 'full team bots should score');
      // nobody connected: the computer plays all 8 outfielders and should still score
      let aiGoals = 0;
      simulate(F, 2, (game) => { aiGoals = game.score[0] + game.score[1]; }, 900, (n) => Object.assign(teamCtx({ mode: 'full', time: 120 })(n), { isConnected: () => false }));
      assert(aiGoals > 0, 'computer-only match should produce goals');
      // 7-a-side: 6 outfield per team, humans up front, the match finishes and the computer scores
      {
        const c7 = fakeCtx(4, teamCtx({ mode: 'seven' })(4));
        const g7 = F.create(c7);
        g7.start();
        assert.strictEqual(g7.ps.length, 12, '6 outfield per team in 7-a-side');
        assert(g7.ps.filter((p) => p.ctrl).every((p) => p.slot >= 3), 'humans take the attacking slots');
        assert(g7.state().size === 7, '7-a-side in the state');
        let goals7 = 0;
        simulate(F, 2, (game) => { goals7 = game.score[0] + game.score[1]; }, 900, (n) => Object.assign(teamCtx({ mode: 'seven', time: 120 })(n), { isConnected: () => false }));
        assert(goals7 > 0, '7-a-side computer match should produce goals');
      }

      const c = fakeCtx(2, teamCtx({ mode: 'full' })(2));
      const g = F.create(c);
      g.start();
      assert.strictEqual(g.ps.length, 8, '4 outfield per team');
      assert.strictEqual(g.ps.filter((p) => p.ctrl).length, 2);
      assert.deepStrictEqual(c.uis.p1.buttons.map((b) => b.label), ['TACKLE', 'SWITCH', 'SPRINT']);
      g.phase = 'play';
      const b1 = g.byId.get('p1');
      g.input('p1', { b: 'a', p: 1 });
      const b2 = g.byId.get('p1');
      assert(b2 !== b1 && b2.ctrl === 'p1' && !b1.ctrl && b2.team === 1, 'SWITCH moves control to a teammate');
      const passer = g.byId.get('p0');
      g.input('p0', { b: 'a', p: 1 }); // kick-off taker passes
      const recv = g.byId.get('p0');
      assert(recv !== passer && recv.ctrl === 'p0' && !passer.ctrl && recv.team === 0, 'control follows the pass');
      ok(`football Full team: 5- and 7-a-side matches finish, computer-only match scores (${aiGoals} goals), SWITCH and pass hand-over`);

      // spacing: humans run at the ball; their computer teammates must not pile in too (no crowd round the ball)
      {
        let extra = 0, frames = 0;
        const cs = fakeCtx(2, teamCtx({ mode: 'full', time: 60 })(2));
        const gs = F.create(cs);
        gs.start();
        for (let t = 0; t < 60 && !gs.done; t += 1 / 30) {
          for (const pid of ['p0', 'p1']) {
            const p = gs.byId.get(pid), b = gs.ball, dx = b.x - p.x, dy = b.y - p.y, m = Math.hypot(dx, dy) || 1;
            gs.input(pid, { j: [dx / m, dy / m] });
          }
          gs.tick(1 / 30);
          if (gs.phase !== 'play') continue;
          frames++;
          for (const team of [0, 1]) extra += Math.max(0, gs.ps.filter((p) => p.team === team && Math.hypot(p.x - gs.ball.x, p.y - gs.ball.y) < 140).length - 1);
        }
        assert(frames > 300 && extra / frames < 0.4, `teammates crowd the ball (${(extra / frames).toFixed(2)} extra per frame)`);
        // a human right next to a loose ball = no computer teammate chasing it as well
        gs.phase = 'play';
        const hb = gs.byId.get('p0');
        Object.assign(gs.ball, { x: 0, y: 0, vx: 0, vy: 0, owner: null, held: -1 });
        hb.x = -40; hb.y = 0;
        for (const q of gs.ps) if (q !== hb && q.team === 0) { q.x = -200; q.y = 150; }
        gs.pickChasers();
        assert.strictEqual(gs.chaser[0], null, 'no computer chaser next to the human');
        hb.x = -700; hb.y = 400;
        gs.pickChasers();
        assert(gs.chaser[0] && !gs.chaser[0].ctrl, 'a much nearer computer teammate does chase');
        ok(`football spacing: ${(extra / frames).toFixed(2)} extra teammates near the ball, computer leaves the press to a nearby human`);
      }
    }

    // ---------------- Kart Rush
    {
      const K = byId.kart;
      const { BUILT } = K._test;
      for (const [id, T] of Object.entries(BUILT)) {
        const S = T.S, N = S.length;
        for (let i = 0; i < N; i += 2) {
          assert(S[i].x - T.width / 2 > 0 && S[i].x + T.width / 2 < 1600 && S[i].y - T.width / 2 > 0 && S[i].y + T.width / 2 < 900, `${id} stays inside the world`);
          if (id === 'eight') continue; // the figure eight crosses itself on purpose
          for (let j = i + 2; j < N; j += 2) {
            if (Math.min(j - i, N - (j - i)) * 8 < T.width * 2.2) continue;
            assert(Math.hypot(S[i].x - S[j].x, S[i].y - S[j].y) > T.width * 1.15, `${id}: track parts too close`);
          }
        }
      }
      // a human driven by the computer driver races 2 laps against 3 CPU karts on every track
      for (const track of ['ring', 'pass', 'eight']) {
        const { res } = simulate(K, 1, (game) => { game.drive(game.byId.get('p0'), 1 / 30); }, 400, { options: { track, laps: 2, cpu: 4, items: 'on' }, players: [{ id: 'p0', name: 'P0', char: 'drifter' }] });
        assert(/^\d+(st|nd|rd|th) of 4 · (\d+:\d\d\.\d|lap \d\/2)$/.test(res[0].detail), res[0].detail);
      }
      // controls: GAS moves forward, stick steers, items fire, cutting across grass earns no progress
      const c = fakeCtx(2, { options: { track: 'ring', laps: 3, cpu: 0, items: 'on' } });
      const g = K.create(c);
      g.start();
      assert.deepStrictEqual(c.uis.p0.buttons.map((b) => b.label), ['DRIFT', 'ITEM', 'BRAKE'], 'automatic gas by default');
      const hold = K.create(fakeCtx(1, { options: { track: 'ring', laps: 3, cpu: 0, items: 'on', gas: 'hold' } }));
      hold.start();
      assert.deepStrictEqual(hold.ctx.uis.p0.buttons.map((b) => b.label), ['GAS', 'DRIFT', 'ITEM'], 'hold-to-gas option');
      while (g.phase === 'countdown') g.tick(1 / 30);
      const car = g.byId.get('p0');
      const d0 = car.dist;
      g.input('p0', { b: 'gas', p: 1 });
      for (let i = 0; i < 60; i++) { g.drive(g.byId.get('p1'), 1 / 30); g.tick(1 / 30); }
      assert(car.dist > d0 + 150, 'the kart drives itself along the track');
      g.input('p0', { b: 'brake', p: 1 });
      for (let i = 0; i < 45; i++) { g.drive(g.byId.get('p1'), 1 / 30); g.tick(1 / 30); }
      assert(car.vx * Math.cos(car.a) + car.vy * Math.sin(car.a) < 30, 'BRAKE stops the kart (then reverses)');
      g.input('p0', { b: 'brake', p: 0 });
      car.item = 'rocket';
      g.input('p0', { b: 'item', p: 1 });
      assert(!car.item && g.rockets.length === 1, 'item used');
      const before = car.dist;
      const far = g.T.S[(car.idx + Math.floor(g.T.S.length / 3)) % g.T.S.length];
      car.x = far.x; car.y = far.y; // teleport = shortcut
      g.tick(1 / 30); g.tick(1 / 30);
      assert(car.dist - before < 60, 'shortcuts do not count as progress');
      // chase view (default): stick right turns the kart clockwise, stick down brakes
      {
        const cc = fakeCtx(1, { options: { track: 'ring', laps: 3, cpu: 0 } });
        const kg = K.create(cc);
        kg.start();
        assert(kg.state().view === 'chase' && /steers/.test(cc.uis.p0.hint), 'chase view is the default');
        while (kg.phase === 'countdown') kg.tick(1 / 30);
        const kc = kg.byId.get('p0');
        for (let i = 0; i < 30; i++) kg.tick(1 / 30);
        const a0 = kc.a;
        kg.input('p0', { j: [1, 0] });
        for (let i = 0; i < 10; i++) kg.tick(1 / 30);
        assert(kc.a - a0 > 0.4, 'stick right steers right in chase view');
        kg.input('p0', { j: [0, 1] });
        for (let i = 0; i < 45; i++) kg.tick(1 / 30);
        assert(kc.vx * Math.cos(kc.a) + kc.vy * Math.sin(kc.a) < 30, 'stick down brakes');
        // fine steering: a small stick push turns far less than full lock; hands off = assist lines the kart up
        const turnWith = (x, opts) => {
          const k2 = K.create(fakeCtx(1, { options: Object.assign({ track: 'ring', cpu: 0 }, opts) }));
          k2.start();
          while (k2.phase === 'countdown') k2.tick(1 / 30);
          const c2 = k2.byId.get('p0');
          for (let i = 0; i < 30; i++) k2.tick(1 / 30);
          const a1 = c2.a;
          k2.input('p0', { j: [x, 0] });
          for (let i = 0; i < 15; i++) k2.tick(1 / 30);
          return { turned: c2.a - a1, k2, c2 };
        };
        const small = turnWith(0.35, { assist: 'off' }).turned, full = turnWith(1, { assist: 'off' }).turned;
        assert(small > 0.02 && small < full * 0.3, `small stick = fine steering (${small.toFixed(2)} vs ${full.toFixed(2)})`);
        assert(full < 2, `full lock is not twitchy (${full.toFixed(2)} rad in 0.5 s)`);
        for (const assistOpt of ['on', 'off']) {
          const { k2, c2 } = turnWith(0, { assist: assistOpt });
          const S = k2.T.S;
          c2.a += 0.4; // knocked off line, then let go of the stick
          for (let i = 0; i < 30; i++) k2.tick(1 / 30);
          const off = Math.abs(Math.atan2(Math.sin(Math.atan2(S[c2.idx].ty, S[c2.idx].tx) - c2.a), Math.cos(Math.atan2(S[c2.idx].ty, S[c2.idx].tx) - c2.a)));
          if (assistOpt === 'on') assert(off < 0.25, `assist lines the kart up with the road (${off.toFixed(2)})`);
          else assert(off > 0.2, `assist off leaves the heading alone (${off.toFixed(2)})`);
        }
        // wrong way: turn the kart round -> flagged in the state, phone hint + buzz
        {
          const ww = fakeCtx(1, { options: { track: 'ring', cpu: 0 } });
          const kw = K.create(ww);
          kw.start();
          while (kw.phase === 'countdown') kw.tick(1 / 30);
          const cw = kw.byId.get('p0');
          for (let i = 0; i < 20; i++) kw.tick(1 / 30);
          cw.a += Math.PI; cw.vx = -cw.vx; cw.vy = -cw.vy;
          for (let i = 0; i < 45; i++) kw.tick(1 / 30);
          assert(kw.state().cars[0].wrong === 1 && /WRONG WAY/.test(ww.uis.p0.hint), 'wrong way flagged on screen and phone');
          assert(ww.buzzes.some(([id, p]) => id === 'p0' && Array.isArray(p)), 'wrong way buzzes the phone');
        }
        const top = K.create(fakeCtx(1, { options: { track: 'ring', view: 'top' } }));
        assert(top.state().view === 'top' && !top.chase, 'whole-track view option');
      }
      ok('kart: tracks are clean, CPU races finish on all 3 tracks, chase steering (fine control, assist, wrong way), auto gas/brake/hold gas/items work, shortcuts earn nothing');
    }

    // ---------------- Brawl
    {
      const B = byId.fighter;
      const fctx = (n, chars, opts) => ({
        players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: '#fff', avatar: '🙂', team: i % 2, char: chars[i % chars.length] })),
        options: Object.assign({ mode: 'ffa', wins: 2, cpulvl: 'normal' }, opts),
        teams: opts && opts.mode === 'teams' ? { count: 2, names: ['Red', 'Blue'], colors: ['#f00', '#00f'] } : null,
        isConnected: () => false, // everybody is computer-controlled in the simulation
      });
      for (const [n, chars, opts] of [[2, ['blaze', 'rocky'], {}], [2, ['kiko', 'kiko'], {}], [3, ['blaze', 'rocky', 'kiko'], {}], [4, ['blaze', 'kiko'], { mode: 'teams' }]]) {
        const { res } = simulate(B, n, () => {}, 900, fctx(n, chars, opts));
        assert(/^\d round/.test(res[0].detail), res[0].detail);
      }
      const solo = simulate(B, 1, () => {}, 900, fctx(1, ['blaze']));
      assert.strictEqual(solo.res.length, 1, 'solo practice vs computer');
      // moves: a jab chain connects and scales damage, blocking takes almost nothing, super becomes available
      const c = fakeCtx(2, fctx(2, ['blaze', 'blaze']));
      c.isConnected = () => true;
      const g = B.create(c);
      g.start();
      while (g.phase !== 'fight') g.tick(1 / 30);
      const [a, b] = g.fs;
      a.x = -40; b.x = 40;
      assert.deepStrictEqual(c.uis.p0.buttons.map((x) => x.label), ['PUNCH', 'KICK', 'JUMP']);
      const press = (id, btn, frames) => { g.input(id, { b: btn, p: 1 }); for (let i = 0; i < frames; i++) g.tick(1 / 30); };
      press('p0', 'p', 5); press('p0', 'p', 5); press('p0', 'p', 20);
      assert(b.hp < b.ch.hp - 12 && a.dealt > 12, `jab chain hits (hp ${b.hp})`);
      for (let i = 0; i < 90; i++) g.tick(1 / 30);
      const hp = b.hp;
      a.x = b.x - 60;
      g.input('p1', { j: [1, 0] }); // hold away from p0 = block
      for (let i = 0; i < 3; i++) g.tick(1 / 30);
      press('p0', 'k', 20);
      assert(hp - b.hp <= 1, 'blocked kick does chip damage only');
      g.input('p1', { j: [0, 0] });
      const settle = () => { for (let i = 0; i < 60; i++) g.tick(1 / 30); a.x = -300; b.x = 300; };
      // walking forward + PUNCH is a plain jab (specials are stick UP + button)
      settle();
      g.input('p0', { j: [1, -0.2] });
      press('p0', 'p', 1);
      assert.strictEqual(a.mv, 'jab', 'forward + punch = jab, not a special');
      settle();
      g.input('p0', { j: [0.1, -1] });
      press('p0', 'p', 1);
      assert.strictEqual(a.mv, 'sp1', 'up + punch = special');
      settle();
      g.input('p0', { j: [0, 0] });
      press('p0', 'j', 2);
      assert(a.st === 'jump' && a.y > 0, 'JUMP button jumps');
      settle();
      g.input('p0', { j: [0, 1] });
      press('p0', 'j', 1);
      assert.strictEqual(a.st, 'dodge', 'down + JUMP = dodge roll');
      settle();
      g.input('p0', { j: [0, 0] });
      a.meter = 100;
      g.padUi(a);
      assert(/PUNCH \+ KICK/.test(c.uis.p0.hint), 'hint tells how to super');
      g.input('p0', { b: 'p', p: 1 }); g.tick(1 / 30); g.input('p0', { b: 'k', p: 1 }); g.tick(1 / 30);
      assert(a.mv === 'super' && a.meter === 0, 'PUNCH + KICK together = SUPER');
      const duo = B.create(fakeCtx(2, fctx(2, ['blaze', 'kiko'], { bots: 2 })));
      assert.strictEqual(duo.fs.filter((x) => x.cpu).length, 2, 'computer fighters option adds bots');
      ok('brawl: duel/3-way/2v2/solo matches finish, chains connect, blocking works, jump/dodge/specials/super controls, bots option');
    }

    // ---------------- Tower Up
    {
      const TW = byId.tower;
      const { FH, W0 } = TW._test;
      // humans drop when the floor is roughly over the tower; computer builders fill to 4
      const human = (game) => {
        for (const t of game.ts) {
          if (t.cpu) continue;
          const c = t.cur;
          if (c && c.st === 'slide' && Math.abs(c.x - game.top(t).x) < 10) game.input(t.id, { b: 'drop', p: 1 });
          if (t.pw) game.input(t.id, { b: 'power', p: 1 });
        }
      };
      for (const lvl of ['easy', 'normal', 'hard']) {
        const { res } = simulate(TW, 2, human, 400, { options: { goal: 15, cpu: 4, cpulvl: lvl, time: 180 } });
        assert(/^(Reached 15 floors|\d+ floors?)/.test(res[0].detail), res[0].detail);
      }
      // mechanics: perfect drop, overhang sliced off, miss costs a heart, power hits the tallest rival
      const c = fakeCtx(2, { options: { goal: 25, hearts: 3, wind: 'off', cpu: 0 } });
      const g = TW.create(c);
      g.start();
      assert.deepStrictEqual(c.uis.p0.buttons.map((b) => b.id), ['drop', 'power']);
      while (g.phase !== 'play') g.tick(1 / 30);
      const a = g.byId.get('p0'), b = g.byId.get('p1');
      const land = (t, x) => { t.cur.x = x; t.cur.st = 'slide'; g.input(t.id, { b: 'drop', p: 1 }); for (let i = 0; i < 40 && t.cur && t.cur.st === 'fall'; i++) g.tick(1 / 30); for (let i = 0; i < 15 && !t.cur; i++) g.tick(1 / 30); };
      land(a, 0);
      assert(a.floors.length === 1 && a.perfects === 1 && Math.abs(a.floors[0].w - W0) < 0.01, 'perfect drop keeps the full width');
      land(a, 40);
      assert(a.floors.length === 2 && Math.abs(a.floors[1].w - (W0 - 40)) < 1, `overhang sliced off (${a.floors[1].w})`);
      land(a, 400);
      assert(a.hearts === 2 && a.floors.length === 2, 'a full miss costs a heart');
      a.pw = 'shrink'; a.power = 3;
      land(b, 0);
      g.input('p0', { b: 'power', p: 1 });
      assert(b.deb.shrink === 2 && !a.pw, 'POWER hits the tallest rival');
      land(b, b.cur ? b.cur.x : 0);
      assert(g.state().towers[1].n >= 1 && FH > 0);
      ok('tower: matches finish on every computer level, perfect/slice/miss/power work');
    }

    // ---------------- computer players: every game with bots has a level option; sumo bots play
    {
      for (const id of ['sumo', 'kart', 'fighter', 'tanks', 'bombs', 'paint', 'potato', 'tower']) {
        assert(byId[id].options.some((o) => o.id === 'cpulvl' && o.choices.length === 3), `${id} has a computer level option`);
      }
      const S = byId.sumo;
      for (const lvl of ['easy', 'hard']) {
        const { res } = simulate(S, 1, () => {}, 900, { options: { wins: 2, cpu: 4, cpulvl: lvl } });
        assert(/round win/.test(res[0].detail), res[0].detail);
      }
      const c = fakeCtx(1, { options: { wins: 2, cpu: 0 } });
      const g = S.create(c);
      assert(g.ps.filter((p) => p.cpu).length === 1, 'a lone sumo player gets a computer opponent');
      ok('computer players: level option everywhere, sumo bots fill and finish rounds');
    }

    // ---------------- football ball control: the ball stays with the carrier, STEAL takes it
    {
      const F = byId.football;
      const c = fakeCtx(2, { players: [{ id: 'p0', team: 0 }, { id: 'p1', team: 1 }], teams: { count: 2, names: ['Red', 'Blue'], colors: ['#f00', '#00f'] }, options: { time: 120, keeper: 'normal' } });
      const g = F.create(c);
      g.start();
      g.phase = 'play';
      const p0 = g.byId.get('p0'), p1 = g.byId.get('p1');
      p1.x = -600; p1.y = 300;
      g.input('p0', { j: [0, 1] }); // run sideways with the ball
      for (let i = 0; i < 45; i++) g.tick(1 / 30);
      assert.strictEqual(g.ball.owner, p0, 'kick-off taker controls the ball');
      assert(Math.hypot(g.ball.x - p0.x, g.ball.y - p0.y) < 40 && p0.y > 150, 'the ball stays at the feet while running');
      g.input('p0', { j: [0, 0] });
      for (let i = 0; i < 12; i++) g.tick(1 / 30);
      assert(Math.hypot(p0.vx, p0.vy) < 40, 'letting go of the stick stops quickly (no sliding)');
      p1.x = g.ball.x + 22; p1.y = g.ball.y;
      p1.fx = -1; p1.fy = 0;
      g.input('p1', { b: 'a', p: 1 });
      assert.strictEqual(g.ball.owner, p1, 'STEAL takes the ball off the carrier');
      g.input('p1', { b: 'a', p: 0 });
      p0.x = 300; p0.y = 0; p1.x = 0; p1.y = 0; g.ball.x = 20; g.ball.y = 0;
      // p1 passes into space / to nobody: the ball rolls and stops on its own (friction)
      g.ball.owner = null; g.ball.vx = 600; g.ball.vy = 0; p1.noGrab = 1; p0.x = -600;
      for (let i = 0; i < 120; i++) g.tick(1 / 30);
      assert(Math.hypot(g.ball.vx, g.ball.vy) < 5, 'a rolling ball stops');
      ok('football ball control: dribble keeps the ball, quick stop, steal, rolling friction');
    }

    // ---------------- Tank Battle
    {
      const T = byId.tanks;
      const { MAPS, buildMap, COLS, ROWS } = T._test;
      for (const id of Object.keys(MAPS)) {
        const m = buildMap(MAPS[id]);
        assert.strictEqual(m.grid.length, COLS * ROWS);
        assert(m.spawns.length >= 6, `${id} has spawns`);
        const seen = new Set([Math.floor(m.spawns[0].y / 60) * COLS + Math.floor(m.spawns[0].x / 60)]);
        const q = [...seen];
        while (q.length) {
          const c = q.shift(), x = c % COLS, y = Math.floor(c / COLS);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, n = ny * COLS + nx;
            if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || seen.has(n) || m.grid[n] === 1) continue;
            seen.add(n); q.push(n);
          }
        }
        assert.strictEqual(seen.size, m.grid.filter((g) => g !== 1).length, `${id}: every open tile is reachable`);
      }
      let kills = 0;
      for (const [n, opts] of [[2, { mode: 'ffa', bots: 4 }], [4, { mode: 'teams', bots: 6 }], [1, { mode: 'ffa', bots: 4 }]]) {
        const ctxx = { options: Object.assign({ time: 60, map: 'random' }, opts), isConnected: () => false };
        if (opts.mode === 'teams') { ctxx.teams = { count: 2, names: ['Red', 'Blue'], colors: ['#f00', '#00f'] }; ctxx.players = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, team: i % 2 })); }
        const { res } = simulate(T, n, (game) => { kills = game.ts.reduce((s, t) => s + t.kills, 0); }, 200, ctxx);
        assert(/^\d+ kills? · \d+ deaths?/.test(res[0].detail), res[0].detail);
      }
      assert(kills > 0, 'tanks destroy each other');
      // controls: firing spawns a bullet, bullets bounce, your own bounced bullet can hit you
      const c = fakeCtx(1, { options: { time: 60, map: 'yard', bots: 0 } });
      const g = T.create(c);
      g.start();
      while (g.phase !== 'play') g.tick(1 / 30);
      const me = g.byId.get('p0');
      assert.deepStrictEqual(c.uis.p0.buttons.map((b) => b.label), ['FIRE', 'DASH', 'MINE']);
      me.x = 330; me.y = 390; me.inv = 0; // open floor
      g.input('p0', { j: [-1, 0] }); g.input('p0', { j: [0, 0] });
      g.input('p0', { b: 'fire', p: 1 });
      assert.strictEqual(g.bullets.length, 1, 'bullet fired');
      for (let i = 0; i < 120 && me.hp === 3; i++) g.tick(1 / 30);
      assert(me.hp < 3, 'own bullet bounced back and hit');
      ok('tanks: maps fully connected, bot matches finish with kills, fire/bounce/self-hit work');
    }

    // ---------------- Bomb Arena
    {
      const BA = byId.bombs;
      for (const n of [1, 2, 4]) {
        const { res } = simulate(BA, n, () => {}, 900, { options: { wins: 2, cpu: 4, bricks: 'normal' }, isConnected: () => false });
        assert(/^\d rounds? · \d+ blasts?$/.test(res[0].detail), res[0].detail);
      }
      const c = fakeCtx(2, { options: { wins: 3, cpu: 0, bricks: 'few' } });
      const g = BA.create(c);
      g.start();
      assert.deepStrictEqual(c.uis.p0.buttons.map((b) => b.label), ['BOMB']);
      while (g.phase !== 'play') g.tick(1 / 30);
      const [a, b] = g.ps;
      assert(g.grid[g.tile(a.x, a.y)] === 0 && g.grid[g.tile(b.x, b.y)] === 0, 'spawns are clear');
      g.input('p0', { b: 'bomb', p: 1 });
      g.input('p0', { b: 'bomb', p: 1 });
      assert.strictEqual(g.bombs.length, 1, 'one bomb at a time to start with');
      // walk right off the bomb (start corner is (1,1); (2,1) and (3,1) are always clear)
      g.input('p0', { j: [1, 0] });
      for (let i = 0; i < 12; i++) g.tick(1 / 30);
      g.input('p0', { j: [0, 0] });
      assert(a.x > 2, 'walked off the bomb');
      for (let i = 0; i < 90 && g.bombs.length; i++) g.tick(1 / 30);
      assert.strictEqual(g.bombs.length, 0, 'bomb exploded');
      assert(!a.alive, 'standing in your own blast line hurts');
      ok('bombs: CPU matches finish, one bomb limit, walking off bombs, blasts kill');
    }

    // ---------------- Paint Turf
    {
      const PT = byId.paint;
      const teamsCtx = (n) => ({ players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: '#fff', team: i % 2 })), options: { mode: 'teams', time: 60, cpu: 4 }, isConnected: () => false, teams: { names: PT.teams.names, colors: PT.teams.colors } });
      for (const extra of [{ options: { time: 60, cpu: 4 }, isConnected: () => false }, teamsCtx]) {
        for (const n of [1, 2, 4]) {
          const { res } = simulate(PT, n, () => {}, 200, extra);
          if (typeof extra === 'function') assert(/team \d/.test(res[0].detail), res[0].detail);
          assert(/% painted · \d+ splats?$/.test(res[0].detail), res[0].detail);
        }
      }
      const c = fakeCtx(2, { options: { time: 60, cpu: 0 } });
      const g = PT.create(c);
      g.start();
      assert.deepStrictEqual(c.uis.p0.buttons.map((b) => b.label), ['SPLAT', 'DASH']);
      while (g.phase !== 'play') g.tick(1 / 30);
      const before = g.shares()[0] || 0;
      g.input('p0', { j: [0, -1] });
      for (let i = 0; i < 45; i++) g.tick(1 / 30);
      assert((g.shares()[0] || 0) > before + 0.5, 'running paints the floor');
      const [a, b] = g.ps;
      a.x = 200; a.y = 700; a.fx = 1; a.fy = 0; b.x = 460; b.y = 700; b.vx = b.vy = 0;
      g.input('p1', { j: [0, 0] });
      g.input('p0', { j: [0, 0] });
      g.input('p0', { b: 'splat', p: 1 });
      for (let i = 0; i < 20; i++) g.tick(1 / 30);
      assert(b.stunT > 0, 'a paint bomb splats whoever it lands on');
      assert.strictEqual(g.grid[g.cellOf(460, 700)], 0, 'and paints their spot');
      ok('paint: FFA + team matches finish, rolling paints, paint bombs splat');
    }

    // ---------------- Hot Potato
    {
      const HP = byId.potato;
      for (const n of [1, 2, 4, 6]) {
        const { res } = simulate(HP, n, () => {}, 400, { options: { cpu: 4, fuse: 'short' }, isConnected: () => false });
        assert(res.filter((r) => r.detail.startsWith('Survivor')).length <= 1, 'one survivor at most');
      }
      const c = fakeCtx(3, { options: { cpu: 0, fuse: 'normal' } });
      const g = HP.create(c);
      g.start();
      while (g.phase !== 'play') g.tick(1 / 30);
      const [a, b, d] = g.ps;
      g.holder = a; a.from = null;
      a.x = 300; a.y = 600; b.x = 300 + 2 * 20 + 2; b.y = 600; d.x = 1100; d.y = 100;
      g.tick(1 / 30);
      assert.strictEqual(g.holder, b, 'touching passes the bomb');
      for (let i = 0; i < 40; i++) g.tick(1 / 30);
      assert.strictEqual(g.holder, b, 'no instant pass-back to the giver');
      // a throw that misses comes back to the thrower
      b.x = 640; b.y = 650; b.fx = -1; b.fy = 0; a.x = 1200; a.y = 100;
      g.input('p1', { b: 'throw', p: 1 });
      assert.strictEqual(g.holder, null, 'thrown');
      for (let i = 0; i < 90 && !g.holder; i++) g.tick(1 / 30);
      assert.strictEqual(g.holder, b, 'a missed throw flies back');
      g.fuse = 0.01;
      g.tick(1 / 30);
      assert(!b.alive && g.phase === 'boom', 'the holder explodes when the fuse runs out');
      ok('potato: games finish with one survivor, tag, no pass-back, boomerang throw, boom');
    }

    // ---------------- Air Hockey
    {
      const AH = byId.hockey;
      for (const n of [1, 2, 3, 4]) {
        // humans = puck chasers that smash when close (scrappy, like real players: goals happen)
        const chase = (g) => {
          for (const m of g.ms) {
            if (m.cpu) continue;
            const dx = g.puck.x + (m.side === 0 ? -30 : 30) - m.x, dy = g.puck.y + (Math.random() - 0.5) * 40 - m.y, d = Math.hypot(dx, dy) || 1;
            g.input(m.id, { j: [dx / d, dy / d] });
            if (d < 110 && Math.random() < 0.1) g.input(m.id, { b: 'smash', p: 1 });
          }
        };
        const { res } = simulate(AH, n, chase, 900, { options: { goals: 5, time: 120, cpu: 'normal' } });
        assert(/^(Won|Lost) \d+-\d+ · \d+ goals?$/.test(res[0].detail), res[0].detail);
      }
      const c = fakeCtx(3, { options: { goals: 7, time: 120 } });
      const g = AH.create(c);
      g.start();
      assert.strictEqual(g.ms.length, 4, '3 players get a computer partner: 2v2');
      assert.deepStrictEqual(g.ms.map((m) => m.side).sort().join(''), '0011');
      while (g.phase !== 'play') g.tick(1 / 30);
      const me = g.byId.get('p0');
      g.input('p0', { j: [1, 0] });
      for (let i = 0; i < 90; i++) g.tick(1 / 30);
      assert(me.x <= 600 - g.ms[0].r + 1e-6, 'a mallet stays in its own half');
      // shoot straight into the right goal
      for (const m of g.ms) { m.x = m.side === 0 ? 100 : 1100; m.y = 80; m.vx = m.vy = 0; m.jx = m.jy = 0; }
      c.isConnected = () => true;
      Object.assign(g.puck, { x: 1000, y: 340, vx: 1200, vy: 0 });
      for (let i = 0; i < 30 && g.phase === 'play'; i++) g.tick(1 / 30);
      assert.strictEqual(g.score[0], 1, 'puck in the right goal = point for the left side');
      for (let i = 0; i < 300 && g.phase !== 'play'; i++) g.tick(1 / 30);
      g.score = [2, 2];
      g.clock = 0.01;
      g.tick(1 / 30);
      assert(g.golden, 'tied at full time = golden goal');
      ok('hockey: 1v1/2v2 with computer fill, own half, goals, golden goal');
    }

    const easy = rate('easy'), hard = rate('hard');
    assert(easy > hard + 0.12 && hard > 0.05 && easy < 0.9, `keeper rates easy ${easy} hard ${hard}`);
    ok(`football keepers: easy concedes ${Math.round(easy * 100)}%, hard ${Math.round(hard * 100)}% of shots`);
  }
}

// ---------------------------------------------------------------- integration
function connect(url) {
  return new Promise((resolve) => {
    const s = ioc(url, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => resolve(s));
  });
}
const emit = (s, ev, ...args) => new Promise((resolve) => s.emit(ev, ...args, resolve));
const waitFor = (s, ev, pred, ms = 20000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { s.off(ev, h); reject(new Error(`timeout waiting for ${ev}`)); }, ms);
  function h(data) { if (!pred || pred(data)) { clearTimeout(timer); s.off(ev, h); resolve(data); } }
  s.on(ev, h);
});

async function integration() {
  console.log('Live server');
  const { server } = require('../server');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;

  // http endpoints
  const info = await (await fetch(url + '/api/info')).json();
  assert(Array.isArray(info.lan));
  const gl = await (await fetch(url + '/api/games')).json();
  assert.strictEqual(gl.length, GAMES.length);
  const qr = await fetch(url + '/qr.svg?text=' + encodeURIComponent('http://192.168.1.5:3000/play?room=ABCD'));
  assert.strictEqual(qr.status, 200);
  assert((await qr.text()).includes('<svg'));
  assert.strictEqual((await fetch(url + '/qr.svg?text=javascript:alert(1)')).status, 400);
  for (const p of ['/', '/host', '/play']) assert.strictEqual((await fetch(url + p)).status, 200, p);
  ok('pages, /api/info, /api/games and QR endpoint respond');

  // host + players
  const host = await connect(url);
  const created = await emit(host, 'host:create');
  assert(created.ok && /^[A-Z]{4}$/.test(created.code));
  const code = created.code;
  const hostLobby = [];
  host.on('lobby', (l) => hostLobby.push(l));

  const A = await connect(url);
  const B = await connect(url);
  const C = await connect(url);
  const ja = await emit(A, 'player:join', { code, name: 'Alice' });
  const jb = await emit(B, 'player:join', { code: code.toLowerCase(), name: 'Alice' }); // duplicate name, lowercase code
  const jc = await emit(C, 'player:join', { code, name: '<b>Cy</b>' });
  assert(ja.ok && jb.ok && jc.ok);
  assert.notStrictEqual(ja.name, jb.name, 'duplicate names get de-duplicated');
  assert(!/[<>]/.test(jc.name), 'angle brackets stripped from names');
  const bad = await emit(A, 'player:join', { code: 'ZZZZ', name: 'x' });
  assert(!bad.ok);
  ok('join works (case-insensitive code, name de-dupe + sanitising, bad code rejected)');

  await new Promise((r) => setTimeout(r, 100));
  const lobby = hostLobby[hostLobby.length - 1];
  assert.strictEqual(lobby.players.length, 3);
  assert.strictEqual(lobby.players.filter((p) => p.vip).length, 1);
  assert.strictEqual(lobby.vipId, ja.id, 'first joiner is VIP');
  ok('host sees 3 players, first joiner is VIP');

  // non-VIP cannot start
  const denied = await emit(B, 'player:start', { game: 'snake' });
  assert(!denied.ok);
  // sumo needs 2 players: fine with 3. VIP starts snake
  const uiMsgs = { A: [], B: [] };
  A.on('ui', (u) => uiMsgs.A.push(u));
  B.on('ui', (u) => uiMsgs.B.push(u));
  const setupSeen = waitFor(host, 'setup');
  const aSetup = waitFor(A, 'ui', (u) => u.mode === 'setup');
  const sres = await emit(A, 'player:start', { game: 'snake' });
  assert(sres.ok, JSON.stringify(sres));
  const su = await setupSeen;
  assert.strictEqual(su.game.id, 'snake');
  assert(su.howTo.length && su.options.length);
  const aSu = await aSetup;
  assert(aSu.vip && aSu.mine.ready === false);
  ok('VIP picks a game -> setup screen on host and phones');

  const deniedOpt = await emit(B, 'player:option', { id: 'time', v: 90 });
  assert(!deniedOpt.ok, 'non-VIP cannot change options');
  const badOpt = await emit(A, 'player:option', { id: 'time', v: 12345 });
  assert(!badOpt.ok, 'invalid option value rejected');
  const optUpd = waitFor(host, 'setup', (x) => x.options[0].value === 90);
  const okOpt = await emit(A, 'player:option', { id: 'time', v: 90 });
  assert(okOpt.ok);
  await optUpd;
  ok('VIP changes options, others cannot, bad values rejected');

  const started = waitFor(host, 'game:start');
  const firstState = waitFor(host, 'state');
  A.emit('player:setup', { ready: true });
  B.emit('player:setup', { ready: true });
  const twoReady = await waitFor(host, 'setup', (x) => x.readyCount === 2);
  assert.strictEqual(twoReady.total, 3, 'not started until everyone is ready');
  C.emit('player:setup', { ready: true });
  const meta = await started;
  assert.strictEqual(meta.options.time, 90, 'chosen option reaches the game');
  assert.strictEqual(meta.id, 'snake');
  assert.strictEqual(meta.players.length, 3);
  const st0 = await firstState;
  assert.strictEqual(st0.snakes.length, 3);
  await new Promise((r) => setTimeout(r, 150));
  assert(uiMsgs.A.some((u) => u.mode === 'dpad'), 'players get the d-pad controller');
  ok('game auto-starts when everyone is READY; phones get d-pad');

  // late joiner gets waiting screen and a reconnect restores controller
  const D = await connect(url);
  const dUi = [];
  D.on('ui', (u) => dUi.push(u));
  const jd = await emit(D, 'player:join', { code, name: 'Late' });
  assert(jd.ok);
  await new Promise((r) => setTimeout(r, 150));
  assert(dUi.some((u) => u.mode === 'wait'), 'late joiner waits');
  ok('late joiner sees a waiting screen');

  // rejoin with token on a fresh socket (phone refreshed)
  const B2 = await connect(url);
  const replaced = waitFor(B, 'replaced');
  const b2ui = [];
  B2.on('ui', (u) => b2ui.push(u));
  const rj = await emit(B2, 'player:rejoin', { code, token: jb.token });
  assert(rj.ok && rj.id === jb.id);
  await replaced;
  await new Promise((r) => setTimeout(r, 150));
  assert(b2ui.some((u) => u.mode === 'dpad'), 'rejoined phone gets its controller back');
  const badRj = await emit(B2, 'player:rejoin', { code, token: 'nope' });
  assert(!badRj.ok);
  ok('rejoin restores controller, replaces old socket, rejects bad token');

  // everyone drives into a wall, game ends -> results
  for (const [s, d] of [[A, 'up'], [B2, 'down'], [C, 'left']]) s.emit('player:input', { d });
  const results = await waitFor(host, 'results', null, 30000);
  assert.strictEqual(results.gameId, 'snake');
  assert.strictEqual(results.rows.length, 3);
  assert.deepStrictEqual(results.rows.map((r) => r.gain), [10, 7, 5]);
  const total = results.totals.reduce((a, p) => a + p.score, 0);
  assert.strictEqual(total, 22);
  ok('snake ends, results ranked, party points awarded (10/7/5)');

  // VIP -> lobby -> quiz, bots answer all 10 questions via phones
  const answerBot = (sock) => sock.on('ui', (u) => { if (u.mode === 'answers') setTimeout(() => sock.emit('player:input', { a: 1 }), 20); });
  [A, B2, C, D].forEach(answerBot);
  const lobbyAgain = waitFor(host, 'lobby', (l) => l.phase === 'lobby');
  await emit(A, 'player:lobby');
  await lobbyAgain;
  const quizResults = waitFor(host, 'results', null, 60000);
  const qr2 = await emit(A, 'player:start', { game: 'quiz' });
  assert(qr2.ok);
  assert((await emit(A, 'player:option', { id: 'count', v: 5 })).ok);
  const go = await emit(A, 'player:go');
  assert(go.ok, 'VIP can force-start without everyone ready');
  const qres = await quizResults;
  assert.strictEqual(qres.gameId, 'quiz');
  assert.strictEqual(qres.rows.length, 4); // A, B, C and the late joiner D
  ok('quiz (5 questions) runs end-to-end; VIP "Start now" works');

  const againStart = waitFor(host, 'game:start');
  let sawSetup = false;
  const noSetup = () => { sawSetup = true; };
  host.on('setup', noSetup);
  const ag = await emit(host, 'host:again');
  assert(ag.ok);
  assert.strictEqual((await againStart).id, 'quiz');
  host.off('setup', noSetup);
  assert(!sawSetup, 'play again skips the setup screen');
  ok('"Play again" restarts with the same settings, skipping setup');

  // host-driven: play again + sumo with host:start after going to menu
  await emit(host, 'host:lobby');
  const sumoSetup = waitFor(host, 'setup', (x) => x.game.id === 'sumo');
  const r3 = await emit(host, 'host:start', { game: 'sumo' });
  assert(r3.ok);
  const ss = await sumoSetup;
  assert.strictEqual(ss.teams, null, 'teams hidden in free-for-all');
  assert.strictEqual(ss.characters.length, 3);
  const teamsOn = waitFor(host, 'setup', (x) => !!x.teams);
  assert((await emit(host, 'host:option', { id: 'mode', v: 'teams' })).ok);
  const ts1 = await teamsOn;
  const counts = [0, 1].map((t) => ts1.players.filter((p) => p.team === t).length);
  assert.deepStrictEqual(counts, [2, 2], 'players auto-balanced into teams');
  // everyone piles onto Red; launch must still fill Blue
  for (const s of [A, B2, D]) s.emit('player:setup', { team: 0 });
  A.emit('player:setup', { char: 'tank' });
  A.emit('player:setup', { char: 'not-a-char' });
  B2.emit('player:setup', { team: 7 });
  await waitFor(host, 'setup', (x) => x.players.filter((p) => p.team === 0).length >= 3);
  const sumoMeta = waitFor(host, 'game:start');
  const aPad = waitFor(A, 'ui', (u) => u.mode === 'pad');
  assert((await emit(host, 'host:go')).ok);
  const sm = await sumoMeta;
  assert.strictEqual(sm.id, 'sumo');
  assert(sm.teams && sm.teams.names[1] === 'Blue');
  const tcount = [0, 1].map((t) => sm.players.filter((p) => p.team === t).length);
  assert(tcount[0] > 0 && tcount[1] > 0, 'no empty team at launch');
  assert.strictEqual(sm.players.find((p) => p.id === ja.id).char, 'tank', 'character pick kept, bad pick ignored');
  const pad = await aPad;
  assert(pad.stick && pad.landscape && pad.buttons[0].id === 'dash');
  ok('sumo setup: teams toggle, auto-balance, character pick, no empty team; phones get the pad');

  const cd = waitFor(A, 'pad:cd');
  const firstPlay = await waitFor(host, 'state', (s) => s.phase === 'play', 8000);
  A.emit('player:input', { j: [1, 0] });
  B2.emit('player:input', { j: [-1, 0] });
  A.emit('player:input', { b: 'dash', p: 1 });
  A.emit('player:input', { b: 'dash', p: 0 });
  const cdMsg = await cd;
  assert(cdMsg.b === 'dash' && cdMsg.s > 0, 'cooldown ring message');
  assert(firstPlay.players.length === 4 && firstPlay.teamWins);
  ok('pad press/release works; dash cooldown pushed to the phone');

  // host disconnect pauses & resume restores the game screen
  const hostId1 = host.id;
  host.close();
  await new Promise((r) => setTimeout(r, 200));
  const host2 = await connect(url);
  const resumeMeta = waitFor(host2, 'game:start');
  const rr = await emit(host2, 'host:resume', { code });
  assert(rr.ok);
  assert.strictEqual((await resumeMeta).id, 'sumo');
  ok('host page reload resumes the running game');

  // kick
  const kicked = waitFor(C, 'kicked');
  const lobbyState = await new Promise((resolve) => {
    host2.once('lobby', resolve);
    host2.emit('host:kick', { id: jc.id });
  });
  await kicked;
  assert(!lobbyState.players.find((p) => p.id === jc.id));
  ok('host can remove a player');

  // football room rules: 2 or 4 players only, even teams
  {
    await emit(host2, 'host:lobby');
    const setup3 = waitFor(host2, 'setup', (s) => s.game.id === 'football');
    assert((await emit(host2, 'host:start', { game: 'football' })).ok);
    const s3 = await setup3;
    assert(/needs 2 or 4 players/.test(s3.blocked || ''), 'three players are blocked: ' + s3.blocked);
    const go3 = await emit(host2, 'host:go');
    assert(!go3.ok && /2 or 4/.test(go3.error));
    const lobbyCard = (await new Promise((r) => { host2.once('lobby', r); host2.emit('host:option', { id: 'time', v: 120 }); })).games.find((x) => x.id === 'football');
    assert(!lobbyCard.ok && lobbyCard.need === 'Needs 2 or 4 players');

    const E = await connect(url);
    const je = await emit(E, 'player:join', { code, name: 'Eve' });
    assert(je.ok);
    for (const s of [A, B2, D]) s.emit('player:setup', { team: 0 });
    E.emit('player:setup', { team: 1 });
    const uneven = await waitFor(host2, 'setup', (s) => s.players.length === 4 && /Teams must be even/.test(s.blocked || ''));
    assert(/Red 3 · Blue 1/.test(uneven.blocked));
    for (const s of [A, B2, D, E]) s.emit('player:setup', { ready: true });
    await new Promise((r) => setTimeout(r, 200));
    assert(!(await emit(host2, 'host:go')).ok, 'uneven teams cannot start');
    const aPadF = waitFor(A, 'ui', (u) => u.mode === 'pad');
    const started = waitFor(host2, 'game:start');
    D.emit('player:setup', { team: 1 }); // now 2 v 2, everyone ready -> starts
    assert.strictEqual((await started).id, 'football');
    const padF = await aPadF;
    assert(['SHOOT', 'TACKLE'].includes(padF.buttons[0].label) && padF.buttons[2].id === 'sprint');
    ok('football: 3 players blocked, uneven teams blocked, 2v2 starts with possession buttons');
    await emit(host2, 'host:lobby');
    E.close();
  }

  // input flooding does not crash anything
  for (let i = 0; i < 2000; i++) A.emit('player:input', { j: [Math.random(), Math.random()] });
  A.emit('player:input', 'garbage');
  A.emit('player:input', { d: { evil: true } });
  await new Promise((r) => setTimeout(r, 300));
  assert((await fetch(url + '/healthz')).ok);
  ok('input flood + garbage payloads handled');

  [A, B2, D, host2].forEach((s) => s.close());
  server.close();
  const { rooms } = require('../server');
  clearInterval(rooms.sweeper);
}

(async () => {
  try {
    unitTests();
    await integration();
    console.log(`\nAll ${passed} checks passed.`);
    process.exit(0);
  } catch (e) {
    console.error('\nTEST FAILED:', e);
    process.exit(1);
  }
})();
