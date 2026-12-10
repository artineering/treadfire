// Client prediction for your own tank: the shared applyInput and moveTank at
// the fixed step, reset to the server's `me` on every snapshot with the
// unacknowledged inputs replayed on top. The tank is drawn between the last
// two predicted steps, with reconciliation errors smoothed over ~100 ms.
import { applyInput, moveTank, newTank, copyTank } from '../shared/physics.js';
import { wrapAngle } from '../shared/constants.js';

const SNAP = 4;          // m: errors above this snap instead of smoothing
const SMOOTH = 0.1;      // s: error decay time

const lerpAngle = (a, b, f) => a + wrapAngle(b - a) * f;

export class Predict {
  constructor() {
    this.world = null;
    this.cur = newTank();
    this.prev = newTank();
    this.history = [];   // {s, b, y, d}
    this.alive = false;
    this.spawnId = -1;
    this.err = [0, 0, 0];
    this.errRot = 0;
    this.lastAck = -1;
    this.corrections = 0;  // count of non-trivial corrections (debug)
  }

  setWorld(world) { this.world = world; this.history.length = 0; }

  // One client step. Returns true when this input fires.
  step(inp) {
    this.history.push(inp);
    if (this.history.length > 120) this.history.shift();
    if (!this.alive || !this.world) return false;
    copyTank(this.prev, this.cur);
    const fired = applyInput(this.cur, inp);
    // The server fires from the state after the input, before the move.
    if (fired) this.fireState = { ...this.cur };
    moveTank(this.cur, this.world);
    return fired;
  }

  // The server's view of our tank. `alpha` is the current render blend, so
  // the visual error is measured where the tank is drawn.
  reconcile(me, spawnId, alpha) {
    const wasAlive = this.alive;
    this.alive = !!me.alive;
    this.lastAck = me.ack;
    while (this.history.length && this.history[0].s <= me.ack) this.history.shift();
    if (!this.alive) return;
    const before = this.drawn(alpha);
    copyTank(this.cur, me);
    copyTank(this.prev, me);
    for (const h of this.history) {
      copyTank(this.prev, this.cur);
      applyInput(this.cur, h);
      moveTank(this.cur, this.world);
    }
    const respawned = !wasAlive || spawnId !== this.spawnId;
    this.spawnId = spawnId;
    if (respawned) { this.err = [0, 0, 0]; this.errRot = 0; return; }
    const after = this.drawn(alpha, false);
    const ex = before.x - after.x, ey = before.y - after.y, ez = before.z - after.z;
    if (Math.hypot(ex, ey, ez) > SNAP) { this.err = [0, 0, 0]; this.errRot = 0; return; }
    if (Math.hypot(ex, ez) > 0.05) this.corrections++;
    this.err = [ex, ey, ez];
    this.errRot = wrapAngle(before.rot - after.rot);
  }

  // Decay the smoothed error (call once a frame).
  decay(dt) {
    const k = Math.exp(-dt / SMOOTH);
    this.err[0] *= k; this.err[1] *= k; this.err[2] *= k;
    this.errRot *= k;
  }

  // The drawn state: between the last two predicted steps, plus the error.
  drawn(alpha, withErr = true) {
    const a = this.prev, b = this.cur;
    const e = withErr ? this.err : [0, 0, 0];
    return {
      x: a.x + (b.x - a.x) * alpha + e[0],
      y: a.y + (b.y - a.y) * alpha + e[1],
      z: a.z + (b.z - a.z) * alpha + e[2],
      rot: lerpAngle(a.rot, b.rot, alpha) + (withErr ? this.errRot : 0),
      tYaw: lerpAngle(a.tYaw, b.tYaw, alpha),
      pitch: a.pitch + (b.pitch - a.pitch) * alpha,
      spd: b.spd,
    };
  }
}
