// Ballistics, pure shared code: the solver hits the aimed distance on both
// arcs, an analytic shell swept tick by tick lands where the solver says, and
// the aim distance is clamped to the arc's range.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve, rangeOf, clampDist, muzzle, shellAt, shellVel } from '../game/shared/ballistics.js';
import { makeWorld } from '../game/shared/collision.js';
import { fly } from './helpers.js';
import { newTank } from '../game/shared/physics.js';
import { ARCS, SHELL } from '../game/shared/constants.js';

const empty = makeWorld({ bounds: { kind: 'circle', r: 2000 }, cliffHeight: 10 }, []);

const LOW_D = [18, 25, 40, 60, 90, 120, 150, 187];
const HIGH_D = [12, 20, 35, 50, 70, 85, 100];

test('the solver hits the aimed distance on the Low arc', () => {
  for (const d of LOW_D) {
    const s = solve('low', d);
    assert.equal(s.speed, SHELL.charge);
    assert.ok(s.pitch >= ARCS.low.minPitch && s.pitch <= ARCS.low.maxPitch, `pitch in range at ${d}`);
    assert.ok(Math.abs(rangeOf(s.pitch, s.speed) - d) < 0.01, `range at ${d}: ${rangeOf(s.pitch, s.speed)}`);
  }
});

test('the solver hits the aimed distance on the High arc', () => {
  for (const d of HIGH_D) {
    const s = solve('high', d);
    assert.equal(s.pitch, ARCS.high.pitch);
    assert.ok(s.speed >= ARCS.high.minSpeed && s.speed <= ARCS.high.maxSpeed, `speed in range at ${d}`);
    assert.ok(Math.abs(rangeOf(s.pitch, s.speed) - d) < 0.01, `range at ${d}: ${rangeOf(s.pitch, s.speed)}`);
  }
});

test('the aim distance is clamped to each arc\'s range', () => {
  assert.equal(clampDist('low', 5), ARCS.low.minD);
  assert.equal(clampDist('low', 500), ARCS.low.maxD);
  assert.equal(clampDist('high', 1), ARCS.high.minD);
  assert.equal(clampDist('high', 400), ARCS.high.maxD);
  assert.equal(clampDist('low', NaN), ARCS.low.minD);
  assert.equal(clampDist('high', Infinity), ARCS.high.minD);
  assert.equal(clampDist('low', 77), 77);
});

test('a swept shell lands where the solver aimed, both arcs, any heading', () => {
  const yaws = [0, 1.1, -2.3, Math.PI];
  for (const [arc, ds] of [['low', LOW_D], ['high', HIGH_D]]) {
    for (const d of ds) {
      for (const yaw of yaws) {
        const t = newTank(13, -7, yaw);
        const s = solve(arc, d);
        t.pitch = s.pitch;
        t.tYaw = yaw;
        const { p, v } = muzzle(t, s.speed);
        const hit = fly(empty, p, v);
        assert.ok(hit, `${arc} ${d}: no landing`);
        assert.equal(hit.kind, 'ground', `${arc} ${d}: hit ${hit.kind}`);
        const dist = Math.hypot(hit.p[0] - t.x, hit.p[2] - t.z);
        assert.ok(Math.abs(dist - d) < 0.05, `${arc} ${d} yaw ${yaw}: landed at ${dist.toFixed(3)}`);
        // And along the turret's heading.
        const along = (hit.p[0] - t.x) * Math.sin(yaw) + (hit.p[2] - t.z) * Math.cos(yaw);
        assert.ok(Math.abs(along - dist) < 0.05, `${arc} ${d}: off the heading`);
      }
    }
  }
});

test('the High arc flies longer than the Low arc to the same spot (lob)', () => {
  for (const d of [20, 50, 90]) {
    const tl = newTank(), th = newTank();
    const sl = solve('low', d), sh = solve('high', d);
    tl.pitch = sl.pitch; th.pitch = sh.pitch;
    const a = fly(empty, ...Object.values(muzzle(tl, sl.speed)));
    const b = fly(empty, ...Object.values(muzzle(th, sh.speed)));
    assert.ok(b.time > a.time, `${d}: high ${b.time} vs low ${a.time}`);
  }
  // A long High-arc shot is a lob by time (over 2 s).
  const t = newTank(), s = solve('high', 90);
  t.pitch = s.pitch;
  assert.ok(fly(empty, ...Object.values(muzzle(t, s.speed))).time > 2);
});

test('shellAt and shellVel are consistent (velocity is the derivative)', () => {
  const p = [1, 2, 3], v = [10, 20, -5], h = 1e-4;
  for (const t of [0, 0.5, 1.7]) {
    const a = shellAt(p, v, t - h), b = shellAt(p, v, t + h), vel = shellVel(v, t);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs((b[i] - a[i]) / (2 * h) - vel[i]) < 1e-6);
  }
});

test('Twin Barrel muzzles sit 1.2 m apart, square to the turret', () => {
  const t = newTank(0, 0, 0.7);
  t.tYaw = 0.7;
  const a = muzzle(t, 72, -SHELL.twinGap / 2).p, b = muzzle(t, 72, SHELL.twinGap / 2).p;
  assert.ok(Math.abs(Math.hypot(a[0] - b[0], a[2] - b[2]) - 1.2) < 1e-9);
  const fwd = [Math.sin(0.7), Math.cos(0.7)];
  assert.ok(Math.abs((a[0] - b[0]) * fwd[0] + (a[2] - b[2]) * fwd[1]) < 1e-9);
});
