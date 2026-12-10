// The input queue (server/InputQueue.js) against the rules in "The input
// queue": start depth, in-order application, late and duplicate inputs (fire
// and hop carried), the dry-queue repeat, the too-deep trim, re-anchoring,
// and resync after a hidden tab, a hitch and a drifting client clock. Then
// over sockets: a flushed 1.5 s burst is applied without a kick.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { InputQueue } from '../server/InputQueue.js';
import { IN } from '../game/shared/constants.js';
import { createGame } from '../server.js';
import { client, welcome, testCmd, tickSnaps, closeAll, sleep } from './helpers.js';

const inp = (s, b = 0) => ({ s, b, y: 0.5, d: 60 });

test('start: the queue begins 2 deep (two neutral ticks), or 0 deep on a manual clock', () => {
  const q = new InputQueue({ depth: 2 });
  assert.deepEqual(q.next().s, -1, 'nothing before the first input');
  q.push(inp(10, IN.FWD));
  assert.equal(q.ack, 7);
  const a = q.next(), b = q.next(), c = q.next();
  assert.deepEqual([a.s, a.b, b.s, b.b, c.s, c.b], [8, 0, 9, 0, 10, IN.FWD]);
  assert.equal(q.ack, 10);
  const m = new InputQueue({ depth: 0 });
  m.push(inp(10, IN.FWD));
  assert.equal(m.next().s, 10);
  assert.equal(m.ack, 10, 'ack equals the last seq sent');
});

test('out-of-order arrivals are applied in seq order', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(1, 1));
  q.push(inp(3, 3));
  q.push(inp(2, 2));
  assert.deepEqual([q.next().b, q.next().b, q.next().b], [1, 2, 3]);
});

test('a late or duplicate input is not re-applied, but its fire and hop carry to the next input', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(1, IN.FWD));
  q.push(inp(2, IN.FWD));
  q.next(); q.next();
  q.push({ ...inp(2, IN.FWD | IN.FIRE | IN.HOP), f: 1 }); // a duplicate of 2, now with fire
  q.push(inp(1, IN.LEFT)); // late
  q.push(inp(3, IN.BACK));
  const o = q.next();
  assert.equal(o.s, 3);
  assert.equal(o.b & IN.LEFT, 0, 'the late steering is dropped');
  assert.equal(o.b & (IN.BACK | IN.FIRE | IN.HOP), IN.BACK | IN.FIRE | IN.HOP);
  assert.equal(o.cs, 2, 'the carried shot keeps its own seq for rej matching');
  assert.equal(o.f, 1);
  assert.equal(q.next().b & IN.FIRE, 0, 'carried once only');
});

test('a duplicate of a queued seq is ignored', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(1, IN.FWD));
  q.push(inp(1, IN.BACK));
  assert.equal(q.size, 1);
  assert.equal(q.next().b, IN.FWD);
});

test('dry queue: the last input (without fire and hop) repeats 3 ticks, then neutral but for the arc; expected still moves', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(1, IN.FWD | IN.LEFT | IN.FIRE | IN.HOP | IN.HIGH));
  q.next();
  const rep = [q.next(), q.next(), q.next()];
  for (const r of rep) assert.equal(r.b, IN.FWD | IN.LEFT | IN.HIGH);
  assert.deepEqual(rep.map(r => r.s), [2, 3, 4]);
  const n = q.next();
  assert.equal(n.b, IN.HIGH, 'stopped, but the arc is held');
  assert.equal(n.y, 0.5, 'aim is held');
  assert.equal(q.ack, 5);
});

test('too deep: over 4 queued drops the oldest down to 2, keeping their fire', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(1));
  q.next();
  q.push({ ...inp(2, IN.FIRE), f: 1 });
  for (let s = 3; s <= 6; s++) q.push(inp(s, IN.FWD));
  assert.equal(q.size, 2);
  const o = q.next();
  assert.equal(o.s, 5);
  assert.ok(o.b & IN.FIRE, 'the dropped fire still fires');
  assert.equal(o.cs, 2);
  assert.equal(q.next().s, 6);
});

test('re-anchor: 8 late arrivals in a row, or one more than 15 behind, jump to the newest', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(100));
  for (let i = 0; i < 20; i++) q.next(); // expected = 120
  for (let s = 110; s < 117; s++) q.push(inp(s, IN.FWD));
  assert.equal(q.ack, 119, '7 late: no re-anchor yet');
  q.push(inp(117, IN.FWD));
  assert.equal(q.ack, 116, 'the 8th late arrival re-anchors; ack moves back');
  assert.equal(q.next().s, 117);
  const r = new InputQueue({ depth: 0 });
  r.push(inp(100));
  for (let i = 0; i < 20; i++) r.next();
  r.push(inp(104, IN.LEFT)); // 16 behind expected (120)
  assert.equal(r.next().b, IN.LEFT);
});

test('far ahead with an empty queue (the client counted through a hitch): jump to it', () => {
  const q = new InputQueue({ depth: 0 });
  q.push(inp(1));
  q.next();
  q.push(inp(40, IN.RIGHT));
  assert.equal(q.next().b, IN.RIGHT);
  assert.equal(q.ack, 40);
});

