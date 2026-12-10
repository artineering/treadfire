# Treadfire

*Lob fire over the dunes. Friends in, link out.*

## Pitch

Up to 12 friends drop into a moonlit desert salvage yard in chunky retro tanks: solid-color
low-poly shapes with crisp glowing edges. You aim the
turret with the mouse and lob **arcing shells** over mesas, scrap barricades and fuel silos: a flat
shot to lead a moving tank, or a high plunging lob onto someone hiding behind a mesa. Cracking a
salvage crate gives you a short-lived mod such as twin barrels, bouncing shells or hop jets. The
host runs one command on their PC, a Cloudflare Tunnel turns that into a link, and anyone who opens
it is driving in the current round within ten seconds. Bots fill empty seats, so it's lively with
only two players.

## Settings

- Platform: both. Desktop first (mouse aim, pointer lock); phones in landscape get twin-stick touch controls
- Target: web client (plain ES modules, no build step, three.js 0.186.1 vendored) served
  by a Node.js server (`ws`), which is the authority for the whole match
- Scope: medium. A real multiplayer game: 2 modes, 3 maps, 5 mods plus repair, bots, lobby flow,
  scoreboard, chat and host controls. That is the plan the original was reaching for, at a size that
  can be finished well
- Kinds: arena shooter, vehicle combat, multiplayer (no genre guide applies)
- Budget: $20 offered. After the art change on 2026-12-08 every model is built in code, so only 30
  Meshy credits (about $0.60) were spent, on one rejected hull try
- Tools available: meshgen (Meshy), no longer used. No image or audio generators, so every model,
  the logo, icons, ground and sky are made in code, and all
  sound and the one music loop are synthesized and sequenced with Web Audio. Two OFL fonts are
  downloaded once at build time and bundled. Play-test: npx playwright (headless Chromium) plus Node
  bot clients
- Credit: none
- Decisions made on the player's behalf:
  - The name Treadfire
  - The night salvage-yard setting (the person chose the minimalist low-poly night look and the
    retro tank)
  - Original mods and modes in place of BZFlag's flag list. Its name, look, maps and text are not used
  - Arena sizes in meters, about 3× tighter than the original's 800-unit field
  - Health instead of one-hit kills
  - Two arcs: a flat **Low** arc and a plunging **High** lob, switched with one key
  - All ground is flat (y = 0): no terrain heights, ramps or raised areas. Height comes from props
  - Jumping is a mod (Hop Jets), not always on
  - No service worker or offline mode: the game needs a live server
  - Music is one short loop sequenced in code (title and round-over), since there's no music generator
  - No commits (the person's own rule)

## The player's fantasy

You're a scrappy tank ace on a moonlit desert. You toss a shell high over a mesa and hear it land right on a
rival's roof, and the whole chat groans.

## Core loop

- **10 seconds:** drive (WASD turns the hull and moves it); look and aim (the mouse swings the aim,
  the camera and then the turret, and moving the mouse forward and back pushes the **ranging
  marker** out and in). The marker, a glowing ring where the shell will land, is the aim point:
  there's no crosshair in the middle of the screen. Click to fire, watch the arc, adjust. Dodge
  incoming shells by moving: their arcs are visible, and a falling whistle sounds in the last 1.2 s
  before one lands near you.
- **1 minute:** fight over a salvage crate, grab a mod, and use it for 20 seconds. Die, respawn in 3
  seconds at a safe spawn with 2 seconds of spawn shield.
- **Session:** back-to-back 5-minute rounds that rotate map and mode, with a scoreboard and awards
  between rounds ("Longest lob", "Most direct hits", "Scrap king"). Friends stay for "one more".
- **The mechanic it lives or dies by:** the arcing shell. It has to feel weighty: a strong recoil and
  thump, a readable glowing tracer, an honest ranging marker, and a satisfying blast with splash. Shells
  are slow enough to see and dodge, but fast enough that leading a target feels skilled.

### Aiming, arcs and the ranging marker

The player aims at a **distance**, not an angle. The shared ballistic solver turns the aim into a
barrel angle and charge, so the marker always moves the way the mouse moves.

- **Ballistics** (shared constants): gravity on shells 28 m/s², muzzle at 2.2 m, full charge 72 m/s.
  Shells don't inherit the tank's velocity.
- **Low arc** (default): full charge, barrel from −4° to +45°. Aim distance 18 to 187 m. Splash
  up to 35 damage over 5 m.
  - 30 m: 0.4 s of flight. 60 m: about 0.8 s. 105 m: 1.5 s (apex 9 m). 187 m: 3.7 s (apex 48 m).
  - For moving targets. At a typical 60 m duel a tank at top speed moves about 8 m during the
    flight, so you lead by about two tank lengths.
- **High arc** (Q, or the Arc button on phones): the barrel fixed at 70°, with the charge set to
  reach the aim distance (23 to 66 m/s). Aim distance 12 to 100 m. A bigger blast: splash up to
  45 damage over 7 m (a direct hit is 55 on either arc).
  - 25 m: 2.3 s (apex 19 m). 40 m: 2.9 s (apex 30 m). 60 m: 3.5 s (apex 43 m). 100 m: 4.5 s (apex 71 m).
  - Steep enough to drop onto a tank parked 10 m behind an 18 m mesa edge from 40 m out (the shell
    passes the edge at about 22 m). Slow, so it's for tanks sitting still behind cover. It pays off
    because the whistle warns only in the last 1.2 s (a parked tank that reacts at once gets about
    5 m clear, still inside the 7 m blast), every one of your impacts reveals enemies near it on
    your radar, and a lob kill gets its own "LOB!" callout (see "Juice").
  - Switching arcs keeps the aim distance (clamped to the new range). The barrel visibly swings up
    or down, and the HUD chip reads LOW or HIGH.
- **Aim yaw, turret and camera.** The mouse (or a touch drag) sets the **aim yaw** at once. The
  camera follows the aim yaw, and the turret slews toward it at up to 150°/s. The aim yaw is held
  within 45° of the turret's yaw (20° while zoomed), so a fast flick can't leave the turret far
  behind or the marker off screen. The input sends the aim yaw; shots leave along the turret's yaw.
- **Mouse to distance:** moving the mouse forward pushes the marker out; back pulls it in (Invert in
  Settings). The mapping is logarithmic (each pixel changes the distance by about 0.4%), so near
  aim is fine and far aim is quick: the whole Low range is about 600 px at default sensitivity.
  Touch: see "Touch".
- **The marker** sits at the **first collision on the swept arc** of a shot fired now (the turret's
  current yaw and barrel), using the same swept-collision function as the server (props, tanks at
  their drawn positions, the ground), evaluated every frame from the predicted muzzle.
  - It lies flat on whatever it hits: the ground, a wall face, a silo, a roof.
  - On a tank you can see (in your line of sight, the same test as the radar) the ring turns red.
    On a tank you can't see, it stays neutral and lies on the roof like any surface, so the marker
    never works as a wallhack.
  - Its ring is the arc's true splash radius (5 m Low, 7 m High), never smaller than 12 px across
    on screen, with an 8 px center pip that keeps the same size at any range.
  - While the turret is still turning, a faint **aim tick** on the ground at the aim yaw and
    distance shows where the marker is heading; it hides once the turret is within 1°.
  - Through cover: drawn a second time with depth testing off, dashed and at 35% opacity, so a
    marker behind a barricade or on the far side of a mesa is still visible.
  - Ricochet: the first contact (a wall or the ground) gets a small dim bounce ring, and the full
    bright ring sits where the bounced shell explodes. If the first contact is a tank, the shell
    explodes there and there's one ring.
  - Twin Barrel: two pips, one per barrel (1.2 m apart).
  - A dotted preview of the first 35% of your own arc, dots every 2 m, fading out.
  - Beside the pip: the reload ring, the distance ("86 m") and the arc chip (LOW / HIGH).

### Tank movement

All in `game/shared/constants.js`, run by the shared `applyInput` and `moveTank` on both sides.

- Top speed 10 m/s forward, 6 m/s reverse. Acceleration 14 m/s², braking and coasting 18 m/s².
  Speed is along the hull's heading (tracks don't drift).
- Hull turn 90°/s, also on the spot.
- The turret turns toward the aim yaw at up to 150°/s, and holds its world yaw while the hull
  turns. The slew cap and the 45° aim clamp live in the shared `applyInput`, so prediction matches
  the server.
- Collider: a circle of radius 2.1 m against prop colliders (oriented boxes, cylinders and stacks,
  each with a height; see "Map rules") and the arena boundary. Hitting a wall slides along it: the
  speed into the wall is lost. Hull corners can overlap a wall by up to 0.6 m; that's accepted for
  smooth sliding.
- Tank against tank: circles of 2.1 m, separated by the server. The client doesn't predict other
  tanks as obstacles and accepts the small correction.
- Shell hits on tanks use an oriented hull box taken from the scaled hull model's bounds (target
  4.4 × 3.0 × 1.3 m) plus a turret box (2.4 × 2.4 × 1.0 m on top), the same shapes the marker tests.
- Tank gravity 20 m/s² (it only matters with Hop Jets).
- Hop Jets: 13 m/s straight up, apex 4.2 m. The tank keeps its ground speed in the air, and turns at
  half rate. The hull's underside is above 2.4 m for 0.85 s; crossing a barricade needs 5.2 m of
  travel up there (1 m of wall plus 2.1 m of collider on each side), so a hop at 7 m/s (6.0 m) or
  more clears one, and from a standstill it doesn't. What else a hop clears is under "Map rules".
  1 s cooldown after landing.
