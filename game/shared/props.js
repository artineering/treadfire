// Prop layouts and colliders. The numbers here are the ones the code models in
// game/js/models/props.js build from, so a collider always matches its shape.
// No three.js here: the server imports this too.
import { rng } from './rng.js';

// An irregular outline of n points around the origin, radius r ± jitter.
function blob(rand, n, r, jitter) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const rr = r * (1 - jitter / 2 + rand() * jitter);
    pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  return pts;
}
const scaleRing = (ring, s) => ring.map(([x, z]) => [x * s, z * s]);

// Mesa: 1 to 3 stepped tiers, each a frustum with its top inset to 85%.
export const MESA_TOP = 0.85;
export function mesaTiers(seed, height = 18, radius = 16) {
  const rand = rng(seed);
  const n = 7 + Math.floor(rand() * 4);
  const count = 1 + Math.floor(rand() * 3);
  let ring = blob(rand, n, radius, 0.35);
  const tiers = [];
  let y = 0;
  for (let t = 0; t < count; t++) {
    const h = t === count - 1 ? height - y : height * (0.35 + rand() * 0.2);
    const top = scaleRing(ring, MESA_TOP);
    tiers.push({ bottom: ring, top, y0: y, y1: y + h });
    y += h;
    ring = scaleRing(top, 0.75 + rand() * 0.1);
  }
  return tiers;
}

// Boulder cluster: 2 or 3 faceted rocks (icosahedra of radius r, scaled).
export function boulderRocks(seed, height = 3) {
  const rand = rng(seed);
  const count = 2 + Math.floor(rand() * 2);
  const rocks = [];
  for (let i = 0; i < count; i++) {
    const r = height * (i === 0 ? 0.5 : 0.28 + rand() * 0.12);
    const sx = 1 + rand() * 0.3, sy = 0.75 + rand() * 0.2, sz = 1 + rand() * 0.3;
    const rotY = rand() * Math.PI;
    const a = rand() * Math.PI * 2, d = i === 0 ? 0 : height * 0.55;
    rocks.push({ r, sx, sy, sz, rotY, x: Math.cos(a) * d, z: Math.sin(a) * d });
  }
  return rocks;
}

// Crate stack: 2 to 4 crates of 1.5 m, stacked off-square.
export const CRATE_SIZE = 1.5;
export function stackCrates(seed) {
  const rand = rng(seed);
  const s = CRATE_SIZE, out = [];
  out.push({ x: -0.8, y: 0, z: 0, rot: rand() * 0.3 });
  out.push({ x: 0.8, y: 0, z: 0.1, rot: rand() * 0.3 });
  if (rand() > 0.3) out.push({ x: 0, y: s, z: 0, rot: rand() * 0.6 });
  if (rand() > 0.5) out.push({ x: 0.3, y: 0, z: 1.6, rot: rand() * 0.4 });
  return out;
}

export const BARRICADE = { length: 6, thick: 1, height: 2.4 };
export const BUNKER = { w: 6, d: 5, h: 4 };
export const SILO = { r: 2.6, body: 6.6, cone: 1.4 };
export const WRECK = { w: 2.2, l: 5, h: 2 };
export const CRANE = { span: 20, depth: 16, beamY: 12, leg: 0.6, pad: 1.4 };
export const PIPE = { r: 0.5, y: 0.9, top: 1.4 };

// Collider pieces for a placement { type, x, z, rot, seed, ... } in world
// space (see collision.js for the piece shapes).
export function collidersFor(pl) {
  const rot = pl.rot || 0, c = Math.cos(rot), s = Math.sin(rot);
  // Local [x, z] to world.
  const W = (x, z) => [pl.x + x * c + z * s, pl.z - x * s + z * c];
  const box = (x, z, hx, hz, y0, y1, r = 0) => { const [wx, wz] = W(x, z); return { k: 'box', x: wx, z: wz, rot: rot + r, hx, hz, y0, y1 }; };
  const cyl = (x, z, r, y0, y1) => { const [wx, wz] = W(x, z); return { k: 'cyl', x: wx, z: wz, r, y0, y1 }; };
  switch (pl.type) {
    case 'mesa':
      return mesaTiers(pl.seed, pl.height, pl.radius).map(t => ({
        k: 'fru', x: pl.x, z: pl.z,
        pts: t.bottom.map(([x, z]) => [x * (pl.sx ?? 1), z * (pl.sz ?? 1)]).map(([x, z]) => [x * c + z * s, -x * s + z * c]),
        s: MESA_TOP, y0: t.y0, y1: t.y1,
      }));
    case 'boulder':
      return boulderRocks(pl.seed, pl.height ?? 3).map(rk => {
        const top = rk.r * (1.7 * rk.sy - 0.15);
        return cyl(rk.x, rk.z, rk.r * Math.max(rk.sx, rk.sz) * 0.9, 0, top);
      });
    case 'barricade':
      return [box(0, 0, BARRICADE.length / 2, BARRICADE.thick / 2, 0, BARRICADE.height)];
    case 'bunker':
      return [box(0, 0, BUNKER.w / 2, BUNKER.d / 2, 0, BUNKER.h)];
    case 'silo':
      return [cyl(0, 0, SILO.r, 0, SILO.body), cyl(0, 0, 1.5, SILO.body, SILO.body + SILO.cone)];
    case 'crates':
      return stackCrates(pl.seed).map(k => box(k.x, k.z, CRATE_SIZE / 2, CRATE_SIZE / 2, k.y, k.y + CRATE_SIZE, k.rot));
    case 'wreck':
      return [box(0, 0, WRECK.w / 2, WRECK.l / 2, 0, WRECK.h)];
    case 'crane': {
      const { span: S, depth: D, beamY: B, pad } = CRANE;
      const out = [];
      for (const x of [-S / 2, S / 2]) for (const z of [-D / 2, D / 2]) out.push(box(x, z, pad / 2, pad / 2, 0, B));
      for (const z of [-D / 2, D / 2]) out.push(box(0, z, S / 2 + 0.3, 0.35, B, B + 0.9));
      out.push(box(1.5, 0, 0.8, D / 2 + 0.3, B + 0.5, B + 1.3));
      return out;
    }
    case 'pipes':
      return [box(0, 0, (pl.length ?? 12) / 2, PIPE.r, 0, PIPE.top)];
    default:
      return [];
  }
}
