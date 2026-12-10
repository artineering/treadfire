// Server-side bots. They fill the room to the host's target tank count and
// play through the same applyInput as humans: each tick a bot's brain writes
// one input {b, y, d}.
import { TICK_RATE, IN, ARCS, MATCH, FROZEN, PAINTS, TANK, wrapAngle } from '../game/shared/constants.js';
import { solve, muzzle, shellAt } from '../game/shared/ballistics.js';
import { sweep } from '../game/shared/collision.js';
import { Player } from './Player.js';
import { OTHER } from './modes/BeaconRun.js';

const NAMES = ['Rivet', 'Sprocket', 'Gasket', 'Dynamo', 'Ratchet', 'Piston', 'Grommet', 'Lugnut', 'Crank', 'Flywheel', 'Tappet', 'Cotter', 'Spanner', 'Bushing'];

// Skill table ("Bots" in design/GAME_DESIGN.md).
export const SKILL = {
  easy: { cadence: 3, miss: [8, 14], lead: 0.5, react: 0.8, stale: 0 },
  medium: { cadence: 2, miss: [5, 8], lead: 1, react: 0.5, stale: 0.25 },
  hard: { cadence: 0.9, miss: [1.5, 4], lead: 1, react: 0.3, stale: 0 },
};

const SIGHT = 150;          // how far a bot looks for targets
const THINK = 15;           // ticks between decisions (2 Hz)
const MAX_REPLANS = 2;      // path searches per tick, across all bots
const STEP_UP = 60;         // seconds of play before Auto steps a lone human up to Medium

const NEUTRAL = { b: 0, y: NaN, d: NaN, s: -1, cs: -1, f: 0 };

export class Bots {
  constructor(room) {
    this.room = room;
    this.replans = 0;
  }

  skillNow() {
    const s = this.room.settings.skill;
    if (s !== 'auto') return s;
    const humans = this.room.humans();
    if (humans.length > 1) return 'medium';
    // A lone human starts against Easy, and meets Medium once the round has run a
    // minute or they're 3 kills ahead.
    const m = this.room.match, h = humans[0];
    const long = m.phase === 'playing' && this.room.tick - m.playingSince > STEP_UP * TICK_RATE;
    const ahead = h && h.stats.kills - h.stats.deaths >= 3;
    return long || ahead ? 'medium' : 'easy';
  }

  list() { return [...this.room.players.values()].filter(p => p.bot); }

  add(team = null, skill = null) {
    const room = this.room;
    if (room.players.size >= MATCH.maxTanks) return null;
    const used = new Set(this.list().map(b => b.name));
    const name = NAMES.find(n => !used.has(n)) || `Bot ${room.nextId}`;
    const pl = new Player({ id: room.nextId++, name, paint: room.rand() * PAINTS.length | 0, team, tick: room.tick });
    pl.bot = new Brain(room, pl, skill);
    room.players.set(pl.id, pl);
    const ph = room.match.phase;
    if (ph === 'playing' || ph === 'countdown') room.spawn(pl);
    room.rosterDirty = true;
    return pl;
  }

  removeBot(pl) {
    this.room.mode.onDeath(pl);
    this.room.players.delete(pl.id);
    this.room.rosterDirty = true;
  }