- **Prop tops can't be stood on.** When a tank comes down over a prop's footprint, it's pushed out
  sideways (along its travel, at up to 6 m/s) and lands on the ground beside it. The push-off is
  part of the shared `moveTank`, so prediction matches.
- **Frozen:** during the countdown, while dead, and during an unstick nudge, `applyInput` ignores
  drive, fire and hop (the turret still aims during the countdown). The server sends this state in
  `me` (see "Snapshots").
- Nitro Treads: ×1.6 top speed, acceleration and turn rate. A beacon carrier: ×0.85, and no Nitro.

## Controls

### Desktop (keyboard and mouse)

| Action | Keyboard / mouse |
|---|---|
| Drive forward / reverse | W / S (or ↑ / ↓) |
| Turn hull | A / D (or ← / →) |
| Aim (left / right) and distance (forward / back) | Mouse (pointer lock, taken by the Join click) |
| Switch arc (Low / High) | Q (or middle click) |
| Fire | Left click (hold to keep firing at the reload rate) |
| Hop (only with Hop Jets) | Space |
| Zoom sight (narrower view, slower aim) | Right mouse button (hold) |
| Scoreboard | Tab (hold) |
| Chat | Enter (type, Enter sends, Esc cancels) |
| Pause menu (settings, host controls, self-destruct, leave) | Esc (releases the pointer) |
| Mute | M |

- **Join locks the pointer.** The Join click handler calls `requestPointerLock()` (a user gesture,
  which browsers require), so the mouse aims from the first second. Resume in the pause menu does
  the same.
- **"Click to take aim".** Whenever you're playing and the pointer isn't locked (after alt-tab, or
  a refused lock), a centered prompt reads "Click to take aim"; the aim and fire hints wait until
  the pointer is locked.
- **The click that locks the pointer never fires.** Fire input is ignored until 200 ms after
  `pointerlockchange` reports the lock.

### Touch (phones and tablets, landscape)

| Action | Touch |
|---|---|
| Drive and turn | Virtual stick in the left 40% of the screen (below the top bar): it appears where the thumb lands, radius 60 px. Up/down is throttle, left/right turns |
| Aim | Drag anywhere on the right 60% (not on a button): horizontal is aim yaw (a full-width swipe turns 180°), vertical is distance (60% of the screen height covers the whole range). Each axis has its own sensitivity setting |
| Fire | Round 84 px **aim-and-fire pad** at the right edge, its center 120 px above the bottom of the safe area so there's room to drag down. Touch it and drag to aim; **lift to fire**. A quick tap fires at once. Sliding back onto the pad's center (within 16 px) or off the screen edge before lifting cancels. Holding the pad still for 0.3 s without dragging off it starts repeat fire at the reload rate |
| Switch arc | 64 px Arc button left of the pad, showing LOW or HIGH |
| Zoom | 64 px toggle above the Arc button |
| Hop | 64 px button above the pad, shown only with Hop Jets |
| Scoreboard / quick chat / menu | 44 px icon buttons at the top-right |
| Chat | Read-only feed. The quick-chat button sends one of 6 canned lines ("Nice shot!", "Help!", "Go go go", "Oops", "GG", "Beacon!") |

- **Touch aim help:**
  - Axis dominance: within a drag, once the movement is mostly horizontal, vertical movement under
    6 px is ignored, and the other way round, so turning doesn't nudge the distance.
  - Range snap: when the ring is within 4 m of a visible enemy tank and the thumb isn't moving
    vertically, the distance eases onto that tank over 0.2 s. Yaw and lead stay manual. On by
    default on touch, off in Settings.
- **The Join tap on touch** calls `requestFullscreen()` and then `screen.orientation.lock('landscape')`
  where supported, ignoring failures. iPhone Safari has neither, so the layout always comes from
  `visualViewport` (re-laid out on its resize), and the portrait overlay stays as the fallback.
- Buttons are semi-transparent and sit in the bottom corners and the top bar, away from the screen
  center where the action is. Every button sits inside the safe area (`env(safe-area-inset-*)`).
- Portrait shows a "turn your phone sideways" overlay (touch devices only).
- The page doesn't scroll or zoom (`touch-action: none` on the game, `user-scalable=no`).

## Structure and difficulty

There are no levels. It's a session of rounds. Every connected player is in the same match.

**Modes**

1. **Scrap Brawl** (free-for-all). Every tank for itself. +1 scrap per kill, −1 for a self-kill.
   The first to 15 scrap wins, or the most scrap after 5 minutes. Ties go to the fewest deaths, then
   a draw.
2. **Beacon Run** (two teams: **Rust** (hot red-orange) and **Teal**).
   - Each team's beacon (a tall glowing totem) stands on its home pad (radius 5 m).
   - Drive within 3 m of the enemy beacon to pick it up. While carrying it, the carrier is 15%
     slower, can't use Nitro, and a light pillar above them shows everyone where they are.
   - Bring it to your own pad while your own beacon is home, and you score a capture.
   - A killed carrier drops the beacon where it died, moved to the nearest reachable spot (the
     nearest free navigation cell), never on a prop. A teammate touching their own dropped beacon
     returns it instantly; a dropped beacon left alone returns after 20 s.
   - The first to 3 captures wins, or the most captures after 6 minutes.
   - **Teams:** the join screen offers Rust, Teal or Auto (the default) while Beacon Run is on or
     next. Picks are free, so friends can stack one team: bots even out the tank counts (see
     "Bots"). Auto joins the team of a human who joined in the last 15 s, so friends opening the
     link together land together; otherwise the team with fewer humans. With bots off, a pick is
     refused only if it would make the human counts differ by more than 2. The host's **Humans vs
     bots** option puts every human on Rust and the bots on Teal. The pause menu has **Switch
     team** (once per round, no death counted, same rules).

**Maps.** Every map is flat ground (y = 0) inside a collision boundary: the playable size given for
each map. The boundary is drawn as a code cliff band standing exactly on the line, with mesa models
and boulders outside it for the skyline, so no dressing eats into the arena (see "Art direction").
Coordinates are meters from the center, x to the east, z to the south. Every map has at least 12
spawn points; in Beacon Run each team uses the half nearest its pad.

1. **Dustbowl Yard** (playable: a circle 200 m across). The first map and the most readable.
   - The center: a flat concrete crane yard (a 44 m disc of concrete decal) under a code gantry
     crane 16 m tall: four legs 20 m apart east-west and 16 m north-south (cylinder colliders), and
     beams 12 to 13 m up (box colliders, so shells hit them). Tanks drive under the beams.
   - A ring of scrap barricades at 45 m from the center, with four 12 m gaps at north, east, south
     and west. Barricades are hop-over height.
   - Four bunkers at 65 m on the diagonals; boulders, wrecks and crate stacks between.
   - Beacon pads: Rust at (−78, 0), Teal at (78, 0), each backed by a bunker and a U of three
     barricades that opens toward the center (a 12 m opening facing the west or east ring gap).
   - Crates: Twin Barrel at the center; Hop Jets inside the north gap; Nitro inside the south gap;
     Ricochet at 65 m north-east; Bulwark at 65 m south-west; Repair at 65 m north-west and south-east.
   - 16 spawns on a circle at 85 m (15 m inside the boundary).
2. **Twin Mesas** (playable: a rectangle 240 × 150 m). Built for Beacon Run, and also used for Brawl.
   - A big mesa (18 m tall, about 40 m across, sheer sides) at (±68, 0) shields each base.
   - Three lanes: the dry riverbed down the middle (z = 0, between the mesas, lined with boulders at
     z = ±12), and two flanking passes (z = ±50) with bunkers and barricades. Every route into a base
     goes around its mesa.
   - Beacon pads: Rust at (−105, 0), Teal at (105, 0), 17 m behind each mesa's back face and 15 m
     inside the boundary, with bunkers at (±105, ±22). From the riverbed, a High lob over the mesa
     reaches the pad.
   - Crates: Twin Barrel at (0, 0); Nitro at (0, −55); Ricochet at (0, 55); Hop Jets at (−45, 25) and
     (45, −25); Repair at (−95, 40) and (95, −40).
   - 14 spawns: 7 per end, behind and beside each mesa.
3. **Rustwater Flats** (playable: a rectangle 260 × 200 m). A dry lakebed with long sightlines and
   sparse cover, where leading and High lobs matter most.
   - Pipelines: long code pipes 1.4 m tall on supports (hop-over and shoot-over cover). Two run along
     z = 0 from x = ±20 to ±80 (a 40 m gap in the middle), and two run diagonally near the bases,
     each with 12 m gaps.
   - Beacon pads: Rust at (−105, −70), Teal at (105, 70), each inside a triangle of three silos about
     14 m from the pad, with gaps of at least 10 m between silos.
   - Scattered wrecks and boulders; a few lone silos in the open.
   - Crates: Twin Barrel at (0, 0); Hop Jets at (−60, 50) and (60, −50); Bulwark at (0, 80);
     Ricochet at (0, −80); Repair at (−70, −20) and (70, 20).
   - 16 spawns around the edge, 8 per half, at least 12 m inside the boundary.

**Map rules** (checked by a test, see "Tests"):

