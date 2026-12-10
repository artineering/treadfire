# Treadfire

*Lob shells over the mesas.*

Up to 12 friends drop into a moonlit desert salvage yard in chunky retro tanks and fight with
**arcing shells**: a fast flat shot to lead a moving tank, or a high plunging lob onto someone
hiding behind a mesa. Crack a salvage crate for a short-lived mod, and when there aren't enough
friends around, bots fill the empty seats.

You host it from your own computer: one command starts the game and puts it online through a
Cloudflare Tunnel, and anyone who opens the link is driving in the current round within seconds.
It plays in the browser on desktop and on phones, with no install.

![The title screen](media/screenshots/title.png)

## The arenas

| | |
|---|---|
| ![Dustbowl Yard](media/screenshots/dustbowl.png) | ![Twin Mesas](media/screenshots/mesas.png) |
| **Dustbowl Yard**: a ring of scrap barricades around an old crane. | **Twin Mesas**: two tall mesas to lob over, with a dry riverbed between them. |
| ![Rustwater Flats](media/screenshots/rustwater.png) | ![The end of a round](media/screenshots/round-end.png) |
| **Rustwater Flats**: wide flats split by pipelines, with fuel silos and wrecks. | Every round ends with awards: Longest lob, Most direct hits and Scrap king. |

Two modes take turns:

- **Scrap Brawl:** everyone for themselves. The most wrecks wins.
- **Beacon Run:** Rust against Teal. Carry the enemy's beacon back to your own pad.

Salvage crates give mods for a short time: **Twin Barrel** (two shells a shot), **Ricochet**
(shells bounce once), **Hop Jets** (jump), **Nitro Treads** (speed), **Bulwark** (a shield) and
the **Repair Kit**.

## How to play

- **Drive:** W A S D.
- **Aim:** move the mouse left and right. Move it forward and back to move the ring on the ground,
  which is where your shell lands.
- **Fire:** click (hold to keep firing).
- **Switch arc:** Q. Low is fast and flat, for moving tanks. High lobs over cover.
- **Zoom:** right mouse button.
- **Scoreboard:** Tab. **Menu:** Esc. **Mute:** M.
- On a phone, hold it sideways: your left thumb drives, your right thumb aims and fires from the
  round pad, and the **ARC** and **ZOOM** buttons sit beside it.

![On a phone](media/screenshots/phone.png)

The host gets a private link with a Host panel: pick the next map and mode, set the bots
(on or off, how many tanks, their skill), lock the room with a password, or kick a player.

## Hosting a game

You need [Node.js](https://nodejs.org/) 20 or newer. In this folder, run once:

    npm install

### Quick: a temporary link

Install `cloudflared`, Cloudflare's tunnel program:

- Windows: `winget install --id Cloudflare.cloudflared`
- macOS: `brew install cloudflared`
- Linux: see [Cloudflare's downloads page](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)

Then run:

    npm run host

After a few seconds it prints two links:

- **Share this with friends:** a `https://<random words>.trycloudflare.com/` address.
- **Your host link (private):** the same address with `?host=...` on the end. Open this one
  yourself to get the Host panel. Don't share it.

The address lasts until you press Ctrl+C. You don't need a Cloudflare account for this.

### A fixed address of your own

If you have a domain on Cloudflare, you can give the game a permanent address such as
`tanks.example.com`:

1. In the [Cloudflare dashboard](https://one.dash.cloudflare.com/), go to **Networks → Tunnels**
   and choose **Create a tunnel**, of type **Cloudflared**. Give it a name.
2. Copy the tunnel's **token**. It's the long string after `--token` in the install command it
   shows you. You don't need to run that command.
3. Under **Public hostnames**, add your address (for example `tanks.example.com`) with service
   type **HTTP** and URL `localhost:8080`.
4. Run the game with the token and the address:

   macOS or Linux:

       TUNNEL_TOKEN=<your token> TUNNEL_HOST=tanks.example.com npm run host

   Windows (PowerShell):

       $env:TUNNEL_TOKEN="<your token>"; $env:TUNNEL_HOST="tanks.example.com"; npm run host

Keep the token private: anyone who has it can run your tunnel.

### Other settings

- `PORT`: the port the game listens on (8080 by default). If you change it, change the
  tunnel's URL to match.
- `TREADFIRE_HOST_TOKEN`: a fixed host link secret. Without it, every run makes a new one.

## Running it on Cloudflare Workers

Treadfire can also run entirely on Cloudflare, with no computer of yours left on: the game files
are served as static assets and the arena runs in a Durable Object (`worker/index.js`,
`wrangler.jsonc`). It works on the free Workers plan.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), go to **Workers & Pages →
   Create → Import a repository** and pick this repo.
2. Name the Worker `treadfire` (or change `"name"` in `wrangler.jsonc` to match). Leave the build
   command empty; the deploy command is `npx wrangler deploy`.
3. After the first deploy, open the Worker's **Settings → Variables and Secrets** and add a
   **secret** named `TREADFIRE_HOST_TOKEN`, set to a long random string. Your host link is then
   `https://<your worker address>/?host=<that string>`. Without it, nobody gets the Host panel.
4. Share `https://<your worker address>/` (or a custom domain from **Settings → Domains & Routes**).

Every push to the repo redeploys it. An arena nobody is using stops after two minutes and starts
again on the next visit. To try the Worker on your own computer first: `npx wrangler dev`.

## Playing locally

To play on your own computer or home network without a tunnel:

    npm start

Then open http://localhost:8080. It prints your host link too. Others on the same network can join
at `http://<your computer's address>:8080`.

## For developers

- `game/`: the browser client (three.js, no build step). `game/shared/` holds the physics,
  ballistics, maps and protocol that the client and the server both use.
- `server.js` and `server/`: the authoritative game server (30 ticks a second) and its bots.
- `worker/` and `wrangler.jsonc`: the same server as a Cloudflare Worker with a Durable Object.
- `npm test` runs the test suite.
- `legacy/` holds the original prototype this game grew from.

## Credits

- Built with the help of Rich Conlan's [gamegen](https://github.com/zeveck/gamegen) plugin for
  Claude Code.
- Fonts: [Russo One](https://fonts.google.com/specimen/Russo+One) by Jovanny Lemonad, and
  [Barlow Semi Condensed](https://fonts.google.com/specimen/Barlow+Semi+Condensed) by The Barlow
  Project Authors, both under the SIL Open Font License 1.1 (`game/fonts/`).
- [three.js](https://threejs.org/), under the MIT License (`game/vendor/LICENSE`).
- [ws](https://github.com/websockets/ws), under the MIT License.
