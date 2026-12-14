'use strict';

// PP_TIME_SCALE only exists so automated tests can run fast. Leave unset normally.
const TIME_SCALE = Math.max(0.1, Number(process.env.PP_TIME_SCALE) || 1);

/** Scale a phase duration (seconds). */
const ts = (s) => s / TIME_SCALE;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r1 = (v) => Math.round(v * 10) / 10;

function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- computer players (shared settings)
// Every game with computer players uses the same two setup options:
//   <countId>  how many computer players to add (0 = none)
//   cpulvl     Easy / Normal / Hard
// k: decision quality (multiplies "do something smart" chances), think: multiplies the time between decisions,
// speed: movement speed multiplier, aim: aim error multiplier (bigger = sloppier).
const BOT_LEVELS = {
  easy: { id: 'easy', k: 0.5, think: 1.9, speed: 0.82, aim: 2.2 },
  normal: { id: 'normal', k: 0.85, think: 1, speed: 0.94, aim: 1 },
  hard: { id: 'hard', k: 1.25, think: 0.6, speed: 1.02, aim: 0.45 },
};
const botLevel = (opts, id = 'cpulvl') => BOT_LEVELS[(opts || {})[id]] || BOT_LEVELS.normal;
const levelOption = (id = 'cpulvl', label = 'Computer level') => ({
  id, label, def: 'normal',
  choices: [{ v: 'easy', label: 'Easy' }, { v: 'normal', label: 'Normal' }, { v: 'hard', label: 'Hard' }],
});
/** "Computer players" option: None or fill the match up to each size in `fills`. */
const fillOption = (id, label, fills, def) => ({
  id, label, def,
  choices: [{ v: 0, label: 'None' }, ...fills.map((n) => ({ v: n, label: `Fill to ${n}` }))],
});

module.exports = { ts, clamp, r1, shuffle, TIME_SCALE, BOT_LEVELS, botLevel, levelOption, fillOption };
