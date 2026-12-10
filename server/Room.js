// The one match every connected player is in: a fixed 30 Hz simulation of
// tanks, shells, crates and the mode, plus snapshots out to each player.
import { DT, TICK_RATE, TANK, SHELL, MATCH, FROZEN, IN, MOD_IDS, ARCS } from '../game/shared/constants.js';
import { MAPS } from '../game/shared/maps.js';
import { worldFor } from '../game/shared/world.js';
import { applyInput, moveTank, newTank, ME_FIELDS, speedMul } from '../game/shared/physics.js';
import { sweep } from '../game/shared/collision.js';
import { FLAG, packRow, cleanChat, QUICK_CHAT, CLOSE } from '../game/shared/protocol.js';
import { rng } from '../game/shared/rng.js';
import { Nav } from './Nav.js';
import { Shells, distToTank, splashOf } from './Shells.js';
import { Pickups, give } from './Pickups.js';
import { Match, PHASE, MODES } from './Match.js';
import { Player } from './Player.js';
import { Bots } from './Bots.js';
import { OTHER } from './modes/BeaconRun.js';

const navCache = new Map();
export const navFor = id => {
  if (!navCache.has(id)) navCache.set(id, new Nav(worldFor(id)));
  return navCache.get(id);
};

const r2 = v => Math.round(v * 100) / 100;
const r3 = v => Math.round(v * 1000) / 1000;
const NUDGE_TIME = 0.3;

const KICK_BAN_MS = 10 * 60 * 1000; // a kicked player's address is refused for 10 minutes

export class Room {
  constructor({ seed = Date.now() >>> 0, manualClock = false, test = false, hostToken = '', build = '' } = {}) {
    this.seed = seed;
    this.rand = rng(seed);
    this.manualClock = manualClock;
    this.test = test;
    this.hostToken = hostToken;
    this.build = build;
    this.bans = new Map();  // address -> time (ms) a kick stops blocking it
    this.tick = 0;
    this.players = new Map();
    this.nextId = 1;
    this.settings = { bots: true, target: MATCH.defaultTanks, skill: 'auto', hvb: false, password: '' };
    this.events = [];
    this.lastScoreTick = 0;
    this.rosterDirty = true;
    this.tickTimes = [];
    this.bytesOut = 0;
    this.shells = new Shells(this);
    this.match = new Match(this);
    this.bots = new Bots(this);
    this.load(...this.match.current);
  }

  // ---- Map and phases ------------------------------------------------------

  load(mapId, modeId) {
    this.current = [mapId, modeId];
    this.map = MAPS[mapId];
    this.world = worldFor(mapId);
    this.nav = navFor(mapId);
    this.pickups = new Pickups(this, this.map);
    this.shells.clear();
    this.mode = new MODES[modeId](this);
    for (const pl of this.players.values()) {
      pl.stats = Player.freshStats();
      pl.alive = false;
      pl.spawned = false;
      pl.tank = newTank();
      pl.queue.reset();
      if (this.mode.teams) pl.team = pl.bot ? pl.team : this.match.teamFor(pl, pl.teamPick);
    }
    this.bots.rebalance();
    this.rosterDirty = true;
  }

  onPhase(phase) {
    if (phase === PHASE.COUNTDOWN) {
      for (const pl of this.players.values()) if (!pl.gone) this.spawn(pl);
    } else if (phase === PHASE.PLAYING) {
      for (const pl of this.players.values()) if (pl.alive && pl.tank.frozen === FROZEN.COUNTDOWN) pl.tank.frozen = FROZEN.NONE;
    } else if (phase === PHASE.ROUND_END) {
      for (const pl of this.players.values()) { pl.tank.frozen = FROZEN.ROUND_END; pl.tank.spd = 0; }
      this.shells.clear();
    }
    this.sendMatch();
    this.rosterDirty = true;
  }

  humans() { return [...this.players.values()].filter(p => p.human && !p.gone); }

  aliveTanks() {
    const out = [];
    for (const pl of this.players.values()) if (pl.alive) out.push(pl.tank);
    return out;
  }

  // ---- Spawning --------------------------------------------------------------

