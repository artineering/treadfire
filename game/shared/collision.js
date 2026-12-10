// Collision shared by the server and the client: prop colliders, the arena
// boundary, tank hit boxes, the swept shell test and the tank circle push-out.
//
// A collider piece is one of:
//   { k: 'box', x, z, rot, hx, hz, y0, y1 }   oriented box (half sizes)
//   { k: 'cyl', x, z, r, y0, y1 }             upright cylinder
//   { k: 'fru', x, z, pts, s, y0, y1 }        polygon frustum: the outline pts
//                                             ([x, z] around x, z) at y0,
//                                             scaled by s at y1 (mesa tiers)
// A prop has one or more pieces. Tanks collide with pieces that start at the
// ground (y0 < 0.3); shells with every piece.
import { TANK, clamp } from './constants.js';

const CELL = 8;

export function makeWorld(map, pieces) {
  const b = map.bounds;
  const ext = (b.kind === 'circle' ? b.r : Math.max(b.hx, b.hz)) + 40;
  const n = Math.ceil((ext * 2) / CELL);
  const grid = new Array(n * n);
  const world = { map, bounds: b, pieces: [], grid, n, ext, cliff: map.cliffHeight ?? 10 };
  for (const piece of pieces) addPiece(world, piece);
  return world;
}

function prepare(p) {
  if (p.k === 'box') {
    p.c = Math.cos(p.rot || 0);
    p.s = Math.sin(p.rot || 0);
    p.br = Math.hypot(p.hx, p.hz);
  } else if (p.k === 'cyl') {
    p.br = p.r;
  } else if (p.k === 'fru') {
    p.br = Math.max(...p.pts.map(([x, z]) => Math.hypot(x, z)));
  }
  p.ground = p.y0 < 0.3;
  return p;
}

export function addPiece(world, piece) {
  prepare(piece);
  piece.id = world.pieces.length;
  world.pieces.push(piece);
  const { n, ext } = world;
  const x0 = Math.max(0, Math.floor((piece.x - piece.br + ext) / CELL));
  const x1 = Math.min(n - 1, Math.floor((piece.x + piece.br + ext) / CELL));
  const z0 = Math.max(0, Math.floor((piece.z - piece.br + ext) / CELL));
  const z1 = Math.min(n - 1, Math.floor((piece.z + piece.br + ext) / CELL));
  for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
    const k = i * n + j;
    (world.grid[k] ||= []).push(piece);
  }
}

const EMPTY = [];
export function piecesNear(world, x, z) {
  const i = Math.floor((x + world.ext) / CELL), j = Math.floor((z + world.ext) / CELL);
  if (i < 0 || j < 0 || i >= world.n || j >= world.n) return EMPTY;
  return world.grid[i * world.n + j] || EMPTY;
}

// ---- Point tests ------------------------------------------------------------

function toLocal(p, x, z) {
  const dx = x - p.x, dz = z - p.z;
  return [dx * p.c - dz * p.s, dx * p.s + dz * p.c];
}

function pointInPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Scale factor of a frustum's outline at height y.
const fruScale = (p, y) => 1 - (1 - p.s) * clamp((y - p.y0) / (p.y1 - p.y0), 0, 1);

export function inside(p, x, y, z) {
  if (y < p.y0 || y > p.y1) return false;
  if (p.k === 'box') {
    const [lx, lz] = toLocal(p, x, z);
    return Math.abs(lx) <= p.hx && Math.abs(lz) <= p.hz;
  }
  if (p.k === 'cyl') return (x - p.x) ** 2 + (z - p.z) ** 2 <= p.r * p.r;
  const k = fruScale(p, y);
  return pointInPoly(p.pts, (x - p.x) / k, (z - p.z) / k);
}

// The outward surface normal of a piece near a point on (or just inside) it.
function normalOf(p, x, y, z) {
  if (p.k === 'box') {
    const [lx, lz] = toLocal(p, x, z);
    const ex = p.hx - Math.abs(lx), ez = p.hz - Math.abs(lz), ey = p.y1 - y, eb = y - p.y0;
    const m = Math.min(ex, ez, ey, eb);
    if (m === ey) return [0, 1, 0];
    if (m === eb) return [0, -1, 0];
    // Local axis back to world: local x is (c, -s), local z is (s, c).
    if (m === ex) { const sg = Math.sign(lx) || 1; return [sg * p.c, 0, -sg * p.s]; }
    const sg = Math.sign(lz) || 1;
    return [sg * p.s, 0, sg * p.c];
  }
  if (p.k === 'cyl') {
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1;
    if (p.y1 - y < p.r - d) return [0, 1, 0];
    return [dx / d, 0, dz / d];
  }
  // Frustum: the nearest side face, tilted by the taper, or the top.
  const k = fruScale(p, y);
  const lx = (x - p.x) / k, lz = (z - p.z) / k;
  let best = Infinity, n = [0, 1, 0];
  for (let i = 0, j = p.pts.length - 1; i < p.pts.length; j = i++) {
    const d = segDist(p.pts[j], p.pts[i], lx, lz);
    if (d < best) {
      best = d;
      const ex = p.pts[i][0] - p.pts[j][0], ez = p.pts[i][1] - p.pts[j][1];
      n = [ez, 0, -ex];
    }
  }
  if (p.y1 - y < best * k) return [0, 1, 0];
  // Orient outward (outlines may wind either way) and tilt by the slope.
  const mx = (x - p.x), mz = (z - p.z);
  if (n[0] * mx + n[2] * mz < 0) { n[0] = -n[0]; n[2] = -n[2]; }
  const hl = Math.hypot(n[0], n[2]) || 1;
  const slope = ((1 - p.s) * Math.hypot(mx, mz) / k) / (p.y1 - p.y0);
  const out = [n[0] / hl, slope, n[2] / hl];
  const l = Math.hypot(...out);
  return [out[0] / l, out[1] / l, out[2] / l];
}

