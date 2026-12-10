# BZFlag Web — Browser-Based 3D Multiplayer Tank Game

## Context
Build a full-featured browser-based clone of BZFlag, the classic 3D multiplayer tank combat game. The game uses Three.js for 3D rendering, Node.js WebSocket server for authoritative multiplayer, and supports FFA, CTF, and Team Deathmatch modes with BZFlag's signature flag/powerup system, multiple maps, a map editor, lobby system, scoreboard, and chat.

## Project Structure
```
D:/sandbox/claude-lab/BZFlag/
  package.json
  server.js                    # HTTP + WebSocket server entry point

  shared/                      # Shared between client & server
    constants.js               # Physics, tick rate, arena size, teams, colors
    protocol.js                # Message types + binary encode/decode
    physics.js                 # Movement, collision math (used by both sides)
    maps.js                    # Map definitions (obstacles, spawns, bases)
    flags.js                   # Flag definitions: name, abbreviation, effects

  server/
    GameServer.js              # Manages lobbies and rooms
    GameRoom.js                # Authoritative game loop (20Hz tick)
    Player.js                  # Server-side player state
    Bullet.js                  # Server-side bullet entity
    FlagManager.js             # Flag spawn/pickup/drop logic
    CollisionSystem.js         # Bullet-tank, bullet-obstacle, tank-obstacle
    modes/
      FreeForAll.js
      CaptureTheFlag.js
      TeamDeathmatch.js

  client/
    index.html                 # Main page, loads Three.js CDN + ES modules
    css/style.css              # Dark theme, full-viewport canvas, HUD
    js/
      version.js               # VERSION = '0.1.0'
      main.js                  # Init renderer, connect network, game loop
      Renderer.js              # Three.js scene, camera (3rd person), lights
      InputManager.js          # WASD + mouse, pointer lock
      NetworkClient.js         # WebSocket binary messaging
      ClientPrediction.js      # Input prediction + server reconciliation
      Interpolation.js         # Remote player position interpolation
      TankModel.js             # Tank mesh: body + turret + barrel group
      BulletRenderer.js        # Bullet mesh pool
      MapRenderer.js           # Obstacles: boxes, pyramids, walls, teleporters
      FlagRenderer.js          # Floating flag pickups
      HUD.js                   # Crosshair, radar minimap, flag indicator, kill feed
      Scoreboard.js            # Tab-key overlay
      Chat.js                  # Enter-to-chat, team/all channels
      Lobby.js                 # Room list, create/join, team select, ready up
      MapEditor.js             # Top-down 2D canvas editor, export/import JSON
      SoundManager.js          # Web Audio API synthesized sounds
      EffectsManager.js        # Explosions, trails, muzzle flash, particles
```

## Key Technical Decisions

- **Authoritative server**: Server runs physics at 20Hz, validates all movement/shooting/hits. Clients predict locally and reconcile.
- **Shared physics**: `shared/physics.js` used identically on client and server to minimize prediction errors.
- **Binary protocol**: Start with JSON during development, switch to binary ArrayBuffer once stable. Abstracted in `shared/protocol.js`.
- **Client prediction**: Client stores unacknowledged inputs, replays them on server snapshot receipt using `lastInputSeq` for reconciliation.
- **Interpolation**: Remote players rendered 100ms behind, lerping between buffered snapshots.
- **No bundler**: Vanilla ES modules served by the Node.js HTTP server. Three.js via CDN.
- **Procedural audio**: All sounds synthesized via Web Audio API (no asset files needed).

## Core Constants (`shared/constants.js`)
- `TICK_RATE = 20`, `ARENA_DEFAULT = { width: 800, height: 800 }`
- `TANK_SPEED = 25`, `TANK_TURN_SPEED = Math.PI`, `TANK_RADIUS = 2.5`
- `BULLET_SPEED = 100`, `BULLET_LIFETIME = 3.0`, `FIRE_COOLDOWN = 0.5`
- `JUMP_VELOCITY = 15`, `GRAVITY = 40`
- Teams: Rogue (yellow), Red, Green, Blue, Purple

## Phased Implementation

### Phase 1: Core Engine (10 new files)
Single-player 3D scene with movable tank and obstacles.
- `server.js` — static file server only
- `shared/constants.js`, `shared/maps.js` — game values, first "Classic" map
- `client/index.html`, `css/style.css` — dark theme, Three.js CDN
- `client/js/version.js`, `main.js`, `Renderer.js`, `InputManager.js`, `TankModel.js`, `MapRenderer.js`, `HUD.js`
- Tank model: Group with BoxGeometry body + turret group (head + cylinder barrel)
- Camera: 3rd-person follow with lerp, toggle to 1st-person
- Ground plane with grid, arena boundary walls
- **Verify**: `node server.js` → browser shows 3D arena, WASD moves tank, mouse aims turret, version in corner

### Phase 2: Shooting & Collision (3 new, 2 modified)
- `shared/physics.js` — `moveTank()`, `moveBullet()`, AABB collision, ray-box, point-sphere
- `client/js/BulletRenderer.js` — mesh pool, spawn/update/expire
- `client/js/EffectsManager.js` — basic explosion effect
- Tank jumping: velocityY, gravity, ground clamp
- **Verify**: Click shoots bullets from turret, bullets hit obstacles and explode, bullets expire at range