  // The spawn point farthest from any enemy tank.
  pickSpawn(pl) {
    const list = this.mode.spawnsFor(pl);
    const foes = [...this.players.values()].filter(p => p.alive && p !== pl && this.mode.enemies(pl, p));
    let best = null, bd = -1;
    for (const s of list) {
      let d = Infinity;
      for (const f of foes) d = Math.min(d, (f.tank.x - s[0]) ** 2 + (f.tank.z - s[1]) ** 2);
      // Never on top of another tank.
      for (const p of this.players.values()) if (p.alive && p !== pl && (p.tank.x - s[0]) ** 2 + (p.tank.z - s[1]) ** 2 < 25) d = -0.5;
      d += this.rand() * 0.01; // break ties
      if (d > bd) { bd = d; best = s; }
    }
    return best || list[0];
  }

  spawn(pl, at = null) {
    const [x, z, rot] = at || this.pickSpawn(pl);
    const keepAim = pl.tank;
    pl.tank = newTank(x, z, rot);
    pl.tank.arc = keepAim.arc;
    pl.tank.aimD = keepAim.aimD;
    pl.alive = true;
    pl.spawned = true;
    pl.spawnId++;
    pl.respawnAt = -1;
    pl.spawnShield = MATCH.spawnShield;
    pl.stuck = { held: 0, ax: x, az: z, bump: 0 };
    pl.nudge = null;
    const phase = this.match.phase;
    if (phase === PHASE.COUNTDOWN) pl.tank.frozen = FROZEN.COUNTDOWN;
    else if (phase === PHASE.ROUND_END) pl.tank.frozen = FROZEN.ROUND_END;
    if (pl.bot) pl.bot.onSpawn();
  }

  // ---- Damage --------------------------------------------------------------

  explode(s, hit) {
    const owner = s.owner, p = hit.p, arc = splashOf(s.arc);
    const hits = [];
    const direct = hit.kind === 'tank' ? hit.tank : null;
    // Line-of-sight start: just off the surface the shell hit.
    const o = [p[0] + hit.n[0] * 0.3, Math.max(0.3, p[1] + hit.n[1] * 0.3), p[2] + hit.n[2] * 0.3];
    for (const pl of [...this.players.values()]) {
      if (!pl.alive) continue;
      const t = pl.tank;
      let dmg = 0;
      if (t === direct) {
        dmg = SHELL.direct;
        if (pl !== owner) owner.stats.direct++;
      } else {
        const d = distToTank(t, p[0], p[1], p[2]);
        if (d >= arc.radius) continue;
        if (d > 0 && sweep(this.world, o, [t.x, t.y + 0.8, t.z], null, null)) continue; // behind cover
        dmg = arc.splash * (1 - d / arc.radius);
      }
      if (pl === owner) dmg *= 0.5;
      else if (!this.mode.enemies(owner, pl)) continue; // no team damage
      const done = this.damage(pl, dmg, owner, s);
      if (done > 0) hits.push([pl.id, Math.round(done)]);
    }
    const ev = { t: 'boom', id: s.id, o: owner.id, p: p.map(r2), n: hit.n.map(r3), kind: hit.kind, arc: s.arc, hits };
    this.event(ev);
    // To the shooter only: the distance to the nearest enemy within 10 m,
    // when the shell hit no one but the shooter (a hit isn't a near miss).
    const hitSomeone = hits.some(h => h[0] !== owner.id);
    let near = Infinity;
    for (const pl of this.players.values()) {
      if (!pl.alive || !this.mode.enemies(owner, pl)) continue;
      near = Math.min(near, Math.hypot(pl.tank.x - p[0], pl.tank.z - p[2]));
    }
    if (near < 10 && !hitSomeone && owner.human) owner.events.push({ t: 'near', id: s.id, d: r2(near) });
  }

  // Apply damage; returns the damage dealt (after shields).
  damage(pl, dmg, src, shell) {
    if (!pl.alive || dmg <= 0) return 0;
    if (pl.spawnShield > 0) return 0;
    const t = pl.tank;
    if (t.shield > 0) {
      const a = Math.min(t.shield, dmg);
      t.shield -= a;
      dmg -= a;
      if (t.shield <= 0 && t.mod === 'bulwark') { t.mod = null; t.modT = 0; t.shield = 0; }
      if (dmg <= 0) return a;
    }
    t.hp -= dmg;
    if (t.hp <= 0) {
      t.hp = 0;
      this.kill(pl, src, shell);
    }
    return dmg;
  }

