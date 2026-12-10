// WebSocket front door for the Node server: the handshake, rate limits and
// heartbeats live in conn.js (shared with the Cloudflare Worker).
import { WebSocketServer } from 'ws';
import { openConn, MAX_PAYLOAD } from './conn.js';

// Attach the game socket to an http server. `opts`: { hostToken, testToken }.
export function attachSockets(server, room, { hostToken = '', testToken = '', log = () => {} } = {}) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_PAYLOAD, perMessageDeflate: false });

  wss.on('connection', (ws, req) => {
    ws.binaryType = 'nodebuffer';
    // Behind the Cloudflare Tunnel every socket comes from cloudflared; the
    // player's own address is in cf-connecting-ip.
    const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
    const c = openConn(ws, ip, room, {
      hostToken, testToken, log, ping: () => ws.ping(), terminate: () => ws.terminate(),
    });
    ws.on('message', (data, isBinary) => c.message(isBinary ? '' : data.toString(), isBinary));
    ws.on('pong', c.pong);
    ws.on('close', c.close);
    ws.on('error', () => { /* 'close' follows */ });
  });

  return wss;
}
