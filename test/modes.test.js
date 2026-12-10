// The two modes in a directly driven room. Scrap Brawl: +1 a kill, −1 a
// self-kill, self-destruct costs nothing, first to 15, and the time-up
// ranking (scrap, then fewest deaths, then a draw). Beacon Run: pick up
// within 3 m, the carrier's 0.85 speed and no Nitro, drop on death to a free
// nav cell, return after 20 s or at a teammate's touch, a capture only while
// your own beacon is home, first to 3, and no team damage. Plus respawn and
// round flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IN, TANK, MATCH, BEACON, TICK_RATE, CARRY_MUL, ARCS, ROTATION, FROZEN } from '../game/shared/constants.js';
import { PHASE } from '../server/Match.js';
import { give } from '../server/Pickups.js';
import { makeRoom, addHuman, startRound, place, recordEvents, drive, ticks, findLane } from './helpers.js';

// ---- Scrap Brawl ------------------------------------------------------------

function brawl(n = 2) {
  const room = makeRoom();
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(addHuman(room, `P${i}`));
  startRound(room, 'dustbowl', 'brawl');
  const lane = findLane(room.nav, 40, { width: 6 });
  ps.forEach((p, i) => place(room, p, lane.x + i * 8, lane.z, 0));
  return { room, ps, lane };
}

// A shell burst right on a tank, owned by `owner` (kills a 1 hp tank).
function burstOn(room, owner, victim, id = 1) {
  const p = [victim.tank.x, 0, victim.tank.z];
  room.explode({ id, owner, arc: 'low', launch: p, flight: 0.5 }, { kind: 'ground', p, n: [0, 1, 0] });
}

test('Brawl: +1 scrap for a kill, −1 for killing yourself with your own shell', () => {
  const { room, ps: [a, b], lane } = brawl();
  b.tank.hp = 1;
  burstOn(room, a, b);
  assert.equal(b.alive, false);
  assert.deepEqual([a.stats.score, a.stats.kills, b.stats.deaths], [1, 1, 1]);
  place(room, a, lane.x, lane.z);
  a.tank.hp = 1;
  burstOn(room, a, a, 2);
  assert.equal(a.alive, false);
  assert.deepEqual([a.stats.score, a.stats.kills, a.stats.deaths], [0, 1, 1]);
});

test('Brawl: self-destruct wrecks you and respawns you after 3 s, at no cost in scrap', () => {
  const { room, ps: [a] } = brawl();
  a.stats.score = 4;
  const evs = recordEvents(room);
  room.onMessage(a, { t: 'selfDestruct' });
  assert.equal(a.alive, false);
  assert.equal(a.stats.score, 4);
  assert.equal(a.stats.deaths, 1);
  const kill = evs.find(e => e.t === 'kill');
  assert.deepEqual([kill.v, kill.k, kill.how], [a.id, a.id, 'selfDestruct']);
  ticks(room, MATCH.respawn * TICK_RATE - 1);
  assert.equal(a.alive, false, 'not before 3 s');
  ticks(room, 2);
  assert.equal(a.alive, true, 'respawned after 3 s');
  assert.ok(a.spawnShield > 0, 'with the spawn shield');
});

test('Brawl: the first to 15 scrap wins the round at once', () => {
  const { room, ps: [a, b], lane } = brawl();
  for (let i = 0; i < MATCH.brawlTarget; i++) {
    place(room, b, lane.x + 8, lane.z);
    b.tank.hp = 1;
    burstOn(room, a, b, 10 + i);
    if (i < MATCH.brawlTarget - 1) { room.step(); assert.equal(room.match.phase, PHASE.PLAYING); }
  }
  room.step();
  assert.equal(room.match.phase, PHASE.ROUND_END);
  assert.equal(room.match.result.winner, a);
  assert.ok(room.match.awards.some(w => w.id === 'scrap' && w.who === a.id));
});

