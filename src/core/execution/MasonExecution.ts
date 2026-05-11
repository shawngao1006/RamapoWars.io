import {
  Execution,
  Game,
  Gold,
  MessageType,
  Nation,
  Player,
  TerrainType,
  Tick,
  UnitType,
  nukeTypes,
} from "../game/Game";
import { TileRef } from "../game/GameMap";
import { GameID } from "../Schemas";
import { PseudoRandom } from "../PseudoRandom";
import { simpleHash } from "../Util";
import { SpawnExecution } from "./SpawnExecution";
import { AttackExecution } from "./AttackExecution";
import { ConstructionExecution } from "./ConstructionExecution";
import { DoomsdayBunkerExecution } from "./DoomsdayBunkerExecution";
import { MirvExecution } from "./MIRVExecution";
import { TransportShipExecution } from "./TransportShipExecution";
import { structureSpawnTileValue } from "./nation/structureSpawnTileValue";
import { closestTwoTiles } from "./Util";
import { MS_CHUNG_NAME } from "./MsChungExecution";

export const MASON_NAME = "All Mighty Mason";

const STARTING_GOLD: Gold = 500_000_000n;
const STARTING_TROOPS = 50_000;
const MIRV_COOLDOWN_TICKS = 5;
const PHASE_1_TILE_THRESHOLD = 300;
const PHASE_2_TILE_THRESHOLD = 700;

enum Phase {
  EXPAND_1,
  BUILD_SILO,
  EXPAND_2,
  BUILD_SAMS,
  ONGOING,
}

