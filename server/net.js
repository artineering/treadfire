// WebSocket front door: the hello handshake, rate limits, heartbeats and
// round-trip timing. Everything after the hello goes to the room.
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, CLOSE, parseClient, cleanName } from '../game/shared/protocol.js';

const MAX_PAYLOAD = 4096;
const HELLO_TIMEOUT = 10000;   // ms to send a hello after connecting
const PING_EVERY = 2000;       // ms between server pings (round-trip time)
const DEAD_AFTER = 25000;      // ms without a pong before the socket is dropped
const STRIKE_LIMIT = 30;       // malformed or over-rate messages in 10 s → close

// Token buckets: inputs are 30 Hz plus slack; everything else is slower.
const BUCKETS = { in: { size: 60, rate: 33 }, other: { size: 20, rate: 5 } };

class Bucket {
  constructor({ size, rate }) { this.size = size; this.rate = rate; this.n = size; this.at = Date.now(); }
  take() {
    const now = Date.now();
    this.n = Math.min(this.size, this.n + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    if (this.n < 1) return false;
    this.n--;
    return true;
  }
}

// Attach the game socket to an http server. `opts`: { hostToken, testToken }.
export function attachSockets(server, room, { hostToken = '', testToken = '', log = () => {} } = {}) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_PAYLOAD, perMessageDeflate: false });

  wss.on('connection', (ws, req) => {
    const conn = {
      pl: null, alive: true, lastPong: Date.now(), pingAt: 0,
      buckets: { in: new Bucket(BUCKETS.in), other: new Bucket(BUCKETS.other) },
      strikes: [], test: false,
    };
    ws.binaryType = 'nodebuffer';
    const helloTimer = setTimeout(() => { if (!conn.pl) ws.close(CLOSE.BAD, 'no hello'); }, HELLO_TIMEOUT);

    const strike = why => {
      if (conn.test) return;
      const now = Date.now();
      conn.strikes = conn.strikes.filter(t => now - t < 10000);
      conn.strikes.push(now);
      if (conn.strikes.length >= STRIKE_LIMIT) {
        log(`closing a flooding socket (${why})`);
        ws.close(CLOSE.FLOOD, 'too many messages');
      }
    };

    ws.on('message', (data, isBinary) => {
      if (isBinary) { strike('binary'); return; }
      const m = parseClient(data.toString());
      if (!m) {
        if (!conn.pl) { ws.close(CLOSE.BAD, 'bad hello'); return; }
        strike('malformed');
        return;
      }
      if (!conn.pl) {
        if (m.t !== 'hello') { ws.close(CLOSE.BAD, 'hello first'); return; }
        if (m.v !== PROTOCOL_VERSION) { ws.close(CLOSE.VERSION, 'version'); return; }
        const host = !!hostToken && m.host === hostToken;
        const test = !!testToken && m.test === testToken && host;
        conn.test = test;
        const name = cleanName(m.name) || 'Tank';
        // Behind the Cloudflare Tunnel every socket comes from cloudflared; the
        // player's own address is in cf-connecting-ip.
        const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
        const r = room.join(ws, { ...m, name }, { host, test, ip });
        if (r === 'kicked') { ws.close(CLOSE.KICKED, 'kicked'); return; }
        if (r === 'password') { ws.close(CLOSE.PASSWORD, 'password'); return; }
        if (r === 'full') { ws.close(CLOSE.FULL, 'full'); return; }
        clearTimeout(helloTimer);
        conn.pl = r;
        log(`${r.name} joined${host ? ' (host)' : ''}`);
        return;
      }
      if (m.t === 'hello') { strike('second hello'); return; }
      if (!conn.test && !conn.buckets[m.t === 'in' ? 'in' : 'other'].take()) {
        // Extra inputs are dropped (a burst after a stall is normal); other spam is a strike.
        if (m.t !== 'in') strike('rate');
        return;
      }
      if ((m.t === 'host' && !conn.pl.host) || (m.t === 'test' && !(conn.pl.test && conn.pl.host))) { strike('not allowed'); return; }
      room.onMessage(conn.pl, m);
    });

    // Round-trip time from protocol-level pings; also the heartbeat.
    ws.on('pong', () => {
      const now = Date.now();
      conn.lastPong = now;
      if (conn.pl && conn.pingAt) {
        const rtt = Math.min(1, (now - conn.pingAt) / 1000);
        conn.pl.rtt = conn.pl.rtt * 0.8 + rtt * 0.2;
      }
    });
    const pinger = setInterval(() => {
      if (Date.now() - conn.lastPong > DEAD_AFTER) { ws.terminate(); return; }
      conn.pingAt = Date.now();
      try { ws.ping(); } catch { /* closing */ }
    }, PING_EVERY);

    ws.on('close', () => {
      clearTimeout(helloTimer);
      clearInterval(pinger);
      if (conn.pl) {
        log(`${conn.pl.name} left`);
        room.disconnect(conn.pl, ws);
      }
    });
    ws.on('error', () => { /* 'close' follows */ });
  });

  return wss;
}
