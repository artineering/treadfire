/**
 * Interpolation for remote players.
 * Buffers snapshots and renders remote players 100ms behind real-time,
 * lerping between the two surrounding snapshots.
 */

const INTERPOLATION_DELAY = 100; // ms

export class Interpolation {
    constructor() {
        // Map of playerId → array of { timestamp, state }
        this.buffers = new Map();
    }

    /**
     * Push a new snapshot for a remote player.
     */
    pushState(playerId, state) {
        if (!this.buffers.has(playerId)) {
            this.buffers.set(playerId, []);
        }
        const buffer = this.buffers.get(playerId);
        buffer.push({ timestamp: Date.now(), state });

        // Keep only last 20 snapshots
        if (buffer.length > 20) {
            buffer.shift();
        }
    }

    /**
     * Get the interpolated state for a remote player.
     * Returns null if not enough data.
     */
    getState(playerId) {
        const buffer = this.buffers.get(playerId);
        if (!buffer || buffer.length < 2) return null;

        const renderTime = Date.now() - INTERPOLATION_DELAY;

        // Find the two snapshots surrounding renderTime
        let i = 0;
        while (i < buffer.length - 1 && buffer[i + 1].timestamp <= renderTime) {
            i++;
        }

        // If we're before the first snapshot or at/past the last one, use nearest
        if (i >= buffer.length - 1) {
            return buffer[buffer.length - 1].state;
        }

        const a = buffer[i];
        const b = buffer[i + 1];
        const range = b.timestamp - a.timestamp;
        const t = range > 0 ? (renderTime - a.timestamp) / range : 0;
        const clamped = Math.max(0, Math.min(1, t));

        return this._lerp(a.state, b.state, clamped);
    }

    removePlayer(playerId) {
        this.buffers.delete(playerId);
    }

    _lerp(a, b, t) {
        return {
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            z: a.z + (b.z - a.z) * t,
            rotation: this._lerpAngle(a.rotation, b.rotation, t),
            turretYaw: this._lerpAngle(a.turretYaw, b.turretYaw, t),
            turretPitch: a.turretPitch + (b.turretPitch - a.turretPitch) * t,
            alive: b.alive,
            team: b.team,
            name: b.name,
            score: b.score,
        };
    }

    _lerpAngle(a, b, t) {
        let diff = b - a;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        return a + diff * t;
    }
}
