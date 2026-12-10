// Treadfire's client: boots the menus, joins the server, and runs the frame
// loop (fixed-step input and prediction, interpolated remote tanks, the chase
// camera, the ranging marker and the HUD).
import * as THREE from 'three';
import { TICK_RATE, DT, SHELL, MODS, TEAMS, TANK, clamp, wrapAngle } from '../shared/constants.js';
import { CLOSE, FLAG, QUICK_CHAT } from '../shared/protocol.js';
import { muzzle, shellAt } from '../shared/ballistics.js';
import { sweep } from '../shared/collision.js';
import { worldFor } from '../shared/world.js';
import { World } from './world.js';
import { Effects } from './effects.js';
import { Shells } from './shells.js';
import { Marker } from './marker.js';
import { Tanks } from './tanks.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { UI } from './ui.js';
import { Net } from './net.js';
import { Predict } from './predict.js';
import { Interp } from './interp.js';
import { installDebug } from './debug.js';
import { Sound } from './audio.js';
import { Touch } from './touch.js';
import { Radar } from './radar.js';
import { Chat } from './chat.js';
import { Settings, HostPanel } from './panels.js';

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
const lerpAngle = (a, b, f) => a + wrapAngle(b - a) * f;

// ---- Renderer, scene, camera ------------------------------------------------
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.3, 900);
camera.rotation.order = 'YXZ';
scene.add(camera);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---- Modules ------------------------------------------------------------------
const world = new World(scene);
const effects = new Effects(scene);
const shells = new Shells(scene, effects);
const marker = new Marker(scene);
const tanks = new Tanks(scene, $('#labels'));
const input = new Input(canvas);
const hud = new Hud();
const ui = new UI();
const net = new Net();
const predict = new Predict();
const interp = new Interp();
const sound = new Sound();
const radar = new Radar($('#radar'));
// Touch controls on phones and tablets (no fine pointer).
const touch = Touch.isTouch ? new Touch(input, {
  onBoard: on => { if (S.playing) hud.showBoard(on, S.meId); },
  onChat: text => { const i = QUICK_CHAT.indexOf(text); if (i >= 0) net.send({ t: 'quick', i }); },
  onMenu: () => pause(),
  onFirstTouch: () => sound.unlock(),
}) : null;
document.body.classList.toggle('touch', !!touch);
const chat = new Chat({
  send: text => net.send({ t: 'chat', text }),
  onOpen: () => { input.keys.clear(); input.fire = false; input.enabled = false; },
  onClose: () => { if (S.playing && !S.paused) input.enabled = true; },
});
const settings = new Settings({ sound, input, touch, setQuality, setFps: on => $('#fps').classList.toggle('hidden', !on) });
const hostPanel = new HostPanel((cmd, arg) => net.send({ t: 'host', cmd, arg }));
setQuality(settings.quality);
$('#fps').classList.toggle('hidden', !settings.fps);

// Low drops the pixel ratio to 1 and the moon's shadows.
function setQuality(q) {
  const low = q === 'low';
  renderer.setPixelRatio(low ? 1 : Math.min(2, devicePixelRatio || 1));
  world.sun.castShadow = !low;
  world.setMotes(!low);
  resize();
}

// Browsers start audio only after a gesture.
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, () => sound.unlock(), { capture: true, passive: true });

// ---- Game state ---------------------------------------------------------------
const S = {
  meId: 0,
  map: null,
  mode: null,
  me: null,            // the server's last `me`
  meRow: null,         // our row from the last snapshot
  bc: null,            // beacon status
  playing: false,      // joined and in the arena
  paused: false,
  manual: false,       // the server runs a manual clock (tests)
  test: false,
  seq: 10,             // input sequence (the server expects s - 2 first)
  acc: 0,
  rate: 1,             // input cadence factor (nudged by the server's queue)
  killer: 0,
  wasAlive: false,
  camYaw: 0,
  camPos: new THREE.Vector3(0, 20, -30),
  fov: 70,
  frames: 0,
  fps: 60,
  lastFrame: performance.now(),
  closeCode: 0,
  pass: params.get('pass') || '',
  host: false,
  retries: 0,
  retryTimer: 0,
  prev: null,          // last frame's predicted state, for the state-change sounds
  late: false,         // the last-30-seconds cue has played
  stung: false,        // the round-end stinger has played
  music: null,
  dryAt: 0,
  bumpAt: 0,
  remPrev: new Map(),  // id -> [x, z, speed01] for the remote engine hum
  dustAcc: new Map(),  // id -> tread dust owed (fractions of a puff)
};

// Is this tank on the other side? (Everyone else in Scrap Brawl.)
function myTeam() { return tanks.roster.get(S.meId)?.team || ''; }
function isEnemy(id) {
  if (id === S.meId) return false;
  const mine = myTeam(), theirs = tanks.roster.get(id)?.team || '';
  return !mine || !theirs || mine !== theirs;
}

