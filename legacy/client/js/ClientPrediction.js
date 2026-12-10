import { moveTank, clampToArena, resolveTankCollisions } from '/shared/physics.js';
import { TICK_RATE } from '/shared/constants.js';

const FIXED_DT = 1 / TICK_RATE;

/**
 * Client-side prediction with server reconciliation.
 *
 * Inputs are recorded and sent at the server tick rate (20Hz).
 * The client applies local movement every frame for smooth visuals,
 * but prediction records use a fixed dt matching the server.
 */
export class ClientPrediction {
    constructor() {
        this.seq = 0;
        this.pendingInputs = []; // { seq, input }
    }

    /**
     * Record an input sent to the server.
     * Called at tick rate (20Hz), not every frame.
     */
    recordInput(input) {
        this.seq++;
        this.pendingInputs.push({ seq: this.seq, input });
        return this.seq;
    }

    /**
     * Reconcile with server snapshot.
     * Resets to server position, then replays unacknowledged inputs with fixed dt.
     */
    reconcile(player, serverState, obstacles, arenaWidth, arenaHeight) {
        // Set authoritative position
        player.x = serverState.x;
        player.y = serverState.y;
        player.z = serverState.z;
        player.rotation = serverState.rotation;
        player.velocityY = serverState.velocityY ?? 0;

        // Drop acknowledged inputs
        const ackSeq = serverState.lastInputSeq;
        this.pendingInputs = this.pendingInputs.filter(r => r.seq > ackSeq);

        // Replay unacknowledged inputs with fixed dt (matches server)
        for (const record of this.pendingInputs) {
            moveTank(player, record.input, FIXED_DT);
            resolveTankCollisions(player, obstacles);
            clampToArena(player, arenaWidth, arenaHeight);
        }
    }
}
