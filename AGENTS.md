# Highground – guidance for AI agents and contributors

Read this file first, then [docs/PROJECT_MEMORY.md](docs/PROJECT_MEMORY.md) (decisions, history, open ideas). Player-facing docs: [README.md](README.md) / [README.de.md](README.de.md); developer docs (German): [DEVELOPMENT.md](DEVELOPMENT.md); server: [deploy/README.md](deploy/README.md).

## Working with the people on this project

- Talk to the maintainers in **German** (informal "du").
- Code, code comments, commit messages and PR titles are **English**. Everything the player sees (UI, README, deploy docs) is **German**.
- The game is called **Highground** (formerly Starfight). Write the new name everywhere people read it. `starfight` remains only in technical names (repository, container image, `STARFIGHT_*` variables, `starfight-profile-v1`, `starfight-test:`); do not rename those in passing, the server and saved player profiles depend on them.
- Keep the game **original**: it was inspired by a mobile arena brawler, but use no names, characters, art, sounds, maps or other assets from existing games.

## Tech in one paragraph

Browser game, first person, mobile-first. Plain ES modules with **no build step and no npm dependencies**. Three.js r170 is vendored at `vendor/three.module.min.js` (+ `vendor/addons/`) and mapped via the import map in `index.html`. Every texture, model and sound is generated procedurally at load time; there are no asset files. **Do not switch to Unity or another engine** (explicit decision of the maintainers).

## Run and test

```bash
npm start            # http://localhost:5173 (tools/serve.mjs, Node >= 20.11, no install needed)
npm run start:lan    # also reachable from phones in the same Wi-Fi
```

- URL options: `?q=0|1|2` graphics quality (0 = fast, no grass), `?debug` shows FPS, resolution, triangles and draw calls, `?test` opens the test-code dialog and `?test=CODE` enters a code directly (see *Weekly test code* below).
- Headless checks in the browser console or via Playwright: `game.start()` then `game.simulate(30)` runs 30 s of game time without rendering. `window.game` exposes everything (`game.fighters`, `game.boxes`, `game.loadWorld('desert')`, …).
- There is no test suite. Verify changes with a quick Playwright script (headless Chromium with `--use-gl=angle --use-angle=swiftshader`, load `?q=0`, wait for `body.ready`, check for page errors, take a screenshot) and, for multiplayer, two pages joining the same room.
- Container: `docker build -t starfight:test .` and `docker run --rm -p 127.0.0.1:8090:8080 --read-only starfight:test`.

## Weekly test code

Test mode unlocks everything (`Profile.has(id)` for shop items, `Profile.isUnlocked(id)` for locked content such as worlds) and, alone vs bots, makes the nuke unlimited and pays no tokens. It needs the code of the current ISO week (Monday 00:00 Europe/Vienna): the first 8 base32 characters of `HMAC-SHA256(secret, "starfight-test:<YYYY-Www>")`, see `tools/weekcode.mjs`. The server checks it (`POST /testcode`, rate limited) with the secret from `STARFIGHT_TEST_SECRET`; without that variable test codes are off. The secret is **never** committed or sent to the browser; only the maintainers have it. `node tools/testcode.mjs` prints the codes. New locked content must be checked through `profile.isUnlocked(id)` so the test code covers it; `game.setCheat(on)` switches the mode and refreshes the menus.

## Code rules

- Mobile-first: every feature must work with the touch controls (`src/input.js`); keyboard/mouse is the fallback.
- Game logic stays render-independent: `Game.step(dt)` advances everything, `game.simulate(seconds)` must keep working.
- Performance matters (phones): prefer `InstancedMesh`/merged geometry, never create or dispose materials during play (shader recompiles cause stutter; effects are pooled in `combat.js`), keep draw calls low, respect `QUALITY` in `src/gfx.js`.
- Multiplayer model: each client simulates the fighters it owns and sends state at 20 Hz; the room host owns the bots, zone, score and match end. The shooter's client decides bullet hits; a victim's client applies grenade/barrel damage to its own fighters. Box damage is applied by the client that caused it and broadcast (`box`), barrel chain reactions are deterministic on every client. New shared state needs a message in `Game.onNet` (`src/main.js`).
- `tools/serve.mjs` is public-facing: keep its limits (connections, rooms, frame size, rate) and the file allowlist `PUBLIC`. New top-level files that the browser needs must be added to that allowlist **and** to the `Dockerfile`.

## Git, commits, releases