// ---- Boot ---------------------------------------------------------------------
async function serverStatus() {
  try {
    const r = await fetch('healthz', { cache: 'no-store' });
    const s = await r.json();
    const { MAPS } = await import('../shared/maps.js');
    const { MODE_NAMES } = await import('../shared/constants.js');
    const n = s.humans;
    ui.serverLine(`${MAPS[s.map]?.name || 'Arena'} · ${MODE_NAMES[s.mode] || ''} · ${n === 0 ? 'nobody here yet' : n === 1 ? '1 player' : `${n} players`}${s.bots ? ` + ${s.bots} bots` : ''}`);
    ui.showTeamPick(s.mode === 'beacon');
    return true;
  } catch {
    ui.serverLine('Server unreachable');
    return false;
  }
}

async function boot() {
  ui.show('loading');
  ui.progress(0.2, 'Warming up the engines');
  // Load each face the title uses (an unused face isn't fetched until it's needed,
  // so fonts.ready alone resolves too early and the title's labels pop in).
  const faces = ['400 16px "Russo One"', '500 16px "Barlow SC"', '700 16px "Barlow SC"'].map(f => document.fonts.load(f));
  let n = 0;
  for (const f of faces) f.then(() => ui.progress(0.2 + 0.4 * (++n / faces.length)));
  try { await Promise.race([Promise.all(faces), new Promise(r => setTimeout(r, 4000))]); } catch { /* fonts optional */ }
  ui.progress(0.6, 'Finding the arena');
  // Compile the arena shaders early so the first frame does not hitch.
  world.load('dustbowl');
  renderer.compile(scene, camera);
  ui.progress(1, 'Ready');
  await serverStatus();
  ui.show('title');
  if (params.has('autojoin')) join(false);
}

// ---- Joining ------------------------------------------------------------------
function hello() {
  const h = ui.hello();
  for (const k of ['test', 'host']) if (params.get(k)) h[k] = params.get(k);
  if (S.pass) h.pass = S.pass;
  return h;
}

function join(fromClick = true) {
  if (fromClick && !touch) input.lock(); // inside the click, so the browser allows it
  if (fromClick && touch) {
    const el = document.documentElement;
    try { el.requestFullscreen?.({ navigationUI: 'hide' })?.then(() => screen.orientation?.lock?.('landscape')).catch(() => {}); } catch { /* not allowed */ }
  }
  ui.joinEnabled(false, 'Joining…');
  net.connect(hello()).then(onWelcome, e => {
    ui.joinEnabled(true);
    onClosed(e.code, true);
  });
}

function onWelcome(w) {
  S.meId = w.id;
  S.manual = !!w.manual;
  S.test = !!w.test;
  S.playing = true;
  S.paused = false;
  S.closeCode = 0;
  S.retries = 0;
  S.me = null;
  S.wasAlive = false;
  S.mode = w.mode;
  loadMap(w.map);
  world.showPads(S.mode === 'beacon');
  ui.joinEnabled(true);
  ui.show(null);
  hud.show(true);
  input.enabled = true;
  S.host = !!w.host;
  $('#hostBtn').classList.toggle('hidden', !S.host);
  if (S.host) hostPanel.set(w.settings, {});
  chat.clear();
  touch?.show(true);
}

function loadMap(map) {
  if (S.map === map) return;
  S.map = map;
  world.load(map);
  predict.setWorld(worldFor(map));
  radar.setMap(world.map, predict.world);
  interp.reset();
  shells.clear();
  effects.clear();
}

function leave() {
  S.playing = false;
  net.close();
  input.enabled = false;
  input.unlock();
  touch?.show(false);
  chat.close();
  hud.show(false);
  shells.clear();
  marker.hideAll();
  tanks.update([], 0);
  serverStatus();
  ui.show('title');
}

const CLOSE_TEXT = {
  [CLOSE.FULL]: ['The arena is full', 'Try again in a minute.'],
  [CLOSE.PASSWORD]: ['This arena needs a password', 'Ask the host for it.'],
  [CLOSE.VERSION]: ['The host updated the game', 'Reload the page to get the new version.'],
  [CLOSE.BAD]: ['The server did not understand us', 'Reload the page and try again.'],
  [CLOSE.KICKED]: ['The host removed you from the arena', 'You can join again in a few minutes.'],
  [CLOSE.IDLE]: ['You were idle for too long', 'Rejoin when you are ready.'],
  [CLOSE.REPLACED]: ['You joined from another tab', 'This tab has been disconnected.'],
  [CLOSE.FLOOD]: ['Too many messages', 'Your connection sent more than the server allows.'],
};

function onClosed(code, beforeWelcome = false) {
  S.playing = false;
  S.closeCode = code;
  input.enabled = false;
  input.unlock();
  touch?.show(false);
  chat.close();
  hud.show(false);
  hud.showRoundEnd(null);
  tanks.update([], 0);
  $('#stamp').classList.remove('show');
  marker.hideAll();
  const known = CLOSE_TEXT[code];
  const [what, detail] = known || ['Lost the connection to the server', beforeWelcome ? 'The server may be down or still starting.' : 'Check your connection, then rejoin.'];
  ui.error(what, detail, code !== CLOSE.REPLACED && code !== CLOSE.KICKED);
  // A dropped line (not a refusal): try again by itself, backing off.
  if (!known && S.retries < 3) autoRetry(detail);
  else if (!known) $('#error .detail').textContent = "Still can't reach it. The host's link may have changed: ask them for it.";
}

