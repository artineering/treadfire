// Remote tanks, drawn a little in the past on the server timeline so there
// are always two snapshots to blend between. The delay adapts to the
// snapshot spacing and jitter (70 to 200 ms); a spawnId change snaps.
import { TICK_RATE, wrapAngle, clamp } from '../shared/constants.js';
import { FLAG } from '../shared/protocol.js';

const DT = 1 / TICK_RATE;
const MAX_EXTRA = 0.1 * TICK_RATE; // extrapolate at most 100 ms

export class Interp {
  constructor() {
    this.snaps = [];        // [{k, rows: Map(id -> row)}], oldest first
    this.gap = 1;           // ticks between snapshots (EWMA)
    this.jitter = 0;        // seconds (EWMA of arrival error)
    this.lastArrive = 0;
    this.delay = 0.1;       // seconds
  }

  reset() { this.snaps.length = 0; }

  push(k, rows, now = performance.now()) {
    const last = this.snaps[this.snaps.length - 1];
    if (last && k <= last.k) return;
    if (last) {
      const g = k - last.k;
      this.gap = this.gap * 0.9 + g * 0.1;
      const expect = g * DT * 1000, got = now - this.lastArrive;
      this.jitter = this.jitter * 0.9 + (Math.abs(got - expect) / 1000) * 0.1;
    }
    this.lastArrive = now;
    const m = new Map();
    for (const r of rows) m.set(r[0], r);
    this.snaps.push({ k, rows: m });
    if (this.snaps.length > 40) this.snaps.shift();
    this.delay = clamp(2.5 * this.gap * DT + 2 * this.jitter, 0.07, 0.2);
  }

  latest() { return this.snaps[this.snaps.length - 1]; }

  // Every remote tank at render tick T: [{id, x, y, z, rot, tYaw, pitch, hp,
  // flags, spawnId, alive}].
  sample(T, skipId) {
    const out = [];
    const n = this.snaps.length;
    if (!n) return out;
    const last = this.snaps[n - 1];
    if (T > last.k + MAX_EXTRA) T = last.k + MAX_EXTRA;
    // The pair around T.
    let i = n - 1;
    while (i > 0 && this.snaps[i - 1].k > T) i--;
    const b = this.snaps[i], a = i > 0 ? this.snaps[i - 1] : null;
    for (const [id, rb] of last.rows) {
      if (id === skipId) continue;
      let r1 = b.rows.get(id), r0 = a ? a.rows.get(id) : null, f = 0;
      if (!r1) { r1 = rb; r0 = null; }
      if (r0 && r0[9] === r1[9] && b.k > a.k) f = clamp((T - a.k) / (b.k - a.k), 0, 1 + MAX_EXTRA / (b.k - a.k));
      else r0 = null;
      if (T > b.k && !r0 && i === n - 1) {
        // Past the newest snapshot: extrapolate from the previous one.
        const p = n > 1 ? this.snaps[n - 2].rows.get(id) : null;
        if (p && p[9] === r1[9]) { r0 = p; f = 1 + (T - b.k) / Math.max(1, b.k - this.snaps[n - 2].k); }
      }
      const L = (j) => (r0 ? r0[j] + (r1[j] - r0[j]) * f : r1[j]);
      const A = (j) => (r0 ? r0[j] + wrapAngle(r1[j] - r0[j]) * f : r1[j]);
      out.push({
        id, x: L(1), y: L(2), z: L(3), rot: A(4), tYaw: A(5), pitch: L(6), hp: r1[7], flags: r1[8], spawnId: r1[9],
        alive: !!(r1[8] & FLAG.ALIVE),
      });
    }
    return out;
  }
}
