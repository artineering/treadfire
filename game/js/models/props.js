// Code models for every prop in the arena. Each builder returns an Object3D
// (meshes plus edge lines); the dimensions here are the same ones
// game/shared/props.js uses for colliders. Sizes in meters, forward is +Z.
import * as THREE from 'three';
import { box, cyl, profilePrism, loft, build, rng, ni, strut } from './common.js';
import { mesaTiers, boulderRocks, stackCrates, BARRICADE, BUNKER, SILO, CRANE, PIPE, CRATE_SIZE } from '../../shared/props.js';

export { mesaTiers, BARRICADE, CRANE };

// Mesa: 1 to 3 stepped tiers, each a frustum with its top inset to 85%
// (layout in game/shared/props.js, so the collider "stack" uses the same numbers).
export function mesa({ seed = 1, height = 18, radius = 16 } = {}) {
  const parts = mesaTiers(seed, height, radius).map(t => ({ geo: loft(t.bottom, t.top, t.y0, t.y1), family: 'rock' }));
  return build('mesa', parts);
}

// Boulder cluster: 2 or 3 faceted rocks.
export function boulder({ seed = 1, height = 3 } = {}) {
  const parts = boulderRocks(seed, height).map(rk => {
    const g = new THREE.IcosahedronGeometry(rk.r, 0);
    g.scale(rk.sx, rk.sy, rk.sz);
    g.rotateY(rk.rotY);
    g.computeBoundingBox();
    g.translate(rk.x, -g.boundingBox.min.y - rk.r * 0.15, rk.z);
    return { geo: ni(g), family: 'rock' };
  });
  return build('boulder', parts);
}

// Barricade: a 6 × 1 × 2.4 welded wall (long axis X).
export function barricade() {
  const { length: L, thick: T, height: H } = BARRICADE;
  return build('barricade', [
    { geo: box(L, H - 0.3, T * 0.6), family: 'metal' },
    { geo: box(2.2, 1.5, 0.2, -1.6, 0.3, T / 2 - 0.1), family: 'metal' },
    { geo: box(1.8, 1.2, 0.2, 1.7, 0.6, -T / 2 + 0.1), family: 'metal' },
    { geo: box(L, 0.3, T, 0, H - 0.3), family: 'metal' },           // I-beam cap
    { geo: box(0.3, H - 0.3, T, -L / 2 + 0.15), family: 'metal' },  // end posts
    { geo: box(0.3, H - 0.3, T, L / 2 - 0.15), family: 'metal' },
  ]);
}

// Bunker: 6 × 5 footprint, 4 tall, chamfered roof, firing slit and lamp.
export function bunker() {
  const { w: W, d: D, h: H } = BUNKER, c = 0.7;
  const body = profilePrism([[-D / 2, 0], [D / 2, 0], [D / 2, H - c], [D / 2 - c, H], [-D / 2 + c, H], [-D / 2, H - c]], W);
  return build('bunker', [
    { geo: body, family: 'concrete' },
    { geo: box(3.6, 0.35, 0.12, 0, 2.3, D / 2), family: 'dark' },
    { geo: box(0.3, 0.3, 0.3, W / 2 - 0.6, H - 0.6, D / 2 - 0.1), family: 'lamp' },
  ]);
}

// Silo: radius 2.6, 8 tall with the cone; a band and a ladder.
export function silo() {
  const { r: R, body: H } = SILO;
  const ladder = [box(0.08, H, 0.08, -0.3, 0, R + 0.15), box(0.08, H, 0.08, 0.3, 0, R + 0.15)];
  for (let y = 0.5; y < H; y += 0.8) ladder.push(box(0.6, 0.06, 0.06, 0, y, R + 0.15));
  return build('silo', [
    { geo: cyl(R, R, H, 8), family: 'metal' },
    { geo: cyl(0.4, R, 1.4, 8, 0, H), family: 'metal' },
    { geo: cyl(R + 0.08, R + 0.08, 0.3, 8, 0, H * 0.55), family: 'metal' },
    ...ladder.map(geo => ({ geo, family: 'metal' })),
    { geo: box(0.3, 0.3, 0.3, 0, H + 1.4, 0), family: 'lamp' },
  ]);
}

