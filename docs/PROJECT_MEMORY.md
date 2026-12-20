# Project memory

Decisions, history and context that the code alone does not tell you. Keep this file current: when you make a decision with the user or learn something that the next person would otherwise have to ask, add it here (newest at the top of each section) in the same commit. This file is public: no secrets, server internals or personal data.

## Goal

Starfight is a realistic, first-person tactical arena shooter for the browser, mainly played on phones in landscape mode. 3 vs 3 (humans and bots), on a map with real heights and valleys. The original ask (2026-11-28): "like a well-known mobile arena brawler, but 1000 times more realistic, with heights and valleys, mainly for phones". The name and codename is **Starfight**.

## Decisions (with reasons)

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-20 | Code, showcase, issues and releases live together in the public repository `committed-sins/starfight`; the container image is public too | One repository instead of a private code repository plus a public showcase. The server pulls the image without a registry token, and release notes no longer have to be copied. |
| 2026-12-04 | Geisterstadt gets climbable two-storey buildings (stairs, first floor, flat roof) as walkable "slabs" separate from the heightmap, and a night variant "Geisternacht" (own world `citynight`, locked until 6 wins): moon and stars, fire barrels, player flashlight, enemies spotted at half range unless near a fire. Bots still navigate on the ground only (2D nav grid). | The maintainers asked for floors to climb, roofs, stairs and a night in the Geisterstadt. Slabs keep the heightmap and nav untouched; a separate night world keeps the day map fair and gives a second unlock goal. Only a few real lights (0/2/4 by quality) because every light makes all shaders more expensive on phones. |
| 2026-12-04 | New map "Geisterstadt" (abandoned city) as a world with `layout: 'city'`, locked until 3 wins (Normal/Schwer vs bots or multiplayer; not in test mode). Flag hidden at one of ~5 spots per match, found by sight; revealed after the enemy holds it 15 s or after 100 s. Locked content is checked only via `profile.isUnlocked(id)`, which the weekly test code switches on. | The maintainers asked for a completely different, unlockable "lost place" map where the flag must be found first; asymmetric terrain is fine but both teams must be equally far from the flag, so every spot is chosen by equal walking distance on the nav grid. 3 wins: reachable in an evening, but earned. |
| 2026-12-04 | Test mode needs a weekly code: HMAC of the ISO week with a secret only the maintainers have, checked by the server (`STARFIGHT_TEST_SECRET`); unlocks all shop items and locked content for the session, nothing is saved to the profile | The maintainers want to try everything without earning it, but the test switch must not stay usable for everyone (`?test` used to be open to anyone). A secret in client code would be readable in the browser, so only the server knows it. The weekly change makes a passed-on code expire. |
| 2026-12-03 | Background music is procedural (Web Audio), not licensed tracks | Same no-assets rule as sound and graphics: nothing copied, no license questions, no download, and it can react to the game (world, menu/match, intensity). |
| 2026-12-03 | Nuke ("Atombombe") as a shop special weapon (800 tokens) with ultimate-style charge (kill +25 %, +0.12 % per HP dealt, +0.6 %/s holding the hill), max 1 per match, one active bomb/zone per team, 4 s audible fuse with warning ring, cover softens the blast; radiation zone 35 s, 9 dmg/s, hurts everyone incl. own team. On "Schwer" one bot per team carries one. | The maintainers asked to prevent "everyone only throws nukes" using ideas from other games: charge like Overwatch/Valorant ultimates or Brawl Stars supers instead of a buy-per-use item, plus the hard 1-per-match cap. Stays FSK/USK 12: no gore, only flash, smoke and a green cloud. |
| 2026-11-28 | Procedural sound (Web Audio), no audio files | Same approach as graphics: no assets, nothing copied, small download. |
| 2026-11-28 | Worlds share the map layout but differ in seed, look, vegetation, water and sound | Fair, balanced layout everywhere (point-symmetric map), cheap to add new worlds in `src/worlds.js`. |
| 2026-11-28 | Multiplayer via a tiny WebSocket relay; the room host runs bots/zone/score | No dependencies, runs anywhere Node runs; a server-authoritative model would be the next step against cheating. |
| 2026-11-28 | Tokens/shop progress stored only in the browser (localStorage) | No accounts or backend yet. |
| 2026-11-28 | First person, Three.js, **no Unity** | The maintainers explicitly asked for "coolere Grafik (ohne Unity) und in der First Person". |

## History