for (const [name, stats, want] of [
  ['the most scrap wins', [[5, 3], [6, 9], [2, 0]], 1],
  ['a scrap tie goes to the fewest deaths', [[6, 2], [6, 1], [1, 0]], 1],
  ['a tie on scrap and deaths is a draw', [[6, 2], [6, 2], [1, 0]], null],
]) {
  test(`Brawl at the time limit: ${name}`, () => {
    const { room, ps } = brawl(3);
    stats.forEach(([score, deaths], i) => Object.assign(ps[i].stats, { score, deaths }));
    room.match.endsAt = room.tick + 2;
    room.step();
    assert.equal(room.match.phase, PHASE.PLAYING);
    ticks(room, 2);
    assert.equal(room.match.phase, PHASE.ROUND_END);
    const r = room.match.result;
    if (want === null) { assert.equal(r.winner, null); assert.equal(r.text, 'Draw'); } else assert.equal(r.winner, ps[want]);
  });
}

test('round flow: countdown 5 s (frozen), play, round end 12 s, then the next map in the rotation', () => {
  const room = makeRoom();
  const a = addHuman(room, 'A');
  assert.deepEqual(room.current, ROTATION[0], 'the first join starts the rotation');
  assert.equal(room.match.phase, PHASE.COUNTDOWN);
  assert.equal(a.tank.frozen, FROZEN.COUNTDOWN);
  ticks(room, MATCH.countdown * TICK_RATE);
  assert.equal(room.match.phase, PHASE.PLAYING);
  assert.equal(a.tank.frozen, FROZEN.NONE);
  const b = addHuman(room, 'B');
  assert.equal(b.alive, true, 'joining mid-round spawns at once');
  room.match.endsAt = room.tick + 1;
  ticks(room, 2);
  assert.equal(room.match.phase, PHASE.ROUND_END);
  ticks(room, MATCH.roundEnd * TICK_RATE);
  assert.equal(room.match.phase, PHASE.COUNTDOWN);
  assert.deepEqual(room.current, ROTATION[1]);
  assert.equal(a.stats.score, 0, 'stats reset for the new round');
});

// ---- Beacon Run -------------------------------------------------------------

function beacon(teams = ['rust', 'teal']) {
  const room = makeRoom();
  const ps = teams.map((team, i) => addHuman(room, `${team}${i}`, { team }));
  startRound(room, 'mesas', 'beacon');
  assert.deepEqual(ps.map(p => p.team), teams);
  const { pads } = room.map;
  // Everyone well away from the pads to start with.
  const lane = findLane(room.nav, 30, { width: 6 });
  ps.forEach((p, i) => place(room, p, lane.x + i * 7, lane.z));
  return { room, ps, pads, mode: room.mode, lane };
}

// Move a live tank (keeping its state, unlike place()).
const moveTo = (pl, x, z) => { pl.tank.x = x; pl.tank.z = z; };

test('Beacon: an enemy picks the beacon up within 3 m, not from 3.1 m; you can\'t take your own', () => {
  const { room, ps: [rust, teal], pads, mode } = beacon();
  const [px, pz] = pads.rust;
  moveTo(rust, px + 1, pz);
  room.step();
  assert.equal(mode.beacons.rust.state, 'home', 'your own home beacon stays');
  moveTo(rust, px, pz + 30); // out of the way (tanks push each other apart)
  moveTo(teal, px + BEACON.pickup + 0.1, pz);
  room.step();
  assert.equal(mode.beacons.rust.state, 'home');
  moveTo(teal, px + BEACON.pickup - 0.1, pz);
  const evs = recordEvents(room);
  room.step();
  assert.equal(mode.beacons.rust.state, 'carried');
  assert.equal(mode.beacons.rust.carrier, teal);
  assert.equal(teal.tank.carrying, true);
  assert.ok(evs.some(e => e.t === 'beacon' && e.what === 'taken' && e.o === teal.id));
  // The snapshot status and `me` carry it.
  const snap = teal.fws.lastSnap();
  assert.equal(snap.me.carrying, true);
  assert.equal(snap.me.sm, CARRY_MUL);
});