function autoRetry(detail) {
  clearInterval(S.retryTimer);
  let left = [3, 8, 20][S.retries++];
  const tick = () => {
    if (ui.current !== 'error') { clearInterval(S.retryTimer); return; }
    if (left <= 0) { clearInterval(S.retryTimer); join(false); return; }
    $('#error .detail').textContent = `${detail} Trying again in ${left} s…`;
    left--;
  };
  tick();
  S.retryTimer = setInterval(tick, 1000);
}

ui.on('join', () => join());
ui.on('resume', () => { if (!touch) input.lock(); resume(); });
ui.on('leave', leave);
ui.on('retry', () => {
  clearInterval(S.retryTimer);
  if (S.closeCode === CLOSE.VERSION) { location.reload(); return; }
  if (S.closeCode === CLOSE.PASSWORD) S.pass = prompt('Arena password') || '';
  join();
});

function pause() {
  if (!S.playing || S.paused) return;
  S.paused = true;
  input.enabled = false;
  input.fire = false;
  input.unlock(); // the menu needs the mouse, however the pause came about
  chat.close();
  touch?.show(false);
  hud.showBoard(false);
  $('#teamBtn').classList.toggle('hidden', S.mode !== 'beacon');
  ui.show('pause');
}
function resume() {
  S.paused = false;
  input.enabled = true;
  touch?.show(true);
  ui.show(null);
}
input.on('unlock', () => { if (!S.test) pause(); });
input.on('board', on => { if (S.playing) hud.showBoard(on, S.meId); });
input.on('mute', () => {
  sound.setMuted(!sound.muted);
  settings.sync();
  hud.notice(sound.muted ? 'Sound off (M)' : 'Sound on');
});
input.on('chat', () => { if (S.playing && !S.paused) chat.show(); });
input.on('arc', high => { sound.play(high ? 'arcUp' : 'arcDown'); touch?.setArc(high); });

// Settings and host screens, opened from the title or the pause menu.
let settingsBack = 'title';
const openSettings = from => { settingsBack = from; settings.sync(); ui.show('settings'); };
$('#setBtn').onclick = () => openSettings('title');
$('#setBtn2').onclick = () => openSettings('pause');
$('#setClose').onclick = () => ui.show(settingsBack);
$('#hostBtn').onclick = () => {
  hostPanel.update(`${S.map}:${S.mode}`, [...tanks.roster.values()].map(r => [r.id, r.name, r.paint, r.team, r.bot]), S.meId);
  ui.show('host');
};
$('#hClose').onclick = () => ui.show('pause');
$('#teamBtn').onclick = () => {
  net.send({ t: 'team', team: myTeam() === 'rust' ? 'teal' : 'rust' });
  if (!touch) input.lock();
  resume();
};
// Self-destruct: hold for 2 s (so it can't happen by accident).
{
  const btn = $('#sdBtn'), bar = btn.querySelector('.fillbar');
  let t0 = 0, raf = 0, done = false;
  const stop = () => { cancelAnimationFrame(raf); t0 = 0; bar.style.width = '0'; };
  const tick = () => {
    const f = Math.min(1, (performance.now() - t0) / 2000);
    bar.style.width = `${f * 100}%`;
    if (f >= 1) { done = true; stop(); net.send({ t: 'selfDestruct' }); sound.play('click'); return; }
    raf = requestAnimationFrame(tick);
  };
  btn.addEventListener('pointerdown', () => { if (!S.playing || !S.me?.alive) return; done = false; t0 = performance.now(); tick(); });
  btn.addEventListener('pointerup', () => {
    if (done) { done = false; if (!touch) input.lock(); resume(); }
    else stop();
  });
  btn.addEventListener('pointerleave', () => { if (!done) stop(); });
  btn.addEventListener('pointercancel', () => { if (!done) stop(); });
}
for (const b of document.querySelectorAll('.screen button')) b.addEventListener('click', () => sound.play('click'));
addEventListener('keydown', e => { if (e.code === 'Escape' && S.playing && S.test) pause(); });

// ---- Messages -----------------------------------------------------------------
net.on('match', m => {
  hud.match = m;
  S.mode = m.mode;
  if (m.map !== S.map) loadMap(m.map);
  world.showPads(S.mode === 'beacon');
  hud.scoreLine(S.meId, m.teamScores);
  S.roundShown = 0;
  hud.showRoundEnd(m, m.tick, S.meId);  // at once: the old results never sit over the countdown
  if (S.host) hostPanel.set(null, { locked: m.locked });
  // The round-end stinger, once per round.
  if (m.phase === 'roundEnd' && m.result && !S.stung && S.playing) {
    S.stung = true;
    const r = m.result;
    const won = r.winner ? r.winner === S.meId : r.team ? r.team === myTeam() : false;
    sound.play(won ? 'roundWon' : 'roundLost');
  }
  if (m.phase !== 'roundEnd') S.stung = false;
  if (m.phase !== 'playing') { S.late = false; sound.pulse(false); }
});

