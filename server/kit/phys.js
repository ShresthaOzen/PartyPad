'use strict';
/**
 * Small 2D physics helpers shared by action games (Sumo now; Football, Tanks later).
 * Bodies are plain objects: { x, y, vx, vy, r, m }  (r = radius, m = mass, default 1)
 */

const len = (x, y) => Math.hypot(x, y);

/** Limit a vector to max length. Returns [x, y]. */
function clampLen(x, y, max) {
  const l = Math.hypot(x, y);
  if (l <= max || l === 0) return [x, y];
  return [(x / l) * max, (y / l) * max];
}

/** Exponential velocity damping (frame-rate independent). */
function damp(b, k, dt) {
  const f = Math.exp(-k * dt);
  b.vx *= f;
  b.vy *= f;
}

/** Move a body by its velocity. */
function integrate(b, dt) {
  b.x += b.vx * dt;
  b.y += b.vy * dt;
}

/**
 * Resolve overlap + bounce between two circles, respecting mass.
 * Returns the closing speed of the impact (0 if they were not touching / separating).
 */
function collideCircles(a, b, e = 0.9) {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const rr = (a.r || 0) + (b.r || 0);
  let d = Math.hypot(dx, dy);
  if (d >= rr) return 0;
  if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
  const nx = dx / d;
  const ny = dy / d;
  const ia = 1 / (a.m || 1);
  const ib = 1 / (b.m || 1);
  const sum = ia + ib;
  // push apart, lighter body moves more
  const overlap = rr - d;
  a.x -= nx * overlap * (ia / sum);
  a.y -= ny * overlap * (ia / sum);
  b.x += nx * overlap * (ib / sum);
  b.y += ny * overlap * (ib / sum);
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vn >= 0) return 0;
  const j = (-(1 + e) * vn) / sum;
  a.vx -= j * ia * nx;
  a.vy -= j * ia * ny;
  b.vx += j * ib * nx;
  b.vy += j * ib * ny;
  return -vn;
}

/**
 * Keep a circle inside an axis-aligned box, bouncing off the walls.
 * Returns which walls were hit as a string of letters: l, r, t, b ('' if none).
 */
function bounceInRect(b, minX, minY, maxX, maxY, e = 0.8) {
  let hit = '';
  const r = b.r || 0;
  if (b.x - r < minX) { b.x = minX + r; if (b.vx < 0) b.vx = -b.vx * e; hit += 'l'; }
  if (b.x + r > maxX) { b.x = maxX - r; if (b.vx > 0) b.vx = -b.vx * e; hit += 'r'; }
  if (b.y - r < minY) { b.y = minY + r; if (b.vy < 0) b.vy = -b.vy * e; hit += 't'; }
  if (b.y + r > maxY) { b.y = maxY - r; if (b.vy > 0) b.vy = -b.vy * e; hit += 'b'; }
  return hit;
}

/** Push a circle out of an axis-aligned rectangle (walls, crates). Returns true if it collided. */
function circleVsRect(b, rx, ry, rw, rh, e = 0.6) {
  const cx = Math.max(rx, Math.min(b.x, rx + rw));
  const cy = Math.max(ry, Math.min(b.y, ry + rh));
  let dx = b.x - cx;
  let dy = b.y - cy;
  const r = b.r || 0;
  let d = Math.hypot(dx, dy);
  if (d >= r) return false;
  if (d < 1e-6) {
    // centre is inside the rect: push out along the shortest axis
    const left = b.x - rx, right = rx + rw - b.x, top = b.y - ry, bottom = ry + rh - b.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) { dx = -1; dy = 0; } else if (m === right) { dx = 1; dy = 0; } else if (m === top) { dx = 0; dy = -1; } else { dx = 0; dy = 1; }
    d = 0;
    b.x = (dx ? (dx < 0 ? rx : rx + rw) : b.x) + dx * r;
    b.y = (dy ? (dy < 0 ? ry : ry + rh) : b.y) + dy * r;
  } else {
    dx /= d; dy /= d;
    b.x = cx + dx * r;
    b.y = cy + dy * r;
  }
  const vn = b.vx * dx + b.vy * dy;
  if (vn < 0) {
    b.vx -= (1 + e) * vn * dx;
    b.vy -= (1 + e) * vn * dy;
  }
  return true;
}

module.exports = { len, clampLen, damp, integrate, collideCircles, bounceInRect, circleVsRect };
