// Shared physics used by both client and server
import {
    TANK_SPEED, TANK_TURN_SPEED, TANK_RADIUS,
    BULLET_SPEED, BULLET_LIFETIME, GRAVITY, JUMP_VELOCITY
} from './constants.js';

/**
 * Move a tank based on input and delta time.
 * Mutates the tank state object.
 */
export function moveTank(tank, input, dt, modifiers = {}) {
    const speedMult = modifiers.speedMultiplier || 1;
    const turnMult = modifiers.turnMultiplier || 1;

    // Turning
    if (input.left) tank.rotation += TANK_TURN_SPEED * turnMult * dt;
    if (input.right) tank.rotation -= TANK_TURN_SPEED * turnMult * dt;

    // Forward/backward
    let moveSpeed = 0;
    if (input.forward) moveSpeed += TANK_SPEED * speedMult;
    if (input.backward) moveSpeed -= TANK_SPEED * speedMult * 0.6;

    tank.x += Math.cos(tank.rotation) * moveSpeed * dt;
    tank.z -= Math.sin(tank.rotation) * moveSpeed * dt;

    // Jumping
    if (input.jump && tank.y <= 0.01) {
        tank.velocityY = JUMP_VELOCITY;
    }
    tank.velocityY -= GRAVITY * dt;
    tank.y += tank.velocityY * dt;
    if (tank.y <= 0) {
        tank.y = 0;
        tank.velocityY = 0;
    }

    return moveSpeed;
}

/**
 * Bullet gravity (units/sec²).
 */
export const BULLET_GRAVITY = 30;

/**
 * Move a bullet forward with parabolic arc. Mutates the bullet object.
 * Bullet stores vx/vy/vz as actual velocities (units/sec).
 * Returns false if bullet should be removed (expired).
 */
export function moveBullet(bullet, dt) {
    bullet.x += bullet.vx * dt;
    bullet.vy -= BULLET_GRAVITY * dt;
    bullet.y += bullet.vy * dt;
    bullet.z += bullet.vz * dt;

    bullet.age += dt;
    return bullet.age < BULLET_LIFETIME;
}

/**
 * Clamp tank position to arena bounds.
 */
export function clampToArena(tank, arenaWidth, arenaHeight) {
    const halfW = arenaWidth / 2 - TANK_RADIUS;
    const halfH = arenaHeight / 2 - TANK_RADIUS;
    tank.x = Math.max(-halfW, Math.min(halfW, tank.x));
    tank.z = Math.max(-halfH, Math.min(halfH, tank.z));
}

/**
 * Check if a point (bullet) is inside an axis-aligned box obstacle.
 * Obstacle has x, z (center), width, depth, height, rotation.
 * Returns true if inside.
 */
export function pointInBox(px, py, pz, obs) {
    // Transform point into obstacle's local space (rotate around obs center)
    const cos = Math.cos(-obs.rotation || 0);
    const sin = Math.sin(-obs.rotation || 0);
    const lx = (px - obs.x) * cos - (pz - obs.z) * sin;
    const lz = (px - obs.x) * sin + (pz - obs.z) * cos;

    const halfW = obs.width / 2;
    const halfD = obs.depth / 2;

    return (
        lx >= -halfW && lx <= halfW &&
        lz >= -halfD && lz <= halfD &&
        py >= 0 && py <= obs.height
    );
}

/**
 * Check if a point is inside a pyramid obstacle.
 * Pyramid narrows linearly from base to tip.
 */
export function pointInPyramid(px, py, pz, obs) {
    if (py < 0 || py > obs.height) return false;

    // Scale factor at this height (1 at base, 0 at tip)
    const scale = 1 - py / obs.height;
    const halfBase = (obs.baseSize / 2) * scale;

    const cos = Math.cos(-obs.rotation || 0);
    const sin = Math.sin(-obs.rotation || 0);
    const lx = (px - obs.x) * cos - (pz - obs.z) * sin;
    const lz = (px - obs.x) * sin + (pz - obs.z) * cos;

    return lx >= -halfBase && lx <= halfBase && lz >= -halfBase && lz <= halfBase;
}

/**
 * Check if a point is inside a wall obstacle.
 * Wall is a thin box (length x height x 1 unit thick).
 */
