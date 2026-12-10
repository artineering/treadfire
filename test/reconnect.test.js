// Reconnecting: the welcome token resumes the same slot within the 30 s
// grace (same id, same score, back in the game), a second socket with the
// token replaces the first, the slot is freed after the grace, and the room
// works after it empties and refills, including when the only player comes
// back with their token.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../server.js';
import { CLOSE } from '../game/shared/protocol.js';
import { MATCH, TICK_RATE } from '../game/shared/constants.js';
import { PHASE } from '../server/Match.js';
import { client, welcome, testCmd, tickSnaps, closeAll, sleep } from './helpers.js';

const TOKENS = { host: 'rc-host', test: 'rc-test' };
let g;
before(async () => { g = await createGame({ port: 0, manualClock: true, testToken: TOKENS.test, hostToken: TOKENS.host, quiet: true, seed: 4 }); });
after(async () => { await g.close(); });

async function waitFor(pred, ms = 2000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(10);
  }
}

// Clear out every held slot so each test starts from an empty room.
async function emptyRoom() {
  for (const pl of [...g.room.players.values()]) if (pl.human) g.room.remove(pl);
  if (g.room.humans().length === 0) g.room.empty();
}

test('rejoining with the token within the grace resumes the same tank, score and all', async () => {
  await emptyRoom();
  const ticker = client(g.port, { ...TOKENS, name: 'Ticker' });
  await welcome(ticker);
  await testCmd(ticker, 'clearBots');
  await testCmd(ticker, 'setPhase', 'playing');
  const a = client(g.port, { name: 'Wanderer' });
  const wa = await welcome(a);
  const pl = g.room.players.get(wa.id);
  pl.stats.score = 3;
  pl.stats.kills = 4;
  await tickSnaps(ticker, 2);
  assert.equal(pl.alive, true);
  await closeAll(a);
  await waitFor(() => pl.gone);
  assert.equal(pl.alive, false, 'an away tank leaves the field');
  await tickSnaps(ticker, 30); // a second of play while away
  assert.ok(g.room.players.has(wa.id), 'the slot is held');
  const b = client(g.port, { name: 'Wanderer', token: wa.token });
  const wb = await welcome(b);
  assert.equal(wb.resumed, true);
  assert.equal(wb.id, wa.id);
  assert.equal(wb.token, wa.token);
  assert.deepEqual([pl.stats.score, pl.stats.kills], [3, 4]);
  await tickSnaps(ticker, 2);
  assert.equal(pl.alive, true, 'back in the game');
  await sleep(50);
  const snap = b.msgs.filter(m => m.t === 'snap').pop();
  assert.equal(snap.me.id, wa.id);
  assert.equal(snap.me.alive, 1);
  assert.equal(g.room.humans().length, 2, 'no duplicate player');
  await closeAll(b, ticker);
});

test('a second socket with the same token replaces the first (4007)', async () => {
  await emptyRoom();
  const a = client(g.port, { ...TOKENS, name: 'Twice' });
  const wa = await welcome(a);
  const b = client(g.port, { ...TOKENS, name: 'Twice', token: wa.token });
  const wb = await welcome(b);
  assert.equal(wb.id, wa.id);
  assert.equal(await a.closed, CLOSE.REPLACED);
  // The old socket's close does not mark the new one away.
  await sleep(50);
  assert.equal(g.room.players.get(wa.id).gone, false);
  await testCmd(b, 'tick', 1);
  await closeAll(b);
});

test('after the grace the slot is freed; the old token then starts a new player', async () => {
  await emptyRoom();
  const ticker = client(g.port, { ...TOKENS, name: 'Ticker' });
  await welcome(ticker);
  const a = client(g.port, { name: 'Gone' });
  const wa = await welcome(a);
  await closeAll(a);
  const pl = g.room.players.get(wa.id);
  await waitFor(() => pl.gone);
  pl.goneAt = Date.now() - (MATCH.resumeGrace * 1000 - 5000);
  await tickSnaps(ticker, 1);
  assert.ok(g.room.players.has(wa.id), 'still held inside the grace');
  pl.goneAt = Date.now() - (MATCH.resumeGrace * 1000 + 1);
  const snaps = await tickSnaps(ticker, 1);
  assert.ok(!g.room.players.has(wa.id), 'removed after the grace');
  assert.ok(snaps.some(s => s.ev.some(e => e.t === 'leave' && e.o === wa.id)));
  const b = client(g.port, { name: 'Gone', token: wa.token });
  const wb = await welcome(b);
  assert.equal(wb.resumed, false);
  assert.notEqual(wb.id, wa.id);
  await closeAll(b, ticker);
});

test('the room works after it empties and refills: a fresh join starts the rotation again', async () => {
  await emptyRoom();
  const a = client(g.port, { ...TOKENS, name: 'First' });
  await welcome(a);
  await tickSnaps(a, 5);
  await closeAll(a);
  await waitFor(() => g.room.humans().length === 0);
  assert.equal(g.room.match.phase, PHASE.WAITING);
  assert.equal([...g.room.players.values()].filter(p => p.bot).length, 0, 'bots leave with the last human');
  g.room.settings.bots = true;
  const b = client(g.port, { ...TOKENS, name: 'Second' });
  const wb = await welcome(b);
  assert.equal(g.room.match.phase, PHASE.COUNTDOWN);
  await tickSnaps(b, MATCH.countdown * TICK_RATE + 1);
  assert.equal(g.room.match.phase, PHASE.PLAYING);
  assert.equal(g.room.players.get(wb.id).alive, true);
  assert.ok([...g.room.players.values()].some(p => p.bot), 'bots fill the room again');
  await closeAll(b);
});

test('the only player drops and comes back with the token: the round goes on', async () => {
  await emptyRoom();
  const a = client(g.port, { ...TOKENS, name: 'Solo' });
  const wa = await welcome(a);
  await tickSnaps(a, MATCH.countdown * TICK_RATE + 1);
  assert.equal(g.room.match.phase, PHASE.PLAYING);
  await closeAll(a);
  await waitFor(() => g.room.humans().length === 0);
  const b = client(g.port, { ...TOKENS, name: 'Solo', token: wa.token });
  const wb = await welcome(b);
  assert.equal(wb.resumed, true);
  await tickSnaps(b, MATCH.countdown * TICK_RATE + 1);
  assert.notEqual(g.room.match.phase, PHASE.WAITING, 'stuck in WAITING');
  assert.equal(g.room.players.get(wa.id).alive, true, 'tank back on the field');
  await closeAll(b);
});
