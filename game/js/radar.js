// The minimap radar (bottom left; top left on phones). It turns with the
// camera, so up is where you're looking. It shows the props near you, enemies
// your tank can see, any enemy who fired in the last 3 s (a fading dot), a ping
// where each of your own shells lands with any enemy within 12 m of it for
// 2 s, and in Beacon Run the beacons and their carriers.
import { TEAMS } from '../shared/constants.js';
import { footOutline, sweep } from '../shared/collision.js';

const RANGE = 110;          // metres from the center to the edge
const FIRED_FOR = 3;        // s a shooter stays on the radar
const PING_FOR = 1.2;       // s an impact ring expands
const NEAR_FOR = 2;         // s an enemy near your impact stays shown

export class Radar {
  constructor(canvas) {
    this.c = canvas;
    this.x = canvas.getContext('2d');
    this.world = null;
    this.map = null;
    this.outlines = [];       // [{ x, z, r, pts }] ground outlines of the props
    this.fired = new Map();   // id -> time it fired
    this.near = new Map();    // id -> time it was revealed by an impact
    this.pings = [];          // [{ x, z, t }]
    this.seen = new Map();    // id -> visible from your tank
    this.losAt = 0;
    this.time = 0;
  }

  setMap(map, world) {
    this.map = map;
    this.world = world;
    this.outlines = world.pieces.filter(p => p.y0 < 0.3).map(p => {
      const pts = footOutline(p, 1);
      let r = 0;
      for (const [x, z] of pts) r = Math.max(r, Math.hypot(x - p.x, z - p.z));
      return { x: p.x, z: p.z, r, pts };
    });
    this.fired.clear(); this.near.clear(); this.pings.length = 0; this.seen.clear();
  }

  onFired(id) { this.fired.set(id, this.time); }

  // Your shell landed at (x, z): a ping, and enemies within 12 m show for 2 s.
  onImpact(x, z, enemies) {
    this.pings.push({ x, z, t: this.time });
    if (this.pings.length > 8) this.pings.shift();
    for (const e of enemies) if (Math.hypot(e.x - x, e.z - z) < 12) this.near.set(e.id, this.time);
  }