// Drive a tank flat out from a standstill for n ticks; return its speeds.
function speeds(room, pl, n, yaw) {
  const out = [];
  let s = 1;
  for (let i = 0; i < n; i++) { s = drive(room, pl, s, 1, IN.FWD | IN.RIGHT, yaw, 60); out.push(pl.tank.spd); }
  return out;
}

test('Beacon: the carrier tops out at 0.85 of full speed', () => {
  const { room, ps: [, teal], mode, lane } = beacon();
  mode.beacons.rust.state = 'carried';
  mode.beacons.rust.carrier = teal;
  teal.tank.carrying = true;
  place(room, teal, lane.x, lane.z, lane.yaw); // place() resets the tank
  teal.tank.carrying = true;
  const v = speeds(room, teal, 90, lane.yaw);
  const top = Math.max(...v);
  assert.ok(Math.abs(top - TANK.speed * CARRY_MUL) < 1e-6, `top ${top}`);
});

test('Beacon: a carrier gets no Nitro (top speed, turn rate and acceleration as without it)', () => {
  const run = nitro => {
    const { room, ps: [, teal], mode, lane } = beacon();
    place(room, teal, lane.x, lane.z, lane.yaw);
    if (nitro) give(teal.tank, 'nitro');
    mode.beacons.rust.state = 'carried';
    mode.beacons.rust.carrier = teal;
    teal.tank.carrying = true;
    const v = speeds(room, teal, 40, lane.yaw);
    return { v, rot: teal.tank.rot };
  };
  const plain = run(false), nitro = run(true);
  assert.ok(Math.abs(Math.max(...nitro.v) - TANK.speed * CARRY_MUL) < 1e-6, 'top speed');
  assert.ok(Math.abs(nitro.rot - plain.rot) < 1e-9, 'turn rate');
  for (let i = 0; i < plain.v.length; i++) assert.ok(Math.abs(nitro.v[i] - plain.v[i]) < 1e-9, `tick ${i}: ${nitro.v[i]} vs ${plain.v[i]} m/s`);
});

test('Beacon: a killed carrier drops it on the nearest free cell (never on a prop); it returns home after 20 s', () => {
  const { room, ps: [rust, teal], pads, mode } = beacon();
  const [px, pz] = pads.rust;
  moveTo(teal, px, pz);
  room.step();
  assert.equal(mode.beacons.rust.carrier, teal);
  // Carry it onto a barricade's footprint, then die there.
  const bar = room.world.pieces.find(p => p.k === 'box' && p.ground && Math.min(p.hx, p.hz) <= 0.5);
  moveTo(teal, bar.x, bar.z);
  room.step();
  assert.ok(!room.nav.free(room.nav.cellOf(bar.x, bar.z)), 'the carrier was over a blocked cell');
  const evs = recordEvents(room);
  teal.tank.hp = 1;
  burstOn(room, rust, teal);
  const b = mode.beacons.rust;
  assert.equal(b.state, 'dropped');
  assert.equal(teal.tank.carrying, false);
  assert.ok(room.nav.free(room.nav.cellOf(b.x, b.z)), `dropped at ${b.x},${b.z}`);
  assert.ok(Math.hypot(b.x - bar.x, b.z - bar.z) < 4, 'near where the carrier died');
  assert.ok(evs.some(e => e.t === 'beacon' && e.what === 'dropped'));
  // Nobody touches it: back home after 20 s, not before.
  moveTo(rust, pads.teal[0], pads.teal[1] + 20);
  ticks(room, BEACON.returnTime * TICK_RATE - 1);
  assert.equal(b.state, 'dropped');
  ticks(room, 1);
  assert.equal(b.state, 'home');
  assert.deepEqual([b.x, b.z], pads.rust);
});

