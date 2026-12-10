import {
    TICK_RATE, TICK_INTERVAL, BULLET_SPEED, FIRE_COOLDOWN
} from '../shared/constants.js';
import { moveTank, moveBullet, clampToArena, resolveTankCollisions } from '../shared/physics.js';
import { MSG, encode } from '../shared/protocol.js';
import { MAPS } from '../shared/maps.js';
import { Bullet } from './Bullet.js';
import { CollisionSystem } from './CollisionSystem.js';

// Color rotation for auto-assigning distinct teams to players
const TEAM_ROTATION = [0, 1, 2, 3, 4]; // ROGUE, RED, GREEN, BLUE, PURPLE

export class GameRoom {
    constructor(id, mapName = 'classic') {
        this.id = id;
        this.map = MAPS[mapName];
        this.players = new Map();     // id → Player
        this.bullets = [];
        this.collisionSystem = new CollisionSystem(this.map);
        this.tickTimer = null;
        this.tick = 0;
        this.nextTeamIndex = 0;
    }

    start() {
        this.tickTimer = setInterval(() => this.update(), TICK_INTERVAL);
    }

    stop() {
        if (this.tickTimer) {
            clearInterval(this.tickTimer);
            this.tickTimer = null;
        }
    }

    addPlayer(player) {
        // Auto-assign a unique team color
        player.team = TEAM_ROTATION[this.nextTeamIndex % TEAM_ROTATION.length];
        this.nextTeamIndex++;

        this.players.set(player.id, player);

        // Spawn at a random spawn point
        const sp = this.map.spawnPoints[Math.floor(Math.random() * this.map.spawnPoints.length)];
        player.spawn(sp.x, sp.z, sp.rotation);

        // Tell the new player about themselves
        this.send(player, {
            type: MSG.WELCOME,
            playerId: player.id,
            map: 'classic',
            players: Array.from(this.players.values()).map(p => p.toSnapshot()),
        });

        // Tell everyone else about the new player
        this.broadcast({
            type: MSG.PLAYER_JOINED,
            player: player.toSnapshot(),
        }, player.id);
    }

    removePlayer(playerId) {
        this.players.delete(playerId);
        this.broadcast({ type: MSG.PLAYER_LEFT, playerId });

        if (this.players.size === 0) {
            this.stop();
        }
    }

    /**
     * Handle input message — store latest input for shadow simulation.
     */
    handleInput(player, input) {
        player.lastInput = input;
    }

    /**
     * Handle client-reported state — accept position, validate against shadow.
     */
    handleState(player, state) {
        if (!player.alive) return;
        player.acceptState(state);
        player.validatePosition();
    }

    handleShoot(player, data) {
        if (!player.alive) return;
        if (player.fireCooldown > 0) return;

        player.fireCooldown = FIRE_COOLDOWN;

        const yaw = data.turretYaw;
        const pitch = data.turretPitch;

        const cosPitch = Math.cos(pitch);
        const sinPitch = Math.sin(pitch);
        const cosYaw = Math.cos(yaw);
        const sinYaw = Math.sin(yaw);

        const dx = cosYaw * cosPitch;
        const dy = sinPitch;
        const dz = -sinYaw * cosPitch;

        const tipOffset = 5;
        const spawnX = player.x + dx * tipOffset;
        const spawnY = player.y + 2.0 + dy * tipOffset;
        const spawnZ = player.z + dz * tipOffset;

        const vx = dx * BULLET_SPEED;
        const vy = dy * BULLET_SPEED;
        const vz = dz * BULLET_SPEED;

        const bullet = new Bullet(player.id, spawnX, spawnY, spawnZ, vx, vy, vz);
        this.bullets.push(bullet);

        this.broadcast({
            type: MSG.BULLET_SPAWNED,
            bullet: {
                id: bullet.id,
                ownerId: bullet.ownerId,
                x: bullet.x, y: bullet.y, z: bullet.z,
                vx: bullet.vx, vy: bullet.vy, vz: bullet.vz,
            },
        });
    }

