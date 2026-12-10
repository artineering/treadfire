// The ballistic solver: turns an aim distance into a barrel pitch and charge,
// and gives a shell's analytic position. The server, the ranging marker and
// the bots all use these, so they agree on where a shot lands.
import { TANK, SHELL, ARCS, clamp } from './constants.js';

// The barrel tip relative to the tank's center, for a pitch (turret frame:
// [forward, up]).
export function tipOffset(pitch) {
  return [TANK.breechZ + TANK.barrelLength * Math.cos(pitch), TANK.muzzleY + TANK.barrelLength * Math.sin(pitch)];
}

// Horizontal distance from the tank center to where a shell lands on flat
// ground, fired at `pitch` with `speed`.
export function rangeOf(pitch, speed) {
  const [f, h] = tipOffset(pitch);
  const vx = speed * Math.cos(pitch), vy = speed * Math.sin(pitch), g = SHELL.gravity;
  const t = (vy + Math.sqrt(vy * vy + 2 * g * h)) / g;
  return f + vx * t;
}

export function clampDist(arc, d) {
  const a = ARCS[arc];
  return clamp(Number.isFinite(d) ? d : a.minD, a.minD, a.maxD);
}

// Solve the aim distance for an arc ('low' or 'high'). Returns { pitch, speed }.
const cache = new Map();
export function solve(arc, d) {
  d = clampDist(arc, d);
  const key = arc + Math.round(d * 100);
  const hit = cache.get(key);
  if (hit) return hit;
  let out;
  if (arc === 'high') {
    const p = ARCS.high.pitch;
    let lo = ARCS.high.minSpeed, hi = ARCS.high.maxSpeed;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (rangeOf(p, m) < d) lo = m; else hi = m;
    }
    out = { pitch: p, speed: (lo + hi) / 2 };
  } else {
    let lo = ARCS.low.minPitch, hi = ARCS.low.maxPitch;
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (rangeOf(m, SHELL.charge) < d) lo = m; else hi = m;
    }
    out = { pitch: (lo + hi) / 2, speed: SHELL.charge };
  }
  if (cache.size > 20000) cache.clear();
  cache.set(key, out);
  return out;
}

// World muzzle position and launch velocity for a tank state
// ({x, y, z, tYaw, pitch}) with a charge speed. `side` offsets sideways
// (Twin Barrel: ±0.6 m).
export function muzzle(tank, speed, side = 0) {
  const [f, h] = tipOffset(tank.pitch);
  const s = Math.sin(tank.tYaw), c = Math.cos(tank.tYaw);
  // Sideways axis (local +X) is (cos, -sin) in world x/z.
  const p = [tank.x + s * f + c * side, tank.y + h, tank.z + c * f - s * side];
  const hv = speed * Math.cos(tank.pitch);
  const v = [s * hv, speed * Math.sin(tank.pitch), c * hv];
  return { p, v };
}

// Analytic shell position t seconds after launch from p with velocity v.
export function shellAt(p, v, t, out = [0, 0, 0]) {
  out[0] = p[0] + v[0] * t;
  out[1] = p[1] + v[1] * t - 0.5 * SHELL.gravity * t * t;
  out[2] = p[2] + v[2] * t;
  return out;
}

export function shellVel(v, t, out = [0, 0, 0]) {
  out[0] = v[0];
  out[1] = v[1] - SHELL.gravity * t;
  out[2] = v[2];
  return out;
}
