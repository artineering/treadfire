// Short-lived effects: explosion flash, dust ring, debris, smoke, muzzle
// flash, scorch marks and camera shake. Everything is pooled sprites and
// small meshes, so a busy fight costs few allocations.
import * as THREE from 'three';
import { glowTexture } from './world.js';

const FLASH = glowTexture('rgba(255,236,190,1)', 'rgba(255,120,40,0)', 128, 0.12);
const PUFF = glowTexture('rgba(150,150,170,0.55)', 'rgba(120,120,140,0)', 64);
const DUST = glowTexture('rgba(150,140,160,0.6)', 'rgba(90,85,100,0)', 64);
const SCORCH = glowTexture('rgba(0,0,0,0.85)', 'rgba(0,0,0,0)', 128, 0.35);
const debrisGeo = new THREE.BoxGeometry(0.35, 0.22, 0.3);
const debrisMat = new THREE.MeshLambertMaterial({ color: '#6E6A63', flatShading: true });
const ringGeo = new THREE.RingGeometry(0.85, 1, 40);

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.live = [];     // {obj, t, life, update(f, dt)}
    this.scorches = [];
    this.shakeAmt = 0;
    this.dustN = 0;     // live tread-dust sprites, capped to keep draw calls low
  }

  add(obj, life, update) {
    this.scene.add(obj);
    this.live.push({ obj, t: 0, life, update });
  }

  sprite(tex, color, additive) {
    return new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
  }

  // An explosion at p (world), surface normal n, arc 'low'/'high'.
  explode(p, n, arc, big = false) {
    const r = arc === 'high' ? 7 : 5;
    const pos = new THREE.Vector3(p[0], Math.max(0.2, p[1]), p[2]);
    // Flash.
    const flash = this.sprite(FLASH, '#FFFFFF', true);
    flash.position.copy(pos);
    this.add(flash, 0.35, (f, s) => { const k = r * (1.2 + f * 1.4) * (big ? 1.5 : 1); s.scale.set(k, k, 1); s.material.opacity = 1 - f; });
    // Smoke puffs.
    for (let i = 0; i < 5; i++) {
      const puff = this.sprite(PUFF, '#8A8AA0', false);
      const a = Math.random() * Math.PI * 2, d = Math.random() * r * 0.4;
      puff.position.set(pos.x + Math.cos(a) * d, pos.y + 0.5 + Math.random(), pos.z + Math.sin(a) * d);
      const vy = 1.2 + Math.random();
      this.add(puff, 1.6 + Math.random(), (f, s, dt) => { s.position.y += vy * dt; const k = 2 + f * 5; s.scale.set(k, k, 1); s.material.opacity = 0.8 * (1 - f); });
    }
    // Dust ring on the ground.
    if (p[1] < 1.5) {
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#8C8296', transparent: true, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p[0], 0.08, p[2]);
      this.add(ring, 0.7, (f, m) => { const k = r * (0.3 + f * 1.1); m.scale.set(k, k, 1); m.material.opacity = 0.6 * (1 - f); });
      this.scorch(p[0], p[2], r * 0.55);
    }
    // Debris.
    const count = big ? 10 : 6;
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(debrisGeo, debrisMat);
      m.position.copy(pos);
      const v = new THREE.Vector3((Math.random() - 0.5) * 12 + n[0] * 4, 6 + Math.random() * 8 + n[1] * 2, (Math.random() - 0.5) * 12 + n[2] * 4);
      const spin = new THREE.Vector3(Math.random() * 9, Math.random() * 9, Math.random() * 9);
      this.add(m, 1.2 + Math.random() * 0.6, (f, o, dt) => {
        v.y -= 22 * dt;
        o.position.addScaledVector(v, dt);
        if (o.position.y < 0.1) { o.position.y = 0.1; v.y *= -0.3; v.x *= 0.6; v.z *= 0.6; }
        o.rotation.x += spin.x * dt; o.rotation.y += spin.y * dt; o.rotation.z += spin.z * dt;
        o.scale.setScalar(f > 0.8 ? (1 - f) * 5 : 1);
      });
    }
  }

  // Your own shell's impact also flares through walls for a moment.
  flare(p) {
    const s = this.sprite(FLASH, '#FFB020', true);
    s.material.depthTest = false;
    s.renderOrder = 20;
    s.position.set(p[0], p[1] + 1, p[2]);
    this.add(s, 0.8, (f, o) => { const k = 4 + f * 3; o.scale.set(k, k * 2.2, 1); o.material.opacity = 0.7 * (1 - f); });
  }

  muzzle(pos, dir) {
    const s = this.sprite(FLASH, '#FFE0A0', true);
    s.position.copy(pos);
    this.add(s, 0.09, (f, o) => { const k = 2.4 * (1 - f * 0.5); o.scale.set(k, k, 1); o.material.opacity = 1 - f; });
    const puff = this.sprite(PUFF, '#9A9AB0', false);
    puff.position.copy(pos).addScaledVector(dir, 0.6);
    this.add(puff, 0.9, (f, o, dt) => { o.position.addScaledVector(dir, dt * 2); o.position.y += dt * 0.8; const k = 1 + f * 2.5; o.scale.set(k, k, 1); o.material.opacity = 0.6 * (1 - f); });
  }

  dust(x, z, size = 1, y = 0) {
    if (this.dustN >= 24) return;
    this.dustN++;
    const s = this.sprite(DUST, '#7C7486', false);
    s.userData.dust = true;
    s.position.set(x + (Math.random() - 0.5), y + 0.4, z + (Math.random() - 0.5));
    this.add(s, 0.8, (f, o, dt) => { o.position.y += dt * 0.6; const k = size * (1.2 + f * 2.4); o.scale.set(k, k, 1); o.material.opacity = 0.8 * (1 - f); });
  }

  // Hop Jets: flame jets at the hull's rear corners, one frame's worth.
  jet(x, y, z, rot) {
    const cx = Math.cos(rot), sx = Math.sin(rot);
    for (const side of [-1, 1]) {
      const s = this.sprite(FLASH, '#FF9A30', true);
      // Just outside each tread, a little behind the middle (forward is (sin, cos)),
      // so the chase camera can see them.
      s.position.set(x - sx * 0.6 + cx * side * 1.7, y - 0.1, z - cx * 0.6 - sx * side * 1.7);
      this.add(s, 0.12, (f, o, dt) => { o.position.y -= dt * 3; const k = 1.2 + Math.random() * 0.4; o.scale.set(k, k * 2.8, 1); o.material.opacity = 0.95 * (1 - f); });
    }
  }

  // Landing from a hop: a dust ring.
  landRing(x, y, z) {
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#8C8296', transparent: true, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y + 0.08, z);
    this.add(ring, 0.5, (f, m) => { const k = 1.5 + f * 3.5; m.scale.set(k, k, 1); m.material.opacity = 0.55 * (1 - f); });
  }

  // A big burst when a tank is wrecked.
  burst(x, y, z) {
    this.explode([x, y + 1, z], [0, 1, 0], 'high', true);
    this.shake(0.6);
  }

  // A burst ring in a color (pickups, captures).
  ringBurst(x, y, z, color, r = 4) {
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y, z);
    this.add(ring, 0.6, (f, m) => { const k = r * (0.2 + f); m.scale.set(k, k, 1); m.material.opacity = 1 - f; });
  }

  scorch(x, z, r) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({ map: SCORCH, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.random() * Math.PI * 2;
    m.position.set(x, 0.04, z);
    this.scene.add(m);
    this.scorches.push({ m, t: 0 });
    if (this.scorches.length > 40) { const old = this.scorches.shift(); this.scene.remove(old.m); old.m.geometry.dispose(); old.m.material.dispose(); }
  }

  shake(amount) { this.shakeAmt = Math.min(1.2, this.shakeAmt + amount); }

  update(dt) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const e = this.live[i];
      e.t += dt;
      const f = Math.min(1, e.t / e.life);
      e.update(f, e.obj, dt);
      if (f >= 1) {
        if (e.obj.userData.dust) this.dustN--;
        this.scene.remove(e.obj);
        if (e.obj.material && e.obj.material !== debrisMat) e.obj.material.dispose();
        this.live.splice(i, 1);
      }
    }
    for (let i = this.scorches.length - 1; i >= 0; i--) {
      const s = this.scorches[i];
      s.t += dt;
      s.m.material.opacity = Math.max(0, 1 - s.t / 20);
      if (s.t > 20) { this.scene.remove(s.m); s.m.geometry.dispose(); s.m.material.dispose(); this.scorches.splice(i, 1); }
    }
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.2);
  }

  clear() {
    for (const e of this.live) this.scene.remove(e.obj);
    for (const s of this.scorches) this.scene.remove(s.m);
    this.live.length = 0;
    this.scorches.length = 0;
    this.dustN = 0;
  }
}
