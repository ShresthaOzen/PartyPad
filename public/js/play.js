/* PartyPad - phone controller
 *
 * Controller modes the server can ask for (ctx.ui(playerId, {...})):
 *   pad      { stick: true, buttons: [{id, label}], landscape: true, hint }   <- shared action controller
 *            sends {j:[x,y]} for the stick, {b:id, p:1} on press and {b:id, p:0} on release
 *   dpad     sends {d:'up'|'down'|'left'|'right'}
 *   answers  { options: [...] } sends {a: index}
 *   tap      sends {t:'L'|'R'}
 *   wait     { emoji, title, msg, tone }
 * Plus room screens: lobby, setup, results.
 *
 * Keyboard (for testing on a laptop): WASD/arrows = stick or d-pad, J/Space K L = buttons,
 * 1-4 = answers, A/D or arrows = tap.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const screens = ['s-join', 's-lobby', 's-setup', 's-wait', 's-pad', 's-dpad', 's-answers', 's-tap', 's-results'];
  function show(id) { screens.forEach((s) => { $(s).hidden = s !== id; }); }
  const vibrate = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* ignore */ } };
  const OPT_COLORS = ['#f43f5e', '#3b82f6', '#f59e0b', '#10b981'];
  const OPT_SHAPES = ['▲', '◆', '●', '■'];
  const BTN_COLORS = [null, '#f59e0b', '#22d3ee']; // first button uses the player's colour
  const isTouch = matchMedia('(pointer: coarse)').matches;

  const socket = io();
  let session = null; // { code, token, name }
  let current = null; // last ui payload
  const send = (data) => socket.emit('player:input', data);

  function mk(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ---------- session storage ----------
  function loadSession() { try { return JSON.parse(localStorage.getItem('pp_session') || 'null'); } catch (e) { return null; } }
  function saveSession(s) { session = s; try { localStorage.setItem('pp_session', JSON.stringify(s)); } catch (e) { /* ignore */ } }
  function clearSession() { session = null; try { localStorage.removeItem('pp_session'); } catch (e) { /* ignore */ } }

  // ---------- join ----------
  const params = new URLSearchParams(location.search);
  const urlCode = (params.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const inCode = $('in-code');
  const inName = $('in-name');
  inCode.value = urlCode;
  const lastName = (loadSession() || {}).name;
  if (lastName) inName.value = lastName;
  inCode.addEventListener('input', () => { inCode.value = inCode.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  if (urlCode) setTimeout(() => inName.focus(), 100);

  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('join-err').textContent = '';
    const code = inCode.value.trim();
    const name = inName.value.trim();
    if (code.length !== 4) { $('join-err').textContent = 'Enter the 4-letter room code.'; return; }
    if (!name) { $('join-err').textContent = 'Pick a name first.'; inName.focus(); return; }
    // phones: go fullscreen (hides the browser bar, lets us lock landscape on Android)
    if (isTouch && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    $('btn-join').disabled = true;
    socket.emit('player:join', { code, name }, (res) => {
      $('btn-join').disabled = false;
      if (!res || !res.ok) { $('join-err').textContent = (res && res.error) || 'Could not join.'; return; }
      saveSession({ code: res.code, token: res.token, name: res.name });
      requestWake();
    });
  });

  function backToJoin(msg) {
    clearSession();
    current = null;
    padSig = '';
    $('me-chip').hidden = true;
    document.body.style.removeProperty('--accent');
    inCode.value = urlCode;
    $('join-err').textContent = msg || '';
    show('s-join');
    updateRotate();
  }

  // ---------- connection ----------
  socket.on('connect', () => {
    $('conn').hidden = true;
    const s = session || loadSession();
    if (s && (!urlCode || urlCode === s.code)) {
      session = s;
      socket.emit('player:rejoin', { code: s.code, token: s.token }, (res) => {
        if (!res || !res.ok) backToJoin(res && res.error);
      });
    }
  });
  socket.on('disconnect', () => { if (session) $('conn').hidden = false; });
  socket.on('host:status', (d) => { $('host-away').hidden = !!d.connected; });
  socket.on('replaced', () => { backToJoin('You joined from another tab.'); });
  socket.on('kicked', () => { backToJoin('You were removed from the room.'); });
  socket.on('left', () => { backToJoin(''); });
  socket.on('room:closed', () => { backToJoin('That room has closed.'); });
  socket.on('buzz', (p) => vibrate(p));

  // keep the screen awake while playing
  async function requestWake() {
    try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && session) requestWake(); });

  // ---------- ui router ----------
  socket.on('ui', (ui) => {
    const prevMode = current && current.mode;
    current = ui;
    if (ui.me) {
      document.body.style.setProperty('--accent', ui.me.color);
      const chip = $('me-chip');
      chip.textContent = '';
      const av = mk('span', 'avatar', ui.me.avatar);
      av.style.setProperty('--c', ui.me.color);
      chip.append(av, mk('span', null, ui.me.name + (ui.me.vip ? ' 👑' : '')));
      chip.hidden = false;
    }
    if (prevMode === 'pad' && ui.mode !== 'pad') leavePad();
    switch (ui.mode) {
      case 'lobby': renderLobby(ui); break;
      case 'setup': renderSetup(ui); break;
      case 'wait': renderWait(ui); break;
      case 'pad': renderPad(ui); break;
      case 'joystick': renderPad({ stick: true, buttons: ui.button ? [ui.button] : [], hint: ui.hint }); break;
      case 'dpad': renderDpad(ui); break;
      case 'answers': renderAnswers(ui); break;
      case 'tap': renderTap(ui); break;
      case 'results': renderResults(ui); break;
      default: renderWait({ emoji: '🎮', title: 'Hang on…', msg: '' });
    }
    updateRotate();
  });

  let flashT = 0;
  function flash(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = mk('div', 'toast'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(flashT);
    flashT = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ---------- lobby ----------
  function renderLobby(ui) {
    show('s-lobby');
    $('lobby-title').textContent = ui.vip ? 'You are the VIP 👑' : "You're in!";
    $('lobby-sub').textContent = ui.vip ? 'Pick a game' : `Waiting for ${ui.vipName || 'the VIP'} to pick a game`;
    const list = $('lobby-list');
    list.textContent = '';
    if (ui.vip) {
      ui.games.forEach((g) => {
        const b = mk('button', 'gpick' + (g.ok ? '' : ' locked'));
        b.appendChild(mk('div', 'ic', g.icon));
        const t = mk('div');
        t.appendChild(mk('b', null, g.name));
        t.appendChild(mk('span', null, g.ok ? g.desc : `Needs ${g.min}+ players`));
        b.appendChild(t);
        b.onclick = () => {
          vibrate(15);
          socket.emit('player:start', { game: g.id }, (res) => { if (res && !res.ok) flash(res.error || 'Could not start'); });
        };
        list.appendChild(b);
      });
    } else {
      const box = mk('div', 'p-center');
      box.appendChild(mk('div', 'wait-emoji', '🎉'));
      box.appendChild(mk('div', 'wait-msg', 'Look at the big screen!\nThe game starts soon'));
      const pl = mk('div', 'p-plist');
      ui.players.forEach((p) => {
        const a = mk('span', 'avatar', p.avatar);
        a.style.setProperty('--c', p.color);
        a.title = p.name;
        pl.appendChild(a);
      });
      box.appendChild(pl);
      list.appendChild(box);
    }
  }
  $('btn-leave').onclick = () => { socket.emit('player:leave'); backToJoin(''); };

  // ---------- setup ----------
  function renderSetup(ui) {
    show('s-setup');
    const mine = ui.mine || {};
    $('su-title').textContent = `${ui.game.icon} ${ui.game.name}`;
    $('su-sub').textContent = mine.ready ? `Waiting for others · ${ui.readyCount}/${ui.total} ready` : 'Choose, then tap READY';
    const body = $('su-body');
    body.textContent = '';

    // how to play
    const how = mk('div', 'p-card');
    how.appendChild(mk('div', 'p-card-h', 'How to play'));
    const ul = mk('ul', 'su-list');
    ui.howTo.forEach((l) => ul.appendChild(mk('li', null, l)));
    how.appendChild(ul);
    ui.controls.forEach((c) => {
      const r = mk('div', 'su-ctl-row');
      r.append(mk('span', 'key', c.k), mk('span', null, c.t));
      how.appendChild(r);
    });
    body.appendChild(how);

    // team
    if (ui.teams) {
      body.appendChild(mk('div', 'p-sec', 'Your team'));
      const row = mk('div', 'team-row');
      ui.teams.names.forEach((name, i) => {
        const n = ui.players.filter((p) => p.team === i).length;
        const b = mk('button', 'team-b' + (mine.team === i ? ' on' : ''));
        b.style.setProperty('--tc', ui.teams.colors[i]);
        b.append(mk('b', null, name), mk('span', null, `${n} player${n === 1 ? '' : 's'}`));
        b.onclick = () => { vibrate(10); socket.emit('player:setup', { team: i }); };
        row.appendChild(b);
      });
      body.appendChild(row);
    }

    // character
    if (ui.characters && ui.characters.length) {
      body.appendChild(mk('div', 'p-sec', 'Pick a character'));
      const grid = mk('div', 'char-grid');
      ui.characters.forEach((c) => {
        const b = mk('button', 'char-b' + (mine.char === c.id ? ' on' : ''));
        b.append(mk('div', 'ic', c.icon), mk('b', null, c.name), mk('span', null, c.desc || ''));
        b.onclick = () => { vibrate(10); socket.emit('player:setup', { char: c.id }); };
        grid.appendChild(b);
      });
      body.appendChild(grid);
    }

    // options (VIP can change)
    if (ui.options.length) {
      body.appendChild(mk('div', 'p-sec', ui.vip ? 'Settings (you choose)' : 'Settings'));
      const card = mk('div', 'p-card');
      ui.options.forEach((o) => {
        const r = mk('div', 'opt-row');
        r.appendChild(mk('div', 'opt-label', o.label));
        if (ui.vip) {
          const seg = mk('div', 'seg');
          o.choices.forEach((c) => {
            const b = mk('button', 'seg-b' + (c.v === o.value ? ' on' : ''), c.label);
            b.onclick = () => { vibrate(8); socket.emit('player:option', { id: o.id, v: c.v }); };
            seg.appendChild(b);
          });
          r.appendChild(seg);
        } else {
          const c = o.choices.find((x) => x.v === o.value);
          r.appendChild(mk('div', 'opt-val', c ? c.label : String(o.value)));
        }
        card.appendChild(r);
      });
      body.appendChild(card);
    }

    // who is ready
    const pl = mk('div', 'p-plist ready-list');
    ui.players.forEach((p) => {
      const a = mk('span', 'avatar' + (p.ready ? ' is-ready' : ''), p.avatar);
      a.style.setProperty('--c', p.color);
      a.title = p.name;
      pl.appendChild(a);
    });
    body.appendChild(pl);

    const rb = $('su-ready');
    rb.textContent = mine.ready ? '✓ Ready! (tap to undo)' : 'READY';
    rb.classList.toggle('is-on', !!mine.ready);
    rb.onclick = () => { vibrate(mine.ready ? 10 : [20, 30, 20]); socket.emit('player:setup', { ready: !mine.ready }); };

    const vip = $('su-vip');
    vip.textContent = '';
    if (ui.vip) {
      const go = mk('button', 'p-link', 'Start now');
      go.onclick = () => socket.emit('player:go', (r) => { if (r && !r.ok) flash(r.error); });
      const back = mk('button', 'p-link', 'Back to games');
      back.onclick = () => socket.emit('player:lobby');
      vip.append(go, back);
    }
  }

  // ---------- wait ----------
  function renderWait(ui) {
    show('s-wait');
    $('wait-box').className = 'p-center' + (ui.tone ? ' tone-' + ui.tone : '');
    $('wait-emoji').textContent = ui.emoji || '⏳';
    $('wait-title').textContent = ui.title || '';
    $('wait-msg').textContent = ui.msg || '';
    if (ui.tone === 'good') vibrate([30, 40, 30]);
    else if (ui.tone === 'bad') vibrate(120);
  }

  // ---------- results ----------
  function renderResults(ui) {
    show('s-results');
    $('res-game').textContent = ui.gameName || '';
    if (ui.rank) {
      const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
      $('res-rank').textContent = medals[ui.rank] || '#' + ui.rank;
      $('res-detail').textContent = `${ordinal(ui.rank)} of ${ui.of}${ui.detail ? ' · ' + ui.detail : ''}`;
      $('res-points').textContent = `+${ui.gain} party points\nTotal: ${ui.total}`;
      if (ui.rank === 1) vibrate([60, 40, 60, 40, 120]);
    } else {
      $('res-rank').textContent = '👀';
      $('res-detail').textContent = 'Next time!';
      $('res-points').textContent = `Total: ${ui.total} party points`;
    }
    const box = $('res-actions');
    box.textContent = '';
    if (ui.vip) {
      if (ui.canAgain) {
        const a = mk('button', 'btn', '▶ Play again');
        a.onclick = () => socket.emit('player:again', (r) => { if (r && !r.ok) flash(r.error); });
        box.appendChild(a);
      }
      const m = mk('button', 'btn ghost', '☰ Game menu');
      m.onclick = () => socket.emit('player:lobby');
      box.appendChild(m);
    } else {
      box.appendChild(mk('div', 'p-sub', `Waiting for ${ui.vipName || 'the VIP'}…`));
    }
  }
  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  // =====================================================================
  // PAD: floating joystick + up to 3 buttons
  // =====================================================================
  const stickZone = $('pad-stick');
  const base = $('pad-base');
  const knob = $('pad-knob');
  const btnBox = $('pad-btns');
  const MAXR = 60;
  const DEAD = 0.12;
  let padSig = '';
  let sPtr = null, ox = 0, oy = 0, stickTimer = null;
  let touchVec = [0, 0], keyVec = [0, 0], lastSent = '0,0';
  const btnEls = new Map(); // id -> element
  const pressed = new Set();

  function padVec() { return sPtr !== null ? touchVec : keyVec; }
  function flushStick() {
    const v = padVec();
    const s = v[0] + ',' + v[1];
    if (s !== lastSent) { lastSent = s; send({ j: v }); }
  }
  function setTouchVec(dx, dy) {
    const m = Math.hypot(dx, dy);
    if (m > MAXR) { dx = (dx / m) * MAXR; dy = (dy / m) * MAXR; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    let x = dx / MAXR, y = dy / MAXR;
    if (Math.hypot(x, y) < DEAD) { x = 0; y = 0; }
    touchVec = [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  }
  stickZone.addEventListener('pointerdown', (e) => {
    if (sPtr !== null || !current || current.mode !== 'pad' || !current.stick) return;
    sPtr = e.pointerId;
    try { stickZone.setPointerCapture(sPtr); } catch (err) { /* ignore */ }
    const r = stickZone.getBoundingClientRect();
    ox = e.clientX; oy = e.clientY;
    base.style.left = ox - r.left + 'px';
    base.style.top = oy - r.top + 'px';
    base.classList.add('active');
    setTouchVec(0, 0);
    clearInterval(stickTimer);
    stickTimer = setInterval(flushStick, 33);
  });
  stickZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== sPtr) return;
    const wasIdle = touchVec[0] === 0 && touchVec[1] === 0;
    setTouchVec(e.clientX - ox, e.clientY - oy);
    if (wasIdle) flushStick(); // respond instantly to the first movement
  });
  function stickEnd(e) {
    if (e && e.pointerId !== sPtr) return;
    sPtr = null;
    clearInterval(stickTimer);
    touchVec = [0, 0];
    knob.style.transform = 'translate(0,0)';
    base.classList.remove('active');
    flushStick();
  }
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => stickZone.addEventListener(ev, stickEnd));

  function pressBtn(id) {
    if (pressed.has(id)) return;
    pressed.add(id);
    const el = btnEls.get(id);
    if (el) el.classList.add('down');
    vibrate(12);
    send({ b: id, p: 1 });
  }
  function releaseBtn(id) {
    if (!pressed.has(id)) return;
    pressed.delete(id);
    const el = btnEls.get(id);
    if (el) el.classList.remove('down');
    send({ b: id, p: 0 });
  }

  function renderPad(ui) {
    show('s-pad');
    $('pad-hint').textContent = ui.hint || '';
    const buttons = (ui.buttons || []).slice(0, 3);
    const sig = (ui.stick ? 'S' : '') + buttons.map((b) => b.id + ':' + b.label).join('|');
    if (sig === padSig) return; // same layout: keep held buttons / stick as they are
    padSig = sig;
    stickEnd();
    for (const id of [...pressed]) releaseBtn(id);
    stickZone.hidden = !ui.stick;
    btnBox.textContent = '';
    btnBox.dataset.n = String(buttons.length);
    btnEls.clear();
    buttons.forEach((b, i) => {
      const el = mk('button', 'pbtn');
      if (BTN_COLORS[i]) el.style.setProperty('--bc', BTN_COLORS[i]);
      el.appendChild(mk('span', 'lbl', b.label));
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        pressBtn(b.id);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, () => releaseBtn(b.id)));
      btnEls.set(b.id, el);
      btnBox.appendChild(el);
    });
    if (ui.landscape && screen.orientation && screen.orientation.lock && document.fullscreenElement) {
      screen.orientation.lock('landscape').catch(() => {});
    }
  }

  function leavePad() {
    stickEnd();
    for (const id of [...pressed]) releaseBtn(id);
    padSig = '';
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) { /* ignore */ }
  }

  // cooldown ring on a button (server: ctx.cooldown(pid, 'dash', 1.5))
  const cds = new Map(); // id -> { end, dur }
  let cdRaf = 0;
  function cdLoop() {
    const now = performance.now();
    for (const [id, c] of cds) {
      const el = btnEls.get(id);
      const left = Math.max(0, (c.end - now) / c.dur);
      if (el) el.style.setProperty('--cd', left.toFixed(3));
      if (left <= 0) {
        cds.delete(id);
        if (el) { el.classList.add('ready'); setTimeout(() => el.classList.remove('ready'), 250); }
      }
    }
    cdRaf = cds.size ? requestAnimationFrame(cdLoop) : 0;
  }
  socket.on('pad:cd', (d) => {
    if (!d || !btnEls.has(d.b)) return;
    const dur = Math.max(0.05, Number(d.s) || 0) * 1000;
    cds.set(d.b, { end: performance.now() + dur, dur });
    if (!cdRaf) cdRaf = requestAnimationFrame(cdLoop);
  });

  // "turn your phone sideways" prompt
  const portrait = matchMedia('(orientation: portrait)');
  let rotateSkipped = false;
  function updateRotate() {
    const want = !!(current && current.mode === 'pad' && current.landscape && isTouch);
    $('rotate').hidden = !(want && portrait.matches && !rotateSkipped);
  }
  if (portrait.addEventListener) portrait.addEventListener('change', updateRotate);
  else if (portrait.addListener) portrait.addListener(updateRotate);
  $('rotate-skip').onclick = () => { rotateSkipped = true; updateRotate(); };

  // ---------- d-pad + swipe ----------
  const dpadScreen = $('s-dpad');
  function sendDir(d) { send({ d }); vibrate(8); }
  dpadScreen.querySelectorAll('button[data-d]').forEach((b) => {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      b.classList.add('down');
      sendDir(b.dataset.d);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => b.addEventListener(ev, () => b.classList.remove('down')));
  });
  let sw = null;
  dpadScreen.addEventListener('pointerdown', (e) => { sw = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
  dpadScreen.addEventListener('pointermove', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x;
    const dy = e.clientY - sw.y;
    if (Math.hypot(dx, dy) < 26) return;
    sendDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    sw.x = e.clientX; sw.y = e.clientY;
  });
  ['pointerup', 'pointercancel'].forEach((ev) => dpadScreen.addEventListener(ev, () => { sw = null; }));
  function renderDpad(ui) {
    show('s-dpad');
    $('dpad-hint').textContent = ui.hint || '';
  }

  // ---------- answers ----------
  let ansLocked = false;
  function chooseAnswer(i, b) {
    if (ansLocked) return;
    ansLocked = true;
    if (b) b.classList.add('down');
    vibrate(25);
    send({ a: i });
  }
  function renderAnswers(ui) {
    show('s-answers');
    ansLocked = false;
    $('ans-hint').textContent = ui.hint || '';
    const grid = $('ans-grid');
    grid.textContent = '';
    ui.options.forEach((txt, i) => {
      const b = mk('button', 'ans');
      b.style.setProperty('--oc', OPT_COLORS[i % 4]);
      b.appendChild(mk('div', 'sh', OPT_SHAPES[i % 4]));
      b.appendChild(mk('div', null, txt));
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); chooseAnswer(i, b); });
      grid.appendChild(b);
    });
  }

  // ---------- tap ----------
  let tapNext = 'L';
  const tapL = $('tap-L');
  const tapR = $('tap-R');
  function markNext() {
    tapL.classList.toggle('next', tapNext === 'L');
    tapR.classList.toggle('next', tapNext === 'R');
  }
  function doTap(side) {
    const btn = side === 'L' ? tapL : tapR;
    btn.classList.add('down');
    setTimeout(() => btn.classList.remove('down'), 80);
    send({ t: side });
    if (side === tapNext) {
      tapNext = side === 'L' ? 'R' : 'L';
      vibrate(8);
    } else {
      btn.classList.remove('shake');
      void btn.offsetWidth;
      btn.classList.add('shake');
      vibrate([40, 30, 40]);
    }
    markNext();
  }
  tapL.addEventListener('pointerdown', (e) => { e.preventDefault(); doTap('L'); });
  tapR.addEventListener('pointerdown', (e) => { e.preventDefault(); doTap('R'); });
  function renderTap(ui) {
    show('s-tap');
    tapNext = 'L';
    markNext();
    $('tap-hint').textContent = ui.hint || '';
  }

  // ---------- keyboard (testing on a laptop) ----------
  const held = new Set();
  const DIR_KEYS = { w: 'up', arrowup: 'up', s: 'down', arrowdown: 'down', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
  const BTN_KEYS = { j: 0, ' ': 0, k: 1, l: 2 };
  function updateKeyVec() {
    let x = 0, y = 0;
    for (const k of held) {
      const d = DIR_KEYS[k];
      if (d === 'left') x -= 1; else if (d === 'right') x += 1; else if (d === 'up') y -= 1; else if (d === 'down') y += 1;
    }
    const m = Math.hypot(x, y) || 1;
    keyVec = [Math.round((x / m) * 100) / 100, Math.round((y / m) * 100) / 100];
    if (sPtr === null) flushStick();
  }
  window.addEventListener('keydown', (e) => {
    if (!current || (e.target && e.target.tagName === 'INPUT')) return;
    const k = e.key.toLowerCase();
    if (e.repeat) { if (DIR_KEYS[k] || k in BTN_KEYS) e.preventDefault(); return; }
    const mode = current.mode;
    if (mode === 'pad') {
      if (DIR_KEYS[k]) { held.add(k); updateKeyVec(); e.preventDefault(); }
      else if (k in BTN_KEYS) {
        const b = (current.buttons || [])[BTN_KEYS[k]];
        if (b) { pressBtn(b.id); e.preventDefault(); }
      }
    } else if (mode === 'dpad' && DIR_KEYS[k]) { sendDir(DIR_KEYS[k]); e.preventDefault(); }
    else if (mode === 'tap') {
      if (k === 'arrowleft' || k === 'a') doTap('L');
      if (k === 'arrowright' || k === 'd') doTap('R');
    } else if (mode === 'answers' && /^[1-4]$/.test(k)) {
      const i = Number(k) - 1;
      if (current.options && i < current.options.length) chooseAnswer(i, $('ans-grid').children[i]);
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (held.delete(k)) updateKeyVec();
    if (current && current.mode === 'pad' && k in BTN_KEYS) {
      const b = (current.buttons || [])[BTN_KEYS[k]];
      if (b) releaseBtn(b.id);
    }
  });
  window.addEventListener('blur', () => {
    held.clear();
    updateKeyVec();
    for (const id of [...pressed]) releaseBtn(id);
  });

  // block pinch / double-tap zoom and context menus on iOS
  ['gesturestart', 'gesturechange', 'contextmenu'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault()));
})();
