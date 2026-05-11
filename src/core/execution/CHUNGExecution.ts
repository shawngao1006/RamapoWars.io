import { BotBehavior, EMOJI_HECKLE } from "./utils/BotBehavior";
import {
  Cell,
  Execution,
  Game,
  Gold,
  MessageType,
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
import { NukeType } from "../StatsSchemas";
import { calculateBoundingBox, simpleHash } from "../Util";
import { ConstructionExecution } from "./ConstructionExecution";
import { EmojiExecution } from "./EmojiExecution";
import { GameID } from "../Schemas";
import { NukeExecution } from "./NukeExecution";
import { MirvExecution } from "./MIRVExecution";
import { PseudoRandom } from "../PseudoRandom";
import { SpawnExecution } from "./SpawnExecution";
import { TransportShipExecution } from "./TransportShipExecution";
import { closestTwoTiles } from "./Util";
import { structureSpawnTileValue } from "./nation/structureSpawnTileValue";
import { BuildPlaneExecution } from "./BuildPlaneExecution";
import { BuildTankExecution } from "./BuildTankExecution";
import { MoveTankExecution } from "./MoveTankExecution";

export const CHUNG_NAME = "All Mighty CHUNG";

export class CHUNGExecution implements Execution {
  private active = true;
  private readonly random: PseudoRandom;
  private behavior: BotBehavior | null = null;
  private mg: Game | undefined;
  private player: Player | null = null;
  private hasAwakened = false;

  private readonly attackRate: number;
  private readonly attackTick: number;
  private readonly triggerRatio: number;
  private readonly reserveRatio: number;
  private readonly expandRatio: number;

  private readonly lastEmojiSent = new Map<Player, Tick>();
  private readonly lastNukeSent: [Tick, TileRef][] = [];
  private readonly embargoMalusApplied = new Set<PlayerID>();
  private lastBuildTick = -999;
  private lastAirBuildTick = -999;
  private lastTankSpawnTick = -999;
  private airPhaseStartTick = -1;
  private readonly AIR_UNLOCK_TICKS = 600; // ~1 minute before using air units
  private readonly VEHICLE_PHASE_DELAY = 600; // another ~1 minute after air phase
  private readonly nukeRetaliationCooldown = new Map<PlayerID, Tick>();
  private readonly NUKE_RESERVE = 10_000_000n; // gold kept exclusively for bombing

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
    this.attackRate = this.random.nextInt(15, 30);
    this.attackTick = this.random.nextInt(0, this.attackRate);
    this.triggerRatio = this.random.nextInt(65, 80) / 100;
    this.reserveRatio = this.random.nextInt(20, 30) / 100;
    this.expandRatio = this.random.nextInt(25, 40) / 100;
  }

  init(mg: Game) {
    this.mg = mg;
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

    if (!this.mg.inSpawnPhase() && this.player !== null && this.player.isAlive() && this.behavior !== null) {
      this.retaliateIfAttacked();
      // Priority 1: constantly try to expand territory every tick
      this.maybeAttack();
    }

    if (ticks % this.attackRate !== this.attackTick) return;

    if (this.mg.inSpawnPhase()) {
      const rl = this.randomLand();
      if (rl === null) {
        console.warn(`cannot spawn ${this.nation.playerInfo.name}`);
        return;
      }
      this.mg.addExecution(new SpawnExecution(this.nation.playerInfo, rl));
      return;
    }

    if (this.player === null) {
      this.player =
        this.mg.players().find((p) => p.id() === this.nation.playerInfo.id) ??
        null;
      if (this.player === null) {
        return;
      }
    }

    if (!this.player.isAlive()) {
      this.active = false;
      return;
    }

    if (!this.hasAwakened) {
      this.hasAwakened = true;
      this.player.addGold(50_000_000n);
      this.mg.displayMessage(
        "chung.awakened",
        MessageType.CHUNG_AWAKENED,
        null,
      );
    }

    if (this.behavior === null) {
      this.behavior = new BotBehavior(
        this.random,
        this.mg,
        this.player,
        this.triggerRatio,
        this.reserveRatio,
        this.expandRatio,
      );
      this.behavior.sendAttack(this.mg.terraNullius());
      return;
    }

    this.updateRelationsFromEmbargos();
    this.behavior.handleAllianceRequests();
    this.behavior.handleAllianceExtensionRequests();
    this.handleEmbargoesToHostileNations();

    // Priority 2: build stuff (rate-limited)
    this.handleUnits();
  }

  private retaliateIfAttacked() {
    if (this.player === null || this.behavior === null || this.mg === undefined) return;
    const incomingAttacks = this.player.incomingAttacks();
    if (incomingAttacks.length === 0) return;
    const attackers = new Set(incomingAttacks.map((a) => a.attacker()));
    for (const attacker of attackers) {
      if (!this.player.isOnSameTeam(attacker) && !this.player.isAlliedWith(attacker)) {
        this.behavior.sendAttack(attacker);
        // Immediately launch a nuke at this attacker (per-player cooldown of 200 ticks)
        const lastNuke = this.nukeRetaliationCooldown.get(attacker.id()) ?? -999;
        if (this.mg.ticks() - lastNuke > 200) {
          this.nukeRetaliationCooldown.set(attacker.id(), this.mg.ticks());
          this.maybeSendNuke(attacker);
        }
      }
    }
  }

  private maybeAttack() {
    if (this.player === null || this.behavior === null) {
      throw new Error("Not initialized");
    }
    const game = this.mg;
    if (game === undefined) throw new Error("Not initialized");
    const enemyborder = Array.from(this.player.borderTiles())
      .flatMap((t) => game.neighbors(t))
      .filter(
        (t) =>
          game.isLand(t) && game.ownerID(t) !== this.player?.smallID(),
      );

    if (enemyborder.length === 0) {
      if (this.random.chance(5)) {
        this.sendBoatRandomly();
      }
      return;
    }
    if (this.random.chance(10)) {
      this.sendBoatRandomly();
      return;
    }

    const borderPlayers = enemyborder.map((t) =>
      game.playerBySmallID(game.ownerID(t)),
    );
    if (borderPlayers.some((o) => !o.isPlayer())) {
      this.behavior.sendAttack(game.terraNullius());
      return;
    }

    const enemies = borderPlayers
      .filter((o) => o.isPlayer())
      .sort((a, b) => a.troops() - b.troops());

    if (this.random.chance(10)) {
      const toAlly = this.random.randElement(enemies);
      if (this.player.canSendAllianceRequest(toAlly)) {
        this.player.createAllianceRequest(toAlly);
      }
    }

    this.behavior.forgetOldEnemies();
    this.behavior.assistAllies();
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

  private maybeSendEmoji(enemy: Player) {
    if (this.player === null) throw new Error("Not initialized");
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
    if (other.type() === PlayerType.Bot) return;
    const silos = this.player.units(UnitType.MissileSilo);
    const mirvCost = this.cost(UnitType.MIRV);
    const hbombCost = this.cost(UnitType.HydrogenBomb);
    const canAffordNuke =
      this.player.gold() >= hbombCost || this.player.gold() >= mirvCost;
    if (
      silos.length === 0 ||
      !canAffordNuke ||
      this.player.isOnSameTeam(other)
    ) {
      return;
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
        if (this.mg.owner(t) !== other) {
          continue outer;
        }
      }
      if (!this.player.canBuild(UnitType.HydrogenBomb, tile) && !this.player.canBuild(UnitType.MIRV, tile)) continue;
      const value = this.nukeTileScore(tile, silos, structures);
      if (value > bestValue) {
        bestTile = tile;
        bestValue = value;
      }
    }
    if (bestTile !== null) {
      const mirvCost = this.cost(UnitType.MIRV);
      const hbombCost = this.cost(UnitType.HydrogenBomb);
      const canMIRV =
        this.player.gold() >= mirvCost &&
        this.player.canBuild(UnitType.MIRV, bestTile) !== false;
      const canHBomb =
        this.player.gold() >= hbombCost &&
        this.player.canBuild(UnitType.HydrogenBomb, bestTile) !== false;
      if (!canMIRV && !canHBomb) return;
      const nukeType: NukeType = canMIRV ? UnitType.MIRV : UnitType.HydrogenBomb;
      this.sendNuke(bestTile, nukeType);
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

  private sendNuke(tile: TileRef, nukeType: NukeType = UnitType.AtomBomb) {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const tick = this.mg.ticks();
    this.lastNukeSent.push([tick, tile]);
    if (nukeType === UnitType.MIRV) {
      this.mg.addExecution(new MirvExecution(this.player, tile));
    } else {
      this.mg.addExecution(new NukeExecution(nukeType, this.player, tile));
    }
  }

  private nukeTileScore(tile: TileRef, silos: Unit[], targets: Unit[]): number {
    if (this.mg === undefined) throw new Error("Not initialized");
    const game = this.mg;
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

    const dist50 = euclDistFN(tile, 50, false);
    tileValue -=
      50_000 *
      targets.filter(
        (unit) =>
          unit.type() === UnitType.SAMLauncher && dist50(game, unit.tile()),
      ).length;

    const siloTiles = silos.map((u) => u.tile());
    const result = closestTwoTiles(this.mg, siloTiles, [tile]);
    if (result === null) return -Infinity;
    const { x: closestSilo } = result;
    const distanceSquared = this.mg.euclideanDistSquared(tile, closestSilo);
    const distanceToClosestSilo = Math.sqrt(distanceSquared);
    tileValue -= distanceToClosestSilo * 30;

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
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");

    const ticks = this.mg.ticks();

    // ALWAYS: maintain at least 1 missile silo (rebuild if destroyed or captured)
    const silos = this.player.units(UnitType.MissileSilo);
    if (silos.length === 0) {
      if (ticks - this.lastBuildTick < 80) return false;
      const built = this.maybeSpawnStructure(UnitType.MissileSilo);
      if (built) this.lastBuildTick = ticks;
      return built;
    }

    // Phase 2: 2 SAM launchers for missile defense
    const sams = this.player.units(UnitType.SAMLauncher);
    if (sams.length < 2) {
      if (ticks - this.lastBuildTick < 120) return false;
      const built = this.maybeSpawnStructure(UnitType.SAMLauncher);
      if (built) this.lastBuildTick = ticks;
      return built;
    }

    // Phase 3: 1 city surrounded by 4 factories (economic core)
    const cities = this.player.units(UnitType.City);
    const prodFactories = this.player.units(UnitType.Factory);
    if (cities.length < 1) {
      if (ticks - this.lastBuildTick < 120) return false;
      const built = this.maybeSpawnStructure(UnitType.City);
      if (built) this.lastBuildTick = ticks;
      return built;
    }
    if (prodFactories.length < 4) {
      if (ticks - this.lastBuildTick < 100) return false;
      const built = this.maybeSpawnStructure(UnitType.Factory);
      if (built) this.lastBuildTick = ticks;
      return built;
    }

    // Phase 4: Air mode — begins after ~1 minute (AIR_UNLOCK_TICKS)
    if (ticks >= this.AIR_UNLOCK_TICKS) {
      if (this.airPhaseStartTick < 0) {
        this.airPhaseStartTick = ticks;
      }

      // Need an airport before spawning planes
      const airports = this.player.units(UnitType.Airport);
      if (airports.length === 0) {
        if (ticks - this.lastBuildTick < 100) return false;
        const built = this.maybeSpawnStructure(UnitType.Airport);
        if (built) this.lastBuildTick = ticks;
        return built;
      }

      // Continuously spawn bombers and air warships from the airport
      this.maybeSpawnAirUnits();

      // Phase 5: Vehicle phase — 1 minute after air phase started
      if (ticks >= this.airPhaseStartTick + this.VEHICLE_PHASE_DELAY) {
        this.maybeSpawnBorderTanks();
      }
    }

    // Ongoing expansion after core phases — more cities and factories
    if (ticks - this.lastBuildTick < 100) return false;
    const built = (
      this.maybeSpawnStructure(UnitType.City) ||
      this.maybeSpawnStructure(UnitType.Factory) ||
      this.maybeSpawnStructure(UnitType.Port) ||
      this.maybeSpawnWarship()
    );
    if (built) this.lastBuildTick = ticks;
    return built;
  }

  private maybeSpawnAirUnits(): void {
    if (!this.mg || !this.player) return;
    if (this.mg.ticks() - this.lastAirBuildTick < 150) return;

    const airports = this.player.units(UnitType.Airport);
    if (airports.length === 0) return;

    const airport = this.random.randElement(airports);
    const bombers = this.player.units(UnitType.BomberPlane);
    const airWarships = this.player.units(UnitType.AirWarship);

    const bomberCost = this.cost(UnitType.BomberPlane);
    const warshipCost = this.cost(UnitType.AirWarship);
    const spendable = this.spendableGold();

    // Target: up to 3 bombers then up to 2 air warships; keep replenishing
    if (bombers.length < 3 && spendable >= bomberCost) {
      this.mg.addExecution(new BuildPlaneExecution(this.player, airport.id(), UnitType.BomberPlane));
      this.lastAirBuildTick = this.mg.ticks();
    } else if (airWarships.length < 2 && spendable >= warshipCost) {
      this.mg.addExecution(new BuildPlaneExecution(this.player, airport.id(), UnitType.AirWarship));
      this.lastAirBuildTick = this.mg.ticks();
    }
  }

  private maybeSpawnBorderTanks(): void {
    if (!this.mg || !this.player) return;

    // Ensure a vehicle factory exists; build one if missing
    const vehicleFactories = this.player.units(UnitType.VehicleFactory);
    if (vehicleFactories.length === 0) {
      if (this.mg.ticks() - this.lastTankSpawnTick < 100) return;
      const built = this.maybeSpawnStructure(UnitType.VehicleFactory);
      if (built) this.lastTankSpawnTick = this.mg.ticks();
      return;
    }

    if (this.mg.ticks() - this.lastTankSpawnTick < 200) return;

    const lightCost = this.cost(UnitType.LightTank);
    if (this.spendableGold() < lightCost) return;

    const tanks = [
      ...this.player.units(UnitType.LightTank),
      ...this.player.units(UnitType.HeavyTank),
    ];
    if (tanks.length >= 4) return; // Cap at 4 tanks total

    const factory = this.random.randElement(vehicleFactories);
    this.mg.addExecution(new BuildTankExecution(this.player, factory.id(), UnitType.LightTank));
    this.lastTankSpawnTick = this.mg.ticks();

    // Move existing idle tanks toward a random border tile
    const borderTiles = Array.from(this.player.borderTiles()).filter((t) => this.mg!.isLand(t));
    if (borderTiles.length === 0) return;
    const borderTarget = this.random.randElement(borderTiles);

    const allTanks = [
      ...this.player.units(UnitType.LightTank),
      ...this.player.units(UnitType.HeavyTank),
    ];
    for (const tank of allTanks) {
      if (tank.targetTile() === undefined) {
        this.mg.addExecution(new MoveTankExecution(this.player, tank.id(), borderTarget));
      }
    }
  }

  private spendableGold(): Gold {
    if (this.player === null) return 0n;
    const gold = this.player.gold();
    return gold > this.NUKE_RESERVE ? gold - this.NUKE_RESERVE : 0n;
  }

  private maybeSpawnStructure(type: UnitType): boolean {
    if (this.mg === undefined) throw new Error("Not initialized");
    if (this.player === null) throw new Error("Not initialized");
    const owned = this.player.unitsOwned(type);
    const perceivedCostMultiplier = Math.min(owned + 1, 5);
    const realCost = this.cost(type);
    const perceivedCost = realCost * BigInt(perceivedCostMultiplier);
    if (this.spendableGold() < perceivedCost) {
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
      bestTile = t;
      bestValue = v;
    }
    return bestTile;
  }

  private * arraySampler<T>(a: T[], sampleSize = 50): Generator<T> {
    if (a.length <= sampleSize) {
      yield* a;
    } else {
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
    if (!this.random.chance(30)) {
      return false;
    }
    const ports = this.player.units(UnitType.Port);
    const ships = this.player.units(UnitType.Warship);
    if (
      ports.length > 0 &&
      ships.length === 0 &&
      this.spendableGold() > this.cost(UnitType.Warship)
    ) {
      const port = this.random.randElement(ports);
      const targetTile = this.warshipSpawnTile(port.tile());
      if (targetTile === null) {
        return false;
      }
      const canBuild = this.player.canBuild(UnitType.Warship, targetTile);
      if (canBuild === false) {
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
  }

  randomLand(): TileRef | null {
    if (this.mg === undefined) throw new Error("Not initialized");
    const delta = 150;
    const cell = this.nation.spawnCell;
    let tries = 0;
    while (tries < 200) {
      tries++;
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
    tries = 0;
    while (tries < 500) {
      tries++;
      const x = this.random.nextInt(0, this.mg.width());
      const y = this.random.nextInt(0, this.mg.height());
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
