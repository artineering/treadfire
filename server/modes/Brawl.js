// Scrap Brawl: every tank for itself. +1 scrap per kill, −1 for a self-kill.
// The first to 15 wins, or the most scrap when time runs out; ties go to the
// fewest deaths, then a draw.
import { MATCH } from '../../game/shared/constants.js';

export class Brawl {
  constructor(room) {
    this.room = room;
    this.id = 'brawl';
    this.teams = false;
    this.time = MATCH.brawlTime;
  }

  reset() {}
  step() {}
  onDeath() {}
  status() { return null; }
  enemies(a, b) { return a !== b; }
  spawnsFor() { return this.room.map.spawns; }

  onKill(killer, victim) {
    if (!killer) return;
    if (killer === victim) killer.stats.score -= 1;
    else killer.stats.score += 1;
  }

  // {winner: player | null, text} once the round is decided, else null.
  // `timeUp` asks for the decision at the time limit.
  result(timeUp) {
    const ps = [...this.room.players.values()];
    const top = ps.find(p => p.stats.score >= MATCH.brawlTarget);
    if (!top && !timeUp) return null;
    const ranked = this.ranked();
    if (!ranked.length) return { winner: null, text: 'Draw' };
    const [a, b] = ranked;
    if (b && a.stats.score === b.stats.score && a.stats.deaths === b.stats.deaths) return { winner: null, text: 'Draw' };
    return { winner: a, text: `${a.name} wins` };
  }

  ranked() {
    return [...this.room.players.values()].sort((a, b) => b.stats.score - a.stats.score || a.stats.deaths - b.stats.deaths || a.id - b.id);
  }
}
