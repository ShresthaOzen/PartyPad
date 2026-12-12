'use strict';
/**
 * Rooms, players and the game loop.
 *
 * Model (like AirConsole): the "host" is a big screen showing the game, each
 * "player" is a phone used as a controller. All game logic runs here on the
 * server, so the host screen only draws what it is told and phones only send input.
 *
 * Room phases:  lobby -> setup -> playing -> results -> (again: playing | menu: lobby)
 *   setup   = how-to card, team / character pick, game options, everyone taps READY
 */
const crypto = require('crypto');
const GAMES = require('./games');

const COLORS = ['#ff5d73', '#4dabf7', '#51cf66', '#ffd43b', '#b57bff', '#ff9f43', '#2fd9d0', '#ff8ad8'];
const AVATARS = ['🦊', '🐼', '🐸', '🐙', '🦄', '🐯', '🐵', '🐧'];
const POINTS = [10, 7, 5, 3, 2, 1, 1, 1]; // party points by finishing place
const MAX_PLAYERS = 8;
const MAX_ROOMS = 100;
const TICK_MS = 33;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I / O

function cleanName(s) {
  return String(s || '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12);
}

/** Are teams switched on for this game with these options? */
function teamsActive(def, opts) {
  return !!(def.teams && (!def.teams.when || def.teams.when(opts || {})));
}

const orList = (a) => (a.length === 1 ? String(a[0]) : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`);

/**
 * Can this game start with n connected players? null = yes, otherwise a short reason.
 * Games may list exact allowed counts: `counts: [2, 4]` (players beyond `max` sit out, as before).
 */
function countProblem(def, n) {
  if (n < def.min) return `${def.name} needs at least ${def.min} player${def.min > 1 ? 's' : ''}.`;
  if (def.counts && !def.counts.includes(Math.min(n, def.max))) return `${def.name} needs ${orList(def.counts)} players.`;
  return null;
}

class Room {
  constructor(mgr, code) {
    this.mgr = mgr;
    this.io = mgr.io;
    this.code = code;
    this.players = new Map(); // id -> player
    this.hostSocket = null;
    this.hostLastSeen = Date.now();
    this.phase = 'lobby'; // lobby | setup | playing | results
    this.game = null;
    this.gameDef = null;
    this.lastGameId = null;
    this.vipId = null;
    this.timer = null;
    this.lastTick = 0;
    this.uiCache = new Map();
    this.partInfo = [];
    this.participants = new Set();
    this.lastResults = null;
    this.setup = null; // { def, opts, picks: Map(pid -> {team, char, ready}) }
    this.lastSetup = null; // kept so "Play again" can skip the setup screen
    this.savedOpts = {}; // gameId -> options chosen last time
    this.savedPicks = new Map(); // `${gameId}:${pid}` -> { team, char }
  }

  // ---------- helpers ----------
  hostEmit(ev, data) {
    if (this.hostSocket) this.io.to(this.hostSocket).emit(ev, data);
  }
  playerEmit(id, ev, data) {
    const p = this.players.get(id);
    if (p && p.socketId) this.io.to(p.socketId).emit(ev, data);
  }
  connectedPlayers() {
    return [...this.players.values()].filter((p) => p.socketId);
  }
  publicPlayers() {
    return [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, color: p.color, avatar: p.avatar,
      connected: !!p.socketId, score: p.score, vip: p.id === this.vipId,
    }));
  }
  gameList() {
    const n = this.connectedPlayers().length;
    return GAMES.map((g) => {
      const problem = countProblem(g, n);
      return {
        id: g.id, name: g.name, icon: g.icon, desc: g.desc, controls: g.controls,
        min: g.min, max: g.max, counts: g.counts || null, ok: !problem,
        need: problem ? (g.counts ? `Needs ${orList(g.counts)} players` : `Needs ${g.min}+ players`) : null,
      };
    });
  }
  lobbySnapshot() {
    return {
      code: this.code,
      phase: this.phase,
      vipId: this.vipId,
      players: this.publicPlayers(),
      games: this.gameList(),
      lastGameId: this.lastGameId,
    };
  }
  decorate(pid, payload) {
    const p = this.players.get(pid);
    const me = p ? { name: p.name, color: p.color, avatar: p.avatar, vip: pid === this.vipId, score: p.score } : null;
    return Object.assign({ me }, payload);
  }
  sendUi(pid, payload) {
    this.playerEmit(pid, 'ui', this.decorate(pid, payload));
  }
  vipName() {
    const v = this.players.get(this.vipId);
    return v ? v.name : '';
  }

  // ---------- players ----------
  ensureVip() {
    const cur = this.players.get(this.vipId);
    if (cur && cur.socketId) return false;
    const next = this.connectedPlayers()[0];
    if (!next) return false;
    this.vipId = next.id;
    return true;
  }

  addPlayer(rawName, socket) {
    if (this.players.size >= MAX_PLAYERS) {
      // free up the slot of someone who left long ago
      const stale = [...this.players.values()].find((p) => !p.socketId && Date.now() - p.lastSeen > 60000);
      if (stale) this.players.delete(stale.id);
      else return { ok: false, error: 'This room is full (8 players max).' };
    }
    let name = cleanName(rawName) || `Player ${this.players.size + 1}`;
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      let i = 2;
      while (taken.has(`${name} ${i}`.toLowerCase())) i++;
      name = `${name.slice(0, 9)} ${i}`;
    }
    const usedColors = new Set([...this.players.values()].map((p) => p.colorIdx));
    let ci = 0;
    while (usedColors.has(ci) && ci < COLORS.length) ci++;
    const player = {
      id: crypto.randomBytes(6).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      name, colorIdx: ci,
      color: COLORS[ci % COLORS.length],
      avatar: AVATARS[ci % AVATARS.length],
      socketId: socket.id,
      lastSeen: Date.now(),
      score: 0,
    };
    this.players.set(player.id, player);
    socket.data = { role: 'player', code: this.code, pid: player.id };
    this.ensureVip();
    if (this.phase === 'setup') this.ensurePick(player.id);
    this.pushAll();
    return { ok: true, id: player.id, token: player.token, code: this.code, name: player.name };
  }

  findByToken(token) {
    if (!token) return null;
    return [...this.players.values()].find((x) => x.token === token) || null;
  }

  rejoin(token, socket) {
    const p = this.findByToken(token);
    if (!p) return { ok: false, error: 'Your seat is gone. Join again.' };
    if (p.socketId && p.socketId !== socket.id) {
      const old = this.io.sockets.sockets.get(p.socketId);
      if (old) {
        old.data = {};
        old.emit('replaced');
      }
    }
    p.socketId = socket.id;
    p.lastSeen = Date.now();
    socket.data = { role: 'player', code: this.code, pid: p.id };
    this.ensureVip();
    if (this.phase === 'setup') this.ensurePick(p.id);
    this.pushAll();
    return { ok: true, id: p.id, token: p.token, code: this.code, name: p.name };
  }

  playerDisconnected(socketId) {
    const p = [...this.players.values()].find((x) => x.socketId === socketId);
    if (!p) return;
    p.socketId = null;
    p.lastSeen = Date.now();
    this.ensureVip();
    this.pushAll();
    if (this.phase === 'setup') this.maybeAutoStart();
  }

  removePlayer(id, reason) {
    const p = this.players.get(id);
    if (!p) return;
    if (p.socketId) {
      const s = this.io.sockets.sockets.get(p.socketId);
      if (s) {
        s.emit(reason === 'kick' ? 'kicked' : 'left');
        s.data = {};
      }
    }
    this.players.delete(id);
    if (this.setup) this.setup.picks.delete(id);
    if (this.vipId === id) this.vipId = null;
    this.ensureVip();
    this.pushAll();
    if (this.phase === 'setup') this.maybeAutoStart();
  }

  // ---------- host ----------
  attachHost(socket) {
    if (this.hostSocket && this.hostSocket !== socket.id) {
      const old = this.io.sockets.sockets.get(this.hostSocket);
      if (old) {
        old.data = {};
        old.emit('replaced');
      }
    }
    this.hostSocket = socket.id;
    this.hostLastSeen = Date.now();
    socket.data = { role: 'host', code: this.code };
    for (const p of this.players.values()) this.playerEmit(p.id, 'host:status', { connected: true });
    this.syncHost();
  }

  hostDisconnected(socketId) {
    if (this.hostSocket !== socketId) return;
    this.hostSocket = null;
    this.hostLastSeen = Date.now();
    for (const p of this.players.values()) this.playerEmit(p.id, 'host:status', { connected: false });
  }

  syncHost() {
    this.hostEmit('lobby', this.lobbySnapshot());
    if (this.phase === 'setup' && this.setup) {
      this.hostEmit('setup', this.setupSnapshot());
    } else if (this.phase === 'playing' && this.game) {
      this.hostEmit('game:start', this.gameMeta());
      this.hostEmit('state', this.game.state());
    } else if (this.phase === 'results' && this.lastResults) {
      this.hostEmit('results', this.resultsPayload());
    }
  }

  gameMeta() {
    return {
      id: this.gameDef.id, name: this.gameDef.name, icon: this.gameDef.icon,
      players: this.partInfo,
      teams: this.partTeams,
      characters: this.gameDef.characters || null,
      options: this.partOpts,
    };
  }

  resultsPayload() {
    return Object.assign({}, this.lastResults, { totals: this.publicPlayers() });
  }

  // ---------- pushing state ----------
  pushAll() {
    this.hostEmit('lobby', this.lobbySnapshot());
    if (this.phase === 'setup' && this.setup) this.hostEmit('setup', this.setupSnapshot());
    for (const p of this.players.values()) this.pushPlayerUi(p);
  }
  // kept for older call sites
  pushLobby() {
    this.pushAll();
  }

  pushPlayerUi(p) {
    if (!p.socketId) return;
    if (this.phase === 'lobby') {
      this.sendUi(p.id, {
        mode: 'lobby',
        vip: p.id === this.vipId,
        vipName: this.vipName(),
        games: this.gameList(),
        players: this.publicPlayers().filter((x) => x.connected),
      });
    } else if (this.phase === 'setup' && this.setup) {
      const snap = this.setupSnapshot();
      const mine = this.setup.picks.get(p.id) || {};
      this.sendUi(p.id, Object.assign(snap, {
        mode: 'setup',
        vip: p.id === this.vipId,
        vipName: this.vipName(),
        mine: { team: mine.team, char: mine.char, ready: !!mine.ready },
      }));
    } else if (this.phase === 'results' && this.lastResults) {
      const row = this.lastResults.rows.find((r) => r.id === p.id);
      this.sendUi(p.id, {
        mode: 'results',
        vip: p.id === this.vipId,
        vipName: this.vipName(),
        gameName: this.lastResults.gameName,
        rank: row ? row.rank : null,
        of: this.lastResults.rows.length,
        gain: row ? row.gain : 0,
        detail: row ? row.detail : '',
        total: p.score,
        canAgain: !!this.lastSetup,
      });
    } else if (this.phase === 'playing') {
      const cached = this.uiCache.get(p.id);
      if (this.participants.has(p.id) && cached) this.sendUi(p.id, cached);
      else this.sendUi(p.id, { mode: 'wait', emoji: '⏳', title: 'Game in progress', msg: 'You will join the next one!' });
    }
  }

  // ---------- setup (pre-game) ----------
  openSetup(gameId, reply) {
    if (this.phase === 'playing') return reply({ ok: false, error: 'A game is already running.' });
    const def = GAMES.find((g) => g.id === gameId);
    if (!def) return reply({ ok: false, error: 'Unknown game.' });
    const n = this.connectedPlayers().length;
    if (n < def.min) return reply({ ok: false, error: `${def.name} needs at least ${def.min} player${def.min > 1 ? 's' : ''}.` });
    const saved = this.savedOpts[def.id] || {};
    const opts = {};
    for (const o of def.options || []) {
      opts[o.id] = o.choices.some((c) => c.v === saved[o.id]) ? saved[o.id] : o.def;
    }
    this.setup = { def, opts, picks: new Map() };
    this.phase = 'setup';
    for (const p of this.connectedPlayers()) this.ensurePick(p.id);
    this.pushAll();
    reply({ ok: true });
  }

  ensurePick(pid) {
    const s = this.setup;
    if (!s) return null;
    if (s.picks.has(pid)) return s.picks.get(pid);
    const prev = this.savedPicks.get(`${s.def.id}:${pid}`) || {};
    const pick = { team: null, char: null, ready: false };
    if (s.def.teams) {
      const count = s.def.teams.count;
      if (Number.isInteger(prev.team) && prev.team >= 0 && prev.team < count) pick.team = prev.team;
      else {
        const sizes = new Array(count).fill(0);
        for (const q of s.picks.values()) if (q.team !== null) sizes[q.team]++;
        pick.team = sizes.indexOf(Math.min(...sizes));
      }
    }
    if (s.def.characters && s.def.characters.length) {
      const chars = s.def.characters;
      pick.char = chars.some((c) => c.id === prev.char) ? prev.char : chars[s.picks.size % chars.length].id;
    }
    s.picks.set(pid, pick);
    return pick;
  }

  setupPick(pid, data) {
    if (this.phase !== 'setup' || !this.setup || !data || typeof data !== 'object') return;
    if (!this.players.get(pid)) return;
    const s = this.setup;
    const pick = this.ensurePick(pid);
    if ('team' in data && s.def.teams) {
      const t = Number(data.team);
      if (Number.isInteger(t) && t >= 0 && t < s.def.teams.count) pick.team = t;
    }
    if ('char' in data && s.def.characters) {
      const c = String(data.char);
      if (s.def.characters.some((x) => x.id === c)) pick.char = c;
    }
    if ('ready' in data) pick.ready = !!data.ready;
    this.savedPicks.set(`${s.def.id}:${pid}`, { team: pick.team, char: pick.char });
    this.pushAll();
    this.maybeAutoStart();
  }

  setOption(id, value) {
    if (this.phase !== 'setup' || !this.setup) return false;
    const s = this.setup;
    const o = (s.def.options || []).find((x) => x.id === id);
    if (!o) return false;
    const choice = o.choices.find((c) => String(c.v) === String(value));
    if (!choice) return false;
    s.opts[id] = choice.v;
    this.savedOpts[s.def.id] = Object.assign({}, s.opts);
    this.pushAll();
    return true;
  }

  maybeAutoStart() {
    if (this.phase !== 'setup' || !this.setup) return;
    const conn = this.connectedPlayers();
    if (this.setupProblem()) return; // shown on the setup screens; READY waits until it's fixed
    if (conn.every((p) => (this.setup.picks.get(p.id) || {}).ready)) this.launch(() => {});
  }

  /**
   * Why the set-up game can't start right now (null = it can):
   * wrong number of players, or uneven teams for games with `teams.balanced`.
   */
  setupProblem() {
    const s = this.setup;
    if (!s) return null;
    const def = s.def;
    const parts = this.connectedPlayers().slice(0, def.max);
    const cp = countProblem(def, this.connectedPlayers().length);
    if (cp) return cp;
    if (teamsActive(def, s.opts) && def.teams.balanced) {
      const sizes = new Array(def.teams.count).fill(0);
      for (const p of parts) {
        const t = (s.picks.get(p.id) || {}).team;
        if (Number.isInteger(t)) sizes[t]++;
      }
      if (Math.max(...sizes) !== Math.min(...sizes)) {
        return `Teams must be even (${def.teams.names.map((nm, i) => `${nm} ${sizes[i]}`).join(' · ')}).`;
      }
    }
    return null;
  }

  setupSnapshot() {
    const s = this.setup;
    const def = s.def;
    const teamsOn = teamsActive(def, s.opts);
    const players = this.connectedPlayers().map((p) => {
      const pk = s.picks.get(p.id) || {};
      return {
        id: p.id, name: p.name, color: p.color, avatar: p.avatar, vip: p.id === this.vipId,
        team: teamsOn ? pk.team : null, char: pk.char || null, ready: !!pk.ready,
      };
    });
    return {
      game: { id: def.id, name: def.name, icon: def.icon, desc: def.desc, min: def.min, max: def.max },
      howTo: def.howTo || [],
      controls: def.controlsHelp || [],
      teams: teamsOn ? { count: def.teams.count, names: def.teams.names, colors: def.teams.colors } : null,
      characters: def.characters || null,
      options: (def.options || []).map((o) => ({ id: o.id, label: o.label, choices: o.choices, value: s.opts[o.id] })),
      players,
      readyCount: players.filter((p) => p.ready).length,
      total: players.length,
      blocked: this.setupProblem(),
    };
  }

  // ---------- game lifecycle ----------
  /** Start the game that is set up (or the last one, for "Play again"). */
  launch(reply) {
    if (this.phase === 'playing') return reply({ ok: false, error: 'A game is already running.' });
    const s = this.setup || this.lastSetup;
    if (!s) return reply({ ok: false, error: 'Pick a game first.' });
    this.setup = s;
    const def = s.def;
    const parts = this.connectedPlayers().slice(0, def.max);
    if (parts.length < def.min) {
      return reply({ ok: false, error: `${def.name} needs at least ${def.min} player${def.min > 1 ? 's' : ''}.` });
    }
    for (const p of parts) this.ensurePick(p.id);
    const teamsOn = teamsActive(def, s.opts);
    if (teamsOn) this.fillEmptyTeams(parts, def.teams.count);
    const problem = this.setupProblem();
    if (problem) return reply({ ok: false, error: problem });

    this.gameDef = def;
    this.lastGameId = def.id;
    this.phase = 'playing';
    this.uiCache.clear();
    this.partInfo = parts.map((p) => {
      const pk = s.picks.get(p.id);
      return {
        id: p.id, name: p.name, color: p.color, avatar: p.avatar,
        team: teamsOn ? pk.team : null,
        char: pk.char || null,
      };
    });
    this.partTeams = teamsOn ? { count: def.teams.count, names: def.teams.names, colors: def.teams.colors } : null;
    this.partOpts = Object.assign({}, s.opts);
    this.participants = new Set(parts.map((p) => p.id));
    const ctx = {
      players: this.partInfo,
      options: Object.assign({}, s.opts),
      teams: this.partTeams,
      characters: def.characters || null,
      ui: (pid, payload) => {
        this.uiCache.set(pid, payload);
        this.sendUi(pid, payload);
      },
      isConnected: (pid) => {
        const p = this.players.get(pid);
        return !!(p && p.socketId);
      },
      /** vibrate a phone: number (ms) or pattern array */
      buzz: (pid, pattern) => this.playerEmit(pid, 'buzz', pattern),
      /** show a cooldown ring on a pad button for `secs` seconds */
      cooldown: (pid, button, secs) => this.playerEmit(pid, 'pad:cd', { b: button, s: secs }),
    };
    for (const pk of s.picks.values()) pk.ready = false;
    this.lastSetup = s;
    this.game = def.create(ctx);
    this.hostEmit('game:start', this.gameMeta());
    this.game.start();
    for (const p of this.players.values()) if (!this.participants.has(p.id)) this.pushPlayerUi(p);
    this.hostEmit('state', this.game.state());
    this.lastTick = Date.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    reply({ ok: true });
  }

  /** Make sure no team is empty (move a player from the biggest team). */
  fillEmptyTeams(parts, count) {
    const picks = this.setup.picks;
    if (parts.length < count) return;
    for (let guard = 0; guard < 8; guard++) {
      const members = Array.from({ length: count }, () => []);
      for (const p of parts) members[picks.get(p.id).team].push(p.id);
      const empty = members.findIndex((m) => m.length === 0);
      if (empty < 0) return;
      let big = 0;
      members.forEach((m, i) => { if (m.length > members[big].length) big = i; });
      picks.get(members[big][members[big].length - 1]).team = empty;
    }
  }

  /** Old entry point: open setup and launch straight away with defaults. */
  startGame(gameId, reply) {
    this.openSetup(gameId, (res) => {
      if (!res.ok) return reply(res);
      this.launch(reply);
    });
  }

  again(reply) {
    if (!this.lastSetup) return reply({ ok: false, error: 'Pick a game first.' });
    this.stopGame();
    this.setup = this.lastSetup;
    this.launch(reply);
  }

  tick() {
    if (!this.game) return;
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (!this.hostSocket) return; // paused while the big screen is away
    let dirty = false;
    try {
      dirty = this.game.tick(dt);
    } catch (e) {
      console.error('[game crashed]', e);
      this.stopGame();
      this.phase = 'lobby';
      this.setup = null;
      this.pushAll();
      return;
    }
    if (dirty) this.hostEmit('state', this.game.state());
    if (this.game.done) this.finishGame();
  }

  stopGame() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.game = null;
  }

  finishGame() {
    const ranking = this.game.results();
    const def = this.gameDef;
    this.stopGame();
    const info = new Map(this.partInfo.map((p) => [p.id, p]));
    const rows = ranking.map((r, i) => {
      const gain = POINTS[Math.min(i, POINTS.length - 1)];
      const live = this.players.get(r.id);
      if (live) live.score += gain;
      const meta = info.get(r.id) || {};
      return {
        id: r.id, rank: i + 1, detail: r.detail, gain,
        name: live ? live.name : meta.name, color: meta.color, avatar: meta.avatar,
      };
    });
    this.lastResults = { gameId: def.id, gameName: def.name, icon: def.icon, rows };
    this.phase = 'results';
    this.setup = null;
    this.hostEmit('results', this.resultsPayload());
    for (const p of this.players.values()) this.pushPlayerUi(p);
    this.hostEmit('lobby', this.lobbySnapshot());
  }

  toLobby() {
    this.stopGame();
    this.phase = 'lobby';
    this.setup = null;
    this.pushAll();
  }

  handleInput(pid, data) {
    if (this.phase !== 'playing' || !this.game || !this.participants.has(pid)) return;
    if (!data || typeof data !== 'object') return;
    try {
      this.game.input(pid, data);
    } catch (e) {
      console.error('[input error]', e);
    }
  }

  destroy() {
    this.stopGame();
    for (const p of this.players.values()) this.playerEmit(p.id, 'room:closed');
    this.hostEmit('room:closed');
  }
}

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
    this.sweeper = setInterval(() => this.sweep(), 30000);
    if (this.sweeper.unref) this.sweeper.unref();
    io.on('connection', (socket) => this.onConnection(socket));
  }

  newCode() {
    for (;;) {
      let c = '';
      for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
  }

  allow(socket) {
    const b = socket.data.bucket || (socket.data.bucket = { tokens: 150, last: Date.now() });
    const now = Date.now();
    b.tokens = Math.min(150, b.tokens + (now - b.last) * 0.1);
    b.last = now;
    if (b.tokens < 1) return false;
    b.tokens--;
    return true;
  }

  leaveRole(socket) {
    const d = socket.data || {};
    const room = this.rooms.get(d.code);
    if (room) {
      if (d.role === 'host') room.hostDisconnected(socket.id);
      else if (d.role === 'player') room.playerDisconnected(socket.id);
    }
    const bucket = socket.data.bucket;
    socket.data = bucket ? { bucket } : {};
  }

  sweep() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (!room.hostSocket && now - room.hostLastSeen > 10 * 60 * 1000) {
        room.destroy();
        this.rooms.delete(code);
        continue;
      }
      if (room.phase === 'lobby') {
        for (const p of [...room.players.values()]) {
          if (!p.socketId && now - p.lastSeen > 30 * 60 * 1000) room.removePlayer(p.id, 'timeout');
        }
      }
    }
  }

  onConnection(socket) {
    const reply = (ack) => (typeof ack === 'function' ? ack : () => {});
    const safe = (fn) => (...args) => {
      try {
        fn(...args);
      } catch (e) {
        console.error('[socket error]', e);
        const last = args[args.length - 1];
        if (typeof last === 'function') last({ ok: false, error: 'Server error' });
      }
    };
    const roomOf = () => this.rooms.get((socket.data || {}).code);
    const asHost = () => {
      const r = roomOf();
      return r && socket.data.role === 'host' ? r : null;
    };
    const asPlayer = () => {
      const r = roomOf();
      return r && socket.data.role === 'player' ? r : null;
    };
    const asVip = () => {
      const r = asPlayer();
      return r && r.vipId === socket.data.pid ? r : null;
    };
    const vipOnly = (ack) => reply(ack)({ ok: false, error: 'Only the VIP can do that.' });

    // ----- host -----
    socket.on('host:create', safe((ack) => {
      const cb = reply(ack);
      if (this.rooms.size >= MAX_ROOMS) return cb({ ok: false, error: 'Server is full, try later.' });
      this.leaveRole(socket);
      const room = new Room(this, this.newCode());
      this.rooms.set(room.code, room);
      room.attachHost(socket);
      cb({ ok: true, code: room.code });
    }));

    socket.on('host:resume', safe((data, ack) => {
      const cb = reply(ack);
      const room = this.rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room) return cb({ ok: false });
      this.leaveRole(socket);
      room.attachHost(socket);
      cb({ ok: true, code: room.code });
    }));

    // host picks a game -> setup screen ({quick:true} skips setup and uses defaults)
    socket.on('host:start', safe((data, ack) => {
      const room = asHost();
      if (!room) return reply(ack)({ ok: false });
      const id = String((data && data.game) || '');
      if (data && data.quick) room.startGame(id, reply(ack));
      else room.openSetup(id, reply(ack));
    }));
    socket.on('host:go', safe((ack) => {
      const room = asHost();
      if (!room) return reply(ack)({ ok: false });
      room.launch(reply(ack));
    }));
    socket.on('host:option', safe((data, ack) => {
      const room = asHost();
      reply(ack)({ ok: !!(room && data && room.setOption(String(data.id), data.v)) });
    }));
    socket.on('host:again', safe((ack) => {
      const room = asHost();
      if (!room) return reply(ack)({ ok: false });
      room.again(reply(ack));
    }));
    socket.on('host:lobby', safe((ack) => {
      const room = asHost();
      if (room) room.toLobby();
      reply(ack)({ ok: !!room });
    }));
    socket.on('host:kick', safe((data) => {
      const room = asHost();
      if (room && data && data.id) room.removePlayer(String(data.id), 'kick');
    }));

    // ----- players -----
    socket.on('player:join', safe((data, ack) => {
      const cb = reply(ack);
      const code = String((data && data.code) || '').toUpperCase().replace(/[^A-Z]/g, '');
      const room = this.rooms.get(code);
      if (!room) return cb({ ok: false, error: 'Room not found. Check the code on the big screen.' });
      this.leaveRole(socket);
      cb(room.addPlayer(data && data.name, socket));
    }));

    socket.on('player:rejoin', safe((data, ack) => {
      const cb = reply(ack);
      const code = String((data && data.code) || '').toUpperCase();
      const room = this.rooms.get(code);
      if (!room) return cb({ ok: false, error: 'That room has closed.' });
      const token = String((data && data.token) || '');
      const seat = room.findByToken(token);
      // a bad token must never evict whatever seat this socket already holds
      if (!seat) return cb({ ok: false, error: 'Your seat is gone. Join again.' });
      const already = socket.data && socket.data.role === 'player' && socket.data.pid === seat.id;
      if (!already) this.leaveRole(socket);
      cb(room.rejoin(token, socket));
    }));

    socket.on('player:input', safe((data) => {
      if (!this.allow(socket)) return;
      const room = asPlayer();
      if (room) room.handleInput(socket.data.pid, data);
    }));

    // anyone: choose team / character / ready during setup
    socket.on('player:setup', safe((data) => {
      if (!this.allow(socket)) return;
      const room = asPlayer();
      if (room) room.setupPick(socket.data.pid, data);
    }));

    socket.on('player:start', safe((data, ack) => {
      const room = asVip();
      if (!room) return vipOnly(ack);
      room.openSetup(String((data && data.game) || ''), reply(ack));
    }));
    socket.on('player:option', safe((data, ack) => {
      const room = asVip();
      if (!room) return vipOnly(ack);
      reply(ack)({ ok: !!(data && room.setOption(String(data.id), data.v)) });
    }));
    socket.on('player:go', safe((ack) => {
      const room = asVip();
      if (!room) return vipOnly(ack);
      room.launch(reply(ack));
    }));
    socket.on('player:again', safe((ack) => {
      const room = asVip();
      if (!room) return vipOnly(ack);
      room.again(reply(ack));
    }));
    socket.on('player:lobby', safe((ack) => {
      const room = asVip();
      if (room) room.toLobby();
      reply(ack)({ ok: !!room });
    }));
    socket.on('player:leave', safe(() => {
      const room = asPlayer();
      if (room) room.removePlayer(socket.data.pid, 'leave');
    }));

    socket.on('disconnect', () => this.leaveRole(socket));
  }
}

module.exports = { RoomManager, Room, teamsActive };
