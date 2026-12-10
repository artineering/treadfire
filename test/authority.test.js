// Server authority over real sockets: forged state in inputs is ignored, the
// tank can't beat its top speed or turret slew, fire is gated by the reload
// (refused shots get `rej`), malformed inputs change nothing, and a wrecked
// tank can't drive or shoot.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../server.js';
import { IN, TANK, DT, SHELL, FROZEN } from '../game/shared/constants.js';
import { navFor } from '../server/Room.js';
import { testPlayer, tickSnaps, testCmd, closeAll, findLane } from './helpers.js';

const TOKENS = { host: 'auth-host', test: 'auth-test' };
let g;
before(async () => { g = await createGame({ port: 0, manualClock: true, testToken: TOKENS.test, hostToken: TOKENS.host, quiet: true, seed: 5 }); });
after(async () => { await g.close(); });

async function lanePlayer(len = 80) {
  const lane = findLane(navFor('dustbowl'), len, { width: 4 });
  const p = await testPlayer(g.port, TOKENS, { at: [lane.x, lane.z, lane.yaw] });
  return { ...p, lane };
}

// n ticks of the same input, sent 3 at a time like the lockstep client (a
// bigger burst would trip the queue's too-deep rule).
async function send(c, seq, n, inp) {
  let out = [];
  for (let i = 0; i < n; i += 3) {
    const k = Math.min(3, n - i);
    for (let j = 0; j < k; j++) c.send({ t: 'in', s: seq + i + j, ...inp });
    out = out.concat(await tickSnaps(c, k));
  }
  return out;
}

test('forged position, speed and hp fields in inputs are ignored', async () => {
  const { c, lane } = await lanePlayer();
  const snaps = await send(c, 1, 30, { b: IN.FWD, y: lane.yaw, d: 60, x: 999, z: -999, spd: 500, hp: 1e6, reload: -5, mod: 'nitro' });
  const me = snaps[snaps.length - 1].me;
  const moved = Math.hypot(me.x - lane.x, me.z - lane.z);
  assert.ok(moved > 3 && moved <= TANK.speed * 30 * DT + 1e-9, `moved ${moved}`);
  assert.ok(Math.abs(me.x) < 200 && Math.abs(me.z) < 200);
  assert.equal(me.hp, TANK.maxHp);
  assert.equal(me.mod, null);
  // The server's own record of the tank agrees with what it sent.
  const pl = g.room.players.get(me.id);
  assert.equal(pl.tank.x, me.x);
  assert.equal(pl.tank.z, me.z);
  await closeAll(c);
});

test('no tick moves the tank faster than its top speed, forward or back', async () => {
  const { c, lane } = await lanePlayer();
  let snaps = await send(c, 1, 60, { b: IN.FWD, y: lane.yaw, d: 60 });
  snaps = snaps.concat(await send(c, 61, 60, { b: IN.BACK | IN.LEFT, y: lane.yaw, d: 60 }));
  let top = 0;
  for (let i = 1; i < snaps.length; i++) {
    const a = snaps[i - 1].me, b = snaps[i].me;
    const step = Math.hypot(b.x - a.x, b.z - a.z);
    assert.ok(step <= TANK.speed * DT + 1e-9, `tick ${b.k}: ${step} m`);
    assert.ok(b.spd <= TANK.speed + 1e-9 && b.spd >= -TANK.reverse - 1e-9);
    assert.ok(Math.abs(b.rot - a.rot) <= TANK.turn * DT + 1e-9 || Math.abs(Math.abs(b.rot - a.rot) - 2 * Math.PI) < 0.1);
    top = Math.max(top, b.spd);
  }
  assert.ok(top > TANK.speed - 0.01, 'reached top speed');
  await closeAll(c);
});

test('the turret slews at most 150°/s however far the aim jumps', async () => {
  const { c, lane } = await lanePlayer();
  const snaps = await send(c, 1, 20, { b: 0, y: lane.yaw + 3, d: 60 });
  for (let i = 1; i < snaps.length; i++) {
    let dy = Math.abs(snaps[i].me.tYaw - snaps[i - 1].me.tYaw);
    if (dy > Math.PI) dy = 2 * Math.PI - dy;
    assert.ok(dy <= TANK.turretSlew * DT + 1e-9, `slewed ${dy}`);
  }
  await closeAll(c);
});

test('holding fire fires only at the reload; refused predicted shots get rej', async () => {
  const { c, lane } = await lanePlayer();
  // 2 s of fire, each input claiming a predicted shot (f: 1).
  const snaps = await send(c, 1, 60, { b: IN.FIRE, f: 1, y: lane.yaw, d: 80 });
  const myId = snaps[0].me.id;
  const shotTicks = [], rej = [];
  for (const s of snaps) {
    for (const e of s.ev) if (e.t === 'shot' && e.o === myId) shotTicks.push(s.k);
    for (const e of s.pe) if (e.t === 'rej') rej.push(e.cs);
  }
  assert.equal(shotTicks.length, 3, `shots at ${shotTicks}`);
  for (let i = 1; i < shotTicks.length; i++) assert.ok(shotTicks[i] - shotTicks[i - 1] >= Math.round(SHELL.reload / DT), 'reload respected');
  assert.equal(rej.length, 60 - 3, 'every other claimed shot is refused');
  assert.equal(new Set(rej).size, rej.length);
  await closeAll(c);
});

test('malformed inputs are dropped: they neither move the tank nor advance the queue', async () => {
  const { c, lane } = await lanePlayer();
  const bad = [
    { t: 'in', s: 1, b: 999, y: 0, d: 60 },          // bits out of range
    { t: 'in', s: 1, b: IN.FWD, y: null, d: 60 },    // NaN aim (JSON null)
    { t: 'in', s: 1, b: IN.FWD, y: 0, d: -5 },       // negative distance
    { t: 'in', s: -3, b: IN.FWD, y: 0, d: 60 },      // negative seq
    { t: 'in', s: 1.5, b: IN.FWD, y: 0, d: 60 },     // fractional seq
    { t: 'in', s: 1, b: IN.FWD, y: 1e9, d: 60 },     // absurd yaw
    { t: 'in', s: 1, b: '1', y: 0, d: 60 },          // wrong type
    { t: 'in', s: 1, b: IN.FWD, y: 0, d: 60, f: 2 }, // bad fire flag
  ];
  for (const m of bad) c.send(m);
  const snaps = await tickSnaps(c, 10);
  const me = snaps[snaps.length - 1].me;
  assert.equal(me.ack, -2, 'no input was accepted (expected is still unset)');
  assert.deepEqual([me.x, me.z], [lane.x, lane.z]);
  assert.equal(me.spd, 0);
  await closeAll(c);
});

test('a wrecked tank can\'t drive, and its shots are refused', async () => {
  const { c, lane } = await lanePlayer();
  c.send({ t: 'selfDestruct' });
  const snaps = await send(c, 1, 20, { b: IN.FWD | IN.FIRE, f: 1, y: lane.yaw, d: 60 });
  const me = snaps[snaps.length - 1].me;
  assert.equal(me.alive, 0);
  assert.equal(me.frozen, FROZEN.DEAD);
  assert.deepEqual([me.x, me.z], [lane.x, lane.z]);
  assert.ok(!snaps.some(s => s.ev.some(e => e.t === 'shot')));
  assert.equal(snaps.reduce((n, s) => n + s.pe.filter(e => e.t === 'rej').length, 0), 20);
  await closeAll(c);
});