  // Add or remove bots so the room has the right count (and, in Beacon Run,
  // equal teams).
  rebalance() {
    const room = this.room, s = room.settings;
    if (room.match.phase === 'waiting') return;
    const humans = [...room.players.values()].filter(p => p.human);
    const H = humans.length;
    // Bots placed by a test command are pinned: the fill leaves them alone.
    const bots = this.list().filter(b => !b.pinned).sort((a, b) => a.id - b.id);
    const want = { rust: 0, teal: 0, none: 0 };
    if (s.bots) {
      if (room.mode.teams) {
        const hr = humans.filter(p => p.team === 'rust').length, ht = H - hr;
        if (s.hvb) want.teal = Math.max(0, Math.min(MATCH.maxTanks - H, H + 1));
        else {
          let n = Math.max(Math.ceil(s.target / 2), hr, ht);
          while (n * 2 > MATCH.maxTanks && n > Math.max(hr, ht)) n--;
          want.rust = Math.max(0, n - hr);
          want.teal = Math.max(0, n - ht);
        }
      } else want.none = Math.max(0, Math.min(MATCH.maxTanks - H, s.target - H));
    }
    const key = p => (room.mode.teams ? p.team : 'none');
    const keep = { rust: [], teal: [], none: [] }, spare = [];
    for (const b of bots) {
      const k = key(b);
      if (k in keep && keep[k].length < want[k]) keep[k].push(b); else spare.push(b);
    }
    // Move spare bots to teams that are short; remove the rest (dead ones first).
    for (const k of ['rust', 'teal', 'none']) {
      while (keep[k].length < want[k] && spare.length) {
        const b = spare.shift();
        room.mode.onDeath(b);
        b.team = k === 'none' ? null : k;
        keep[k].push(b);
        if (b.alive) room.spawn(b);
      }
    }
    spare.sort((a, b) => a.alive - b.alive || b.id - a.id);
    for (const b of spare) this.removeBot(b);
    for (const k of ['rust', 'teal', 'none']) {
      while (keep[k].length < want[k]) {
        const b = this.add(k === 'none' ? null : k);
        if (!b) break;
        keep[k].push(b);
      }
    }
  }

  think() {
    this.replans = 0;
    for (const pl of this.room.players.values()) if (pl.bot) pl.bot.update();
    // Focus cap: at most 2 bots on one human (1 in their first 60 s).
  }

  // Can another bot take this human as a target?
  canTarget(bot, target) {
    if (!target.human) return true;
    const room = this.room;
    let n = 0;
    for (const p of room.players.values()) if (p.bot && p !== bot && p.bot.target === target) n++;
    const fresh = room.tick - target.joinedTick < 60 * TICK_RATE;
    return n < (fresh ? 1 : 2);
  }
}

// One bot's decisions: a target, a goal, a path to it, and an aim.
class Brain {
  constructor(room, pl, skill = null) {
    this.room = room;
    this.pl = pl;
    this.fixedSkill = skill && SKILL[skill] ? skill : null;
    this.input = NEUTRAL;
    this.offset = (pl.id * 7) % THINK;   // spread decisions over ticks
    this.role = ['attack', 'defend', 'roam'][pl.id % 3];
    this.hold = false;                   // tests: sit still, never fire
    this.onSpawn();
  }

  get skill() { return SKILL[this.fixedSkill || this.room.bots.skillNow()]; }

  onSpawn() {
    this.path = [];
    this.pathGoal = null;
    this.goal = null;
    this.target = null;
    this.shot = null;          // the arc check result for the target
    this.reactAt = 0;
    this.nextFire = this.room.tick + Math.round(TICK_RATE * (0.5 + this.room.rand()));
    this.miss = [0, 0];
    this.stale = false;
    this.oldVel = new Map();
    this.prevVel = new Map();
    this.backUntil = 0;
    this.prog = { tick: this.room.tick, x: this.pl.tank.x, z: this.pl.tank.z, stage: 0 };
    this.avoid = -1;
  }

  update() {
    const pl = this.pl, t = pl.tank, room = this.room;
    if (!pl.alive || this.hold || t.frozen === FROZEN.DEAD || t.frozen === FROZEN.ROUND_END) { this.input = NEUTRAL; return; }
    if ((room.tick + this.offset) % THINK === 0) this.decide();
    let b = this.steer();
    const a = this.aim();
    if (a) {
      if (a.fire) b |= IN.FIRE;
      if (a.arc === 'high') b |= IN.HIGH;
      b = this.faceFor(b, a.y);
      this.input = { b, y: a.y, d: a.d, s: -1, cs: -1, f: 0 };
    } else {
      // No target: look where we're going.
      const g = this.path[0];
      const y = g ? Math.atan2(g[0] - t.x, g[1] - t.z) : t.rot;
      this.input = { b, y, d: 60, s: -1, cs: -1, f: 0 };
    }
  }

  // ---- Deciding (2 Hz) -------------------------------------------------------