net.on('hostAck', m => hostPanel.set(m.settings, { locked: m.locked, picked: m.picked }));
hud.onBeep = go => sound.play(go ? 'go' : 'count');

net.on('score', m => {
  hud.setRoster(m.p);
  tanks.setRoster(m.p);
  hud.scoreLine(S.meId, m.ts);
  if (!hud.board.classList.contains('hidden')) hud.showBoard(true, S.meId);
});

net.on('notice', m => hud.notice(m.text));
net.on('close', code => onClosed(code));
net.on('error', m => { S.lastError = m.code; });

net.on('snap', m => {
  interp.push(m.k, m.r);
  world.setCrates(m.c);
  S.bc = m.bc;
  S.meRow = m.r.find(r => r[0] === S.meId) || null;
  const me = m.me;
  S.me = me;
  predict.reconcile(me, S.meRow ? S.meRow[9] : -1, S.alpha || 0);
  // Keep the server's input queue short: send a touch slower when it backs up.
  S.rate = me.q > 3 ? 0.97 : me.q < 1 ? 1.03 : 1;
  for (const e of m.ev) onEvent(e);
  for (const e of m.pe) onEvent(e);
  if (me.alive && !S.wasAlive) onSpawn();
  if (!me.alive && S.wasAlive) onDeath();
  S.wasAlive = !!me.alive;
});

function onSpawn() {
  input.resetAim(predict.cur.tYaw);
  S.camYaw = predict.cur.tYaw;
  S.snapCam = true;
  hud.showDeath(false);
  hud.clearDeathTip();
  sound.play('respawn');
}

function onDeath() {
  marker.hideAll();
  hud.readoutAt(null);
}

// The screen angle of a world point relative to the camera's view (0 = ahead).
function screenAngle(x, z) {
  const dx = x - camera.position.x, dz = z - camera.position.z;
  return wrapAngle(S.camYaw - Math.atan2(dx, dz));
}