export class MasonExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private player: Player | null = null;
  private readonly random: PseudoRandom;
  private hasAwakened = false;
  private alliedWithChung = false;
  private phase: Phase = Phase.EXPAND_1;
  private lastBuildTick = -999;
  private readonly attackRate = 4;
  private readonly attackTick: number;
  private readonly mirvCooldowns = new Map<string, Tick>();

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
    this.attackTick = this.random.nextInt(0, this.attackRate);
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    if (this.mg.inSpawnPhase()) {
      if (ticks % this.attackRate !== this.attackTick) return;
      const tile = this.randomLand();
      if (tile === null) {
        console.warn("MasonExecution: no land tile found for spawn");
        return;
      }
      this.mg.addExecution(new SpawnExecution(this.nation.playerInfo, tile));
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
      this.player.addGold(STARTING_GOLD);
      this.player.addTroops(STARTING_TROOPS);
      this.mg.displayMessage(
        "All Mighty Mason has awakened!",
        MessageType.MASON_AWAKENED,
        null,
      );
    }

    this.retaliateIfAttacked(ticks);
    this.retaliateIfBombed(ticks);
    this.allyDefense(ticks);
    this.acceptChungAllianceRequest();

    if (!this.alliedWithChung) {
      this.tryAllyWithChung();
    }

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
      case Phase.EXPAND_1:
        if (tiles >= PHASE_1_TILE_THRESHOLD) this.phase = Phase.BUILD_SILO;
        break;
      case Phase.BUILD_SILO:
        if (silos.length >= 1) this.phase = Phase.EXPAND_2;
        break;
      case Phase.EXPAND_2:
        if (tiles >= PHASE_2_TILE_THRESHOLD) this.phase = Phase.BUILD_SAMS;
        break;
      case Phase.BUILD_SAMS:
        if (sams.length >= 2) this.phase = Phase.ONGOING;
        break;
      case Phase.ONGOING:
        break;
    }
  }

  private handlePhase(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    this.expand();
    this.maybeBuild(ticks);
  }

  private maybeBuild(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    if (ticks - this.lastBuildTick < 20) return;
    const sams = this.player.units(UnitType.SAMLauncher).length;
    const silos = this.player.units(UnitType.MissileSilo).length;
    const bunkers = this.player.units(UnitType.DoomsdayBunker).length;
    const built =
      (sams < 3 && this.buildStructure(UnitType.SAMLauncher)) ||
      (silos < 3 && this.buildStructure(UnitType.MissileSilo)) ||
      (this.mg.config().doomsdayEnabled() &&
        bunkers < 2 &&
        this.forceBuildDoomsdayBunker()) ||
      this.buildStructure(UnitType.City) ||
      this.buildStructure(UnitType.Factory);
    if (built) this.lastBuildTick = ticks;
  }

  private forceBuildDoomsdayBunker(): boolean {
    if (this.player === null || this.mg === undefined) return false;
    const tile = this.bestTileFor(UnitType.DoomsdayBunker);
    if (tile === null) return false;
    this.mg.addExecution(new DoomsdayBunkerExecution(this.player, tile, true));
    return true;
  }

  private expand(): void {
    if (this.player === null || this.mg === undefined) return;

    const borderNeighbors = Array.from(this.player.borderTiles()).flatMap((t) =>
      this.mg!.neighbors(t),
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
        (p) =>
          !this.player!.isOnSameTeam(p) && !this.player!.isAlliedWith(p),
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

  private sendBoatToNearestLand(): void {
    if (this.mg === undefined || this.player === null) return;
    const masonShore = Array.from(this.player.borderTiles()).filter((t) =>
      this.mg!.isOceanShore(t),
    );
    if (masonShore.length === 0) return;

    let bestDist = Infinity;
    let bestTile: TileRef | null = null;
    let bestTarget: Player | null = null;

    for (const other of this.mg.players()) {
      if (other.id() === this.player.id()) continue;
      if (this.player.isAlliedWith(other) || this.player.isOnSameTeam(other)) continue;
      const otherShore = Array.from(other.borderTiles()).filter((t) =>
        this.mg!.isOceanShore(t),
      );
      if (otherShore.length === 0) continue;
      const closest = closestTwoTiles(this.mg, masonShore, otherShore);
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
      Array.from(enemy.borderTiles()).filter((t) =>
        this.mg!.isOceanShore(t),
      ),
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

  private sendAttack(target: Player | null): void {
    if (this.player === null || this.mg === undefined) return;
    const maxTroops = this.mg.config().maxTroops(this.player);
    const reserveRatio = target !== null ? 0.03 : 0.02;
    const troops = this.player.troops() - maxTroops * reserveRatio;
    if (troops < 1) return;
    this.mg.addExecution(
      new AttackExecution(
        troops,
        this.player,
        target !== null ? target.id() : null,
      ),
    );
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
        const last = this.mirvCooldowns.get(attacker.id()) ?? -9999;
        if (ticks - last >= MIRV_COOLDOWN_TICKS) {
          this.mirvCooldowns.set(attacker.id(), ticks);
          for (let i = 0; i < 5; i++) {
            this.launchMirvAt(attacker);
          }
        }
      }
    }
  }

  private retaliateIfBombed(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    const silos = this.player.units(UnitType.MissileSilo);
    if (silos.length === 0) return;
    const myTiles = this.player.tiles();
    const attackers = new Set<Player>();
    for (const unit of this.mg.units(...nukeTypes)) {
      const target = unit.targetTile();
      if (target === undefined || !myTiles.has(target)) continue;
      const owner = unit.owner();
      if (!owner.isPlayer()) continue;
      const ownerPlayer = owner;
      if (ownerPlayer.id() === this.player.id()) continue;
      if (
        this.player.isAlliedWith(ownerPlayer) ||
        this.player.isOnSameTeam(ownerPlayer)
      )
        continue;
      attackers.add(ownerPlayer);
    }
    for (const attacker of attackers) {
      const last = this.mirvCooldowns.get("bomb_" + attacker.id()) ?? -9999;
      if (ticks - last >= MIRV_COOLDOWN_TICKS) {
        this.mirvCooldowns.set("bomb_" + attacker.id(), ticks);
        for (let i = 0; i < 5; i++) {
          this.launchMirvAt(attacker);
        }
      }
    }
  }

  private allyDefense(ticks: Tick): void {
    if (this.player === null || this.mg === undefined) return;
    const silos = this.player.units(UnitType.MissileSilo);
    if (silos.length === 0) return;
    const chung = this.mg
      .players()
      .find((p) => p.name() === MS_CHUNG_NAME && p.isAlive());
    if (chung === undefined) return;
    for (const attack of chung.incomingAttacks()) {
      const attacker = attack.attacker();
      if (
        this.player.isOnSameTeam(attacker) ||
        this.player.isAlliedWith(attacker)
      )
        continue;
      const last = this.mirvCooldowns.get("chung_" + attacker.id()) ?? -9999;
      if (ticks - last >= MIRV_COOLDOWN_TICKS) {
        this.mirvCooldowns.set("chung_" + attacker.id(), ticks);
        for (let i = 0; i < 5; i++) {
          this.launchMirvAt(attacker);
        }
        this.sendAttack(attacker);
      }
    }
  }

  private launchMirvAt(enemy: Player): void {
    if (this.mg === undefined || this.player === null) return;
    const tiles = Array.from(enemy.tiles());
    if (tiles.length === 0) return;
    const tile = tiles[this.random.nextInt(0, tiles.length - 1)];
    this.mg.addExecution(new MirvExecution(this.player, tile, true));
  }

  private tryAllyWithChung(): void {
    if (this.player === null || this.mg === undefined) return;
    const chung = this.mg
      .players()
      .find(
        (p) => p.name() === MS_CHUNG_NAME && p.isAlive(),
      );
    if (chung === undefined) return;
    if (this.player.isAlliedWith(chung)) {
      this.alliedWithChung = true;
      return;
    }
    if (this.player.canSendAllianceRequest(chung)) {
      this.player.createAllianceRequest(chung);
    }
  }

  private acceptChungAllianceRequest(): void {
    if (this.player === null || this.mg === undefined) return;
    for (const req of this.player.incomingAllianceRequests()) {
      if (req.requestor().name() === MS_CHUNG_NAME) {
        req.accept();
      }
    }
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
    return bestTile;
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
        )
          continue;
        return tile;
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