  decide() {
    const room = this.room, pl = this.pl, t = pl.tank;
    // Velocities from now, for the next decision's "stale lead" shots.
    const vel = new Map();
    for (const p of room.players.values()) if (p.alive) vel.set(p.id, velOf(p.tank));
    this.prevVel = this.oldVel;
    this.oldVel = vel;

    // Target: the nearest enemy an arc can reach, within the focus cap.
    const foes = [...room.players.values()]
      .filter(p => p.alive && room.mode.enemies(pl, p))
      .map(p => [p, Math.hypot(p.tank.x - t.x, p.tank.z - t.z)])
      .filter(([, d]) => d < SIGHT)
      .sort((a, b) => a[1] - b[1]);
    let found = null;
    for (const [p] of foes.slice(0, 4)) {
      if (!room.bots.canTarget(pl, p) && p !== this.target) continue;
      const shot = this.arcCheck(p);
      if (shot) { found = [p, shot]; break; }
    }
    if (found) {
      const fresh = found[0] !== this.target;
      if (fresh) this.reactAt = room.tick + Math.round(this.skill.react * TICK_RATE);
      [this.target, this.shot] = found;
      // A new target gets an aim error too, so the opening shot isn't a sure hit.
      if (fresh) this.rollMiss();
    } else {
      this.target = null;
      this.shot = null;
    }
    const hunt = foes.length ? foes[0][0] : null;
    this.fighting = false;
    this.goal = this.pickGoal(hunt);
    this.watchProgress();
    if (this.goal) this.replan();
  }

  pickGoal(hunt) {
    const room = this.room, pl = this.pl, t = pl.tank, mode = room.mode;
    const dist = (x, z) => Math.hypot(x - t.x, z - t.z);
    if (mode.id === 'beacon' && pl.team) {
      const pads = room.map.pads;
      const mine = mode.beacons[pl.team], theirs = mode.beacons[OTHER[pl.team]];
      if (t.carrying) return pads[pl.team];
      if (mine.state === 'dropped' && dist(mine.x, mine.z) < 70) return [mine.x, mine.z];
      if (theirs.state === 'dropped' && dist(theirs.x, theirs.z) < 70) return [theirs.x, theirs.z];
      if (mine.state === 'carried' && mine.carrier && (this.role !== 'attack' || dist(mine.x, mine.z) < 50)) return [mine.x, mine.z];
      if (this.role === 'attack') return [theirs.x, theirs.z];
      if (this.role === 'defend') {
        const [px, pz] = pads[pl.team];
        const a = (pl.id * 2.4) % (Math.PI * 2);
        if (this.target && dist(this.target.tank.x, this.target.tank.z) < 50) return this.standOff();
        return [px + Math.cos(a) * 12, pz + Math.sin(a) * 12];
      }
    }
    if (this.target) return this.standOff();
    // Nothing to shoot: a crate that's up nearby, else go find someone.
    const mask = room.pickups.mask(room.tick);
    let crate = null, cd = 60;
    room.pickups.crates.forEach((c, i) => {
      if (!(mask & (1 << i))) return;
      if (c.mod === 'repair' && t.hp > 70) return;
      const d = dist(c.x, c.z);
      if (d < cd) { cd = d; crate = [c.x, c.z]; }
    });
    if (crate) return crate;
    if (hunt) return [hunt.tank.x, hunt.tank.z];
    return this.goal || [0, 0];
  }

  // Close in from far away, back off when too near, else circle.
  standOff() {
    this.fighting = true;
    const t = this.pl.tank, tt = this.target.tank;
    const dx = tt.x - t.x, dz = tt.z - t.z, d = Math.hypot(dx, dz) || 1;
    if (d > 80) return [tt.x, tt.z];
    if (d < 28) return [t.x, t.z]; // faceFor backs off
    // Weave in: a point 30 degrees off the line to the target, the side
    // flipping now and then.
    if (!this.side || this.room.rand() < 0.15) this.side = this.room.rand() < 0.5 ? -1 : 1;
    const a = Math.atan2(dx, dz) + this.side * 0.5;
    return [t.x + Math.sin(a) * 18, t.z + Math.cos(a) * 18];
  }

