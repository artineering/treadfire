# The original: survey and code review

The original is at `D:\sandbox\BZFlag`, unchanged. It's a browser tank game: a Node `ws` server (`server.js`,
`server/`), a three.js client (`client/`), and physics shared by both (`shared/`). Two commits exist,
plus uncommitted work (prediction and interpolation modules, protocol).

Two reviewers went over it independently:

- **Architecture and netcode.** Read-only.
- **Bug hunter.** They ran a copy of the server from `/tmp` with throwaway clients, and marked findings
  they reproduced as *verified*.

## What works

- A 3D scene with a third-person camera, WASD tank driving, a mouse-aimed turret (yaw and pitch), jumping.
- Arcing shells (`BULLET_GRAVITY`). This is the original's own stand-out mechanic, and Treadfire keeps it.
- Shared `moveTank`, collision with oriented boxes, pyramids and walls, and a sphere-versus-tank hit test.
- One 800×800 map with spawn points, team bases and flag spawns. The teams and flags aren't implemented.
- `NetworkClient` already builds the right same-origin `ws:`/`wss:` address, so it works behind a tunnel.

## Must-fix (security and crashes)

| # | Problem | Where | Status |
|---|---|---|---|
| 1 | Malformed JSON (`null`, `{"name":5}`) throws outside the try block and crashes the process | `server/GameServer.js:31-49` | verified |
| 2 | No `ws.on('error')`: a bad frame (opcode 3, invalid UTF-8) crashes the server; `maxPayload` is 100 MiB | `GameServer.onConnection` | verified |
| 3 | The room `stop()`s when empty and never restarts: no snapshots, hits or respawns until a restart | `server/GameRoom.js:64-66` | verified |
| 4 | Path traversal: `path.join(__dirname, req.url)` serves any file, `.env` included | `server.js:22-30` | verified |
| 5 | `rotation: 1e20` from one client hangs every other browser (infinite `while` in `_lerpAngle`) | `client/js/Interpolation.js:80-84` | logic verified |
| 6 | Client-authoritative movement. Anti-cheat only logs. A NaN position makes a tank invulnerable. Shot yaw and pitch aren't validated | `server/Player.js:50-79`, `GameRoom.handleShoot` | read |
| 7 | Collision for rotated boxes and walls is mirrored relative to the visuals: you pass through the wall you see and hit an invisible one | `shared/physics.js:76-80, 228-233` | computed |
| 8 | Remote tanks stutter. Unsynchronised 20 Hz clocks on client and server, interpolation by *arrival* time, and only 100 ms of delay. This is the likely cause of the motion problem in `videos/` | `main.js:275`, `GameRoom.js:236`, `Interpolation.js:23,48` | read |

## Should-fix (design deficiencies)

- **No heartbeat.**
  - Half-open sockets stay forever as ghost tanks.
  - The client never reconnects and shows no message.
- **Shots silently dropped.**
  - The server's cooldown drifts from the client's.
  - The shooter sees a shell that nobody else does.
  - No reject message is sent.
- **Hit detection tunnels.**
  - Point-sampled shells move 5 units per tick against a 5-unit tank and 1-unit walls.
  - The client and server integrate with different dt, so they disagree about what was hit.
- **Frame hitches.** A PointLight for every bullet, explosion and muzzle flash changes the shader program
  key, which recompiles shaders.
- **Periscope flicker.** The picture-in-picture is drawn every 3rd frame, then cleared.
- **No limits.** No maximum players, no rate limits; a team is assigned on connect.
- **Deployment.**
  - `PORT` is hard-coded.
  - A query string gives a 404.
  - There are no `Cache-Control` headers, so Cloudflare can serve stale JS.
- **The simulation stops when the pointer unlocks.** The server keeps applying the last held input, such
  as "forward".
- **Bandwidth.** About 190 bytes per player per tick in verbose JSON, roughly 23 Mbit/s up for a 12-player
  host. Compact arrays bring it to about 2.8 Mbit/s.
- **Frame-dependent smoothing.** The camera lerp depends on frame rate.
- **A single room** with a hard-coded `map: 'classic'`.

## Nits

- `ClientPrediction.js` is dead code: there's no input seq in snapshots, and it would rubber-band because
  it replays with a different dt.
- Dead tanks flash back for about 100 ms.
- Respawn lerps across the map.
- `rotation` and `turretYaw` grow without bound.
- Shell arcs drift between client and server.
- Tanks don't collide with each other.
- Spawns can stack players on top of each other.
- `sendJoin` is never called.
- `TankModel.dispose` disposes the same geometry twice.

## Possibly intended quirks

- **Short shell range.** At 100 units per second with gravity 30, flat shots land close. The arc is the
  point. Treadfire keeps short flat range and long lobbed range (see GAME_DESIGN.md).
- **The jump** (`JUMP_VELOCITY 15`). It becomes the Hop Jets mod rather than a default move.
- **Teams and flags borrowed from the classic game.** They are replaced by Treadfire's own modes (Scrap
  Brawl, Beacon Run) and mods.

## What Treadfire keeps and how it fixes the rest

- **Kept:**
  - shared physics imported by both sides;
  - third-person turret aim;
  - arcing shells;
  - the same-origin ws address;
  - the overall server, room and player structure (rewritten).
- **Fixed by design** (see GAME_DESIGN.md "Tech plan"):
  - Server authority over movement, shells and damage, with every message validated.
  - The client predicts with the same fixed 30 Hz step and reconciles on the acknowledged seq.
  - Interpolation runs on the server timeline.
  - Shells are analytic, with swept collision.
  - Orientation is one convention (three.js `rotation.y`), tested.
  - No dynamic lights.
  - Heartbeat, reconnect, and a room lifecycle that never freezes.
  - Static files are served from an allowlist, with cache headers and a `/healthz` check.
  - `maxPayload` of 4 KB, rate limits, and a player cap.
