import { Renderer } from './Renderer.js';
import { InputManager } from './InputManager.js';
import { TankModel } from './TankModel.js';
import { MapRenderer } from './MapRenderer.js';
import { BulletRenderer } from './BulletRenderer.js';
import { EffectsManager } from './EffectsManager.js';
import { HUD } from './HUD.js';
import { NetworkClient } from './NetworkClient.js';
import { Interpolation } from './Interpolation.js';
import {
    TANK_SPEED, TANK_TURN_SPEED, JUMP_VELOCITY, GRAVITY,
    FIRE_COOLDOWN, TEAM_COLORS_HEX, TEAM, BULLET_SPEED,
    TICK_RATE
} from '/shared/constants.js';
import { MAPS } from '/shared/maps.js';
import {
    moveTank, clampToArena, resolveTankCollisions,
    bulletOutOfBounds as bulletOutOfBoundsCheck,
    bulletHitsObstacle as bulletHitsObstacleCheck
} from '/shared/physics.js';

// Init
const canvas = document.getElementById('game-canvas');
const renderer = new Renderer(canvas);
const input = new InputManager(canvas);
const mapRenderer = new MapRenderer(renderer.scene);
const bulletRenderer = new BulletRenderer(renderer.scene);
const effects = new EffectsManager(renderer.scene);
const hud = new HUD();
const network = new NetworkClient();
const interpolation = new Interpolation();

// Current map
let currentMap = MAPS.classic;
mapRenderer.load(currentMap);

// Remote tank models: playerId → TankModel
const remoteTanks = new Map();

// Player state (local — client is authoritative for own movement)
const player = {
    x: 0, y: 0, z: 0,
    rotation: 0,
    turretYaw: 0,
    turretPitch: 0,
    velocityY: 0,
    speed: 0,
    fireCooldown: 0,
    alive: true,
};

let myId = null;
let playerTank = null;

// Mouse sensitivity
const MOUSE_SENSITIVITY = 0.003;
const MAX_TURRET_PITCH = Math.PI / 6;
const MIN_TURRET_PITCH = -Math.PI / 36;

// Network send rate (match server tick rate)
const SEND_INTERVAL = 1 / TICK_RATE;
let sendAccumulator = 0;

// Camera toggle
input.onToggleCamera = () => {
    const fp = renderer.toggleCamera();
    hud.updateCameraMode(fp);
};

input.onPointerLockChange = (locked) => {
    hud.showInstructions(!locked);
};

hud.updateCameraMode(false);

// ==================== Network event handlers ====================

network.onWelcome = (data) => {
    myId = data.playerId;
    console.log(`Connected as Player ${myId}`);

    // Find our state to get assigned team
    let myTeam = TEAM.ROGUE;
    for (const ps of data.players) {
        if (ps.id === myId) {
            myTeam = ps.team;
            player.x = ps.x;
            player.y = ps.y;
            player.z = ps.z;
            player.rotation = ps.rotation;
            player.turretYaw = ps.turretYaw;
            player.alive = ps.alive;
        } else {
            addRemoteTank(ps);
        }
    }

    // Create local tank with server-assigned color
    const myColor = TEAM_COLORS_HEX[myTeam] || TEAM_COLORS_HEX[TEAM.ROGUE];
    playerTank = new TankModel(myColor);
    renderer.scene.add(playerTank.group);
};

network.onPlayerJoined = (data) => {
    if (data.player.id !== myId) {
        addRemoteTank(data.player);
    }
};

network.onPlayerLeft = (data) => {
    removeRemoteTank(data.playerId);
    interpolation.removePlayer(data.playerId);
};

network.onSnapshot = (data) => {
    for (const ps of data.players) {
        if (ps.id === myId) {
            // Only accept server-authoritative state (alive, score)
            // Position is owned by client — no reconciliation needed
            player.alive = ps.alive;
        } else {
            // Buffer for interpolation
            interpolation.pushState(ps.id, ps);

            // Ensure remote tank exists
            if (!remoteTanks.has(ps.id)) {
                addRemoteTank(ps);
            }
        }
    }
};

network.onPlayerKilled = (data) => {
    if (data.victimId === myId) {
        player.alive = false;
    }
    effects.spawnExplosion(data.x, data.y, data.z, 8, 0xFF3300);

    const deadTank = remoteTanks.get(data.victimId);
    if (deadTank) deadTank.group.visible = false;
};

network.onPlayerSpawned = (data) => {
    if (data.playerId === myId) {
        player.x = data.x;
        player.y = 0;
        player.z = data.z;
        player.rotation = data.rotation;
        player.turretYaw = data.rotation;
        player.turretPitch = 0;
        player.velocityY = 0;
        player.fireCooldown = 0;
        player.alive = true;
    } else {
        const tank = remoteTanks.get(data.playerId);
        if (tank) tank.group.visible = true;
    }
};

network.onBulletSpawned = (data) => {
    const b = data.bullet;
    if (b.ownerId === myId) return;
    bulletRenderer.spawn(b.x, b.y, b.z, b.vx, b.vy, b.vz, b.ownerId);
};

network.onBulletHit = (data) => {
    // Skip our own bullet hits — we already show explosions locally
    if (data.ownerId === myId) return;
    effects.spawnExplosion(data.x, data.y, data.z);
};

// ==================== Remote tank management ====================

