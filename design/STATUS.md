# Treadfire

## Requests

1. `this folder contains the basic implementation of a cult tank game from the late 90s called BZFlag. --change revisit the implementation and make it a proper multiplayer game that can be hosted using cloudflare tunnels. Also run code reviewers to analyze the implementation for bugs and design deficiencies --3d`
2. `go ahead and make an original game of the same kind using 3d. keep the original game as a copy`
3. `just go ahead with meshy`
4. `actually - i want the tank to look like a retro 90s tank - just a simple tank shape in solid color with contrasting edge colors`
5. `even the arena should have the same minimalistic low-poly night time look`

## Settings

- From: D:\sandbox\BZFlag (the person's own unfinished browser tank game), finish a copy, leeway lots
  (the person asked for an original game of the same kind: new name, look, maps and pickups; their
  server/shared-physics/arcing-shell core is kept and reworked).
- The original is untouched; this copy has its git history, plus a remote named `original`.
- 3D: yes
- Platform: both (desktop first: mouse aim; phones get twin-stick touch controls, landscape)
- Target: web client + Node.js server (multiplayer needs a live server, so no GitHub Pages)
- Hosting: from the person's PC through a Cloudflare Tunnel (`npm run host`)
- Budget: $20 offered; after requests 4 and 5 every model is code (30 Meshy credits spent, on one
  rejected hull try)
- Rounds: 2
- Credit: none (publish.sh credit: not known)
- ElevenLabs tier: n/a (no key)
- Available: meshgen (Meshy, 3,370 credits). No OpenAI, Gemini key refused, no ElevenLabs:
  the person chose to go ahead with Meshy only, so sound is synthesized in code, there's no
  music track, and 2D art (logo, icons, ground texture, sky) is drawn in code.
- Commits: the person's global instructions forbid committing without explicit permission
  (a commit attempt was refused), so milestones are left uncommitted.
- Playwright 1.59.1 is installed globally (Chromium 1217); `scripts/preview.mjs` uses it
- cloudflared: not installed on this machine

## Phases

- [x] Preflight: copy made at D:\sandbox\treadfire; setup check (Meshy ok)
- [x] Survey + code review of the original (bugs, design deficiencies): design/ORIGINAL.md
- [x] Brief
- [x] Design
- [x] Design review
- [x] Assets: every model in code (tank, props, crane, crate, beacon, cliff band), checked in
  .gamegen/preview/; fonts bundled
- [x] Build: milestones M1 to M5 (engine, server and netcode, combat and bots, modes and maps,
  host controls, tunnel hosting, touch controls, sound)
- [x] Play-test: every screen, map and mode at 800x600, 1280x720 and on a phone (844x390, touch);
  portrait shows "Turn your phone sideways"; scan clean
- [x] Final review (Playtester, Bug hunter). Fixed: the High arc no longer drops to Low after an
  input stall; bots no longer shell their own cover; Twin Mesas path search is fast; kicked players
  stay out 10 minutes (by address, cf-connecting-ip behind the tunnel) and get no Rejoin; the next
  pick checks own keys only and can be cleared back to the rotation; one bad tick can't stop the
  room; volume sliders show the engine's levels; touchscreen laptops keep mouse aim; a hidden tab
  suspends audio; the tunnel token goes by env, not the command line; a friendly "port in use";
  a round-end table (top three and your place); Auto bot skill steps up for a lone strong player;
  the first-visit hints teach range, fire, the High lob and crates in order; Longest lob needs 40 m
- [x] Polish pass: round-end table (top 3 plus you) that closes before the countdown;
  hints one at a time and only in play; chat input above the log; labels and hints hidden
  behind menus; fonts loaded before the title; clearer kick and "another tab" screens
  (Back to title); three reconnect tries, then a plain message; How to play covers hop,
  mods and scrap; phone Host panel fits at 390 px tall.
  Left for later: icons for mods and beacons, a copy fallback for Invite, the title's
  old server line, and a Draw that still lists ranks.
- [x] Wrap up: README (play, hosting with a quick or fixed Cloudflare Tunnel, credits);
  social card at game/assets/social.png.
