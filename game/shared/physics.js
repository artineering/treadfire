// Tank movement, run identically by the server and by client prediction.
// applyInput reads one input and updates aim, throttle and timers;
// moveTank integrates the position against the world.
import { TANK, DT, IN, FROZEN, NITRO_MUL, CARRY_MUL, SHELL, wrapAngle, clamp } from './constants.js';
import { solve, clampDist } from './ballistics.js';
import { piecesNear, circlePush, boundsPush } from './collision.js';

export function newTank(x = 0, z = 0, rot = 0) {
  return {
    x, y: 0, z, vy: 0, rot, spd: 0, tYaw: rot, pitch: 0.1, charge: SHELL.charge,
    onGround: true, hopCd: 0, reload: 0, mod: null, modT: 0, shield: 0,
    carrying: false, hp: TANK.maxHp, frozen: FROZEN.NONE, arc: 'low', aimD: 60,
    bump: 0,
  };
}

// The fields `me` carries, so prediction restarts from the server's state.
export const ME_FIELDS = ['x', 'y', 'z', 'vy', 'rot', 'spd', 'tYaw', 'pitch', 'charge', 'onGround', 'hopCd', 'reload', 'mod', 'modT', 'shield', 'carrying', 'hp', 'frozen', 'arc', 'aimD'];

export function copyTank(dst, src) {
  for (const k of ME_FIELDS) dst[k] = src[k];
  return dst;
}

export function speedMul(t) {
  if (t.carrying) return CARRY_MUL;
  return t.mod === 'nitro' ? NITRO_MUL : 1;
}

const step = (cur, target, max) => {
  const d = wrapAngle(target - cur);
  return wrapAngle(cur + clamp(d, -max, max));
};

// Hold an aim yaw within `max` of the turret's yaw (45°, or 20° while zoomed),
// so a fast flick can't leave the turret far behind. The client clamps its
// camera aim with this; applyInput applies the 45° clamp too.
export function clampAim(turret, aim, max = TANK.aimClamp) {
  return wrapAngle(turret + clamp(wrapAngle(aim - turret), -max, max));
}

// Apply one input ({b: bits, y: aim yaw, d: aim distance}). Returns true when
// this input fires a shot (the caller spawns it).
export function applyInput(t, inp, dt = DT) {
  const b = inp.b | 0;
  const dead = t.frozen === FROZEN.DEAD || t.frozen === FROZEN.ROUND_END;
  t.reload = Math.max(0, t.reload - dt);
  if (t.mod && t.mod !== 'repair') {
    t.modT -= dt;
    if (t.modT <= 0) { t.mod = null; t.modT = 0; t.shield = 0; }
  }
  if (dead) { t.spd = 0; return false; }

  // Aim: the turret slews toward the aim yaw; the barrel toward the solved pitch.
  t.arc = b & IN.HIGH ? 'high' : 'low';
  t.aimD = clampDist(t.arc, inp.d);
  if (Number.isFinite(inp.y)) t.tYaw = step(t.tYaw, clampAim(t.tYaw, inp.y), TANK.turretSlew * dt);
  const sol = solve(t.arc, t.aimD);
  const dp = sol.pitch - t.pitch;
  t.pitch += clamp(dp, -TANK.pitchSlew * dt, TANK.pitchSlew * dt);
  t.charge = sol.speed;

  if (t.frozen !== FROZEN.NONE) { t.spd = 0; return false; }

  // Drive.
  const mul = speedMul(t);
  const throttle = (b & IN.FWD ? 1 : 0) - (b & IN.BACK ? 1 : 0);
  const turn = (b & IN.LEFT ? 1 : 0) - (b & IN.RIGHT ? 1 : 0);
  if (t.onGround) {
    const target = throttle > 0 ? TANK.speed * mul : throttle < 0 ? -TANK.reverse * mul : 0;
    const braking = throttle === 0 || Math.sign(target) !== Math.sign(t.spd);
    const rate = (braking && t.spd !== 0 ? TANK.brake : TANK.accel) * (t.mod === 'nitro' && !t.carrying ? NITRO_MUL : 1) * dt;
    t.spd += clamp(target - t.spd, -rate, rate);
  }
  t.rot = wrapAngle(t.rot + turn * TANK.turn * (t.mod === 'nitro' && !t.carrying ? NITRO_MUL : 1) * (t.onGround ? 1 : 0.5) * dt);

  // Hop.
  if (b & IN.HOP && t.mod === 'hop' && t.onGround && t.hopCd <= 0) {
    t.vy = TANK.hopSpeed;
    t.onGround = false;
  }

  // Fire.
  if (b & IN.FIRE && t.reload <= 0) {
    t.reload = t.mod === 'twin' ? SHELL.reloadTwin : SHELL.reload;
    return true;
  }
  return false;
}

