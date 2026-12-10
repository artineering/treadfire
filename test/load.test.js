// Load: a full room (one human watching, 11 bots, so 12 tanks and 15 Hz
// snapshots) for 30 s of play on each map, shells flying. The tick p99 stays
// under 8 ms, and the bytes each client gets stay under budget. The design
// estimates about 800 bytes a snapshot with 12 tanks; the budget here is that
// plus 50%, and 20 KB/s per client all told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MATCH, TICK_RATE } from '../game/shared/constants.js';
import { makeRoom, addHuman, startRound, recordEvents } from './helpers.js';

const TICKS = 30 * TICK_RATE;

// One deterministic run (seeded room, bots and all). Returns the time of
// every tick and what the watching client was sent.
function run(map, mode) {
  const room = makeRoom({ seed: 5, bots: true });
  room.settings.target = MATCH.maxTanks;
  const h = addHuman(room, 'Watcher');
  startRound(room, map, mode);
  assert.equal(room.players.size, MATCH.maxTanks);
  const evs = recordEvents(room);
  const times = [];
  let shots = 0, snaps = 0, snapBytes = 0, bytes = 0, maxSnap = 0, last = '';
  for (let k = 0; k < TICKS; k++) {
    const t0 = performance.now();
    room.step();
    times.push(performance.now() - t0);
    for (const s of h.fws.out) {
      bytes += s.length;
      if (s.startsWith('{"t":"snap"')) { snaps++; snapBytes += s.length; maxSnap = Math.max(maxSnap, s.length); last = s; }
    }
    h.fws.out.length = 0;
    for (const e of evs.splice(0)) if (e.t === 'shot') shots++;
  }
  return { times, shots, snaps, snapBytes, bytes, maxSnap, last, stats: room.stats() };
}

// Slow ticks: the same simulation three times, each tick's time the fastest
// of the three, so another process taking the CPU (the test runner runs
// files in parallel) doesn't count; a tick that is slow because of its work
// is slow every time.

for (const [map, mode] of [['dustbowl', 'brawl'], ['mesas', 'beacon'], ['rustwater', 'brawl']]) {
  test(`load: 12 tanks on ${map} (${mode}) for 30 s: snapshots at 15 Hz and within budget`, () => {
    const r = run(map, mode);
    const info = `${r.shots} shots, ${(r.snapBytes / r.snaps).toFixed(0)} B a snapshot (max ${r.maxSnap}), ${(r.bytes / 30).toFixed(0)} B/s`;
    assert.ok(r.shots > 30, `busy enough: ${info}`);
    assert.ok(Math.abs(r.snaps - TICKS / 2) <= 1, `snapshots at 15 Hz with over 8 tanks (${r.snaps})`);
    assert.ok(r.snapBytes / r.snaps <= 1200, info);
    assert.ok(r.maxSnap < 4096, info);
    assert.ok(r.bytes / 30 <= 20000, info);
  });

  test(`load: 12 tanks on ${map} (${mode}): tick p99 under 8 ms`, () => {
    const runs = [run(map, mode), run(map, mode), run(map, mode)];
    assert.equal(runs[1].last, runs[0].last, 'the runs are the same simulation');
    assert.equal(runs[2].last, runs[0].last);
    const best = runs[0].times.map((t, i) => Math.min(t, runs[1].times[i], runs[2].times[i]));
    const slow = best.map((t, i) => [t, i]).sort((a, b) => b[0] - a[0]);
    const p99 = slow[Math.floor(best.length * 0.01)][0];
    assert.ok(p99 < 8, `p99 ${p99.toFixed(2)} ms; slowest ticks ${slow.slice(0, 5).map(([t, i]) => `${i + 1}: ${t.toFixed(1)} ms`).join(', ')}`);
  });
}