function onEvent(e) {
  const me = S.meId;
  switch (e.t) {
    case 'shot': {
      shells.onShot(e, me);
      if (e.o !== me && e.i === 0) {
        tanks.views.get(e.o)?.fired();
        sound.play('fireRemote', { pos: e.p });
        radar.onFired(e.o);
        const sp = Math.hypot(...e.v) || 1;
        effects.muzzle(e.p, e.v.map(c => c / sp));
      }
      break;
    }
    case 'bounce': shells.onBounce(e); effects.burst(e.p[0], e.p[1], e.p[2]); sound.play('ricochet', { pos: e.p }); break;
    case 'fizz': shells.onFizz(e); break;
    case 'boom': {
      shells.onBoom(e);
      const big = e.hits && e.hits.length > 0;
      effects.explode(e.p, e.n, e.arc, big);
      const d = camera.position.distanceTo(new THREE.Vector3(e.p[0], e.p[1], e.p[2]));
      effects.shake(Math.max(0, 0.5 - d / 120));
      sound.play('boom', { pos: e.p });
      if (d < 20) sound.duck();
      const mine = e.hits && e.hits.find(h => h[0] === me);
      if (e.o === me) effects.flare(e.p);
      if (e.o === me) radar.onImpact(e.p[0], e.p[2], (S.others || []).filter(o => o.alive && isEnemy(o.id)));
      if (mine) {
        sound.play(predict.cur.shield > 0 ? 'shieldAbsorb' : 'hurt');
        const dx = e.p[0] - predict.cur.x, dz = e.p[2] - predict.cur.z;
        hud.hurt(mine[1], Math.hypot(dx, dz) > 1.5 ? screenAngle(e.p[0], e.p[2]) : null);
        effects.shake(0.25 + mine[1] / 120);
      }
      if (e.o === me && e.hits && e.hits.some(h => h[0] !== me)) sound.play('hitTick');
      if (e.o === me && e.hits) for (const h of e.hits) if (h[0] !== me) popAt(tanks.at(h[0]), `−${Math.round(h[1])}`);
      if (e.o === me && e.hits && e.hits.some(h => h[0] !== me)) hud.toastText(`Hit · ${e.hits.filter(h => h[0] !== me).reduce((a, h) => a + h[1], 0)}`, 1400);
      break;
    }
    case 'kill': {
      hud.onKill(e, me);
      const t = tanks.at(e.v);
      if (t) effects.explode([t.x, t.y + 1, t.z], [0, 1, 0], 'low', true);
      if (e.v === me) { S.killer = e.how === 'selfDestruct' ? -1 : e.k; sound.play('deathBig'); sound.duck(); }
      else {
        if (t) sound.play('death', { pos: [t.x, t.y + 1, t.z] });
        if (e.k === me) {
          hud.toastText(e.lob ? 'Lobbed kill!' : 'Destroyed', 2200); sound.play(e.lob ? 'lobSting' : 'killDing');
          if (S.mode === 'brawl') popAt(t, '+1 scrap', 'score', 3.6);
        }
      }
      break;
    }
    case 'pick': {
      const m = MODS[e.mod];
      if (e.o === me) {
        hud.toastText((touch && m?.toastTouch) || m?.toast || m?.name || 'Mod', 2400);
        sound.play(e.mod === 'repair' ? 'repair' : e.mod === 'nitro' ? 'nitro' : e.mod === 'bulwark' ? 'shieldOn' : 'crate');
      }
      const t = tanks.at(e.o);
      if (t && e.o !== me) sound.play('crate', { pos: [t.x, t.y + 1, t.z], vol: 0.6 });
      if (t) effects.ringBurst(t.x, t.y + 0.5, t.z, MODS[e.mod]?.color || '#FFFFFF', 3);
      break;
    }
    case 'cap': {
      // A team-colored burst over the pad that scored.
      const pad = world.beacons[e.team]?.home, col = TEAMS[e.team]?.color || '#FFFFFF';
      if (pad) { effects.ringBurst(pad[0], 0.3, pad[1], col, 12); effects.ringBurst(pad[0], 2.5, pad[1], col, 7); effects.flare([pad[0], 0, pad[1]]); }
      hud.notice(`${hud.name(e.o)} captured for ${TEAMS[e.team]?.name || e.team}`);
      sound.play(e.team === myTeam() ? 'capOurs' : 'capTheirs');
      break;
    }
    case 'beacon': {
      const team = TEAMS[e.team]?.name || e.team;
      // e.team is the beacon's team: "Ours" is our own beacon.
      const ours = e.team === myTeam() ? 'Ours' : 'Theirs';
      sound.play((e.what === 'taken' ? 'beaconTook' : e.what === 'dropped' ? 'beaconDrop' : 'beaconHome') + ours);
      if (e.what === 'taken') hud.notice(`${hud.name(e.o)} took the ${team} beacon`);
      else if (e.what === 'dropped') hud.notice(`The ${team} beacon was dropped`);
      else hud.notice(`The ${team} beacon is home`);
      break;
    }
    case 'join': if (e.o !== me) hud.notice(`${e.name} joined`); break;
    case 'leave': hud.notice(`${e.name} left`); break;
    case 'away': if (e.o !== me) hud.notice(`${hud.name(e.o)} lost connection`); break;
    case 'team': if (e.o === me) hud.notice(`You are on ${TEAMS[e.team]?.name || e.team}`); break;
    case 'chat': chat.line(hud.name(e.o), e.text, hud.colorOf(e.o)); sound.play('chat'); break;
    case 'nudge': if (e.o === me) hud.notice('Unstuck you'); break;
    case 'rej': shells.onRej(e.cs); break;
    case 'near': hud.toastText(`Near miss · ${Math.round(e.d)} m`, 1400); break;
    default: break;
  }
}

// A number pop over a tank, projected to the screen once.
function popAt(t, text, cls = '', up = 2.6) {
  if (!t) return;
  proj.set(t.x, (t.y || 0) + up, t.z).project(camera);
  if (proj.z >= 1 || Math.abs(proj.x) > 1.1 || Math.abs(proj.y) > 1.1) return;
  hud.pop(text, ((proj.x + 1) / 2) * innerWidth, ((1 - proj.y) / 2) * innerHeight, cls);
}

// Tread dust, Nitro trails and Hop Jet flames, for tanks near the camera.
function frameTreads(dt, states) {
  if (settings.quality === 'low') return;
  for (const t of states) {
    if (!t.alive) continue;
    if (Math.hypot(t.x - camera.position.x, t.z - camera.position.z) > 45) continue;
    const own = t.id === S.meId, fl = t.flags || 0;
    if (own ? predict.cur.mod === 'hop' && !predict.cur.onGround : fl & FLAG.HOP_AIR) effects.jet(t.x, t.y || 0, t.z, t.rot);
    // Dust only on the ground (remote tanks: from the speed frameSounds keeps).
    if (own ? !predict.cur.onGround : fl & FLAG.HOP_AIR) continue;
    const pr = S.remPrev.get(t.id);
    const s01 = own ? clamp(Math.abs(predict.cur.spd) / TANK.speed, 0, 1.6) : pr ? pr[2] : 0;
    if (s01 < 0.25) continue;
    const nitro = own ? predict.cur.mod === 'nitro' : fl & FLAG.NITRO;
    const acc = (S.dustAcc.get(t.id) || 0) + dt * s01 * (nitro ? 16 : 5);
    if (acc >= 1) {
      // Behind the treads, alternating sides.
      const back = -1.3, side = (S.frames & 1) ? 1.5 : -1.5, c = Math.cos(t.rot), s = Math.sin(t.rot);
      effects.dust(t.x + s * back + c * side, t.z + c * back - s * side, nitro ? 1.4 : 0.9, t.y || 0);
    }
    S.dustAcc.set(t.id, acc % 1);
  }
}

