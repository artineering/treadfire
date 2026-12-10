// Render a preview sheet of one or more GLBs: four views each, on a 1 m grid,
// lit like the game (warm sun, sky fill). Used to accept or reject models.
//
// Usage: node scripts/preview.mjs out.png a.glb [b.glb ...] [--yaw deg] [--colliders]
// Playwright is resolved from the global npm root, so nothing is installed here.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const out = args.shift();
const glbs = [];
let yaw = 0;
let wide = false; // --wide: one large front three-quarter view, for lineups
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--yaw') yaw = Number(args[++i]);
  else if (args[i] === '--wide') wide = true;
  else {
    // a.js#previewBig picks a named export from a code model module.
    const [file, exp] = args[i].split('#');
    glbs.push(path.resolve(file) + (exp ? '#' + exp : ''));
  }
}
if (!out || glbs.length === 0) {
  console.error('usage: node scripts/preview.mjs out.png a.glb [b.glb ...] [--yaw deg]');
  process.exit(2);
}

// npm isn't always on the PATH child processes see, so try its usual home first.
const appdataRoot = process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules');
const globalRoot = appdataRoot && fs.existsSync(path.join(appdataRoot, 'playwright'))
  ? appdataRoot
  : execSync('npm root -g').toString().trim();
const require = createRequire(path.join(globalRoot, 'noop.js'));
const { chromium } = require('playwright');

const page_html = `<!doctype html><html><head><style>body{margin:0;background:#222}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"/game/vendor/three.module.js","three/addons/":"/game/vendor/addons/"}}</script>
</head><body><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const files = ${JSON.stringify(glbs.map((g, i) => /\.js(#|$)/.test(g) ? '/' + path.relative(root, g).split(path.sep).join('/') : `/glb/${i}.glb`))};
const yaw = ${yaw} * Math.PI / 180;
const wide = ${wide};
const W = wide ? 1680 : 420, H = wide ? 560 : 320;
const views = wide ? [['wide', 0.3]] : [['front', 0], ['side', Math.PI / 2], ['back', Math.PI], ['3/4', -Math.PI / 4]];
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W * views.length, H * files.length);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);
const info = [];
const loader = new GLTFLoader();
for (let r = 0; r < files.length; r++) {
  let obj;
  if (/\.js(#|$)/.test(files[r])) {
    const [url, exp] = files[r].split('#');
    const mod = await import(url);
    obj = (mod[exp || 'preview'] ?? mod.default)({ THREE }).root;
  } else {
    obj = (await loader.loadAsync(files[r])).scene;
  }
  const scene = new THREE.Scene();
  // Night: dark sky, cool moonlight, dim fill (matches the game's look).
  scene.background = new THREE.Color('#070A14');
  scene.add(new THREE.HemisphereLight('#3A4C80', '#0B0F1C', 1.4));
  const moon = new THREE.DirectionalLight('#B8C8FF', 2.0); moon.position.set(-5, 8, 4); scene.add(moon);
  obj.rotation.y = yaw; scene.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const ext = Math.max(size.x, size.y, size.z);
  const grid = new THREE.GridHelper(Math.ceil(ext * 2 + 2), Math.ceil(ext * 2 + 2), '#2E3E66', '#18223A');
  scene.add(grid);
  // +Z arrow: the game's forward.
  scene.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.02, 0), ext * 0.8, '#FF3D24'));
  let tris = 0; obj.traverse(o => { if (o.isMesh) tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; });
  info.push({ file: String(r), size: [size.x, size.y, size.z].map(v => +v.toFixed(3)), min: box.min.toArray().map(v => +v.toFixed(3)), max: box.max.toArray().map(v => +v.toFixed(3)), tris });
  const cam = new THREE.PerspectiveCamera(35, W / H, 0.01, 1000);
  views.forEach(([name, a], i) => {
    const d = name === 'wide' ? Math.max(size.x * 0.75, size.y * 2.5) : ext * 2.4;
    const el = name === '3/4' ? 0.5 : name === 'wide' ? 0.22 : 0.18;
    cam.position.set(c.x + Math.sin(a) * d * Math.cos(el), c.y + d * Math.sin(el), c.z + Math.cos(a) * d * Math.cos(el));
    cam.lookAt(c);
    const y = (files.length - 1 - r) * H;
    renderer.setViewport(i * W, y, W, H); renderer.setScissor(i * W, y, W, H);
    renderer.render(scene, cam);
  });
}
window.__info = info; window.__done = true;
</script></body></html>`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1680, height: (wide ? 560 : 320) * glbs.length } });
  await page.route('http://preview.local/**', async route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/') return route.fulfill({ body: page_html, contentType: 'text/html' });
    const m = u.pathname.match(/^\/glb\/(\d+)\.glb$/);
    const file = m ? glbs[Number(m[1])] : path.join(root, decodeURIComponent(u.pathname));
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'missing' });
    const type = file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
    return route.fulfill({ body: fs.readFileSync(file), contentType: type });
  });
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto('http://preview.local/');
  await page.waitForFunction(() => window.__done === true, null, { timeout: 60000 });
  await page.locator('canvas').screenshot({ path: out });
  const info = await page.evaluate(() => window.__info);
  for (const i of info) console.log(JSON.stringify({ ...i, file: glbs[Number(i.file.match(/\d+/)[0])] }));
  console.log('wrote', out);
} finally {
  await browser.close();
}
