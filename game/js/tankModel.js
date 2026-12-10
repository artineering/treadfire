// The retro tank: a few flat-shaded solid-color shapes with crisp contrasting
// edge lines, built entirely in code (no model file). One body mesh and one
// edge-lines object per moving part (hull, turret, barrel), so a tank costs
// 6 draws: few enough for phones.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Sizes in meters. The game's forward is +Z.
export const TANK = {
  length: 4.4,
  width: 3.0,
  hullTop: 0.95,
  turretBase: 0.95,
  turretTop: 1.4,
  muzzleY: 1.18,      // barrel axis height
  breechZ: 0.55,      // barrel pivot, in front of the turret center
  barrelLength: 2.1,
};

const EDGE_ANGLE = 20; // degrees; creases sharper than this get an edge line

// Extrude a side profile (points as [z, y]) across the X axis, centered.
function profilePrism(points, width) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);       // shape X -> world Z, extrusion -> world X
  g.translate(width / 2, 0, 0);
  return g.index ? g.toNonIndexed() : g;
}

function hullGeometry() {
  const L = TANK.length / 2;
  // Low wedge body: sloped glacis at the front, short slope at the back.
  const body = profilePrism([
    [-L + 0.15, 0.4], [L - 0.35, 0.4], [L, 0.62], [L - 0.75, TANK.hullTop],
    [-L + 0.35, TANK.hullTop], [-L + 0.15, 0.75],
  ], 2.0);
  // Treads: long blocks with chamfered ends, one each side.
  const treadW = 0.5;
  const tread = [
    [-L, 0.25], [-L + 0.3, 0], [L - 0.3, 0], [L, 0.25], [L - 0.12, 0.72], [-L + 0.12, 0.72],
  ];
  const left = profilePrism(tread, treadW); left.translate(-(TANK.width - treadW) / 2, 0, 0);
  const right = profilePrism(tread, treadW); right.translate((TANK.width - treadW) / 2, 0, 0);
  return mergeGeometries([body, left, right]);
}

function turretGeometry() {
  // A low six-sided turret, a little longer than wide.
  const h = TANK.turretTop - TANK.turretBase;
  const g = new THREE.CylinderGeometry(0.72, 0.95, h, 6, 1).toNonIndexed();
  g.rotateY(Math.PI / 6);   // flat face forward
  g.scale(1, 1, 1.2);
  g.translate(0, h / 2, -0.1);
  return g;
}

function barrelGeometry() {
  const tube = new THREE.CylinderGeometry(0.11, 0.13, TANK.barrelLength, 8, 1).toNonIndexed();
  tube.rotateX(Math.PI / 2);
  tube.translate(0, 0, TANK.barrelLength / 2);
  const brake = new THREE.CylinderGeometry(0.17, 0.17, 0.28, 8, 1).toNonIndexed();
  brake.rotateX(Math.PI / 2);
  brake.translate(0, 0, TANK.barrelLength - 0.1);
  const mantlet = new THREE.BoxGeometry(0.5, 0.32, 0.3).toNonIndexed();
  return mergeGeometries([tube, brake, mantlet]);
}

// Geometry is shared by every tank; only materials differ per team.
let shared = null;
function geometries() {
  if (!shared) {
    shared = {};
    for (const [k, g] of [['hull', hullGeometry()], ['turret', turretGeometry()], ['barrel', barrelGeometry()]]) {
      g.computeVertexNormals();
      shared[k] = { body: g, edges: new THREE.EdgesGeometry(g, EDGE_ANGLE) };
    }
  }
  return shared;
}

// Pick an edge color that contrasts with the body. The arena is at night, so
// edges are light unless the body itself is very light.
export function edgeColorFor(color) {
  const c = new THREE.Color(color);
  const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return luma > 0.7 ? '#14110F' : '#F4EBDD';
}

const materialCache = new Map();
function materials(color, edgeColor) {
  const key = `${color}|${edgeColor}`;
  if (!materialCache.has(key)) {
    materialCache.set(key, {
      // A little self-glow keeps team colors readable under dim moonlight.
      body: new THREE.MeshLambertMaterial({ color, flatShading: true,
        emissive: new THREE.Color(color).multiplyScalar(0.28),
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      edges: new THREE.LineBasicMaterial({ color: edgeColor }),
    });
  }
  return materialCache.get(key);
}

function part(name, geo, mat) {
  const g = new THREE.Group();
  g.name = name;
  const mesh = new THREE.Mesh(geo.body, mat.body);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh, new THREE.LineSegments(geo.edges, mat.edges));
  return g;
}

// Build one tank. Returns the root group plus the parts the game animates:
// turret (yaw about Y) and barrel (pitch about X, pivot at the breech).
export function buildTank({ color = '#FF3D24', edgeColor } = {}) {
  const geo = geometries();
  const mat = materials(color, edgeColor ?? edgeColorFor(color));
  const root = new THREE.Group();
  root.name = 'tank';
  const hull = part('hull', geo.hull, mat);
  const turret = part('turret', geo.turret, mat);
  turret.position.y = TANK.turretBase;
  const barrel = part('barrel', geo.barrel, mat);
  barrel.position.set(0, TANK.muzzleY - TANK.turretBase, TANK.breechZ);
  turret.add(barrel);
  root.add(hull, turret);
  return { root, hull, turret, barrel };
}

// For scripts/preview.mjs: both team tanks side by side, turret turned a little.
export function preview() {
  const root = new THREE.Group();
  [['#FF3D24', -1.9], ['#1FD1C1', 1.9]].forEach(([color, x]) => {
    const t = buildTank({ color });
    t.root.position.x = x;
    t.turret.rotation.y = 0.35;
    t.barrel.rotation.x = -0.12;
    root.add(t.root);
  });
  return { root };
}

export default buildTank;
