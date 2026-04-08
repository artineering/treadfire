import { Renderer } from './Renderer.js';
import { InputManager } from './InputManager.js';
import { TankModel } from './TankModel.js';
import { MapRenderer } from './MapRenderer.js';
import { BulletRenderer } from './BulletRenderer.js';
import { EffectsManager } from './EffectsManager.js';
import { HUD } from './HUD.js';
import { TANK_SPEED, TANK_TURN_SPEED, JUMP_VELOCITY, GRAVITY, FIRE_COOLDOWN, TEAM_COLORS_HEX, TEAM } from '/shared/constants.js';
import { MAPS } from '/shared/maps.js';
import { BULLET_SPEED } from '/shared/constants.js';
import { clampToArena, resolveTankCollisions, bulletHitsObstacle, bulletOutOfBounds } from '/shared/physics.js';

// Init
const canvas = document.getElementById('game-canvas');
const renderer = new Renderer(canvas);
const input = new InputManager(canvas);
const mapRenderer = new MapRenderer(renderer.scene);
const bulletRenderer = new BulletRenderer(renderer.scene);
const effects = new EffectsManager(renderer.scene);
const hud = new HUD();

// Current map
const currentMap = MAPS.classic;

// Load map
mapRenderer.load(currentMap);

// Create player tank
const playerTank = new TankModel(TEAM_COLORS_HEX[TEAM.ROGUE]);
renderer.scene.add(playerTank.group);

// Player state
const player = {
    x: 0,
    y: 0,
    z: 0,
    rotation: 0,
    turretYaw: 0,
    turretPitch: 0,
    velocityY: 0,
    speed: 0,
    fireCooldown: 0,
};

// Mouse sensitivity
const MOUSE_SENSITIVITY = 0.003;
const MAX_TURRET_PITCH = Math.PI / 6;
const MIN_TURRET_PITCH = -Math.PI / 36;

// Camera toggle
input.onToggleCamera = () => {
    const fp = renderer.toggleCamera();
    hud.updateCameraMode(fp);
};

// Pointer lock change
input.onPointerLockChange = (locked) => {
    hud.showInstructions(!locked);
};

hud.updateCameraMode(false);

// Shooting
function tryShoot() {
    if (player.fireCooldown > 0) return;
    player.fireCooldown = FIRE_COOLDOWN;

    // Bullet direction from turret yaw + pitch (spherical to cartesian)
    const cosPitch = Math.cos(player.turretPitch);
    const sinPitch = Math.sin(player.turretPitch);
    const cosYaw = Math.cos(player.turretYaw);
    const sinYaw = Math.sin(player.turretYaw);

    const dx = cosYaw * cosPitch;
    const dy = sinPitch;
    const dz = -sinYaw * cosPitch;

    // Velocities (units/sec)
    const vx = dx * BULLET_SPEED;
    const vy = dy * BULLET_SPEED;
    const vz = dz * BULLET_SPEED;

    // Spawn position at barrel tip — offset along the actual barrel direction
    const tipOffset = 5;
    const spawnX = player.x + dx * tipOffset;
    const spawnY = player.y + 2.0 + dy * tipOffset;
    const spawnZ = player.z + dz * tipOffset;

    bulletRenderer.spawn(spawnX, spawnY, spawnZ, vx, vy, vz, 0);

    // Muzzle flash
    effects.spawnMuzzleFlash(spawnX, spawnY, spawnZ);
}

// Collision check callback for bullets
function checkBulletCollision(bullet) {
    // Check arena bounds
    if (bulletOutOfBounds(bullet, currentMap.width, currentMap.height)) {
        return true;
    }
    // Check obstacle hits
    if (bulletHitsObstacle(bullet, currentMap.obstacles)) {
        return true;
    }
    // Ground hit
    if (bullet.y <= 0) {
        return true;
    }
    return false;
}

// Game loop
let lastTime = performance.now();

function gameLoop(now) {
    requestAnimationFrame(gameLoop);

    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    if (!input.locked) {
        renderer.render();
        return;
    }

    // Mouse look — turret aim only (independent of body)
    const mouseDelta = input.consumeMouseDelta();
    player.turretYaw -= mouseDelta.dx * MOUSE_SENSITIVITY;
    player.turretPitch -= mouseDelta.dy * MOUSE_SENSITIVITY;
    player.turretPitch = Math.max(MIN_TURRET_PITCH, Math.min(MAX_TURRET_PITCH, player.turretPitch));

    // Tank movement — A/D turns body, W/S moves
    if (input.left) player.rotation += TANK_TURN_SPEED * dt;
    if (input.right) player.rotation -= TANK_TURN_SPEED * dt;

    let moveSpeed = 0;
    if (input.forward) moveSpeed += TANK_SPEED;
    if (input.backward) moveSpeed -= TANK_SPEED * 0.6;

    // Apply movement in body facing direction
    player.x += Math.cos(player.rotation) * moveSpeed * dt;
    player.z -= Math.sin(player.rotation) * moveSpeed * dt;
    player.speed = Math.abs(moveSpeed);

    // Jumping
    if (input.jump && player.y <= 0.01) {
        player.velocityY = JUMP_VELOCITY;
    }
    player.velocityY -= GRAVITY * dt;
    player.y += player.velocityY * dt;
    if (player.y <= 0) {
        player.y = 0;
        player.velocityY = 0;
    }

    // Tank-obstacle collisions
    resolveTankCollisions(player, currentMap.obstacles);

    // Clamp to arena bounds
    clampToArena(player, currentMap.width, currentMap.height);

    // Shooting
    player.fireCooldown -= dt;
    if (input.shoot) {
        tryShoot();
    }

    // Update bullets and check collisions
    const hitPositions = bulletRenderer.update(dt, checkBulletCollision);
    for (const pos of hitPositions) {
        effects.spawnExplosion(pos.x, pos.y, pos.z);
    }

    // Update effects
    effects.update(dt);

    // Update tank model
    playerTank.setPosition(player.x, player.y, player.z);
    playerTank.setRotation(player.rotation);
    playerTank.setTurretRotation(player.turretYaw - player.rotation, player.turretPitch);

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

    // Render
    renderer.render();
}

requestAnimationFrame(gameLoop);
