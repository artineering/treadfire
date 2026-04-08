import { Renderer } from './Renderer.js';
import { InputManager } from './InputManager.js';
import { TankModel } from './TankModel.js';
import { MapRenderer } from './MapRenderer.js';
import { HUD } from './HUD.js';
import { TANK_SPEED, TANK_TURN_SPEED, JUMP_VELOCITY, GRAVITY, TEAM_COLORS_HEX, TEAM } from '/shared/constants.js';
import { MAPS } from '/shared/maps.js';

// Init
const canvas = document.getElementById('game-canvas');
const renderer = new Renderer(canvas);
const input = new InputManager(canvas);
const mapRenderer = new MapRenderer(renderer.scene);
const hud = new HUD();

// Load map
mapRenderer.load(MAPS.classic);

// Create player tank
const playerTank = new TankModel(TEAM_COLORS_HEX[TEAM.ROGUE]);
renderer.scene.add(playerTank.group);

// Player state
const player = {
    x: 0,
    y: 0,
    z: 0,
    rotation: 0,
    turretYaw: 0,   // Turret horizontal aim (world space)
    turretPitch: 0,  // Turret vertical aim (clamped)
    velocityY: 0,
    speed: 0,
};

// Mouse sensitivity
const MOUSE_SENSITIVITY = 0.003;
const MAX_TURRET_PITCH = Math.PI / 6;  // 30 degrees up
const MIN_TURRET_PITCH = -Math.PI / 36; // ~5 degrees down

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

    // Clamp to arena bounds
    const halfW = MAPS.classic.width / 2 - 5;
    const halfH = MAPS.classic.height / 2 - 5;
    player.x = Math.max(-halfW, Math.min(halfW, player.x));
    player.z = Math.max(-halfH, Math.min(halfH, player.z));

    // Update tank model
    playerTank.setPosition(player.x, player.y, player.z);
    playerTank.setRotation(player.rotation);
    // Turret yaw is relative to body, pitch is absolute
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

    // Render
    renderer.render();
}

requestAnimationFrame(gameLoop);
