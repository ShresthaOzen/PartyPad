# 🎮 PartyPad

Your own AirConsole-style party game site. One screen (laptop / PC / TV browser) is the console,
everyone's phone is the controller. 1–8 players, no app to install.

**Games** (every action game can add computer players, None or Fill to N, at Easy / Normal / Hard, so even 1–2 people get a full match):

| Game | What it is | Players |
|---|---|---|
| 🥊 Sumo Bumpers | Push friends off the ring. 3 wrestlers, 3 arenas, FFA or Red vs Blue, computer wrestlers | 1–8 |
| ⚽ Football | TV-style close camera that follows the ball, ball stays at your feet, weighted passes, minimap. Keepers only or Full teams (5- or 7-a-side, SWITCH) | 2 or 4 |
| 🏎️ Kart Rush | Split-screen racing with a fake-3D camera behind every kart (or the whole track top-down), 3 tracks, drifting, items, computer karts | 1–6 |
| 🥋 Brawl | Side-view fighter: PUNCH / KICK / JUMP, up+button specials, P+K super, down+JUMP dodge, 3 stages, FFA or 2v2 | 1–4 |
| 🎯 Tank Battle | Arena shooter: bouncing bullets, mines, crates, power-ups, 3 maps, FFA or teams | 1–8 |
| 💥 Bomb Arena | Grid bomber: chain reactions, power-ups, kicking bombs, sudden death | 1–8 |
| 🎨 Paint Turf | Paint the most floor; paint bombs and dashes splat people, FFA or Pink vs Blue | 1–8 |
| 🔥 Hot Potato | Tag people to get rid of the bomb before the secret fuse runs out | 1–8 |
| 🏗️ Tower Up | Stack floors on your own tower; overhang is sliced off, perfect drops charge powers (WIND / SPEED / SHRINK), wind gusts | 1–6 |
| 🏒 Air Hockey | Fast 1v1 or 2v2 air hockey with SMASH, 3-minute clock, golden goal, computer fill | 1–4 |
| 🐍 Snake Arena · 🧠 Quick Quiz (Nepal questions too) · ⚡ Tap Rush | Classic quick party games | 1–8 |

Party points add up across games (1st 10, 2nd 7, 3rd 5 ...).

## Run it (2 minutes)

1. Install Node.js 18 or newer from https://nodejs.org
2. In this folder run:
   ```
   npm install
   npm start
   ```
   (Windows: double-click `start.bat`. Mac/Linux: `./start.sh`)
3. The terminal prints your addresses. On the big screen open `http://localhost:3000/host`.
4. Friends on the **same Wi-Fi** scan the QR code, or open the shown address (like `http://192.168.1.20:3000`),
   type the 4-letter code and a name.
5. The first player is the 👑 VIP and picks the game on their phone (or click a game on the big screen).
6. A setup screen shows how to play. Players pick a team / character, the VIP picks settings,
   everyone taps **READY** and the game starts.

If phones cannot connect: make sure they are on the same Wi-Fi (not guest/isolated Wi-Fi), and allow
Node through the firewall when Windows asks. A phone hotspot also works: connect the laptop to it.

## Play over the internet (friends in different places)

Deploy to any Node host (Render, Railway, Fly.io, a VPS, your home server) and set:
- `PORT` (most hosts set this for you)
- `PUBLIC_URL` e.g. `https://partypad.onrender.com` so the QR code uses your public address

Start command: `npm start`. The host screen is `/host`, phones use `/play`.
Home server tip: run behind a Cloudflare Tunnel or Tailscale Funnel for HTTPS without opening ports.

## Controls and shortcuts

Big screen:
- `Esc` or "End game": back to the menu. "Fullscreen" button for TVs.
- `G` or "Graphics" button: **Low graphics** (lower resolution, fewer effects) for slower laptops.
- `F` or "FPS" button: frame-rate counter in the corner. Below ~40 FPS, switch to Low graphics.

Phones:
- Action games use the **pad**: a joystick (touch anywhere on the left) + up to 3 buttons.
  Turn the phone sideways. On Android it goes fullscreen and locks to landscape automatically.
- Phones keep their seat if the page refreshes. If the big screen reloads, the room and game resume.

Testing without phones: open `/play` in another browser window (or an incognito window per player).
Keyboard works as a controller: `WASD`/arrows = joystick or d-pad, `J`/`Space`, `K`, `L` = buttons,
`1`–`4` = quiz answers, `A`/`D` = Tap Rush.

Fake phones from the terminal (for watching a game on the big screen without anyone holding a phone):
`node tools/bots.js ROOMCODE gameId [players] [options-json] [seconds]`, e.g.
`node tools/bots.js ABCD kart 3 '{"track":"pass"}' 60`. Set `URL=http://localhost:3000` if needed.

## Add your own quiz questions

Edit `server/games/questions.js`: `[question, correct, wrong1, wrong2, wrong3, category]`.

## Add your own game (the kit)

**1. Server logic** in `server/games/<id>.js`, registered in `server/games/index.js`:

```js
module.exports = {
  id: 'mygame', name: 'My Game', icon: '🎯', desc: 'One line for the menu',
  controls: 'Joystick + 2 buttons', min: 2, max: 4,
  howTo: ['Rule one.', 'Rule two.'],                          // shown on the setup screen
  controlsHelp: [{ k: '🕹️', t: 'Move' }, { k: 'KICK', t: 'Hold to power up' }],
  options: [{ id: 'time', label: 'Match length', def: 180,
              choices: [{ v: 120, label: '2 min' }, { v: 180, label: '3 min' }] }],
  teams: { count: 2, names: ['Red', 'Blue'], colors: ['#ff5d73', '#4dabf7'] }, // or null
                                                // add when: (opts) => ... to make teams optional
                                                // add balanced: true to require even teams (READY waits)
  counts: [2, 4],                               // optional: exact player counts allowed (Football: 2 or 4)
  characters: [{ id: 'fast', name: 'Speedy', icon: '⚡', desc: 'Quick but light' }], // or null
  create: (ctx) => new MyGame(ctx),
};
```

A game object has `start()`, `input(playerId, data)`, `tick(dt)` (return true to send state),
`state()` (sent to the big screen), `results()` (ranked `[{id, detail}]`) and a `done` flag.

`ctx` gives you:
- `ctx.players` → `[{ id, name, color, avatar, team, char }]`, `ctx.options`, `ctx.teams`
- `ctx.ui(pid, payload)` → which controller the phone shows:
  - `{ mode: 'pad', stick: true, landscape: true, buttons: [{id:'kick', label:'KICK'}, ...], hint }`
    The phone sends `{ j: [x, y] }` for the stick (-1..1), `{ b: 'kick', p: 1 }` on press and `p: 0` on release.
    Send the same button ids with new labels (e.g. PASS -> SWITCH when possession changes) and the phone relabels in
    place without dropping held buttons. The first button is the big main action. Touching anywhere on the button side presses the nearest button, and sliding
    onto another button switches to it. Optional `icon` per button: `bolt`, `up`, `target`, `ball`, `shield`, `fist`
    (otherwise picked from the id: dash/boost/sprint → bolt, jump → up, shoot → target, kick → ball, block → shield, punch → fist).
  - `dpad`, `answers`, `tap`, `wait` (see `public/js/play.js`)
- `ctx.buzz(pid, 40)` or `ctx.buzz(pid, [60, 40, 60])` → vibrate a phone
- `ctx.cooldown(pid, 'kick', 1.5)` → cooldown ring on a button
- `server/kit/phys.js` → `collideCircles` (with mass), `bounceInRect`, `circleVsRect`, `damp`, `clampLen`
- computer players (`server/games/util.js`): add `fillOption('cpu', 'Computer players', [2, 4, 6], 4)` and `levelOption()` to
  `options`, then `const L = botLevel(ctx.options)` gives `k` (decision quality), `think` (time between decisions),
  `speed` and `aim` multipliers for Easy / Normal / Hard. Give bots `cpu: true`, `name`, `color` in the state and leave them
  out of `results()`.
- the phone sends the stick as volatile messages (dropped, never replayed late) and re-sends it every 200 ms while held.

**2. Big-screen drawing** in `public/js/games/<id>.js` as `PartyGames.<id> = { create(stage, api) }`,
plus a `<script>` line in `public/host.html`. `api.player(id)`, `api.teams`, `api.options` are available.
Use the graphics kit so Low graphics mode works automatically:
- `PP.canvasStage(stage, (g, w, h, dt) => {...})` → canvas redrawn every frame
- `PP.draw.token / text / emoji / banner / roundRect`, `PP.fx()` (particles + screen shake), `PP.sfx`
- check `PP.settings.low` to skip expensive effects (gradients, glows)
- `PP.fx()` also has `spawn({...})` (dust, debris with gravity/growth/drag), `ring()` shockwaves and `confetti()`
- art kit (`public/js/art.js`): `PP.layer(paint)` draws backgrounds once and reuses them, `PP.buddy.draw(g, x, y, r, {color, style,
  look, mood, squash, flash})` draws a player character (styles `brawler`, `tank`, `zippy`, `plain`; moods `idle`, `dash`, `hurt`,
  `win`, `sad`), plus `PP.ease`, `PP.color.mix/alpha`, `PP.rng(seed)`, `PP.draw.pill` and `PP.draw.bigText`

Copy `sumo` (server + renderer) as the template for action games.

## Tests

`npm test` checks the physics kit, simulates every game (including Sumo teams and characters), and runs
a live multi-player socket session through join, setup, options, ready-up, play, results, play again,
reconnects and kicks. Every game has its own simulation with computer players plus rule checks
(football keeper difficulty ladder, kart track layout, brawl combos/blocking, tank bounces, bomb blasts...).

## Files

```
server.js              web server, QR, LAN detection
server/rooms.js        rooms, players, VIP, setup (teams/characters/options/ready), reconnect, scoring
server/kit/phys.js     shared 2D physics helpers
server/games/*.js      game logic (authoritative on the server)
public/js/common.js    host graphics kit: canvas stage, low graphics, FPS, drawing, effects, sound
public/js/play.js      phone controller: pad, d-pad, answers, tap, setup screen, keyboard
public/js/host.js      big screen: lobby, setup, game, results
public/js/games/*.js   per-game renderers
public/js/art.js       art kit (cached layers, easing, colours, seeded random)
public/js/wrestler.js  sumo wrestlers · footballer.js  top-down people (football, bombs, paint, potato)
public/js/brawler.js   side-view fighters for Brawl
tools/bots.js          fake phones for testing on the big screen
```