  // me: { x, y, z } (or null when dead, then the last spot); yaw: the camera's.
  // tanks: [{ id, x, y, z, rot, alive, team }]; enemy(id): true for enemies.
  draw(dt, me, yaw, tanks, enemy, beacons, meTeam) {
    this.time += dt;
    const g = this.x, W = this.c.width, H = this.c.height, cx = W / 2, cy = H / 2, R = W / 2 - 2;
    const k = R / RANGE;
    g.clearRect(0, 0, W, H);
    if (!me) return;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    // World -> radar: forward (sin yaw, cos yaw) is up; right is (-cos, sin)...
    // three.js's +x is screen-left when looking down +z, so mirror x.
    const P = (x, z) => {
      const dx = x - me.x, dz = z - me.z;
      const f = dx * sin + dz * cos;           // forward
      const r = -(dx * cos - dz * sin);        // right
      return [cx + r * k, cy - f * k];
    };

    // Line of sight from your turret, a few times a second.
    if (this.world && this.time - this.losAt > 0.25) {
      this.losAt = this.time;
      for (const t of tanks) {
        if (!t.alive || !enemy(t.id)) continue;
        const d = Math.hypot(t.x - me.x, t.z - me.z);
        if (d > RANGE + 10) { this.seen.set(t.id, false); continue; }
        const hit = sweep(this.world, [me.x, (me.y || 0) + 2, me.z], [t.x, (t.y || 0) + 1.6, t.z], null, null);
        this.seen.set(t.id, !hit);
      }
    }

    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    // Range rings and the view cone.
    g.strokeStyle = 'rgba(122,140,190,.18)'; g.lineWidth = 1;
    for (const rr of [0.33, 0.66]) { g.beginPath(); g.arc(cx, cy, R * rr, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = 'rgba(184,200,255,.06)';
    g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62); g.closePath(); g.fill();

    // The arena edge.
    const b = this.map?.bounds;
    if (b) {
      g.strokeStyle = 'rgba(255,176,32,.45)'; g.lineWidth = 1.5;
      g.beginPath();
      if (b.kind === 'circle') {
        const [ox, oy] = P(0, 0);
        g.arc(ox, oy, b.r * k, 0, Math.PI * 2);
      } else {
        const c = [[-b.hx, -b.hz], [b.hx, -b.hz], [b.hx, b.hz], [-b.hx, b.hz]].map(([x, z]) => P(x, z));
        g.moveTo(...c[0]); for (const p of c.slice(1)) g.lineTo(...p); g.closePath();
      }
      g.stroke();
    }

    // Props near you.
    g.fillStyle = 'rgba(122,140,190,.32)'; g.strokeStyle = 'rgba(160,180,230,.5)'; g.lineWidth = 1;
    for (const o of this.outlines) {
      if (Math.hypot(o.x - me.x, o.z - me.z) - o.r > RANGE * 1.45) continue;
      g.beginPath();
      o.pts.forEach(([x, z], i) => { const [px, py] = P(x, z); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      g.closePath(); g.fill(); g.stroke();
    }

    // Your impact pings.
    this.pings = this.pings.filter(p => this.time - p.t < PING_FOR);
    for (const p of this.pings) {
      const f = (this.time - p.t) / PING_FOR, [px, py] = P(p.x, p.z);
      g.strokeStyle = `rgba(255,176,32,${(1 - f).toFixed(2)})`; g.lineWidth = 2;
      g.beginPath(); g.arc(px, py, 3 + f * 12 * k * 3, 0, Math.PI * 2); g.stroke();
    }

    // Tanks.
    const carriers = new Set((beacons || []).filter(bc => bc[1] === 1).map(bc => bc[4]));
    for (const t of tanks) {
      if (!t.alive) continue;
      const foe = enemy(t.id);
      let a = 0;
      if (!foe) a = 1;
      else if (this.seen.get(t.id) || carriers.has(t.id)) a = 1;
      else {
        const fa = this.fired.has(t.id) ? 1 - (this.time - this.fired.get(t.id)) / FIRED_FOR : 0;
        const na = this.near.has(t.id) ? 1 - (this.time - this.near.get(t.id)) / NEAR_FOR : 0;
        a = Math.max(0, fa, na);
      }
      if (a <= 0.02) continue;
      const [px, py] = P(t.x, t.z);
      const col = t.team ? TEAMS[t.team].color : (foe ? '#FF5A3C' : '#7FE0FF');
      g.globalAlpha = a;
      g.fillStyle = col;
      g.beginPath(); g.arc(px, py, foe ? 4 : 3.5, 0, Math.PI * 2); g.fill();
      if (carriers.has(t.id)) { g.strokeStyle = '#F2F2EE'; g.lineWidth = 2; g.beginPath(); g.arc(px, py, 7, 0, Math.PI * 2); g.stroke(); }
      g.globalAlpha = 1;
    }

    // Beacons at home or dropped.
    for (const [team, state, x, z] of beacons || []) {
      if (state === 1) continue;
      const [px, py] = P(x, z);
      g.fillStyle = TEAMS[team]?.color || '#FFF';
      g.strokeStyle = '#04060D'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(px, py - 6); g.lineTo(px + 5, py); g.lineTo(px, py + 6); g.lineTo(px - 5, py); g.closePath();
      g.fill(); g.stroke();
      if (state === 2) { g.strokeStyle = TEAMS[team]?.color || '#FFF'; g.beginPath(); g.arc(px, py, 9 + Math.sin(this.time * 6) * 2, 0, Math.PI * 2); g.stroke(); }
    }
    g.restore();

    // You: an arrow for the hull, at the center.
    const hull = me.rot - yaw;
    g.save();
    g.translate(cx, cy); g.rotate(-hull);
    g.fillStyle = meTeam ? TEAMS[meTeam].color : '#FFB020';
    g.strokeStyle = '#04060D'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, -7); g.lineTo(5, 5); g.lineTo(0, 2.5); g.lineTo(-5, 5); g.closePath();
    g.fill(); g.stroke();
    g.restore();
    // Edge ring.
    g.strokeStyle = 'rgba(160,180,230,.35)'; g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  }
}