- **Collider types** (in `game/shared/props.js`, from the same dimensions each model function uses): oriented box,
  cylinder, and **stack**: 2 to 4 boxes or cylinders, each with its own height range, fitted to an
  stepped model such as a mesa (wider at the base). Tanks collide with the lowest piece; shells
  with every piece. Each prop is accepted only when its collider wireframe (`__game.colliders(on)`)
  matches the model in the lineup.
- Gaps between any two colliders, and between a collider and the boundary, are either 0 (they touch
  and form one wall) or at least 8 m.
- No closed rings: every free navigation cell is in one connected area, reached from spawn 0. That
  covers every spawn, crate pad and beacon pad, and every spot a hop can reach.
- Boundary dressing (mesa models, boulders) lies wholly outside the collision line, checked from
  its measured bounds; only the code cliff band stands on the line.
- **What a hop clears** (13 m/s, tank gravity 20 m/s²; the travel while above the prop's height
  must exceed its depth plus 4.2 m of collider):
  - pipes (1.4 m) from 5 m/s;
  - barricades (2.4 m, 1 m thick) from 6.1 m/s, so at 7 m/s or more;
  - wrecks (2 m) crosswise from about 7 m/s, lengthwise only near top speed;
  - boulders and crate stacks (3 m) only at Nitro speed;
  - never: bunkers (4 m; only 0.3 s above the roof), silos, mesas, crane legs and the cliff band.
  Since prop tops can't be stood on (see "Tank movement"), a hop always lands on reachable ground.

**Rotation:**

| Round | Map | Mode |
|---|---|---|
| 1 | Dustbowl | Brawl |
| 2 | Twin Mesas | Beacon Run |
| 3 | Rustwater | Brawl |
| 4 | Twin Mesas | Brawl |
| 5 | Dustbowl | Beacon Run |
| 6 | Rustwater | Beacon Run |

Then it repeats. The host can pick the next map and mode, or lock one.

**Difficulty and fairness.** New players learn fast because:

- the ranging marker shows where a shot will land, even behind cover;
- shells are visible and dodgeable;
- splash damage rewards near-misses;
- every one of your impacts flashes and shows on the radar, with any enemy near it, so a blind lob
  still tells you something;
- respawn is quick and spawns are safe (the spawn point farthest from enemies, with 2 s of spawn
  shield that ends early if you fire).

Bots come in three skill levels, which differ in aim error, reaction time, fire cadence and lead
(numbers under "Bots"). The host's default is **Auto**: Easy while only one human is in the room
(stepping up to Medium after the round's first minute, or once that human is 3 kills ahead),
Medium with more. At most 2 bots target the same human at once, and bots go easy on each human's
first 60 s of the session.

## Win, lose and progress

- **Tanks:** 100 HP.
  - A direct shell hit does 55 damage. Splash does up to 35 over 5 m (Low) or up to 45 over 7 m
    (High), falling off linearly. Your own splash hurts you at half damage.
  - Dying gives the killer scrap, drops any beacon you carry, and starts a 3 s respawn countdown,
    with the killer's name and a camera that looks at them.
  - **Self-destruct** (pause menu, hold 2 s, on desktop and touch): you're wrecked and respawn after
    the usual 3 s. It doesn't cost scrap. It's the safety net for anything the map rules miss.
- **Round end:** the scoreboard and 3 awards show for 12 s. Then the next map loads, with a 5 s
  countdown before tanks can move.
- **Saved (localStorage, `treadfire.v1`):**
  - name and preferred tank paint (for Brawl);
  - settings: mouse sensitivity, touch aim sensitivity (yaw and distance), invert distance, range
    snap, master, effects and music volume, mute, and graphics quality (auto/low/medium/high);
  - which first-visit hints have been seen;
  - lifetime stats on this browser: kills, captures, best lob.
- **Reconnect:** a resume token in sessionStorage keeps your score if you drop for less than 30 s.

## Screens

All HTML over the canvas (readable by the text scanner), in the two bundled fonts.

- **Loading:** the logo plus a progress bar while the fonts and the models for the current map load
  (about 4 MB; see "Load order"). The title stays still until they're in.
- **Title / join:**
  - the Treadfire logo (a CSS-styled wordmark in Russo One);
  - a name field, **prefilled** with a random two-word name ("Dusty Gecko") the first time, then
    remembered, so Join is one click;
  - a paint picker (6 swatches), and the team pick (Rust / Teal / Auto) when Beacon Run is on or next;
  - the **Join match** button, and a server line ("Dustbowl Yard · Scrap Brawl · 5 players · round
    2:41 left");
  - Settings, How to play, and **Copy invite link** (copies the current address);
  - a slow drive-by of the arena behind it.
- **Joining** puts you straight into the current round: during play you spawn at once at a safe
  spawn with the spawn shield; during the countdown you spawn and wait for GO; during round-over you
  see the round-over screen and start with the next round. The Join click locks the pointer on
  desktop, and asks for fullscreen and landscape on touch. Opening the link to driving: under 10 s
  on a normal connection.
- **First-visit hints** (once per browser, each fades by itself after 8 s at most, never blocking;
  on desktop they wait until the pointer is locked):
  - on the first spawn: "Move the mouse forward and back: the ring is where your shell lands" (on
    touch: "Drag up and down on the right: the ring is where your shell lands"), gone once the aim
    distance has changed by 20 m;
  - "Click to fire" (touch: "Drag from the round pad, lift to fire"), gone after the first shot;
  - after the first shot: "Q lobs high, for tanks behind cover" (touch: "Arc lobs high"), gone on
    the first switch;
  - the first time a crate is within 30 m: "Drive over crates for mods".
- **How to play:** controls for the current device, what the ranging marker and the two arcs mean,
  the mods and the modes, with icons.
- **HUD (desktop):**
  - top center: mode score (Brawl: your scrap, rank and the leader; Beacon Run: team captures and
    the two beacon status icons: home, carried, dropped) with the round timer under it, and a
    compass strip under that;
  - top right: kill feed (5 lines);
  - bottom left: minimap radar, with the chat (fading) above it;
  - bottom center: health bar with the number, and the active mod's chip (its badge in the mod
    color, its name and its countdown);
  - bottom right: connection indicator (ping);
  - at the marker: the reload ring, distance and arc chip, and for 2 s after a pickup, the pickup
    toast under them (see "Mods"); a "Near miss" line waits until the toast is gone;
  - in the world: the ranging marker; player names over tanks (team colored, hidden behind walls);
  - a hit-direction arrow and red edge vignette when hit.
- **HUD (phones, 844 × 390 and up, inside the safe area):**
  - top left: minimap (96 px), with chat under it (3 short lines, fading; never in the stick zone);
  - top center: score and timer on one line (the compass is hidden on phones);
  - top right: scoreboard, quick-chat and menu buttons (44 px), with the kill feed under them
    (3 lines at most, ending above the Hop button);
  - bottom center, between the thumbs: health bar and the mod chip;
  - bottom corners: the stick zone (left) and the pad, Arc, Zoom and Hop (right);
  - ping shows only in the scoreboard;
  - the reload ring, distance, arc chip and pickup toast at the marker, as on desktop.
- **Radar:** enemies in your tank's line of sight, plus any enemy who fired in the last 3 s (a dot
  that fades), plus a ping where each of your own shells lands, and for 2 s any enemy within 12 m of
  that impact. In Beacon Run, the carriers and dropped beacons always show.
- **Scoreboard (Tab):** rank, name, scrap or captures, kills, deaths, and ping; bots are tagged "BOT".
- **Pause menu (Esc):** Resume (locks the pointer again), Settings, How to play, Switch team (Beacon
  Run), Self-destruct (hold 2 s), Leave match. For the host only, a **Host panel**:
  - next map and mode, or lock;
  - restart round;
  - bots on/off, the target tank count (2 to 12, default 8), bot skill (Auto, Easy, Medium, Hard),
    and **Humans vs bots** (Beacon Run);
  - kick a player;
  - room password (optional).
  The game keeps running for everyone; pausing only stops your own input, and your tank idles.
- **Death:** "Wrecked by Name", the respawn countdown, a hint of the day.
- **Round over:** winner banner, scoreboard, 3 awards (each with its icon), and the next map and
  mode with a countdown. The music loop plays.