// Crate stack: 2 to 4 crates, stacked off-square. Top at 3 m.
export function crateStack({ seed = 1 } = {}) {
  const k = CRATE_SIZE;
  return build('crate-stack', stackCrates(seed).map(c => ({ geo: box(k, k, k, c.x, c.y, c.z, c.rot), family: 'metal' })));
}

// Wreck: a burned-out pickup at a tilt. About 5 × 2.2, 2 tall.
export function wreck() {
  const parts = [
    { geo: box(2.1, 0.7, 5, 0, 0.5), family: 'wreck' },
    { geo: profilePrism([[0.2, 1.2], [2.0, 1.2], [1.6, 2.0], [0.4, 2.0]], 2.0), family: 'wreck' },
    { geo: box(2.0, 0.5, 0.1, 0, 1.2, -2.45), family: 'wreck' },
    { geo: box(0.1, 0.5, 2.6, -1.0, 1.2, -1.2), family: 'wreck' },
    { geo: box(0.1, 0.5, 2.6, 1.0, 1.2, -1.2), family: 'wreck' },
  ];
  for (const [x, z] of [[-1.1, 1.6], [1.1, 1.6], [-1.1, -1.6], [1.1, -1.6]]) {
    const w = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 8);
    w.rotateZ(Math.PI / 2);
    w.translate(x, 0.42, z);
    parts.push({ geo: ni(w), family: 'dark' });
  }
  const root = build('wreck', parts);
  const tilt = new THREE.Group();
  tilt.rotation.z = 0.08;
  tilt.rotation.x = -0.04;
  tilt.add(root);
  return tilt;
}

// Gantry crane: 4 lattice legs (two per side) on foot pads, two beams at 12 m,
// a trolley and a hook block. Span 20 m (X) by 16 m (Z): tanks drive under it.
export function crane() {
  const { span: S, depth: D, beamY: B, leg, pad } = CRANE;
  const parts = [];
  for (const x of [-S / 2, S / 2]) {
    for (const z of [-D / 2, D / 2]) {
      parts.push({ geo: box(leg, B, leg, x, 0, z), family: 'metal' });
      parts.push({ geo: box(pad, 0.4, pad, x, 0, z), family: 'metal' }); // foot pad
    }
    // Cross braces between the two legs of a side, well above tank height.
    for (let y = 4; y < B; y += 2.5) parts.push({ geo: box(0.15, 0.15, D, x, y, 0), family: 'metal' });
  }
  for (const z of [-D / 2, D / 2]) parts.push({ geo: box(S + leg, 0.9, 0.7, 0, B, z), family: 'metal' });
  parts.push({ geo: box(1.6, 0.8, D + 0.6, 1.5, B + 0.5, 0), family: 'metal' }); // trolley
  for (const x of [-S / 2, S / 2]) parts.push({ geo: box(0.3, 0.3, 0.3, x, B + 0.95, 0), family: 'lamp' });
  const root = build('crane', parts);
  // The hook hangs from the trolley in its own group so it can sway.
  const hook = build('crane-hook', [
    { geo: box(0.04, 5, 0.04, 0, -5, 0), family: 'metal' },
    { geo: box(0.8, 0.7, 0.8, 0, -5.7, 0), family: 'metal' },
  ], { castShadow: false });
  hook.position.set(1.5, B + 0.5, 0);
  root.add(hook);
  root.userData.hook = hook;
  return root;
}

// Pipe run: a 1 m pipe on supports, `length` long along X, top at 1.4 m.
export function pipes({ length = 12 } = {}) {
  const p = new THREE.CylinderGeometry(PIPE.r, PIPE.r, length, 8);
  p.rotateZ(Math.PI / 2);
  p.translate(0, PIPE.y, 0);
  const parts = [{ geo: ni(p), family: 'metal' }];
  for (let x = -length / 2 + 1; x <= length / 2 - 1; x += 3.5) {
    parts.push({ geo: box(0.3, 0.4, 1.2, x, 0, 0), family: 'metal' });
    parts.push({ geo: box(0.3, 1.0, 0.15, x, 0.4, 0.55), family: 'metal' });
  }
  return build('pipes', parts);
}

