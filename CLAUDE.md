# PartyPad: notes for Claude Code

AirConsole-style party game site for Ozen and his friends. A laptop/TV browser is the big screen
(`/host`), phones are controllers (`/play`). Node.js + Express + Socket.IO, plain JS, no build step.

## Run and test
- `npm install`, then `npm start` → http://localhost:3000/host (phones on the same Wi-Fi use the LAN address printed in the terminal)
- `npm test` → physics kit checks, game simulations and a live multi-player socket session. **Run it after every change; all checks must pass.**
- Test without phones: open `/play` in several incognito windows. Keyboard works as a controller (WASD/arrows, J/K/L buttons, 1-4 answers).
- `PORT` and `PUBLIC_URL` env vars for deploying.

## Architecture (read README.md "Add your own game" for the full kit API)
- `server/rooms.js` – rooms, VIP, reconnects, phases: lobby → setup → playing → results. Setup = how-to card, team/character pick, VIP options, ready-up.
- `server/games/<id>.js` – **game logic runs on the server** (authoritative). Exports `{id, name, icon, desc, controls, min, max, howTo, controlsHelp, options, teams, characters, create(ctx)}`. Register in `server/games/index.js`.
- `server/kit/phys.js` – shared 2D physics (collideCircles with mass, bounceInRect, circleVsRect, damp, clampLen).
- `public/js/games/<id>.js` – big-screen renderer `PartyGames.<id>`; add a `<script>` tag in `public/host.html`.
- `public/js/common.js` – graphics kit: `PP.canvasStage`, `PP.draw.*` (token, text, cached emoji, banner), `PP.fx()` (particles, rings, confetti, shake), `PP.sfx`, `PP.settings.low`.
- `public/js/art.js` – art kit: `PP.layer` (cached backgrounds), `PP.buddy.draw` (code-drawn characters with eyes, moods, squash, hit flash),
  `PP.ease`, `PP.color`, `PP.rng` (seeded), `PP.draw.pill` / `bigText`. (`PP.buddy` blobs were rejected as Sumo's look; keep for tiny icons only.)
- `public/js/wrestler.js` – `PP.wrestler.draw` full-body cartoon sumo wrestler (builds brawler/tank/zippy; poses idle/ready/push/hit/win/sad/dazed;
  faces where it moves, back view when facing away) + `portrait()` for HUD cards. Template for future character art.
- `public/js/games/sumo-arenas.js` – Sumo arenas (Grand Stadium, Kathmandu Rooftop, Volcano Island): cached scenery + platform layers,
  ring style, landing type, foreground/ambient effects. Add an arena = add an object with the same fields + a choice in the server option.
- `public/js/play.js` – phone controllers: `pad` (joystick + up to 3 press/release buttons, landscape), `dpad`, `answers`, `tap`, `wait`, plus setup/lobby/results screens.
- Template for new action games: `sumo` (server + renderer).

## Hard constraints
- The host is either a laptop with Intel Iris Xe integrated graphics or a Mac M4. Default to **2D canvas**, flat clean style,
  no per-frame shadowBlur/filters; no 3D unless clearly justified and agreed. Every renderer must respect `PP.settings.low`
  (skip gradients/glow, fewer particles) so the Iris Xe laptop stays smooth. Check with the FPS counter (key F); aim for 60 FPS, never below ~40.
  Cache static backgrounds (draw once to an offscreen canvas) rather than redrawing them every frame.
- Phone controls: at most joystick + 3 big buttons, generous timing windows (Wi-Fi adds 20–50 ms), vibration via `ctx.buzz`
  (iPhones can't vibrate; the controller flashes the screen edge instead).
- 2–4 players is the main target (lobby supports up to 8). **All of Ozen's group use Android phones**
  (vibration, fullscreen and landscape lock all work).
- Everything must work offline on a LAN: **no CDNs at runtime**. Libraries (GSAP, Howler, a font...) are allowed when they clearly
  earn their place: install with npm and serve them from our own server. Don't add a big dependency for something ~30 lines can do.
- Respect `prefers-reduced-motion` (CSS already disables UI animation; `PP.fx().shake` is skipped; use `PP.reducedMotion()` for new effects).
- Emoji are placeholders only; final art is SVG / canvas-drawn.
- **Server code:** new games add `server/games/<id>.js` + one line in `server/games/index.js`. Do not change networking, rooms,
  the join flow or `server.js` without asking Ozen. (Approved and done: rooms.js supports `counts: [2, 4]` for exact player
  counts and `teams.balanced` for even teams; the setup screens show why a game can't start.)
- Game interface stays as is (see README "Add your own game"). Mapping to the generic init/update/render/isOver/join-leave
  vocabulary: init = `create(ctx)` + `start()`, update = `input()` + `tick(dt)`, render = host renderer `update(state)` + its
  canvas loop, isOver = `done` + `results()`, join/leave = handled by `rooms.js` (late joiners wait; leavers' input stops).

## Answer format for changes
1. Which existing files you will touch. 2. The diff (small, focused, no full rewrites of working code).
3. Any new dependency and why. 4. What Ozen should test manually.

## Roadmap (build one game at a time, test it with friends before the next)
0. Done: controller upgrade (nearest-button touch zone, slide between buttons, multi-touch, following joystick, icons).
   Visual overhaul: the first Sumo restyle (round "buddy" blobs) was rejected: "just 2 circles pushing is no fun".
   Ozen wants **real character design** (full-body characters with limbs and animation) and **different arenas for visual fun**.
   Sumo v2 built (waiting for Ozen's verdict): cartoon sumo wrestlers + 3 arenas via an Arena option (Mix = changes each round).
   Measured 60 FPS on the Iris Xe in the DevTools Chrome.
   Then Snake / Quiz / Tap Rush / lobby, and restyle to Ozen's reference images whenever he sends them.
1. **Football** ("One each" mode BUILT, waiting for Ozen's play-test; "Full team" mode next): top-down, Haxball-style,
   2/3/5-minute matches, golden goal, teams via the setup screen. Server `server/games/football.js`, renderer
   `public/js/games/football.js`, art `public/js/footballer.js`. Keeper skill tuned by simulation (easy ~55% of shots go in,
   normal ~38%, hard ~24%); `npm test` checks the ladder.
   Decided: **1v1 or 2v2 only** (exactly 2 or 4 players; 3 players can't start it). **Goalkeepers are a must** (Ozen, changed
   from "no goalkeepers"). Decided: **computer-controlled keepers** for both teams in 1v1 and 2v2 (every human is an
   outfield player); keeper skill as a VIP option.
   Team modes: **"One each"** (only the humans + AI keepers) is built first; **"Full team"** (4 outfield + keeper per team, humans
   switch between footballers, AI controls the rest) comes right after as a VIP option.
   Buttons change with possession: with the ball PASS / SHOOT (hold to power) / SPRINT; without it SWITCH / TACKLE / SPRINT.
   Control jumps to the receiver of a pass. Same scheme in both modes.
2. **Fighter** (Street Fighter style): side view, characters with different specials, hit-stop and screen shake.
   Decided: **1v1 with health bars**. Ozen wants the full move set: punches, kicks, jump, crouch, dodge, combos.
   Controls must still fit joystick + 3 buttons: stick = walk / jump (up) / crouch (down) / block (hold back);
   buttons PUNCH, KICK, DODGE; combos = button chains and stick+button specials. Discuss details before building.
3. **Tank Battle**: top-down, bouncing bullets, destructible crates.
4. **Bomb Arena**: Bomberman-style grid with power-ups.
5. **Racing** (Ozen wants racing games): Kart Rush = top-down, whole track on one screen, joystick points where to drive,
   GAS/DRIFT + ITEM, items as a VIP option, 3 laps; Leader Chase mode (camera follows the leader, fall off screen = lose a point).
   Maybe later: Obstacle Dash (side-view lane runner). No split-screen. Tilt steering needs HTTPS (phones block motion sensors on http).
   Open: where racing goes in the order vs Football/Fighter.
Other ideas discussed: Paint Turf, Dodgeball, Hot Potato, Air Hockey, Slime Volley, Lava Rising, Space Arena, Zombie Survival (co-op),
Mini Golf, Draw & Guess, Imposter, Bluff Trivia, Most Likely To, Would You Rather, Emoji Decode, Quick Draw, Memory Chain,
Mini-game Gauntlet. Party games need new phone modes (text entry, drawing, voting).

## Working style
- Discuss and agree on the design before building anything big.
- Add tests to `test/run.js` for every new game (a headless simulation with bot inputs, at least).
- Keep the keyboard controls working for laptop testing.
