// Static files from game/ (an allowlist of types, no dotfiles, no path
// tricks), /healthz, and the link-preview tags on the page.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json',
};
const LONG = new Set(['.glb', '.woff2', '.ttf', '.png', '.jpg', '.webp', '.mp3', '.ogg', '.wav']);
const HOST_RE = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;

export function createHttp(root, { stats = () => ({}) } = {}) {
  const base = path.resolve(root);
  const cache = new Map(); // path → { mtime, body, etag }

  const read = file => {
    const st = fs.statSync(file);
    const hit = cache.get(file);
    if (hit && hit.mtime === st.mtimeMs) return hit;
    const body = fs.readFileSync(file);
    const out = { mtime: st.mtimeMs, body, etag: `"${crypto.createHash('sha1').update(body).digest('base64url').slice(0, 16)}"` };
    cache.set(file, out);
    return out;
  };

  return http.createServer((req, res) => {
    const send = (code, body, headers = {}) => {
      res.writeHead(code, { 'X-Content-Type-Options': 'nosniff', ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed', { Allow: 'GET, HEAD' });
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return send(400, 'Bad request'); }
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { return send(400, 'Bad request'); }

    if (p === '/healthz') {
      return send(200, JSON.stringify({ ok: true, ...stats() }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    }
    if (p === '/') p = '/index.html';
    if (p.includes('\0') || p.split('/').some(s => s.startsWith('.'))) return send(404, 'Not found');
    const file = path.resolve(base, '.' + p);
    if (!file.startsWith(base + path.sep)) return send(404, 'Not found');
    const ext = path.extname(file).toLowerCase();
    const type = TYPES[ext];
    if (!type) return send(404, 'Not found');
    let f;
    try { f = read(file); } catch { return send(404, 'Not found'); }

    let body = f.body, etag = f.etag;
    if (ext === '.html') {
      // Link previews need an absolute address; use the Host header only when
      // it looks like a host name.
      const h = req.headers.host || '';
      const origin = HOST_RE.test(h) ? `https://${h}` : '';
      body = Buffer.from(body.toString('utf8').replaceAll('%ORIGIN%', origin));
      etag = `"${f.etag.slice(1, -1)}-${crypto.createHash('sha1').update(origin).digest('base64url').slice(0, 6)}"`;
    }
    const headers = {
      'Content-Type': type, ETag: etag,
      'Cache-Control': LONG.has(ext) ? 'public, max-age=604800' : 'no-cache',
    };
    if (req.headers['if-none-match'] === etag) return send(304, undefined, headers);
    send(200, body, { ...headers, 'Content-Length': body.length });
  });
}