function segDist([ax, az], [bx, bz], x, z) {
  const ex = bx - ax, ez = bz - az;
  const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
  return Math.hypot(ax + ex * t - x, az + ez * t - z);
}

function closestOnSeg([ax, az], [bx, bz], x, z) {
  const ex = bx - ax, ez = bz - az;
  const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
  return [ax + ex * t, az + ez * t];
}

export function outOfBounds(b, x, z, margin = 0) {
  if (b.kind === 'circle') return x * x + z * z > (b.r - margin) ** 2;
  return Math.abs(x) > b.hx - margin || Math.abs(z) > b.hz - margin;
}

// ---- Tank hit boxes ---------------------------------------------------------

// Is the point inside a tank's hull or turret box? t = {x, y, z, rot}.
export function insideTank(t, x, y, z) {
  const ly = y - t.y;
  if (ly < 0 || ly > TANK.turretTop) return false;
  const dx = x - t.x, dz = z - t.z;
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  if (ly <= TANK.hullHeight) return Math.abs(lx) <= TANK.hullHalf[0] && Math.abs(lz) <= TANK.hullHalf[1];
  return Math.abs(lx) <= TANK.turretHalf[0] && Math.abs(lz + 0.1) <= TANK.turretHalf[1];
}

// ---- The swept shell test ---------------------------------------------------

const STEP = 0.2;

// What is at a point? Returns null or { kind, piece?, tank?, }.
function probe(world, tanks, skip, x, y, z) {
  if (y <= 0) return { kind: 'ground' };
  if (outOfBounds(world.bounds, x, z) && y < world.cliff) return { kind: 'cliff' };
  for (const p of piecesNear(world, x, z)) if (inside(p, x, y, z)) return { kind: 'prop', piece: p };
  if (tanks) for (const t of tanks) {
    if (t === skip) continue;
    if (Math.abs(x - t.x) < 3 && Math.abs(z - t.z) < 3 && insideTank(t, x, y, z)) return { kind: 'tank', tank: t };
  }
  return null;
}

// Sweep the segment a → b. Returns null, or { f (0..1 along it), p, n, kind,
// piece, tank }. `tanks` is a list of {x, y, z, rot, ...}; `skip` is ignored
// (the shooter, for the first moments of flight).
export function sweep(world, a, b, tanks, skip) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const steps = Math.max(1, Math.ceil(len / STEP));
  let prev = 0;
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    const hit = probe(world, tanks, skip, a[0] + dx * f, a[1] + dy * f, a[2] + dz * f);
    if (!hit) { prev = f; continue; }
    // Bisect between the last free sample and this one for the surface.
    let lo = prev, hi = f, h = hit;
    for (let k = 0; k < 10; k++) {
      const m = (lo + hi) / 2;
      const hm = probe(world, tanks, skip, a[0] + dx * m, a[1] + dy * m, a[2] + dz * m);
      if (hm) { hi = m; h = hm; } else lo = m;
    }
    const p = [a[0] + dx * hi, a[1] + dy * hi, a[2] + dz * hi];
    let n;
    if (h.kind === 'ground') { n = [0, 1, 0]; p[1] = 0; }
    else if (h.kind === 'cliff') n = cliffNormal(world.bounds, p[0], p[2]);
    else if (h.kind === 'prop') n = normalOf(h.piece, p[0], p[1], p[2]);
    else n = [-dx / len, -dy / len, -dz / len];
    return { f: hi, p, n, kind: h.kind, piece: h.piece, tank: h.tank };
  }
  return null;
}

function cliffNormal(b, x, z) {
  if (b.kind === 'circle') { const d = Math.hypot(x, z) || 1; return [-x / d, 0, -z / d]; }
  return Math.abs(x) / b.hx > Math.abs(z) / b.hz ? [-Math.sign(x), 0, 0] : [0, 0, -Math.sign(z)];
}

// ---- Tank circle against props and the boundary -----------------------------

