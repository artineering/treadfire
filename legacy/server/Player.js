import { TANK_RADIUS, RESPAWN_DELAY, TEAM } from '../shared/constants.js';

let nextId = 1;

// Max allowed divergence between client-reported and server-predicted position
const CHEAT_THRESHOLD = 15;

export class Player {
    constructor(ws) {
        this.id = nextId++;
        this.ws = ws;
        this.name = `Player ${this.id}`;
        this.team = TEAM.ROGUE;

        // Client-reported position (authoritative for movement)
        this.x = 0;
        this.y = 0;
        this.z = 0;
        this.rotation = 0;
        this.turretYaw = 0;
        this.turretPitch = 0;
        this.velocityY = 0;

        // Shadow position (server prediction for validation)
        this.shadowX = 0;
        this.shadowY = 0;
        this.shadowZ = 0;
        this.shadowRotation = 0;
        this.shadowVelocityY = 0;

        // Last input received (for shadow simulation)
        this.lastInput = null;

        // Shooting
        this.fireCooldown = 0;

        // State
        this.alive = true;
        this.respawnTimer = 0;
        this.score = 0;
        this.kills = 0;
        this.deaths = 0;
        this.violations = 0;
    }

    /**
     * Accept client-reported state. Returns true if valid, false if suspicious.
     */
    acceptState(state) {
        this.x = state.x;
        this.y = state.y;
        this.z = state.z;
        this.rotation = state.rotation;
        this.turretYaw = state.turretYaw;
        this.turretPitch = state.turretPitch;
        this.velocityY = state.velocityY ?? 0;
    }

    /**
     * Validate client position against shadow prediction.
     * Returns true if within tolerance.
     */
    validatePosition() {
        const dx = this.x - this.shadowX;
        const dz = this.z - this.shadowZ;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist > CHEAT_THRESHOLD) {
            this.violations++;
            console.log(`Player ${this.id} position violation: delta=${dist.toFixed(1)} (${this.violations} total)`);
            // Snap shadow to client (reset) — could also snap client to shadow
            this.shadowX = this.x;
            this.shadowZ = this.z;
            this.shadowRotation = this.rotation;
            return false;
        }
        return true;
    }

    /**
     * Sync shadow to match client state (called on spawn/reset).
     */
    syncShadow() {
        this.shadowX = this.x;
        this.shadowY = this.y;
        this.shadowZ = this.z;
        this.shadowRotation = this.rotation;
        this.shadowVelocityY = this.velocityY;
    }

    die() {
        this.alive = false;
        this.respawnTimer = RESPAWN_DELAY;
    }

    spawn(x, z, rotation) {
        this.x = x;
        this.y = 0;
        this.z = z;
        this.rotation = rotation;
        this.turretYaw = rotation;
        this.turretPitch = 0;
        this.velocityY = 0;
        this.fireCooldown = 0;
        this.alive = true;
        this.respawnTimer = 0;
        this.lastInput = null;
        this.syncShadow();
    }

    toSnapshot() {
        return {
            id: this.id,
            x: this.x,
            y: this.y,
            z: this.z,
            rotation: this.rotation,
            turretYaw: this.turretYaw,
            turretPitch: this.turretPitch,
            alive: this.alive,
            team: this.team,
            name: this.name,
            score: this.score,
        };
    }
}
