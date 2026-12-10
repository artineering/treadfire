// Build a map's collision world from its placements (server and client).
import { MAPS } from './maps.js';
import { collidersFor } from './props.js';
import { makeWorld } from './collision.js';

const cache = new Map();
export function worldFor(mapId) {
  if (cache.has(mapId)) return cache.get(mapId);
  const map = MAPS[mapId];
  const pieces = [];
  map.props.forEach((pl, i) => { for (const p of collidersFor(pl)) { p.prop = i; pieces.push(p); } });
  const w = makeWorld(map, pieces);
  cache.set(mapId, w);
  return w;
}
