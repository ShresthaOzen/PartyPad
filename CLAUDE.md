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

## Roadmap / status (Dec 2026 overnight build, all on branch controller-upgrade, waiting for Ozen's play-test)
Ozen gave full permission to build everything overnight ("tons of good quality games"). Built and tested (`npm test`, 41 checks):
- **Sumo v2**: cartoon wrestlers + 3 arenas (Mix option).
- **Football**: "One each" (1v1/2v2, AI keepers, keeper skill option) and **"Full team"** 5-a-side (AI teammates,
  SWITCH button, control jumps to pass receiver, AI winner hands over to nearest human). Exactly 2 or 4 players.
- **Kart Rush** (`kart`): 3 tracks (City Ring, Himalaya Pass, Beach Eight), drift, items, computer karts, 3/5/7 laps.
- **Brawl** (`fighter`): side-view fighter. Stick = walk/jump/crouch/block (hold back); PUNCH, KICK, DODGE (turns into
  SUPER at full meter). Chains (jab-jab-hook-finisher), stick+button specials, juggles, hitstop, camera zoom.
  3 fighters (Blaze, Rocky, Kiko), 3 stages, FFA or 2v2, CPU opponent for solo. Art: `public/js/brawler.js`.
- **Tank Battle** (`tanks`): FIRE/DASH/MINE, bouncing bullets, crates, power-ups, 3 maps, bots with BFS pathing.
- **Bomb Arena** (`bombs`): Bomberman-style, power-ups (bomb/fire/speed/kick), chain reactions, sudden death walls.
- **Paint Turf** (`paint`): paint the most floor, SPLAT bombs + DASH splats, buckets = big roller, FFA or teams.
- **Hot Potato** (`potato`): tag/throw the bomb before the secret fuse runs out; missed throws boomerang back.
- **Air Hockey** (`hockey`): 1v1/2v2 (players alternate sides, CPU fills), SMASH lunge, first to N or time + golden goal.
- Snake / Quiz / Tap Rush (older, not restyled yet).
Every action game has a "computer players" option so 1–2 people still get a full match.
**Dec 13 2026 controls pass** (after Ozen: controls buggy, cooldowns too long, football slippery, kart bad):
- Shared bot settings in `server/games/util.js` (`fillOption`, `levelOption` = 'cpulvl', `botLevel`); every action game has
  None/Fill to N + Easy/Normal/Hard (football: 'Computer level' = keeper option, fighter: 'Computer fighters' count). Sumo got bots.
- Cooldowns roughly halved (sumo dash, football tackle/steal, tanks fire/dash/mine, paint, potato, hockey smash, brawl specials/dodge).
- Football: pitch 1520x940 + following camera, minimap, off-screen arrows; ball control (stays at the carrier's feet),
  velocity-steering movement (no sliding), ball friction, weighted passes that bend onto the receiver.
- Kart: automatic gas + BRAKE (option 'Gas: Hold button' for the old way), quicker steering, milder grass, soft barriers.
- Brawl: PUNCH/KICK/JUMP; up+button = specials (forward+button was firing specials while walking), down+JUMP dodge, P+K super.
- Controller: websocket-first transport, volatile stick + keep-alive, layout changes no longer kill a held stick,
  everything released when the phone screen locks, fullscreen/landscape re-requested on the next touch.
- New **Tower Up** (`tower`): stacking game with slicing overhangs, perfect drops, wind gusts, WIND/SPEED/SHRINK powers.
- **Reference pass** (Ozen's `references/` screenshots + videos): Kart 'View: Chase cam' (default) = split screen, one fake-3D
  camera per human (`public/js/games/kart3d.js`: pinhole projection of the flat track, near-plane clipped polygons, cached
  billboards/panoramas, shaded boxes for karts/buildings), stick left/right steers, stick down brakes; 'Whole track' = old view.
  Football: close TV camera (VIEW_W 820), circular mowing stripes, cyan ring + arrow on human players, compact top-left
  scoreboard, new 'Full teams (7-a-side)' mode (3-2-1 formation, SLOTS7).
- **Feedback pass 2** (Ozen: football players crowd the ball, kart too sensitive + no sense of direction):
  Football AI leaves the press to a nearby human (no 2nd presser), wider/less ball-pulled formation, 130-170 personal
  space round the ball, teammate spacing. Kart chase steering: dead zone + response curve + smoothed wheel, slightly
  less lock at top speed, 'Steering assist' option (hands off = lines up with the road); road arrows, chevron boards
  on bends, next-bend sign at the top of each view, U-turn arrow + phone buzz/hint when going the wrong way.
Dev helper: `node tools/bots.js CODE gameId [players] [opts-json] [secs]` fakes phones to watch a game on the big screen.
Next: Ozen's feedback from the play-test; restyle Snake/Quiz/Tap; ideas not built yet: Slime Volley,
Lava Rising, Dodgeball, Zombie Survival (co-op), Mini Golf, Draw & Guess, Imposter, Bluff Trivia, Most Likely To
(party games need new phone modes: text entry, drawing, voting). Tilt steering needs HTTPS.

## Working style
- Discuss and agree on the design before building anything big.
- Add tests to `test/run.js` for every new game (a headless simulation with bot inputs, at least).
- Keep the keyboard controls working for laptop testing.
