// Match flow: WAITING → COUNTDOWN → PLAYING → ROUND_END → the next map.
// Also the rotation, the host's next/lock picks, team assignment and awards.
import { MATCH, ROTATION, TICK_RATE, MODE_NAMES } from '../game/shared/constants.js';
import { MAPS } from '../game/shared/maps.js';
import { Brawl } from './modes/Brawl.js';
import { BeaconRun, OTHER } from './modes/BeaconRun.js';

export const PHASE = { WAITING: 'waiting', COUNTDOWN: 'countdown', PLAYING: 'playing', ROUND_END: 'roundEnd' };
export const MODES = { brawl: Brawl, beacon: BeaconRun };

const LOB_MIN = 40; // metres: the shortest hit that can win Longest lob

export class Match {
  constructor(room) {
    this.room = room;
    this.rot = 0;            // index into ROTATION of the current round
    this.round = 0;          // rounds played this session
    this.phase = PHASE.WAITING;
    this.endsAt = 0;         // tick the current phase ends (countdown, playing, round end)
    this.playingSince = 0;   // tick the current round's play began
    this.nextPick = null;    // [map, mode] chosen by the host for the next round
    this.locked = null;      // [map, mode] held by the host
    this.result = null;
    this.awards = [];
    this.recentJoins = [];   // [tick, team] of humans, for Auto team
  }

  get current() { return this.locked || ROTATION[this.rot % ROTATION.length]; }

  upcoming() {
    if (this.locked) return this.locked;
    if (this.nextPick) return this.nextPick;
    return ROTATION[(this.rot + 1) % ROTATION.length];
  }

  secondsLeft() { return Math.max(0, (this.endsAt - this.room.tick) / TICK_RATE); }

  // Start a round on [map, mode] with the 5 s countdown.
  begin([mapId, modeId]) {
    const room = this.room;
    room.load(mapId, modeId);
    this.round++;
    this.result = null;
    this.awards = [];
    this.setPhase(PHASE.COUNTDOWN, MATCH.countdown);
  }

  setPhase(phase, seconds = 0) {
    this.phase = phase;
    if (phase === PHASE.PLAYING) this.playingSince = this.room.tick;
    this.endsAt = this.room.tick + Math.round(seconds * TICK_RATE);
    this.room.onPhase(phase);
  }

  // Called once per tick by the room.
  step() {
    const room = this.room, tick = room.tick;
    if (this.phase === PHASE.WAITING) return;
    if (this.phase === PHASE.COUNTDOWN && tick >= this.endsAt) {
      this.setPhase(PHASE.PLAYING, room.mode.time);
    } else if (this.phase === PHASE.PLAYING) {
      const r = room.mode.result(tick >= this.endsAt);
      if (r) this.finish(r);
    } else if (this.phase === PHASE.ROUND_END && tick >= this.endsAt) {
      this.advance();
    }
  }

  finish(r) {
    this.result = r;
    this.awards = this.computeAwards();
    this.setPhase(PHASE.ROUND_END, MATCH.roundEnd);
  }

  advance() {
    let pick;
    if (this.locked) pick = this.locked;
    else if (this.nextPick) { pick = this.nextPick; this.nextPick = null; }
    else { this.rot = (this.rot + 1) % ROTATION.length; pick = ROTATION[this.rot]; }
    this.begin(pick);
  }

  // Back to WAITING when the last human leaves; the next join restarts the
  // rotation from the top.
  idle() {
    this.phase = PHASE.WAITING;
    this.rot = 0;
    this.round = 0;
    this.room.onPhase(PHASE.WAITING);
  }

  // The team for a human who asked for `pick` ('rust', 'teal' or 'auto').
  teamFor(pl, pick) {
    const room = this.room, tick = room.tick;
    if (room.settings.hvb) return 'rust';
    const humans = { rust: 0, teal: 0 };
    for (const p of room.players.values()) if (p !== pl && p.human && p.team in humans) humans[p.team]++;
    const fewer = humans.rust <= humans.teal ? 'rust' : 'teal';
    if (pick === 'rust' || pick === 'teal') {
      // With bots off, refuse a pick that leaves the humans more than 2 apart.
      if (!room.settings.bots && humans[pick] + 1 - humans[OTHER[pick]] > 2) return fewer;
      return pick;
    }
    // Auto: join a friend who joined in the last 15 s, else the smaller side.
    this.recentJoins = this.recentJoins.filter(([t]) => tick - t < 15 * TICK_RATE);
    const friend = this.recentJoins.find(([, , id]) => id !== pl.id);
    if (friend && (room.settings.bots || humans[friend[1]] + 1 - humans[OTHER[friend[1]]] <= 2)) return friend[1];
    return fewer;
  }

  noteJoin(pl) { if (pl.human) this.recentJoins.push([this.room.tick, pl.team, pl.id]); }

  // The three round-over awards.
  computeAwards() {
    const ps = [...this.room.players.values()];
    const best = (key, min) => {
      let top = null;
      for (const p of ps) if (p.stats[key] >= min && (!top || p.stats[key] > top.stats[key])) top = p;
      return top;
    };
    const out = [];
    // A 12 m poke isn't a lob worth a trophy.
    const lob = best('bestLob', LOB_MIN);
    if (lob) out.push({ id: 'lob', name: 'Longest lob', who: lob.id, value: `${Math.round(lob.stats.bestLob)} m` });
    const direct = best('direct', 1);
    if (direct) out.push({ id: 'direct', name: 'Most direct hits', who: direct.id, value: `${direct.stats.direct}` });
    const scrap = best('kills', 1);
    if (scrap) out.push({ id: 'scrap', name: 'Scrap king', who: scrap.id, value: `${scrap.stats.kills} ${scrap.stats.kills === 1 ? 'kill' : 'kills'}` });
    return out;
  }

  info() {
    const room = this.room, [map, mode] = room.current;
    return {
      t: 'match', map, mode, mapName: MAPS[map].name, modeName: MODE_NAMES[mode],
      phase: this.phase, endsAt: this.endsAt, tick: room.tick, round: this.round,
      next: this.upcoming(), locked: !!this.locked,
      teamScores: room.mode.teams ? { ...room.mode.score } : null,
      result: this.result && { text: this.result.text, winner: this.result.winner ? this.result.winner.id : 0, team: this.result.team || null },
      awards: this.awards,
    };
  }
}
