# RamapoWars

A real-time strategy browser game where players compete for territory on world maps.

## Tech Stack

- **Frontend**: TypeScript + Lit web components + PixiJS (graphics) + Tailwind CSS, bundled with Webpack
- **Backend**: Node.js + Express + WebSockets (ws library), using ts-node ESM
- **Build**: Webpack outputs to `static/` directory

## Architecture

- `src/client/` — Browser-side game client (entry: `src/client/Main.ts`)
- `src/server/` — Node.js game server (entry: `src/server/Server.ts`)
- `src/core/` — Shared logic between client and server
- `resources/` — Static assets (maps, flags, images, sounds)
- `static/` — Webpack output directory (also served by Express)

## Running in Development

The "Start application" workflow runs `npm run dev` which launches:

1. Webpack dev server on port 5000 (serves frontend + proxies API/WS to port 3000)
2. Node.js game server on port 3000 (master + 2 workers)

## Deployment

- **Type**: VM (required for WebSocket game sessions with in-memory state)
- **Build**: `npm run build-prod` (webpack production bundle → `static/`)
- **Run**: `bash -c "PORT=80 node --loader ts-node/esm --experimental-specifier-resolution=node src/server/Server.ts"`
- The Express master server serves the `static/` directory and handles all game WebSocket connections

## Key Notes

- Server port is configurable via `PORT` env var (defaults to 3000)
- `GAME_ENV=dev` skips Cloudflare tunnel setup (needed for Replit environment)
- The HTML uses a `preload` CSS class to prevent FOUC; it's removed on `DOMContentLoaded`

## Recent Fixes

### GOD/Jesus Bug Fixes (May 2026 Session 2)

- **Two Jesuses**: Jesus was in BOTH manifests AND added by `GameRunner.ts` dynamically → removed Jesus from `world/manifest.json` and `jesusworld/manifest.json`; GameRunner.ts owns all Jesus spawning logic (20% on World, 100% on JesusWorld)
- **Temple in UI**: `jesusActive()` in `GameView.ts` now also returns true immediately for JesusWorld map type (via `_config.gameConfig().gameMap === GameMapType.JesusWorld`), so Temple build button appears from game start on JesusWorld
- **Attack indicator flickering**: `incomingAttacks` state in EventsDisplay now only updates (triggers re-render) when content actually changes — compare by id+troops before reassigning
- **War notification spam**: Removed `GOD_ATTACK_PHRASES` message from `retaliateAndExplodeTemples()` — it was firing every 5 ticks per attacker. Periodic praise message still fires via `PRAISE_INTERVAL`
- **Naval blockade no overtime spawning**: Replaced `blockadePositions: Map<PlayerID, TileRef[]>` with `allBlockadeWarships: Unit[]`. `blockadePlayer()` only spawns if no alive warships; `maintainBlockades()` prunes dead warships then respawns full batch only when ALL warships are dead. Fleet is reused across multiple war targets.
- **Naval blockade size restored**: Back to 1 warship per 20 coast tiles (from /40)
- **GOD death "Nah i'd win"**: When GOD dies, fires `JESUS_REBORN` alarm with "✝ Nah i'd win ✝" message. Then nukes every land tile along each Y-row GOD ever occupied (80-tile spacing, capped at 20 rows), creating a horizontal band of destruction across the map

### Christian Cross Pattern (Isolated Crosses, Correct Scale)

- 16×16 pattern at scale=1 key: `AHE4AACAAYABgAH4H_gfgAGAAYABgAGAAYABgAGAAYABAAA`
- Vertical bar at cols 7-8, horizontal bar at cols 3-12 rows 4-5; empty margins keep crosses isolated when tiled
- Changed from scale=2 → scale=1 to match the size of other territory patterns (2 territory tiles per pixel, 32-tile repeat)
- Updated in `resources/cosmetics/cosmetics.json` and `src/core/game/GameView.ts` (Jesus + GOD Almighty)
- Also changed skull (All Mighty Mason) and graduation_cap (Ms. Chung) from scale=2 → scale=1 in both files

### GOD Almighty Second Form

- Fixed `JesusExecution.ts`: "I'm still standing!!" message sent once via `godMessageSent` flag
- `transitionToGod` now retries every tick instead of deactivating when no bots found
- Expands candidate pool to include `PlayerType.FakeHuman` in addition to `PlayerType.Bot`
- Excludes Jesus's own player ID from candidates

### Temple UI Fixes

