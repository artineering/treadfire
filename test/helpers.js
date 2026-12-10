// Shared test helpers: a room driven directly (no sockets) with fake
// players, and a socket client for tests against a real createGame server.
// Not a test file itself (the runner only picks up *.test.js).
import WebSocket from 'ws';
import { Room } from '../server/Room.js';
import { PHASE } from '../server/Match.js';
import { FROZEN, DT } from '../game/shared/constants.js';
import { shellAt } from '../game/shared/ballistics.js';
import { sweep } from '../game/shared/collision.js';
import { PROTOCOL_VERSION } from '../game/shared/protocol.js';

// ---- Direct rooms ---------------------------------------------------------

// A stand-in for a ws socket: records what the room sends.
export function fakeWs() {
  const out = [];
  return {
    readyState: 1, bufferedAmount: 0, out, closedWith: null,
    send(s) { out.push(s); },
    close(code) { this.readyState = 3; this.closedWith = code; },
    msgs() { return out.map(s => JSON.parse(s)); },
    snaps() { return this.msgs().filter(m => m.t === 'snap'); },
    lastSnap() {
      for (let i = out.length - 1; i >= 0; i--) if (out[i].startsWith('{"t":"snap"')) return JSON.parse(out[i]);
      return null;
    },
  };
}

// A manual-clock test room with bots off.
export function makeRoom({ seed = 7, bots = false } = {}) {
  const room = new Room({ seed, manualClock: true, test: true });
  room.settings.bots = bots;
  return room;
}

// A human joined straight into the room (with a fake socket at `pl.fws`).
export function addHuman(room, name = 'P', hello = {}) {
  const ws = fakeWs();
  const pl = room.join(ws, { name, ...hello }, { test: true });
  if (typeof pl === 'string') throw new Error(`join refused: ${pl}`);
  pl.fws = ws;
  return pl;
}

// Load [map, mode] and go straight to PLAYING.
export function startRound(room, map, mode) {
  room.match.begin([map, mode]);
  room.match.setPhase(PHASE.PLAYING, room.mode.time);
}

// Put a player's tank at (x, z) facing rot, live and unshielded.
export function place(room, pl, x, z, rot = 0) {
  room.spawn(pl, [x, z, rot]);
  pl.tank.frozen = FROZEN.NONE;
  pl.spawnShield = 0;
}

// Every room event from now on (they also still reach snapshots).
export function recordEvents(room) {
  const evs = [];
  const orig = room.event.bind(room);
  room.event = e => { evs.push(e); orig(e); };
  return evs;
}

export function ticks(room, n) { for (let i = 0; i < n; i++) room.step(); }

// Feed one input per tick for n ticks, starting at seq `from`. Returns the
// next seq.
export function drive(room, pl, from, n, b, y = NaN, d = 60) {
  for (let i = 0; i < n; i++) {
    pl.queue.push({ s: from + i, b, y, d });
    room.step();
  }
  return from + n;
}

// Fly a shell tick by tick through a world with the shared sweep, like the
// server does. Returns the hit (plus its flight time) or null.
export function fly(world, p0, v0, tanks = null, skip = null) {
  let t0 = 0;
  for (let k = 1; k < 30 * 20; k++) {
    const t1 = k * DT;
    const hit = sweep(world, shellAt(p0, v0, t0), shellAt(p0, v0, t1), tanks, skip);
    if (hit) return { ...hit, time: t0 + (t1 - t0) * hit.f };
    t0 = t1;
  }
  return null;
}

// ---- Socket clients -------------------------------------------------------

// A connected client: collects every message; `next(pred)` waits for one.
// (The same pattern as server.test.js.)
export function client(port, hello = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const msgs = [], waits = [];
  let closed = null;
  const c = {
    ws, msgs,
    send: m => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    next(pred, ms = 3000) {
      const hit = msgs.find(pred);
      if (hit) { msgs.splice(msgs.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waits.push(w);
        setTimeout(() => {
          const i = waits.indexOf(w);
          if (i >= 0) { waits.splice(i, 1); reject(new Error('timed out waiting for a message')); }
        }, ms);
      });
    },
    opened: new Promise(r => ws.on('open', r)),
    closed: new Promise(r => { ws.on('close', code => { closed = code; r(code); }); }),
    get closeCode() { return closed; },
    close: () => ws.close(),
  };
  ws.on('error', () => { /* close follows */ });
  ws.on('message', d => {
    const m = JSON.parse(d.toString());
    const w = waits.find(x => x.pred(m));
    if (w) { waits.splice(waits.indexOf(w), 1); w.resolve(m); } else msgs.push(m);
  });
  ws.on('open', () => { if (hello) c.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Tester', ...hello }); });
  return c;
}

export const welcome = c => c.next(m => m.t === 'welcome');

// Send a test command and wait for its ack.
let cmdId = 1;
export async function testCmd(c, cmd, ...args) {
  const id = cmdId++;
  c.send({ t: 'test', id, cmd, args });
  return c.next(m => m.t === 'testAck' && m.id === id);
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// An open lane on a map: a free nav point and a heading with `len` m of
// free cells ahead. Scans deterministically; returns { x, z, yaw }.
export function findLane(nav, len, { step = 6, yaws = [0, Math.PI / 2, Math.PI, -Math.PI / 2], width = 0 } = {}) {
  for (let z = -nav.hz + 10; z < nav.hz - 10; z += step) {
    for (let x = -nav.hx + 10; x < nav.hx - 10; x += step) {
      if (!nav.free(nav.cellOf(x, z))) continue;
      for (const yaw of yaws) {
        const fx = Math.sin(yaw), fz = Math.cos(yaw), sx = Math.cos(yaw), sz = -Math.sin(yaw);
        let ok = true;
        for (const o of width ? [-width, 0, width] : [0]) {
          if (!nav.lineFree(x + sx * o, z + sz * o, x + sx * o + fx * len, z + sz * o + fz * len)) { ok = false; break; }
        }
        if (ok) return { x, z, yaw };
      }
    }
  }
  throw new Error(`no open lane of ${len} m`);
}

// Step the room until pred() holds (or throw after max ticks).
export function until(room, pred, max = 600) {
  for (let i = 0; i < max; i++) {
    if (pred()) return i;
    room.step();
  }
  if (pred()) return max;
  throw new Error(`condition not met in ${max} ticks`);
}

// A test-token client in a fresh PLAYING round with no bots, its tank at
// (x, z, rot) if given. Returns { c, w (the welcome) }.
export async function testPlayer(port, tokens, { name = 'Tester', at = null } = {}) {
  const c = client(port, { ...tokens, name });
  const w = await welcome(c);
  await testCmd(c, 'clearBots');
  await testCmd(c, 'setPhase', 'playing');
  if (at) await testCmd(c, 'spawnAt', ...at);
  return { c, w };
}

// Tick n and return every snapshot of those ticks (oldest first).
export async function tickSnaps(c, n) {
  const ack = await testCmd(c, 'tick', n);
  const out = [];
  for (let i = 0; i < c.msgs.length; i++) {
    const m = c.msgs[i];
    if (m.t === 'snap' && m.k <= ack.tick) { out.push(m); c.msgs.splice(i--, 1); }
  }
  return out.filter(s => s.k > ack.tick - n);
}

// Close clients and wait for them to go.
export async function closeAll(...cs) {
  for (const c of cs) c.close();
  await Promise.all(cs.map(c => c.closed));
}
