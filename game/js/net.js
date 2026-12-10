// The game socket: hello, the message stream, pings for the round-trip time
// and the server-tick estimate, and the resume token for reconnects.
import { PROTOCOL_VERSION, TICK_RATE } from '../shared/constants.js';

const DT_MS = 1000 / TICK_RATE;
export const BUILD = '1';

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};     // type -> fn(msg)
    this.rtt = 0.1;         // seconds, EWMA
    this.offset = null;     // ms: server time (tick × dt) minus performance.now()
    this.lastTick = 0;      // the newest server tick seen
    this.lastSnapAt = 0;
    this.open = false;
    this.pingTimer = 0;
    this.bytesIn = 0;
  }

  on(type, fn) { this.handlers[type] = fn; return this; }

  url() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  // hello: { name, paint, team, pass?, host?, test? }. Resolves on welcome,
  // rejects with { code } on a close before it.
  connect(hello) {
    this.close();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url());
      this.ws = ws;
      let welcomed = false;
      ws.onopen = () => {
        this.open = true;
        const token = sessionStorage.getItem('tf.token') || undefined;
        this.send({ t: 'hello', v: PROTOCOL_VERSION, build: BUILD, ...hello, token });
      };
      ws.onmessage = ev => {
        this.bytesIn += ev.data.length;
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'welcome') {
          welcomed = true;
          sessionStorage.setItem('tf.token', m.token);
          this.syncTick(m.tick, true);
          this.startPings();
          resolve(m);
        }
        if (m.t === 'snap') { this.syncTick(m.k, false); this.lastSnapAt = performance.now(); }
        if (m.t === 'pong') {
          const rtt = (performance.now() - m.c) / 1000;
          this.rtt = this.rtt * 0.7 + rtt * 0.3;
        }
        const h = this.handlers[m.t];
        if (h) h(m);
      };
      ws.onclose = ev => {
        this.open = false;
        clearInterval(this.pingTimer);
        if (this.ws !== ws) return;
        if (!welcomed) reject({ code: ev.code });
        else if (this.handlers.close) this.handlers.close(ev.code);
      };
      ws.onerror = () => { /* onclose follows */ };
    });
  }

  close() {
    clearInterval(this.pingTimer);
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try { ws.close(1000, 'bye'); } catch { /* closed */ }
    }
    this.open = false;
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  startPings() {
    clearInterval(this.pingTimer);
    const ping = () => this.send({ t: 'ping', c: performance.now(), r: Math.round(this.rtt * 1000) / 1000 });
    ping();
    this.pingTimer = setInterval(ping, 2000);
  }

  // Keep an estimate of the server's current tick: each arrival says the
  // server was at tick k about half a round trip ago.
  syncTick(k, reset) {
    const now = performance.now();
    const sample = k * DT_MS + (this.rtt * 1000) / 2 - now;
    if (reset || this.offset === null || Math.abs(sample - this.offset) > 400) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.05;
    if (k > this.lastTick || reset) this.lastTick = k;
  }

  // The estimated server tick right now (fractional).
  serverTick(now = performance.now()) {
    if (this.offset === null) return this.lastTick;
    return Math.max(this.lastTick, (now + this.offset) / DT_MS);
  }
}