// Salvage crate: 1.2 m, reinforced corners; edges and seams in the mod color.
export function salvageCrate({ color = '#FFB020' } = {}) {
  const s = 1.2, c = 0.2, parts = [{ geo: box(s - 0.06, s - 0.06, s - 0.06, 0, 0.03), family: 'metal' }];
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    parts.push({ geo: box(c, s, c, x * (s - c) / 2, 0, z * (s - c) / 2), family: 'metal' });
  }
  const root = build('salvage-crate', parts.map(p => ({ ...p, override: { body: '#1A2230', edge: color } })));
  // Glowing seam band around the middle.
  const seam = build('crate-seam', [{ geo: box(s + 0.02, 0.08, s + 0.02, 0, s / 2 - 0.04), family: 'lamp', override: { body: color, edge: color, glow: 1 } }], { castShadow: false });
  root.add(seam);
  return root;
}

// Beacon: a 3 m tripod mast with an open cage and a crystal in team color.
export function beacon({ color = '#FF3D24' } = {}) {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    // Wide at the foot, meeting under the cage.
    parts.push({ geo: strut([Math.cos(a) * 0.9, 0, Math.sin(a) * 0.9], [Math.cos(a) * 0.35, 2.3, Math.sin(a) * 0.35], 0.1), family: 'metal' });
  }
  parts.push({ geo: cyl(0.5, 0.5, 0.08, 6, 0, 2.3), family: 'metal' });
  parts.push({ geo: cyl(0.5, 0.5, 0.08, 6, 0, 3.0), family: 'metal' });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    parts.push({ geo: box(0.05, 0.7, 0.05, Math.cos(a) * 0.48, 2.34, Math.sin(a) * 0.48), family: 'metal' });
  }
  const root = build('beacon', parts);
  const crystal = build('beacon-crystal', [{ geo: ni(new THREE.OctahedronGeometry(0.3, 0)).translate(0, 2.7, 0), family: 'lamp', override: { body: color, edge: '#F4EBDD', glow: 0.8 } }], { castShadow: false });
  root.add(crystal);
  root.userData.crystal = crystal;
  return root;
}

// One cliff-band segment: `length` along X, height 8 to 12 with a jagged top.
export function cliffBand({ seed = 1, length = 40 } = {}) {
  const rand = rng(seed);
  const pts = [[-length / 2, 0]];
  // A jagged skyline: a point every 2 to 3 m, alternating higher and lower.
  const steps = Math.max(4, Math.round(length / 2.5));
  for (let i = 0; i <= steps; i++) pts.push([-length / 2 + (i / steps) * length, (i % 2 ? 9.5 : 8) + rand() * 2.5]);
  pts.push([length / 2, 0]);
  // Profile in (z, y) is extruded across X, so build it along Z then turn it.
  const g = profilePrism(pts, 3);
  g.rotateY(Math.PI / 2);
  return build('cliff-band', [{ geo: g, family: 'rock' }]);
}

// For scripts/preview.mjs: the small props in a row, and the big ones.
function row(items, gap) {
  const root = new THREE.Group();
  let x = 0;
  for (const [obj, w] of items) {
    obj.position.x = x + w / 2;
    root.add(obj);
    x += w + gap;
  }
  root.position.x = -x / 2;
  const g = new THREE.Group();
  g.add(root);
  return g;
}
export function preview() {
  return { root: row([
    [boulder({ seed: 3 }), 5], [barricade(), 6], [crateStack({ seed: 2 }), 4], [wreck(), 3],
    [pipes({ length: 8 }), 8], [salvageCrate({ color: '#A15CFF' }), 1.5], [beacon({ color: '#1FD1C1' }), 1.5],
  ], 2) };
}
export function previewBig() {
  return { root: row([
    [mesa({ seed: 4 }), 32], [mesa({ seed: 9, height: 20, radius: 11 }), 22], [bunker(), 6], [silo(), 6],
    [crane(), 15], [cliffBand({ seed: 2, length: 30 }), 30],
  ], 4) };
}
