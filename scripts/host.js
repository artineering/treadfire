// `npm run host`: start the game and put it online through a Cloudflare
// Tunnel, then print the link to share and your private host link.
//
// With no setup this uses a free "quick tunnel" (a random
// https://<words>.trycloudflare.com address that lasts while this runs).
// For a fixed address, make a named tunnel in the Cloudflare dashboard and
// run with its token: TUNNEL_TOKEN=... npm run host (README.md has the steps).
import { spawn } from 'node:child_process';
import { createGame } from '../server.js';
import { randomToken } from '../server/Room.js';

const env = process.env;
const port = Number(env.PORT) || 8080;
const hostToken = env.TREADFIRE_HOST_TOKEN || randomToken();
const bin = env.CLOUDFLARED || 'cloudflared';

let g;
try {
  g = await createGame({ port, hostToken });
} catch (e) {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log(`Port ${port} is already in use (is Treadfire already running?). Try another: PORT=8081 npm run host`);
  process.exit(1);
}
console.log(`Treadfire is running on http://localhost:${g.port}/`);

const args = env.TUNNEL_TOKEN
  // cloudflared reads the token from TUNNEL_TOKEN, which keeps it out of the process list.
  ? ['tunnel', '--no-autoupdate', 'run']
  : ['tunnel', '--no-autoupdate', '--url', `http://localhost:${g.port}`];
let tunnel = null;
let shown = false;

function links(base) {
  if (shown) return;
  shown = true;
  console.log('');
  console.log(`  Share this with friends:  ${base}/`);
  console.log(`  Your host link (private): ${base}/?host=${hostToken}`);
  console.log('');
  console.log('Press Ctrl+C to stop the game and close the tunnel.');
}

try {
  tunnel = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
  const scan = buf => {
    const text = buf.toString();
    // The tunnel's own address, never api.trycloudflare.com (which shows up
    // in cloudflared's error when it can't make the tunnel).
    const m = [...text.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g)].find(x => x[1] !== 'api');
    if (m) links(m[0]);
    if (!shown && /failed to request quick Tunnel/.test(text)) {
      shown = true;
      console.log('');
      console.log('Cloudflare could not make a tunnel: this network blocks it (common on work networks and VPNs).');
      console.log(`  cloudflared said: ${text.trim().split('\n').find(l => /failed to request/.test(l))}`);
      console.log('Try from another network (home Wi-Fi, a phone hotspot), or use a named tunnel (README.md).');
      console.log(`The game is still running on this computer: http://localhost:${g.port}/?host=${hostToken}`);
    }
    if (env.TUNNEL_TOKEN && /Registered tunnel connection/.test(text)) {
      if (env.TUNNEL_HOST) links(`https://${env.TUNNEL_HOST}`);
      else if (!shown) { shown = true; console.log('The tunnel is connected: share the address you set for it in Cloudflare.'); console.log(`Your host link: <that address>/?host=${hostToken}`); }
    }
    if (env.TUNNEL_DEBUG) process.stderr.write(text);
  };
  tunnel.stdout.on('data', scan);
  tunnel.stderr.on('data', scan);
  tunnel.on('error', e => {
    if (e.code === 'ENOENT') {
      console.log('');
      console.log('cloudflared is not installed, so the game is only on this computer for now.');
      console.log('Install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/');
      console.log('  Windows: winget install --id Cloudflare.cloudflared');
      console.log('  macOS:   brew install cloudflared');
      console.log('then run `npm run host` again.');
      console.log(`Meanwhile, your host link: http://localhost:${g.port}/?host=${hostToken}`);
    } else console.log(`Could not start cloudflared: ${e.message}`);
    tunnel = null;
  });
  tunnel.on('exit', code => {
    if (tunnel) console.log(`The tunnel closed (cloudflared exited with ${code}). The game is still running locally.`);
    tunnel = null;
  });
} catch (e) {
  console.log(`Could not start cloudflared: ${e.message}`);
}

const bye = async () => {
  if (tunnel) { const t = tunnel; tunnel = null; t.kill(); }
  await g.close();
  process.exit(0);
};
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