function addRemoteTank(ps) {
    if (remoteTanks.has(ps.id)) return;
    const teamColor = TEAM_COLORS_HEX[ps.team] || TEAM_COLORS_HEX[TEAM.ROGUE];
    const tank = new TankModel(teamColor);
    tank.setPosition(ps.x, ps.y, ps.z);
    tank.setRotation(ps.rotation);
    tank.group.visible = ps.alive;
    renderer.scene.add(tank.group);
    remoteTanks.set(ps.id, tank);
}

function removeRemoteTank(playerId) {
    const tank = remoteTanks.get(playerId);
    if (tank) {
        renderer.scene.remove(tank.group);
        tank.dispose();
        remoteTanks.delete(playerId);
    }
}

// ==================== Shooting ====================

function tryShoot() {
    if (!player.alive) return;
    if (player.fireCooldown > 0) return;
    player.fireCooldown = FIRE_COOLDOWN;

    const cosPitch = Math.cos(player.turretPitch);
    const sinPitch = Math.sin(player.turretPitch);
    const cosYaw = Math.cos(player.turretYaw);
    const sinYaw = Math.sin(player.turretYaw);

    const dx = cosYaw * cosPitch;
    const dy = sinPitch;
    const dz = -sinYaw * cosPitch;

    const vx = dx * BULLET_SPEED;
    const vy = dy * BULLET_SPEED;
    const vz = dz * BULLET_SPEED;

    const tipOffset = 5;
    const spawnX = player.x + dx * tipOffset;
    const spawnY = player.y + 2.0 + dy * tipOffset;
    const spawnZ = player.z + dz * tipOffset;

    bulletRenderer.spawn(spawnX, spawnY, spawnZ, vx, vy, vz, myId);
    effects.spawnMuzzleFlash(spawnX, spawnY, spawnZ);

    network.sendShoot(player.turretYaw, player.turretPitch);
}

// ==================== Bullet collision ====================

function checkBulletCollisionFn(bullet) {
    if (bulletOutOfBoundsCheck(bullet, currentMap.width, currentMap.height)) return true;
    if (bulletHitsObstacleCheck(bullet, currentMap.obstacles)) return true;
    if (bullet.y <= 0) return true;
    return false;
}

// ==================== Game loop ====================

let lastTime = performance.now();

function gameLoop(now) {
    requestAnimationFrame(gameLoop);

    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    if (!input.locked || !myId) {
        renderer.render();
        return;
    }

    // Mouse look (every frame)
    const mouseDelta = input.consumeMouseDelta();
    player.turretYaw -= mouseDelta.dx * MOUSE_SENSITIVITY;
    player.turretPitch -= mouseDelta.dy * MOUSE_SENSITIVITY;
    player.turretPitch = Math.max(MIN_TURRET_PITCH, Math.min(MAX_TURRET_PITCH, player.turretPitch));

    if (player.alive) {
        // Build input
        const inputState = {
            forward: input.forward,
            backward: input.backward,
            left: input.left,
            right: input.right,
            jump: input.jump,
            turretYaw: player.turretYaw,
            turretPitch: player.turretPitch,
        };

        // Client runs physics locally (client-authoritative movement)
        moveTank(player, inputState, dt);
        resolveTankCollisions(player, currentMap.obstacles);
        clampToArena(player, currentMap.width, currentMap.height);

        player.speed = (input.forward || input.backward) ? TANK_SPEED : 0;

        // Send input + state to server at tick rate
        sendAccumulator += dt;
        if (sendAccumulator >= SEND_INTERVAL) {
            sendAccumulator -= SEND_INTERVAL;

            // Send input (for server shadow simulation)
            network.sendInput(inputState);

            // Send position (for server validation + relay to others)
            network.sendState({
                x: player.x,
                y: player.y,
                z: player.z,
                rotation: player.rotation,
                turretYaw: player.turretYaw,
                turretPitch: player.turretPitch,
                velocityY: player.velocityY,
            });
        }

        // Shooting
        player.fireCooldown -= dt;
        if (input.shoot) {
            tryShoot();
        }
    }

    // Update bullets
    const hitPositions = bulletRenderer.update(dt, checkBulletCollisionFn);
    for (const pos of hitPositions) {
        effects.spawnExplosion(pos.x, pos.y, pos.z);
    }

    // Update effects
    effects.update(dt);

    // Update local tank model
    if (playerTank) {
        if (!player.alive) {
            playerTank.group.visible = false;
        } else {
            playerTank.group.visible = true;
            playerTank.setPosition(player.x, player.y, player.z);
            playerTank.setRotation(player.rotation);
            playerTank.setTurretRotation(player.turretYaw - player.rotation, player.turretPitch);
        }
    }

    // Update remote tanks via interpolation
    for (const [id, tank] of remoteTanks) {
        const state = interpolation.getState(id);
        if (state) {
            tank.group.visible = state.alive;
            if (state.alive) {
                tank.setPosition(state.x, state.y, state.z);
                tank.setRotation(state.rotation);
                tank.setTurretRotation(state.turretYaw - state.rotation, state.turretPitch);
            }
        }
    }

    // Update camera
    renderer.updateCamera(
        { x: player.x, y: player.y, z: player.z },
        player.rotation,
        player.turretYaw,
        player.turretPitch
    );

    // Update HUD
    hud.updateSpeed(player.speed);
    hud.updateReload(player.fireCooldown, FIRE_COOLDOWN);

    renderer.render();
}

// Connect and start
network.connect();
requestAnimationFrame(gameLoop);