// ---- The fixed client step ----------------------------------------------------
function clientStep() {
  input.turret = predict.cur.tYaw;
  const b = input.bits();
  const s = S.seq++;
  const y = Math.round(input.aimYaw * 1e4) / 1e4, d = Math.round(input.aimD * 100) / 100;
  const fired = predict.step({ s, b, y, d });
  // Treads scraping a prop (throttled).
  if (predict.cur.bump && Math.abs(predict.cur.spd) > 3 && performance.now() - S.bumpAt > 600) { S.bumpAt = performance.now(); sound.play('bump'); }
  const live = hud.match?.phase === 'playing';
  net.send({ t: 'in', s, b, y, d, f: fired && live ? 1 : 0 });
  if (fired && live) predictShot(s);
}

// Spawn our own shell(s) now, matched to the server's shot event later.
function predictShot(cs) {
  const fs = predict.fireState;
  const sides = fs.mod === 'twin' ? [-SHELL.twinGap / 2, SHELL.twinGap / 2] : [0];
  const k = net.serverTick();
  sides.forEach((side, i) => {
    const { p, v } = muzzle(fs, fs.charge, side);
    shells.predict(cs, i, p, v, k, fs.arc, fs.mod === 'ricochet' ? 'ricochet' : null);
    if (i === 0) {
      const sp = Math.hypot(...v) || 1;
      effects.muzzle(p, v.map(c => c / sp));
    }
  });
  tanks.views.get(S.meId)?.fired();
  sound.play(fs.mod === 'twin' ? 'twin' : 'fire');
  effects.shake(0.12);
  hud.doneHint('fire');
}

// Advance n client steps by hand (the manual clock), then the server n ticks.
function manualStep(n) {
  for (let i = 0; i < n; i++) clientStep();
  net.send({ t: 'test', cmd: 'tick', args: [n] });
}

// ---- The chase camera ---------------------------------------------------------
const tmpV = new THREE.Vector3();
function placeCamera(focus, dt) {
  const zoom = input.zoom && S.playing;
  S.fov += ((zoom ? 30 : 70) - S.fov) * (1 - Math.exp(-dt * 10));
  if (Math.abs(camera.fov - S.fov) > 0.01) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
  const k = S.snapCam ? 1 : 1 - Math.exp(-dt * 12);
  S.camYaw = lerpAngle(S.camYaw, input.aimYaw, k);
  const yaw = S.camYaw;
  const d = clamp(input.aimD, 12, 187);
  const s = clamp((d - 18) / 169, 0, 1);
  const h = 4.5 + 3.5 * s;
  let back = zoom ? 6 : 10;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  // Pull in when a prop is between the tank and the camera.
  const head = [focus.x, focus.y + 2, focus.z];
  const want = [focus.x - fx * back, focus.y + h, focus.z - fz * back];
  const hit = predict.world ? sweep(predict.world, head, want, null, null) : null;
  if (hit) back = Math.max(2.5, back * hit.f * 0.9);
  const target = tmpV.set(focus.x - fx * back, focus.y + (hit ? Math.max(2.5, h * hit.f) : h), focus.z - fz * back);
  if (S.snapCam) S.camPos.copy(target); else S.camPos.lerp(target, 1 - Math.exp(-dt * 14));
  S.snapCam = false;
  camera.position.copy(S.camPos);
  const f = 0.6 - 0.18 * s;
  const halfFov = (camera.fov * Math.PI) / 360;
  const pitch = Math.atan2(camera.position.y - focus.y, back + d) + Math.atan((1 - 2 * f) * Math.tan(halfFov));
  camera.rotation.set(-pitch, yaw + Math.PI, 0);
  const sh = effects.shakeAmt;
  if (sh > 0) {
    camera.position.x += (Math.random() - 0.5) * sh * 0.5;
    camera.position.y += (Math.random() - 0.5) * sh * 0.4;
    camera.rotation.x += (Math.random() - 0.5) * sh * 0.02;
  }
}

// An attract-mode orbit for the title screen.
function orbitCamera(t) {
  const a = t * 0.05;
  camera.fov = 60; camera.updateProjectionMatrix();
  camera.position.set(Math.sin(a) * 90, 38, Math.cos(a) * 90);
  camera.lookAt(0, 0, 0);
}

// ---- Per-frame sound, radar and touch ----------------------------------------
const tmpP = [0, 0, 0];
// When a shell lands (y = 0) t seconds after launch: the later root.
function landTime(p, v) {
  const g = SHELL.gravity, a = -0.5 * g, b = v[1], c = p[1];
  const disc = b * b - 4 * a * c;
  return disc < 0 ? 0 : (-b - Math.sqrt(disc)) / (2 * a);
}