    update() {
        const dt = 1 / TICK_RATE;
        this.tick++;

        // 1. Update shadow simulation and handle respawns
        for (const player of this.players.values()) {
            if (!player.alive) {
                player.respawnTimer -= dt;
                if (player.respawnTimer <= 0) {
                    const sp = this.map.spawnPoints[Math.floor(Math.random() * this.map.spawnPoints.length)];
                    player.spawn(sp.x, sp.z, sp.rotation);
                    this.broadcast({
                        type: MSG.PLAYER_SPAWNED,
                        playerId: player.id,
                        x: player.x,
                        z: player.z,
                        rotation: player.rotation,
                    });
                }
                continue;
            }

            // Run shadow simulation with last known input
            if (player.lastInput) {
                const shadow = {
                    x: player.shadowX,
                    y: player.shadowY,
                    z: player.shadowZ,
                    rotation: player.shadowRotation,
                    velocityY: player.shadowVelocityY,
                };
                moveTank(shadow, player.lastInput, dt);
                resolveTankCollisions(shadow, this.map.obstacles);
                clampToArena(shadow, this.map.width, this.map.height);
                player.shadowX = shadow.x;
                player.shadowY = shadow.y;
                player.shadowZ = shadow.z;
                player.shadowRotation = shadow.rotation;
                player.shadowVelocityY = shadow.velocityY;
            }

            // Fire cooldown
            player.fireCooldown = Math.max(0, player.fireCooldown - dt);
        }

        // 2. Update bullets
        for (const bullet of this.bullets) {
            if (bullet.active) {
                const alive = moveBullet(bullet, dt);
                if (!alive) bullet.active = false;
            }
        }

        // 3. Collision detection (bullet-tank uses client-reported positions)
        const { tankHits, envHits } = this.collisionSystem.processBullets(
            this.bullets, this.players
        );

        // Process kills
        for (const { bullet, hitPlayer } of tankHits) {
            const killer = this.players.get(bullet.ownerId);
            if (killer) {
                killer.score += 1;
                killer.kills += 1;
            }
            hitPlayer.score -= 1;
            hitPlayer.deaths += 1;
            hitPlayer.die();

            this.broadcast({
                type: MSG.PLAYER_KILLED,
                killerId: bullet.ownerId,
                victimId: hitPlayer.id,
                x: hitPlayer.x,
                y: hitPlayer.y,
                z: hitPlayer.z,
            });
        }

        // Broadcast bullet hits for effects (include ownerId so clients can skip their own)
        for (const { bullet } of envHits) {
            this.broadcast({
                type: MSG.BULLET_HIT,
                bulletId: bullet.id,
                ownerId: bullet.ownerId,
                x: bullet.x, y: bullet.y, z: bullet.z,
            });
        }
        for (const { bullet } of tankHits) {
            this.broadcast({
                type: MSG.BULLET_HIT,
                bulletId: bullet.id,
                ownerId: bullet.ownerId,
                x: bullet.x, y: bullet.y, z: bullet.z,
            });
        }

        // Remove inactive bullets
        this.bullets = this.bullets.filter(b => b.active);

        // 4. Broadcast snapshot (client positions relayed to other clients)
        const snapshot = {
            type: MSG.SNAPSHOT,
            tick: this.tick,
            players: Array.from(this.players.values()).map(p => p.toSnapshot()),
            bullets: this.bullets.map(b => ({
                id: b.id, ownerId: b.ownerId,
                x: b.x, y: b.y, z: b.z,
                vx: b.vx, vy: b.vy, vz: b.vz,
            })),
        };
        this.broadcast(snapshot);
    }

    send(player, msg) {
        if (player.ws.readyState === 1) {
            player.ws.send(encode(msg));
        }
    }

    broadcast(msg, excludeId = null) {
        const data = encode(msg);
        for (const player of this.players.values()) {
            if (player.id === excludeId) continue;
            if (player.ws.readyState === 1) {
                player.ws.send(data);
            }
        }
    }
}
