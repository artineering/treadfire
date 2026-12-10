// Security: test and host commands need their tokens (and count strikes
// without them), names and chat are cleaned, and the HTTP side only serves
// game/ (traversal, dotfiles and odd methods get 404/405), with /healthz,
// cache headers and link-preview tags that ignore a hostile Host.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createGame } from '../server.js';
import { CLOSE } from '../game/shared/protocol.js';
import { client, welcome, testCmd, closeAll, sleep } from './helpers.js';

const TOKENS = { host: 'sec-host', test: 'sec-test' };
let g;
before(async () => { g = await createGame({ port: 0, manualClock: true, testToken: TOKENS.test, hostToken: TOKENS.host, quiet: true, seed: 2 }); });
after(async () => { await g.close(); });

// Send a test command and report whether it was acked within `ms`.
async function acked(c, cmd, args = [], ms = 300) {
  try { await Promise.race([testCmd(c, cmd, ...args), sleep(ms).then(() => { throw new Error('no ack'); })]); return true; } catch { return false; }
}

test('test commands without the test token are refused and count as strikes (30 is a kick)', async () => {
  const host = client(g.port, { name: 'HostOnly', host: TOKENS.host });
  const w = await welcome(host);
  assert.equal(w.test, false);
  const t0 = g.room.tick;
  assert.equal(await acked(host, 'tick', [5]), false, 'the host token is not the test token');
  assert.equal(await acked(host, 'setHp', [1, w.id]), false);
  assert.equal(g.room.tick, t0, 'the clock did not move');
  const c = client(g.port, { name: 'Sneaky', test: 'guess' });
  assert.equal((await welcome(c)).test, false);
  for (let i = 0; i < 30; i++) c.send({ t: 'test', id: 9000 + i, cmd: 'endRound', args: [] });
  assert.equal(await c.closed, CLOSE.FLOOD);
  assert.equal(g.room.tick, t0);
  await closeAll(host);
});

test('host commands without the host token are refused and count as strikes', async () => {
  const c = client(g.port, { name: 'Pretender', test: TOKENS.test }); // the test token is not the host token
  const w = await welcome(c);
  assert.equal(w.host, false);
  assert.equal(w.settings, null, 'no settings for a non-host');
  c.send({ t: 'host', cmd: 'lock', arg: 'rustwater:beacon' });
  c.send({ t: 'host', cmd: 'password', arg: 'mine' });
  c.send({ t: 'host', cmd: 'botCount', arg: 2 });
  await sleep(100);
  assert.equal(g.room.match.locked, null);
  assert.equal(g.room.settings.password, '');
  assert.notEqual(g.room.settings.target, 2);
  // Strikes: a client without the test token is kicked after 30.
  const d = client(g.port, { name: 'Pretender2' });
  await welcome(d);
  for (let i = 0; i < 30; i++) d.send({ t: 'host', cmd: 'next', arg: 'mesas:brawl' });
  assert.equal(await d.closed, CLOSE.FLOOD);
  assert.equal(g.room.match.nextPick, null);
  await closeAll(c);
});

test('a server started without a test token takes no test commands, whatever the client sends', async () => {
  const p = await createGame({ port: 0, manualClock: true, hostToken: 'p-host', quiet: true });
  try {
    assert.equal(p.room.test, false);
    for (const tok of ['', 'x', 'undefined']) {
      const c = client(p.port, { name: 'Probe', test: tok, host: 'p-host' });
      const w = await welcome(c);
      assert.equal(w.test, false);
      assert.equal(await acked(c, 'tick', [3], 200), false);
      await closeAll(c);
    }
    assert.equal(p.room.tick, 0);
  } finally {
    await p.close();
  }
});

test('on a TREADFIRE_TEST=1 server, test commands still need the host token', async () => {
  // server.js passes env.TREADFIRE_TEST through as the test token.
  const p = await createGame({ port: 0, manualClock: true, testToken: '1', hostToken: 'p-host', quiet: true });
  try {
    const c = client(p.port, { name: 'Guesser', test: '1' });
    const w = await welcome(c);
    assert.equal(w.host, false);
    assert.equal(await acked(c, 'tick', [3], 200), false, 'a guessable token drove the clock');
    await closeAll(c);
  } finally {
    await p.close();
  }
});

