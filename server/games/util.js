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

module.exports = { ts, clamp, r1, shuffle, TIME_SCALE };