- Added `"temple": "Temple"` to `unit_type` section in `resources/lang/en.json`
- Added `"temple": "Worship site. Boosts GOD Almighty's power"` to `build_menu.desc` section
- Added `iconSize?: number` and `colorize?: boolean` to `UnitRenderConfig` in `StructureLayer.ts`
- Temple config: `iconSize: 12, colorize: true` — renders at 12 world-coord fixed size, tinted to owner border color
- `renderIcon` uses destination-in composite to tint icon to territory border color when `colorize: true`
- Temple only appears in build menu when Jesus or GOD Almighty is alive (gated via `game.jesusActive()`)
- `GameView.jesusActive()` checks if any alive player is named "Jesus" or "GOD Almighty"
- `BuildMenu.getBuildableUnits()` filters out Temple when `jesusActive()` is false

### Jesus Ally Mechanic Fix

- Jesus now auto-accepts all incoming alliance requests from other players (previously only Jesus sent requests, which bots rejected due to adjacency/relation checks)
- Bots that want to ally with Jesus send a request; Jesus accepts it immediately each ally-interval tick

## Recent Features

### AirWarship Image Fixes

- Brightness-based BFS background removal (threshold=140) for all AirWarship images
- 1px black outline added to AirWarshipUnit.png, AirWarshipOption.png, AirWarshipIconWhite.png

### Vehicle Factory + Tank Units (Advanced Mode Only)

- **VehicleFactory** building (1M gold, landBasedStructureSpawn): build menu entry + icon rendering
- **LightTank** unit (600K gold, 30K health): moves every 3 ticks, heals 50/20 ticks, base combat loss 15
- **HeavyTank** unit (5M gold, 100K health): moves every 2 ticks, heals 150/20 ticks, base combat loss 40
- Tanks use greedy Manhattan-distance pathfinding through friendly land tiles
- Tanks conquer adjacent enemy tiles; health scales with defender troop density
- Client UI: VehicleFactoryUI (Lit popup), click factory to open build menu, click map tile to deploy tank
- Click tank to select via UnitSelectionPanel; click land tile while selected to send MoveTankIntent
- Sprites: LightTankUnit.png, HeavyTankUnit.png (14/18px on map), LightTankOption.png, HeavyTankOption.png
- Intent schemas: `build_tank`, `move_tank` in Schemas.ts → ExecutionManager → server execution files

### Aircraft Carrier Unit (Advanced Mode Only)

- **AircraftCarrier** (500K gold, 1500 health, ocean-only, 1 per player): spawns at nearest Port shore tile
- Heals 1 HP/tick when owner has a Port; patrols ocean; moves via `setTargetTile`
- **Store mechanic**: scans radius 35 for friendly FighterPlane/BomberPlane/AirWarship → deletes and saves in `CarrierStorage.ts` module-level Map
- **Release mechanic**: refunds plane cost, re-spawns planes at carrier tile (net zero gold change)
- **AircraftCarrierUI**: Lit popup (left-click carrier) with Store Nearby Planes / Release Stored Planes / Move Carrier buttons
- **Move Carrier**: "Move Carrier" → `UnitSelectionEvent` → left-click ocean tile → `MoveAircraftCarrierIntentEvent` → `MoveAircraftCarrierExecution.setTargetTile`
- **Rendering**: drawn on `airCanvas` at size 18px via `drawSprite`; saturation-mode colorization; sprite `resources/sprites/aircraftcarrier.png` has transparent background
- **Death**: `FxLayer.onAircraftCarrierEvent` → `UnitExplosionFx` + `SinkingShip` animation
- **Radius display**: hovering carrier shows 35-tile range circle via `StructureIconsLayer`
- **Health bar**: `UILayer` handles carrier health bar and selection box
- **Build menu**: key `K`, icon `AircraftCarrierIconWhite.png`, description in `resources/lang/en.json`
- **Icon sizes**: All building icons (`VehicleFactoryIconWhite.png`, `AirportIconWhite.png`) resized to 16×16 to match other StructureLayer icons

### Rendering Bug Fixes

- **Ghost sprites**: `UnitLayer.tick()` combines active unit IDs + recently-changed IDs to ensure deactivated units clear from canvas
- **Northern lights artifact**: Removed dashed target line from tank rendering that caused trail accumulation
- **Tank damage balance**: damage multipliers reduced (2×→0.03×) with per-tile caps (60/120 HP)

### Multi-Feature Update (April 2026)

