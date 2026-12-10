// Bot soak, per map: 8 bots and one idle human for 3 simulated minutes in a
// directly driven room. Nothing throws, every tank stays finite and inside
// the map, kills happen, no bot that wants to move is stuck for more than
// 6 s, no bot shells cover within 10 m of itself, at most 2 bots (1 in the
// human's first 60 s) target the human, and on Beacon maps a beacon is
// picked up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TICK_RATE } from '../game/shared/constants.js';
import { outOfBounds } from '../game/shared/collision.js';
import { PHASE } from '../server/Match.js';
import { makeRoom, addHuman, startRound, recordEvents } from './helpers.js';

const TICKS = 3 * 60 * TICK_RATE;
const FIELDS = ['x', 'y', 'z', 'rot', 'spd', 'tYaw', 'pitch', 'vy', 'hp', 'reload'];

// One soak run per map; the result is shared by the two tests below.
const runs = new Map();
function soak(map, mode) {
  const key = `${map}:${mode}`;
  if (!runs.has(key)) runs.set(key, runSoak(map, mode));
  return runs.get(key);
}

function runSoak(map, mode) {
  {
    const room = makeRoom({ seed: 21, bots: true });
    room.settings.target = 9;
    const human = addHuman(room, 'Idle');
    startRound(room, map, mode);
    const bots = [...room.players.values()].filter(p => p.bot);
    // A team mode fills both sides evenly, so it has 9 bots with one human.
    assert.equal(bots.length, mode === 'beacon' ? 9 : 8);
    const evs = recordEvents(room);
    const anchor = new Map(), launches = new Map();
    let worstStuck = 0, maxOnHuman = 0, booms = 0;
    const cover = [];
    for (let k = 0; k < TICKS; k++) {
      room.step();
      if (room.match.phase !== PHASE.PLAYING) break; // somebody won early
      let onHuman = 0;
      for (const pl of room.players.values()) {
        const t = pl.tank;
        for (const f of FIELDS) assert.ok(Number.isFinite(t[f]), `${pl.name} ${f} = ${t[f]} at tick ${room.tick}`);
        if (!pl.alive) continue;
        assert.ok(!outOfBounds(room.world.bounds, t.x, t.z, -0.5), `${pl.name} out of bounds at ${t.x},${t.z}`);
        if (!pl.bot) continue;
        if (pl.bot.target === human) onHuman++;
        const a = anchor.get(pl);
        if (!a || pl.spawnId !== a.spawn || !pl.bot.path.length || Math.hypot(t.x - a.x, t.z - a.z) >= 1) {
          anchor.set(pl, { tick: room.tick, x: t.x, z: t.z, spawn: pl.spawnId });
        } else worstStuck = Math.max(worstStuck, room.tick - a.tick);
      }
      const cap = room.tick - human.joinedTick < 60 * TICK_RATE ? 1 : 2;
      assert.ok(onHuman <= cap, `${onHuman} bots on the human at tick ${room.tick}`);
      maxOnHuman = Math.max(maxOnHuman, onHuman);
      // Shells into cover close by.
      for (const e of evs.splice(0)) {
        if (e.t === 'shot') launches.set(e.id, e.p);
        if (e.t === 'boom' && e.kind === 'prop') {
          const p0 = launches.get(e.id), owner = room.players.get(e.o);
          if (p0 && owner && owner.bot && Math.hypot(e.p[0] - p0[0], e.p[2] - p0[2]) < 10) cover.push(`shell ${e.id} at tick ${room.tick}`);
        }
        if (e.t === 'boom') booms++;
        if (e.t === 'kill') room.soakKills = (room.soakKills || 0) + 1;
        if (e.t === 'beacon' && e.what === 'taken') room.soakTaken = (room.soakTaken || 0) + 1;
      }
      human.fws.out.length = 0;
    }
    return { kills: room.soakKills || 0, taken: room.soakTaken || 0, worstStuck, maxOnHuman, cover, booms };
  }
}

for (const [map, mode] of [['dustbowl', 'brawl'], ['mesas', 'beacon'], ['rustwater', 'beacon'], ['rustwater', 'brawl']]) {
  test(`soak: ${map} ${mode}, 8 bots and a human for 3 minutes: no errors, in bounds, kills, nobody stuck, focus cap`, () => {
    const r = soak(map, mode);
    assert.ok(r.kills >= 5, `${r.kills} kills`);
    assert.ok(r.worstStuck <= 6 * TICK_RATE, `a bot made no progress for ${(r.worstStuck / TICK_RATE).toFixed(1)} s`);
    if (mode === 'beacon') assert.ok(r.taken > 0, 'a beacon was picked up');
  });

  test(`soak: ${map} ${mode}: no bot shells cover within 10 m of itself`, () => {
    const r = soak(map, mode);
    assert.deepEqual(r.cover, [], `${r.cover.length} of ${r.booms} bot shells burst on cover within 10 m`);
  });
}
