// Hostile and broken clients over real sockets (no test token, so the rate
// limits and strikes apply): garbage, oversized, binary, wrong-typed and
// flood messages get the offender kicked and the server carries on; the
// handshake refuses a bad first message, a wrong version, a wrong password
// and a 13th human; a burst of inputs is dropped, never kicked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../server.js';
import { CLOSE, PROTOCOL_VERSION } from '../game/shared/protocol.js';
import { MATCH, IN } from '../game/shared/constants.js';
import { client, welcome, closeAll, sleep } from './helpers.js';

const HOST = 'rob-host';
let g;
before(async () => { g = await createGame({ port: 0, manualClock: true, hostToken: HOST, testToken: 'rob-test', quiet: true, seed: 9 }); });
after(async () => { await g.close(); });

// The server still takes a new player and answers it.
async function stillServing() {
  const c = client(g.port, { name: 'Fresh' });
  const w = await welcome(c);
  assert.ok(w.id > 0);
  c.send({ t: 'chat', text: 'still here' });
  await sleep(50);
  assert.equal(c.closeCode, null);
  await closeAll(c);
}

// Send `n` raw messages and wait for the kick.
async function floodKicked(make, n = 60) {
  const c = client(g.port, { name: 'Flood' });
  await welcome(c);
  for (let i = 0; i < n; i++) c.send(make(i));
  const code = await Promise.race([c.closed, sleep(2000).then(() => 'open')]);
  if (code === 'open') await closeAll(c);
  return code;
}

for (const [name, make] of [
  ['garbage text', i => `{{not json ${i}`],
  ['valid JSON of the wrong shape', i => [{ t: 'in' }, 'hi', 42, null, { t: 7 }, { t: 'nope' }][i % 6]],
  ['wrong-typed fields', i => ({ t: ['chat', 'quick', 'team', 'pause', 'ping'][i % 5], text: 5, i: 'x', team: 'blue', on: 'yes', c: 'now' })],
  ['binary frames', i => Buffer.from([i, 1, 2, 3])],
  ['repeated hellos', () => ({ t: 'hello', v: PROTOCOL_VERSION, name: 'Again' })],
  ['over-rate chat and pings', i => (i % 2 ? { t: 'chat', text: `spam ${i}` } : { t: 'ping', c: i })],
]) {
  test(`a flood of ${name} is kicked with 4008; the server survives`, async () => {
    const code = await floodKicked(m => {
      const v = make(m);
      return Buffer.isBuffer(v) ? v : typeof v === 'string' ? v : JSON.stringify(v);
    });
    assert.equal(code, CLOSE.FLOOD);
    await stillServing();
  });
}

test('a few malformed messages are only strikes: the sender stays connected', async () => {
  const c = client(g.port, { name: 'Clumsy' });
  await welcome(c);
  for (let i = 0; i < 10; i++) c.send('nope');
  await sleep(200);
  assert.equal(c.closeCode, null);
  await closeAll(c);
});

test('an oversized message (over 4 KB) closes the socket with 1009; the server survives', async () => {
  const c = client(g.port, { name: 'Big' });
  await welcome(c);
  c.send({ t: 'chat', text: 'x'.repeat(5000) });
  assert.equal(await c.closed, 1009);
  await stillServing();
});

test('an oversized hello is refused too', async () => {
  const c = client(g.port, { name: 'y'.repeat(5000) });
  assert.equal(await c.closed, 1009);
  await stillServing();
});

test('a burst of 200 inputs (a Wi-Fi hiccup) is dropped past the bucket, never kicked', async () => {
  const c = client(g.port, { name: 'Hiccup' });
  await welcome(c);
  for (let s = 1; s <= 200; s++) c.send({ t: 'in', s, b: IN.FWD, y: 0, d: 60 });
  const code = await Promise.race([c.closed, sleep(500).then(() => null)]);
  assert.equal(code, null, `closed with ${code}`);
  await closeAll(c);
});

test('the handshake: a non-hello first message, a bad hello, a wrong version', async () => {
  const a = client(g.port, null);
  await a.opened;
  a.send({ t: 'chat', text: 'hi' });
  assert.equal(await a.closed, CLOSE.BAD);
  const b = client(g.port, null);
  await b.opened;
  b.send('{"t":"hello"');
  assert.equal(await b.closed, CLOSE.BAD);
  const c = client(g.port, { v: PROTOCOL_VERSION + 1 });
  assert.equal(await c.closed, CLOSE.VERSION);
  const d = client(g.port, { v: 'one' }); // fails validation: a bad hello
  assert.equal(await d.closed, CLOSE.BAD);
  await stillServing();
});

test('a room password: a wrong or missing one is refused with 4002; the right one and the host get in', async () => {
  g.room.settings.password = 'opensesame';
  try {
    const a = client(g.port, { name: 'NoPass' });
    assert.equal(await a.closed, CLOSE.PASSWORD);
    const b = client(g.port, { name: 'Wrong', pass: 'guess' });
    assert.equal(await b.closed, CLOSE.PASSWORD);
    const c = client(g.port, { name: 'Right', pass: 'opensesame' });
    await welcome(c);
    const h = client(g.port, { name: 'Host', host: HOST });
    const w = await welcome(h);
    assert.equal(w.host, true);
    await closeAll(c, h);
  } finally {
    g.room.settings.password = '';
  }
});

test(`a full room (${MATCH.maxTanks} humans) refuses the next with 4001`, async () => {
  const cs = [];
  for (let i = 0; i < MATCH.maxTanks; i++) cs.push(client(g.port, { name: `Fill${i}` }));
  await Promise.all(cs.map(welcome));
  const extra = client(g.port, { name: 'Late' });
  assert.equal(await extra.closed, CLOSE.FULL);
  await closeAll(...cs);
  await sleep(50);
  // Drop the held slots (resume grace) so later tests start clean.
  for (const pl of [...g.room.players.values()]) if (pl.gone) g.room.remove(pl);
  await stillServing();
});
