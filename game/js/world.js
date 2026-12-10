// The night arena: sky, stars and moon, the gridded ground, every prop merged
// into a few draws per material, the boundary dressing, lights and fog, plus
// the live pieces (salvage crates and beacons).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAPS } from '../shared/maps.js';
import { MODS, TEAMS } from '../shared/constants.js';
import * as P from './models/props.js';
import { rng } from '../shared/rng.js';

const BUILDERS = {
  mesa: pl => P.mesa({ seed: pl.seed, height: pl.height, radius: pl.radius }),
  boulder: pl => P.boulder({ seed: pl.seed, height: pl.height ?? 3 }),
  barricade: () => P.barricade(),
  bunker: () => P.bunker(),
  silo: () => P.silo(),
  crates: pl => P.crateStack({ seed: pl.seed }),
  wreck: () => P.wreck(),
  crane: () => P.crane(),
  pipes: pl => P.pipes({ length: pl.length ?? 12 }),
  cliff: pl => P.cliffBand({ seed: pl.seed, length: pl.length ?? 30 }),
};

// Bake a list of placements into one mesh (and one lines object) per
// material, so a whole map is a handful of draws.
function bake(placements) {
  const buckets = new Map(); // material -> { kind, list }
  const tmp = new THREE.Group();
  for (const pl of placements) {
    const make = BUILDERS[pl.type];
    if (!make) continue;
    const obj = make(pl);
    obj.position.set(pl.x, 0, pl.z);
    obj.rotation.y = pl.rot || 0;
    if (pl.sx || pl.sz) obj.scale.set(pl.sx ?? 1, 1, pl.sz ?? 1);
    tmp.add(obj);
    obj.updateMatrixWorld(true);
    obj.traverse(o => {
      if (!o.isMesh && !o.isLineSegments) return;
      const g = o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && !(o.isMesh && k === 'normal')) g.deleteAttribute(k);
      if (o.isMesh && !g.attributes.normal) g.computeVertexNormals();
      g.applyMatrix4(o.matrixWorld);
      const mat = o.material;
      if (!buckets.has(mat)) buckets.set(mat, { mesh: o.isMesh, list: [], shadow: o.castShadow });
      buckets.get(mat).list.push(g.index ? g.toNonIndexed() : g);
    });
    tmp.remove(obj);
  }
  const root = new THREE.Group();
  for (const [mat, { mesh, list, shadow }] of buckets) {
    const g = mergeGeometries(list);
    const o = mesh ? new THREE.Mesh(g, mat) : new THREE.LineSegments(g, mat);
    if (mesh) { o.castShadow = shadow; o.receiveShadow = true; }
    o.matrixAutoUpdate = false;
    root.add(o);
  }
  return root;
}

function skyDome(look) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { horizon: { value: new THREE.Color(look.horizon) }, zenith: { value: new THREE.Color('#04060D') } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }',
    fragmentShader: 'uniform vec3 horizon; uniform vec3 zenith; varying vec3 vDir; void main() { float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, zenith, pow(h, 0.45)); gl_FragColor = vec4(c, 1.0);\n#include <colorspace_fragment>\n}',
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), mat);
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

function stars(seed) {
  const rand = rng(seed), pos = [], col = [];
  for (let i = 0; i < 600; i++) {
    const a = rand() * Math.PI * 2, y = 0.08 + Math.pow(rand(), 0.8) * 0.92, r = Math.sqrt(1 - y * y);
    pos.push(Math.cos(a) * r * 850, y * 850, Math.sin(a) * r * 850);
    const b = 0.45 + rand() * 0.55;
    col.push(b * 0.9, b * 0.93, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false }));
  p.renderOrder = -9;
  p.frustumCulled = false;
  return p;
}

export function glowTexture(inner = '#FFFFFF', outer = 'rgba(255,255,255,0)', size = 128, hard = 0) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  if (hard) g.addColorStop(hard, inner);
  g.addColorStop(1, outer);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function moon(look) {
  const dir = new THREE.Vector3(...look.moon).normalize();
  const g = new THREE.Group();
  const disc = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#E9EEF8', 'rgba(233,238,248,0)', 128, 0.86), fog: false, depthWrite: false }));
  const s = 46 * (look.moonSize || 1);
  disc.scale.set(s, s, 1);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('rgba(184,200,255,0.35)', 'rgba(184,200,255,0)'), fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.set(s * 4, s * 4, 1);
  g.add(halo, disc);
  g.position.copy(dir.multiplyScalar(820));
  g.renderOrder = -8;
  return g;
}