// First-visit hints ("First-visit hints" in design/GAME_DESIGN.md): one at a
// time, in order, each once per browser. A hint goes when it's been followed
// or after 8 s; on desktop they wait for the pointer lock.
const HINTS = [
  { key: 'range', text: touch ? 'Drag up and down on the right: the ring is where your shell lands' : 'W A S D drives · move the mouse forward and back: the ring is where your shell lands',
    done: h => input.moved - h.moved0 >= 20 },
  { key: 'fire', text: touch ? 'Drag from the round pad, lift to fire' : 'Click to fire' },
  { key: 'lob', text: touch ? 'ARC lobs high, for tanks behind cover' : 'Q lobs high, for tanks behind cover',
    when: () => seen('fire'), done: h => input.arcSwitches > h.arcs0 },
  { key: 'crate', text: 'Drive over crates for mods',
    when: mine => world.crates.some(c => c.on && Math.hypot(c.obj.position.x - mine.x, c.obj.position.z - mine.z) < 30) },
];
const seen = key => !!localStorage.getItem(`tf.hint.${key}`);
let hintNow = null;

function frameHints(mine) {
  if (hintNow && hud.hintKey !== hintNow.key) hintNow = null;  // faded or followed
  const inPlay = mine && S.me?.alive && hud.match?.phase === 'playing';
  if (hintNow && !inPlay) { hud.dropHint(); hintNow = null; return; }
  if (hintNow) { if (hintNow.done?.(hintNow)) hud.doneHint(hintNow.key); return; }
  if (!inPlay || S.paused) return;
  if (!touch && !input.locked && !S.test) return;
  const h = HINTS.find(x => !seen(x.key) && (!x.when || x.when(mine)));
  if (h && hud.showHint(h.key, h.text, 8000)) hintNow = { ...h, moved0: input.moved, arcs0: input.arcSwitches };
}

function frameSounds(dt, mine, others, T) {
  const st = predict.cur, alive = !!mine;
  sound.listener(camera.position.x, camera.position.y, camera.position.z, S.camYaw);
  sound.engine(alive ? clamp(Math.abs(st.spd) / TANK.speed, 0, 1.6) : 0, alive);
  // Remote treads: speed from how far each tank moved since the last frame.
  const rem = [];
  for (const o of others) {
    if (!o.alive) continue;
    const pr = S.remPrev.get(o.id);
    const sp = pr && dt > 0 ? Math.hypot(o.x - pr[0], o.z - pr[1]) / dt / TANK.speed : 0;
    const s01 = pr ? pr[2] + (clamp(sp, 0, 1.6) - pr[2]) * Math.min(1, dt * 6) : 0;
    S.remPrev.set(o.id, [o.x, o.z, s01]);
    rem.push({ id: o.id, x: o.x, y: o.y, z: o.z, speed01: s01 });
  }
  sound.remotes(rem);
  // Incoming shells that will land within 15 m of you in the next 1.2 s whistle.
  const wh = [];
  if (alive) {
    for (const sh of shells.all()) {
      if (sh.own) continue;
      const t = Math.max(0, (T - sh.k) * DT), tl = landTime(sh.p, sh.v);
      const left = tl - t;
      if (left < 0 || left > 1.2) continue;
      shellAt(sh.p, sh.v, tl, tmpP);
      if (Math.hypot(tmpP[0] - mine.x, tmpP[2] - mine.z) > 15) continue;
      shellAt(sh.p, sh.v, t, tmpP);
      wh.push({ key: sh.id, x: tmpP[0], y: tmpP[1], z: tmpP[2], t: left });
    }
  }
  sound.whistles(wh);
  sound.heartbeat(alive && st.hp < 30);
  // Music on the menus and between rounds.
  const phase = hud.match?.phase;
  const music = !S.playing || phase === 'roundEnd';
  if (music !== S.music) { S.music = music; sound.music(music); }
  // The last 30 seconds.
  if (S.playing && phase === 'playing' && hud.match) {
    const left = (hud.match.endsAt - T) / TICK_RATE;
    if (left <= 30 && left > 0 && !S.late) { S.late = true; sound.play('last30'); sound.pulse(true); }
  }
  // State changes of your own tank.
  const pv = S.prev;
  if (alive && pv) {
    if (input.fire && st.reload > 0 && performance.now() - S.dryAt > 700) { S.dryAt = performance.now(); sound.play('reload'); }
    if (st.mod && st.modT < 3 && Math.ceil(st.modT) !== Math.ceil(pv.modT) && pv.mod === st.mod) sound.play('modTick');
    if (pv.mod && !st.mod && pv.mod !== 'repair' && pv.mod !== 'bulwark') sound.play('modEnd');
    if (pv.shield > 0 && st.shield <= 0) sound.play(pv.modT > 0.3 && pv.mod === 'bulwark' ? 'shieldBreak' : 'shieldOff');
    if (pv.onGround && !st.onGround && st.vy > 0) sound.play('hop');
    if (!pv.onGround && st.onGround) { sound.play('land'); if (mine && (pv.mod === 'hop' || st.mod === 'hop')) effects.landRing(mine.x, mine.y || 0, mine.z); }
  }
  S.prev = alive ? { modT: st.modT, mod: st.mod, shield: st.shield, onGround: st.onGround } : null;
}