- **Commits must be signed** with the configured signing key (`commit.gpgsign=true`). Never pass flags that disable signing. If signing fails, leave the changes uncommitted and say so. `git log --show-signature` printing "No signature" only means `gpg.ssh.allowedSignersFile` is not configured locally.
- Never force-push, never rewrite pushed history. Work on a branch and open a pull request; PRs are squash-merged, so write a good English PR title and description.
- Name branches created by AI tools `<tool>/<topic>`: the tool's own prefix, then two to four English words in kebab-case that say what the work is about, such as `save-backup`. Rename generated names such as `<tool>/project-thread-x7k2p9` before the first push.
- This repository is **public** (code, README, screenshots, issues, releases). Never commit secrets, server internals or personal data. The container image is `ghcr.io/highgroup-at/highground` (public package).
- **Deployment only happens through GitHub releases**: publishing a release with tag `vX.Y.Z` builds `ghcr.io/highgroup-at/highground:vX.Y.Z` and `:latest`; the server's systemd timer checks `:latest` about every two minutes and pulls it without a token. Pre-releases do not update `:latest`. Bump `version` in `package.json` before a release. Details: [deploy/README.md](deploy/README.md).
- Release notes are public: write them in English, plain, without tool or requester credit lines, and never mention internals such as server names, ports, secrets or the test code. Wishes and bug reports from players arrive as issues here.
- Do not touch the production server or its settings unless explicitly asked. The container limits in `deploy/docker-compose.yml` must not be loosened without asking (the host runs other services).

## Where things are

| Path | Content |
| --- | --- |
| `src/main.js` | `Game`: world loading, roster, multiplayer messages, match rules, player control, camera, render loop |
| `src/worlds.js` | world presets (Grünland, Wüste, Winter, Geisterstadt, Geisternacht with `night`/`viewMul`): light, sky, fog, ground palette, vegetation, water, weather, sounds, `unlock` |
| `src/terrain.js` | heightmap (point-symmetric map), colliders (raised ones for lintels), line of sight, prop placement (rocks, walls, trees/cacti), slabs (walkable floors, roofs, stair ramps: `addSlab`, `surfaceAt`, `slabBlocks`); delegates to `CityPlan` for `layout: 'city'` |
| `src/city.js` | Geisterstadt: seeded street grid, ruined buildings (walls on even metres, doors on odd metres = nav grid), climbable two-storey buildings with stairs and flat roofs (`storeys`), fire barrels for the night, rubble, wrecks, skyline, `flagSpots` (equal walking distance from both spawns) |
| `src/destructibles.js` | destructible crates, steel crates, explosive barrels, supply crates, debris, pickups |
| `src/combat.js` | bullets (ballistic), grenades, explosions (`blast`), pooled effects |
| `src/nuke.js` | nuke special weapon: charge, throw, mushroom cloud, radiation zones (instanced billboards), bot danger checks |
| `src/fighter.js` | soldier model, movement over terrain, jump/crouch/sprint, health, weapon state |
| `src/bot.js` | bot AI (high ground, cover, reaction time, aim error by difficulty) |
| `src/nav.js` | 2 m nav grid with slope-aware A*, `refreshArea` when cover is destroyed |
| `src/gfx.js` | quality levels, procedural textures, sky/env light (incl. night sky with moon and stars), terrain shader, instanced fire barrels (`makeFires`), grass, water/ice, weather particles |
| `src/audio.js` | procedural Web Audio sound with spatial panning/distance |
| `src/viewmodel.js` | first-person weapon (own render pass) |
| `src/hud.js`, `index.html`, `src/style.css` | HUD, minimap, menus, shop, lobby |
| `src/input.js` | touch sticks/buttons, keyboard/mouse, pointer lock |
| `src/loadout.js` | weapons, gear, camos, difficulty, tokens; profile in localStorage (`starfight-profile-v1`, keep the key or migrate) |
| `src/transfer.js` | moves the progress from the old address to the new one; `packProgress`/`mergeProgress` are independent of the link (idempotent per source), reuse them for accounts |
| `src/net.js`, `tools/serve.mjs` | WebSocket client, static server + room relay |
| `src/presence.js`, `tools/monitor.mjs` | anonymous daily visit id and presence report; server log with player count, load and disconnect causes (never log ids, names, room codes or addresses) |
| `Dockerfile`, `deploy/`, `.github/workflows/release.yml` | container, server setup (`deploy/caddy/`: reverse proxy shared by all games), release pipeline |
| `README.md`, `README.de.md`, `screenshots/`, `.github/ISSUE_TEMPLATE/` | public showcase and issue forms (English and German) |