  replan() {
    const room = this.room, t = this.pl.tank, [gx, gz] = this.goal;
    const moved = this.pathGoal ? Math.hypot(gx - this.pathGoal[0], gz - this.pathGoal[1]) : Infinity;
    if (this.path.length && moved < 8 && this.avoid < 0) return;
    if (room.bots.replans >= MAX_REPLANS) return;
    room.bots.replans++;
    const p = room.nav.path(t.x, t.z, gx, gz, 40000, this.avoid);
    this.avoid = -1;
    this.pathGoal = [gx, gz];
    this.path = p || [];
  }

  // Stuck recovery: no 1 m of progress in 2 s → back up and turn for 1 s;
  // still stuck → replan around this cell; after that the room's nudge.
  watchProgress() {
    const room = this.room, t = this.pl.tank, pr = this.prog;
    if (room.tick - pr.tick < 2 * TICK_RATE) return;
    const moved = Math.hypot(t.x - pr.x, t.z - pr.z);
    const wants = this.path.length > 0;
    if (!wants || moved >= 1) pr.stage = 0;
    else {
      pr.stage++;
      if (pr.stage === 1) this.backUntil = room.tick + TICK_RATE;
      else if (pr.stage === 2) { this.avoid = room.nav.cellOf(t.x, t.z); this.path = []; }
    }
    Object.assign(pr, { tick: room.tick, x: t.x, z: t.z });
  }

  // ---- Driving (every tick) --------------------------------------------------

  steer() {
    const room = this.room, pl = this.pl, t = pl.tank;
    if (room.tick < this.backUntil) return IN.BACK | IN.RIGHT;
    while (this.path.length && Math.hypot(this.path[0][0] - t.x, this.path[0][1] - t.z) < (this.path.length > 1 ? 3 : 1.2)) this.path.shift();
    const wp = this.path[0];
    if (!wp) return 0;
    const want = Math.atan2(wp[0] - t.x, wp[1] - t.z);
    const diff = wrapAngle(want - t.rot);
    let b = 0;
    if (diff > 0.08) b |= IN.LEFT; else if (diff < -0.08) b |= IN.RIGHT;
    if (Math.abs(diff) < 1.0) b |= IN.FWD;
    // Bot-bot avoidance: the higher id yields, steering right.
    const fx = Math.sin(t.rot), fz = Math.cos(t.rot);
    for (const p of room.players.values()) {
      if (p === pl || !p.alive || !p.bot || p.id > pl.id) continue;
      const dx = p.tank.x - t.x, dz = p.tank.z - t.z, d = Math.hypot(dx, dz);
      if (d > 7 || (dx * fx + dz * fz) / (d || 1) < 0.5) continue;
      b = (b & ~IN.LEFT) | IN.RIGHT;
      if (d < 4.8) b &= ~IN.FWD;
    }
    return b;
  }

  // The turret only turns 45 degrees off the hull, so with a target outside
  // that, turn the hull toward it (backing off when too close).
  faceFor(b, yaw) {
    const t = this.pl.tank;
    if (!this.fighting || t.carrying || this.room.tick < this.backUntil) return b;
    const diff = wrapAngle(yaw - t.rot);
    const tt = this.target && this.target.tank;
    const close = tt && Math.hypot(tt.x - t.x, tt.z - t.z) < 26;
    if (Math.abs(diff) < TANK.aimClamp * 0.8 && !close) return b;
    b &= ~(IN.LEFT | IN.RIGHT | IN.FWD | IN.BACK);
    if (diff > 0.05) b |= IN.LEFT; else if (diff < -0.05) b |= IN.RIGHT;
    if (close) b |= IN.BACK;
    else if (Math.abs(diff) < 1.0) b |= IN.FWD;
    return b;
  }

  // ---- Aiming and firing -----------------------------------------------------

