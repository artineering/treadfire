// The bots' navigation grid: 1 m cells, blocked within the tank radius plus
// 0.3 m of any ground collider or the boundary, costed 3x within 1.5 m beyond.
// A* with line-of-sight smoothing.
import { TANK } from '../game/shared/constants.js';
import { footDist, boundsDist, piecesNear } from '../game/shared/collision.js';

const CLEAR = TANK.radius + 0.3;
const SOFT = CLEAR + 1.5;

export class Nav {
  constructor(world) {
    this.world = world;
    const b = world.bounds;
    this.hx = Math.ceil(b.kind === 'circle' ? b.r : b.hx);
    this.hz = Math.ceil(b.kind === 'circle' ? b.r : b.hz);
    this.w = this.hx * 2;
    this.h = this.hz * 2;
    this.cost = new Uint8Array(this.w * this.h); // 0 blocked, 1 free, 3 near a wall
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      const x = i - this.hx + 0.5, z = j - this.hz + 0.5;
      this.cost[j * this.w + i] = this.cellCost(x, z);
    }
  }

  cellCost(x, z) {
    let d = boundsDist(this.world.bounds, x, z);
    if (d < CLEAR) return 0;
    // Pieces within reach: check the grid cells around.
    const seen = new Set();
    for (const dx of [-8, 0, 8]) for (const dz of [-8, 0, 8]) {
      for (const p of piecesNear(this.world, x + dx, z + dz)) {
        if (!p.ground || seen.has(p)) continue;
        seen.add(p);
        d = Math.min(d, footDist(p, x, z));
      }
    }
    if (d < CLEAR) return 0;
    return d < SOFT ? 3 : 1;
  }

  cellOf(x, z) {
    const i = Math.floor(x + this.hx), j = Math.floor(z + this.hz);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return -1;
    return j * this.w + i;
  }
  center(c) { return [(c % this.w) - this.hx + 0.5, Math.floor(c / this.w) - this.hz + 0.5]; }
  free(c) { return c >= 0 && this.cost[c] > 0; }

  // The nearest free cell to a point (square rings outward).
  nearestFree(x, z, maxR = 40) {
    const c0 = this.cellOf(x, z);
    if (this.free(c0)) return c0;
    const ci = Math.floor(x + this.hx), cj = Math.floor(z + this.hz);
    for (let r = 1; r <= maxR; r++) {
      let best = -1, bd = Infinity;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= this.w || j >= this.h) continue;
        const c = j * this.w + i;
        if (!this.free(c)) continue;
        const [cx, cz] = this.center(c), d = (cx - x) ** 2 + (cz - z) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  // Flood fill from a cell; returns a Uint8Array of reached cells.
  flood(start) {
    const seen = new Uint8Array(this.cost.length);
    const q = [start];
    seen[start] = 1;
    while (q.length) {
      const c = q.pop();
      const i = c % this.w, j = (c - i) / this.w;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= this.w || nj >= this.h) continue;
        const n = nj * this.w + ni;
        if (!seen[n] && this.cost[n] > 0) { seen[n] = 1; q.push(n); }
      }
    }
    return seen;
  }

  // Is the straight line between two points through free cells only?
  lineFree(ax, az, bx, bz) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / 0.5);
    for (let k = 0; k <= n; k++) {
      const f = n ? k / n : 0;
      if (!this.free(this.cellOf(ax + (bx - ax) * f, az + (bz - az) * f))) return false;
    }
    return true;
  }

  // A* from (ax, az) to (bx, bz). Returns a smoothed list of [x, z] or null.
  // `avoid` is an optional cell whose neighbors cost more (stuck recovery).
  path(ax, az, bx, bz, budget = 40000, avoid = -1) {
    const s = this.nearestFree(ax, az, 6), g = this.nearestFree(bx, bz, 20);
    if (s < 0 || g < 0) return null;
    if (s === g) return [this.center(g)];
    const N = this.cost.length;
    this.gs ||= new Float32Array(N);
    this.from ||= new Int32Array(N);
    this.mark ||= new Uint32Array(N);
    this.done ||= new Uint32Array(N);
    const { gs, from, mark, done } = this;
    const gen = (this.gen = (this.gen || 0) + 1);
    const [gx, gz] = this.center(g);
    const ai = avoid >= 0 ? avoid % this.w : -99, aj = avoid >= 0 ? Math.floor(avoid / this.w) : -99;
    const heap = new Heap();
    gs[s] = 0; from[s] = -1; mark[s] = gen;
    heap.push(s, 0);
    let steps = 0, found = false;
    const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
    while (heap.size && steps++ < budget) {
      const c = heap.pop();
      if (done[c] === gen) continue; // a stale heap entry: already expanded
      done[c] = gen;
      if (c === g) { found = true; break; }
      const i = c % this.w, j = (c - i) / this.w;
      for (const [di, dj, len] of D) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= this.w || nj >= this.h) continue;
        const n = nj * this.w + ni;
        if (!this.cost[n]) continue;
        if (di && dj && (!this.cost[j * this.w + ni] || !this.cost[nj * this.w + i])) continue;
        const near = Math.abs(ni - ai) <= 2 && Math.abs(nj - aj) <= 2 ? 8 : 1;
        const ng = gs[c] + len * this.cost[n] * near;
        if (done[n] === gen || (mark[n] === gen && ng >= gs[n])) continue;
        mark[n] = gen; gs[n] = ng; from[n] = c;
        // A slightly weighted heuristic (1.3): a near-shortest path for far fewer expansions.
        heap.push(n, ng + 1.3 * Math.hypot(ni - this.hx + 0.5 - gx, nj - this.hz + 0.5 - gz));
      }
    }
    if (!found) return null;
    const cells = [];
    for (let c = g; c !== -1; c = from[c]) cells.push(c);
    cells.reverse();
    // Line-of-sight smoothing.
    const pts = cells.map(c => this.center(c));
    const out = [];
    let k = 0;
    while (k < pts.length - 1) {
      let far = k + 1;
      for (let m = Math.min(pts.length - 1, k + 40); m > k + 1; m--) {
        if (this.lineFree(pts[k][0], pts[k][1], pts[m][0], pts[m][1])) { far = m; break; }
      }
      out.push(pts[far]);
      k = far;
    }
    return out;
  }
}

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(k, v) {
    const K = this.k, V = this.v;
    let i = K.length;
    K.push(k); V.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (V[p] <= v) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = k; V[i] = v;
  }
  pop() {
    const K = this.k, V = this.v, top = K[0];
    const lk = K.pop(), lv = V.pop();
    if (K.length) {
      let i = 0;
      const n = K.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && V[c + 1] < V[c]) c++;
        if (V[c] >= lv) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = lk; V[i] = lv;
    }
    return top;
  }
}
