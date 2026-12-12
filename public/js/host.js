/* PartyPad - host screen controller */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { el, avatar, toast, sfx } = PP;

  const views = ['v-connect', 'v-lobby', 'v-setup', 'v-game', 'v-results'];
  function show(id) { views.forEach((v) => { $(v).hidden = v !== id; }); }

  const socket = io();
  let code = null;
  let snapshot = null;
  const players = new Map(); // id -> public player info
  let renderer = null;
  let rendererId = null;
  let baseUrl = null;

  // ---------- join URL / QR ----------
  async function computeBase() {
    const isLocal = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
    let info = {};
    try { info = await (await fetch('/api/info')).json(); } catch (e) { /* ignore */ }
    if (info.publicUrl) return info.publicUrl.replace(/\/+$/, '');
    if (isLocal && info.lan && info.lan.length) {
      const port = location.port ? ':' + location.port : '';
      return `${location.protocol}//${info.lan[0]}${port}`;
    }
    return location.origin;
  }
  function renderJoin() {
    if (!code || !baseUrl) return;
    const joinUrl = `${baseUrl}/play?room=${code}`;
    $('qr').src = '/qr.svg?text=' + encodeURIComponent(joinUrl);
    $('room-code').textContent = code;
    $('game-code').textContent = code;
    $('su-code').textContent = code;
    const shown = baseUrl.replace(/^https?:\/\//, '');
    const u = $('join-url');
    u.textContent = '';
    u.append(shown + '/play');
    const small = el('small', null, 'or open the site and type the code');
    u.appendChild(small);
  }

  // ---------- socket lifecycle ----------
  socket.on('connect', async () => {
    baseUrl = baseUrl || (await computeBase());
    const saved = sessionStorage.getItem('pp_room');
    const create = () => socket.emit('host:create', (res) => {
      if (!res || !res.ok) { $('connect-msg').textContent = (res && res.error) || 'Could not create a room.'; return; }
      onHosted(res.code);
    });
    if (saved) {
      socket.emit('host:resume', { code: saved }, (res) => {
        if (res && res.ok) onHosted(res.code);
        else create();
      });
    } else create();
  });
  socket.on('disconnect', () => {
    if (views.every((v) => $(v).hidden)) return;
    toast('Connection lost. Reconnecting…');
  });
  socket.on('replaced', () => {
    document.body.innerHTML = '<div class="h-center" style="height:100vh">This room is now hosted in another tab.</div>';
    socket.close();
  });
  socket.on('room:closed', () => {
    sessionStorage.removeItem('pp_room');
    location.reload();
  });

  function onHosted(c) {
    code = c;
    sessionStorage.setItem('pp_room', c);
    renderJoin();
    if (!snapshot) show('v-lobby');
  }

  // ---------- lobby ----------
  socket.on('lobby', (snap) => {
    snapshot = snap;
    code = snap.code;
    renderJoin();
    players.clear();
    snap.players.forEach((p) => players.set(p.id, p));
    renderPlayers();
    renderGames();
    if (snap.phase === 'lobby') {
      if (renderer) destroyRenderer();
      show('v-lobby');
    }
  });

  function renderPlayers() {
    const box = $('players');
    box.textContent = '';
    const list = snapshot.players;
    const online = list.filter((p) => p.connected).length;
    $('pl-count').textContent = `${online} online`;
    if (!list.length) {
      box.appendChild(el('div', 'empty-pl', 'Waiting for players… scan the QR code with your phone 📱'));
      return;
    }
    list.forEach((p) => {
      const d = el('div', 'pl' + (p.connected ? '' : ' off'));
      d.appendChild(avatar(p));
      const t = el('div');
      t.appendChild(el('div', 'nm', p.name));
      t.appendChild(el('div', 'sc', `${p.score} pts${p.connected ? '' : ' · away'}`));
      d.appendChild(t);
      if (p.vip) d.appendChild(el('span', 'crown', '👑'));
      const x = el('button', 'x', 'remove');
      x.title = 'Remove ' + p.name;
      x.onclick = () => socket.emit('host:kick', { id: p.id });
      d.appendChild(x);
      box.appendChild(d);
    });
    const vip = list.find((p) => p.vip);
    $('vip-hint').textContent = vip
      ? `👑 ${vip.name} can pick a game on their phone, or click a game here.`
      : 'Join with a phone to start playing.';
  }

  function renderGames() {
    const box = $('games');
    box.textContent = '';
    snapshot.games.forEach((g) => {
      const b = el('button', 'gc' + (g.ok ? '' : ' locked'));
      b.appendChild(el('div', 'ic', g.icon));
      b.appendChild(el('h3', null, g.name));
      b.appendChild(el('p', null, g.desc));
      const range = g.min === g.max ? `${g.min}` : `${g.min}-${g.max}`;
      const count = g.counts ? g.counts.join(' or ') : range;
      b.appendChild(el('div', 'meta', g.ok ? `${count} players · ${g.controls}` : g.need || `Needs ${g.min}+ players`));
      b.onclick = () => {
        sfx.enable();
        socket.emit('host:start', { game: g.id }, (res) => {
          if (res && !res.ok) toast(res.error || 'Could not start.');
        });
      };
      box.appendChild(b);
    });
  }

  // ---------- setup (how to play / teams / characters / options / ready) ----------
  let lastReady = 0;
  socket.on('setup', (s) => {
    if (renderer) destroyRenderer();
    show('v-setup');
    $('su-title').textContent = `${s.game.icon} ${s.game.name}`;

    const how = $('su-how');
    how.textContent = '';
    s.howTo.forEach((line) => how.appendChild(el('li', null, line)));
    const ctl = $('su-ctl');
    ctl.textContent = '';
    s.controls.forEach((c) => {
      const row = el('div', 'su-ctl-row');
      row.appendChild(el('span', 'key', c.k));
      row.appendChild(el('span', null, c.t));
      ctl.appendChild(row);
    });

    // options: click a choice to change it
    const opts = $('su-opts');
    opts.textContent = '';
    $('su-opts-card').hidden = !s.options.length;
    s.options.forEach((o) => {
      const row = el('div', 'opt-row');
      row.appendChild(el('div', 'opt-label', o.label));
      const seg = el('div', 'seg');
      o.choices.forEach((c) => {
        const b = el('button', 'seg-b' + (c.v === o.value ? ' on' : ''), c.label);
        b.onclick = () => socket.emit('host:option', { id: o.id, v: c.v });
        seg.appendChild(b);
      });
      row.appendChild(seg);
      opts.appendChild(row);
    });

    // players, grouped by team when teams are on
    const chars = new Map((s.characters || []).map((c) => [c.id, c]));
    const box = $('su-players');
    box.textContent = '';
    const chip = (p) => {
      const d = el('div', 'su-pl' + (p.ready ? ' ready' : ''));
      d.appendChild(avatar(p));
      const t = el('div', 'su-pl-t');
      t.appendChild(el('div', 'nm', p.name + (p.vip ? ' 👑' : '')));
      const c = chars.get(p.char);
      if (c) t.appendChild(el('div', 'sc', `${c.icon} ${c.name}`));
      d.appendChild(t);
      d.appendChild(el('span', 'rd', p.ready ? '✓ Ready' : '…'));
      return d;
    };
    if (s.teams) {
      const cols = el('div', 'su-teams');
      s.teams.names.forEach((name, i) => {
        const col = el('div', 'su-team');
        col.style.setProperty('--tc', s.teams.colors[i]);
        col.appendChild(el('div', 'su-team-h', `${name} team`));
        s.players.filter((p) => p.team === i).forEach((p) => col.appendChild(chip(p)));
        cols.appendChild(col);
      });
      box.appendChild(cols);
    } else {
      const grid = el('div', 'su-grid');
      s.players.forEach((p) => grid.appendChild(chip(p)));
      box.appendChild(grid);
    }
    $('su-ready').textContent = s.blocked ? `⚠️ ${s.blocked}` : `${s.readyCount} / ${s.total} ready`;
    $('su-ready').classList.toggle('su-blocked', !!s.blocked);
    if (s.readyCount > lastReady) sfx.ready();
    lastReady = s.readyCount;
  });
  $('su-go').onclick = () => socket.emit('host:go', (res) => { if (res && !res.ok) toast(res.error); });
  $('su-back').onclick = () => socket.emit('host:lobby');

  // ---------- game ----------
  function destroyRenderer() {
    if (renderer) { try { renderer.destroy(); } catch (e) { /* ignore */ } }
    renderer = null;
    rendererId = null;
    $('stage').textContent = '';
  }

  socket.on('game:start', (meta) => {
    destroyRenderer();
    const R = window.PartyGames[meta.id];
    if (!R) { toast('Missing game renderer: ' + meta.id); return; }
    $('game-name').textContent = `${meta.icon} ${meta.name}`;
    show('v-game');
    meta.players.forEach((p) => { if (!players.has(p.id)) players.set(p.id, p); });
    renderer = R.create($('stage'), {
      players: meta.players,
      player: (id) => players.get(id) || meta.players.find((p) => p.id === id) || { name: '?', color: '#888', avatar: '🙂' },
      teams: meta.teams || null,
      characters: meta.characters || null,
      options: meta.options || {},
      sfx,
    });
    rendererId = meta.id;
  });

  socket.on('state', (s) => {
    if (renderer) renderer.update(s);
  });

  // ---------- results ----------
  socket.on('results', (res) => {
    destroyRenderer();
    sfx.win();
    $('res-title').textContent = `${res.icon} ${res.gameName} results`;
    const box = $('res-rows');
    box.textContent = '';
    const medals = ['🥇', '🥈', '🥉'];
    res.rows.forEach((r, i) => {
      const row = el('div', 'rrow');
      row.style.animationDelay = i * 0.12 + 's';
      row.appendChild(el('div', 'rk', medals[i] || String(r.rank)));
      row.appendChild(avatar(r));
      row.appendChild(el('div', null, r.name || '?'));
      row.appendChild(el('div', 'dt', r.detail));
      const total = (res.totals.find((t) => t.id === r.id) || {}).score;
      const tt = el('div', 'tt');
      tt.appendChild(el('span', 'gn', `+${r.gain} `));
      tt.appendChild(document.createTextNode(total !== undefined ? `· ${total}` : ''));
      row.appendChild(tt);
      box.appendChild(row);
    });
    const vip = res.totals.find((t) => t.vip);
    $('res-hint').textContent = vip ? `👑 ${vip.name} can also choose on their phone.` : '';
    show('v-results');
  });

  $('btn-again').onclick = () => socket.emit('host:again', (res) => { if (res && !res.ok) toast(res.error); });
  $('btn-menu').onclick = () => socket.emit('host:lobby');
  $('btn-end').onclick = () => socket.emit('host:lobby');
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (!$('v-game').hidden || !$('v-setup').hidden)) socket.emit('host:lobby');
    if (e.target && e.target.tagName === 'INPUT') return;
    if (e.key === 'g' || e.key === 'G') PP.setSetting('low', !PP.settings.low);
    if (e.key === 'f' || e.key === 'F') PP.setSetting('fps', !PP.settings.fps);
  });

  // graphics + fps toggles
  function updateGfxBtns() {
    $('btn-gfx').textContent = PP.settings.low ? '🎨 Graphics: Low' : '🎨 Graphics: High';
    $('btn-fps').classList.toggle('on', !!PP.settings.fps);
  }
  $('btn-gfx').onclick = () => PP.setSetting('low', !PP.settings.low);
  $('btn-fps').onclick = () => PP.setSetting('fps', !PP.settings.fps);
  PP.onSettings(updateGfxBtns);
  updateGfxBtns();

  // ---------- tools ----------
  const soundBtn = $('btn-sound');
  function updateSoundBtn() {
    if (!sfx.isReady()) soundBtn.textContent = '🔇 Click to enable sound';
    else soundBtn.textContent = sfx.isMuted() ? '🔇 Sound off' : '🔊 Sound on';
  }
  soundBtn.onclick = () => {
    if (!sfx.isReady()) { sfx.enable(); setTimeout(updateSoundBtn, 80); return; }
    sfx.setMuted(!sfx.isMuted());
    updateSoundBtn();
  };
  ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => { sfx.enable(); setTimeout(updateSoundBtn, 80); }, { once: false, passive: true }));
  $('btn-full').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  };
})();