  // Run the shared swept test along an arc against props only; true when the
  // first contact is within the splash radius of the aim point.
  arcClear(arc, yaw, d, ax, az) {
    const t = this.pl.tank, sol = solve(arc, d);
    const { p, v } = muzzle({ x: t.x, y: t.y, z: t.z, tYaw: yaw, pitch: sol.pitch }, sol.speed);
    const a = [0, 0, 0], b = [0, 0, 0];
    for (let s = 0; s < 7; s += 0.1) {
      shellAt(p, v, s, a);
      shellAt(p, v, s + 0.1, b);
      const hit = sweep(this.room.world, a, b, null, null);
      // Never into cover beside itself (the splash would reach it), even near the aim point.
      if (hit) return Math.hypot(hit.p[0] - t.x, hit.p[2] - t.z) >= 10 && Math.hypot(hit.p[0] - ax, hit.p[2] - az) < ARCS[arc].radius;
    }
    return false;
  }

  // The aim for a target: lead, the arc, yaw and distance. `check` runs the
  // arc test.
  solveFor(target, { check = false, stale = false, miss = [0, 0] } = {}) {
    const t = this.pl.tank, tt = target.tank, sk = this.skill;
    const v = (stale && this.prevVel.get(target.id)) || velOf(tt);
    const d0 = Math.hypot(tt.x - t.x, tt.z - t.z);
    const parked = Math.abs(tt.spd) < 0.5;
    let order = ['low', 'high'];
    if (this.fixedSkill === 'hard' || this.room.bots.skillNow() === 'hard') if (parked) order = ['high', 'low'];
    for (const arc of order) {
      const A = ARCS[arc];
      let ax = tt.x, az = tt.z, d = d0;
      for (let k = 0; k < 2; k++) {
        const sol = solve(arc, d);
        const T = d / Math.max(1, sol.speed * Math.cos(sol.pitch));
        ax = tt.x + v[0] * T * sk.lead + miss[0];
        az = tt.z + v[1] * T * sk.lead + miss[1];
        d = Math.hypot(ax - t.x, az - t.z);
      }
      if (d < A.minD || d > A.maxD) continue;
      const yaw = Math.atan2(ax - t.x, az - t.z);
      if (check && !this.arcClear(arc, yaw, d, ax, az)) continue;
      return { arc, y: yaw, d, ax, az };
    }
    return null;
  }

  arcCheck(target) { return this.solveFor(target, { check: true }); }

  aim() {
    const room = this.room, t = this.pl.tank;
    if (!this.target || !this.shot) return null;
    if (!this.target.alive) { this.target = null; return null; }
    const s = this.solveFor(this.target, { stale: this.stale, miss: this.miss });
    if (!s || s.arc !== this.shot.arc) return { ...this.shot, fire: false };
    const turned = Math.abs(wrapAngle(s.y - t.tYaw)) < 0.035;
    const sol = solve(s.arc, s.d);
    const pitched = Math.abs(sol.pitch - t.pitch) < 0.02;
    let fire = turned && pitched && room.tick >= this.reactAt && room.tick >= this.nextFire && t.reload <= 0
      && room.match.phase === 'playing';
    // The arc was checked from where the bot stood at its last decision; check
    // it again from here, so it never shells cover beside itself.
    if (fire && !this.arcClear(s.arc, s.y, s.d, s.ax, s.az)) { this.shot = null; fire = false; }
    if (fire) this.afterShot();
    return { ...s, fire };
  }

  afterShot() {
    const room = this.room, sk = this.skill;
    this.nextFire = room.tick + Math.round(TICK_RATE * sk.cadence * (0.9 + room.rand() * 0.25));
    this.rollMiss();
  }

  rollMiss() {
    const room = this.room, sk = this.skill, t = this.pl.tank, tt = this.target.tank;
    // The next shot's miss: random direction, scaled by distance.
    const d = Math.hypot(tt.x - t.x, tt.z - t.z);
    let m = sk.miss[0] + room.rand() * (sk.miss[1] - sk.miss[0]);
    m *= Math.max(0.3, d / 100);
    if (this.target.human && room.tick - this.target.joinedTick < 60 * TICK_RATE) m *= 1.5;
    const a = room.rand() * Math.PI * 2;
    this.miss = [Math.cos(a) * m, Math.sin(a) * m];
    this.stale = room.rand() < sk.stale;
  }
}

function velOf(t) { return [Math.sin(t.rot) * t.spd, Math.cos(t.rot) * t.spd]; }

export { Brain };
