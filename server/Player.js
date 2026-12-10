// One tank in the room: a human (with a socket) or a bot (with a brain).
import { newTank } from '../game/shared/physics.js';
import { FROZEN } from '../game/shared/constants.js';
import { InputQueue } from './InputQueue.js';

export class Player {
  constructor({ id, name, paint = 0, team = null, bot = null, ws = null, token = '', depth = 2, tick = 0 }) {
    this.id = id;
    this.name = name;
    this.paint = paint;
    this.team = team;            // 'rust' | 'teal' in Beacon Run, else the last pick
    this.teamPick = 'auto';
    this.bot = bot;              // the Bot brain, or null for a human
    this.ws = ws;
    this.token = token;
    this.host = false;
    this.test = false;
    this.queue = new InputQueue({ depth });
    this.tank = newTank();
    this.alive = false;
    this.spawnId = 0;
    this.respawnAt = -1;         // tick
    this.spawnShield = 0;        // seconds of spawn shield left
    this.killer = null;          // id of whoever wrecked us last
    this.joinedTick = tick;
    this.lastInputTick = tick;   // for the idle kick
    this.lastBits = 0;
    this.rtt = 0.1;
    this.lastPong = Date.now();
    this.missedPongs = 0;
    this.events = [];            // events only this player sees (rej, near)
    this.lastTeamSwitchRound = -1;
    this.chatAt = 0;
    this.gone = false;           // disconnected, waiting out the resume grace
    this.goneAt = 0;
    this.stats = Player.freshStats();
    // Unstick nudge.
    this.stuck = { held: 0, ax: 0, az: 0 };
    this.nudge = null;           // {t, fx, fz, tx, tz}
  }

  static freshStats() {
    return { score: 0, kills: 0, deaths: 0, caps: 0, shots: 0, direct: 0, bestLob: 0 };
  }

  get human() { return !this.bot; }
  get connected() { return !!this.ws && !this.gone; }

  send(obj) {
    if (!this.connected || this.ws.readyState !== 1) return;
    this.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
  }

  sendRaw(str) {
    if (!this.connected || this.ws.readyState !== 1) return;
    // Don't let a stalled socket buffer forever.
    if (this.ws.bufferedAmount > 1 << 20) return;
    this.ws.send(str);
  }

  // Out of the round (dead, waiting to respawn).
  wreck(tick, delayTicks) {
    this.alive = false;
    this.tank.frozen = FROZEN.DEAD;
    this.tank.spd = 0;
    this.tank.carrying = false;
    this.respawnAt = tick + delayTicks;
    this.nudge = null;
  }
}