- **Errors:** server full, wrong password, version mismatch ("The host updated the game: reload"),
  lost connection (auto-retry with a countdown, and a Rejoin button; after 3 failed retries: "The
  host's link may have changed: ask them for the new one").
- **Settings:** master, effects and music volume, mute, mouse sensitivity, touch aim sensitivity
  (yaw and distance), invert distance, range snap (touch), graphics quality, show FPS.

## Mods (salvage crates)

Crates sit on 6 or 7 fixed pads per map (listed under "Maps") and respawn 20 s after pickup. Each
pad has a fixed mod, shown by the badge floating over the crate and the crate's seam glow, both in
the mod's color, so the map is readable. A tank holds one mod at a time; a new crate replaces it.
Mods last 20 s.

| Mod | Color | Icon (inline SVG) | Effect | Pickup toast (desktop; touch) |
|---|---|---|---|---|
| **Twin Barrel** | amber `#FFB020` | two parallel bars | Fires two shells 1.2 m apart; reload 0.55 s (normally 0.9 s) | "TWIN BARREL · two shells a shot · 20 s" |
| **Ricochet** | violet `#A15CFF` | an angled bouncing arrow | Shells bounce once off walls and the ground (damping 0.6), then explode on the next contact. The server sends a `bounce` event | "RICOCHET · shells bounce once · 20 s" |
| **Hop Jets** | orange `#FF8A2A` | an up-chevron with a flame | Space (or the Hop button) hops: 13 m/s up, apex 4.2 m; clears barricades and pipes when moving at 7 m/s or more; 1 s cooldown | "HOP JETS · Space to hop · 20 s"; "HOP JETS · Hop button · 20 s" |
| **Nitro Treads** | lime `#8BDB2E` | a lightning tread | ×1.6 drive and turn speed; dust trail | "NITRO · ×1.6 speed · 20 s" |
| **Bulwark** | cobalt `#3D7BFF` | a hex shield | A shield absorbs the next 80 damage (a visible bubble) | "BULWARK · absorbs 80 damage · 20 s" |
| **Repair Kit** (instant, not a mod) | white-green `#B8F5C8` | a wrench and plus | +50 HP straight away; doesn't replace your mod | "REPAIR · +50 HP" |

The HUD mod chip shows the mod's name beside its badge. There's no separate Mortar mod: the High arc
does that job for everyone.

## Juice

Must-haves:

- Fire:
  - turret recoil kick (the barrel slides back 0.3 m and returns);
  - the hull rocks back;
  - camera kick;
  - muzzle flash sprite and smoke puff;
  - thump sound.
- Shell:
  - glowing tracer with a short trail;
  - **the whistle** (one rule for every shell): it sounds for a shell whose predicted impact point
    (the client knows every shell's analytic arc) is within 15 m of you, starting 1.2 s before
    impact, or at the shot if the flight is shorter. It falls in pitch and grows louder as impact
    nears. At most 4 at once, nearest landing first.
- Impact:
  - explosion: an additive flash sprite, debris (instanced code boxes in metal `#6E6A63`), a dust
    ring, and a scorch decal that fades over 20 s;
  - your own shell's impact also shows a brief flare and dust column through geometry (depth test
    off, 0.8 s), a radar ping and any enemy within 12 m of it on the radar for 2 s, so blind lobs
    give feedback;
  - "Near miss · 4 m" under the marker when your shell lands within 10 m of an enemy you couldn't
    see (the server adds the distance to your `boom` event);
  - screen shake by distance.
- Hits:
  - on the shooter, a hit marker tick, a "−55" number pop, and a heavier clank for direct hits;
  - on the victim, a red edge vignette, a direction arrow and camera shake.
- Kills: "+1 scrap" pop and a ding for the killer.
- **Lob kills:** a kill by a High-arc shell, or by any shell that flew for more than 2 s, stamps
  "LOB!" over the marker with its own sting, and the kill feed shows a lob glyph.
- Death: the tank bursts; the wreck (the tank's shapes in `#2A2A30` with dim edges) bounces and
  smokes for 3 s; a big boom.
- Spawn: the spawn shield is a white fresnel bubble (the Bulwark shader in white), fading over 2 s.
- Pickups:
  - the crate bobs and spins with its badge glowing;
  - on pickup: a pop, a chime, a ring burst in the mod color, the badge flying to the HUD, and the
    pickup toast;
  - the mod chip blinks in its last 3 s.
- Treads: dust kicked up when moving; engine hum pitch follows speed.
- Hop Jets: flame jets under the hull (the muzzle-flash gradient on stretched quads), a dust ring on
  landing.
- Nitro: a dust-sprite trail behind the treads.
- Beacon: a light pillar, a team-relative pickup cue, a capture fanfare and a team-colored burst.
- Countdown: beeps, then a "GO" stamp. Last 30 s: the timer turns amber and pulses.
- Air: about 40 slow-drifting dust motes near the camera on Medium and High (the brief's "dust in
  the air"; one Points draw).

Nice: tread marks on the ground (a 64 px canvas strip decal, High only), heat shimmer, camera roll on turns.

## Art direction

- **Style (changed at the person's request, 2026-12-08):** a minimalist low-poly arena at night,
  with a 90s 3D look. Every object is a few simple flat-shaded shapes in one solid color, outlined
  by crisp **contrasting edge lines** (`EdgesGeometry` at a 20° crease angle, drawn as
  `LineSegments`). There are no textures on models, no Meshy models and no gradients on surfaces.
  The world is a moonlit desert salvage yard: dark ground, dark shapes with cool edges, and the
  bright team-colored tanks, shells and explosions as the only hot colors in view.
- **Style anchor:** the code tank in `game/js/tankModel.js` (approved from its preview: two team
  tanks on the night grid). Every other model follows the same rules: under about 300 triangles,
  `flatShading`, one solid `MeshLambertMaterial` color plus its edge color, the body pushed back
  with `polygonOffset` so edges never flicker.
- **The lineup check:** `scripts/preview.mjs` renders any code model module (its `preview()`
  export) or the whole set from four views under the game's moonlight, on the 1 m grid, and
  `__game.lineup()` shows every model side by side in the game with collider wireframes on. A
  screenshot of it is looked at before the set is accepted; a model whose edges are too busy (more
  than about 60 edge segments for a small prop) or that reads as a blob is simplified.
- **Palette:**
  - sky from horizon `#141C38` to zenith `#04060D`; about 600 stars (one `Points` draw); the moon,
    a pale disc `#E9EEF8` with a faint halo sprite, low in the sky;
  - ground `#0E1424`, with faint grid lines `#1F2C4A` every 8 m that fade out by 80 m;
  - rock (mesas, boulders, the cliff band): body `#352C4C`, edges `#9A7FD6` (dusky violet);
  - man-made props (barricades, wrecks, silos, the crane, pipes, crate stacks): body `#28344A`,
    edges `#7FA3B8` (steel blue); concrete (bunkers, pads): body `#353D54`, edges `#A8B4D0`;
  - warm accents: small amber lamps `#FFB347` (emissive dots with a glow sprite) on bunkers, silos
    and the crane, so the yard isn't only blue;
  - tanks: Rust team body `#FF3D24`, Teal team body `#1FD1C1`, both with light edges `#F4EBDD` and
    a slight self-glow (emissive at 28% of the body color) so they read under dim moonlight;
    `edgeColorFor()` picks dark edges `#14110F` only for a very light body;
  - free-for-all paints: amber `#FFB020`, crimson `#E8344E`, lime `#8BDB2E`, cobalt `#3D7BFF`,
    violet `#A15CFF`, snow `#F2F2EE` (snow gets dark edges);
  - mod colors: in the "Mods" table; badge discs `#10141F` with a `#F2F2EE` rim.
- **Camera:**
  - third person behind the tank, following the **aim yaw** (see "Aiming") with frame-rate-
    independent exponential easing; it's placed from your tank's rendered (interpolated) position;
  - 10 m back. Its height and pitch follow the aim distance `d`, so near and far shots both fit:
    with `s = (d − 18) / 169` (clamped to 0..1), height = 4.5 + 3.5·s m, and the pitch is solved
    each frame so the ground aim point sits 60% down the screen at s = 0 and 42% down at s = 1. Your
    tank stays in the lower third. The camera uses the aim distance, not the marker, so it doesn't
    jump when the marker lands on a nearer wall;
  - pulls in when a wall is in the way;
  - FOV 70. Zoom (right mouse, or the Zoom toggle): FOV 30 (about 2.3×), aimed at the ground point
    at the aim yaw and aim distance (not at the marker, which can jump between near cover and far
    ground), with aim sensitivity × 0.45. The marker moves within the zoomed view.
- **Lighting:**
  - one cool directional moon `#B8C8FF` from high to one side, with a soft shadow map that follows
    the player (size by quality tier; Low uses a blob shadow sprite under each tank instead);
  - hemisphere fill `#3A4C80` over `#0B0F1C`;
  - exponential fog in the horizon color `#0A0F1E`, which also fades the edge lines;
  - no per-shell or per-explosion lights: additive sprites light the night instead (muzzle flash,
    explosions, tracers), and each tank throws a faint headlight pool on the ground ahead of it (an
    additive ground sprite, one instanced draw for all tanks).
- **Team paint:** the whole tank body is the team or paint color (a material per color, shared by
  every tank of that color); there is no texture to mask. An antenna pennant in the same color, and
  the light edges, keep it readable at any distance.
- **Ground and sky, per map:** the ground is one flat plane in the ground color with the grid lines
  drawn by its shader (world-space, anti-aliased, faded by distance), plus darker flat decals under
  props. The ground plane runs 150 m past the boundary, into the fog.
  - Dustbowl Yard: deep blue night, the concrete disc of the crane yard lit by amber lamps.
  - Twin Mesas: violet-tinted night and a large moon between the mesas; the dry riverbed is a long
    darker band lined with boulders.
  - Rustwater Flats: a teal-green haze, with lighter salt patches `#1A2436` and pipelines.
  - Each map has its own moon angle, fog tint and sky horizon color.
  - **The boundary:** a code cliff band stands exactly on the collision line: an extruded wall 8 to
    12 m tall with a jagged top, in the rock colors with edges. Behind it, outside the line, code
    mesas (random seeds, yaw and X/Z scale 0.8 to 1.3) and boulders fill the joins, so the skyline
    is broken against the stars.
- **Effect sprites** (canvas textures drawn once, in palette colors, additive where they glow):
  muzzle flash and explosion flash (white-gold `#FFE7A0` to orange `#FF8A2A`), smoke puff
  (`#3A4566`), dust (`#3A4566` at low opacity), sparks, scorch decal (near-black), ring burst,
  marker ring and pip, aim tick, tracer glow, dust motes (`#6A7AA0`), headlight pool, lamp glow,
  moon halo, beacon light pillar (a gradient), and the Bulwark and spawn-shield bubbles (a fresnel
  shader, in team color and in white). Debris, the hop flame, the Nitro trail, the wreck and tread
  marks are specified under "Juice"; debris and the wreck are flat-shaded with edges like
  everything else.
- **Emissive code meshes:** the crate's glowing seam strips and edges (in the mod color), the
  beacon's crystal core (an octahedron in team color, pulsing), and the amber lamps.
- **Crate badges:** the floating mod badge is a sprite drawn at 128 px: a dark disc with a 2 px light
  rim and the mod's glyph filled in the mod color. It's scaled each frame to at least 24 px tall on
  screen. The HUD chip and the pickup toast use the same badge and color.
- **Logo, fonts and icons:**
  - **Fonts** (SIL Open Font License, downloaded once from the google/fonts GitHub repository and
    bundled in `game/fonts/` with each family's license as `OFL-<Family>.txt`; nothing is fetched at
    runtime): **Russo One**, a heavy display face for the wordmark, the "GO" and "LOB!" stamps,
    scores and the timer; and **Barlow Semi Condensed** Medium and Bold, a readable narrow sans for
    the HUD, menus and chat. `@font-face` with `font-display: block`, loaded behind the loading
    screen. (Downloaded and bundled on 2026-12-08.)
  - the wordmark is CSS text in Russo One, letter-spaced, in the light edge color with a team-red
    outline glow, like the tanks;
  - every icon is inline SVG in one stroke style (24 px view box, 2.5 px strokes, rounded caps,
    `currentColor`), listed in "Asset list";
  - the browser draws the in-game icons. The few PNGs (favicon 32 px, apple-touch icon 180 px) and
    the social card are rendered once by `scripts/render-icons.mjs` with Playwright (Pillow has no
    SVG decoder).
- **Social card:** a 1200 × 630 PNG, captured once with Playwright from the title drive-by with
  the wordmark. The tunnel address changes each run, so the server fills the `og:` and Twitter tags
  in `index.html` per request from the `Host` header (allowed characters only: letters, digits, dots,
  dashes and a port), with an absolute `og:image`. Title "Treadfire", text "Join my tank match: lob
  shells over the dunes by moonlight. No install."
- **Scale (meters):**
  - tank 4.4 long × 3.0 wide; hull top 0.95, turret top 1.4, barrel 2.1 (from `TANK` in
    `tankModel.js`; the hit box is the hull bounds plus the turret, 4.4 × 3.0 × 1.4);
  - shells 0.25; crates 1.2;
  - barricade segments 2.4 tall × 6 long × 1 thick; pipes 1.4 tall;
  - boulders and crate stacks 3; wrecks 2; bunkers 4; silos 8; the crane 16 (beams at 12);
  - mesas 14 to 22; the cliff band 8 to 12.

## Audio direction

All synthesized with Web Audio (`Audio.js`, one recipe per sound). The audio context starts on the
first click or tap (the Join button, or any title button); before that the title is silent.

**Mix plan:**

- Buses: effects, UI, bed and music, each with a gain (the Settings sliders), into a master gain.
- **The master chain:** a pre-gain of −6 dB, then a `DynamicsCompressor` as a limiter (threshold
  −10 dB, **knee 0**, ratio 20, attack 1 ms, release 200 ms; its automatic makeup gain, about
  +5.7 dB at these settings, is what the pre-gain offsets), then a gentle `tanh` `WaveShaper` as the
  true ceiling (just under 0 dBFS), then the speakers. The compressor's defaults (threshold −24,
  knee 30) would squash everything, so every parameter is set.
- **Levels per recipe:** one near explosion peaks at about −12 dBFS after the chain, a fire thump
  about −15, UI clicks about −20, so a busy fight sits under the ceiling. `audioState()` reports
  the peak level of the last second (an `AnalyserNode` after the shaper).
- Voice caps per category; the farthest or oldest voice is stolen first: whistles 4 (nearest landing
  first), explosions 6, remote engines 6 (the nearest), remote fire thumps 6, everything else 8.
- A near explosion or your own death ducks the bed and the music by 6 dB for 400 ms.
- Noise buffers (white and pink, 2 s) are made once and shared.
- Remote shots, explosions, engines and bumps use positional panners (inverse distance, reference
  10 m, rolloff 1); far explosions are also low-passed.
- Mute (M and the button) and the volumes are remembered.

**Music:** one loop sequenced in code, 8 bars at 112 BPM in D Phrygian dominant (a dusty desert
color): a synth kick, a noise snare, ticking hats, a plucked bass riff and a short lead motif. It
plays on the title (fading out over 1 s when you join) and on round-over (fading out on GO). In the
last 30 s of a round a low drum pulse (on the beat, from the same sequencer) plays under the bed.
Notes are scheduled ahead on the audio clock and every phrase ends on the bar, so the loop is
seamless.

**Bed:** filtered-noise wind with slow gusts (every screen); your engine hum (two slightly detuned
saws through a low-pass that opens from 300 to 1,400 Hz with speed, quiet at idle); a tread rattle
tied to speed; other tanks' engines (positional, the 6 nearest, quieter than yours).

**Effects** (team-relative cues rise for your team's good news and fall for bad news):

| Group | Sound | When |
|---|---|---|
| Weapons | fire thump | you or anyone fires: a sine drop with a noise burst, slight random pitch |
| | twin fire | two thumps 40 ms apart |
| | shell whistle | a shell predicted to land within 15 m of you, from 1.2 s before impact: falling in pitch, growing louder |
| | ricochet ping | a Ricochet shell bounces |
| | explosion near / far | impacts, by distance |
| | reload ready | your gun is ready again (a soft click, only if you held fire) |
| | arc switch | two notes, up for High, down for Low |
| Hits | hit marker tick | your shell damages someone |
| | direct-hit clank | your direct hit |
| | kill ding | you score a kill (+1 scrap) |
| | lob sting | your lob kill: a falling whistle into a bright two-note brass stab under "LOB!" |
| | taking damage | you're hit |
| | low-health heartbeat | below 30 HP |
| | shield absorb / shield break | Bulwark takes a hit / runs out |
| | death boom | a tank is wrecked (big for yours) |
| Spawning | respawn whoosh | you respawn |
| | spawn shield on / off | shield starts / ends |
| Movement | bump clunk | you hit a wall or a tank (at most every 0.3 s) |
| | hop burst / landing thud | Hop Jets |
| | nitro engage | Nitro starts (a whoosh and a rising whine) |
| Mods | crate chime | a mod pickup (3-note arpeggio, with the toast) |
| | repair sparkle | Repair Kit |
| | mod expiring | 3 ticks in the last 3 s |
| | mod ended | a falling blip |
| Beacon | we took theirs | a rising 3-note horn |
| | they took ours | a falling klaxon |
| | beacon dropped | a thud and a tone (up if theirs dropped, down if ours) |
| | ours returned / theirs returned | a bright chime / a dull chime |
| | our capture / their capture | a major fanfare / a falling minor phrase |
| Round | countdown beeps and GO | each round start |
| | last 30 s | two beeps (and the drum pulse starts) |
| | round won / round lost | stingers on round-over |
| UI | click, chat blip, error buzz | buttons, chat lines, a failed join |

## Asset list

**Every model is code** (changed at the person's request on 2026-12-08: a minimalist low-poly night
arena with solid colors and contrasting edges). Simple shapes outlined with clean edges come out far
better built in code than from Meshy, whose dense, irregular meshes would give noisy edge lines. So
no Meshy credits are spent beyond the 30 used on the first hull try, which was rejected for the new
look.

- Each model is a function in `game/js/models/` (the tank in `game/js/tankModel.js`) that builds
  merged `BufferGeometry` from boxes, cylinders, extruded profiles and low-detail icosahedra, plus
  its `EdgesGeometry`. Geometry is built once and shared by every placement.
- Props with variety (mesas, boulders, crate stacks) take a seed, so each placement differs while
  staying deterministic between server and client (the same seed sets the collider).
- Collision shapes in `game/shared/props.js` are written from the same dimensions the model
  functions use, so a collider always matches its shape; the lineup draws both to check.
- Each model module exports `preview()` for `scripts/preview.mjs`.

| ID | What it is | Shapes | Size (m) | Animation | Priority |
|---|---|---|---|---|---|
| tank | the retro tank: wedge hull, chamfered treads, six-sided turret, barrel with muzzle brake and mantlet (done) | extruded profiles, cylinders, box | 4.4 × 3.0 × 1.4 | code: turret yaw, barrel pitch, recoil, rock, bob | must |
| mesa | flat-topped mesa: an irregular 7 to 10-sided extruded outline, top inset to 85%, 1 to 3 stepped tiers by seed | extruded polygons | 14–22 tall, 25–40 across | none | must |
| boulder | cluster of 2 or 3 faceted rocks | icosahedra (detail 0), jittered | 3 | none | must |
| barricade | welded wall segment: a slab with two offset plates and an I-beam along the top | boxes | 6 × 1 × 2.4 | none | must |
| bunker | concrete block with chamfered roof edges, a dark firing slit and an amber lamp | extruded profile, boxes | 4 | lamp flicker | must |
| silo | eight-sided fuel silo with a cone top, a ring band and a ladder | cylinders, cone, boxes | 8 | none | must |
| crate-stack | 2 to 4 cargo crates stacked off-square, by seed | boxes | 3 | none | should |
| wreck | burned-out pickup: cab, bed and wheels, sat at a tilt | boxes, cylinders | 2 | none | should |
| crane | gantry crane: four lattice legs, two beams, a trolley, a hook block, amber lamps | boxes, cylinders | 16 (beams at 12) | the hook sways | must |
| pipes | pipeline runs on supports | cylinders, boxes | 1.4 | none | must |
| salvage-crate | supply crate with reinforced corners; seams and edges in the mod color | boxes | 1.2 | bob, spin, emissive seams | must |
| beacon | tripod mast with an open cage at the top and a crystal core in team color | boxes, octahedron | 3 | spin, pulse | must |
| cliff band | the boundary wall with a jagged top | extruded strip | 8–12 | none | must |
| world bits | ground plane with grid shader, sky dome, stars, moon, pads, shells, trim, pennant, debris boxes | code | n/a | code | must |
| sprites | the effect sprites in "Art direction", crate badges | code (canvas) | n/a | code | must |
| 2D | logo wordmark (CSS), icons (inline SVG), favicon and apple-touch PNGs, social card PNG | code, rendered by Playwright | n/a | n/a | must |
| fonts | Russo One; Barlow Semi Condensed Medium and Bold, each with its OFL license (bundled) | downloaded once from google/fonts | n/a | n/a | must |

**Icons** (inline SVG, one stroke style):

- mods: Twin Barrel, Ricochet, Hop Jets, Nitro Treads, Bulwark, Repair Kit (also drawn into the
  crate badges);
- beacon status: one beacon glyph with home, carried and dropped badges, drawn in each team's color;
- HUD and buttons: scoreboard, menu, quick chat, mute and unmuted, fire, hop, arc Low and arc High,
  zoom, ping bars, leader crown, kill-feed wreck glyph, kill-feed lob glyph, hit-direction arrow;
- awards: Longest lob (an arc with a star), Most direct hits (a target with a dot), Scrap king (a
  gear with a crown);
- screens: turn-your-phone overlay, How-to-play glyphs (mouse, keyboard keycaps drawn as CSS boxes
  with text, touch stick, touch drag);
- favicon: a tread with an arc over it.
- The compass strip is code text and ticks, not icons. Text is never inside an image.

**Load order:** there are no model files, so loading is the page, the code and the fonts (about
0.3 MB), well under a second over a home tunnel. The loading screen (HTML and CSS only) appears at
once, the fonts load behind it, and the title appears when the current map's geometry is built.
Scripts carry `?v=BUILD` and are cached for a week.

## Tech plan

**Layout:**

```
package.json        npm start · npm run host · npm test
server.js           entry: createGame({port}) → http + ws
server/             http.js (static allowlist, cache headers, og tags, /healthz) · net.js (ws, hello,
                    validation, heartbeat, rate limits) · Room.js (fixed-step sim) · Match.js (phases,
                    rotation, teams) · modes/Brawl.js · modes/BeaconRun.js · Bots.js · Nav.js ·
                    Player.js · InputQueue.js · Shells.js · Pickups.js
scripts/host.js     server + cloudflared; prints the join link
scripts/preview.mjs         renders code models (or GLBs) from four views at night, for the lineup
scripts/render-icons.mjs    favicon, apple-touch icon and social card (npx playwright)
game/               the client, served at /: index.html, css/, js/, fonts/, vendor/ (three.js),
                    js/models/ (one module per code model)
game/shared/        constants, physics, ballistics, collision (swept), maps, props, protocol (both
                    sides import these)
test/               node:test multiplayer tests with ws bot clients
design/             gamegen documents
```

**Network model** (see the architecture review in ORIGINAL.md):

- **Server authority.**
  - The server is authoritative for movement, shells, damage, pickups and scores.
  - It runs a fixed 30 Hz simulation driven by an accumulator over `performance.now()`.
  - Snapshots go out at 30 Hz, or 15 Hz above 8 players. With a manual-clock server, a snapshot
    also always goes out after the last tick of every `tick n` (see "Debug hook").
- **Inputs.** The client produces one input per 30 Hz fixed step and sends
  `{t:'in', s:seq, b:bits, y:yaw, d:dist}`. `bits` holds forward, back, left, right, fire, hop and
  high arc. Fire is a bit in the input, so a shot happens at the predicted tick and muzzle.
  - `y` (the aim yaw) must be finite (wrapped to ±π); `d` is clamped to the arc's range. The aim
    clamp and the turret slew cap are in the shared `applyInput`.
  - The simulation step is always exactly 1/30 s. Only the **cadence** at which the client produces
    steps is nudged (see "The input queue"), never the step length.
- **The input queue** (per player, `server/InputQueue.js`; one rule set for every case):
  - The server keeps `expected`, the next seq it will apply. Each tick it applies the queued input
    with that seq, if it's there, and moves `expected` on by one.
  - **Start:** on the first input after `welcome` (or after a re-anchor), `expected` = that seq − 2,
    so the queue starts 2 deep (2 ticks of neutral input). **Target depth: 2**; 0 with a
    manual-clock server, where `expected` starts at the first seq so `ack` equals the last seq sent.
  - **Late or duplicate** inputs (seq below `expected`) are dropped, but a fire or hop bit in them is
    carried to the next applied input, so a click is never lost.
  - **Empty queue:** the server repeats the last input (without fire and hop) up to 3 ticks, then
    applies neutral input, still moving `expected` on.
  - **Too deep:** over 4 queued (a TCP burst), the oldest are dropped down to 2, carrying their fire
    and hop bits.
  - **Re-anchor (resync):** if 8 arrivals in a row are late, or any one arrives more than 15 behind
    `expected` (a hidden tab, a clamped hitch, clock drift), `expected` is set to that newest
    arrival's seq, which is applied next tick. The client changes nothing: it keeps counting, and
    replays whatever is above the new `ack`.
  - `ack` = `expected − 1`: the highest seq applied or skipped. It can move back on a re-anchor;
    the client simply replays inputs with seq above `ack`.
  - **Depth control:** `me.q` reports the queue depth after each tick. The client nudges its step
    cadence by up to ±2% (faster when `q` stays below 1, slower above 3, averaged over 1 s) to hold
    a depth of 1 to 2, which absorbs jitter and clock drift without re-anchoring.
- **Rate limits** (token buckets per connection):
  - inputs: capacity 60, refill 33 a second. Extra inputs are dropped, never kicked, so a burst after
    a Wi-Fi hiccup is safe;
  - every other message: capacity 20, refill 5 a second. A message over the limit is dropped and
    counts a strike; 30 strikes within 10 s is a kick (close 4008);
  - chat: also at most 1 line a second and 120 characters;
  - connections with the test token on a `TREADFIRE_TEST=1` server are exempt.
- **Snapshots:**
  - Remote tanks: compact rows `[id, x, y, z, rot, tYaw, pitch, hp, flags, spawnId]`, positions
    rounded to 0.01 m and angles to 0.001 rad.
  - **Your own tank** comes as a separate full-precision `me` record in every snapshot:
    `{ack, q, frozen, x, y, z, vy, rot, spd, tYaw, onGround, hopCd, reload, mod, modT, shield,
    speedMul, carrying, hp}`. `frozen` is 0, or why the tank is frozen (countdown, dead, nudge).
    The record holds everything `moveTank` and `applyInput` read, so the replay starts from exactly
    the server's state; server-only moves (tank-tank separation, the nudge) show up as corrections.
  - Names, paint, teams and scores travel in events plus a 1 Hz `score` message.
  - About 800 bytes a snapshot with 12 tanks: roughly 2.3 Mbit/s up for a full room at 30 Hz, half
    that at 15 Hz.
- **Client prediction and reconciliation.**
  - The shared `applyInput` and `moveTank` run at the fixed dt. On each snapshot the client resets
    its tank to `me` and replays its inputs with seq above `ack`.
  - **Your tank is rendered interpolated:** the client keeps the previous and current predicted
    states and draws `lerp(previous, current, alpha)` with `alpha = accumulator / dt`, so it's
    smooth at 60 to 144 Hz. The camera's yaw and the aim tick use the latest mouse aim every
    frame; that aim is sent with the next input.
  - A reconciliation error is smoothed visually over about 100 ms on top of that, with a snap above
    4 m.
- **Time sync.** Ping and pong every 2 s, keeping an EWMA of the RTT and the clock offset, from which
  the client estimates the server's current tick.
- **Interpolation.**
  - Remote tanks are interpolated on the server timeline (tick × dt), with an adaptive delay of about
    2.5 snapshot intervals plus jitter, clamped to 70 to 200 ms.
  - Extrapolation is limited to 100 ms, and a `spawnId` change snaps the tank.
  - In manual-clock test mode the interpolation clock is the latest server tick, not wall time.
- **Shells.**
  - Server-owned and analytic: `p(t) = p0 + v0·t − ½g·t²`, with collisions swept segment by segment
    each tick by the shared swept-collision function (oriented boxes, cylinders, stacks, the tank
    hit boxes, the ground).
  - `shot {id, owner, tick0, p0, v0, cs, mod, arc}` defines each shell (Twin Barrel sends two, with
    the same `cs` and an index). A Ricochet bounce sends `bounce {id, tick, p, v}`, which starts the
    shell's second leg. Snapshots don't carry shells.
  - A new shell is fast-forwarded by the shooter's one-way latency, capped at 100 ms.
  - **When shells are drawn:** remote shells are drawn at the **estimated current server tick**
    (not on the interpolation timeline), since they're analytic, so a tracer reaches its impact
    point when the `boom` arrives. Your own shell is drawn from your predicted fire tick; the
    fast-forward keeps it within about 2 ticks of the server's. A `boom` always ends its shell at the
    boom point. Play-test check: a remote tracer ends within 1 m of its boom.
  - The shooter's predicted shell appears at once and is matched by `cs`. If the server refuses the
    shot it sends `rej {cs}` and the shell vanishes; a predicted shell with no match after RTT +
    150 ms fades out.
  - Explosions, damage and kills are server events only. `boom {id, p, hits, near?}`: `near` (to the
    shooter only) is the distance to the nearest enemy within 10 m. A kill event carries `lob: true`
    for a High-arc shell or a flight over 2 s.
  - The ballistic constants and both arcs are under "Aiming, arcs and the ranging marker". The
    marker, the bots' arc check and the server all use the same solver and swept-collision function.
- **Protocol** (`game/shared/protocol.js`):
  - Every message is JSON `{t, ...}`, with a validator per type (types, finite numbers, ranges,
    string lengths).
  - The first message is `hello {v, build, name, paint, team?, token?, pass?, host?}`. The answer is
    `welcome` or `error {code}`, then a close with 4xxx.
  - `maxPayload` is 4 KB; names are trimmed to 16 characters and rendered only as `textContent`.
- **Lifecycle.** `WAITING` (no humans: idle, reset) → `COUNTDOWN 5 s` → `PLAYING` → `ROUND_END 12 s`
  → the next map. The room never freezes when empty.
  - Joining mid-round spawns you at once (see "Screens").
  - At most 12 tanks: up to 12 humans, with bots filling to the host's target count; a joining
    human replaces a bot.
  - A resume token holds a player's slot and score for 30 s.
  - 120 s idle sends the player back to the title.
  - Spawning picks the point farthest from enemies (at least 12 spawn points per map).
- **Host.** The server prints a host link with a random token (`/?host=<token>`, for the host only).
  Joining with it unlocks the Host panel, and the server validates every host command.
- **HTTP.**
  - Files are served only from `game/`, after resolving the path and checking it stays inside, with
    the query string stripped. Never dotfiles.
  - html, js and css get `Cache-Control: no-cache` plus an ETag. Models and fonts cache for a week
    and are loaded with `?v=BUILD`.
  - `index.html` gets its `og:` tags filled from the checked `Host` header (see "Social card").
  - `/healthz` returns JSON. The ws lives at `/ws`, same origin, as `wss` when the page is https.
  - The server pings every 25 s and terminates after 2 missed pongs (Cloudflare's idle limit is about
    100 s).
- **Hosting** (`npm run host`):
  - Starts the server on `PORT` (default 8080) and waits for `/healthz`.
  - Finds cloudflared in this order: the `CLOUDFLARED` environment variable; `PATH`;
    `%ProgramFiles%\cloudflared\cloudflared.exe`; `%ProgramFiles(x86)%\cloudflared\cloudflared.exe`;
    `%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe`; then any
    `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Cloudflare.cloudflared*\cloudflared.exe`. On macOS and
    Linux: `PATH`, `/opt/homebrew/bin`, `/usr/local/bin`. A shell opened before a winget install
    (or a tool with a fixed `PATH`) still finds it this way.
  - Runs `cloudflared tunnel --url http://127.0.0.1:PORT` and reads **both stdout and stderr** line
    by line for `https://[a-z0-9-]+\.trycloudflare\.com`. It prints a banner with the join link and,
    separately, the host link "for you only".
  - No link within 30 s: it prints the LAN addresses as a fallback, keeps cloudflared running, and
    prints the banner if the link turns up later.
  - If cloudflared exits, it's restarted after 2, 5, 10, 20 and 30 s, and each new link is printed
    in a "NEW LINK: send this one" banner (a quick tunnel's address changes each time). After 5
    failed restarts within 2 minutes it stops trying and prints the LAN addresses. The game server
    keeps running throughout.
  - Ctrl+C closes both.
  - If cloudflared is missing, it prints `winget install --id Cloudflare.cloudflared` (and the macOS
    and Linux equivalents) plus the LAN addresses, and keeps the server up.
  - `--tunnel <name>` runs a named tunnel, the option for a stable address (it needs a Cloudflare
    account and `cloudflared tunnel login` once).
- **Bots** (server-side, through the same input path as humans):
  - **Filling and teams:** bots fill up to the host's target tank count (default 8). In Beacon Run
    they're placed so the two teams have equal tank counts, adding bots past the target if needed
    (up to 12 tanks), so humans can stack one team. With Humans vs bots, every bot is on Teal and
    the bot count matches the humans plus 1 (up to 12).
  - **Navigation:** a 1 m grid per map, built at load. A cell is blocked if its center is within the
    tank radius plus 0.3 m (2.4 m) of a collider, and costs 3× within 1.5 m beyond that, so bots keep
    off walls but still fit the 8 m gaps. A* with a per-tick budget, replanned at 2 Hz, with bots'
    replans spread over ticks. Paths are smoothed by line-of-sight shortcuts.
  - **Goals:** the nearest visible enemy, a crate, a beacon or a home pad. In Beacon Run, about a
    third of a team's bots attack, a third defend, and the rest roam; any bot near a dropped beacon
    goes for it. **Focus cap:** at most 2 bots target the same human at once; a third picks another
    target or goal.
  - **Arc check:** a target counts only if an arc clears. At 2 Hz per bot, for the Low arc and then
    the High arc, the bot runs the **shared swept-collision function** (the one the marker and the
    server use) along the solved arc with lead, against props only; the arc is clear when its first
    collision is within the splash radius of the target. If neither clears, the bot moves to a
    nearby cell that has a clear arc, or picks another goal. It never fires unless the arc is clear,
    so it never shells the cover in front of it.
  - **Skill:**

    | | Easy | Medium | Hard |
    |---|---|---|---|
    | Fire cadence | 1 shot per 3 s | 1 per 2 s | at reload (0.9 s) |
    | Aim miss at 100 m (random direction, scaled by distance / 100, at least ×0.3) | 8 to 14 m | 5 to 8 m | 1.5 to 4 m |
    | Lead | half the true lead | true lead, but 1 shot in 4 uses the target's velocity from 0.5 s before | true lead |
    | Reaction delay | 0.8 s | 0.5 s | 0.3 s |
    | Arc choice | Low unless only High clears | either | either, High on parked targets |

  - **Leniency:** against a human in their first 60 s of the session, bots' aim miss is ×1.5 and only
    one bot targets them.
  - Bots don't hop.
  - **Bot-bot avoidance:** the bot with the higher id yields (it steers right, or waits 0.5 s).
  - **Stuck recovery**, escalating: no 1 m of progress for 2 s → reverse and turn for 1 s; still
    stuck → replan with the current cell's neighbors costed high; still stuck after 6 s → the
    unstick nudge below.
- **Unstick nudge** (bots and humans): a tank whose throttle has been held for 4 s while it has moved
  less than 1 m, and which is touching a collider, is moved smoothly over 0.3 s to the nearest free
  navigation cell (`frozen` = nudge meanwhile). With the map rules this should never be needed; it's
  the net under them.
- **Client loop:**
  - `requestAnimationFrame`, then fixed 30 Hz prediction steps with an accumulator (its cadence
    nudged by the queue depth, see "The input queue");
  - network messages are queued and applied at the start of each frame;
  - interpolate (remote tanks on the interpolation timeline, your tank between its last two
    predicted steps, shells at the estimated server tick), update the marker, then render.
  - The frame gap is clamped. On blur or a hidden tab, held keys are cleared and neutral input is
    sent; on return the server's re-anchor takes care of the seq.
  - The client is split into modules: `main`, `Net`, `Predict`, `Interp`, `World`, `Tanks`, `Shells`,
    `Marker`, `Effects` (pooled), `Audio`, `Music`, `Input`, `Touch`, `HUD`, `UI`, `Debug`.
- **Rendering and quality tiers:**
  - Props never move, so on map load all placements are baked into one merged body mesh and one
    merged `LineSegments` per palette family (rock, man-made, concrete, lamps), about 8 draws for
    the whole map (`BufferGeometryUtils`, vendored).
  - **Tanks are instanced:** one `InstancedMesh` per tank part (hull, turret, barrel, pennant) with
    the paint as a per-instance color, and the edges of each part as one instanced `LineSegments`
    (an `InstancedBufferGeometry` with a small shader that reads the instance matrix and color).
    That's about 7 draws for every tank on screen, plus 4 in the shadow pass.
  - Particles, arc preview dots, debris, scorch decals and dust motes are one `InstancedMesh` or
    `Points` per texture.
  - **Low** (Auto picks it for `(pointer: coarse)`): pixel ratio 1.25, shadow map 512, only tanks
    cast shadows (props receive), shadows updated every other frame, 120 particles, nearer fog, no
    dust motes. Draw-call budget 120, **shadow pass included**, tested with 12 tanks on screen.
  - **Medium** (Auto on desktop): pixel ratio up to 1.5, shadow map 1024, props cast shadows, 250
    particles.
  - **High:** pixel ratio up to 2, shadow map 2048, 400 particles, tread marks. Draw-call budget 250.
  - Auto drops a tier when the 5 s average frame time is over 22 ms, and never climbs back during a
    round.
- **Assets (client):**
  - model geometry built in code at load, shared by every placement; one material per palette
    color;
  - everything for a map disposed of on map change, except the tank, crate and beacon geometry.
- **Saving:** `localStorage` `treadfire.v1` (versioned JSON, try/catch).
- **Debug hook** (`window.__game`):
  - `state()`: screen, map, mode, phase, tick, me {x, z, hp, alive, frozen, mod, ack, q}, aim {yaw,
    d, arc, turretYaw}, marker {x, y, z, hit: ground, prop or tank, red}, players, scores, ping,
    quality, drawCalls (`renderer.info.render.calls`, which includes the shadow pass), pointerLocked;
  - `frames()`: one entry per fixed update;
  - `audioState()`: playing voices per category, bus levels and the last second's peak;
  - `aim(yaw, d, arc)`: sets the aim directly (headless browsers can't lock the pointer);
  - `lineup()`: every model side by side under the game's moonlight and fog, both team tanks included;
  - `colliders(on)`: draws every collider as a wireframe, in the lineup and in play;
  - `quiet(on)`;
  - `step(seconds, draw)` returns a promise. With a manual-clock server it runs in **lockstep**:
    real time freezes, then for each chunk of up to 3 ticks it sends those ticks' inputs (from the
    keys and touches held), sends `tick 3`, waits for the snapshot whose `ack` is the last seq sent
    (the server always sends one after the last tick of a `tick n`, and the input queue's depth
    target is 0, so it always comes), and runs the same number of local updates, logging each one.
    It draws once at the end unless quiet. Without a manual-clock server (on the title screen), it
    only advances local visuals. Called as `await window.__game.step(1.5)` inside an async function
    in `eval`.
  - `server(cmd, ...args)` (a promise): test commands `tick n` (answers after that tick's snapshot
    is sent), `spawnAt`, `giveMod`, `setPhase`, `addBot`, `endRound`, accepted only when the server
    runs with `TREADFIRE_TEST=1` and the host token.
  - `TREADFIRE_MANUAL_CLOCK=1` makes the server advance only on `tick`, so browser play-tests and
    bot tests are deterministic (seeded RNG).
- **Tests** (`npm test`, node:test plus ws bot clients against `createGame({port:0, seed, manualClock})`):
  - hello and welcome; names visible to others;
  - movement authority: a forged position is ignored, and the server position matches the shared
    physics;
  - prediction parity, including hop, Nitro, beacon carry, prop-top push-off and the frozen states
    (tank-tank contact and nudges excluded): replaying from `me` reproduces the server's position to
    1 mm;
  - the input queue: late, duplicate and repeated inputs; holding a client's socket for 1.5 s then
    flushing gets no kick, the queue stays at 4 or fewer, a fire in the burst still fires, and the
    position converges within 300 ms;
  - **input resync:** a 5 s hidden tab (no inputs, then the old seq continues), a 1 s clamped
    hitch, and a client clock 0.5% slow for 5 simulated minutes; in each the tank answers a new
    input within 200 ms and the depth settles at 1 to 2;
  - the shell kill flow, direct and splash damage on both arcs; swept collision (no tunneling through
    1 m walls or tanks); a Ricochet bounce event; a refused shot sends `rej`; a lob kill is flagged;
  - ballistics: the solver hits the aimed distance on both arcs, and the marker's first-collision
    point matches where the server's shell explodes;
  - hop: a hop at 7 m/s clears a barricade, one from a standstill doesn't, and a tank can't stay on
    a prop top;
  - respawn and the spawn shield; self-destruct;
  - each mod;
  - Beacon Run capture, drop (including a drop next to a prop lands on a free cell) and return; team
    picks (two friends can pick the same team, bots even the counts), Humans vs bots;
  - round lifecycle and rotation; joining mid-round spawns at once;
  - **map reachability**, per map: the colliders keep the 8 m gap rule, the boundary dressing lies
    outside the collision line, and a flood fill of the nav grid from spawn 0 reaches every spawn,
    crate pad and beacon pad, and every free cell;
  - **bot soak**, per map: 8 bots for 3 simulated minutes; kills happen, no bot is stuck for more
    than 6 s, no bot fires into cover within 10 m of itself, no human is targeted by more than 2;
    on Beacon maps a beacon is picked up;
  - malformed, oversized and flood messages: the server survives and the offender is kicked;
  - the room works after it empties and refills;
  - reconnect within the grace period; server full; wrong password; version mismatch; heartbeat
    drop;
  - HTTP traversal returns 404; `/healthz`; cache headers; `og:` tags from a good and a hostile
    `Host`;
  - the host script's URL parser finds the link on stdout and on stderr (recorded cloudflared output);
  - a 12-tank bot load test with a tick p99 under 8 ms and bytes per client under budget;
  - a latency proxy (100±40 ms) where hits still land;
  - **lockstep:** a real browser client (npx playwright) runs `step(10)` against a manual-clock
    server with 12 tanks (so snapshots run at 15 Hz): it isn't kicked, never hangs, and `ack` equals
    the last seq.
- **Play-test checks** (npx playwright, besides the usual): a remote tracer ends within 1 m of its
  boom; the Low tier stays within 120 draw calls with 12 tanks on screen; the phone layout at
  844 × 390 keeps the 84 px pad and 64 px buttons inside the safe area with no overlaps; the
  "Click to take aim" prompt shows while unlocked.

## Cut list

First to go, in order:

1. Nice-to-have juice
2. Room password
3. The second mesa (mesa-rock-b): the cliff ring uses the one mesa with more scale variation
4. The wreck and crate-stack models (code shapes or other props instead)
5. The social card image (the `og:` title and text stay)
6. Rustwater Flats (2 maps)
7. Round-over awards (the scoreboard stays)

Never cut: server authority, both arcs with the ranging marker, both modes, bots, the hosting
script, the map reachability test, tests, phone controls.

## Effort and cost estimate

- **Effort:**
  - server rewrite: net (input queue with resync, rate limits), room, match, 2 modes and teams,
    bots and navigation, pickups;
  - client rewrite: prediction with render interpolation, interpolation, the ranging marker, HUD
    (desktop and phone layouts), screens, touch, synth audio and the music loop, pooled and
    instanced effects, quality tiers;
  - 3 maps as data, with the code cliff band and the code crane;
  - about 13 code models (the tank is done), each with a preview;
  - about 46 synthesized sounds and 1 sequenced loop;
  - about 38 automated tests;
  - the host script, the preview script, the icon renderer (the two fonts are already bundled).
  The riskiest parts are prediction feel at 100 ms or more, bot navigation, and phone performance
  with edge lines on every object.
- **Cost:** 30 Meshy credits (about $0.60), already spent on the first hull try before the art
  change. Everything else is code, so nothing more is spent.

## Definition of done

- [ ] `npm start` and `npm run host` work on Windows. The host script finds cloudflared (including
      after a fresh winget install), prints a tunnel link, reprints a new one if the tunnel restarts,
      or prints clear install steps when cloudflared is missing.
- [ ] Two or more browsers through an https address can join, see each other, fight, die, respawn and
      finish rounds of both modes on all 3 maps.
- [ ] A new player is driving in the current round within 10 s of opening the link, with one click
      on Join, and on desktop the mouse aims straight away (the Join click locks the pointer).
- [ ] Two friends can join the same Beacon Run team, and bots even out the tank counts.
- [ ] `npm test` passes: authority, input queue and resync, shells, ballistics, modes, map
      reachability, bot soak, robustness, security, reconnect, load, lockstep.
- [ ] Both arcs work, and the ranging marker matches where shells land (on the ground, on walls, on
      tanks, behind cover); it turns red only on tanks you can see; remote tracers end at their booms.
- [ ] Your own tank and camera move smoothly at 60 Hz and above (rendered between predicted steps).
- [ ] Starts with no console errors at 1280×720, 1920×1080 and phone landscape (844×390).
- [ ] The phone HUD at 844×390 has no overlaps, and every touch control sits inside the safe area;
      the Low tier stays within 120 draw calls (shadow pass included) with 12 tanks on screen.
- [ ] The game can always go on: every map passes the reachability test, prop tops can't be stood
      on, the unstick nudge and Self-destruct work on desktop and touch, the room recovers when
      empty, a hidden tab or hitch never leaves the tank unresponsive, and a lost connection offers
      Rejoin.
- [ ] Every control works on desktop and touch, including lift-to-fire, cancel and repeat fire on
      the pad.
- [ ] Every screen looks finished at every targeted size, from the first load, in the bundled fonts;
      the lineup (with collider wireframes) and the two-team tank preview have been checked.
- [ ] The whole download (page, code, fonts) is under 2 MB, and the title appears with the fonts
      in and the current map built.
- [ ] Sound plays after the first click or tap; the music loop plays on the title and round-over;
      the peak level stays under the ceiling in a 12-tank fight; mute works and is remembered.
- [ ] Settings and name are saved and restored.
- [ ] Nothing is loaded from the internet at runtime (three.js and the fonts are bundled, each with
      its license).
