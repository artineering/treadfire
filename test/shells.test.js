// Server shells in a directly driven room: where they land, direct and
// splash damage on both arcs, walls (no tunneling through a 1 m barricade),
// a Ricochet bounce, Twin Barrel, lob kills, cover and self-splash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IN, SHELL, ARCS, TANK } from '../game/shared/constants.js';
import { solve } from '../game/shared/ballistics.js';
import { collidersFor } from '../game/shared/props.js';
import { MAPS } from '../game/shared/maps.js';
import { give } from '../server/Pickups.js';
import { distToTank } from '../server/Shells.js';
import { makeRoom, addHuman, startRound, place, recordEvents, drive, findLane, until, fly } from './helpers.js';

function setup(map = 'dustbowl', mode = 'brawl') {
  const room = makeRoom();
  const me = addHuman(room, 'Shooter');
  startRound(room, map, mode);
  const evs = recordEvents(room);
  return { room, me, evs };
}

function heldBot(room, x, z, rot = 0) {
  const b = room.bots.add(null, 'easy');
  b.pinned = true;
  b.bot.hold = true;
  place(room, b, x, z, rot);
  return b;
}

// Aim for `settle` ticks, then one tick with fire. Returns the next seq.
function aimAndFire(room, pl, seq, { arc = 'low', y, d, settle = 45 }) {
  const hi = arc === 'high' ? IN.HIGH : 0;
  seq = drive(room, pl, seq, settle, hi, y, d);
  return drive(room, pl, seq, 1, hi | IN.FIRE, y, d);
}

const boomOf = (evs, id) => evs.find(e => e.t === 'boom' && e.id === id);
const shots = evs => evs.filter(e => e.t === 'shot');

for (const arc of ['low', 'high']) {
  test(`${arc} arc: the server's shell explodes where the solver and the shared sweep say`, () => {
    const { room, me, evs } = setup();
    const d = arc === 'low' ? 70 : 60;
    const lane = findLane(room.nav, d + 10);
    place(room, me, lane.x, lane.z, lane.yaw);
    aimAndFire(room, me, 1, { arc, y: lane.yaw, d });
    const [shot] = shots(evs);
    assert.ok(shot, 'a shot was fired');
    assert.equal(shot.arc, arc);
    // The barrel had settled on the solved pitch and the solved speed.
    const sol = solve(arc, d);
    assert.ok(Math.abs(me.tank.pitch - sol.pitch) < 1e-9);
    assert.ok(Math.abs(Math.hypot(...shot.v) - sol.speed) < 0.01);
    until(room, () => boomOf(evs, shot.id));
    const boom = boomOf(evs, shot.id);
    assert.equal(boom.kind, 'ground');
    const dist = Math.hypot(boom.p[0] - lane.x, boom.p[2] - lane.z);
    assert.ok(Math.abs(dist - d) < 0.1, `landed ${dist.toFixed(2)} m out, aimed ${d}`);
    // The marker's prediction (shared sweep along the same arc) agrees.
    const pred = fly(room.world, shot.p, shot.v);
    assert.ok(Math.hypot(pred.p[0] - boom.p[0], pred.p[1] - boom.p[1], pred.p[2] - boom.p[2]) < 0.1);
  });

  test(`${arc} arc: a direct hit does ${SHELL.direct} damage`, () => {
    const { room, me, evs } = setup();
    const d = 30;
    const lane = findLane(room.nav, d + 6);
    place(room, me, lane.x, lane.z, lane.yaw);
    const tx = lane.x + Math.sin(lane.yaw) * d, tz = lane.z + Math.cos(lane.yaw) * d;
    const foe = heldBot(room, tx, tz, lane.yaw);
    aimAndFire(room, me, 1, { arc, y: lane.yaw, d });
    const [shot] = shots(evs);
    until(room, () => boomOf(evs, shot.id));
    const boom = boomOf(evs, shot.id);
    assert.equal(boom.kind, 'tank');
    assert.deepEqual(boom.hits, [[foe.id, SHELL.direct]]);
    assert.equal(foe.tank.hp, TANK.maxHp - SHELL.direct);
    assert.equal(me.stats.direct, 1);
  });

  test(`${arc} arc: splash falls off linearly over ${ARCS[arc].radius} m`, () => {
    const { room, me, evs } = setup();
    const d = 30, side = arc === 'low' ? 3.5 : 5;
    const lane = findLane(room.nav, d + 6, { width: side + 3 });
    place(room, me, lane.x, lane.z, lane.yaw);
    const fx = Math.sin(lane.yaw), fz = Math.cos(lane.yaw), sx = Math.cos(lane.yaw), sz = -Math.sin(lane.yaw);
    const foe = heldBot(room, lane.x + fx * d + sx * side, lane.z + fz * d + sz * side, lane.yaw);
    aimAndFire(room, me, 1, { arc, y: lane.yaw, d });
    const [shot] = shots(evs);
    until(room, () => boomOf(evs, shot.id));
    const boom = boomOf(evs, shot.id);
    assert.equal(boom.kind, 'ground');
    const dist = distToTank(foe.tank, ...boom.p);
    assert.ok(dist > 0 && dist < ARCS[arc].radius, `distance ${dist}`);
    const want = ARCS[arc].splash * (1 - dist / ARCS[arc].radius);
    assert.ok(Math.abs(TANK.maxHp - foe.tank.hp - want) < 0.3, `took ${TANK.maxHp - foe.tank.hp}, want ${want}`);
    assert.equal(boom.hits.length, 1);
    assert.equal(boom.hits[0][0], foe.id);
  });
}

