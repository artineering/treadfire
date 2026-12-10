// The three arenas as data. Coordinates in meters from the center: x east,
// z south (north is −z). Every placement's collider comes from
// game/shared/props.js; boundary dressing (cliff band, outer mesas) has none.
import { rng } from './rng.js';
import { collidersFor } from './props.js';
import { footOutline, boundsDist } from './collision.js';

const TAU = Math.PI * 2;
// A yaw that makes a prop's local +Z face the point (tx, tz).
const face = (x, z, tx = 0, tz = 0) => Math.atan2(tx - x, tz - z);
// A yaw that lays a prop's long axis (local X) along the direction (dx, dz).
const along = (dx, dz) => Math.atan2(-dz, dx);

// Touching segments of `len` from (x0, z0) to (x1, z1).
function run(type, x0, z0, x1, z1, len, extra = {}) {
  const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L / len));
  const step = n === 1 ? 0 : (L - len) / (n - 1), rot = along(x1 - x0, z1 - z0);
  const ux = (x1 - x0) / L, uz = (z1 - z0) / L, out = [];
  for (let i = 0; i < n; i++) {
    const d = len / 2 + i * step;
    out.push({ type, x: x0 + ux * d, z: z0 + uz * d, rot, ...extra });
  }
  return out;
}

// Move a dressing placement straight outward until its footprint is wholly
// outside the collision line (with 1 m to spare).
function pushOut(pl, bounds) {
  const d = Math.hypot(pl.x, pl.z) || 1, ux = pl.x / d, uz = pl.z / d;
  for (let k = 0; k < 60; k++) {
    const inside = collidersFor(pl).some(p => footOutline(p, 1).some(([x, z]) => boundsDist(bounds, x, z) > -1));
    if (!inside) break;
    pl.x += ux; pl.z += uz;
  }
  return pl;
}

// Boundary dressing: the cliff band standing on the line, and mesas and
// boulders outside it, so the skyline is broken against the stars.
function dressCircle(r, seed) {
  const rand = rng(seed), out = [];
  const n = Math.ceil((TAU * r) / 27);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, rr = r + 1.5;
    out.push({ type: 'cliff', seed: seed + i, length: 30, x: Math.cos(a) * rr, z: Math.sin(a) * rr, rot: Math.PI / 2 - a });
  }
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU + rand() * 0.3, rr = r + 16 + rand() * 18;
    out.push(pushOut({ type: 'mesa', seed: seed * 7 + i, height: 14 + rand() * 9, radius: 10 + rand() * 6, x: Math.cos(a) * rr, z: Math.sin(a) * rr, rot: rand() * TAU, sx: 0.8 + rand() * 0.5, sz: 0.8 + rand() * 0.5 }, { kind: 'circle', r }));
  }
  for (let i = 0; i < 10; i++) {
    const a = rand() * TAU, rr = r + 6 + rand() * 6;
    out.push(pushOut({ type: 'boulder', seed: seed * 13 + i, height: 3 + rand() * 3, x: Math.cos(a) * rr, z: Math.sin(a) * rr, rot: rand() * TAU }, { kind: 'circle', r }));
  }
  return out;
}

function dressRect(hx, hz, seed) {
  const rand = rng(seed), out = [];
  const sides = [
    [-hx, -hz - 1.5, hx, -hz - 1.5], [hx, hz + 1.5, -hx, hz + 1.5],
    [-hx - 1.5, hz, -hx - 1.5, -hz], [hx + 1.5, -hz, hx + 1.5, hz],
  ];
  let k = 0;
  for (const [x0, z0, x1, z1] of sides) {
    // Run a little past each corner so the corners close.
    const ux = Math.sign(x1 - x0), uz = Math.sign(z1 - z0);
    for (const seg of run('cliff', x0 - ux * 3, z0 - uz * 3, x1 + ux * 3, z1 + uz * 3, 30)) out.push({ ...seg, seed: seed + k++, length: 30 });
  }
  for (let i = 0; i < 16; i++) {
    const t = rand(), side = i % 4, off = 16 + rand() * 18;
    const x = side < 2 ? (t * 2 - 1) * (hx + 10) : (side === 2 ? -1 : 1) * (hx + off);
    const z = side < 2 ? (side === 0 ? -1 : 1) * (hz + off) : (t * 2 - 1) * (hz + 10);
    out.push(pushOut({ type: 'mesa', seed: seed * 7 + i, height: 14 + rand() * 9, radius: 10 + rand() * 6, x, z, rot: rand() * TAU, sx: 0.8 + rand() * 0.5, sz: 0.8 + rand() * 0.5 }, { kind: 'rect', hx, hz }));
  }
  for (let i = 0; i < 12; i++) {
    const t = rand(), side = i % 4, off = 6 + rand() * 6;
    const x = side < 2 ? (t * 2 - 1) * hx : (side === 2 ? -1 : 1) * (hx + off);
    const z = side < 2 ? (side === 0 ? -1 : 1) * (hz + off) : (t * 2 - 1) * hz;
    out.push(pushOut({ type: 'boulder', seed: seed * 13 + i, height: 3 + rand() * 3, x, z, rot: rand() * TAU }, { kind: 'rect', hx, hz }));
  }
  return out;
}

