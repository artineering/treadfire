// Map rules: collider gaps are 0 or at least 8 m, dressing lies outside the
// line, and every free nav cell is reachable from spawn 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAPS, MAP_IDS } from '../game/shared/maps.js';
import { worldFor } from '../game/shared/world.js';
import { footDist, footOutline, boundsDist } from '../game/shared/collision.js';
import { collidersFor } from '../game/shared/props.js';
import { Nav } from '../server/Nav.js';

const TOUCH = 0.15, MIN_GAP = 8;

export function gapProblems(mapId) {
  const w = worldFor(mapId), out = [];
  const pieces = w.pieces.filter(p => p.ground);
  const outlines = pieces.map(p => footOutline(p, 0.25));
  const name = p => { const pl = MAPS[mapId].props[p.prop]; return `${pl.type}#${p.prop} (${pl.x.toFixed(1)}, ${pl.z.toFixed(1)})`; };
  // Pairwise gaps, then pieces that touch (or overlap, or share a prop) are
  // joined into one wall. The rule holds between walls: a curved wall's
  // non-neighboring segments are close but the space between them is filled.
  const gaps = [];
  const parent = pieces.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let a = 0; a < pieces.length; a++) {
    const A = pieces[a];
    let bd = Infinity;
    for (const [x, z] of outlines[a]) bd = Math.min(bd, boundsDist(w.bounds, x, z));
    if (bd > TOUCH && bd < MIN_GAP) out.push(`${name(A)} is ${bd.toFixed(2)} m from the boundary`);
    for (let b = a + 1; b < pieces.length; b++) {
      const B = pieces[b];
      if (Math.hypot(A.x - B.x, A.z - B.z) > A.br + B.br + MIN_GAP) continue;
      let d = Infinity;
      for (const [x, z] of outlines[a]) d = Math.min(d, footDist(B, x, z));
      for (const [x, z] of outlines[b]) d = Math.min(d, footDist(A, x, z));
      if (d <= TOUCH || A.prop === B.prop) parent[find(a)] = find(b);
      else if (d < MIN_GAP) gaps.push([a, b, d]);
    }
  }
  // A short gap between two different walls. (Pockets inside one wall are
  // covered by the reachability test and the nudge.)
  for (const [a, b, d] of gaps) {
    if (find(a) !== find(b)) out.push(`${name(pieces[a])} and ${name(pieces[b])}: gap ${d.toFixed(2)} m`);
  }
  return [...new Set(out)];
}

export function reachProblems(mapId) {
  const map = MAPS[mapId], nav = new Nav(worldFor(mapId)), out = [];
  const s0 = nav.cellOf(map.spawns[0][0], map.spawns[0][1]);
  if (!nav.free(s0)) return ['spawn 0 is not on a free cell'];
  const seen = nav.flood(s0);
  const must = [
    ...map.spawns.map((s, i) => [`spawn ${i}`, s[0], s[1]]),
    ...map.crates.map((c, i) => [`crate ${i} (${c.mod})`, c.x, c.z]),
    ['rust pad', ...map.pads.rust], ['teal pad', ...map.pads.teal],
  ];
  for (const [n, x, z] of must) {
    const c = nav.cellOf(x, z);
    if (!nav.free(c)) out.push(`${n} at (${x.toFixed(1)}, ${z.toFixed(1)}) is blocked`);
    else if (!seen[c]) out.push(`${n} at (${x.toFixed(1)}, ${z.toFixed(1)}) is unreachable`);
  }
  let lost = 0, ex = null;
  for (let c = 0; c < nav.cost.length; c++) if (nav.cost[c] && !seen[c]) { lost++; ex ||= nav.center(c); }
  if (lost) out.push(`${lost} free cells are unreachable, e.g. (${ex[0]}, ${ex[1]})`);
  return out;
}

export function dressingProblems(mapId) {
  const map = MAPS[mapId], out = [];
  for (const d of map.dressing) {
    if (d.type === 'cliff') continue;
    for (const p of collidersFor(d)) {
      if (footOutline(p, 1).some(([x, z]) => boundsDist(map.bounds, x, z) > -0.5)) {
        out.push(`${d.type} dressing at (${d.x.toFixed(1)}, ${d.z.toFixed(1)}) reaches inside the line`);
        break;
      }
    }
  }
  return out;
}

for (const id of MAP_IDS) {
  test(`${id}: collider gaps are 0 or at least 8 m`, () => assert.deepEqual(gapProblems(id), []));
  test(`${id}: boundary dressing lies outside the line`, () => assert.deepEqual(dressingProblems(id), []));
  test(`${id}: every free cell, spawn and pad is reachable`, () => assert.deepEqual(reachProblems(id), []));
  test(`${id}: has at least 12 spawns`, () => assert.ok(MAPS[id].spawns.length >= 12));
}