test('names and chat are cleaned: control and bidi characters go, names stop at 16, chat at 120 and 1 line a second', async () => {
  const a = client(g.port, { name: 'Ev\u202Eil\u0000\u200B  Name   that is far too long' });
  const wa = await welcome(a);
  const pl = g.room.players.get(wa.id);
  assert.equal(pl.name, 'Evil Name that i');
  const b = client(g.port, { ...TOKENS, name: 'Reader' });
  await welcome(b);
  a.send({ t: 'chat', text: `hi\u2066\u0007 ${'z'.repeat(300)}` });
  a.send({ t: 'chat', text: 'second line, too soon' });
  await sleep(100);
  await testCmd(b, 'tick', 1);
  await sleep(50);
  const chats = b.msgs.filter(m => m.t === 'snap').flatMap(s => s.ev).filter(e => e.t === 'chat' && e.o === wa.id);
  assert.equal(chats.length, 1, 'one line a second');
  assert.equal(chats[0].text, `hi ${'z'.repeat(117)}`);
  await closeAll(a, b);
});

// ---- HTTP -------------------------------------------------------------------

// A raw request: the path goes out exactly as written.
function get(path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: g.port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('path traversal and dotfiles get 404 (status only; bodies are not read)', async () => {
  const paths = [
    '/../server.js', '/../../server.js', '/%2e%2e/server.js', '/%2E%2E/%2E%2E/server.js', '/..%2fserver.js', '/..%2Fpackage.json',
    '/..\\server.js', '/..%5cserver.js', '/%5c..%5cserver.js', '/js/../../server.js', '/shared/..%2f..%2fserver/Room.js',
    '/.git/config', '/.gitignore', '/js/.hidden.js', '/index.html%00.js', '/%00', '/package.json', '/server.js',
    '//etc/passwd', '/C:/Windows/win.ini', '/js/main.js.bak', '/%',
  ];
  for (const p of paths) {
    const r = await get(p);
    assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
  }
  // The real files are still there.
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/js/main.js')).status, 200);
});

test('/healthz answers JSON with the room stats, never cached', async () => {
  const r = await get('/healthz');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /application\/json/);
  assert.equal(r.headers['cache-control'], 'no-store');
  const j = JSON.parse(r.body);
  assert.equal(j.ok, true);
  assert.equal(typeof j.tickP99, 'number');
  assert.equal(typeof j.humans, 'number');
});

test('only GET and HEAD: other methods get 405', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const r = await get('/index.html', { method });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.allow, 'GET, HEAD');
  }
  const h = await get('/index.html', { method: 'HEAD' });
  assert.equal(h.status, 200);
  assert.equal(h.body, '');
});

test('cache headers: code revalidates, assets cache a week; ETag gives 304; nosniff everywhere', async () => {
  const js = await get('/js/main.js');
  assert.equal(js.headers['cache-control'], 'no-cache');
  assert.equal(js.headers['x-content-type-options'], 'nosniff');
  const again = await get('/js/main.js', { headers: { 'If-None-Match': js.headers.etag } });
  assert.equal(again.status, 304);
  const png = await get('/assets/social.png');
  assert.equal(png.status, 200);
  assert.equal(png.headers['cache-control'], 'public, max-age=604800');
});

test('og: tags use a good Host and drop a hostile one', async () => {
  const good = await get('/', { headers: { Host: 'tanks.example.com' } });
  assert.match(good.body, /<meta property="og:url" content="https:\/\/tanks\.example\.com\/">/);
  assert.match(good.body, /og:image" content="https:\/\/tanks\.example\.com\/assets\/social\.png"/);
  for (const Host of ['evil.com"><script>alert(1)</script>', 'a b', 'x.com/../y', 'x.com:99999999']) {
    const bad = await get('/', { headers: { Host } });
    assert.equal(bad.status, 200);
    assert.ok(!bad.body.includes('<script>alert'), Host);
    assert.match(bad.body, /og:url" content="\/"/, Host);
    assert.ok(!bad.body.includes('%ORIGIN%'));
  }
  // Different hosts, different ETags (a cache can't serve one host's tags to another).
  const other = await get('/', { headers: { Host: 'other.example.com' } });
  assert.notEqual(other.headers.etag, good.headers.etag);
});
