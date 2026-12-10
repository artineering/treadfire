// Message types for client-server communication
// Using JSON encoding for now; protocol.js abstracts this so we can switch to binary later.

export const MSG = {
    // Client → Server
    JOIN:           'join',
    INPUT:          'input',
    STATE:          'state',
    SHOOT:          'shoot',

    // Server → Client
    WELCOME:        'welcome',
    PLAYER_JOINED:  'player_joined',
    PLAYER_LEFT:    'player_left',
    SNAPSHOT:       'snapshot',
    PLAYER_KILLED:  'player_killed',
    PLAYER_SPAWNED: 'player_spawned',
    BULLET_SPAWNED: 'bullet_spawned',
    BULLET_HIT:     'bullet_hit',
};

export function encode(msg) {
    return JSON.stringify(msg);
}

export function decode(data) {
    return JSON.parse(data);
}
