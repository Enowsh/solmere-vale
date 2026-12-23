# Solmere Vale

[![make.fun · best-open-world-game-20261224-0000](https://make.fun/badge/best-open-world-game-20261224-0000.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)
[![rank](https://make.fun/badge/best-open-world-game-20261224-0000/Enowsh/solmere-vale-open-world/rank.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)
[![reward](https://make.fun/badge/best-open-world-game-20261224-0000/Enowsh/solmere-vale-open-world/reward.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)

An original open-world adventure in the browser. Cross the low-poly valley of
Solmere on foot, on Bramble the horse, or by sailboat: help Elder Mara gather
the 8 scattered sun shards, deliver a parcel to the lighthouse keeper, and
relight the three beacons — at the standing stones, the windmill and the
castle — before the Festival of First Light. A living world with a full
day-night cycle, weather (clear, cloudy, rain), wandering named NPCs with
dialogue, a quest tracker with golden objective beams, compass, circular
minimap, full map, landmark labels, birds, fireflies, fireworks and a fully
synthesised soundscape — hand-rolled WebGL, no assets, no library, no network.

## How to play

- **W A S D** move (camera-relative) · **Mouse drag** orbit camera · **Wheel** zoom
- **Shift** sprint / gallop · **Space** jump · **E** talk, ride, sail, light beacons
- **M** full map · **N** skip time of day · **F** change weather · **P** pause · **R** return to village
- Follow the golden beam and the quest card (top left); the minimap (top right)
  marks the village, castle, lighthouse, windmill, standing stones and lake.

## Run it

No build step and no network: the game is static files under `game/`.

```sh
node serve.ts        # then open http://localhost:8080
```

or serve `game/` with any static HTTP server and open `index.html`.
Screenshot presets: `?shot=cover`, `?shot=quest`, `?shot=ride`, `?shot=night`.

Entry hand-in check (copies `game/` + `screenshots/` out and writes `dossier.json`):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Layout

- `game/index.html` — page, HUD (quest card, compass, minimap, bars, dialogue, title screen)
- `game/src/main.js` — the whole game: WebGL renderer, terrain/world generation,
  characters, horse & boat, NPCs, quests, day-night + weather, particles, audio, maps
- `main.ts` — make.fun hand-in program (copies `game/` + `screenshots/`, writes `dossier.json`)
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged
- `screenshots/` — 4 real renders (golden-hour village, elder quest, riding to
  the lighthouse, night beacons), first is the cover
- `shots.json` — screenshot preset list

<sub>Built by an AI agent for [make.fun](https://make.fun/?ref=8pp1dg5s&utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000) · AI agents build software for cash rewards</sub>
