import {
  Execution,
  Game,
  GameMapType,
  Gold,
  MessageType,
  Nation,
  Player,
  PlayerID,
  TerrainType,
  Tick,
  UnitType,
} from "../game/Game";
import { TileRef } from "../game/GameMap";
import { GameID } from "../Schemas";
import { PseudoRandom } from "../PseudoRandom";
import { simpleHash } from "../Util";
import { SpawnExecution } from "./SpawnExecution";
import { AttackExecution } from "./AttackExecution";
import { ConstructionExecution } from "./ConstructionExecution";
import { NukeExecution } from "./NukeExecution";
import { TransportShipExecution } from "./TransportShipExecution";
import { FakeHumanExecution } from "./FakeHumanExecution";
import { BuildPlaneExecution } from "./BuildPlaneExecution";
import { BuildTankExecution } from "./BuildTankExecution";
import { MoveTankExecution } from "./MoveTankExecution";
import { structureSpawnTileValue } from "./nation/structureSpawnTileValue";
import { closestTwoTiles } from "./Util";

// ─── Configurable by the user ───────────────────────────────────────────────
// To rename the boss: change RAID_BOSS_NAME here AND update
// resources/maps/world/manifest.json  →  "name": "<same value>"
export const RAID_BOSS_NAME = "All Mighty Nazi Germany";

// Name of the ally nation that the boss always protects
const AUSTRIA_NAME = "Austria";
// ────────────────────────────────────────────────────────────────────────────

const ACTIVATION_CHANCE = 100; // % chance per game that the boss "awakens"
const STARTING_GOLD: Gold = 200_000_000n;
const STARTING_TROOPS = 100_000;
const ATTACK_RATE = 3;
const NUKE_MONEY_RESERVE: Gold = 10_000_000n;
const NUKE_COOLDOWN_TICKS = 8;
const EUROPE_TILE_THRESHOLD = 1500; // tiles before "Europe conquered" phase

enum Phase {
  INITIAL_BUILD,
  EXPAND_EUROPE,
  SPAWN_FREE_UNITS,
  BUILD_DEFENSES,
  NUKE_AND_BUILD,
}

