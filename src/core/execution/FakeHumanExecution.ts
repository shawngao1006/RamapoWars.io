import { BotBehavior, EMOJI_HECKLE } from "./utils/BotBehavior";
import {
  Cell,
  Execution,
  Game,
  Gold,
  Nation,
  Player,
  PlayerID,
  PlayerType,
  Relation,
  TerrainType,
  Tick,
  Unit,
  UnitType,
} from "../game/Game";
import { TileRef, euclDistFN, manhattanDistFN } from "../game/GameMap";
import { calculateBoundingBox, simpleHash } from "../Util";
import { ConstructionExecution } from "./ConstructionExecution";
import { EmojiExecution } from "./EmojiExecution";
import { GameID } from "../Schemas";
import { NukeExecution } from "./NukeExecution";
import { NukeType } from "../StatsSchemas";
import { PseudoRandom } from "../PseudoRandom";
import { SpawnExecution } from "./SpawnExecution";
import { TransportShipExecution } from "./TransportShipExecution";
import { closestTwoTiles } from "./Util";
import { structureSpawnTileValue } from "./nation/structureSpawnTileValue";

export class FakeHumanExecution implements Execution {
  private active = true;
  private readonly random: PseudoRandom;
  private behavior: BotBehavior | null = null;
  private mg: Game | undefined;
  private player: Player | null = null;

  private readonly attackRate: number;
  private readonly attackTick: number;
  private readonly triggerRatio: number;
  private readonly reserveRatio: number;
  private readonly expandRatio: number;

  private spawnQueued = false;

