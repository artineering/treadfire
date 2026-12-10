// Map definitions shared between client and server

export const MAPS = {
    classic: {
        name: 'Classic',
        width: 800,
        height: 800,
        obstacles: [
            // Center pyramid
            { type: 'pyramid', x: 0, z: 0, baseSize: 20, height: 15, rotation: 0 },

            // Scattered boxes
            { type: 'box', x: 100, z: 100, width: 20, height: 10, depth: 20, rotation: 0 },
            { type: 'box', x: -100, z: -100, width: 20, height: 10, depth: 20, rotation: 0 },
            { type: 'box', x: 100, z: -100, width: 15, height: 8, depth: 15, rotation: Math.PI / 4 },
            { type: 'box', x: -100, z: 100, width: 15, height: 8, depth: 15, rotation: Math.PI / 4 },

            // Mid-range cover
            { type: 'box', x: 200, z: 0, width: 30, height: 6, depth: 10, rotation: 0 },
            { type: 'box', x: -200, z: 0, width: 30, height: 6, depth: 10, rotation: 0 },
            { type: 'box', x: 0, z: 200, width: 10, height: 6, depth: 30, rotation: 0 },
            { type: 'box', x: 0, z: -200, width: 10, height: 6, depth: 30, rotation: 0 },

            // Corner clusters
            { type: 'box', x: 250, z: 250, width: 12, height: 12, depth: 12, rotation: 0 },
            { type: 'box', x: 270, z: 230, width: 8, height: 6, depth: 8, rotation: 0.3 },
            { type: 'box', x: -250, z: -250, width: 12, height: 12, depth: 12, rotation: 0 },
            { type: 'box', x: -270, z: -230, width: 8, height: 6, depth: 8, rotation: 0.3 },
            { type: 'box', x: 250, z: -250, width: 12, height: 12, depth: 12, rotation: 0 },
            { type: 'box', x: -250, z: 250, width: 12, height: 12, depth: 12, rotation: 0 },

            // Pyramids near corners
            { type: 'pyramid', x: 150, z: 150, baseSize: 12, height: 10, rotation: 0 },
            { type: 'pyramid', x: -150, z: -150, baseSize: 12, height: 10, rotation: 0 },
            { type: 'pyramid', x: 150, z: -150, baseSize: 12, height: 10, rotation: 0 },
            { type: 'pyramid', x: -150, z: 150, baseSize: 12, height: 10, rotation: 0 },

            // Walls
            { type: 'wall', x: 50, z: 50, length: 40, height: 8, rotation: Math.PI / 4 },
            { type: 'wall', x: -50, z: -50, length: 40, height: 8, rotation: Math.PI / 4 },
        ],
        teamBases: [
            { team: 1, x: -350, z: -350, size: 30 }, // Red
            { team: 2, x: 350, z: -350, size: 30 },   // Green
            { team: 3, x: 350, z: 350, size: 30 },     // Blue
            { team: 4, x: -350, z: 350, size: 30 },    // Purple
        ],
        flagSpawns: [
            { x: 0, z: 0 },
            { x: 100, z: 0 },
            { x: -100, z: 0 },
            { x: 0, z: 100 },
            { x: 0, z: -100 },
            { x: 200, z: 200 },
            { x: -200, z: -200 },
            { x: 200, z: -200 },
            { x: -200, z: 200 },
            { x: 50, z: -150 },
        ],
        spawnPoints: [
            { x: -300, z: -300, rotation: Math.PI / 4 },
            { x: 300, z: -300, rotation: 3 * Math.PI / 4 },
            { x: 300, z: 300, rotation: 5 * Math.PI / 4 },
            { x: -300, z: 300, rotation: 7 * Math.PI / 4 },
            { x: 0, z: -300, rotation: Math.PI / 2 },
            { x: 0, z: 300, rotation: -Math.PI / 2 },
            { x: -300, z: 0, rotation: 0 },
            { x: 300, z: 0, rotation: Math.PI },
        ]
    }
};
