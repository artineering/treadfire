# Treadfire: brief

**In one sentence:** an original 3D tank-arena game for the browser, where friends join a match
the host runs on their own PC (shared through a Cloudflare Tunnel link) and lob arcing shells
at each other over mesas and scrap barricades.

**The feeling:** a loud, friendly LAN-party scrap. You can drop in within ten seconds of
getting a link. Each kill comes from reading an arc and leading a moving tank, and that
feels earned. Matches are short, so "one more round" is easy.

## What they asked for

- [ ] "a proper multiplayer game": a real match lifecycle (join, play, score, round end, next round),
      server-authoritative so it holds up on real internet latency with several friends
- [ ] "that can be hosted using cloudflare tunnels": one command on the host's PC starts the server and
      a tunnel and prints the link to share; it works over https/wss through the tunnel
- [ ] "run code reviewers to analyze the implementation for bugs and design deficiencies": done on the
      original code before the redesign; findings in `design/ORIGINAL.md` and fixed in the rework
- [ ] "--3d": a 3D game, with models from meshgen
- [ ] "an original game of the same kind" (instead of the BZFlag the original plan named): a
      multiplayer 3D tank arena with free-for-all and team flag-capture-style play, under its own
      name, look, maps and pickups. Nothing taken from BZFlag: not its name, flag list, look, maps or text
- [ ] "keep the original game as a copy": the original folder is untouched, and work happens in
      D:\sandbox\treadfire
- [ ] "just go ahead with meshy": Meshy models only; sounds made in code; no generated music or 2D art

What the original clearly aimed at (from its plan and code), kept where it fits:

- A third-person camera behind the tank, with mouse-aimed turret (yaw and pitch) and WASD tank driving
- Arcing (parabolic) shells, the original's own stand-out mechanic
- Several game modes, pickups, a scoreboard, chat, a lobby and several maps (sized to fit; see design)
- Shared physics used by both client and server, client prediction and interpolation

## Who plays it, where

- Groups of 2 to 12 friends, on desktop browsers mostly (mouse and keyboard), and some on phones
  (landscape, twin-stick touch)
- The host runs it on Windows (this PC) and sends a link. Sessions are 20 to 60 minutes of back-to-back
  5-minute rounds
- When only one or two people are on, server-side bots fill the arena so a round is always lively

## Style references

- **The genre** (late-90s online tank arenas): to borrow, the simple readable shapes, the team
  colors, quick respawns, and lobbing shots over cover. To avoid: BZFlag's name, its flag/powerup list,
  its flat green field with grey boxes, its sounds, its HUD, its maps.
- **Own look:** a sun-bleached desert salvage yard at golden hour. Warm sand, rust-red mesas, sun-faded
  concrete, scrap barricades, long shadows and dust in the air, with chunky slightly toy-like tanks in
  bright team paint. Readable at a glance, and light on a phone's GPU.

## Settings and decisions made on the person's behalf

- Name: **Treadfire** (working name, kept)
- Platform: both. Target: web client served by a Node.js server (`ws`), three.js vendored from meshgen
- Leeway: lots. The person asked for an original game of the same kind. Kept: the server/shared-physics
  structure, arcing shells, turret aim, the third-person camera
- No commits: the person's instructions require explicit permission
- No install/offline mode: a live server is needed to play, so the service worker is skipped. Practice
  against bots runs by hosting locally
- Budget $20, Meshy only