export function pointInWall(px, py, pz, obs) {
    return pointInBox(px, py, pz, {
        x: obs.x,
        z: obs.z,
        width: obs.length,
        depth: 1,
        height: obs.height,
        rotation: obs.rotation
    });
}

/**
 * Check bullet collision against all obstacles in a map.
 * Returns the obstacle hit, or null.
 */
export function bulletHitsObstacle(bullet, obstacles) {
    for (const obs of obstacles) {
        let hit = false;
        switch (obs.type) {
            case 'box':
                hit = pointInBox(bullet.x, bullet.y, bullet.z, obs);
                break;
            case 'pyramid':
                hit = pointInPyramid(bullet.x, bullet.y, bullet.z, obs);
                break;
            case 'wall':
                hit = pointInWall(bullet.x, bullet.y, bullet.z, obs);
                break;
        }
        if (hit) return obs;
    }
    return null;
}

/**
 * Check if a bullet hits a tank (sphere test).
 * Returns true if bullet is within tank radius.
 */
export function bulletHitsTank(bullet, tank) {
    const dx = bullet.x - tank.x;
    const dy = bullet.y - (tank.y + 1); // tank center height ~1
    const dz = bullet.z - tank.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    return distSq <= TANK_RADIUS * TANK_RADIUS;
}

/**
 * Check if a bullet is outside the arena bounds.
 */
export function bulletOutOfBounds(bullet, arenaWidth, arenaHeight) {
    const halfW = arenaWidth / 2;
    const halfH = arenaHeight / 2;
    return (
        bullet.x < -halfW || bullet.x > halfW ||
        bullet.z < -halfH || bullet.z > halfH ||
        bullet.y < -1
    );
}

/**
 * Resolve tank-obstacle collision. Push tank out of obstacle.
 * Returns true if collision occurred.
 */
export function resolveTankObstacleCollision(tank, obs) {
    const cos = Math.cos(-(obs.rotation || 0));
    const sin = Math.sin(-(obs.rotation || 0));

    let halfW, halfD, height;

    if (obs.type === 'box') {
        halfW = obs.width / 2;
        halfD = obs.depth / 2;
        height = obs.height;
    } else if (obs.type === 'pyramid') {
        const scale = Math.max(0, 1 - Math.max(0, tank.y) / obs.height);
        halfW = (obs.baseSize / 2) * scale;
        halfD = halfW;
        height = obs.height;
    } else if (obs.type === 'wall') {
        halfW = obs.length / 2;
        halfD = 0.5;
        height = obs.height;
    } else {
        return false;
    }

    // Tank must be at or below obstacle height
    if (tank.y > height) return false;

    // Transform tank into obstacle local space
    const lx = (tank.x - obs.x) * cos - (tank.z - obs.z) * sin;
    const lz = (tank.x - obs.x) * sin + (tank.z - obs.z) * cos;

    // Check overlap with expanded box (box + tank radius)
    const exW = halfW + TANK_RADIUS;
    const exD = halfD + TANK_RADIUS;

    if (lx < -exW || lx > exW || lz < -exD || lz > exD) return false;

    // Find smallest penetration axis
    const penLeft = lx + exW;
    const penRight = exW - lx;
    const penBack = lz + exD;
    const penFront = exD - lz;

    const minPen = Math.min(penLeft, penRight, penBack, penFront);

    // Push out on smallest penetration axis
    let pushLx = 0, pushLz = 0;
    if (minPen === penLeft) pushLx = -penLeft;
    else if (minPen === penRight) pushLx = penRight;
    else if (minPen === penBack) pushLz = -penBack;
    else pushLz = penFront;

    // Transform push back to world space
    const worldCos = Math.cos(obs.rotation || 0);
    const worldSin = Math.sin(obs.rotation || 0);
    tank.x += pushLx * worldCos - pushLz * worldSin;
    tank.z += pushLx * worldSin + pushLz * worldCos;

    return true;
}

/**
 * Resolve all tank-obstacle collisions for a map.
 */
export function resolveTankCollisions(tank, obstacles) {
    for (const obs of obstacles) {
        resolveTankObstacleCollision(tank, obs);
    }
}
