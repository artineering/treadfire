// Server-owned shells: analytic arcs, swept each tick against the world and
// the tanks with the shared collision test.
//
// A shell's position at server tick T is shellAt(p0, v0, (T - k0) * DT), where
// k0 is its (fractional) launch tick. A new shell is fast-forwarded by the
// shooter's one-way latency (k0 = tick - ff / DT), and the part of the arc it
// skipped is swept in the same tick, so nothing is tunneled through.
import { SHELL, ARCS, DT, TANK } from '../game/shared/constants.js';
import { shellAt, shellVel, muzzle } from '../game/shared/ballistics.js';
import { sweep, insideTank } from '../game/shared/collision.js';

const r3 = v => Math.round(v * 1000) / 1000;
const OWNER_GRACE = 0.3; // the shooter can't be hit by its own shell this early

export class Shells {
  constructor(room) {
    this.room = room;
    this.list = [];
    this.nextId = 1;
  }

  clear() { this.list.length = 0; }

  // Fire from a player's tank. `cs` is the client's seq for the shot; `ff` is
  // the fast-forward in seconds.
  fire(pl, cs, ff) {
    const t = pl.tank, room = this.room;
    const sides = t.mod === 'twin' ? [-SHELL.twinGap / 2, SHELL.twinGap / 2] : [0];
    const k = room.tick - ff / DT;
    sides.forEach((side, i) => {
      const { p, v } = muzzle(t, t.charge, side);
      const s = {
        id: this.nextId++, owner: pl, p0: p, v0: v, launch: p, k0: k, kStart: k, swept: 0,
        arc: t.arc, mod: t.mod === 'ricochet' ? 'ricochet' : null, bounced: false, cs, i,
      };
      this.list.push(s);
      room.event({ t: 'shot', id: s.id, o: pl.id, k: r3(k), p: p.map(r3), v: v.map(r3), cs, i, n: sides.length, arc: s.arc, mod: s.mod });
    });
    pl.stats.shots++;
  }

  step() {
    const room = this.room;
    const tanks = room.aliveTanks();
    for (let n = this.list.length - 1; n >= 0; n--) {
      const s = this.list[n];
      const age = (room.tick - s.k0) * DT;
      if (age <= s.swept) continue;
      const a = shellAt(s.p0, s.v0, s.swept), b = shellAt(s.p0, s.v0, age);
      const skip = !s.bounced && age < OWNER_GRACE ? s.owner.tank : null;
      const hit = sweep(room.world, a, b, tanks, skip);
      if (!hit) {
        s.swept = age;
        if ((room.tick - s.kStart) * DT > SHELL.maxLife) {
          this.list.splice(n, 1);
          room.event({ t: 'fizz', id: s.id });
        }
        continue;
      }
      const tHit = s.swept + (age - s.swept) * hit.f;
      if (s.mod === 'ricochet' && !s.bounced && hit.kind !== 'tank') {
        // Bounce once: reflect the velocity off the surface, damped. The new
        // leg starts at the bounce moment and is swept on from there.
        const v = shellVel(s.v0, tHit), nn = hit.n;
        const dot = v[0] * nn[0] + v[1] * nn[1] + v[2] * nn[2];
        const d = SHELL.bounceDamping;
        s.v0 = [(v[0] - 2 * dot * nn[0]) * d, (v[1] - 2 * dot * nn[1]) * d, (v[2] - 2 * dot * nn[2]) * d];
        s.p0 = [hit.p[0] + nn[0] * 0.08, Math.max(0.05, hit.p[1] + nn[1] * 0.08), hit.p[2] + nn[2] * 0.08];
        s.k0 += tHit / DT;
        s.swept = 0;
        s.bounced = true;
        room.event({ t: 'bounce', id: s.id, k: r3(s.k0), p: s.p0.map(r3), v: s.v0.map(r3) });
        n++; // sweep the rest of this tick on the new leg
        continue;
      }
      this.list.splice(n, 1);
      s.flight = (s.k0 - s.kStart) * DT + tHit;
      room.explode(s, hit);
    }
  }
}

// Shortest distance from a point to a tank's hull box (0 when inside either
// box).
export function distToTank(t, x, y, z) {
  if (insideTank(t, x, y, z)) return 0;
  const dx = x - t.x, dz = z - t.z;
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  const lx = dx * c - dz * s, lz = dx * s + dz * c, ly = y - t.y;
  const ox = Math.max(0, Math.abs(lx) - TANK.hullHalf[0]);
  const oz = Math.max(0, Math.abs(lz) - TANK.hullHalf[1]);
  const oy = ly < 0 ? -ly : Math.max(0, ly - TANK.turretTop);
  return Math.hypot(ox, oy, oz);
}

export const splashOf = arc => ARCS[arc] || ARCS.low;
