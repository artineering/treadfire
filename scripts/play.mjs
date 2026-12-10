// Play-test driver: opens the game in a headless browser against a running
// server, runs a steps module, and saves screenshots and the console log.
//
// Usage: node scripts/play.mjs <steps.mjs> <outDir> [--url http://localhost:8090/] [--size 1280x720] [--touch]
// The steps module's default export gets { page, shot(name), game(), until(fn, ms), log }.
// Playwright is resolved from the global npm root, so nothing is installed here.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const stepsFile = args.shift();
const outDir = args.shift();
let url = 'http://localhost:8090/';
let size = [1280, 720];
let touch = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url') url = args[++i];
  else if (args[i] === '--size') size = args[++i].split('x').map(Number);
  else if (args[i] === '--touch') touch = true;
}
if (!stepsFile || !outDir) {
  console.error('usage: node scripts/play.mjs <steps.mjs> <outDir> [--url URL] [--size WxH] [--touch]');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const appdataRoot = process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules');
const globalRoot = appdataRoot && fs.existsSync(path.join(appdataRoot, 'playwright'))
  ? appdataRoot
  : execSync('npm root -g').toString().trim();
const require = createRequire(path.join(globalRoot, 'noop.js'));
const { chromium } = require('playwright');

const logLines = [];
const seen = new Map();
const log = (...a) => {
  const s = a.join(' ');
  // Repeated console warnings print once, with a count at the end.
  if (s.startsWith('[console')) { const n = (seen.get(s) || 0) + 1; seen.set(s, n); if (n > 1) return; }
  logLines.push(s); console.log(s);
};
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
let code = 0;
try {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') log(`[console.${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => log(`[pageerror] ${e.message}`));
  page.on('requestfailed', r => log(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));
  const shot = async name => { const f = path.join(outDir, `${name}.png`); await page.screenshot({ path: f }); log(`[shot] ${f}`); return f; };
  const game = () => page.evaluate(() => window.__game?.state);
  const until = async (fn, ms = 10000) => page.waitForFunction(fn, null, { timeout: ms, polling: 100 });
  const steps = (await import(pathToFileURL(path.resolve(stepsFile)).href)).default;
  await page.goto(url);
  await steps({ page, shot, game, until, log, url });
} catch (e) {
  log(`[error] ${e.stack || e}`);
  code = 1;
} finally {
  for (const [s, n] of seen) if (n > 1) log(`[repeated x${n}] ${s.slice(0, 120)}`);
  fs.writeFileSync(path.join(outDir, 'log.txt'), logLines.join('\n'));
  await browser.close();
}
process.exit(code);