- **2026-12-20** – v0.0.9: first release built from the public repository.
- **2026-12-04** – v0.0.8: weekly test code, Geisterstadt, floors/roofs/stairs and Geisternacht released. Release notes are in English and do not mention the test code.
- **2026-12-04** – Geisterstadt floors and night: about 4 climbable ruins per map with two stair flights, a first floor with holes and a flat roof with cover blocks (`storeys` in `src/city.js`, slab API in `src/terrain.js`, fighters and grenades respect slabs). New world Geisternacht (`citynight`): night sky shader, 12 instanced fire barrels (`makeFires`), flashlight SpotLight, owl in the ambience, own music style, unlock after 6 wins. Balance check: 20 headless 2v2 matches on Geisterstadt 8:12, 16 on Geisternacht 10:6.
- **2026-12-04** – Geisterstadt (`src/city.js`): seeded street grid with roofless ruins (doors, windows to shoot through, breaches to jump through, up to 3 storeys), factory hall in the middle, parks, parking lot, burnt-out cars, barricades, dead street lamps, ruined skyline; own wind/creak ambience and music style. Hidden flag (`zone.spot`, `zone.found`, synced via `start.flag` and `gs.fi`), bots search spots and drift towards the flag in fights. World buttons show a lock and progress; profile stores `unlocks` and `wins`. Grenades now bounce off walls and crates sideways. Balance check: 12 headless 2v2 bot matches over all spots, 7:5.
- **2026-12-04** – Weekly test code (`tools/weekcode.mjs`, `tools/testcode.mjs`, `POST /testcode` in `tools/serve.mjs`): replaces the open `?test` switch. Entry by tapping the version line in the start menu or `?test` / `?test=CODE`. A valid code is remembered on the device until the week ends.
- **2026-12-03** – Procedural background music (`src/music.js`: step sequencer, key/tempo per world, calm in menus, bass + drums in a match, intensity rises with shooting/getting hit; slider „Musik“ in start and pause menu, 0 = off and no CPU, stored as `sf-music`). Wind rebuilt from layers (stereo pink-noise body, gust-dependent rush, whistles in strong gusts, leaves/sand/snow layer, random gust model, stronger on high ground).
- **2026-12-03** – More realistic look, still aimed at USK/PEGI 12 (no blood, no wounds): soldiers rebuilt with real proportions and kit (helmet with headset and team band, glasses, neck gaiter, plate carrier with pouches and radio, gloves, knee pads, boots, detailed rifle), procedural camouflage and fabric weave in the shader, five skin tones; still 8 draw calls per soldier (~4.2k triangles). Rock: new fractured-stone texture (slabs, cracks, fissures, strata, mineral grain, lichen in Grünland) with a generated normal map, world-space triplanar shading for cliffs and boulders, chipped boulder shapes with baked ambient occlusion and snow caps in Winter.
- **2026-12-03** – v0.0.7: nuke and four new weapons released.
- **2026-12-03** – Nuke special weapon with mushroom cloud and radiation zone (`src/nuke.js`), shop section *Spezialwaffen*, ☢ touch button / key B, HUD warnings, Geiger counter sound, bots throw and avoid it, multiplayer message `nuke`.
- **2026-12-03** – Four new shop weapons: Feuerstoßgewehr (3-round burst, 450), Schrotflinte (9 pellets, 500), Leichtes MG (80 rounds, 12 % slower, 800), Scharfschützengewehr (bolt action, scope overlay, headshot kills, 1200). New optional weapon fields in `src/loadout.js`: `pellets`/`pelletSpread`, `burst`/`burstDelay`, `moveMul`, `adsSpread`. A shotgun blast is one `shot` message with extra pellet velocities in `vs`. Bots pick one weapon per role with the same lineup on both teams; the sniper rifle is player-only because bot snipers dominated a 28-match headless simulation. Balance was checked with that bot-only simulation (kills per match per weapon); the new weapons land between SMG and DMR.

- **2026-11-28** – v0.0.6: pause menu (button „II“ top left, Esc on desktop) with *Weiterspielen* / *Spiel verlassen* (back to the main menu, no tokens; in multiplayer the match keeps running and leaving exits the room). Start menu shows the running version (`/version`, set from the release tag in the container).
- **2026-11-28** – Sound (procedural, spatial), three worlds (Grünland, Wüste, Winter), destructible boxes (wood, steel, explosive barrel with chain reactions, supply crate dropping a health/ammo pack).
- **2026-11-28** – Bot difficulty (Leicht/Normal/Schwer: spread, reaction time, aim error), tokens after each match, shop (weapons: assault rifle, SMG, DMR; gear: vest, boots, grenade belt, medkit; weapon camos), multiplayer rooms up to 6 players with bots filling empty slots.
- **2026-11-28** – Performance pass after "im Browser ruckelt es": fewer grass instances in culled chunks, smaller PCF shadow map, adaptive resolution, pooled effect materials (no shader recompiles mid-fight), soldier parts merged into a few meshes (~225 → ~50 draw calls), shaders compiled before the first frame.
- **2026-11-28** – Switch to first person with better graphics (procedural textures, sky + image-based light, splat-shaded terrain, wind-animated grass, water), jump on Space.
- **2026-11-28** – First draft: top-down arena with heights and valleys, 3 vs 3, bots, control zone on the hill.

## How the game plays (short)

Mode "Gipfelsturm": hold the hill in the middle alone to capture it, then earn 1 point per second; kills give 5 points; first to 150 or the leader after 5 minutes wins. Terrain matters (slopes slow you, water halves speed, high ground sees further and deals +15 % damage). Bullets are ballistic with drop; headshots ×2; enemies are only shown when your team actually sees them. Full player-facing description: [DEVELOPMENT.md](../DEVELOPMENT.md) (German).

## Open ideas

- Real models and animations (glTF), more weapon models in the first-person view
- Server-authoritative multiplayer (anti-cheat), accounts so tokens survive a browser change
- Destructible walls, more worlds and maps
- Classes (sniper, MG, medic), prone stance
