import {
    bulletHitsObstacle, bulletHitsTank, bulletOutOfBounds,
    resolveTankCollisions, clampToArena
} from '../shared/physics.js';

export class CollisionSystem {
    constructor(map) {
        this.map = map;
    }

    /**
     * Process all bullet collisions for a tick.
     * Returns arrays of { bullet, hitPlayer } for tank hits and { bullet } for obstacle/OOB hits.
     */
    processBullets(bullets, players) {
        const tankHits = [];
        const envHits = [];

        for (const bullet of bullets) {
            if (!bullet.active) continue;

            // Check arena bounds
            if (bulletOutOfBounds(bullet, this.map.width, this.map.height)) {
                bullet.active = false;
                envHits.push({ bullet });
                continue;
            }

            // Check ground
            if (bullet.y <= 0) {
                bullet.active = false;
                envHits.push({ bullet });
                continue;
            }

            // Check obstacle hits
            if (bulletHitsObstacle(bullet, this.map.obstacles)) {
                bullet.active = false;
                envHits.push({ bullet });
                continue;
            }

            // Check tank hits
            for (const player of players.values()) {
                if (!player.alive) continue;
                if (player.id === bullet.ownerId) continue; // no self-hit
                if (bulletHitsTank(bullet, player)) {
                    bullet.active = false;
                    tankHits.push({ bullet, hitPlayer: player });
                    break;
                }
            }
        }

        return { tankHits, envHits };
    }

    /**
     * Resolve tank-obstacle and arena collisions for a player.
     */
    resolveTankCollisions(player) {
        resolveTankCollisions(player, this.map.obstacles);
        clampToArena(player, this.map.width, this.map.height);
    }
}