// Move the tank one step against the world's props and boundary.
export function moveTank(t, world, dt = DT) {
  const wasAir = !t.onGround;
  const prevY = t.y;
  if (!t.onGround) {
    t.vy -= TANK.gravity * dt;
    t.y += t.vy * dt;
  }
  const hx = Math.sin(t.rot), hz = Math.cos(t.rot);
  t.x += hx * t.spd * dt;
  t.z += hz * t.spd * dt;
  t.bump = 0;

  // Props: push out sideways from pieces the tank is below the top of. A
  // tank coming down onto a prop top is pushed off it instead (tops can't be
  // stood on), and lands beside it.
  const r = TANK.radius;
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const p of piecesNear(world, t.x, t.z)) {
      if (!p.ground) continue;
      const push = circlePush(p, t.x, t.z, r);
      if (!push) continue;
      if (prevY >= p.y1 - 0.01 && t.y < p.y1) {
        // Coming down over the top: rest on it this step and slide off.
        t.y = p.y1;
        if (t.vy < 0) t.vy = 0;
        const l = Math.hypot(push[0], push[1]) || 1;
        const k = Math.min(l, TANK.pushOff * dt) / l;
        t.x += push[0] * k;
        t.z += push[1] * k;
        moved = true;
        continue;
      }
      if (t.y >= p.y1) continue; // above it, in the air
      t.x += push[0];
      t.z += push[1];
      // Lose the speed into the wall.
      const l = Math.hypot(push[0], push[1]) || 1;
      const nx = push[0] / l, nz = push[1] / l;
      const into = hx * nx + hz * nz;
      t.spd *= Math.max(0, 1 - into * into);
      t.bump = 1;
      moved = true;
    }
    const bp = boundsPush(world.bounds, t.x, t.z, r);
    if (bp) {
      t.x += bp[0];
      t.z += bp[1];
      const l = Math.hypot(bp[0], bp[1]) || 1;
      const into = (hx * bp[0] + hz * bp[1]) / l;
      t.spd *= Math.max(0, 1 - into * into);
      t.bump = 1;
      moved = true;
    }
    if (!moved) break;
  }

  // Still supported by a prop top while overlapping it (the slide-off above)?
  if (!t.onGround && t.y > 0) {
    let support = 0;
    for (const p of piecesNear(world, t.x, t.z)) {
      if (p.ground && Math.abs(t.y - p.y1) < 0.02 && circlePush(p, t.x, t.z, r)) support = Math.max(support, p.y1);
    }
    if (support && t.vy <= 0) { t.y = support; t.vy = 0; }
  }

  // Ground.
  if (t.y <= 0) {
    t.y = 0;
    t.vy = 0;
    if (wasAir || !t.onGround) { t.onGround = true; t.hopCd = TANK.hopCooldown; }
  } else if (t.onGround) {
    t.onGround = false;
  }
  if (t.onGround && t.hopCd > 0) t.hopCd = Math.max(0, t.hopCd - dt);
}