test('a kill by a High-arc shell is flagged as a lob; a short Low-arc kill is not', () => {
  for (const [arc, lob] of [['high', true], ['low', false]]) {
    const { room, me, evs } = setup();
    const d = 30;
    const lane = findLane(room.nav, d + 6);
    place(room, me, lane.x, lane.z, lane.yaw);
    const foe = heldBot(room, lane.x + Math.sin(lane.yaw) * d, lane.z + Math.cos(lane.yaw) * d, lane.yaw);
    foe.tank.hp = 1;
    aimAndFire(room, me, 1, { arc, y: lane.yaw, d });
    until(room, () => evs.some(e => e.t === 'kill'));
    const kill = evs.find(e => e.t === 'kill');
    assert.deepEqual([kill.v, kill.k, kill.lob], [foe.id, me.id, lob], arc);
    assert.equal(me.stats.kills, 1);
    assert.equal(foe.alive, false);
    if (lob) assert.ok(me.stats.bestLob > 25);
  }
});

// A mesas barricade (1 m thick) and a firing spot square to its face.
function barricadeRange(room, back = 12) {
  const map = MAPS.mesas;
  for (const pl of map.props) {
    if (pl.type !== 'barricade') continue;
    const [piece] = collidersFor(pl);
    const thinX = piece.hx < piece.hz;
    const c = Math.cos(piece.rot), s = Math.sin(piece.rot);
    // Local axes in world x/z (see props.js W()).
    const n = thinX ? [c, -s] : [s, c];
    const half = thinX ? piece.hx : piece.hz;
    for (const sign of [1, -1]) {
      const x = piece.x + n[0] * sign * back, z = piece.z + n[1] * sign * back;
      const ex = piece.x + n[0] * sign * (half + 2.6), ez = piece.z + n[1] * sign * (half + 2.6);
      if (room.nav.lineFree(x, z, ex, ez)) {
        return { piece, half, x, z, yaw: Math.atan2(-n[0] * sign, -n[1] * sign), n: [n[0] * sign, n[1] * sign] };
      }
    }
  }
  throw new Error('no barricade range');
}

test('a shell hits a 1 m barricade face without tunneling (2.4 m per tick)', () => {
  const { room, me, evs } = setup('mesas', 'brawl');
  const r = barricadeRange(room);
  assert.ok(r.half * 2 <= 1.01, 'barricade is 1 m thick');
  place(room, me, r.x, r.z, r.yaw);
  aimAndFire(room, me, 1, { arc: 'low', y: r.yaw, d: 40 });
  const [shot] = shots(evs);
  until(room, () => boomOf(evs, shot.id));
  const boom = boomOf(evs, shot.id);
  assert.equal(boom.kind, 'prop');
  // On the near face: half a meter out from the center plane, toward us.
  const out = (boom.p[0] - r.piece.x) * r.n[0] + (boom.p[2] - r.piece.z) * r.n[1];
  assert.ok(Math.abs(out - r.half) < 0.06, `hit ${out.toFixed(3)} m from the center plane`);
  assert.ok(Math.abs(boom.n[0] - r.n[0]) < 0.01 && Math.abs(boom.n[2] - r.n[1]) < 0.01, 'normal faces the shooter');
});

test('Ricochet: a shell bounces once off a wall, damped, then explodes', () => {
  const { room, me, evs } = setup('mesas', 'brawl');
  const r = barricadeRange(room, 20);
  place(room, me, r.x, r.z, r.yaw);
  give(me.tank, 'ricochet');
  aimAndFire(room, me, 1, { arc: 'low', y: r.yaw, d: 40 });
  const [shot] = shots(evs);
  assert.equal(shot.mod, 'ricochet');
  until(room, () => boomOf(evs, shot.id), 400);
  const bounces = evs.filter(e => e.t === 'bounce' && e.id === shot.id);
  assert.equal(bounces.length, 1, 'exactly one bounce');
  const [bv] = [bounces[0].v];
  // Reflected: now heading back away from the face, at 0.6 of the speed.
  assert.ok(bv[0] * r.n[0] + bv[2] * r.n[1] > 0, 'heading away from the wall');
  const vIn = Math.hypot(shot.v[0], shot.v[2]);
  assert.ok(Math.abs(Math.hypot(bv[0], bv[2]) - vIn * SHELL.bounceDamping) < 0.5);
  const iB = evs.indexOf(bounces[0]), iX = evs.indexOf(boomOf(evs, shot.id));
  assert.ok(iB < iX, 'the bounce comes before the boom');
});