  private readonly lastEmojiSent = new Map<Player, Tick>();
  private readonly lastNukeSent: [Tick, TileRef][] = [];
  private readonly embargoMalusApplied = new Set<PlayerID>();
  private readonly retaliationCooldown = new Map<PlayerID, Tick>();
  // Border-timing: track when we first shared a border with each FakeHuman bot
  private readonly firstBorderedAt = new Map<PlayerID, Tick>();
  // Track when we last sent an alliance request so we don't spam
  private readonly lastAllianceSentAt = new Map<PlayerID, Tick>();

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
    this.attackRate = this.random.nextInt(40, 80);
    this.attackTick = this.random.nextInt(0, this.attackRate);
    this.triggerRatio = this.random.nextInt(50, 60) / 100;
    this.reserveRatio = this.random.nextInt(30, 40) / 100;
    this.expandRatio = this.random.nextInt(10, 20) / 100;
  }

  init(mg: Game) {
    this.mg = mg;
    if (this.random.chance(10)) {
      // this.isTraitor = true
    }
  }

  private updateRelationsFromEmbargos() {
    const { player } = this;
    if (player === null) return;
    if (this.mg === undefined) throw new Error("Not initialized");
    const others = this.mg.players().filter((p) => p.id() !== player.id());

    others.forEach((other: Player) => {
      const embargoMalus = -20;
      if (
        other.hasEmbargoAgainst(player) &&
        !this.embargoMalusApplied.has(other.id())
      ) {
        player.updateRelation(other, embargoMalus);
        this.embargoMalusApplied.add(other.id());
      } else if (
        !other.hasEmbargoAgainst(player) &&
        this.embargoMalusApplied.has(other.id())
      ) {
        player.updateRelation(other, -embargoMalus);
        this.embargoMalusApplied.delete(other.id());
      }
    });
  }

  private handleEmbargoesToHostileNations() {
    const { player } = this;
    if (player === null) return;
    if (this.mg === undefined) throw new Error("Not initialized");
    const others = this.mg.players().filter((p) => p.id() !== player.id());

    others.forEach((other: Player) => {
      /* When player is hostile starts embargo. Do not stop until neutral again */
      if (
        player.relation(other) <= Relation.Hostile &&
        !player.hasEmbargoAgainst(other) &&
        !player.isOnSameTeam(other)
      ) {
        player.addEmbargo(other, false);
      } else if (
        player.relation(other) >= Relation.Neutral &&
        player.hasEmbargoAgainst(other)
      ) {
        player.stopEmbargo(other);
      }
    });
  }

  tick(ticks: number) {
    if (this.mg === undefined) throw new Error("Not initialized");

    if (this.player !== null && this.mg.isPossessed(this.player.id())) return;

    // During spawn phase: try every tick (no rate limit) until we find a tile.
    // The spawnQueued flag prevents queuing a second SpawnExecution once one
    // is already in flight.
    if (this.mg.inSpawnPhase()) {
      if (!this.spawnQueued) {
        const rl = this.randomLand();
        if (rl !== null) {
          this.spawnQueued = true;
          this.mg.addExecution(new SpawnExecution(this.nation.playerInfo, rl));
        }
      }
      return;
    }

    // Resolve player reference as early as possible (before any spawn checks).
    if (this.player === null) {
      this.player =
        this.mg.players().find((p) => p.id() === this.nation.playerInfo.id) ??
        null;
    }

    // Post-spawn-phase safety net: if the nation still hasn't spawned (e.g.
    // its SpawnExecution was silently dropped at the phase boundary), keep
    // retrying every attackRate ticks until it lands somewhere.
    if (this.player === null || !this.player.hasSpawned()) {
      if (ticks % this.attackRate === this.attackTick) {
        const rl = this.randomLand();
        if (rl !== null) {
          this.mg.addExecution(new SpawnExecution(this.nation.playerInfo, rl));
        } else {
          console.warn(`cannot spawn ${this.nation.playerInfo.name}`);
        }
      }
      return;
    }

    // Retaliate immediately every tick if under attack (runs before the rate limit)
    if (this.player.isAlive() && this.behavior !== null) {
      this.retaliateIfAttacked();
    }

    // Early game: act every 8 ticks so bots grab territory fast
    // Normal game: act every attackRate ticks
    const isEarlyGame = ticks < 300;
    const rateNow = isEarlyGame ? 8 : this.attackRate;
    const tickNow = isEarlyGame ? this.attackTick % 8 : this.attackTick;
    if (ticks % rateNow !== tickNow) return;

    if (!this.player.isAlive()) {
      this.active = false;
      return;
    }

    if (this.behavior === null) {
      // Player is unavailable during init()
      this.behavior = new BotBehavior(
        this.random,
        this.mg,
        this.player,
        this.triggerRatio,
        this.reserveRatio,
        this.expandRatio,
      );
      // Fall through immediately so the bot starts expanding right away
    }

    this.updateRelationsFromEmbargos();
    this.behavior.updateAllianceEndTracking();
    this.behavior.handleAllianceRequests();
    this.behavior.handleAllianceExtensionRequests();
    this.behavior.maybeBetrayAlly();
    this.handleUnits();
    this.handleEmbargoesToHostileNations();
    this.maybeAttack();
  }

  private maybeAttack() {
    if (this.player === null || this.behavior === null) {
      throw new Error("Not initialized");
    }
    const game = this.mg;
    if (game === undefined) throw new Error("Not initialized");
    const isEarlyGame = game.ticks() < 300;
    const enemyborder = Array.from(this.player.borderTiles())
      .flatMap((t) => game.neighbors(t))
      .filter(
        (t) =>
          game.isLand(t) && game.ownerID(t) !== this.player?.smallID(),
      );

    if (enemyborder.length === 0) {
      if (!isEarlyGame && this.random.chance(10)) {
        this.sendBoatRandomly();
      }
      return;
    }
    if (!isEarlyGame && this.random.chance(20)) {
      this.sendBoatRandomly();
      return;
    }

    const borderPlayers = enemyborder.map((t) =>
      game.playerBySmallID(game.ownerID(t)),
    );

    // ── Alliance sending (runs BEFORE the terra nullius early return) ──────────
    this.maybeRequestAlliance(borderPlayers);

    if (borderPlayers.some((o) => !o.isPlayer())) {
      this.behavior.sendAttack(game.terraNullius());
      return;
    }

    const enemies = borderPlayers
      .filter((o) => o.isPlayer())
      .sort((a, b) => a.troops() - b.troops());

    this.behavior.forgetOldEnemies();
    this.behavior.assistAllies();
    this.behavior.maybeJoinNearbyWar();
    this.behavior.maybeProposeStalemate();
    const enemy = this.behavior.selectEnemy(enemies);
    if (!enemy) return;
    this.maybeSendEmoji(enemy);
    this.maybeSendNuke(enemy);
    if (this.player.sharesBorderWith(enemy)) {
      this.behavior.sendAttack(enemy);
    } else {
      this.maybeSendBoatAttack(enemy);
    }
  }

  private retaliateIfAttacked() {
    if (this.player === null || this.behavior === null || this.mg === undefined) return;
    const incomingAttacks = this.player.incomingAttacks();
    if (incomingAttacks.length === 0) return;
    const attackers = new Set(incomingAttacks.map((a) => a.attacker()));
    for (const attacker of attackers) {
      if (this.player.isOnSameTeam(attacker) || this.player.isAlliedWith(attacker)) continue;
      const lastRetaliated = this.retaliationCooldown.get(attacker.id()) ?? -200;
      if (this.mg.ticks() - lastRetaliated < 80) continue;
      this.retaliationCooldown.set(attacker.id(), this.mg.ticks());
      this.behavior.sendAttack(attacker);
    }
  }

  /**
   * Try to send an alliance request to a neighboring FakeHuman bot.
   * - In non-late game: request fires ~30 seconds (300 ticks) after first border contact.
   * - In late game: request fires to any non-allied FakeHuman bot (no adjacency needed).
   * The accept/reject decision and re-ally cooldown are handled by BotBehavior.
   */
  private maybeRequestAlliance(
    borderPlayers: (Player | import("../game/Game").TerraNullius)[],
  ) {
    if (this.player === null || this.behavior === null || this.mg === undefined) return;
    if (!this.behavior.canFormAlliances()) return;

    const ticks = this.mg.ticks();
    const lateGame = this.behavior.isLateGame();

    if (lateGame) {
      // Late game: pick any non-allied non-human FakeHuman bot and request
      if (!this.random.chance(15)) return; // ~6.7% chance per call
      const candidates = this.mg.players().filter(
        (p) =>
          p.isAlive() &&
          p !== this.player &&
          p.type() === PlayerType.FakeHuman &&
          !this.player!.isAlliedWith(p),
      );
      if (candidates.length === 0) return;
      const toAlly = this.random.randElement(candidates);
      if (this.player.canSendAllianceRequest(toAlly)) {
        this.player.createAllianceRequest(toAlly);
      }
      return;
    }

    // Non-late game: track FakeHuman neighbors, send after 300 ticks (~30 seconds)
    const fakeHumanNeighbors = borderPlayers.filter(
      (o): o is Player =>
        o.isPlayer() &&
        o.type() === PlayerType.FakeHuman &&
        o !== this.player,
    );

    // Record first-border time for new neighbors
    for (const neighbor of fakeHumanNeighbors) {
      if (!this.firstBorderedAt.has(neighbor.id())) {
        this.firstBorderedAt.set(neighbor.id(), ticks);
      }
    }

    // Remove stale entries for players no longer adjacent
    const neighborIds = new Set(fakeHumanNeighbors.map((n) => n.id()));
    for (const [id] of this.firstBorderedAt) {
      if (!neighborIds.has(id)) {
        this.firstBorderedAt.delete(id);
      }
    }

    // Attempt to ally with neighbors that have been adjacent 300+ ticks
    for (const neighbor of fakeHumanNeighbors) {
      if (this.player.isAlliedWith(neighbor)) continue;
      if (!this.player.canSendAllianceRequest(neighbor)) continue;

      const firstBorder = this.firstBorderedAt.get(neighbor.id()) ?? ticks;
      if (ticks - firstBorder < 50) continue; // Wait ~5 seconds after first border contact

      const lastSent = this.lastAllianceSentAt.get(neighbor.id()) ?? -9999;
      if (ticks - lastSent < 300) continue; // Don't spam – 30-second send cooldown

      this.player.createAllianceRequest(neighbor);
      this.lastAllianceSentAt.set(neighbor.id(), ticks);
    }
  }

  private maybeSendEmoji(enemy: Player) {
    if (this.player === null) throw new Error("Not initialized");
    if (enemy.type() !== PlayerType.Human) return;
    const lastSent = this.lastEmojiSent.get(enemy) ?? -300;
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.mg.ticks() - lastSent <= 300) return;
    this.lastEmojiSent.set(enemy, this.mg.ticks());
    this.mg.addExecution(
      new EmojiExecution(
        this.player,
        enemy.id(),
        this.random.randElement(EMOJI_HECKLE),
      ),
    );
  }

  private maybeSendNuke(other: Player) {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const silos = this.player.units(UnitType.MissileSilo);
    const lateGame = this.behavior?.isLateGame() ?? false;
    // In late game, bots may also nuke other FakeHuman bots (not just humans)
    const targetIsAllowed = lateGame
      ? other.type() !== PlayerType.Bot
      : other.type() === PlayerType.Human;
    if (
      silos.length === 0 ||
      this.player.gold() < this.cost(UnitType.AtomBomb) ||
      !targetIsAllowed ||
      this.player.isOnSameTeam(other)
    ) {
      return;
    }
    // In late game, occasionally use MIRV or H-bomb for heavier firepower
    if (lateGame && other.type() === PlayerType.Human) {
      this.maybeSendHeavyWeapon(other);
    }

    const structures = other.units(
      UnitType.City,
      UnitType.DefensePost,
      UnitType.MissileSilo,
      UnitType.Port,
      UnitType.SAMLauncher,
    );
    const structureTiles = structures.map((u) => u.tile());
    const randomTiles: (TileRef | null)[] = new Array<TileRef | null>(10).fill(null);
    for (let i = 0; i < randomTiles.length; i++) {
      randomTiles[i] = this.randTerritoryTile(other);
    }
    const allTiles = randomTiles.concat(structureTiles);

    let bestTile: TileRef | null = null;
    let bestValue = 0;
    this.removeOldNukeEvents();
    outer: for (const tile of new Set(allTiles)) {
      if (tile === null) continue;
      for (const t of this.mg.bfs(tile, manhattanDistFN(tile, 15))) {
        // Make sure we nuke at least 15 tiles in border
        if (this.mg.owner(t) !== other) {
          continue outer;
        }
      }
      if (!this.player.canBuild(UnitType.AtomBomb, tile)) continue;
      const value = this.nukeTileScore(tile, silos, structures);
      if (value > bestValue) {
        bestTile = tile;
        bestValue = value;
      }
    }
    if (bestTile !== null) {
      this.sendNuke(bestTile);
    }
  }

  private removeOldNukeEvents() {
    if (this.mg === undefined) throw new Error("Not initialized");
    const maxAge = 500;
    const tick = this.mg.ticks();
    while (
      this.lastNukeSent.length > 0 &&
      this.lastNukeSent[0][0] + maxAge < tick
    ) {
      this.lastNukeSent.shift();
    }
  }

  private sendNuke(tile: TileRef, type: NukeType = UnitType.AtomBomb) {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const tick = this.mg.ticks();
    this.lastNukeSent.push([tick, tile]);
    this.mg.addExecution(new NukeExecution(type, this.player, tile));
  }

  /**
   * In late game, attempt to use a MIRV or H-bomb against the human player.
   * Balanced with a low chance to avoid spam (one heavy weapon per ~500 ticks).
   */
  private maybeSendHeavyWeapon(other: Player) {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    // Rate-limit heavy weapons to avoid spam (max ~1 per 500 ticks recent history)
    this.removeOldNukeEvents();
    if (this.lastNukeSent.length >= 2) return;
    // ~10% chance per call to use a heavy weapon
    if (!this.random.chance(10)) return;

    // Prefer MIRV if affordable, otherwise H-bomb, otherwise skip
    let weaponType: NukeType | null = null;
    if (this.player.gold() >= this.cost(UnitType.MIRV)) {
      weaponType = UnitType.MIRV;
    } else if (this.player.gold() >= this.cost(UnitType.HydrogenBomb)) {
      weaponType = UnitType.HydrogenBomb;
    }
    if (weaponType === null) return;

    // Find a suitable tile in the target's territory
    const tile = this.randTerritoryTile(other);
    if (tile === null) return;
    if (!this.player.canBuild(weaponType, tile)) return;

    this.sendNuke(tile, weaponType);
  }

  private nukeTileScore(tile: TileRef, silos: Unit[], targets: Unit[]): number {
    if (this.mg === undefined) throw new Error("Not initialized");
    const game = this.mg;
    // Potential damage in a 25-tile radius
    const dist = euclDistFN(tile, 25, false);
    let tileValue = targets
      .filter((unit) => dist(game, unit.tile()))
      .map((unit): number => {
        switch (unit.type()) {
          case UnitType.City:
            return 25_000;
          case UnitType.DefensePost:
            return 5_000;
          case UnitType.MissileSilo:
            return 50_000;
          case UnitType.Port:
            return 10_000;
          default:
            return 0;
        }
      })
      .reduce((prev, cur) => prev + cur, 0);

    // Avoid areas defended by SAM launchers
    const dist50 = euclDistFN(tile, 50, false);
    tileValue -=
      50_000 *
      targets.filter(
        (unit) =>
          unit.type() === UnitType.SAMLauncher && dist50(game, unit.tile()),
      ).length;

    // Prefer tiles that are closer to a silo
    const siloTiles = silos.map((u) => u.tile());
    const result = closestTwoTiles(this.mg, siloTiles, [tile]);
    if (result === null) return -Infinity;
    const { x: closestSilo } = result;
    const distanceSquared = this.mg.euclideanDistSquared(tile, closestSilo);
    const distanceToClosestSilo = Math.sqrt(distanceSquared);
    tileValue -= distanceToClosestSilo * 30;

    // Don't target near recent targets
    tileValue -= this.lastNukeSent
      .filter(([_tick, tile]) => dist(game, tile))
      .map((_) => 1_000_000)
      .reduce((prev, cur) => prev + cur, 0);

    return tileValue;
  }

  private maybeSendBoatAttack(other: Player) {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    if (this.player.isOnSameTeam(other)) return;
    const closest = closestTwoTiles(
      this.mg,
      Array.from(this.player.borderTiles()).filter((t) => this.mg?.isOceanShore(t)),
      Array.from(other.borderTiles()).filter((t) => this.mg?.isOceanShore(t)),
    );
    if (closest === null) {
      return;
    }
    this.mg.addExecution(
      new TransportShipExecution(
        this.player,
        other.id(),
        closest.y,
        this.player.troops() / 5,
        null,
      ),
    );
  }

  private handleUnits() {
    return (
      this.maybeSpawnStructure(UnitType.City) ||
      this.maybeSpawnStructure(UnitType.Port) ||
      this.maybeSpawnWarship() ||
      this.maybeSpawnStructure(UnitType.Factory) ||
      this.maybeSpawnStructure(UnitType.DefensePost) ||
      this.maybeSpawnStructure(UnitType.SAMLauncher) ||
      this.maybeSpawnStructure(UnitType.MissileSilo)
    );
  }

  private maybeSpawnStructure(type: UnitType): boolean {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const owned = this.player.unitsOwned(type);
    const perceivedCostMultiplier = Math.min(owned + 1, 5);
    const realCost = this.cost(type);
    const perceivedCost = realCost * BigInt(perceivedCostMultiplier);
    if (this.player.gold() < perceivedCost) {
      return false;
    }
    const tile = this.structureSpawnTile(type);
    if (tile === null) {
      return false;
    }
    const canBuild = this.player.canBuild(type, tile);
    if (canBuild === false) {
      return false;
    }
    this.mg.addExecution(new ConstructionExecution(this.player, type, tile));
    return true;
  }

  private structureSpawnTile(type: UnitType): TileRef | null {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const tiles =
      type === UnitType.Port
        ? Array.from(this.player.borderTiles()).filter((t) =>
          this.mg?.isOceanShore(t),
        )
        : Array.from(this.player.tiles());
    if (tiles.length === 0) return null;
    const valueFunction = structureSpawnTileValue(this.mg, this.player, type);
    let bestTile: TileRef | null = null;
    let bestValue = 0;
    const sampledTiles = this.arraySampler(tiles);
    for (const t of sampledTiles) {
      const v = valueFunction(t);
      if (v <= bestValue && bestTile !== null) continue;
      if (!this.player.canBuild(type, t)) continue;
      // Found a better tile
      bestTile = t;
      bestValue = v;
    }
    return bestTile;
  }

  private * arraySampler<T>(a: T[], sampleSize = 50): Generator<T> {
    if (a.length <= sampleSize) {
      // Return all elements
      yield* a;
    } else {
      // Sample `sampleSize` elements
      const remaining = new Set<T>(a);
      while (sampleSize--) {
        const t = this.random.randFromSet(remaining);
        remaining.delete(t);
        yield t;
      }
    }
  }

  private maybeSpawnWarship(): boolean {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    if (!this.random.chance(50)) {
      return false;
    }
    const ports = this.player.units(UnitType.Port);
    const ships = this.player.units(UnitType.Warship);
    if (
      ports.length > 0 &&
      ships.length === 0 &&
      this.player.gold() > this.cost(UnitType.Warship)
    ) {
      const port = this.random.randElement(ports);
      const targetTile = this.warshipSpawnTile(port.tile());
      if (targetTile === null) {
        return false;
      }
      const canBuild = this.player.canBuild(UnitType.Warship, targetTile);
      if (canBuild === false) {
        console.warn("cannot spawn destroyer");
        return false;
      }
      this.mg.addExecution(
        new ConstructionExecution(this.player, UnitType.Warship, targetTile),
      );
      return true;
    }
    return false;
  }

  private randTerritoryTile(p: Player): TileRef | null {
    if (this.mg === undefined) throw new Error("Not initialized");
    const boundingBox = calculateBoundingBox(this.mg, p.borderTiles());
    for (let i = 0; i < 100; i++) {
      const randX = this.random.nextInt(boundingBox.min.x, boundingBox.max.x);
      const randY = this.random.nextInt(boundingBox.min.y, boundingBox.max.y);
      if (!this.mg.isOnMap(new Cell(randX, randY))) {
        // Sanity check should never happen
        continue;
      }
      const randTile = this.mg.ref(randX, randY);
      if (this.mg.owner(randTile) === p) {
        return randTile;
      }
    }
    return null;
  }

  private warshipSpawnTile(portTile: TileRef): TileRef | null {
    if (this.mg === undefined) throw new Error("Not initialized");
    const radius = 250;
    for (let attempts = 0; attempts < 50; attempts++) {
      const randX = this.random.nextInt(
        this.mg.x(portTile) - radius,
        this.mg.x(portTile) + radius,
      );
      const randY = this.random.nextInt(
        this.mg.y(portTile) - radius,
        this.mg.y(portTile) + radius,
      );
      if (!this.mg.isValidCoord(randX, randY)) {
        continue;
      }
      const tile = this.mg.ref(randX, randY);
      // Sanity check
      if (!this.mg.isOcean(tile)) {
        continue;
      }
      return tile;
    }
    return null;
  }

  private cost(type: UnitType): Gold {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    return this.mg.unitInfo(type).cost(this.player);
  }

  sendBoatRandomly() {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const oceanShore = Array.from(this.player.borderTiles()).filter((t) =>
      this.mg?.isOceanShore(t),
    );
    if (oceanShore.length === 0) {
      return;
    }

    const src = this.random.randElement(oceanShore);

    const dst = this.randomBoatTarget(src, 150);
    if (dst === null) {
      return;
    }

    this.mg.addExecution(
      new TransportShipExecution(
        this.player,
        this.mg.owner(dst).id(),
        dst,
        this.player.troops() / 5,
        null,
      ),
    );
    return;
  }

  randomLand(): TileRef | null {
    if (this.mg === undefined) throw new Error("Not initialized");
    const delta = 25;
    let tries = 0;
    while (tries < 50) {
      tries++;
      const cell = this.nation.spawnCell;
      const x = this.random.nextInt(cell.x - delta, cell.x + delta);
      const y = this.random.nextInt(cell.y - delta, cell.y + delta);
      if (!this.mg.isValidCoord(x, y)) {
        continue;
      }
      const tile = this.mg.ref(x, y);
      if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) {
        if (
          this.mg.terrainType(tile) === TerrainType.Mountain &&
          this.random.chance(2)
        ) {
          continue;
        }
        return tile;
      }
    }
    // Fallback: search the whole map so nations always spawn
    tries = 0;
    while (tries < 500) {
      tries++;
      const x = this.random.nextInt(0, this.mg.width());
      const y = this.random.nextInt(0, this.mg.height());
      if (!this.mg.isValidCoord(x, y)) continue;
      const tile = this.mg.ref(x, y);
      if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) {
        if (
          this.mg.terrainType(tile) === TerrainType.Mountain &&
          this.random.chance(2)
        ) {
          continue;
        }
        return tile;
      }
    }
    return null;
  }

  private randomBoatTarget(tile: TileRef, dist: number): TileRef | null {
    if (this.player === null) throw new Error("Not initialized");
    if (this.mg === undefined) throw new Error("Not initialized");
    const x = this.mg.x(tile);
    const y = this.mg.y(tile);
    for (let i = 0; i < 500; i++) {
      const randX = this.random.nextInt(x - dist, x + dist);
      const randY = this.random.nextInt(y - dist, y + dist);
      if (!this.mg.isValidCoord(randX, randY)) {
        continue;
      }
      const randTile = this.mg.ref(randX, randY);
      if (!this.mg.isLand(randTile)) {
        continue;
      }
      const owner = this.mg.owner(randTile);
      if (!owner.isPlayer()) {
        return randTile;
      }
      if (!owner.isFriendly(this.player)) {
        return randTile;
      }
    }
    return null;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
