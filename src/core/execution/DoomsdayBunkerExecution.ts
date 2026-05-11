import { Execution, Game, Player, Unit, UnitType } from "../game/Game";
import { TileRef } from "../game/GameMap";

const PROTECTED_RADIUS = 3;

export class DoomsdayBunkerExecution implements Execution {
  private active = true;
  private mg: Game | undefined;
  private unit: Unit | null = null;
  private readonly protectedTiles: Set<TileRef> = new Set();

  constructor(
    private readonly player: Player,
    private readonly tile: TileRef,
    private readonly forceEnabled = false,
  ) {}

  init(mg: Game, _ticks: number): void {
    this.mg = mg;
  }

  tick(_ticks: number): void {
    if (this.mg === undefined) throw new Error("Not initialized");

    if (this.unit === null) {
      let spawn: TileRef | false;
      if (this.forceEnabled) {
        if (!this.mg.isLand(this.tile) || !this.player.tiles().has(this.tile)) {
          this.active = false;
          return;
        }
        spawn = this.tile;
      } else {
        spawn = this.player.canBuild(UnitType.DoomsdayBunker, this.tile);
        if (spawn === false) {
          this.active = false;
          return;
        }
      }
      this.unit = this.player.buildUnit(UnitType.DoomsdayBunker, spawn, {});
      this.computeProtectedTiles();
      return;
    }

    if (!this.unit.isActive()) {
      this.active = false;
      return;
    }

    if (!this.player.isAlive()) {
      this.unit.delete(false);
      this.active = false;
      return;
    }

  }

  private computeProtectedTiles(): void {
    if (this.mg === undefined || this.unit === null) return;
    const bunkerTile = this.unit.tile();
    const cx = this.mg.x(bunkerTile);
    const cy = this.mg.y(bunkerTile);
    this.protectedTiles.clear();
    for (let dx = -PROTECTED_RADIUS; dx <= PROTECTED_RADIUS; dx++) {
      for (let dy = -PROTECTED_RADIUS; dy <= PROTECTED_RADIUS; dy++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (this.mg.isValidCoord(nx, ny)) {
          this.protectedTiles.add(this.mg.ref(nx, ny));
        }
      }
    }
  }

  public getProtectedTiles(): Set<TileRef> {
    return this.protectedTiles;
  }

  public getBunkerTile(): TileRef | null {
    return this.unit?.tile() ?? null;
  }

  public getOwner(): Player {
    return this.player;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