// ---- Dustbowl Yard ----------------------------------------------------------

function dustbowl() {
  const props = [{ type: 'crane', x: 0, z: 0, rot: 0 }];
  // The barricade ring at 45 m, gaps of 12 m at N, E, S and W.
  const R = 45, gapHalf = 6 / R + 3 / R;
  for (let q = 0; q < 4; q++) {
    const a0 = (q * Math.PI) / 2 + gapHalf, a1 = ((q + 1) * Math.PI) / 2 - gapHalf;
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * i) / (n - 1);
      props.push({ type: 'barricade', x: Math.cos(a) * R, z: Math.sin(a) * R, rot: Math.PI / 2 - a });
    }
  }
  // Bunkers at 65 m on the diagonals, facing the center.
  for (let q = 0; q < 4; q++) {
    const a = Math.PI / 4 + (q * Math.PI) / 2, x = Math.cos(a) * 65, z = Math.sin(a) * 65;
    props.push({ type: 'bunker', x, z, rot: face(x, z) });
  }
  // Boulders, wrecks and crate stacks between.
  for (let q = 0; q < 4; q++) {
    const a = Math.PI / 8 + (q * Math.PI) / 2, b = (3 * Math.PI) / 8 + (q * Math.PI) / 2;
    props.push({ type: 'boulder', seed: 11 + q, height: 3, x: Math.cos(a) * 72, z: Math.sin(a) * 72, rot: q });
    props.push({ type: 'wreck', x: Math.cos(b) * 62, z: Math.sin(b) * 62, rot: b + 0.6 });
    const c = Math.PI / 4 + (q * Math.PI) / 2;
    props.push({ type: 'crates', seed: 21 + q, x: Math.cos(c) * 28, z: Math.sin(c) * 28, rot: c });
  }
  // The two bases: a pad in a U of barricades, backed by a bunker.
  for (const sx of [-1, 1]) {
    props.push(...run('barricade', sx * 86.5, -6.4, sx * 74.5, -6.4, 6));
    props.push(...run('barricade', sx * 86.5, 6.4, sx * 74.5, 6.4, 6));
    props.push(...run('barricade', sx * 86, -6.2, sx * 86, 6.2, 6));
    props.push({ type: 'bunker', x: sx * 89, z: 0, rot: face(sx * 89, 0) });
  }
  const spawns = [];
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * TAU, x = Math.cos(a) * 85, z = Math.sin(a) * 85;
    spawns.push([x, z, face(x, z)]);
  }
  const d = 56 / Math.SQRT2;
  return {
    id: 'dustbowl', name: 'Dustbowl Yard',
    bounds: { kind: 'circle', r: 100 },
    props, dressing: dressCircle(100, 101), spawns,
    pads: { rust: [-78, 0], teal: [78, 0] },
    crates: [
      { mod: 'twin', x: 0, z: 0 }, { mod: 'hop', x: 0, z: -38 }, { mod: 'nitro', x: 0, z: 38 },
      { mod: 'ricochet', x: d, z: -d }, { mod: 'bulwark', x: -d, z: d },
      { mod: 'repair', x: -d, z: -d }, { mod: 'repair', x: d, z: d },
    ],
    decals: [{ kind: 'disc', x: 0, z: 0, r: 22, color: '#151C2E' }],
    look: { horizon: '#141C38', fog: '#0A0F1E', fogDensity: 0.0085, moon: [-0.45, 0.62, -0.64], moonSize: 1, ground: '#0E1424', grid: '#1F2C4A' },
  };
}

// ---- Twin Mesas -------------------------------------------------------------

function mesas() {
  const props = [];
  for (const sx of [-1, 1]) {
    props.push({ type: 'mesa', seed: sx < 0 ? 4 : 9, height: 18, radius: 17, x: sx * 68, z: 0, rot: sx < 0 ? 0 : Math.PI });
    // Base bunkers, facing the middle.
    for (const sz of [-1, 1]) props.push({ type: 'bunker', x: sx * 105, z: sz * 22, rot: face(sx * 105, sz * 22, 0, sz * 22) });
    // Flank passes: barricade pairs and crate stacks.
    for (const sz of [-1, 1]) {
      props.push(...run('barricade', sx * 52, sz * 44, sx * 52, sz * 56, 6));
      props.push({ type: 'bunker', x: sx * 25, z: sz * 50, rot: face(sx * 25, sz * 50, 0, sz * 50) });
      props.push({ type: 'crates', seed: 30 + (sx + 1) * 2 + (sz + 1), x: sx * 82, z: sz * 50, rot: 0.4 * sx });
    }
  }
  // The dry riverbed, lined with boulders.
  let k = 0;
  for (const sz of [-1, 1]) for (const x of [-30, -15, 0, 15, 30]) {
    props.push({ type: 'boulder', seed: 50 + k++, height: 2.6, x: x + sz * 3, z: sz * 13, rot: k });
  }
  const spawns = [];
  for (const sx of [-1, 1]) {
    for (const [x, z] of [[100, -12], [100, 12], [112, -40], [112, 40], [90, -64], [90, 64], [112, 0]]) {
      spawns.push([sx * x, z, face(sx * x, z)]);
    }
  }
  return {
    id: 'mesas', name: 'Twin Mesas',
    bounds: { kind: 'rect', hx: 120, hz: 75 },
    props, dressing: dressRect(120, 75, 202), spawns,
    pads: { rust: [-105, 0], teal: [105, 0] },
    crates: [
      { mod: 'twin', x: 0, z: 0 }, { mod: 'nitro', x: 0, z: -55 }, { mod: 'ricochet', x: 0, z: 55 },
      { mod: 'hop', x: -45, z: 25 }, { mod: 'hop', x: 45, z: -25 },
      { mod: 'repair', x: -95, z: 40 }, { mod: 'repair', x: 95, z: -40 },
    ],
    decals: [{ kind: 'band', x: 0, z: 0, w: 90, h: 22, color: '#0B101D' }],
    look: { horizon: '#1E1838', fog: '#100D1E', fogDensity: 0.008, moon: [0, 0.38, -0.92], moonSize: 1.7, ground: '#100F22', grid: '#262546' },
  };
}

