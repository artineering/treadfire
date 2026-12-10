// Lockstep and prediction parity: the shared physics run on the "client"
// side from the server's `me` record, with the same inputs, reproduces the
// server's tank to 1 mm; and the shared step is deterministic. Over real
// sockets against a manual-clock server, where the queue depth is 0 so
// `ack` equals the last seq sent after every `tick n`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../server.js';
import { IN, TANK, FROZEN, NITRO_MUL } from '../game/shared/constants.js';
import { applyInput, moveTank, newTank, copyTank, ME_FIELDS } from '../game/shared/physics.js';
import { worldFor } from '../game/shared/world.js';
import { navFor } from '../server/Room.js';
import { testPlayer, tickSnaps, testCmd, closeAll, findLane } from './helpers.js';

const TOKENS = { host: 'lock-host', test: 'lock-test' };
let g;
before(async () => { g = await createGame({ port: 0, manualClock: true, testToken: TOKENS.test, hostToken: TOKENS.host, quiet: true, seed: 11 }); });
after(async () => { await g.close(); });

// A scripted input stream: drive, turn, aim about, stop, reverse.
function script(n, { hop = false } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    let b = 0;
    const ph = Math.floor(i / 20) % 6;
    if (ph === 0 || ph === 1 || ph === 3) b |= IN.FWD;
    if (ph === 1) b |= IN.LEFT;
    if (ph === 3) b |= IN.RIGHT;
    if (ph === 4) b |= IN.BACK;
    if (i % 37 === 5) b |= IN.HIGH;
    if (hop && i % 45 === 10) b |= IN.HOP;
    out.push({ b, y: Math.sin(i / 13) * 2.5, d: 20 + (i * 7) % 150 });
  }
  return out;
}

// Send inputs (seq from `seq`), tick them in chunks of 3 like __game.step,
// and return [{ snap, inputs-applied-at-that-tick }].
async function play(c, seq, inputs) {
  const log = [];
  for (let i = 0; i < inputs.length; i += 3) {
    const chunk = inputs.slice(i, i + 3);
    chunk.forEach((inp, j) => c.send({ t: 'in', s: seq + i + j, ...inp }));
    const snaps = await tickSnaps(c, chunk.length);
    assert.equal(snaps.length, chunk.length, 'one snapshot per tick');
    const last = snaps[snaps.length - 1];
    assert.equal(last.me.ack, seq + i + chunk.length - 1, 'ack is the last seq sent');
    snaps.forEach((s, j) => log.push({ snap: s, inp: chunk[j] }));
  }
  return log;
}

const meTank = me => copyTank(newTank(), me);

function assertSame(a, b, what) {
  for (const k of ['x', 'y', 'z', 'rot', 'spd', 'tYaw', 'pitch', 'vy']) {
    assert.ok(Math.abs(a[k] - b[k]) < 1e-3, `${what}: ${k} ${a[k]} vs ${b[k]}`);
  }
  for (const k of ['onGround', 'frozen', 'mod', 'arc', 'carrying']) assert.equal(a[k], b[k], `${what}: ${k}`);
}

// Replay from each snapshot's `me` the next tick's input, and also the whole
// run from the first `me`, and compare with the server.
function checkParity(world, log, label) {
  let whole = meTank(log[0].snap.me);
  for (let i = 1; i < log.length; i++) {
    const { snap, inp } = log[i];
    if (log[i - 1].snap.me.nudge || snap.me.nudge) return; // server-only move
    const one = meTank(log[i - 1].snap.me);
    applyInput(one, inp); moveTank(one, world);
    assertSame(one, snap.me, `${label} tick ${snap.k} (one step)`);
    applyInput(whole, inp); moveTank(whole, world);
    assertSame(whole, snap.me, `${label} tick ${snap.k} (from the start)`);
    whole = meTank(snap.me); // keep the replay aligned to the rounded record
  }
}

test('ack equals the last seq after each tick n, and replaying from me matches the server to 1 mm', async () => {
  const lane = findLane(navFor('dustbowl'), 40, { width: 6 });
  const { c, w } = await testPlayer(g.port, TOKENS, { at: [lane.x, lane.z, lane.yaw] });
  assert.equal(w.map, 'dustbowl');
  assert.equal(w.manual, true);
  const log = await play(c, 1, script(240));
  checkParity(worldFor(w.map), log, 'drive');
  // It really moved and turned.
  const a = log[0].snap.me, b = log[log.length - 1].snap.me;
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 10);
  await closeAll(c);
});

