// Salvage crates on fixed pads: drive over one to take its mod. A crate
// respawns 20 s after pickup.
import { CRATE_RADIUS, CRATE_RESPAWN, MOD_TIME, BULWARK_HP, REPAIR_HP, TANK, TICK_RATE } from '../game/shared/constants.js';

export class Pickups {
  constructor(room, map) {
    this.room = room;
    this.crates = map.crates.map(c => ({ x: c.x, z: c.z, mod: c.mod, readyAt: 0 }));
  }

  reset() { for (const c of this.crates) c.readyAt = 0; }

  // Bitmask of crates that are up (crate i is bit i).
  mask(tick) {
    let m = 0;
    this.crates.forEach((c, i) => { if (tick >= c.readyAt) m |= 1 << i; });
    return m;
  }

  step() {
    const room = this.room, tick = room.tick;
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (tick < c.readyAt) continue;
      for (const pl of room.players.values()) {
        if (!pl.alive) continue;
        const t = pl.tank;
        if (t.y > 3 || (t.x - c.x) ** 2 + (t.z - c.z) ** 2 > CRATE_RADIUS ** 2) continue;
        // A full-health tank leaves a Repair Kit for someone who needs it.
        if (c.mod === 'repair' && t.hp >= TANK.maxHp) continue;
        give(t, c.mod);
        c.readyAt = tick + CRATE_RESPAWN * TICK_RATE;
        room.event({ t: 'pick', i, o: pl.id, mod: c.mod });
        break;
      }
    }
  }
}

// Apply a mod to a tank. Repair is instant and doesn't replace the mod.
export function give(t, mod) {
  if (mod === 'repair') { t.hp = Math.min(TANK.maxHp, t.hp + REPAIR_HP); return; }
  t.mod = mod;
  t.modT = MOD_TIME;
  t.shield = mod === 'bulwark' ? BULWARK_HP : 0; // (a carrier's Nitro is ignored by speedMul)
}