  kill(victim, killer, shell = null, how = 'shell') {
    if (!victim.alive) return;
    victim.stats.deaths++;
    if (killer && killer !== victim) killer.stats.kills++;
    let lob = false;
    if (shell && killer && killer !== victim) {
      lob = shell.arc === 'high' || shell.flight > 2;
      // A lob's length: from the muzzle to the wreck, along the ground.
      if (lob) killer.stats.bestLob = Math.max(killer.stats.bestLob, Math.hypot(victim.tank.x - shell.launch[0], victim.tank.z - shell.launch[2]));
    }
    if (how !== 'selfDestruct') this.mode.onKill(killer, victim);
    this.mode.onDeath(victim);
    victim.killer = killer ? killer.id : 0;
    victim.wreck(this.tick, MATCH.respawn * TICK_RATE);
    this.event({ t: 'kill', v: victim.id, k: killer ? killer.id : 0, lob, how });
    this.rosterDirty = true;
  }

  // ---- The tick --------------------------------------------------------------

  step() {
    const t0 = performance.now();
    this.tick++;
    const phase = this.match.phase;
    if (phase === PHASE.WAITING) { this.flush(); return; }
    this.match.step();
    this.bots.think();
    const live = this.match.phase === PHASE.PLAYING;
    for (const pl of this.players.values()) {
      if (pl.gone) continue;
      const inp = pl.bot ? pl.bot.input : pl.queue.next();
      if (pl.human && inp.s >= 0 && (inp.b !== pl.lastBits || inp.y !== pl.lastAim)) {
        pl.lastInputTick = this.tick;
        pl.lastBits = inp.b;
        pl.lastAim = inp.y;
      }
      if (!pl.alive) {
        if (inp.cs >= 0 && inp.f) pl.events.push({ t: 'rej', cs: inp.cs });
        continue;
      }
      const t = pl.tank;
      const fired = applyInput(t, inp);
      if (fired && live) {
        pl.spawnShield = 0;
        const ff = this.manualClock || pl.bot ? 0 : Math.min(SHELL.maxFastForward, pl.rtt / 2);
        this.shells.fire(pl, inp.cs, ff);
      } else if (inp.cs >= 0 && inp.f) {
        pl.events.push({ t: 'rej', cs: inp.cs });
      }
      if (pl.nudge) this.stepNudge(pl);
      else moveTank(t, this.world);
      pl.spawnShield = Math.max(0, pl.spawnShield - DT);
      this.watchStuck(pl, inp);
    }
    this.separate();
    this.shells.step();
    if (live) {
      this.pickups.step();
      this.mode.step();
    }
    for (const pl of this.players.values()) {
      if (!pl.alive && !pl.gone && pl.respawnAt >= 0 && this.tick >= pl.respawnAt && (live || this.match.phase === PHASE.COUNTDOWN)) this.spawn(pl);
    }
    this.housekeep();
    this.flush();
    this.tickTimes.push(performance.now() - t0);
    if (this.tickTimes.length > 300) this.tickTimes.shift();
  }