test('Twin Barrel fires two shells with the same cs and reloads in 0.55 s', () => {
  const { room, me, evs } = setup();
  const lane = findLane(room.nav, 60, { width: 3 });
  place(room, me, lane.x, lane.z, lane.yaw);
  give(me.tank, 'twin');
  aimAndFire(room, me, 1, { y: lane.yaw, d: 50 });
  const s = shots(evs);
  assert.equal(s.length, 2);
  assert.equal(s[0].cs, s[1].cs);
  assert.deepEqual(s.map(x => x.i), [0, 1]);
  assert.ok(Math.abs(me.tank.reload - SHELL.reloadTwin) < 1e-9);
});

test('splash behind a wall is blocked; the same distance in the open is not', () => {
  const { room, me } = setup('mesas', 'brawl');
  const r = barricadeRange(room, 4);
  // A target just behind the barricade (the far side), and a shell bursting
  // on the near side, 1 m off the face.
  const foe = heldBot(room, r.piece.x - r.n[0] * (r.half + 2.4), r.piece.z - r.n[1] * (r.half + 2.4), r.yaw);
  const p = [r.piece.x + r.n[0] * (r.half + 1), 0, r.piece.z + r.n[1] * (r.half + 1)];
  assert.ok(distToTank(foe.tank, ...p) < ARCS.low.radius);
  place(room, me, r.x + r.n[0] * 30, r.z + r.n[1] * 30, r.yaw);
  room.explode({ id: 900, owner: me, arc: 'low', launch: p }, { kind: 'ground', p, n: [0, 1, 0] });
  assert.equal(foe.tank.hp, TANK.maxHp, 'no damage through cover');
  // Control: the same offset from the target, out in the open.
  const rel = [p[0] - foe.tank.x, p[2] - foe.tank.z];
  const lane = findLane(room.nav, 20, { width: 6 });
  place(room, foe, lane.x, lane.z, r.yaw);
  const q = [lane.x + rel[0], 0, lane.z + rel[1]];
  const d = distToTank(foe.tank, ...q);
  assert.ok(Math.abs(d - distToTank({ ...foe.tank, x: r.piece.x - r.n[0] * (r.half + 2.4), z: r.piece.z - r.n[1] * (r.half + 2.4) }, ...p)) < 1e-9);
  room.explode({ id: 901, owner: me, arc: 'low', launch: q }, { kind: 'ground', p: q, n: [0, 1, 0] });
  assert.ok(Math.abs(TANK.maxHp - foe.tank.hp - ARCS.low.splash * (1 - d / ARCS.low.radius)) < 1e-6);
});

test('your own splash hurts you at half damage', () => {
  const { room, me } = setup();
  const lane = findLane(room.nav, 20, { width: 6 });
  place(room, me, lane.x, lane.z, 0);
  const foe = heldBot(room, lane.x + 12, lane.z, 0);
  // Two bursts at the same offset from each tank.
  const off = TANK.hullHalf[1] + 1.5;
  room.explode({ id: 1, owner: me, arc: 'low', launch: [0, 0, 0] }, { kind: 'ground', p: [lane.x, 0, lane.z + off], n: [0, 1, 0] });
  room.explode({ id: 2, owner: me, arc: 'low', launch: [0, 0, 0] }, { kind: 'ground', p: [foe.tank.x, 0, foe.tank.z + off], n: [0, 1, 0] });
  const full = ARCS.low.splash * (1 - 1.5 / ARCS.low.radius);
  assert.ok(Math.abs(TANK.maxHp - foe.tank.hp - full) < 1e-6);
  assert.ok(Math.abs(TANK.maxHp - me.tank.hp - full / 2) < 1e-6);
});

test('the spawn shield blocks damage; firing drops it', () => {
  const { room, me, evs } = setup();
  const lane = findLane(room.nav, 40);
  place(room, me, lane.x, lane.z, lane.yaw);
  const foe = heldBot(room, lane.x + Math.sin(lane.yaw) * 30, lane.z + Math.cos(lane.yaw) * 30, lane.yaw);
  let seq = drive(room, me, 1, 45, 0, lane.yaw, 30);
  foe.spawnShield = 2;
  me.spawnShield = 2;
  drive(room, me, seq, 1, IN.FIRE, lane.yaw, 30);
  assert.equal(me.spawnShield, 0, 'firing drops your own shield');
  const [shot] = shots(evs);
  until(room, () => boomOf(evs, shot.id));
  assert.equal(foe.tank.hp, TANK.maxHp);
});
