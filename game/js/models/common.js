// Shared pieces for the code models: the night palette, materials, a seeded
// random source and small geometry helpers. Every model is flat-shaded solid
// color plus crisp edge lines (see "Art direction" in design/GAME_DESIGN.md).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const EDGE_ANGLE = 20; // degrees; creases sharper than this get an edge line

// Palette families: body color, edge color, optional self-glow.
export const FAMILY = {
  rock:     { body: '#352C4C', edge: '#9A7FD6' },
  metal:    { body: '#28344A', edge: '#7FA3B8' },
  concrete: { body: '#353D54', edge: '#A8B4D0' },
  dark:     { body: '#0B0E16', edge: '#3A4566' },  // firing slits, wheels
  lamp:     { body: '#FFB347', edge: '#FFE2B0', glow: 1 },
  wreck:    { body: '#2A2A30', edge: '#55555F' },
};

const materialCache = new Map();
export function familyMaterials(name, override) {
  const key = override ? `${name}|${override.body}|${override.edge}` : name;
  if (!materialCache.has(key)) {
    const f = { ...FAMILY[name], ...override };
    const body = new THREE.MeshLambertMaterial({
      color: f.body, flatShading: true,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    if (f.glow) body.emissive = new THREE.Color(f.body).multiplyScalar(f.glow);
    materialCache.set(key, { body, edges: new THREE.LineBasicMaterial({ color: f.edge }) });
  }
  return materialCache.get(key);
}

// Deterministic random numbers (shared with the server).
export { rng } from '../../shared/rng.js';

// Geometry helpers. Everything is converted to non-indexed so merges are
// compatible and flat shading gives one normal per face.
export const ni = g => (g.index ? g.toNonIndexed() : g);

export function box(w, h, d, x = 0, y = 0, z = 0, rotY = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y + h / 2, z);
  return ni(g);
}

export function cyl(rTop, rBottom, h, sides, x = 0, y = 0, z = 0) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, sides, 1);
  g.translate(x, y + h / 2, z);
  return ni(g);
}

// Extrude a top-view outline (points [x, z]) upward by h, starting at y.
export function outlinePrism(points, h, y = 0) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return ni(g);
}

// Extrude a side profile (points [z, y]) across X, centered.
export function profilePrism(points, width, x = 0) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2 + x, 0, 0);
  return ni(g);
}

// A frustum between two outlines (same point count): bottom at y0, top at y1.
export function loft(bottom, top, y0, y1) {
  const n = bottom.length, pos = [];
  const v = (p, y) => [p[0], y, p[1]];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = v(bottom[i], y0), b = v(bottom[j], y0), c = v(top[j], y1), d = v(top[i], y1);
    pos.push(...a, ...c, ...b, ...a, ...d, ...c);
  }
  // Caps (fan from the centroid).
  for (const [ring, y, up] of [[top, y1, true], [bottom, y0, false]]) {
    const cx = ring.reduce((s, p) => s + p[0], 0) / n, cz = ring.reduce((s, p) => s + p[1], 0) / n;
    for (let i = 0; i < n; i++) {
      const p = ring[i], q = ring[(i + 1) % n];
      if (up) pos.push(cx, y, cz, ...v(q, y), ...v(p, y));
      else pos.push(cx, y, cz, ...v(p, y), ...v(q, y));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

// A thin square strut from point a to point b ([x, y, z]).
export function strut(a, b, t = 0.08) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.BoxGeometry(t, len, t);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  g.applyQuaternion(q);
  g.translate(va.x, va.y, va.z);
  return ni(g);
}

export function merge(list) {
  const g = mergeGeometries(list.map(ni));
  g.computeVertexNormals();
  return g;
}

// A model is a list of parts, each { geo, family }. build() returns an
// Object3D with one mesh and one LineSegments per family.
export function build(name, parts, { castShadow = true } = {}) {
  const byFamily = new Map();
  for (const p of parts) {
    const key = p.family;
    if (!byFamily.has(key)) byFamily.set(key, { list: [], override: p.override });
    byFamily.get(key).list.push(p.geo);
  }
  const root = new THREE.Group();
  root.name = name;
  for (const [family, { list, override }] of byFamily) {
    const geo = merge(list);
    const mat = familyMaterials(family, override);
    const mesh = new THREE.Mesh(geo, mat.body);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, EDGE_ANGLE), mat.edges);
    root.add(mesh, lines);
  }
  return root;
}
