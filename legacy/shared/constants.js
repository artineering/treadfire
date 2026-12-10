// Game constants shared between client and server

export const TICK_RATE = 20;
export const TICK_INTERVAL = 1000 / TICK_RATE;
export const CLIENT_FPS = 60;

export const ARENA_DEFAULT = { width: 800, height: 800 };

// Tank physics
export const TANK_SPEED = 25;
export const TANK_TURN_SPEED = Math.PI; // radians/sec (~180 deg/sec)
export const TANK_RADIUS = 2.5;
export const TANK_BODY_WIDTH = 5;
export const TANK_BODY_HEIGHT = 1.5;
export const TANK_BODY_DEPTH = 3.5;

// Bullet physics
export const BULLET_SPEED = 100;
export const BULLET_LIFETIME = 3.0; // seconds
export const FIRE_COOLDOWN = 0.5; // seconds between shots

// Jump physics
export const JUMP_VELOCITY = 15;
export const GRAVITY = 40;

// Respawn
export const RESPAWN_DELAY = 3.0; // seconds

// Teams
export const TEAM = {
    ROGUE: 0,
    RED: 1,
    GREEN: 2,
    BLUE: 3,
    PURPLE: 4
};

export const TEAM_NAMES = {
    [TEAM.ROGUE]: 'Rogue',
    [TEAM.RED]: 'Red',
    [TEAM.GREEN]: 'Green',
    [TEAM.BLUE]: 'Blue',
    [TEAM.PURPLE]: 'Purple'
};

export const TEAM_COLORS = {
    [TEAM.ROGUE]: '#FFFF00',
    [TEAM.RED]: '#FF3333',
    [TEAM.GREEN]: '#33FF33',
    [TEAM.BLUE]: '#3388FF',
    [TEAM.PURPLE]: '#AA33FF'
};

export const TEAM_COLORS_HEX = {
    [TEAM.ROGUE]: 0xFFFF00,
    [TEAM.RED]: 0xFF3333,
    [TEAM.GREEN]: 0x33FF33,
    [TEAM.BLUE]: 0x3388FF,
    [TEAM.PURPLE]: 0xAA33FF
};

// Camera
export const CAMERA_DISTANCE = 20;
export const CAMERA_HEIGHT = 12;
export const CAMERA_LERP = 0.1;
