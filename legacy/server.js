import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GameServer } from './server/GameServer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

const MIME_TYPES = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
};

const httpServer = http.createServer((req, res) => {
    let filePath;

    if (req.url === '/' || req.url === '/index.html') {
        filePath = path.join(__dirname, 'client', 'index.html');
    } else if (req.url.startsWith('/shared/')) {
        filePath = path.join(__dirname, req.url);
    } else {
        filePath = path.join(__dirname, 'client', req.url);
    }

    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, data) => {
        if (err) {
            res.writeHead(404);
            res.end('Not found');
            return;
        }
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(data);
    });
});

// Attach WebSocket game server
const gameServer = new GameServer(httpServer);

httpServer.listen(PORT, () => {
    console.log(`BZFlag Web server running at http://localhost:${PORT}`);
});