test('Beacon: a teammate touching their dropped beacon returns it at once', () => {
  const { room, ps: [rust, teal], pads, mode, lane } = beacon();
  moveTo(teal, ...pads.rust);
  room.step();
  moveTo(teal, lane.x, lane.z + 10);
  room.step();
  room.kill(teal, rust);
  const b = mode.beacons.rust;
  assert.equal(b.state, 'dropped');
  moveTo(rust, b.x + 2, b.z);
  room.step();
  assert.equal(b.state, 'home');
});

test('Beacon: a capture counts only while your own beacon is home; first to 3 wins', () => {
  const { room, ps: [rust, teal], pads, mode } = beacon();
  const evs = recordEvents(room);
  // Each side takes the other's beacon.
  moveTo(teal, ...pads.rust);
  moveTo(rust, ...pads.teal);
  room.step();
  assert.equal(mode.beacons.rust.carrier, teal);
  assert.equal(mode.beacons.teal.carrier, rust);
  // Teal reaches its own pad, but its beacon is away: no capture.
  moveTo(rust, pads.teal[0], pads.teal[1] + 40);
  moveTo(teal, ...pads.teal);
  ticks(room, 5);
  assert.equal(mode.score.teal, 0);
  assert.equal(mode.beacons.rust.carrier, teal);
  // Teal's beacon comes home (its carrier dies, a teal tank touches it).
  room.kill(rust, teal);
  const tb = mode.beacons.teal;
  moveTo(teal, tb.x, tb.z);
  room.step();
  assert.equal(tb.state, 'home');
  moveTo(teal, ...pads.teal);
  room.step();
  assert.equal(mode.score.teal, 1);
  assert.equal(teal.stats.caps, 1);
  assert.equal(mode.beacons.rust.state, 'home', 'the captured beacon goes home');
  assert.equal(teal.tank.carrying, false);
  assert.ok(evs.some(e => e.t === 'cap' && e.o === teal.id && e.team === 'teal'));
  // Two more captures win it.
  for (let i = 0; i < 2; i++) {
    moveTo(teal, ...pads.rust);
    room.step();
    moveTo(teal, ...pads.teal);
    room.step();
  }
  assert.equal(mode.score.teal, MATCH.beaconTarget);
  room.step();
  assert.equal(room.match.phase, PHASE.ROUND_END);
  assert.equal(room.match.result.team, 'teal');
});

test('Beacon at the time limit: more captures wins, level is a draw', () => {
  for (const [score, team] of [[{ rust: 2, teal: 1 }, 'rust'], [{ rust: 1, teal: 1 }, null]]) {
    const { room, mode } = beacon();
    mode.score = score;
    room.match.endsAt = room.tick + 1;
    ticks(room, 2);
    assert.equal(room.match.phase, PHASE.ROUND_END);
    assert.equal(room.match.result.team, team);
  }
});

test('Beacon: no team damage, direct or splash; enemies still take it', () => {
  const { room, ps: [r0, r1, t2] } = beacon(['rust', 'rust', 'teal']);
  const off = TANK.hullHalf[1] + 1;
  for (const [pl, id] of [[r1, 1], [t2, 2]]) {
    const p = [pl.tank.x, 0, pl.tank.z + off];
    room.explode({ id, owner: r0, arc: 'low', launch: p }, { kind: 'ground', p, n: [0, 1, 0] });
  }
  room.explode({ id: 3, owner: r0, arc: 'low', launch: [0, 0, 0] }, { kind: 'tank', tank: r1.tank, p: [r1.tank.x, 1, r1.tank.z], n: [0, 1, 0] });
  assert.equal(r1.tank.hp, TANK.maxHp, 'teammate unharmed');
  assert.ok(Math.abs(TANK.maxHp - t2.tank.hp - ARCS.low.splash * (1 - 1 / ARCS.low.radius)) < 1e-6, 'enemy takes splash');
});
