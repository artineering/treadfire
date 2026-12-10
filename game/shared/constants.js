// Numbers shared by the server and every client. Distances in meters, times in
// seconds, angles in radians. Forward for a yaw θ is (sin θ, 0, cos θ).

export const PROTOCOL_VERSION = 1;

export const TICK_RATE = 30;
export const DT = 1 / TICK_RATE;

// Tank movement ("Tank movement" in design/GAME_DESIGN.md).
export const TANK = {
  radius: 2.1,
  speed: 10,
  reverse: 6,
  accel: 14,
  brake: 18,
  turn: Math.PI / 2,            // 90°/s
  turretSlew: (150 * Math.PI) / 180,
  pitchSlew: (140 * Math.PI) / 180,
  aimClamp: Math.PI / 4,        // the aim yaw stays within 45° of the turret
  aimClampZoom: (20 * Math.PI) / 180,
  gravity: 20,
  hopSpeed: 13,
  hopCooldown: 1,
  pushOff: 6,                   // m/s sideways off a prop top
  maxHp: 100,
  // Hit boxes: the hull bounds and the turret on top (from tankModel.js TANK).
  hullHalf: [1.5, 2.2],         // half width (x), half length (z)
  hullHeight: 0.95,
  turretHalf: [0.95, 1.15],
  turretTop: 1.4,
  // Barrel pivot and length, matching the code model.
  muzzleY: 1.18,
  breechZ: 0.55,
  barrelLength: 2.1,
};

// Shells ("Aiming, arcs and the ranging marker").
export const SHELL = {
  gravity: 28,
  charge: 72,
  reload: 0.9,
  reloadTwin: 0.55,
  direct: 55,
  maxLife: 8,
  radius: 0.15,
  twinGap: 1.2,
  bounceDamping: 0.6,
  maxFastForward: 0.1,
};

export const ARCS = {
  low: { minD: 18, maxD: 187, minPitch: (-4 * Math.PI) / 180, maxPitch: (45 * Math.PI) / 180, splash: 35, radius: 5 },
  high: { minD: 12, maxD: 100, pitch: (70 * Math.PI) / 180, minSpeed: 15, maxSpeed: 80, splash: 45, radius: 7 },
};

// Input bits.
export const IN = { FWD: 1, BACK: 2, LEFT: 4, RIGHT: 8, FIRE: 16, HOP: 32, HIGH: 64 };

// Why a tank is frozen (sent in `me.frozen`).
export const FROZEN = { NONE: 0, COUNTDOWN: 1, DEAD: 2, NUDGE: 3, ROUND_END: 4 };

// Mods ("Mods (salvage crates)").
export const MODS = {
  twin: { name: 'Twin Barrel', color: '#FFB020', toast: 'TWIN BARREL · two shells a shot · 20 s' },
  ricochet: { name: 'Ricochet', color: '#A15CFF', toast: 'RICOCHET · shells bounce once · 20 s' },
  hop: { name: 'Hop Jets', color: '#FF8A2A', toast: 'HOP JETS · Space to hop · 20 s', toastTouch: 'HOP JETS · Hop button · 20 s' },
  nitro: { name: 'Nitro Treads', color: '#8BDB2E', toast: 'NITRO TREADS · ×1.6 speed · 20 s' },
  bulwark: { name: 'Bulwark', color: '#3D7BFF', toast: 'BULWARK · absorbs 80 damage · 20 s' },
  repair: { name: 'Repair Kit', color: '#B8F5C8', toast: 'REPAIR KIT · +50 HP' },
};
export const MOD_IDS = ['twin', 'ricochet', 'hop', 'nitro', 'bulwark', 'repair'];
export const MOD_TIME = 20;
export const NITRO_MUL = 1.6;
export const CARRY_MUL = 0.85;
export const BULWARK_HP = 80;
export const REPAIR_HP = 50;
export const CRATE_RESPAWN = 20;
export const CRATE_RADIUS = 2.8;    // pickup reach from the tank center

// Teams and paints.
export const TEAMS = {
  rust: { name: 'Rust', color: '#FF3D24' },
  teal: { name: 'Teal', color: '#1FD1C1' },
};
export const PAINTS = ['#FFB020', '#E8344E', '#8BDB2E', '#3D7BFF', '#A15CFF', '#F2F2EE'];

// Match flow.
export const MATCH = {
  countdown: 5,
  roundEnd: 12,
  respawn: 3,
  spawnShield: 2,
  brawlTime: 300,
  brawlTarget: 15,
  beaconTime: 360,
  beaconTarget: 3,
  maxTanks: 12,
  defaultTanks: 8,
  resumeGrace: 30,
  idleKick: 120,
};

export const BEACON = { padRadius: 5, pickup: 3, returnTime: 20 };

export const ROTATION = [
  ['dustbowl', 'brawl'],
  ['mesas', 'beacon'],
  ['rustwater', 'brawl'],
  ['mesas', 'brawl'],
  ['dustbowl', 'beacon'],
  ['rustwater', 'beacon'],
];

export const MODE_NAMES = { brawl: 'Scrap Brawl', beacon: 'Beacon Run' };

// Wrap an angle to (−π, π].
export function wrapAngle(a) {
  a = a % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
