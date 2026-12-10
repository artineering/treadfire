// Shells in flight. Every shell is an analytic arc (p, v, launch tick k), so
// it is drawn at any tick without a stream of positions. Remote shells are
// drawn at the estimated server tick; your own shots appear the moment you
// fire (predicted) and are matched to the server's `shot` by its seq (cs).
import * as THREE from 'three';
import { DT, SHELL } from '../shared/constants.js';
import { shellAt } from '../shared/ballistics.js';
import { glowTexture } from './world.js';

const HEAD = glowTexture('rgba(255,250,230,1)', 'rgba(255,170,60,0)', 64, 0.2);
const TRAIL_N = 10;
const TRAIL_DT = 0.018; // s between trail points

export class Shells {
  constructor(scene, effects) {
    this.scene = scene;
    this.effects = effects;
    this.list = new Map();    // server id -> shell
    this.pending = [];        // own predicted shells not yet matched
    this.tmp = [0, 0, 0];
  }

  make(color = '#FFD27A') {
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: HEAD, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    head.scale.set(1.1, 1.1, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 3), 3));
    const cols = new Float32Array(TRAIL_N * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < TRAIL_N; i++) { const f = 1 - i / TRAIL_N; cols[i * 3] = c.r * f; cols[i * 3 + 1] = c.g * f; cols[i * 3 + 2] = c.b * f; }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const trail = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    trail.frustumCulled = false;
    const group = new THREE.Group();
    group.add(head, trail);
    this.scene.add(group);
    return { group, head, trail };
  }

  // A predicted shot of your own: p, v at local tick k (in server ticks).
  predict(cs, i, p, v, k, arc, mod) {
    const s = { cs, i, p, v, k, arc, mod, own: true, born: performance.now(), view: this.make() };
    this.pending.push(s);
    return s;
  }

  onShot(e, meId) {
    if (this.list.has(e.id)) return;
    if (e.o === meId) {
      const j = this.pending.findIndex(s => s.cs === e.cs && s.i === e.i);
      if (j >= 0) {
        const s = this.pending.splice(j, 1)[0];
        // Adopt the server's arc; the views barely differ.
        Object.assign(s, { id: e.id, p: e.p, v: e.v, k: e.k, arc: e.arc, mod: e.mod });
        this.list.set(e.id, s);
        return;
      }
    }
    this.list.set(e.id, { id: e.id, o: e.o, p: e.p, v: e.v, k: e.k, arc: e.arc, mod: e.mod, own: e.o === meId, view: this.make(e.mod === 'ricochet' ? '#D8B4FF' : '#FFD27A') });
  }

  onBounce(e) {
    const s = this.list.get(e.id);
    if (s) { s.p = e.p; s.v = e.v; s.k = e.k; }
  }

  remove(s) {
    this.scene.remove(s.view.group);
    s.view.head.material.dispose();
    s.view.trail.geometry.dispose();
    s.view.trail.material.dispose();
  }

  onFizz(e) {
    const s = this.list.get(e.id);
    if (s) { this.remove(s); this.list.delete(e.id); }
  }

  // The shell ends at the boom point; returns the shell (or null).
  onBoom(e) {
    const s = this.list.get(e.id);
    if (s) { this.remove(s); this.list.delete(e.id); }
    return s || null;
  }

  // The server refused a shot you predicted: take one back.
  onRej(cs) {
    const j = this.pending.findIndex(s => s.cs === cs);
    if (j >= 0) { this.remove(this.pending[j]); this.pending.splice(j, 1); }
    // The twin partner too.
    const k = this.pending.findIndex(s => s.cs === cs);
    if (k >= 0) { this.remove(this.pending[k]); this.pending.splice(k, 1); }
  }

  // T: the estimated server tick now; rtt: seconds.
  update(T, rtt) {
    const now = performance.now();
    for (let j = this.pending.length - 1; j >= 0; j--) {
      const s = this.pending[j];
      if (now - s.born > rtt * 1000 + 150 + 250) { this.remove(s); this.pending.splice(j, 1); continue; }
      this.draw(s, T);
    }
    for (const [id, s] of this.list) {
      if ((T - s.k) * DT > SHELL.maxLife + 1) { this.remove(s); this.list.delete(id); continue; }
      this.draw(s, T);
    }
  }

  draw(s, T) {
    const t = Math.max(0, (T - s.k) * DT);
    const out = this.tmp;
    shellAt(s.p, s.v, t, out);
    s.view.head.position.set(out[0], Math.max(0.05, out[1]), out[2]);
    const arr = s.view.trail.geometry.attributes.position.array;
    for (let i = 0; i < TRAIL_N; i++) {
      shellAt(s.p, s.v, Math.max(0, t - i * TRAIL_DT), out);
      arr[i * 3] = out[0]; arr[i * 3 + 1] = Math.max(0.05, out[1]); arr[i * 3 + 2] = out[2];
    }
    s.view.trail.geometry.attributes.position.needsUpdate = true;
  }

  // Each shell's predicted landing (for the whistle): [{s, p, tLeft}].
  all() { return [...this.list.values(), ...this.pending]; }

  clear() {
    for (const s of this.list.values()) this.remove(s);
    for (const s of this.pending) this.remove(s);
    this.list.clear();
    this.pending.length = 0;
  }
}