// Range snap for touch: the distance to the enemy nearest the aim line.
function snapDistance(mine, others) {
  let best = null, bestA = 0.12;
  for (const o of others) {
    if (!o.alive || !isEnemy(o.id) || tanks.los.get(o.id) === false) continue;
    const a = Math.abs(wrapAngle(Math.atan2(o.x - mine.x, o.z - mine.z) - input.aimYaw));
    if (a < bestA) { bestA = a; best = Math.hypot(o.x - mine.x, o.z - mine.z); }
  }
  return best;
}

// ---- The frame loop -----------------------------------------------------------
const proj = new THREE.Vector3();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - S.lastFrame) / 1000);
  S.lastFrame = now;
  S.fps = S.fps * 0.95 + (dt > 0 ? 1 / dt : 60) * 0.05;
  S.frames++;

  if (S.playing && !S.manual) {
    const stepLen = DT / S.rate;
    S.acc += dt;
    let n = 0;
    while (S.acc >= stepLen && n < 6) { S.acc -= stepLen; clientStep(); n++; }
    if (n === 6) S.acc = 0;
    S.alpha = S.acc / stepLen;
  } else S.alpha = 1;

  const T = net.serverTick(now);
  if (S.playing) {
    predict.decay(dt);
    const alive = predict.alive && S.me?.alive;
    const mine = alive ? predict.drawn(S.alpha) : null;
    const others = interp.sample(T - interp.delay * TICK_RATE, S.meId);
    S.others = others;
    const states = others.slice();
    if (mine) states.push({ id: S.meId, ...mine, flags: S.meRow ? S.meRow[8] : FLAG.ALIVE, alive: true });
    else if (S.meRow) {
      const r = S.meRow;
      states.push({ id: S.meId, x: r[1], y: r[2], z: r[3], rot: r[4], tYaw: r[5], pitch: r[6], flags: r[8], alive: false });
    }
    tanks.update(states, dt);
    frameTreads(dt, states);
    world.setBeacons(S.bc, id => tanks.at(id), S.meId);
    const focus = mine || tanks.at(S.meId) || { x: 0, y: 0, z: 0 };
    world.update(dt, focus);
    placeCamera(focus, dt);
    camera.updateMatrixWorld();

    // The ranging marker and its readout.
    if (mine && !S.paused) {
      const st = predict.cur;
      const targets = others.filter(o => o.alive);
      marker.update(predict.world, mine, { charge: st.charge, arc: st.arc, mod: st.mod, aimD: st.aimD }, input.aimYaw, targets, id => tanks.los.get(id) !== false, camera);
      const h = marker.hit;
      if (h) {
        proj.set(h.p[0], h.p[1], h.p[2]).project(camera);
        if (proj.z < 1) hud.readoutAt(((proj.x + 1) / 2) * innerWidth + 22, ((1 - proj.y) / 2) * innerHeight - 10, st, Math.hypot(h.p[0] - mine.x, h.p[2] - mine.z));
        else hud.readoutAt(null);
      } else hud.readoutAt(null);
    } else { marker.hideAll(); hud.readoutAt(null); }

    tanks.labels(camera, innerWidth, innerHeight, S.meId, predict.world);
    hud.update(S.me, S.me ? (S.me.alive ? predict.cur : { ...predict.cur, hp: 0, shield: 0, mod: null }) : null, T, net.rtt);
    hud.setTakeAim(!touch && !S.test && !input.locked && !S.paused);
    if (S.me && !S.me.alive) hud.showDeath(true, S.killer, S.me.respawnIn ?? 0, S.meId);
    if (S.frames % 10 === 0) hud.showRoundEnd(hud.match, T, S.meId);
    hud.centerText(hud.match?.phase === 'waiting' ? 'Waiting for the round to start' : '');

    frameHints(mine);
    frameSounds(dt, mine, others, T);
    const meAt = mine || tanks.at(S.meId);
    const radarTanks = states.map(t => ({ ...t, team: tanks.roster.get(t.id)?.team || '' }));
    radar.draw(dt, meAt ? { x: meAt.x, y: meAt.y, z: meAt.z, rot: meAt.rot } : null, S.camYaw, radarTanks, isEnemy, S.bc, myTeam());
    if (touch) {
      touch.setHop(predict.cur.mod === 'hop' && !!mine);
      touch.update(dt, { snapD: mine ? snapDistance(mine, others) : null });
    }
  } else {
    orbitCamera(now / 1000);
    world.update(dt, { x: 0, z: 0 });
    frameSounds(dt, null, [], T);
  }
  if (settings.fps && S.frames % 15 === 0) $('#fps').textContent = `${Math.round(S.fps)} fps`;
  shells.update(T, net.rtt);
  effects.update(dt);
  renderer.render(scene, camera);
}

installDebug({ S, renderer, effects, net, input, sound, touch, radar, chat, predict, interp, tanks, shells, marker, hud, ui, world, camera, manualStep, worldFor });
boot();
requestAnimationFrame(frame);
