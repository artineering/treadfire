import { MSG, encode, decode } from '/shared/protocol.js';

export class NetworkClient {
    constructor() {
        this.ws = null;
        this.connected = false;
        this.playerId = null;

        // Event callbacks
        this.onWelcome = null;       // (data) => {}
        this.onPlayerJoined = null;  // (data) => {}
        this.onPlayerLeft = null;    // (data) => {}
        this.onSnapshot = null;      // (data) => {}
        this.onPlayerKilled = null;  // (data) => {}
        this.onPlayerSpawned = null; // (data) => {}
        this.onBulletSpawned = null; // (data) => {}
        this.onBulletHit = null;     // (data) => {}
    }

    connect() {
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        this.ws = new WebSocket(`${protocol}//${location.host}`);

        this.ws.onopen = () => {
            this.connected = true;
        };

        this.ws.onmessage = (event) => {
            const msg = decode(event.data);
            switch (msg.type) {
                case MSG.WELCOME:
                    this.playerId = msg.playerId;
                    this.onWelcome?.(msg);
                    break;
                case MSG.PLAYER_JOINED:
                    this.onPlayerJoined?.(msg);
                    break;
                case MSG.PLAYER_LEFT:
                    this.onPlayerLeft?.(msg);
                    break;
                case MSG.SNAPSHOT:
                    this.onSnapshot?.(msg);
                    break;
                case MSG.PLAYER_KILLED:
                    this.onPlayerKilled?.(msg);
                    break;
                case MSG.PLAYER_SPAWNED:
                    this.onPlayerSpawned?.(msg);
                    break;
                case MSG.BULLET_SPAWNED:
                    this.onBulletSpawned?.(msg);
                    break;
                case MSG.BULLET_HIT:
                    this.onBulletHit?.(msg);
                    break;
            }
        };

        this.ws.onclose = () => {
            this.connected = false;
        };
    }

    sendInput(input) {
        if (!this.connected) return;
        this.ws.send(encode({ type: MSG.INPUT, ...input }));
    }

    sendState(state) {
        if (!this.connected) return;
        this.ws.send(encode({ type: MSG.STATE, ...state }));
    }

    sendShoot(turretYaw, turretPitch) {
        if (!this.connected) return;
        this.ws.send(encode({ type: MSG.SHOOT, turretYaw, turretPitch }));
    }

    sendJoin(name) {
        if (!this.connected) return;
        this.ws.send(encode({ type: MSG.JOIN, name }));
    }
}
