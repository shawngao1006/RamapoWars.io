import {
  Execution,
  Game,
  Gold,
  Nation,
  Player,
  TerrainType,
  UnitType,
} from "../game/Game";
import { TileRef } from "../game/GameMap";
import { GameID } from "../Schemas";
import { PseudoRandom } from "../PseudoRandom";
import { simpleHash } from "../Util";
import { SpawnExecution } from "./SpawnExecution";
import { ConstructionExecution } from "./ConstructionExecution";
import { structureSpawnTileValue } from "./nation/structureSpawnTileValue";
import { BotBehavior } from "./utils/BotBehavior";

export const KOLE_GRIFFIN_NAME = "Kole Griffin";

const STARTING_GOLD: Gold = 25_000_000n;

export class KoleGriffinExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private player: Player | null = null;
  private behavior: BotBehavior | null = null;
  private readonly random: PseudoRandom;
  private readonly attackRate: number;
  private readonly attackTick: number;
  private readonly spawnRate: number;
  private readonly spawnTick: number;
  private goldGranted = false;

  constructor(
    gameID: GameID,
    private readonly nation: Nation,
  ) {
    this.random = new PseudoRandom(
      simpleHash(nation.playerInfo.id) + simpleHash(gameID),
    );
    this.attackRate = this.random.nextInt(40, 80);
    this.attackTick = this.random.nextInt(0, this.attackRate);
    this.spawnRate = this.attackRate;
    this.spawnTick = this.attackTick;
  }

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    if (this.mg.inSpawnPhase()) {
      if (ticks % this.spawnRate !== this.spawnTick) return;
      const tile = this.randomLand();
      if (tile === null) {
        console.warn("KoleGriffin: cannot spawn");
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

    if (!this.goldGranted) {
      this.player.addGold(STARTING_GOLD);
      this.goldGranted = true;
    }

    if (this.behavior === null) {
      this.behavior = new BotBehavior(
        this.random,
        this.mg,
        this.player,
        0.55,
        0.35,
        0.15,
      );
    }

    this.behavior.handleAllianceRequests();
    this.behavior.handleAllianceExtensionRequests();

    if (ticks % this.attackRate !== this.attackTick) return;

    this.behavior.forgetOldEnemies();
    this.behavior.assistAllies();
    this.behavior.maybeJoinNearbyWar();
    this.maybeAttack();
    this.maybeSpawnDefensePost();
  }

  private maybeAttack(): void {
    if (this.mg === undefined || this.player === null || this.behavior === null)
      return;

    const game = this.mg;
    const isEarlyGame = game.ticks() < 300;
    const enemyborder = Array.from(this.player.borderTiles())
      .flatMap((t) => game.neighbors(t))
      .filter(
        (t) =>
          game.isLand(t) && game.ownerID(t) !== this.player?.smallID(),
      );

    if (enemyborder.length === 0) return;

    const borderPlayers = enemyborder.map((t) =>
      game.playerBySmallID(game.ownerID(t)),
    );

    if (borderPlayers.some((o) => !o.isPlayer())) {
      this.behavior.sendAttack(game.terraNullius());
      return;
    }

    const enemies = borderPlayers.filter(
      (p): p is Player =>
        p.isPlayer() &&
        !this.player!.isFriendly(p) &&
        !this.player!.isOnSameTeam(p),
    );

    if (!isEarlyGame && enemies.length === 0) return;

    const target = this.behavior.selectEnemy(enemies);
    if (target !== null) {
      this.behavior.sendAttack(target);
    }
  }

  private maybeSpawnDefensePost(): void {
    if (this.mg === undefined || this.player === null) return;
    const cost: Gold = this.mg.unitInfo(UnitType.DefensePost).cost(this.player);
    if (this.player.gold() < cost) return;
    const tile = this.bestDefensePostTile();
    if (tile === null) return;
    if (this.player.canBuild(UnitType.DefensePost, tile) === false) return;
    this.mg.addExecution(
      new ConstructionExecution(this.player, UnitType.DefensePost, tile),
    );
  }

  private bestDefensePostTile(): TileRef | null {
    if (this.mg === undefined || this.player === null) return null;
    const tiles = Array.from(this.player.tiles());
    if (tiles.length === 0) return null;
    const valueFunction = structureSpawnTileValue(
      this.mg,
      this.player,
      UnitType.DefensePost,
    );
    const sampleSize = 50;
    const sample =
      tiles.length <= sampleSize
        ? tiles
        : Array.from(
          { length: sampleSize },
          () => tiles[this.random.nextInt(0, tiles.length - 1)],
        );
    let bestTile: TileRef | null = null;
    let bestValue = 0;
    for (const t of sample) {
      if (this.player.canBuild(UnitType.DefensePost, t) === false) continue;
      const v = valueFunction(t);
      if (bestTile !== null && v <= bestValue) continue;
      bestTile = t;
      bestValue = v;
    }
    return bestTile;
  }

  private randomLand(): TileRef | null {
    if (this.mg === undefined) return null;
    const delta = 25;
    let tries = 0;
    const cell = this.nation.spawnCell;
    while (tries < 50) {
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