  // Push overlapping tanks apart (circles of 2.1 m), half each.
  separate() {
    const ts = [...this.players.values()].filter(p => p.alive && !p.nudge).map(p => p.tank);
    const min = TANK.radius * 2;
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i], b = ts[j];
      if (Math.abs(a.y - b.y) > 1.5) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2) || 0.001, push = (min - d) / 2;
      const nx = d2 ? dx / d : 1, nz = d2 ? dz / d : 0;
      a.x -= nx * push; a.z -= nz * push;
      b.x += nx * push; b.z += nz * push;
    }
  }

  // The unstick nudge: throttle held 4 s, moved under 1 m, touching a
  // collider → glide to the nearest free nav cell over 0.3 s.
  watchStuck(pl, inp) {
    const t = pl.tank, st = pl.stuck;
    if (t.frozen !== FROZEN.NONE || pl.nudge) return;
    if (t.bump) st.bump = this.tick;
    const throttle = inp.b & (IN.FWD | IN.BACK);
    if (!throttle || Math.hypot(t.x - st.ax, t.z - st.az) >= 1) {
      st.held = 0; st.ax = t.x; st.az = t.z;
      return;
    }
    st.held += DT;
    if (st.held < 4 || this.tick - st.bump > 15) return;
    const cell = this.nav.nearestFree(t.x, t.z, 30);
    st.held = 0;
    if (cell < 0) return;
    const [tx, tz] = this.nav.center(cell);
    if (Math.hypot(tx - t.x, tz - t.z) < 0.3) return;
    pl.nudge = { t: 0, fx: t.x, fz: t.z, tx, tz };
    t.frozen = FROZEN.NUDGE;
    t.spd = 0;
    this.event({ t: 'nudge', o: pl.id });
  }

  stepNudge(pl) {
    const n = pl.nudge, t = pl.tank;
    n.t += DT;
    const f = Math.min(1, n.t / NUDGE_TIME), e = f * f * (3 - 2 * f);
    t.x = n.fx + (n.tx - n.fx) * e;
    t.z = n.fz + (n.tz - n.fz) * e;
    t.y = 0; t.vy = 0; t.onGround = true;
    if (f >= 1) {
      pl.nudge = null;
      t.frozen = FROZEN.NONE;
      pl.stuck = { held: 0, ax: t.x, az: t.z, bump: 0 };
    }
  }

  // Resume grace, idle kicks, bot balance and the 1 Hz score message.
  housekeep() {
    const now = Date.now();
    for (const pl of [...this.players.values()]) {
      if (pl.gone && now - pl.goneAt > MATCH.resumeGrace * 1000) this.remove(pl);
    }
    if (!this.manualClock && this.tick % TICK_RATE === 0) {
      for (const pl of this.players.values()) {
        if (pl.human && pl.connected && !pl.test && this.tick - pl.lastInputTick > MATCH.idleKick * TICK_RATE) {
          pl.send({ t: 'error', code: 'idle' });
          pl.ws.close(CLOSE.IDLE, 'idle');
        }
      }
    }
    if (this.tick % 15 === 0) this.bots.rebalance();
    if (this.rosterDirty || this.tick - this.lastScoreTick >= TICK_RATE) this.sendScore();
  }

  event(e) { this.events.push(e); }

  broadcast(obj) {
    const str = JSON.stringify(obj);
    for (const pl of this.players.values()) if (pl.connected) { pl.sendRaw(str); this.bytesOut += str.length; }
  }

  sendMatch(to = null) {
    const info = this.match.info();
    if (to) to.send(info); else this.broadcast(info);
  }

  sendScore() {
    this.lastScoreTick = this.tick;
    this.rosterDirty = false;
    const p = [...this.players.values()].map(pl => [
      pl.id, pl.name, pl.paint, (this.mode.teams && pl.team) || '', pl.bot ? 1 : 0, pl.stats.score, pl.stats.kills, pl.stats.deaths,
      pl.stats.caps, pl.bot ? 0 : Math.round(pl.rtt * 1000), pl.gone ? 1 : 0,
    ]);
    this.broadcast({ t: 'score', p, ts: this.mode.teams ? { ...this.mode.score } : null, k: this.tick });
  }

  snapInterval() { return this.players.size > 8 ? 2 : 1; }

  // Send snapshots when due (every tick, or every other above 8 players).
  // `force` sends one regardless (the last tick of a manual `tick n`).
  flush(force = false) {
    if (!force && this.tick % this.snapInterval() !== 0) return;
    const rows = [];
    for (const pl of this.players.values()) {
      if (!pl.spawned || pl.gone) continue;
      const t = pl.tank;
      let f = 0;
      if (pl.alive) f |= FLAG.ALIVE;
      if (pl.spawnShield > 0) f |= FLAG.SHIELD;
      if (t.carrying) f |= FLAG.CARRY;
      if (!t.onGround) f |= FLAG.HOP_AIR;
      if (t.shield > 0) f |= FLAG.BULWARK;
      if (t.mod === 'nitro') f |= FLAG.NITRO;
      if (t.mod === 'twin') f |= FLAG.TWIN;
      rows.push(packRow(pl.id, t, f, pl.spawnId));
    }
    const head = `{"t":"snap","k":${this.tick},"r":${JSON.stringify(rows)},"c":${this.pickups.mask(this.tick)},"bc":${JSON.stringify(this.mode.status())},"ev":${JSON.stringify(this.events)}`;
    this.events = [];
    for (const pl of this.players.values()) {
      if (!pl.connected) { pl.events.length = 0; continue; }
      const t = pl.tank;
      const me = { id: pl.id, ack: pl.queue.ack, q: pl.queue.size, alive: pl.alive ? 1 : 0, ss: r3(pl.spawnShield), sm: speedMul(t) };
      for (const k of ME_FIELDS) me[k] = t[k];
      if (!pl.alive && pl.respawnAt >= 0) me.respawnIn = r2(Math.max(0, (pl.respawnAt - this.tick) / TICK_RATE));
      if (pl.nudge) me.nudge = 1;
      const str = `${head},"me":${JSON.stringify(me)},"pe":${JSON.stringify(pl.events)}}`;
      pl.events.length = 0;
      pl.sendRaw(str);
      this.bytesOut += str.length;
    }
  }

  // ---- Joining and leaving ---------------------------------------------------

  // A human's hello. Returns the player, or an error code string.
  join(ws, m, { host = false, test = false, ip = '' } = {}) {
    // Resume a held slot.
    if (m.token) {
      const old = [...this.players.values()].find(p => p.human && p.token === m.token);
      if (old) {
        if (old.ws && !old.gone && old.ws !== ws) { try { old.ws.close(CLOSE.REPLACED, 'replaced'); } catch { /* closed */ } }
        old.ws = ws;
        old.gone = false;
        old.queue.reset();
        old.lastInputTick = this.tick;
        old.host = old.host || host;
        old.test = old.test || test;
        this.welcome(old, true);
        if (this.match.phase === PHASE.WAITING) {
          // Everyone had gone, so the room idled: bring the bots back and start again.
          this.bots.rebalance();
          this.match.begin(this.match.current);
        } else if (!old.alive && old.respawnAt < 0 && this.match.phase !== PHASE.ROUND_END) old.respawnAt = this.tick;
        this.rosterDirty = true;
        return old;
      }
    }
    // A kicked player stays out for a while (the host never is).
    if (!host && ip && (this.bans.get(ip) || 0) > Date.now()) return 'kicked';
    if (this.settings.password && !host && m.pass !== this.settings.password) return 'password';
    const humans = this.humans().length;
    if (humans >= MATCH.maxTanks) return 'full';
    const pl = new Player({
      id: this.nextId++, name: m.name, paint: m.paint ?? 0, ws, tick: this.tick,
      token: randomToken(), depth: this.manualClock ? 0 : 2,
    });
    pl.host = host;
    pl.test = test;
    pl.ip = ip;
    pl.teamPick = m.team || 'auto';
    if (this.mode.teams) pl.team = this.match.teamFor(pl, pl.teamPick);
    this.players.set(pl.id, pl);
    this.match.noteJoin(pl);
    this.bots.rebalance();
    const wasWaiting = this.match.phase === PHASE.WAITING;
    this.welcome(pl, false);
    if (wasWaiting) this.match.begin(this.match.current);
    else if (this.match.phase === PHASE.PLAYING || this.match.phase === PHASE.COUNTDOWN) this.spawn(pl);
    this.event({ t: 'join', o: pl.id, name: pl.name });
    this.rosterDirty = true;
    return pl;
  }

  welcome(pl, resumed) {
    pl.send({
      t: 'welcome', id: pl.id, token: pl.token, map: this.current[0], mode: this.current[1], tick: this.tick,
      host: pl.host, test: pl.test, manual: this.manualClock, build: this.build, resumed,
      settings: pl.host ? { ...this.settings } : null,
    });
    this.sendMatch(pl);
    this.rosterDirty = true;
  }

  // A socket closed: hold the slot for the resume grace.
  disconnect(pl, ws) {
    if (pl.ws !== ws) return; // replaced by a newer socket
    pl.gone = true;
    pl.goneAt = Date.now();
    if (pl.alive) {
      this.mode.onDeath(pl);
      pl.alive = false;
      pl.respawnAt = -1;
    }
    this.event({ t: 'away', o: pl.id });
    this.rosterDirty = true;
    if (!this.humans().length) this.empty();
  }

  remove(pl) {
    if (!this.players.has(pl.id)) return;
    this.mode.onDeath(pl);
    this.players.delete(pl.id);
    this.event({ t: 'leave', o: pl.id, name: pl.name });
    this.rosterDirty = true;
    this.bots.rebalance();
  }

  empty() {
    // Everyone has gone: drop the bots and idle until someone joins.
    for (const pl of [...this.players.values()]) if (pl.bot) this.players.delete(pl.id);
    this.shells.clear();
    this.match.idle();
  }

  // ---- Messages from a player ------------------------------------------------

  onMessage(pl, m) {
    switch (m.t) {
      case 'in':
        pl.queue.push(m);
        break;
      case 'ping':
        pl.send({ t: 'pong', c: m.c, k: this.tick });
        break;
      case 'chat': {
        const now = Date.now();
        const text = cleanChat(m.text);
        if (!text || now - pl.chatAt < 1000) break;
        pl.chatAt = now;
        this.event({ t: 'chat', o: pl.id, text });
        break;
      }
      case 'quick': {
        const now = Date.now();
        if (now - pl.chatAt < 1000) break;
        pl.chatAt = now;
        this.event({ t: 'chat', o: pl.id, text: QUICK_CHAT[m.i], quick: 1 });
        break;
      }
      case 'team': this.switchTeam(pl, m.team); break;
      case 'selfDestruct':
        if (pl.alive && this.match.phase === PHASE.PLAYING) this.kill(pl, pl, null, 'selfDestruct');
        break;
      case 'pause': pl.paused = m.on; break;
      case 'host': if (pl.host) this.hostCommand(pl, m.cmd, m.arg); break;
      case 'test': if (pl.test && pl.host && this.test) this.testCommand(pl, m); break;
      default: break;
    }
  }

  switchTeam(pl, team) {
    if (!this.mode.teams || pl.team === team || this.settings.hvb) return;
    if (pl.lastTeamSwitchRound === this.match.round) { pl.send({ t: 'notice', text: 'You can switch team once a round' }); return; }
    if (this.match.teamFor(pl, team) !== team) { pl.send({ t: 'notice', text: 'That team is full' }); return; }
    pl.lastTeamSwitchRound = this.match.round;
    pl.teamPick = team;
    this.mode.onDeath(pl);
    pl.team = team;
    if (pl.alive) this.spawn(pl); // no death counted
    this.bots.rebalance();
    this.rosterDirty = true;
    this.event({ t: 'team', o: pl.id, team });
  }

  hostCommand(pl, cmd, arg) {
    const s = this.settings;
    const pick = typeof arg === 'string' && arg.includes(':') ? arg.split(':') : null;
    // Own keys only: "constructor:brawl" must not pass for a map.
    const valid = pick && Object.hasOwn(MAPS, pick[0]) && Object.hasOwn(MODES, pick[1]);
    switch (cmd) {
      case 'next': this.match.nextPick = valid ? pick : null; break;
      case 'lock': this.match.locked = valid ? pick : null; break;
      case 'restart': this.match.begin(this.current); break;
      case 'bots': s.bots = !!arg; break;
      case 'botCount': if (Number.isFinite(+arg)) s.target = Math.max(2, Math.min(MATCH.maxTanks, Math.round(+arg))); break;
      case 'botSkill': if (['auto', 'easy', 'medium', 'hard'].includes(arg)) s.skill = arg; break;
      case 'hvb':
        s.hvb = !!arg;
        if (this.mode.teams) {
          for (const p of this.players.values()) if (p.human) { this.mode.onDeath(p); p.team = this.match.teamFor(p, p.teamPick); }
        }
        break;
      case 'kick': {
        const v = this.players.get(+arg);
        if (v && v !== pl) {
          if (v.human) {
            if (v.ip && !v.host) this.bans.set(v.ip, Date.now() + KICK_BAN_MS);
            v.send({ t: 'error', code: 'kicked' });
            v.ws?.close(CLOSE.KICKED, 'kicked');
            this.remove(v);
          } else this.players.delete(v.id);
        }
        break;
      }
      case 'password': s.password = typeof arg === 'string' ? arg.slice(0, 32) : ''; break;
      default: return;
    }
    this.bots.rebalance();
    this.rosterDirty = true;
    this.sendMatch();
    pl.send({ t: 'hostAck', cmd, settings: { ...s }, next: this.match.upcoming(), picked: this.match.nextPick, locked: this.match.locked });
  }

  // Test-only commands (TREADFIRE_TEST=1 and the host token).
  testCommand(pl, m) {
    const a = m.args || [];
    const target = id => (id ? this.players.get(+id) : pl) || pl;
    let reply = {};
    switch (m.cmd) {
      case 'tick': this.advance(Math.max(1, Math.min(300, a[0] | 0 || 1))); break;
      case 'spawnAt': {
        const p = target(a[3]);
        this.spawn(p, [+a[0] || 0, +a[1] || 0, +a[2] || 0]);
        if (this.match.phase === PHASE.PLAYING) p.tank.frozen = FROZEN.NONE;
        p.spawnShield = 0;
        break;
      }
      case 'giveMod': if (MOD_IDS.includes(a[0])) give(target(a[1]).tank, a[0]); break;
      case 'setPhase': {
        if (a[0] === 'playing') this.match.setPhase(PHASE.PLAYING, this.mode.time);
        else if (a[0] === 'countdown') this.match.setPhase(PHASE.COUNTDOWN, MATCH.countdown);
        else if (a[0] === 'roundEnd') this.match.finish({ winner: null, text: 'Draw' });
        break;
      }
      case 'addBot': {
        // args: team?, skill?, x?, z?, rot?, hold? (a held bot sits still)
        const b = this.bots.add(a[0] === 'rust' || a[0] === 'teal' ? a[0] : null, a[1] || null);
        if (b && a.length >= 4) {
          this.spawn(b, [+a[2], +a[3], +a[4] || 0]);
          b.spawnShield = 0;
          if (this.match.phase === PHASE.PLAYING) b.tank.frozen = FROZEN.NONE;
        }
        if (b) { b.bot.hold = !!a[5]; b.pinned = true; }
        reply = { bot: b ? b.id : 0 };
        break;
      }
      case 'endRound': this.match.finish(this.mode.result(true) || { winner: null, text: 'Draw' }); break;
      case 'setHp': { const p = target(a[1]); if (p.alive) p.tank.hp = Math.max(1, Math.min(TANK.maxHp, +a[0] || 1)); break; }
      case 'clearBots':
        this.settings.bots = false;
        for (const p of [...this.players.values()]) if (p.bot) this.players.delete(p.id);
        this.rosterDirty = true;
        break;
      case 'setTimer': this.match.endsAt = this.tick + Math.round((+a[0] || 0) * TICK_RATE); this.sendMatch(); break;
      default: break;
    }
    pl.send({ t: 'testAck', id: m.id ?? 0, cmd: m.cmd, tick: this.tick, ...reply });
  }

  // Advance n ticks (manual clock), with a snapshot after the last one.
  advance(n) {
    for (let i = 0; i < n; i++) this.step();
    if (this.tick % this.snapInterval() !== 0 || this.match.phase === PHASE.WAITING) this.flush(true);
  }

  // ---- The clock -------------------------------------------------------------

  start() {
    if (this.manualClock || this.timer) return;
    let last = performance.now(), acc = 0;
    const ms = DT * 1000;
    this.tickErrors = 0;
    const loop = () => {
      const now = performance.now();
      acc += Math.min(250, now - last);
      last = now;
      let n = 0;
      while (acc >= ms && n < 8) {
        // One bad tick must never take every game down with it.
        try { this.step(); } catch (e) {
          if (this.tickErrors++ % 300 === 0) console.error(`tick ${this.tick} failed:`, e);
        }
        acc -= ms; n++;
      }
      if (n >= 8) acc = 0;
      this.timer = setTimeout(loop, Math.max(1, ms - acc - 1));
    };
    this.timer = setTimeout(loop, ms);
  }

  stop() { clearTimeout(this.timer); this.timer = null; }

  stats() {
    const ts = [...this.tickTimes].sort((a, b) => a - b);
    return {
      tick: this.tick, phase: this.match.phase, map: this.current[0], mode: this.current[1],
      humans: this.humans().length, bots: [...this.players.values()].filter(p => p.bot).length,
      tickP99: ts.length ? ts[Math.floor(ts.length * 0.99)] : 0,
    };
  }
}

export function randomToken() {
  const a = new Uint8Array(16);
  globalThis.crypto.getRandomValues(a);
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}
