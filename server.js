// Treadfire server: one room, the static game files and the game socket on
// one port. Run `npm start`, then share the address (see README.md for a
// Cloudflare Tunnel).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Room, randomToken } from './server/Room.js';
import { createHttp } from './server/http.js';
import { attachSockets } from './server/net.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createGame({
  port = 8080, seed, manualClock = false, testToken = '', hostToken = randomToken(), quiet = false,
} = {}) {
  const log = quiet ? () => {} : m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
  const room = new Room({ seed, manualClock, test: !!testToken, hostToken, build: process.env.TREADFIRE_BUILD || '' });
  const server = createHttp(path.join(here, 'game'), { stats: () => room.stats() });
  const wss = attachSockets(server, room, { hostToken, testToken, log });
  room.start();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      const p = server.address().port;
      resolve({
        room, server, wss, port: p, hostToken,
        close: () => new Promise(done => {
          room.stop();
          for (const c of wss.clients) c.terminate();
          wss.close();
          server.close(() => done());
        }),
      });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const env = process.env;
  const port = Number(env.PORT) || 8080;
  const g = await createGame({
    port,
    manualClock: env.TREADFIRE_MANUAL_CLOCK === '1',
    testToken: env.TREADFIRE_TEST || '',
    hostToken: env.TREADFIRE_HOST_TOKEN || randomToken(),
    seed: env.TREADFIRE_SEED ? Number(env.TREADFIRE_SEED) : undefined,
  });
  console.log(`Treadfire is running on http://localhost:${g.port}/`);
  console.log(`Your host link (keep it to yourself): http://localhost:${g.port}/?host=${g.hostToken}`);
  console.log('Share the tunnel address with friends; open your host link to control the match.');
  const bye = async () => { await g.close(); process.exit(0); };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
}
