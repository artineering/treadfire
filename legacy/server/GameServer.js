import { WebSocketServer } from 'ws';
import { MSG, decode } from '../shared/protocol.js';
import { Player } from './Player.js';
import { GameRoom } from './GameRoom.js';

export class GameServer {
    constructor(httpServer) {
        this.wss = new WebSocketServer({ server: httpServer });
        this.rooms = new Map();

        // Create a default room
        this.defaultRoom = new GameRoom('default', 'classic');
        this.rooms.set('default', this.defaultRoom);
        this.defaultRoom.start();

        this.wss.on('connection', (ws) => this.onConnection(ws));

        console.log('WebSocket server ready');
    }

    onConnection(ws) {
        const player = new Player(ws);
        const room = this.defaultRoom;

        // Add player to room immediately
        room.addPlayer(player);
        console.log(`Player ${player.id} (${player.name}) connected`);

        ws.on('message', (raw) => {
            let msg;
            try {
                msg = decode(raw.toString());
            } catch {
                return;
            }

            switch (msg.type) {
                case MSG.INPUT:
                    room.handleInput(player, msg);
                    break;
                case MSG.STATE:
                    room.handleState(player, msg);
                    break;
                case MSG.SHOOT:
                    room.handleShoot(player, msg);
                    break;
                case MSG.JOIN:
                    if (msg.name) player.name = msg.name.slice(0, 20);
                    break;
            }
        });

        ws.on('close', () => {
            room.removePlayer(player.id);
            console.log(`Player ${player.id} disconnected`);
        });
    }
}
