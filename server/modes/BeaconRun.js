// Beacon Run: two teams. Take the enemy beacon from its pad and bring it to
// your own pad while your own beacon is home. First to 3 captures wins, or
// the most captures when time runs out.
import { MATCH, BEACON, TICK_RATE } from '../../game/shared/constants.js';

export const OTHER = { rust: 'teal', teal: 'rust' };
const r2 = v => Math.round(v * 100) / 100;

export class BeaconRun {
  constructor(room) {
    this.room = room;
    this.id = 'beacon';
    this.teams = true;
    this.time = MATCH.beaconTime;
    this.reset();
  }

  reset() {
    const pads = this.room.map.pads;
    this.score = { rust: 0, teal: 0 };
    // The beacon that belongs to each team, on that team's pad.
    this.beacons = {};
    for (const team of ['rust', 'teal']) {
      this.beacons[team] = { team, state: 'home', x: pads[team][0], z: pads[team][1], carrier: null, dropTick: 0 };
    }
  }

  enemies(a, b) { return a !== b && a.team !== b.team; }

  // Each team spawns on the half of the map nearest its pad.
  spawnsFor(pl) {
    const { spawns, pads } = this.room.map;
    const [px, pz] = pads[pl.team] || pads.rust;
    const [ox, oz] = pads[OTHER[pl.team] || 'teal'];
    const mine = spawns.filter(([x, z]) => (x - px) ** 2 + (z - pz) ** 2 < (x - ox) ** 2 + (z - oz) ** 2);
    return mine.length ? mine : spawns;
  }

  home(b) {
    const [x, z] = this.room.map.pads[b.team];
    if (b.carrier) b.carrier.tank.carrying = false;
    Object.assign(b, { state: 'home', x, z, carrier: null });
  }

  step() {
    const room = this.room, tick = room.tick;
    for (const team of ['rust', 'teal']) {
      const b = this.beacons[team];
      if (b.state === 'carried') {
        const c = b.carrier;
        if (!c || !c.alive || !room.players.has(c.id) || c.gone) { this.drop(b); continue; }
        b.x = c.tank.x; b.z = c.tank.z;
        // A capture: the carrier reaches their own pad while their beacon is home.
        const [hx, hz] = room.map.pads[c.team];
        const own = this.beacons[c.team];
        if (own.state === 'home' && (b.x - hx) ** 2 + (b.z - hz) ** 2 < BEACON.padRadius ** 2) {
          this.score[c.team]++;
          c.stats.caps++;
          c.stats.score++;
          this.home(b);
          room.event({ t: 'cap', o: c.id, team: c.team, score: { ...this.score } });
          room.sendMatch();
        }
        continue;
      }
      if (b.state === 'dropped' && tick - b.dropTick >= BEACON.returnTime * TICK_RATE) {
        this.home(b);
        room.event({ t: 'beacon', team, what: 'returned' });
        continue;
      }
      for (const pl of room.players.values()) {
        if (!pl.alive || pl.tank.y > 3) continue;
        if ((pl.tank.x - b.x) ** 2 + (pl.tank.z - b.z) ** 2 > BEACON.pickup ** 2) continue;
        if (pl.team === team) {
          // A teammate touching their own dropped beacon returns it at once.
          if (b.state === 'dropped') {
            this.home(b);
            room.event({ t: 'beacon', team, what: 'returned', o: pl.id });
            break;
          }
        } else if (!pl.tank.carrying) {
          b.state = 'carried';
          b.carrier = pl;
          pl.tank.carrying = true;
          room.event({ t: 'beacon', team, what: 'taken', o: pl.id });
          break;
        }
      }
    }
  }

  // The carrier is gone: drop the beacon at the nearest free nav cell.
  drop(b) {
    const room = this.room, c = b.carrier;
    if (c) c.tank.carrying = false;
    const cell = room.nav.nearestFree(b.x, b.z, 40);
    if (cell >= 0) [b.x, b.z] = room.nav.center(cell);
    Object.assign(b, { state: 'dropped', carrier: null, dropTick: room.tick });
    room.event({ t: 'beacon', team: b.team, what: 'dropped', x: r2(b.x), z: r2(b.z) });
  }

  onDeath(victim) {
    for (const b of Object.values(this.beacons)) if (b.carrier === victim) this.drop(b);
  }

  onKill() {} // kills are counted by the room; scrap is Brawl's

  // Beacons for snapshots: [team, state (0 home, 1 carried, 2 dropped), x, z, carrierId].
  status() {
    const S = { home: 0, carried: 1, dropped: 2 };
    return ['rust', 'teal'].map(t => {
      const b = this.beacons[t];
      return [t, S[b.state], r2(b.x), r2(b.z), b.carrier ? b.carrier.id : 0];
    });
  }

  result(timeUp) {
    const { rust, teal } = this.score;
    if (rust >= MATCH.beaconTarget || teal >= MATCH.beaconTarget || timeUp) {
      if (rust === teal) return { winner: null, team: null, text: 'Draw' };
      const team = rust > teal ? 'rust' : 'teal';
      return { winner: null, team, text: `${team === 'rust' ? 'Rust' : 'Teal'} wins` };
    }
    return null;
  }

  ranked() {
    return [...this.room.players.values()].sort((a, b) => b.stats.caps - a.stats.caps || b.stats.kills - a.stats.kills || a.stats.deaths - b.stats.deaths || a.id - b.id);
  }
}
