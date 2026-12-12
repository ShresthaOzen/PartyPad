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
- `public/js/common.js` – graphics kit: `PP.canvasStage`, `PP.draw.*` (token, text, cached emoji, banner), `PP.fx()` (particles, shake), `PP.sfx`, `PP.settings.low`.
- `public/js/play.js` – phone controllers: `pad` (joystick + up to 3 press/release buttons, landscape), `dpad`, `answers`, `tap`, `wait`, plus setup/lobby/results screens.
- Template for new action games: `sumo` (server + renderer).

## Hard constraints
- The host laptop has Intel Iris Xe integrated graphics: **2D canvas only**, flat clean style, no WebGL/3D,
  no per-frame shadowBlur/filters. Every renderer must respect `PP.settings.low` (skip gradients/glow, fewer particles).
  Check with the FPS counter (key F); aim for 60 FPS, never below ~40.
- Phone controls: at most joystick + 3 big buttons, generous timing windows (Wi-Fi adds 20–50 ms), vibration via `ctx.buzz`.
- 2–4 players is the main target (lobby supports up to 8).
- No external assets or CDNs required; everything works offline on a LAN.

## Roadmap (build one game at a time, test it with friends before the next)
1. **Football** (next): top-down, Haxball-style, 1v1 / 2v2, joystick + KICK (hold to power) + SPRINT/TACKLE, 3-minute matches, golden goal, teams via the setup screen.
   Open decisions to ask Ozen about: 3 players → 2v1 or 2v2 with a bot? Goalkeepers or not?
2. **Fighter** (Street Fighter style): side view, 4 characters with different specials, joystick + PUNCH/KICK/SPECIAL, hit-stop and screen shake.
   Open decision: 1v1 health bars vs Smash-style knockouts for up to 4 (or both modes).
3. **Tank Battle**: top-down, bouncing bullets, destructible crates.
4. **Bomb Arena**: Bomberman-style grid with power-ups.
Other ideas discussed: Kart Rush (tilt steering), Slime Volley, Draw & Guess, Imposter.

## Working style
- Discuss and agree on the design before building anything big.
- Add tests to `test/run.js` for every new game (a headless simulation with bot inputs, at least).
- Keep the keyboard controls working for laptop testing.
