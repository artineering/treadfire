// The ranging marker: where a shot fired now would land. The arc from the
// predicted muzzle is swept with the server's collision test against the
// props, the drawn tanks and the ground; the ring (the arc's true splash
// radius) lies flat on whatever it hits. Behind cover it is drawn again,
// dashed, through walls. Also: the aim tick and a dotted arc preview.
import * as THREE from 'three';
import { ARCS, SHELL, wrapAngle } from '../shared/constants.js';
import { muzzle, shellAt, shellVel } from '../shared/ballistics.js';
import { sweep } from '../shared/collision.js';

const STEP_T = 1 / 45;        // s per swept segment

function ringMesh(dashed, opacity, depthTest) {
  let geo;
  if (!dashed) geo = new THREE.RingGeometry(0.92, 1, 64);
  else {
    const parts = [];
    for (let i = 0; i < 24; i++) parts.push(new THREE.RingGeometry(0.9, 1, 4, 1, (i / 24) * Math.PI * 2, (Math.PI * 2) / 48));
    geo = mergeRing(parts);
  }
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#F4EBDD', transparent: true, opacity, depthTest, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  m.renderOrder = depthTest ? 5 : 15;
  return m;
}

function mergeRing(parts) {
  const pos = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    pos.push(...g.attributes.position.array);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

function pip(depthTest, opacity) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(1, 16), new THREE.MeshBasicMaterial({ color: '#F4EBDD', transparent: true, opacity, depthTest, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  m.renderOrder = depthTest ? 6 : 16;
  return m;
}

class Ring {
  constructor(scene, dim = false) {
    this.g = new THREE.Group();
    this.front = ringMesh(false, dim ? 0.4 : 0.95, true);
    this.back = ringMesh(true, dim ? 0.15 : 0.35, false);
    this.pipF = pip(true, dim ? 0 : 1);
    this.pipB = pip(false, dim ? 0 : 0.35);
    this.g.add(this.front, this.back, this.pipF, this.pipB);
    scene.add(this.g);
  }

  // Lie on the surface at p with normal n.
  place(p, n, radius, pipR, color) {
    this.g.visible = true;
    this.g.position.set(p[0] + n[0] * 0.06, p[1] + n[1] * 0.06, p[2] + n[2] * 0.06);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(n[0], n[1], n[2]));
    this.g.quaternion.copy(q);
    this.front.scale.setScalar(radius);
    this.back.scale.setScalar(radius);
    this.pipF.scale.setScalar(pipR);
    this.pipB.scale.setScalar(pipR);
    for (const m of [this.front, this.back, this.pipF, this.pipB]) m.material.color.set(color);
  }

  hide() { this.g.visible = false; }
}

export class Marker {
  constructor(scene) {
    this.scene = scene;
    this.rings = [new Ring(scene), new Ring(scene)];      // main, twin partner
    this.bounceRing = new Ring(scene, true);
    this.tick = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.8, 24), new THREE.MeshBasicMaterial({ color: '#F4EBDD', transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
    this.tick.rotation.x = -Math.PI / 2;
    scene.add(this.tick);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    dg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    this.dots = new THREE.Points(dg, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false }));
    this.dots.frustumCulled = false;
    scene.add(this.dots);
    this.hit = null;      // the main result: {p, n, kind, tank, dist}
    this.visible = true;
  }

  // Sweep one arc from (p, v). Returns {p, n, kind, tank, t, bounce?}.
  trace(world, p, v, tanks, ricochet) {
    const a = [0, 0, 0], b = [0, 0, 0];
    let t = 0;
    shellAt(p, v, 0, a);
    while (t < SHELL.maxLife) {
      const t1 = t + STEP_T;
      shellAt(p, v, t1, b);
      const h = sweep(world, a, b, tanks, null);
      if (h) {
        const tHit = t + STEP_T * h.f;
        if (ricochet && h.kind !== 'tank') {
          const vv = shellVel(v, tHit), nn = h.n;
          const dot = vv[0] * nn[0] + vv[1] * nn[1] + vv[2] * nn[2], d = SHELL.bounceDamping;
          const v2 = [(vv[0] - 2 * dot * nn[0]) * d, (vv[1] - 2 * dot * nn[1]) * d, (vv[2] - 2 * dot * nn[2]) * d];
          const p2 = [h.p[0] + nn[0] * 0.08, Math.max(0.05, h.p[1] + nn[1] * 0.08), h.p[2] + nn[2] * 0.08];
          const rest = this.trace(world, p2, v2, tanks, false);
          if (rest) rest.bounce = { p: h.p, n: h.n };
          return rest;
        }
        return { ...h, t: tHit };
      }
      a[0] = b[0]; a[1] = b[1]; a[2] = b[2];
      t = t1;
    }
    return null;
  }

  // tank: the drawn own tank {x, y, z, rot, tYaw, pitch}; st: predicted state
  // {charge, arc, mod, aimD}; aimYaw: the camera's aim; others: drawn tanks
  // (not you); visible(id): line of sight; camera for the pip size.
  update(world, tank, st, aimYaw, others, visible, camera) {
    if (!this.visible || !tank) { this.hideAll(); return; }
    const twin = st.mod === 'twin';
    const sides = twin ? [-SHELL.twinGap / 2, SHELL.twinGap / 2] : [0];
    const radius = ARCS[st.arc]?.radius || 5;
    let main = null;
    sides.forEach((side, i) => {
      const { p, v } = muzzle(tank, st.charge, side);
      const h = this.trace(world, p, v, others, st.mod === 'ricochet');
      const ring = this.rings[i];
      if (!h) { ring.hide(); return; }
      const red = h.kind === 'tank' && visible(h.tank.id);
      const dist = camera.position.distanceTo(new THREE.Vector3(h.p[0], h.p[1], h.p[2]));
      // Ring never under 12 px across; pip a constant 8 px.
      const px = (2 * Math.tan((camera.fov * Math.PI) / 360) * dist) / innerHeight;
      ring.place(h.p, h.n, Math.max(radius, 6 * px), 4 * px, red ? '#FF4A3D' : '#F4EBDD');
      if (i === 0) {
        main = { ...h, red, p0: p, v0: v };
        if (h.bounce) this.bounceRing.place(h.bounce.p, h.bounce.n, 1.6, 0, '#D8B4FF');
        else this.bounceRing.hide();
      }
    });
    if (!twin) this.rings[1].hide();
    if (!main) this.bounceRing.hide();
    this.hit = main;
    // The aim tick, while the turret is still turning.
    const off = Math.abs(wrapAngle(aimYaw - tank.tYaw));
    if (off > Math.PI / 180) {
      this.tick.visible = true;
      this.tick.position.set(tank.x + Math.sin(aimYaw) * st.aimD, 0.07, tank.z + Math.cos(aimYaw) * st.aimD);
    } else this.tick.visible = false;
    // Dotted preview of the first 35% of the arc, a dot every 2 m.
    const pos = this.dots.geometry.attributes.position.array, col = this.dots.geometry.attributes.color.array;
    let n = 0;
    if (main) {
      const tEnd = main.t * 0.35, speed = Math.hypot(...main.v0) || 1, dt = 2 / speed, o = [0, 0, 0];
      for (let t = dt; t < tEnd && n < 64; t += dt, n++) {
        shellAt(main.p0, main.v0, t, o);
        pos[n * 3] = o[0]; pos[n * 3 + 1] = o[1]; pos[n * 3 + 2] = o[2];
        const f = 0.6 * (1 - t / tEnd);
        col[n * 3] = col[n * 3 + 1] = col[n * 3 + 2] = f;
      }
    }
    this.dots.geometry.setDrawRange(0, n);
    this.dots.geometry.attributes.position.needsUpdate = true;
    this.dots.geometry.attributes.color.needsUpdate = true;
  }

  hideAll() {
    for (const r of this.rings) r.hide();
    this.bounceRing.hide();
    this.tick.visible = false;
    this.dots.geometry.setDrawRange(0, 0);
    this.hit = null;
  }
}