// A client model: one input per (client) step, its cadence nudged by the
// queue depth like game/js/main.js; `clock` is client steps per server tick.
// Bits toggle at the given client steps and right after every gap; returns
// the worst delay (ticks) from producing a new input to applying it.
function simulate({ ticks, clock = 1, gaps = [], keepCounting = false }) {
  const q = new InputQueue({ depth: 2 });
  let acc = 0, seq = 0, rate = 1, bits = 0, wasGap = false;
  const pending = [], lat = [], depth = []; // depth: queued when the tick runs
  for (let k = 0; k < ticks; k++) {
    const gap = gaps.find(([s, l]) => k >= s && k < s + l);
    if (gap) {
      if (keepCounting) seq++;
      wasGap = true;
    } else {
      acc += clock * rate;
      while (acc >= 1) {
        acc -= 1;
        seq++;
        if (wasGap || seq % 97 === 0) { bits ^= IN.FWD; pending.push({ seq, k, bits }); wasGap = false; }
        q.push({ s: seq, b: bits, y: 0, d: 60 });
      }
    }
    depth.push(q.size);
    const out = q.next();
    for (let i = pending.length - 1; i >= 0; i--) {
      if (out.s >= pending[i].seq && (out.b & IN.FWD) === pending[i].bits) { lat.push(k - pending[i].k); pending.splice(i, 1); }
    }
    rate = q.size > 3 ? 0.97 : q.size < 1 ? 1.03 : 1;
  }
  const tail = depth.slice(-90); // the last 3 s
  return { maxLat: Math.max(...lat), answered: lat.length, unanswered: pending.length, maxDepth: Math.max(...depth), tailMin: Math.min(...tail), tailMax: Math.max(...tail) };
}

for (const [name, opts] of [
  ['a 5 s hidden tab (no inputs, then the old seq continues)', { ticks: 600, gaps: [[200, 150]] }],
  ['a 1 s clamped hitch', { ticks: 400, gaps: [[200, 30]] }],
  ['a 1 s hitch where the client kept counting', { ticks: 400, gaps: [[200, 30]], keepCounting: true, settle: 3 }],
  ['a client clock 0.5% slow for 5 simulated minutes', { ticks: 9000, clock: 0.995 }],
  ['a client clock 0.5% fast for 5 simulated minutes', { ticks: 9000, clock: 1.005 }],
]) {
  test(`resync: ${name}: new input is answered within 200 ms and the depth settles at 1 to ${opts.settle || 2}`, () => {
    const r = simulate(opts);
    assert.ok(r.answered > 0 && r.unanswered === 0, JSON.stringify(r));
    assert.ok(r.maxLat <= 6, `worst response ${r.maxLat} ticks`);
    assert.ok(r.maxDepth <= 4, `depth reached ${r.maxDepth}`);
    assert.ok(r.tailMin >= 1 && r.tailMax <= (opts.settle || 2), `settled depth ${r.tailMin}..${r.tailMax}`);
  });
}

// ---- Over sockets -----------------------------------------------------------

const TOKENS = { host: 'iq-host', test: 'iq-test' };
let g;
before(async () => { g = await createGame({ port: 0, manualClock: true, testToken: TOKENS.test, hostToken: TOKENS.host, quiet: true, seed: 3 }); });
after(async () => { await g.close(); });

test('a 1.5 s burst of held inputs is flushed without a kick; the queue stays at 4 or fewer and the fire in it fires', async () => {
  const ticker = client(g.port, { ...TOKENS, name: 'Ticker' });
  await welcome(ticker);
  await testCmd(ticker, 'clearBots');
  await testCmd(ticker, 'setPhase', 'playing');
  const p = client(g.port, { name: 'Bursty' }); // no test token: rate limits apply
  const wp = await welcome(p);
  await testCmd(ticker, 'spawnAt', 0, 30, 0, wp.id);
  await tickSnaps(ticker, 1);
  for (let s = 1; s <= 45; s++) p.send({ t: 'in', s, b: IN.FWD | (s === 20 ? IN.FIRE : 0), f: s === 20 ? 1 : 0, y: 0, d: 60 });
  await sleep(150);
  const snaps = await tickSnaps(ticker, 10);
  await sleep(100); // the other socket's snapshots are still in flight
  const mine = p.msgs.filter(m => m.t === 'snap');
  assert.equal(p.closeCode, null, 'not kicked');
  assert.ok(mine.length >= 10, `${mine.length} snapshots`);
  for (const s of mine) assert.ok(s.me.q <= 4, `queue ${s.me.q}`);
  // Within 300 ms (9 ticks) the backlog is gone and the tank is applying the newest input.
  const late = mine.find(s => s.k === snaps[8].k);
  assert.ok(late.me.q <= 2 && late.me.ack >= 45, `q ${late.me.q}, ack ${late.me.ack}`);
  assert.ok(snaps.some(s => s.ev.some(e => e.t === 'shot' && e.o === wp.id)), 'the fire in the burst fired');
  await closeAll(p, ticker);
});