test('parity holds with Hop Jets (air time, landing, cooldown) and Nitro', async () => {
  const lane = findLane(navFor('dustbowl'), 50, { width: 6 });
  const { c, w } = await testPlayer(g.port, TOKENS, { at: [lane.x, lane.z, lane.yaw] });
  await testCmd(c, 'giveMod', 'hop');
  let log = await play(c, 1, script(150, { hop: true }));
  assert.ok(log.some(l => !l.snap.me.onGround), 'it hopped');
  assert.ok(log.some(l => l.snap.me.y > 3), 'hop apex over 3 m');
  checkParity(worldFor(w.map), log, 'hop');
  await testCmd(c, 'spawnAt', lane.x, lane.z, lane.yaw);
  await testCmd(c, 'giveMod', 'nitro');
  log = await play(c, 151, script(90));
  assert.ok(log.some(l => l.snap.me.spd > TANK.speed + 1), 'nitro is faster');
  assert.ok(log.every(l => l.snap.me.spd <= TANK.speed * NITRO_MUL + 1e-9));
  checkParity(worldFor(w.map), log, 'nitro');
  await closeAll(c);
});

test('parity holds driving into props and the boundary (push-out, lost speed)', async () => {
  const nav = navFor('mesas');
  // Start a few meters from a barricade, facing it, and keep driving.
  const { c, w } = await testPlayer(g.port, TOKENS);
  // Load mesas (the room object is exposed by createGame).
  g.room.match.begin(['mesas', 'brawl']);
  assert.equal(g.room.current[0], 'mesas');
  await testCmd(c, 'setPhase', 'playing');
  const world = worldFor('mesas');
  const bar = world.pieces.find(p => p.k === 'box' && Math.abs(Math.min(p.hx, p.hz) - 0.5) < 1e-9 && p.ground);
  const cands = [[8, 0], [-8, 0], [0, 8], [0, -8]].map(([dx, dz]) => [bar.x + dx, bar.z + dz]).filter(([x, z]) => nav.free(nav.cellOf(x, z)));
  const [sx, sz] = cands[0];
  const yaw = Math.atan2(bar.x - sx, bar.z - sz);
  await testCmd(c, 'spawnAt', sx, sz, yaw);
  const inputs = [];
  for (let i = 0; i < 90; i++) inputs.push({ b: IN.FWD | (i > 40 && i < 60 ? IN.LEFT : 0), y: yaw, d: 60 });
  const log = await play(c, 1, inputs);
  assert.ok(log.some(l => l.snap.me.spd < 5 && l.inp.b & IN.FWD && l.snap.k > log[0].snap.k + 25), 'it hit the wall and lost speed');
  checkParity(world, log, 'wall');
  await closeAll(c);
  assert.equal(w.manual, true);
});

test('a countdown-frozen tank aims but does not move, on both sides', async () => {
  const { c, w } = await testPlayer(g.port, TOKENS);
  await testCmd(c, 'setPhase', 'countdown');
  const log = await play(c, 1, script(30));
  for (const l of log) assert.equal(l.snap.me.frozen, FROZEN.COUNTDOWN);
  const a = log[0].snap.me, b = log[log.length - 1].snap.me;
  assert.deepEqual([a.x, a.z], [b.x, b.z]);
  assert.notEqual(a.tYaw, b.tYaw, 'the turret still slews');
  checkParity(worldFor(w.map), log, 'frozen');
  await closeAll(c);
});

test('the shared step is deterministic: the same inputs give bit-identical tanks', () => {
  const world = worldFor('rustwater');
  const lane = findLane(navFor('rustwater'), 30);
  const run = () => {
    const t = newTank(lane.x, lane.z, lane.yaw);
    t.mod = 'hop'; t.modT = 20;
    for (const inp of script(600, { hop: true })) { applyInput(t, inp); moveTank(t, world); }
    return ME_FIELDS.map(k => t[k]);
  };
  assert.deepEqual(run(), run());
});