// The ground: Lambert in the map's ground color with world-space grid lines
// every 8 m (anti-aliased, fading out by 80 m) added as a faint glow.
function ground(map) {
  const b = map.bounds;
  const ext = (b.kind === 'circle' ? b.r : Math.max(b.hx, b.hz)) + 150;
  const mat = new THREE.MeshLambertMaterial({ color: map.look.ground });
  const grid = new THREE.Color(map.look.grid);
  mat.onBeforeCompile = sh => {
    sh.uniforms.gridColor = { value: grid };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nuniform vec3 gridColor;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec2 gc = vWorldPos.xz / 8.0;
        vec2 gw = fwidth(gc) * 1.2;
        vec2 gl = abs(fract(gc - 0.5) - 0.5) / max(gw, vec2(1e-4));
        float line = 1.0 - min(min(gl.x, gl.y), 1.0);
        float fade = 1.0 - smoothstep(40.0, 80.0, distance(vWorldPos.xz, cameraPosition.xz));
        totalEmissiveRadiance += gridColor * line * fade * 0.9;`);
  };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(ext * 2, ext * 2), mat);
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true;
  return m;
}

function decals(map) {
  const root = new THREE.Group();
  for (const d of map.decals || []) {
    const geo = d.kind === 'disc' ? new THREE.CircleGeometry(d.r, 40) : new THREE.PlaneGeometry(d.w, d.h);
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: d.color, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(d.x, 0.01, d.z);
    m.receiveShadow = true;
    root.add(m);
  }
  return root;
}

// A flat glowing ring on the ground (base pads, crate spots).
function ring(r0, r1, color, opacity = 0.8) {
  const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: true }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.03;
  return m;
}

const MOTES = 40;
const MOTE_TEX = glowTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 32);
const PILLAR_GEO = new THREE.CylinderGeometry(0.7, 0.7, 40, 12, 1, true);
// The pillar fades in above the beacon and out at the top (v runs bottom to top).
const PILLAR_TEX = (() => {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 128, 0, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.15, 'rgba(255,255,255,1)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
})();

export class World {
  constructor(scene) {
    this.scene = scene;
    this.root = null;
    this.map = null;
    this.crates = [];      // [{ obj, base, on }]
    this.beacons = {};     // team -> { obj, crystal, pad }
    this.time = 0;
    // Lights, shared across maps.
    this.hemi = new THREE.HemisphereLight('#3A4C80', '#0B0F1C', 1.4);
    this.sun = new THREE.DirectionalLight('#B8C8FF', 2.0);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -60; sc.right = sc.top = 60; sc.near = 1; sc.far = 400;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.hemi, this.sun, this.sun.target);
    // About 40 dust motes in a box that follows the focus (one draw).
    const mp = new Float32Array(MOTES * 3);
    for (let i = 0; i < MOTES; i++) { mp[i * 3] = (Math.random() - 0.5) * 40; mp[i * 3 + 1] = 0.5 + Math.random() * 7; mp[i * 3 + 2] = (Math.random() - 0.5) * 40; }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    this.motes = new THREE.Points(mg, new THREE.PointsMaterial({ color: '#6A7AA0', map: MOTE_TEX, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.8, depthWrite: false }));
    this.motes.frustumCulled = false;
    scene.add(this.motes);
  }

  load(mapId) {
    if (this.map && this.map.id === mapId) return;
    if (this.root) this.scene.remove(this.root);
    const map = MAPS[mapId];
    this.map = map;
    const root = new THREE.Group();
    root.add(skyDome(map.look), stars(map.id.length * 977 + 13), moon(map.look));
    root.add(ground(map), decals(map));
    root.add(bake(map.props), bake(map.dressing || []));
    this.scene.fog = new THREE.FogExp2(map.look.fog, map.look.fogDensity);
    this.moonDir = new THREE.Vector3(...map.look.moon).normalize();
    // Base pads.
    this.beacons = {};
    for (const team of Object.keys(map.pads || {})) {
      const [x, z] = map.pads[team], color = TEAMS[team].color;
      const pad = new THREE.Group();
      pad.add(ring(4.4, 5, color, 0.85), ring(2.6, 2.8, color, 0.4));
      pad.position.set(x, 0, z);
      root.add(pad);
      const obj = P.beacon({ color });
      obj.position.set(x, 0, z);
      obj.visible = false;
      root.add(obj);
      // A light pillar marks a beacon away from home, so everyone can find it.
      const pillar = new THREE.Mesh(PILLAR_GEO, new THREE.MeshBasicMaterial({ color, map: PILLAR_TEX, transparent: true, opacity: 0.3,
        depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
      pillar.visible = false;
      root.add(pillar);
      this.beacons[team] = { obj, crystal: obj.userData.crystal, pad, pillar, home: [x, z] };
    }
    // Salvage crates, one per spot, shown by the snapshot mask.
    this.crates = (map.crates || []).map((c, i) => {
      const obj = P.salvageCrate({ color: MODS[c.mod]?.color || '#FFB020' });
      const spot = ring(1.6, 1.8, MODS[c.mod]?.color || '#FFB020', 0.35);
      spot.position.set(c.x, 0.03, c.z);
      obj.position.set(c.x, 1.1, c.z);
      root.add(obj, spot);
      return { obj, spot, base: 1.1, on: true, phase: i * 1.7, mod: c.mod };
    });
    this.root = root;
    this.scene.add(root);
  }

  setCrates(mask) {
    this.crates.forEach((c, i) => { c.on = !!(mask & (1 << i)); c.obj.visible = c.on; });
  }

  // Base pads only mean something in Beacon Run.
  showPads(on) { for (const b of Object.values(this.beacons)) b.pad.visible = on; }

  // Dust motes drifting in the air near the camera (Medium and High).
  setMotes(on) { this.motes.visible = on; }

  // bc: [[team, state(0 home / 1 carried / 2 dropped), x, z, carrierId]];
  // tankAt(id) returns the drawn position of a tank, or null; meId is you.
  setBeacons(bc, tankAt, meId = 0) {
    for (const b of Object.values(this.beacons)) { b.obj.visible = false; b.pillar.visible = false; }
    if (!bc) return;
    for (const [team, state, x, z, carrier] of bc) {
      const b = this.beacons[team];
      if (!b) continue;
      b.obj.visible = true;
      b.state = state;
      if (state === 1) {
        const t = tankAt(carrier);
        if (t) { b.obj.position.set(t.x, (t.y || 0) + 0.9, t.z); b.obj.scale.setScalar(0.55); }
        else b.obj.visible = false;
      } else {
        b.obj.position.set(x, 0, z);
        b.obj.scale.setScalar(1);
      }
      if (state !== 0 && b.obj.visible) {
        // Fainter for the carrier, whose camera sits right behind it.
        b.pillar.visible = true;
        b.pillar.position.set(b.obj.position.x, 21, b.obj.position.z);
        b.pillar.material.opacity = state === 1 && carrier === meId ? 0.1 : 0.3;
      }
    }
  }

  // Per frame: animate crates and crystals, and keep the shadow box on the
  // player (snapped to texels so the shadows don't shimmer).
  update(dt, focus) {
    this.time += dt;
    for (const c of this.crates) {
      if (!c.on) continue;
      c.obj.position.y = c.base + Math.sin(this.time * 2 + c.phase) * 0.18;
      c.obj.rotation.y += dt * 0.9;
    }
    if (this.motes.visible && focus) {
      // Drift slowly, wrapping inside a 40 m box around the focus.
      const a = this.motes.geometry.attributes.position, m = a.array, t = this.time;
      for (let i = 0; i < MOTES; i++) {
        let x = m[i * 3] + dt * (0.35 + Math.sin(t * 0.3 + i) * 0.2), z = m[i * 3 + 2] + dt * Math.cos(t * 0.23 + i * 1.7) * 0.25;
        x = ((x - focus.x + 20) % 40 + 40) % 40 - 20 + focus.x;
        z = ((z - focus.z + 20) % 40 + 40) % 40 - 20 + focus.z;
        m[i * 3] = x; m[i * 3 + 2] = z;
        m[i * 3 + 1] += Math.sin(t * 0.7 + i * 2.3) * dt * 0.08;
      }
      a.needsUpdate = true;
    }
    for (const b of Object.values(this.beacons)) {
      if (!b.obj.visible) continue;
      b.crystal.rotation.y += dt * 1.6;
      b.crystal.position.y = Math.sin(this.time * 3) * 0.08;
    }
    if (focus && this.moonDir) {
      const step = 120 / 2048;
      const fx = Math.round(focus.x / step) * step, fz = Math.round(focus.z / step) * step;
      this.sun.target.position.set(fx, 0, fz);
      this.sun.position.set(fx + this.moonDir.x * 150, this.moonDir.y * 150, fz + this.moonDir.z * 150);
    }
  }
}
