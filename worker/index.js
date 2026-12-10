// Treadfire on Cloudflare Workers: the game files are served as static assets
// (from game/), and the arena itself runs in one Durable Object, which keeps
// every player's WebSocket and runs the same Room as the Node server.
//
// Settings (Worker → Settings → Variables and Secrets):
//   TREADFIRE_HOST_TOKEN  (secret) the host link is <your address>/?host=<it>;
//                         without it nobody gets the Host panel.
import { DurableObject } from 'cloudflare:workers';
import { Room } from '../server/Room.js';
import { openConn } from '../server/conn.js';

const IDLE_STOP_MS = 120000; // an empty arena stops ticking after this long

export class Arena extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.room = new Room({ hostToken: env.TREADFIRE_HOST_TOKEN || '', build: env.TREADFIRE_BUILD || '' });
    this.sockets = 0;
    this.emptySince = 0;
    this.idleCheck = null;
  }

  // Tick while anyone is around; an arena nobody has used for a while stops,
  // so Cloudflare can put it to sleep (it starts again on the next visit).
  wake() {
    this.room.start();
    if (this.idleCheck) return;
    this.idleCheck = setInterval(() => {
      if (this.sockets > 0 || this.room.players.size > 0) { this.emptySince = 0; return; }
      if (!this.emptySince) { this.emptySince = Date.now(); return; }
      if (Date.now() - this.emptySince < IDLE_STOP_MS) return;
      this.room.stop();
      clearInterval(this.idleCheck);
      this.idleCheck = null;
      this.emptySince = 0;
    }, 15000);
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/healthz') {
      return Response.json({ ok: true, ...this.room.stats() }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    this.wake();
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    this.sockets++;
    const ip = req.headers.get('cf-connecting-ip') || '';
    const c = openConn(ws, ip, this.room, { hostToken: this.env.TREADFIRE_HOST_TOKEN || '', log: m => console.log(m) });
    let done = false;
    const close = () => { if (done) return; done = true; this.sockets--; c.close(); };
    ws.addEventListener('message', e => {
      if (typeof e.data === 'string') c.message(e.data, false);
      else c.message('', true);
    });
    ws.addEventListener('close', close);
    ws.addEventListener('error', close);
    return new Response(null, { status: 101, webSocket: client });
  }
}

// Link previews need the page's absolute address.
async function page(req, env, url) {
  const r = await env.ASSETS.fetch(new Request(new URL('/', url), req));
  if (r.status !== 200) return r;
  const html = (await r.text()).replaceAll('%ORIGIN%', url.origin);
  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/ws' || url.pathname === '/healthz') {
      // One arena for everyone, like the Node server's one room.
      return env.ARENA.get(env.ARENA.idFromName('main')).fetch(req);
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return page(req, env, url);
    return env.ASSETS.fetch(req);
  },
};