### Phase 3: Multiplayer Networking (9 new, 3 modified)
- `shared/protocol.js` — message type enums, encode/decode
- `server/GameServer.js`, `GameRoom.js`, `Player.js`, `Bullet.js`, `CollisionSystem.js`
- `client/js/NetworkClient.js`, `ClientPrediction.js`, `Interpolation.js`
- Server tick loop: dequeue inputs → physics → collisions → kills → broadcast snapshot
- Snapshot includes `lastInputSeq` per player for client reconciliation
- **Verify**: Two browser tabs, both see each other move smoothly, kills register

### Phase 4: Game Modes (4 new, 2 modified)
- `server/modes/FreeForAll.js` — rogue team, kill scoring (+1/-1), random spawn
- `server/modes/CaptureTheFlag.js` — team bases, flag carry/capture/drop logic
- `server/modes/TeamDeathmatch.js` — team kill scoring
- `client/js/Scoreboard.js` — Tab overlay, sorted by score, team sections
- Mode handler interface: `onPlayerJoin`, `onPlayerKill`, `onFlagPickup`, `onFlagCapture`, `getSpawnPoint`, `checkWinCondition`
- **Verify**: FFA scoring works, CTF flag carry→capture flow works, scoreboard updates

### Phase 5: Flag/Powerup System (3 new, 4 modified)
- `shared/flags.js` — 16 good flags (V, QT, F, GM, L, ST, CL, SH, SW, WG, SR, TH, MG, SB, BU, SE) + 11 bad flags (CB, O, LT, RT, M, B, NJ, WA, TR, RC, FD)
- `server/FlagManager.js` — spawn on map, pickup on overlap, drop on death/voluntary, bad flags timed
- `client/js/FlagRenderer.js` — floating bobbing banner meshes with abbreviation labels
- Player modifiers: speedMultiplier, turnMultiplier, fireCooldownMultiplier, bulletType, etc.
- **Verify**: Flags visible on map, pickup applies effects, bad flags auto-drop after timer

### Phase 6: Maps & Editor (1 new, 2 modified)
- 5 built-in maps: Classic, Urban, Fortress, Arena, Pillars
- Obstacle types: box, pyramid, wall, teleporter (paired by linkId), base
- Teleporter mechanic: tank/bullet entering one exits the linked one
- `client/js/MapEditor.js` — top-down 2D canvas, tool palette (select/box/pyramid/wall/teleporter/base/flag/erase), grid snap, export/import JSON
- **Verify**: Different maps load correctly, teleporters work, editor exports valid JSON that loads in-game

### Phase 7: Lobby & UI (2 new, 3 modified)
- `client/js/Lobby.js` — landing screen (name input, create/join), room lobby (team select, ready, map preview), game start countdown
- `client/js/Chat.js` — Enter to chat, All/Team channels, system messages (joins, kills, captures)
- HUD expansion: radar minimap (2D canvas overlay), kill feed (top-left), death screen with respawn timer
- Server lobby protocol: ROOM_LIST, CREATE_ROOM, JOIN_ROOM, TEAM_SELECT, READY_TOGGLE, START_GAME
- **Verify**: Full lobby flow works, chat delivers messages, radar shows nearby players/flags

### Phase 8: Polish (1 new, 6+ modified)
- `client/js/SoundManager.js` — Web Audio synthesized sounds: shoot, explosion, pickup, capture, ricochet, jump, teleport, countdown
- Effects: particle explosions, bullet trails, muzzle flash, flag sparkle, teleporter glow shader, tank destruction fragments, spawn rings, shield bubble
- Object pooling for bullets and particles
- Settings panel: sensitivity, volume, render quality
- End-of-game summary screen
- **Verify**: Sounds play on all actions, effects look good, no lag with 8+ players

## Phase Dependency Graph
```
Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5
                         ↘ Phase 6 (parallel with 4-5)
                         ↘ Phase 7 (needs Phase 4)
                                          ↘ Phase 8 (final pass)
```

## Critical Files
- **`shared/physics.js`** — Shared physics is the most critical; prediction quality depends on client/server parity
- **`server/GameRoom.js`** — Authoritative game loop, heart of the server
- **`shared/protocol.js`** — Every client-server interaction depends on this
- **`client/js/ClientPrediction.js`** — Determines whether gameplay feels responsive
- **`client/js/Renderer.js`** — Visual foundation for everything

## Verification (End-to-End)
1. `cd D:/sandbox/claude-lab/BZFlag && npm install && node server.js`
2. Open browser to localhost, see lobby, create a game room
3. Open second tab, join the same room, pick different teams
4. Both ready → game starts with countdown
5. Tanks move smoothly, shooting kills opponents, scores update
6. Flags on map, pick up a flag, see effect apply
7. CTF mode: carry flag to base, capture scores
8. Chat works, scoreboard shows stats, radar shows players
9. Map editor: create a map, export, load it in a new game