- **East-West map wrapping**: World and GiantWorldMap now wrap ships horizontally (ocean tiles at east/west edges are neighbors). `GameMapImpl.wrapsHorizontally_` + `TerrainMapLoader.ts`.
- **Mason boss 5-MIRV retaliation**: `MasonExecution.ts` launches 5 MIRVs on retaliation instead of 2.
- **MsChung 5-MIRV retaliation**: `MsChungExecution.ts` now retaliates with 5 MIRVs when attacked (`retaliateWithMirvs`, `launchMirvAt`, cooldown map).
- **Cheat code "whatthesigma"**: Type `whatthesigma` during gameplay to receive 100M gold + 100K troops. `CheatCodeIntentSchema` in `Schemas.ts`, `CheatCodeExecution.ts`, cheat code detection in `InputHandler.ts` (sequence buffer), `Transport.ts` subscribes to `CheatCodeActivatedEvent`.
- **Kole Griffin expansion fix**: `KoleGriffinExecution.ts` now uses `BotBehavior` for proper attack/expand logic (`maybeAttack`, `selectEnemy`, `sendAttack`). Previously only built defense posts.
- **World/GiantWorldMap NPC classic income**: In fast mode, Bot and FakeHuman players on World/GiantWorldMap receive classic gold rate (25n/tick) via `DefaultConfig.goldAdditionRate`.
- **Empty flag slot with instructions**: `FlagInputModal.ts` now shows a prominent "No Flag" button at the top of the flag picker modal (dashed border card with 🏳️ icon and hint text). `resources/lang/en.json` keys: `flag_input.no_flag`, `flag_input.no_flag_hint`.

### Jesus/GOD NPC Boss + Temple Building + Cross Pattern (May 2026)

- **Jesus NPC**: Two-phase FakeHuman boss. Add nation named `"Jesus"` (flag `va`, strength 3) to any map manifest. Phase 1 is peaceful — expands only onto neutral land, sends alliance requests to players with <50% of Jesus's troops. On death, transitions to Phase 2.
- **GOD phase**: When Jesus dies, emits `MessageType.JESUS_REBORN` → red "I'm still standing!!" flash. Possesses a random alive bot, renames them "GOD Almighty", gives 100M gold + 500K troops. GOD retaliates against all attackers, pursues the first attacker as its primary target, and places Temples every 10 seconds.
- **Temple explosion**: When a player with Temples attacks GOD, GOD instantly fires an AtomBomb at each of the attacker's Temple tiles (free nuke, same as RaidBoss pattern).
- **Temple bonus**: Each tick, GOD receives +5% base troop/gold income × (1 + total temples on the map), applied directly (bypasses troop cap).
- **Temple building** (`UnitType.Temple`): Land-based structure, costs 10M gold, 3-second construction, territory-bound. Players can build temples for the bonus mechanic. Key `H` in build menu.
  - Added to: `Game.ts` (UnitType enum, STRUCTURE_TYPES, UnitParamsMap), `DefaultConfig.ts` (unitInfo), `PlayerImpl.ts` (canBuild), `ConstructionExecution.ts` (completeConstruction), `StructureDrawingUtils.ts`, `StructureLayer.ts`, `BuildMenu.ts`
  - New files: `TempleExecution.ts`, `JesusExecution.ts`
  - Image: `resources/images/TempleIcon.png` (pyramid pixel art, background-removed)
- **ChungAlert**: `MessageType.JESUS_REBORN` triggers the red siren flash with message "✝ Jesus is reborn as GOD!! I'm still standing!! ✝" via `customMessage` state (replaces default boss awakening template).
- **Christian Cross cosmetic pattern**: 8×8 Christian cross at scale=2 in `cosmetics.json` key `ADIYGBj__xgYGBg`, name `christian_cross`. Also hardcoded in `GameView.ts` `_cosmetics` for Jesus and GOD Almighty. The old diagonal/X pattern `AHE4AYACQAQgCBAQCCAEQAKAAYABQAIgBBAICBAEIAJAAYA` is renamed to `x_cross`.
- **World map**: Jesus nation added at coordinates [1095, 355] (Middle East / Vatican flag `va`, strength 3).
- **ExecutionManager**: Recognizes nation name `"Jesus"` → spawns `JesusExecution` (falls back to `FakeHumanExecution` if RaidBoss present like CHUNG does).

### Performance Optimizations

- **`placeName` staggering** (`GameRunner.ts`): Previously, `NameBoxCalculator.placeName()` (expensive bounding-box + grid scan + largest-inscribed-rectangle computation) ran for ALL alive players in the same tick every 30 ticks and every 2 ticks during spawn phase, causing burst stutter spikes that worsened with player count. Now exactly one player's label is recomputed per tick (round-robin over alive players), spreading the cost evenly across ticks. All players are still initialized on the first 3 ticks.
- **Zero-copy tile transfer** (`Worker.worker.ts`): `BigUint64Array` tile update buffers are now passed as `Transferable` objects to `postMessage`, eliminating the per-tick serialization copy overhead between the game worker and the main rendering thread.