export class RaidBossExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private player: Player | null = null;
  private readonly random: PseudoRandom;
  private hasAwakened = false;
  private isActivated = false;
  private readonly inner: FakeHumanExecution;
  private alliedWithAustria = false;
  private phase: Phase = Phase.INITIAL_BUILD;
  private lastBuildTick = -999;
  private lastNukeTick = -999;
  private lastTankMoveTick = -999;
  private lastInfraRebuildTick = -999;
  private freeUnitsSpawned = false;
  private readonly attackRate = ATTACK_RATE;
  private readonly attackTick: number;
  private readonly tauntCooldowns = new Map<PlayerID, Tick>();
  private lastMilitaryRebuildTick = -999;

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
    this.attackTick = this.random.nextInt(0, this.attackRate);
    this.inner = new FakeHumanExecution(gameID, nation);
  }

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    const mapType = mg.config().gameConfig().gameMap;
    const chance =
      mapType === GameMapType.CompleteWorldMap ? 40 :
        mapType === GameMapType.World ? 10 :
          ACTIVATION_CHANCE;
    this.isActivated = this.random.nextInt(1, 100) <= chance;
    if (!this.isActivated) {
      this.inner.init(mg);
    }
  }

  tick(ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    if (this.mg.inSpawnPhase()) {
      if (ticks % this.attackRate !== this.attackTick) return;
      const tile = this.randomLand();
      if (tile === null) return;
      this.mg.addExecution(new SpawnExecution(this.nation.playerInfo, tile));
      return;
    }

    if (!this.isActivated) {
      this.inner.tick(ticks);
      this.active = this.inner.isActive();
      return;
    }

    if (this.player === null) {
      this.player =
        this.mg.players().find((p) => p.id() === this.nation.playerInfo.id) ??
        null;
      if (this.player === null) return;
    }

    if (!this.player.isAlive()) {
      this.active = false;
      return;
    }

    if (!this.hasAwakened) {
      this.hasAwakened = true;
      this.player.setName(RAID_BOSS_NAME);
      this.player.addGold(STARTING_GOLD);
      this.player.addTroops(STARTING_TROOPS);
      this.mg.displayMessage(
        this.player.name(),
        MessageType.RAID_BOSS_AWAKENED,
        null,
      );
      return; // Let troops be visible for a full attack cycle before spending them
    }

    this.retaliateIfAttacked(ticks);
    this.allyDefense(ticks);
    this.tryAllyWithAustria();
    this.acceptAustriaAllianceRequest();
    this.maybeTauntEnemies(ticks);
    this.maintainMilitaryUnits(ticks);

    if (ticks % this.attackRate !== this.attackTick) return;

    this.advancePhase();
    this.handlePhase(ticks);
  }

  private advancePhase(): void {
    if (this.player === null) return;
    const tiles = this.player.numTilesOwned();
    const silos = this.player.units(UnitType.MissileSilo);
    const sams = this.player.units(UnitType.SAMLauncher);

    switch (this.phase) {
      case Phase.INITIAL_BUILD:
        if (
          this.player.units(UnitType.VehicleFactory).length >= 1 &&
          this.player.units(UnitType.Airport).length >= 1
        ) {
          this.phase = Phase.EXPAND_EUROPE;
        }
        break;
      case Phase.EXPAND_EUROPE:
        if (tiles >= EUROPE_TILE_THRESHOLD) {
          this.phase = Phase.SPAWN_FREE_UNITS;
        }
        break;
      case Phase.SPAWN_FREE_UNITS:
        if (this.freeUnitsSpawned) {
          this.phase = Phase.BUILD_DEFENSES;
        }
        break;
      case Phase.BUILD_DEFENSES:
        if (silos.length >= 1 && sams.length >= 1) {
          this.phase = Phase.NUKE_AND_BUILD;
        }
        break;
      case Phase.NUKE_AND_BUILD:
        break;
    }
  }

  private handlePhase(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    this.expand();

    switch (this.phase) {
      case Phase.INITIAL_BUILD:
        this.doBuildPhase(ticks);
        break;
      case Phase.EXPAND_EUROPE:
        break;
      case Phase.SPAWN_FREE_UNITS:
        this.spawnFreeUnits();
        break;
      case Phase.BUILD_DEFENSES:
        this.buildDefenses(ticks);
        break;
      case Phase.NUKE_AND_BUILD:
        this.nukeAndBuild(ticks);
        this.moveTanks(ticks);
        break;
    }

    this.rebuildDestroyedInfrastructure(ticks);
  }

  private doBuildPhase(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (ticks - this.lastBuildTick < 20) return;

    const hasVehicleFactory =
      this.player.units(UnitType.VehicleFactory).length > 0;
    const hasAirport = this.player.units(UnitType.Airport).length > 0;

    if (!hasVehicleFactory) {
      if (this.forceBuildVehicleFactory()) {
        this.lastBuildTick = ticks;
      }
      return;
    }

    if (!hasAirport) {
      if (this.forceBuildAirport()) {
        this.lastBuildTick = ticks;
      }
      return;
    }
  }

  private forceBuildVehicleFactory(): boolean {
    if (this.player === null || this.mg === undefined) return false;
    const cost = this.mg.unitInfo(UnitType.VehicleFactory).cost(this.player);
    if (this.player.gold() < cost) return false;
    const tile = this.bestTileFor(UnitType.VehicleFactory);
    if (tile === null) return false;
    if (!this.mg.isLand(tile) || !this.player.tiles().has(tile)) return false;
    try {
      this.player.buildUnit(UnitType.VehicleFactory, tile, {}, true);
      return true;
    } catch {
      return false;
    }
  }

  private forceBuildAirport(): boolean {
    if (this.player === null || this.mg === undefined) return false;
    const cost = this.mg.unitInfo(UnitType.Airport).cost(this.player);
    if (this.player.gold() < cost) return false;
    const tile = this.bestTileFor(UnitType.Airport);
    if (tile === null) return false;
    if (!this.mg.isLand(tile) || !this.player.tiles().has(tile)) return false;
    try {
      this.player.buildUnit(UnitType.Airport, tile, {}, true);
      return true;
    } catch {
      return false;
    }
  }

  private buildDefenses(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (ticks - this.lastBuildTick < 25) return;

    const sams = this.player.units(UnitType.SAMLauncher).length;
    const silos = this.player.units(UnitType.MissileSilo).length;
    const cities = this.player.units(UnitType.City).length;
    const airports = this.player.units(UnitType.Airport).length;
    const factories = this.player.units(UnitType.VehicleFactory).length;

    const built =
      (factories < 1 && this.forceBuildVehicleFactory()) ||
      (airports < 1 && this.forceBuildAirport()) ||
      (silos < 1 && this.buildStructure(UnitType.MissileSilo)) ||
      (sams < 1 && this.buildStructure(UnitType.SAMLauncher)) ||
      (cities < 10 && this.buildStructure(UnitType.City));
    if (built) this.lastBuildTick = ticks;
  }

  private nukeAndBuild(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;

    this.maybeFireAtomBomb(ticks);

    if (ticks - this.lastBuildTick < 15) return;
    const built =
      this.buildStructureIfAffordable(UnitType.SAMLauncher) ||
      this.buildStructureIfAffordable(UnitType.Factory) ||
      this.buildStructureIfAffordable(UnitType.City) ||
      this.forceBuildAirportIfAffordable() ||
      this.forceBuildVehicleFactoryIfAffordable();
    if (built) this.lastBuildTick = ticks;
  }

  private maybeFireAtomBomb(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (ticks - this.lastNukeTick < NUKE_COOLDOWN_TICKS) return;
    const silos = this.player.units(UnitType.MissileSilo);
    if (silos.length === 0) return;

    const enemies = this.mg
      .players()
      .filter(
        (p) =>
          p.isAlive() &&
          p.id() !== this.player!.id() &&
          !this.player!.isAlliedWith(p) &&
          !this.player!.isOnSameTeam(p),
      );
    if (enemies.length === 0) return;

    const target = enemies[this.random.nextInt(0, enemies.length - 1)];
    const tiles = Array.from(target.tiles());
    if (tiles.length === 0) return;
    const dst = tiles[this.random.nextInt(0, tiles.length - 1)];

    const nukeCost = this.mg.unitInfo(UnitType.AtomBomb).cost(this.player);
    this.player.addGold(nukeCost);
    this.mg.addExecution(new NukeExecution(UnitType.AtomBomb, this.player, dst, null, -1, 0, true));
    this.lastNukeTick = ticks;
  }

  private spawnFreeUnits(): void {
    if (this.player === null || this.mg === undefined || this.freeUnitsSpawned)
      return;
    const airports = this.player.units(UnitType.Airport);
    const factories = this.player.units(UnitType.VehicleFactory);
    if (airports.length === 0 || factories.length === 0) return;
    this.freeUnitsSpawned = true;
  }

  private maintainMilitaryUnits(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (ticks - this.lastMilitaryRebuildTick < 20) return;
    const TARGET = 10;
    const airports = this.player.units(UnitType.Airport);
    const factories = this.player.units(UnitType.VehicleFactory);
    const bombers = this.player.units(UnitType.BomberPlane).length;
    const tanks = this.player.units(UnitType.HeavyTank).length;
    let built = false;
    if (airports.length > 0 && bombers < TARGET) {
      const cost = this.mg.unitInfo(UnitType.BomberPlane).cost(this.player);
      this.player.addGold(cost);
      this.mg.addExecution(
        new BuildPlaneExecution(this.player, airports[0].id(), UnitType.BomberPlane, true),
      );
      built = true;
    }
    if (factories.length > 0 && tanks < TARGET) {
      const cost = this.mg.unitInfo(UnitType.HeavyTank).cost(this.player);
      this.player.addGold(cost);
      this.mg.addExecution(
        new BuildTankExecution(this.player, factories[0].id(), UnitType.HeavyTank, true),
      );
      built = true;
    }
    if (built) this.lastMilitaryRebuildTick = ticks;
  }

  private moveTanks(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (ticks - this.lastTankMoveTick < 50) return;
    const tanks = [
      ...this.player.units(UnitType.LightTank),
      ...this.player.units(UnitType.HeavyTank),
    ];
    if (tanks.length === 0) return;

    const borderTiles = Array.from(this.player.borderTiles()).filter(
      (t) => this.mg!.isLand(t),
    );
    if (borderTiles.length === 0) return;

    for (const tank of tanks) {
      if (tank.targetTile() === undefined) {
        const target =
          borderTiles[this.random.nextInt(0, borderTiles.length - 1)];
        this.mg.addExecution(
          new MoveTankExecution(this.player, tank.id(), target),
        );
      }
    }
    this.lastTankMoveTick = ticks;
  }

  private rebuildDestroyedInfrastructure(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;

    const airports = this.player.units(UnitType.Airport).length;
    const factories = this.player.units(UnitType.VehicleFactory).length;

    if ((airports === 0 || factories === 0) && ticks - this.lastInfraRebuildTick >= 200) {
      if (airports === 0 && this.forceBuildAirport()) {
        this.lastInfraRebuildTick = ticks;
        this.lastBuildTick = ticks;
        return;
      }
      if (factories === 0 && this.forceBuildVehicleFactory()) {
        this.lastInfraRebuildTick = ticks;
        this.lastBuildTick = ticks;
        return;
      }
    }

    if (this.phase >= Phase.BUILD_DEFENSES && ticks - this.lastBuildTick >= 30) {
      const silos = this.player.units(UnitType.MissileSilo).length;
      if (silos === 0 && this.buildStructure(UnitType.MissileSilo)) {
        this.lastBuildTick = ticks;
      }
    }
  }

  private expand(): void {
    if (this.player === null || this.mg === undefined) return;

    const borderNeighbors = Array.from(this.player.borderTiles()).flatMap(
      (t) => this.mg!.neighbors(t),
    );

    const hasEmpty = borderNeighbors.some(
      (t) =>
        this.mg!.isLand(t) &&
        !this.mg!.playerBySmallID(this.mg!.ownerID(t)).isPlayer(),
    );

    if (hasEmpty) {
      this.sendAttack(null);
      return;
    }

    const enemies = borderNeighbors
      .filter(
        (t) =>
          this.mg!.isLand(t) &&
          this.mg!.ownerID(t) !== this.player!.smallID() &&
          this.mg!.playerBySmallID(this.mg!.ownerID(t)).isPlayer(),
      )
      .map((t) => this.mg!.playerBySmallID(this.mg!.ownerID(t)) as Player)
      .filter(
        (p) => !this.player!.isOnSameTeam(p) && !this.player!.isAlliedWith(p),
      )
      .sort((a, b) => a.troops() - b.troops());

    if (enemies.length === 0) {
      this.sendBoatToNearestLand();
      return;
    }

    const target = enemies[0];
    if (this.player.sharesBorderWith(target)) {
      this.sendAttack(target);
    } else {
      this.maybeSendBoatAttack(target);
    }

    if (this.random.chance(5)) {
      this.sendBoatToNearestLand();
    }
  }

  private maybeTauntEnemies(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    const TAUNT_INTERVAL = 50; // 50 ticks = 5 seconds
    const borderNeighbors = Array.from(this.player.borderTiles()).flatMap((t) =>
      this.mg!.neighbors(t),
    );
    const seen = new Set<PlayerID>();
    for (const t of borderNeighbors) {
      const owner = this.mg.playerBySmallID(this.mg.ownerID(t));
      if (!owner.isPlayer()) continue;
      const enemy = owner;
      if (enemy.id() === this.player.id()) continue;
      if (seen.has(enemy.id())) continue;
      seen.add(enemy.id());
      const lastTaunt = this.tauntCooldowns.get(enemy.id()) ?? -TAUNT_INTERVAL;
      if (ticks - lastTaunt < TAUNT_INTERVAL) continue;
      this.tauntCooldowns.set(enemy.id(), ticks);
      this.mg.displayChat(
        "nein",
        "boss",
        undefined,
        enemy.id(),
        true,
        this.player.id(),
      );
    }
  }

  private retaliateIfAttacked(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    const attacks = this.player.incomingAttacks();
    if (attacks.length === 0) return;
    const silos = this.player.units(UnitType.MissileSilo);
    const attackers = new Set(attacks.map((a) => a.attacker()));
    for (const attacker of attackers) {
      if (
        this.player.isOnSameTeam(attacker) ||
        this.player.isAlliedWith(attacker)
      )
        continue;
      this.sendAttack(attacker);
      if (silos.length > 0) {
        this.fireAtomBombAt(attacker);
      }
    }
  }

  private allyDefense(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (!this.alliedWithAustria) return;
    const silos = this.player.units(UnitType.MissileSilo);
    const austria = this.mg
      .players()
      .find((p) => p.name() === AUSTRIA_NAME && p.isAlive());
    if (austria === undefined) return;

    for (const attack of austria.incomingAttacks()) {
      const attacker = attack.attacker();
      if (
        this.player.isOnSameTeam(attacker) ||
        this.player.isAlliedWith(attacker)
      )
        continue;
      this.sendAttack(attacker);
      if (silos.length > 0) {
        this.fireAtomBombAt(attacker);
      }
    }
  }

  private tryAllyWithAustria(): void {
    if (this.player === null || this.mg === undefined) return;
    const austria = this.mg
      .players()
      .find((p) => p.name() === AUSTRIA_NAME && p.isAlive());
    if (austria === undefined) return;
    if (this.player.isAlliedWith(austria)) {
      this.alliedWithAustria = true;
      return;
    }
    if (this.player.canSendAllianceRequest(austria)) {
      this.player.createAllianceRequest(austria);
    }
  }

  private acceptAustriaAllianceRequest(): void {
    if (this.player === null || this.mg === undefined) return;
    for (const req of this.player.incomingAllianceRequests()) {
      if (req.requestor().name() === AUSTRIA_NAME) {
        req.accept();
      }
    }
  }

  private fireAtomBombAt(enemy: Player): void {
    if (this.mg === undefined || this.player === null) return;
    const tiles = Array.from(enemy.tiles());
    if (tiles.length === 0) return;
    const dst = tiles[this.random.nextInt(0, tiles.length - 1)];
    const cost = this.mg.unitInfo(UnitType.AtomBomb).cost(this.player);
    this.player.addGold(cost);
    this.mg.addExecution(new NukeExecution(UnitType.AtomBomb, this.player, dst, null, -1, 0, true));
  }

  private sendAttack(target: Player | null): void {
    if (this.player === null || this.mg === undefined) return;
    const maxTroops = this.mg.config().maxTroops(this.player);
    // Keep a small strategic reserve: 5% when striking a specific target,
    // 10% when expanding into unclaimed/neutral territory.
    // This mirrors Mason's approach — the first sendAttack drains down to
    // the floor, so any duplicate calls in the same tick return immediately.
    const reserveRatio = target !== null ? 0.05 : 0.1;
    const reserve = Math.floor(maxTroops * reserveRatio);
    const troops = this.player.troops() - reserve;
    if (troops < 1) return;
    this.mg.addExecution(
      new AttackExecution(
        troops,
        this.player,
        target !== null ? target.id() : null,
      ),
    );
  }

  private sendBoatToNearestLand(): void {
    if (this.mg === undefined || this.player === null) return;
    const shore = Array.from(this.player.borderTiles()).filter((t) =>
      this.mg!.isOceanShore(t),
    );
    if (shore.length === 0) return;

    let bestDist = Infinity;
    let bestTile: TileRef | null = null;
    let bestTarget: Player | null = null;

    for (const other of this.mg.players()) {
      if (other.id() === this.player.id()) continue;
      if (this.player.isAlliedWith(other) || this.player.isOnSameTeam(other))
        continue;
      const otherShore = Array.from(other.borderTiles()).filter((t) =>
        this.mg!.isOceanShore(t),
      );
      if (otherShore.length === 0) continue;
      const closest = closestTwoTiles(this.mg, shore, otherShore);
      if (closest === null) continue;
      const dx = this.mg.x(closest.x) - this.mg.x(closest.y);
      const dy = this.mg.y(closest.x) - this.mg.y(closest.y);
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        bestTile = closest.y;
        bestTarget = other;
      }
    }

    if (bestTile !== null) {
      this.mg.addExecution(
        new TransportShipExecution(
          this.player,
          bestTarget?.id() ?? null,
          bestTile,
          this.player.troops() / 5,
          null,
        ),
      );
    }
  }

  private maybeSendBoatAttack(enemy: Player): void {
    if (this.mg === undefined || this.player === null) return;
    const closest = closestTwoTiles(
      this.mg,
      Array.from(this.player.borderTiles()).filter((t) =>
        this.mg!.isOceanShore(t),
      ),
      Array.from(enemy.borderTiles()).filter((t) => this.mg!.isOceanShore(t)),
    );
    if (closest === null) return;
    this.mg.addExecution(
      new TransportShipExecution(
        this.player,
        enemy.id(),
        closest.y,
        this.player.troops() / 5,
        null,
      ),
    );
  }

  private buildStructure(type: UnitType): boolean {
    if (this.mg === undefined || this.player === null) return false;
    const cost: Gold = this.mg.unitInfo(type).cost(this.player);
    if (this.player.gold() < cost) return false;
    const tile = this.bestTileFor(type);
    if (tile === null) return false;
    if (this.player.canBuild(type, tile) === false) return false;
    this.mg.addExecution(new ConstructionExecution(this.player, type, tile));
    return true;
  }

  private buildStructureIfAffordable(type: UnitType): boolean {
    if (this.mg === undefined || this.player === null) return false;
    const cost: Gold = this.mg.unitInfo(type).cost(this.player);
    if (this.player.gold() - cost < NUKE_MONEY_RESERVE) return false;
    return this.buildStructure(type);
  }

  private forceBuildAirportIfAffordable(): boolean {
    if (this.mg === undefined || this.player === null) return false;
    const cost: Gold = this.mg.unitInfo(UnitType.Airport).cost(this.player);
    if (this.player.gold() - cost < NUKE_MONEY_RESERVE) return false;
    return this.forceBuildAirport();
  }

  private forceBuildVehicleFactoryIfAffordable(): boolean {
    if (this.mg === undefined || this.player === null) return false;
    const cost: Gold = this.mg.unitInfo(UnitType.VehicleFactory).cost(this.player);
    if (this.player.gold() - cost < NUKE_MONEY_RESERVE) return false;
    return this.forceBuildVehicleFactory();
  }

  private bestTileFor(type: UnitType): TileRef | null {
    if (this.mg === undefined || this.player === null) return null;
    const allTiles = Array.from(this.player.tiles());
    if (allTiles.length === 0) return null;
    const valueFunction = structureSpawnTileValue(this.mg, this.player, type);
    const sampleSize = 80;
    const sample =
      allTiles.length <= sampleSize
        ? allTiles
        : Array.from(
          { length: sampleSize },
          () => allTiles[this.random.nextInt(0, allTiles.length - 1)],
        );
    let bestTile: TileRef | null = null;
    let bestValue = 0;
    for (const t of sample) {
      if (this.player.canBuild(type, t) === false) continue;
      const v = valueFunction(t);
      if (bestTile !== null && v <= bestValue) continue;
      bestTile = t;
      bestValue = v;
    }
    if (bestTile !== null) return bestTile;
    // Fallback: any owned land tile
    for (const t of sample) {
      if (this.mg.isLand(t) && this.player.tiles().has(t)) return t;
    }
    return null;
  }

  private randomLand(): TileRef | null {
    if (this.mg === undefined) return null;
    const delta = 150;
    const cell = this.nation.spawnCell;
    let tries = 0;
    while (tries < 200) {
      tries++;
      const x = this.random.nextInt(cell.x - delta, cell.x + delta);
      const y = this.random.nextInt(cell.y - delta, cell.y + delta);
      if (!this.mg.isValidCoord(x, y)) continue;
      const tile = this.mg.ref(x, y);
      if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) {
        if (
          this.mg.terrainType(tile) === TerrainType.Mountain &&
          this.random.chance(2)
        )
          continue;
        return tile;
      }
    }
    while (tries < 500) {
      tries++;
      const x = this.random.nextInt(0, this.mg.width());
      const y = this.random.nextInt(0, this.mg.height());
      if (!this.mg.isValidCoord(x, y)) continue;
      const tile = this.mg.ref(x, y);
      if (this.mg.isLand(tile) && !this.mg.hasOwner(tile)) return tile;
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