// ---- Rustwater Flats --------------------------------------------------------

function rustwater() {
  const props = [];
  // Pipelines along z = 0, a 40 m gap in the middle.
  props.push(...run('pipes', 20, 0, 80, 0, 12, { length: 12 }));
  props.push(...run('pipes', -20, 0, -80, 0, 12, { length: 12 }));
  // Diagonal runs near the bases, each with a 12 m gap.
  for (const sx of [-1, 1]) {
    const bx = sx * 105, bz = sx * 70;
    props.push(...run('pipes', bx - sx * 0, bz - sx * 34, bx - sx * 24, bz - sx * 58, 12, { length: 12 }).map(p => ({ ...p })));
    props.push(...run('pipes', bx - sx * 33, bz - sx * 20, bx - sx * 57, bz - sx * 8, 12, { length: 12 }));
    // Three silos about 14 m from the pad.
    for (const a of [0.3, 2.4, 4.5]) {
      const ang = a + (sx < 0 ? 0 : Math.PI);
      props.push({ type: 'silo', x: bx + Math.cos(ang) * 14, z: bz + Math.sin(ang) * 14, rot: ang });
    }
  }
  // Lone silos, wrecks and boulders in the open.
  props.push({ type: 'silo', x: -35, z: 52, rot: 0 }, { type: 'silo', x: 35, z: -52, rot: 0 });
  props.push({ type: 'wreck', x: -48, z: 24, rot: 0.7 }, { type: 'wreck', x: 48, z: -24, rot: 2.1 });
  props.push({ type: 'wreck', x: 18, z: 40, rot: 1.3 }, { type: 'wreck', x: -18, z: -40, rot: -0.4 });
  props.push({ type: 'boulder', seed: 71, height: 3, x: -90, z: 30 }, { type: 'boulder', seed: 72, height: 3, x: 90, z: -30 });
  props.push({ type: 'boulder', seed: 73, height: 2.6, x: 0, z: 24 }, { type: 'boulder', seed: 74, height: 2.6, x: 0, z: -24 });
  props.push({ type: 'crates', seed: 75, x: -70, z: 72 }, { type: 'crates', seed: 76, x: 70, z: -72 });
  const spawns = [];
  for (const sx of [-1, 1]) {
    for (const [x, z] of [[118, 88], [118, 50], [118, 10], [96, 88], [70, 88], [118, -30], [86, -56], [40, 88]]) {
      const X = -sx * x, Z = -sx * z;
      spawns.push([X, Z, face(X, Z)]);
    }
  }
  return {
    id: 'rustwater', name: 'Rustwater Flats',
    bounds: { kind: 'rect', hx: 130, hz: 100 },
    props, dressing: dressRect(130, 100, 303), spawns,
    pads: { rust: [-105, -70], teal: [105, 70] },
    crates: [
      { mod: 'twin', x: 0, z: 0 }, { mod: 'hop', x: -60, z: 50 }, { mod: 'hop', x: 60, z: -50 },
      { mod: 'bulwark', x: 0, z: 80 }, { mod: 'ricochet', x: 0, z: -80 },
      { mod: 'repair', x: -70, z: -20 }, { mod: 'repair', x: 70, z: 20 },
    ],
    decals: [
      { kind: 'disc', x: -40, z: -60, r: 26, color: '#1A2436' }, { kind: 'disc', x: 55, z: 62, r: 30, color: '#1A2436' },
      { kind: 'disc', x: 10, z: -5, r: 18, color: '#172133' },
    ],
    look: { horizon: '#10262A', fog: '#08171A', fogDensity: 0.0065, moon: [0.55, 0.5, 0.67], moonSize: 1.2, ground: '#0D1820', grid: '#1C3038' },
  };
}

export const MAPS = { dustbowl: dustbowl(), mesas: mesas(), rustwater: rustwater() };
export const MAP_IDS = Object.keys(MAPS);