// Push a circle (x, z, radius r) out of a ground piece. Returns the push
// [px, pz] or null.
export function circlePush(p, x, z, r) {
  if (p.k === 'cyl') {
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    const m = p.r + r - d;
    if (m <= 0) return null;
    if (d < 1e-6) return [m, 0];
    return [(dx / d) * m, (dz / d) * m];
  }
  if (p.k === 'box') {
    const [lx, lz] = toLocal(p, x, z);
    const cx = clamp(lx, -p.hx, p.hx), cz = clamp(lz, -p.hz, p.hz);
    let px, pz;
    if (cx === lx && cz === lz) {
      // Center inside: out along the nearest face.
      const ex = p.hx - Math.abs(lx), ez = p.hz - Math.abs(lz);
      if (ex < ez) { px = (Math.sign(lx) || 1) * (ex + r); pz = 0; }
      else { px = 0; pz = (Math.sign(lz) || 1) * (ez + r); }
    } else {
      const ox = lx - cx, oz = lz - cz, d = Math.hypot(ox, oz);
      if (d >= r) return null;
      px = (ox / d) * (r - d); pz = (oz / d) * (r - d);
    }
    // Local to world.
    return [px * p.c + pz * p.s, -px * p.s + pz * p.c];
  }
  // Frustum: against its base outline.
  const lx = x - p.x, lz = z - p.z;
  let best = Infinity, cp = null;
  for (let i = 0, j = p.pts.length - 1; i < p.pts.length; j = i++) {
    const q = closestOnSeg(p.pts[j], p.pts[i], lx, lz);
    const d = Math.hypot(q[0] - lx, q[1] - lz);
    if (d < best) { best = d; cp = q; }
  }
  const inPoly = pointInPoly(p.pts, lx, lz);
  if (!inPoly && best >= r) return null;
  const ox = lx - cp[0], oz = lz - cp[1], d = best || 1e-6;
  if (inPoly) return [(-ox / d) * (d + r), (-oz / d) * (d + r)];
  return [(ox / d) * (r - d), (oz / d) * (r - d)];
}

export function boundsPush(b, x, z, r) {
  if (b.kind === 'circle') {
    const d = Math.hypot(x, z), m = d - (b.r - r);
    if (m <= 0) return null;
    return [(-x / d) * m, (-z / d) * m];
  }
  let px = 0, pz = 0;
  if (x > b.hx - r) px = b.hx - r - x; else if (x < -b.hx + r) px = -b.hx + r - x;
  if (z > b.hz - r) pz = b.hz - r - z; else if (z < -b.hz + r) pz = -b.hz + r - z;
  return px || pz ? [px, pz] : null;
}

// Is a circle overlapping a piece's footprint at all (for prop tops)?
export function overFootprint(p, x, z, r) {
  return circlePush(p, x, z, r) !== null;
}

// Signed horizontal distance from a point to a piece's footprint (negative
// inside). Used by the navigation grid and the map-rules test.
export function footDist(p, x, z) {
  if (p.k === 'cyl') return Math.hypot(x - p.x, z - p.z) - p.r;
  if (p.k === 'box') {
    const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
    const dx = x - p.x, dz = z - p.z;
    const lx = Math.abs(dx * c - dz * s) - p.hx, lz = Math.abs(dx * s + dz * c) - p.hz;
    const out = Math.hypot(Math.max(lx, 0), Math.max(lz, 0));
    return out > 0 ? out : Math.max(lx, lz);
  }
  const lx = x - p.x, lz = z - p.z;
  let best = Infinity;
  for (let i = 0, j = p.pts.length - 1; i < p.pts.length; j = i++) best = Math.min(best, segDist(p.pts[j], p.pts[i], lx, lz));
  return pointInPoly(p.pts, lx, lz) ? -best : best;
}

// Points around a piece's footprint outline, about `step` apart.
export function footOutline(p, step = 0.25) {
  const out = [];
  const edge = (ax, az, bx, bz) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let i = 0; i < n; i++) out.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]);
  };
  if (p.k === 'cyl') {
    const n = Math.max(12, Math.ceil((Math.PI * 2 * p.r) / step));
    for (let i = 0; i < n; i++) out.push([p.x + Math.cos((i / n) * Math.PI * 2) * p.r, p.z + Math.sin((i / n) * Math.PI * 2) * p.r]);
  } else if (p.k === 'box') {
    const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
    const W = (lx, lz) => [p.x + lx * c + lz * s, p.z - lx * s + lz * c];
    const q = [W(-p.hx, -p.hz), W(p.hx, -p.hz), W(p.hx, p.hz), W(-p.hx, p.hz)];
    for (let i = 0; i < 4; i++) edge(...q[i], ...q[(i + 1) % 4]);
  } else {
    for (let i = 0; i < p.pts.length; i++) {
      const a = p.pts[i], b = p.pts[(i + 1) % p.pts.length];
      edge(p.x + a[0], p.z + a[1], p.x + b[0], p.z + b[1]);
    }
  }
  return out;
}

// Signed distance from a point to the inside of the boundary (positive inside).
export function boundsDist(b, x, z) {
  if (b.kind === 'circle') return b.r - Math.hypot(x, z);
  return Math.min(b.hx - Math.abs(x), b.hz - Math.abs(z));
}
