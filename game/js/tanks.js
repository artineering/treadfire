// Tank views: one model per player (and a wreck model shown while dead),
// posed from the interpolated rows (remote) or the prediction (your own),
// plus team- or paint-colored name labels hidden behind walls.
import * as THREE from 'three';
import { buildTank } from './tankModel.js';
import { TEAMS, PAINTS } from '../shared/constants.js';
import { FLAG } from '../shared/protocol.js';
import { sweep } from '../shared/collision.js';

const WRECK = { color: '#2A2A30', edgeColor: '#55555F' };

// The white spawn-shield / cobalt Bulwark bubble: a fresnel rim, additive.
function bubbleMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: 1 } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 color; uniform float opacity; varying vec3 vN; varying vec3 vV; void main() { float f = pow(1.0 - abs(dot(vN, vV)), 2.2); gl_FragColor = vec4(color * (0.08 + f), (0.08 + f) * opacity); }',
  });
}
const bubbleGeo = new THREE.SphereGeometry(1, 24, 14);

export class TankView {
  constructor(scene, labels, info) {
    this.scene = scene;
    this.id = info.id;
    this.color = null;
    this.group = new THREE.Group();
    this.wreckGroup = null;
    this.label = document.createElement('div');
    labels.appendChild(this.label);
    this.recoil = 0;          // 0..1, the barrel kick
    this.rock = 0;            // hull pitch rock (rad)
    this.visibleLabel = true;
    this.alive = true;
    this.shield = new THREE.Mesh(bubbleGeo, bubbleMaterial('#FFFFFF'));
    this.shield.scale.set(3.2, 2.2, 3.6);
    this.shield.position.y = 0.9;
    this.bulwark = new THREE.Mesh(bubbleGeo, bubbleMaterial('#3D7BFF'));
    this.bulwark.scale.set(3.4, 2.4, 3.8);
    this.bulwark.position.y = 0.9;
    this.group.add(this.shield, this.bulwark);
    scene.add(this.group);
    this.setInfo(info);
  }

  // info: { id, name, paint, team }
  setInfo(info) {
    this.name = info.name;
    const color = info.team ? TEAMS[info.team].color : PAINTS[info.paint] || PAINTS[0];
    if (color !== this.color) {
      this.color = color;
      if (this.model) this.group.remove(this.model.root);
      this.model = buildTank({ color });
      this.group.add(this.model.root);
      this.barrelBase = this.model.barrel.position.z;
    }
    this.label.textContent = info.name;
    this.label.style.color = color;
  }

  ensureWreck() {
    if (this.wreckGroup) return;
    this.wreck = buildTank(WRECK);
    this.wreckGroup = this.wreck.root;
    this.scene.add(this.wreckGroup);
  }

  fired() { this.recoil = 1; this.rock = 0.06; }

  // s: {x, y, z, rot, tYaw, pitch, flags, alive}
  pose(s, dt) {
    const alive = s.alive;
    if (alive !== this.alive) {
      this.alive = alive;
      if (!alive) {
        this.ensureWreck();
        this.wreckGroup.position.set(s.x, s.y, s.z);
        this.wreckGroup.rotation.set(0, s.rot, 0);
        this.wreck.turret.rotation.y = s.tYaw - s.rot + 0.4;
        this.wreck.barrel.rotation.x = 0.25;
        this.wreckAt = performance.now();
      }
    }
    this.group.visible = alive;
    if (this.wreckGroup) this.wreckGroup.visible = !alive && performance.now() - this.wreckAt < 3500;
    if (!alive) { this.label.style.display = 'none'; return; }
    this.recoil = Math.max(0, this.recoil - dt * 4);
    this.rock *= Math.exp(-dt * 8);
    const m = this.model;
    this.group.position.set(s.x, s.y, s.z);
    this.group.rotation.set(0, s.rot, 0);
    m.hull.rotation.x = -this.rock;
    m.turret.rotation.y = s.tYaw - s.rot;
    m.barrel.rotation.x = -s.pitch;
    m.barrel.position.z = this.barrelBase - 0.3 * Math.sin(this.recoil * Math.PI * 0.5);
    const shield = !!(s.flags & FLAG.SHIELD);
    this.shield.visible = shield;
    this.bulwark.visible = !shield && !!(s.flags & FLAG.BULWARK);
    this.shield.rotation.y = this.bulwark.rotation.y = -s.rot;
  }

  // Place the label over the tank, or hide it.
  place(camera, w, h, show) {
    if (!this.alive || !show) { this.label.style.display = 'none'; return; }
    const p = new THREE.Vector3(this.group.position.x, this.group.position.y + 3.1, this.group.position.z).project(camera);
    if (p.z > 1 || p.z < -1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) { this.label.style.display = 'none'; return; }
    this.label.style.display = '';
    // Kept inside the view near the edges, so a name is never cut in half.
    this.label.style.left = `${Math.min(w - 60, Math.max(60, ((p.x + 1) / 2) * w))}px`;
    this.label.style.top = `${Math.max(16, ((1 - p.y) / 2) * h)}px`;
  }

  dispose() {
    this.scene.remove(this.group);
    if (this.wreckGroup) this.scene.remove(this.wreckGroup);
    this.label.remove();
  }
}

export class Tanks {
  constructor(scene, labelsEl) {
    this.scene = scene;
    this.labelsEl = labelsEl;
    this.views = new Map();   // id -> TankView
    this.roster = new Map();  // id -> { name, paint, team, bot }
    this.drawn = new Map();   // id -> the last drawn state
    this.losAt = 0;
    this.los = new Map();     // id -> visible (label LOS)
  }

  setRoster(list) {
    const seen = new Set();
    for (const [id, name, paint, team, bot, , , , , , gone] of list) {
      seen.add(id);
      this.roster.set(id, { id, name, paint, team, bot, gone });
      const v = this.views.get(id);
      if (v) v.setInfo({ id, name, paint, team });
    }
    for (const id of [...this.roster.keys()]) if (!seen.has(id)) this.roster.delete(id);
  }

  view(id) {
    let v = this.views.get(id);
    if (!v) {
      const info = this.roster.get(id) || { id, name: `Tank ${id}`, paint: 0 };
      v = new TankView(this.scene, this.labelsEl, info);
      this.views.set(id, v);
    }
    return v;
  }

  // states: [{id, ...}] for every tank this frame (own tank included).
  update(states, dt) {
    const live = new Set();
    for (const s of states) {
      live.add(s.id);
      this.view(s.id).pose(s, dt);
      this.drawn.set(s.id, s);
    }
    for (const [id, v] of this.views) {
      if (!live.has(id)) { v.dispose(); this.views.delete(id); this.drawn.delete(id); }
    }
  }

  // Labels for everyone but you, hidden behind walls (checked ~5 Hz).
  labels(camera, w, h, meId, world) {
    const now = performance.now();
    if (now - this.losAt > 200 && world) {
      this.losAt = now;
      const c = camera.position;
      for (const [id, s] of this.drawn) {
        if (id === meId) continue;
        const hit = sweep(world, [c.x, c.y, c.z], [s.x, s.y + 2, s.z], null, null);
        this.los.set(id, !hit);
      }
    }
    for (const [id, v] of this.views) v.place(camera, w, h, id !== meId && this.los.get(id) !== false);
  }

  at(id) { return this.drawn.get(id) || null; }
}
