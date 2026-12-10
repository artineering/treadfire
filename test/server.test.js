// The server over real sockets: the hello handshake and its refusals, chat
// and quick chat, the host's controls (password, kick) and that only the host
// may use them. The clock is manual, so nothing moves unless a test ticks it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createGame } from '../server.js';
import { PROTOCOL_VERSION, CLOSE, QUICK_CHAT } from '../game/shared/protocol.js';

const HOST = 'host-token-for-tests', TEST = 'test-token-for-tests';
let g;

before(async () => { g = await createGame({ port: 0, manualClock: true, testToken: TEST, hostToken: HOST, quiet: true, seed: 7 }); });
after(async () => { await g.close(); });

// A connected client: collects every message; `next(pred)` waits for one.
function client(hello = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${g.port}/ws`);
  const msgs = [], waits = [];
  let closed = null;
  const c = {
    ws, msgs,
    send: m => ws.send(JSON.stringify(m)),
    next(pred, ms = 3000) {
      const hit = msgs.find(pred);
      if (hit) { msgs.splice(msgs.indexOf(hit), 1); return Promise.resolve(hit); }
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waits.push(w);
        setTimeout(() => { waits.splice(waits.indexOf(w), 1); reject(new Error('timed out waiting for a message')); }, ms);
      });
    },
    closed: new Promise(r => { ws.on('close', code => { closed = code; r(code); }); }),
    get closeCode() { return closed; },
    close: () => ws.close(),
  };
  ws.on('message', d => {
    const m = JSON.parse(d.toString());
    const w = waits.find(x => x.pred(m));
    if (w) { waits.splice(waits.indexOf(w), 1); w.resolve(m); } else msgs.push(m);
  });
  ws.on('open', () => { if (hello) c.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Tester', ...hello }); });
  return c;
}

const welcome = c => c.next(m => m.t === 'welcome');
// Events reach clients inside snapshots: tick once and gather them.
async function eventsAfterTick(ticker, watcher) {
  ticker.send({ t: 'test', id: 1, cmd: 'tick', args: [1] });
  const s = await watcher.next(m => m.t === 'snap' && m.ev.length > 0);
  return s.ev;
}

test('a wrong protocol version is refused with the version code', async () => {
  const c = client({ v: PROTOCOL_VERSION + 1 });
  assert.equal(await c.closed, CLOSE.VERSION);
});

test('a first message that is not a hello is refused', async () => {
  const c = client(null);
  await new Promise(r => c.ws.on('open', r));
  c.send({ t: 'chat', text: 'hi' });
  assert.equal(await c.closed, CLOSE.BAD);
});

test('the host gets their settings in the welcome; others do not', async () => {
  const h = client({ host: HOST, test: TEST, name: 'Host' });
  const p = client({ name: 'Guest' });
  const [wh, wp] = await Promise.all([welcome(h), welcome(p)]);
  assert.equal(wh.host, true);
  assert.ok(wh.settings && typeof wh.settings.bots === 'boolean');
  assert.equal(wp.host, false);
  assert.equal(wp.settings, null);
  h.close(); p.close();
  await Promise.all([h.closed, p.closed]);
});

test('chat and quick chat reach other players, cleaned', async () => {
  const h = client({ host: HOST, test: TEST, name: 'Host' });
  const p = client({ name: 'Guest' });
  const [, wp] = await Promise.all([welcome(h), welcome(p)]);
  p.send({ t: 'chat', text: '  hello​   there  ' });
  let ev = await eventsAfterTick(h, h);
  const chat = ev.find(e => e.t === 'chat');
  assert.deepEqual([chat.o, chat.text], [wp.id, 'hello there']);
  // Quick chat is rate limited to one a second per player.
  await new Promise(r => setTimeout(r, 1050));
  p.send({ t: 'quick', i: 2 });
  ev = await eventsAfterTick(h, h);
  const q = ev.find(e => e.t === 'chat');
  assert.equal(q.text, QUICK_CHAT[2]);
  assert.equal(q.quick, 1);
  h.close(); p.close();
  await Promise.all([h.closed, p.closed]);
});

test('only the host can use host controls', async () => {
  const p = client({ name: 'Sneaky' });
  await welcome(p);
  p.send({ t: 'host', cmd: 'password', arg: 'nope' });
  await new Promise(r => setTimeout(r, 150));
  assert.ok(!p.msgs.some(m => m.t === 'hostAck'));
  const fresh = client({ name: 'Late' });
  await welcome(fresh); // no password was set
  p.close(); fresh.close();
  await Promise.all([p.closed, fresh.closed]);
});

test('a host password keeps out players without it, and lets in those with it', async () => {
  const h = client({ host: HOST, name: 'Host' });
  await welcome(h);
  h.send({ t: 'host', cmd: 'password', arg: 'moon' });
  const ack = await h.next(m => m.t === 'hostAck');
  assert.equal(ack.settings.password, 'moon');
  const no = client({ name: 'NoPass' });
  assert.equal(await no.closed, CLOSE.PASSWORD);
  const yes = client({ name: 'HasPass', pass: 'moon' });
  await welcome(yes);
  h.send({ t: 'host', cmd: 'password', arg: '' });
  await h.next(m => m.t === 'hostAck');
  h.close(); yes.close();
  await Promise.all([h.closed, yes.closed]);
});

test('the host can remove a player, who is told why', async () => {
  const h = client({ host: HOST, name: 'Host' });
  const p = client({ name: 'Rowdy' });
  const [, wp] = await Promise.all([welcome(h), welcome(p)]);
  h.send({ t: 'host', cmd: 'kick', arg: wp.id });
  assert.equal(await p.closed, CLOSE.KICKED);
  h.close();
  await h.closed;
});
